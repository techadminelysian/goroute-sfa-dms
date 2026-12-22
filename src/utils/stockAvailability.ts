import {
  Company,
  DispatchAllocation,
  DispatchPoint,
  DistributorInstitution,
  Invoice,
  InwardReceipt,
  Order,
  OrderLine,
  Payment,
  Retailer,
  SKU,
  StockLedgerEntry,
  StockTransfer,
  User,
} from '../types';
import { calculateInclusiveLineTaxBreakdown, resolveLineTaxRate } from './caRoutingLogic';
import { OrderCreditExposureSummary, resolveOrderCreditExposure } from './creditLedger';
import { computeNextDayDispatchAssignment } from './dispatchBatching';
import { resolveOrderPrimaryDispatchPointId, UNMAPPED_DISPATCH_POINT_ID } from './dispatchRouting';
import { getStockLedgerEntrySignedDelta } from './dispatcherSync';

export interface DepotSkuStockInfo {
  skuId: string;
  physicalOnHand: number;
  reservedUndispatched: number;
  availableForConfirmation: number;
}

export interface OrderLineStockEvaluation {
  lineId: string;
  skuId: string;
  skuName: string;
  orderedQty: number;
  availableQty: number;
  fulfillableQty: number;
  shortageQty: number;
}

export type OrderDepotStockStatus = 'FULL_STOCK' | 'PARTIAL_STOCK' | 'NO_STOCK';

export interface OrderDepotEvaluation {
  orderId: string;
  orderNumber: string;
  dispatchPointId: string;
  status: OrderDepotStockStatus;
  totalOrderedQty: number;
  totalFulfillableQty: number;
  totalShortageQty: number;
  lines: OrderLineStockEvaluation[];
  isMultiCompanyOrder: boolean;
}

/**
 * Determines whether an order is awaiting physical dispatch at the depot.
 * Covers CONFIRMED and legacy APPROVED/PUNCHED_TO_PRINCIPAL orders
 * whose physical DISPATCH_OUT has not yet occurred.
 * Excludes DELIVERED, INVOICED, VERIFIED_AND_INVOICED, DISPATCHED, and CANCELLED.
 */
export function isOrderAwaitingPhysicalDispatch(
  order: Order,
  stockLedger: StockLedgerEntry[] = []
): boolean {
  if (
    order.status === 'CANCELLED' ||
    order.status === 'DISPATCHED' ||
    order.status === 'DELIVERED' ||
    order.status === 'INVOICED' ||
    order.status === 'VERIFIED_AND_INVOICED'
  ) {
    return false;
  }
  if (order.dispatched_at) {
    return false;
  }
  const hasDispatchOutEntry = stockLedger.some(
    (st) => st.entry_type === 'DISPATCH_OUT' && st.linked_order_id === order.id
  );
  if (hasDispatchOutEntry) {
    return false;
  }

  return (
    order.status === 'CONFIRMED' ||
    order.status === 'APPROVED' ||
    order.status === 'PUNCHED_TO_PRINCIPAL'
  );
}

/**
 * Computes live depot stock availability per SKU at a given dispatch point:
 *   physicalOnHand = SUM(INWARD + RETURN + CLOSING_TRANSFER_IN) - SUM(DISPATCH_OUT + ADJUSTMENT_DAMAGE + CLOSING_TRANSFER_OUT)
 *   reservedUndispatched = SUM(lines of un-dispatched CONFIRMED/INVOICED orders at same depot)
 *   availableForConfirmation = max(0, physicalOnHand - reservedUndispatched)
 */
export function getDepotAvailableStockMap(
  dispatchPointId: string,
  stockLedger: StockLedgerEntry[],
  orders: Order[],
  excludeOrderIds: string[] = []
): Record<string, DepotSkuStockInfo> {
  const map: Record<string, DepotSkuStockInfo> = {};

  const ensureEntry = (skuId: string) => {
    if (!map[skuId]) {
      map[skuId] = {
        skuId,
        physicalOnHand: 0,
        reservedUndispatched: 0,
        availableForConfirmation: 0,
      };
    }
    return map[skuId];
  };

  for (const st of stockLedger) {
    if (st.dispatch_point_id !== dispatchPointId) continue;
    const rec = ensureEntry(st.sku_id);
    rec.physicalOnHand += getStockLedgerEntrySignedDelta(st);
  }

  for (const rec of Object.values(map)) {
    rec.physicalOnHand = Math.max(0, rec.physicalOnHand);
  }

  const excludeSet = new Set(excludeOrderIds);
  for (const ord of orders) {
    if (ord.dispatch_point_id !== dispatchPointId) continue;
    if (excludeSet.has(ord.id)) continue;
    if (!isOrderAwaitingPhysicalDispatch(ord, stockLedger)) continue;

    for (const line of ord.lines || []) {
      const rec = ensureEntry(line.sku_id);
      const q = line.verified_quantity != null ? Number(line.verified_quantity) : Number(line.quantity) || 0;
      rec.reservedUndispatched += q;
    }
  }

  for (const rec of Object.values(map)) {
    rec.availableForConfirmation = Math.max(0, rec.physicalOnHand - rec.reservedUndispatched);
  }

  return map;
}

/**
 * Sequentially evaluates a batch of orders against live depot stock so that
 * multiple orders sharing the same SKU/depot do not double-count available units.
 */
export function evaluateOrdersAgainstDepotStock(
  targetOrders: Order[],
  companyId: string,
  stockLedger: StockLedgerEntry[],
  allOrders: Order[],
  skus: SKU[],
  companies: Company[] = []
): Record<string, OrderDepotEvaluation> {
  const results: Record<string, OrderDepotEvaluation> = {};

  // Build mutable remaining stock per dispatch_point_id -> sku_id
  const remainingByDepot: Record<string, Record<string, number>> = {};

  const getRemainingForDepot = (dpId: string) => {
    if (!remainingByDepot[dpId]) {
      const stockMap = getDepotAvailableStockMap(dpId, stockLedger, allOrders);
      const rem: Record<string, number> = {};
      for (const [skuId, info] of Object.entries(stockMap)) {
        rem[skuId] = info.availableForConfirmation;
      }
      remainingByDepot[dpId] = rem;
    }
    return remainingByDepot[dpId];
  };

  for (const ord of targetOrders) {
    const resolvedFromCompany =
      companies.length > 0
        ? resolveOrderPrimaryDispatchPointId(ord, companies, skus)
        : UNMAPPED_DISPATCH_POINT_ID;
    const dpId =
      resolvedFromCompany !== UNMAPPED_DISPATCH_POINT_ID
        ? resolvedFromCompany
        : (ord.dispatch_point_id || UNMAPPED_DISPATCH_POINT_ID);
    const rem = getRemainingForDepot(dpId);
    const allLines = ord.lines || [];

    const companySet = new Set<string>();
    for (const l of allLines) {
      const skuComp = l.company_id || skus.find((s) => s.id === l.sku_id)?.company_id;
      if (skuComp) companySet.add(skuComp);
    }
    const isMultiCompanyOrder = companySet.size > 1;

    let totalOrderedQty = 0;
    let totalFulfillableQty = 0;
    let totalShortageQty = 0;
    const lineEvals: OrderLineStockEvaluation[] = [];

    for (const l of allLines) {
      const skuComp = l.company_id || skus.find((s) => s.id === l.sku_id)?.company_id;
      // Within a company card, lines of other companies cannot be fast-tracked silently unless evaluated too
      const isTargetCompanyLine = !companyId || companyId === 'ALL' || skuComp === companyId || !skuComp;
      const orderedQty = l.verified_quantity != null ? Number(l.verified_quantity) : Number(l.quantity) || 0;
      const avail = isTargetCompanyLine ? Math.max(0, rem[l.sku_id] || 0) : 0;
      const fulfillableQty = isTargetCompanyLine ? Math.min(orderedQty, avail) : 0;
      const shortageQty = Math.max(0, orderedQty - fulfillableQty);

      if (isTargetCompanyLine && fulfillableQty > 0) {
        rem[l.sku_id] = avail - fulfillableQty;
      }

      totalOrderedQty += orderedQty;
      totalFulfillableQty += fulfillableQty;
      totalShortageQty += shortageQty;

      lineEvals.push({
        lineId: l.id,
        skuId: l.sku_id,
        skuName: l.sku_name,
        orderedQty,
        availableQty: avail,
        fulfillableQty,
        shortageQty,
      });
    }

    const status: OrderDepotStockStatus =
      totalOrderedQty > 0 && totalShortageQty === 0
        ? 'FULL_STOCK'
        : totalFulfillableQty > 0
        ? 'PARTIAL_STOCK'
        : 'NO_STOCK';

    results[ord.id] = {
      orderId: ord.id,
      orderNumber: ord.order_number,
      dispatchPointId: dpId,
      status,
      totalOrderedQty,
      totalFulfillableQty,
      totalShortageQty,
      lines: lineEvals,
      isMultiCompanyOrder,
    };
  }

  return results;
}

function recalculateOrderFinancials(lines: OrderLine[], skus: SKU[]): {
  lines: OrderLine[];
  totalAmount: number;
  taxAmount: number;
  taxableSubtotal: number;
  companyIds: string[];
  hasBelowCost: boolean;
} {
  let grossTotal = 0;
  let totalTax = 0;
  let hasBelowCost = false;
  const companySet = new Set<string>();

  const normalizedLines = lines.map((l) => {
    const sku = skus.find((s) => s.id === l.sku_id);
    const qty = Number(l.quantity) || 0;
    const unitPrice = Number(l.unit_price) || 0;
    const discountPct = Number(l.discount_percentage) || 0;
    const grossBeforeDisc = qty * unitPrice;
    const discountAmt = discountPct > 0 ? Math.round((grossBeforeDisc * discountPct) / 100 * 100) / 100 : 0;
    const lineTotal = Math.round((grossBeforeDisc - discountAmt) * 100) / 100;
    const resolvedRate = resolveLineTaxRate(l, sku);
    const taxRate = resolvedRate !== null ? resolvedRate : 0;
    const breakdown = calculateInclusiveLineTaxBreakdown(lineTotal, taxRate);
    const landing = Number(l.landing_price) || sku?.landing_price || 0;
    const isBelow = landing > 0 && unitPrice < landing;

    if (isBelow) hasBelowCost = true;
    if (l.company_id || sku?.company_id) {
      companySet.add((l.company_id || sku?.company_id)!);
    }

    grossTotal += breakdown.grossTotal;
    totalTax += breakdown.gstAmount;

    return {
      ...l,
      quantity: qty,
      verified_quantity: qty,
      discount_amount: discountAmt,
      total: breakdown.grossTotal,
      tax_rate: taxRate,
      gst_percent: taxRate,
      tax_amount: breakdown.gstAmount,
      gst_amount: breakdown.gstAmount,
      taxable_subtotal: breakdown.taxableSubtotal,
      is_tax_inclusive: true,
      is_below_cost: isBelow,
      expected_claim_total: isBelow ? Math.round((landing - unitPrice) * qty * 100) / 100 : 0,
    };
  });

  const roundedTotal = Math.round(grossTotal * 100) / 100;
  const roundedTax = Math.round(Math.min(roundedTotal, totalTax) * 100) / 100;
  const roundedTaxable = Math.round(Math.max(0, roundedTotal - roundedTax) * 100) / 100;

  return {
    lines: normalizedLines,
    totalAmount: roundedTotal,
    taxAmount: roundedTax,
    taxableSubtotal: roundedTaxable,
    companyIds: Array.from(companySet),
    hasBelowCost,
  };
}

/**
 * Splits a VERIFIED order into:
 *  - confirmedOrder: fulfillable SKUs/quantities from depot stock (status: 'CONFIRMED', fulfillment_source: 'DEPOT_STOCK')
 *  - shortageOrder: remaining shortage quantities kept in 'VERIFIED' status for Principal PO consolidation
 */
export function buildSplitOrdersForDepotAndPO(
  order: Order,
  fulfillableQtyByLineId: Record<string, number>,
  skus: SKU[],
  confirmedByUserName: string
): {
  confirmedOrder: Order;
  shortageOrder: Order;
} {
  const now = new Date().toISOString();
  const dispatchAssignment = computeNextDayDispatchAssignment(now);
  const baseSplitSeq = (order.split_sequence || 0) + 1;
  const stkOrderId = `ord_stk_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const stkOrderNumber = order.order_number.endsWith('-STK')
    ? `${order.order_number}-${baseSplitSeq}`
    : `${order.order_number}-STK`;

  const confirmedRawLines: OrderLine[] = [];
  const shortageRawLines: OrderLine[] = [];

  for (const line of order.lines || []) {
    const originalQty = line.verified_quantity != null ? Number(line.verified_quantity) : Number(line.quantity) || 0;
    const rawFulfill = fulfillableQtyByLineId[line.id] ?? fulfillableQtyByLineId[line.sku_id] ?? 0;
    const fulfillQty = Math.max(0, Math.min(originalQty, Math.floor(rawFulfill)));
    const shortageQty = Math.max(0, originalQty - fulfillQty);

    if (fulfillQty > 0) {
      confirmedRawLines.push({
        ...line,
        id: `${line.id}_stk_${baseSplitSeq}`,
        order_id: stkOrderId,
        quantity: fulfillQty,
        verified_quantity: fulfillQty,
      });
    }
    if (shortageQty > 0) {
      shortageRawLines.push({
        ...line,
        order_id: order.id,
        quantity: shortageQty,
        verified_quantity: shortageQty,
      });
    }
  }

  const confirmedFin = recalculateOrderFinancials(confirmedRawLines, skus);
  const shortageFin = recalculateOrderFinancials(shortageRawLines, skus);

  const confirmedOrder: Order = {
    ...order,
    id: stkOrderId,
    firestore_doc_id: stkOrderId,
    order_number: stkOrderNumber,
    company_id: confirmedFin.companyIds.length === 1 ? confirmedFin.companyIds[0] : (confirmedFin.companyIds.length > 1 ? 'MULTI' : order.company_id),
    company_ids: confirmedFin.companyIds.length > 0 ? confirmedFin.companyIds : order.company_ids,
    status: 'CONFIRMED',
    fulfillment_source: 'DEPOT_STOCK',
    parent_order_id: order.id,
    split_sequence: baseSplitSeq,
    confirmed_at: dispatchAssignment.confirmed_at,
    dispatch_date: dispatchAssignment.dispatch_date,
    dispatch_batch_id: dispatchAssignment.dispatch_batch_id,
    lines: confirmedFin.lines,
    total_amount: confirmedFin.totalAmount,
    original_total_amount: confirmedFin.totalAmount,
    total_payable: confirmedFin.totalAmount,
    tax_amount: confirmedFin.taxAmount,
    gst_amount: confirmedFin.taxAmount,
    taxable_subtotal: confirmedFin.taxableSubtotal,
    gross_subtotal: confirmedFin.taxableSubtotal,
    is_tax_inclusive: true,
    has_below_cost_lines: confirmedFin.hasBelowCost,
    is_locked: true,
    notes: `${order.notes ? `${order.notes} | ` : ''}Split from ${order.order_number} & confirmed from Depot Stock by ${confirmedByUserName} on ${now.split('T')[0]}`,
  };

  const shortageOrder: Order = {
    ...order,
    company_id: shortageFin.companyIds.length === 1 ? shortageFin.companyIds[0] : (shortageFin.companyIds.length > 1 ? 'MULTI' : order.company_id),
    company_ids: shortageFin.companyIds.length > 0 ? shortageFin.companyIds : order.company_ids,
    status: 'VERIFIED',
    fulfillment_source: 'PRINCIPAL_PO',
    split_sequence: baseSplitSeq,
    lines: shortageFin.lines,
    total_amount: shortageFin.totalAmount,
    original_total_amount: order.original_total_amount || order.total_amount,
    total_payable: shortageFin.totalAmount,
    tax_amount: shortageFin.taxAmount,
    gst_amount: shortageFin.taxAmount,
    taxable_subtotal: shortageFin.taxableSubtotal,
    gross_subtotal: shortageFin.taxableSubtotal,
    is_tax_inclusive: true,
    has_below_cost_lines: shortageFin.hasBelowCost,
    is_locked: true,
    notes: `${order.notes ? `${order.notes} | ` : ''}Shortage remainder queued for Principal PO (${confirmedOrder.order_number} confirmed from Depot Stock)`,
  };

  return { confirmedOrder, shortageOrder };
}

export interface InwardCorrectionGuardResult {
  allowed: boolean;
  reason?: string;
  alreadyDispatchedQty: number;
  currentTotalInwardedQty: number;
  projectedPhysicalOnHand: number;
}

/**
 * Prevents a downward Inward correction if reducing the inward qty would push
 * cumulative depot inwarded stock below already-dispatched qty or make physical stock < 0.
 */
export function validateDownwardInwardCorrection(params: {
  dispatchPointId: string;
  skuId: string;
  originalInwardQty: number;
  correctedInwardQty: number;
  stockLedger: StockLedgerEntry[];
}): InwardCorrectionGuardResult {
  const corrected = Number(params.correctedInwardQty);
  const original = Math.max(0, Number(params.originalInwardQty) || 0);

  let currentPhysicalOnHand = 0;
  let currentTotalInwardedQty = 0;
  let alreadyDispatchedQty = 0;

  for (const st of params.stockLedger || []) {
    if (st.dispatch_point_id !== params.dispatchPointId || st.sku_id !== params.skuId) continue;
    const signed = getStockLedgerEntrySignedDelta(st);
    currentPhysicalOnHand += signed;
    if (st.entry_type === 'INWARD' || st.entry_type === 'INWARD_CORRECTION') {
      currentTotalInwardedQty += signed;
    } else if (st.entry_type === 'DISPATCH_OUT' || st.entry_type === 'DISPATCH_CORRECTION') {
      alreadyDispatchedQty += -signed;
    }
  }

  alreadyDispatchedQty = Math.max(0, alreadyDispatchedQty);
  const delta = corrected - original;
  const projectedTotalInwarded = currentTotalInwardedQty + delta;
  const projectedPhysicalOnHand = currentPhysicalOnHand + delta;

  if (!Number.isFinite(corrected) || corrected < 0) {
    return {
      allowed: false,
      reason: 'Corrected inward quantity cannot be negative.',
      alreadyDispatchedQty,
      currentTotalInwardedQty,
      projectedPhysicalOnHand,
    };
  }

  if (delta < 0 && projectedTotalInwarded < alreadyDispatchedQty) {
    return {
      allowed: false,
      reason: `Cannot lower inward qty to ${corrected} because ${alreadyDispatchedQty} units have already been dispatched from this depot.`,
      alreadyDispatchedQty,
      currentTotalInwardedQty,
      projectedPhysicalOnHand,
    };
  }

  if (delta < 0 && projectedPhysicalOnHand < 0) {
    return {
      allowed: false,
      reason: `Cannot lower inward qty to ${corrected} because depot physical stock balance would become negative (${projectedPhysicalOnHand}).`,
      alreadyDispatchedQty,
      currentTotalInwardedQty,
      projectedPhysicalOnHand,
    };
  }

  return {
    allowed: true,
    alreadyDispatchedQty,
    currentTotalInwardedQty,
    projectedPhysicalOnHand,
  };
}

export interface DispatchCorrectionInvoiceGuardResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Blocks a DISPATCH quantity correction once an invoice already exists for the order.
 */
export function validateDispatchCorrectionAgainstInvoice(params: {
  order?: Order | null;
  invoices?: Invoice[];
}): DispatchCorrectionInvoiceGuardResult {
  const order = params.order;
  if (!order) {
    return { allowed: true };
  }
  const linkedInvoice = (params.invoices || []).find(
    (inv) => inv.order_id === order.id || (order.invoice_id && inv.id === order.invoice_id)
  );
  if (order.invoice_id || order.status === 'INVOICED' || linkedInvoice) {
    return {
      allowed: false,
      reason: `Order ${order.order_number} is already invoiced${linkedInvoice ? ` (${linkedInvoice.invoice_number})` : ''}. Raise a post-invoice Credit Note instead of modifying dispatch quantities.`,
    };
  }
  return { allowed: true };
}

export interface InwardGrnVarianceAlert {
  id: string;
  inwardReceiptId: string;
  poNumber: string;
  companyId: string;
  companyName: string;
  dispatchPointId: string;
  dispatchPointName: string;
  skuId?: string;
  skuName?: string;
  expectedQty: number;
  receivedQty: number;
  varianceQty: number;
  varianceLabel: 'EXCESS_INWARD' | 'SHORT_INWARD';
  proofImageUrl?: string | null;
  reason?: string | null;
  timestamp: string;
}

export function detectInwardGrnVariances(params: {
  inwardReceipts: InwardReceipt[];
  stockLedger: StockLedgerEntry[];
  dispatchPoints: DispatchPoint[];
  companies: Company[];
  skus?: SKU[];
}): InwardGrnVarianceAlert[] {
  const alerts: InwardGrnVarianceAlert[] = [];
  const seenKeys = new Set<string>();
  const dpNameById = new Map((params.dispatchPoints || []).map((d) => [d.id, d.name]));
  const compNameById = new Map((params.companies || []).map((c) => [c.id, c.name]));
  const skuNameById = new Map((params.skus || []).map((s) => [s.id, s.name]));

  for (const receipt of params.inwardReceipts || []) {
    if (receipt.status !== 'INWARDED') continue;
    const dpName = receipt.dispatch_point_name || dpNameById.get(receipt.dispatch_point_id) || receipt.dispatch_point_id;
    const compName = receipt.company_name || compNameById.get(receipt.company_id) || receipt.company_id;

    for (const item of receipt.items || []) {
      const exp = Number(item.expected_quantity) || 0;
      const rec = Number(item.received_quantity) || 0;
      const diff = rec - exp;
      if (diff === 0) continue;

      const ledgerMatch = (params.stockLedger || []).find(
        (st) =>
          st.entry_type === 'INWARD' &&
          st.sku_id === item.sku_id &&
          (st.reference_doc_id === receipt.id || st.reference_doc_id === receipt.po_id)
      );
      const key = `${receipt.id}::${item.sku_id}`;
      seenKeys.add(key);

      alerts.push({
        id: `grn_var_${receipt.id}_${item.sku_id}`,
        inwardReceiptId: receipt.id,
        poNumber: receipt.po_number,
        companyId: receipt.company_id,
        companyName: compName,
        dispatchPointId: receipt.dispatch_point_id,
        dispatchPointName: dpName,
        skuId: item.sku_id,
        skuName: item.sku_name || skuNameById.get(item.sku_id) || item.sku_id,
        expectedQty: exp,
        receivedQty: rec,
        varianceQty: diff,
        varianceLabel: diff > 0 ? 'EXCESS_INWARD' : 'SHORT_INWARD',
        proofImageUrl: receipt.challan_photo_url || receipt.proof_image_url || ledgerMatch?.proof_image_url || null,
        reason: item.variance_reason || ledgerMatch?.variance_reason || ledgerMatch?.notes || null,
        timestamp: receipt.updated_at || receipt.created_at,
      });
    }
  }

  for (const st of params.stockLedger || []) {
    if (st.entry_type !== 'INWARD') continue;
    if (st.expected_quantity === undefined || st.expected_quantity === null) continue;
    const exp = Number(st.expected_quantity) || 0;
    const rec = Number(st.quantity) || 0;
    const diff = rec - exp;
    if (diff === 0) continue;

    const dedupKey = `${st.reference_doc_id}::${st.sku_id}`;
    if (seenKeys.has(dedupKey)) continue;

    alerts.push({
      id: `grn_var_st_${st.id}`,
      inwardReceiptId: st.reference_doc_id,
      poNumber: st.reference_doc_id,
      companyId: st.company_id || '',
      companyName: compNameById.get(st.company_id || '') || st.company_id || 'Principal',
      dispatchPointId: st.dispatch_point_id,
      dispatchPointName: dpNameById.get(st.dispatch_point_id) || st.dispatch_point_id,
      skuId: st.sku_id,
      skuName: skuNameById.get(st.sku_id) || st.sku_id,
      expectedQty: exp,
      receivedQty: rec,
      varianceQty: diff,
      varianceLabel: diff > 0 ? 'EXCESS_INWARD' : 'SHORT_INWARD',
      proofImageUrl: st.proof_image_url || null,
      reason: st.variance_reason || st.notes || null,
      timestamp: st.timestamp,
    });
  }

  return alerts.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

export interface ExcessDispatchAlert {
  id: string;
  orderId: string;
  orderNumber: string;
  dispatchPointId: string;
  dispatchPointName: string;
  retailerName: string;
  orderedQty: number;
  issuedQty: number;
  excessQty: number;
  excessLineDetails: Array<{ skuId: string; skuName: string; orderedQty: number; issuedQty: number; excessQty: number }>;
  creditExposure: OrderCreditExposureSummary;
  timestamp: string;
}

export function detectExcessDispatchAllocations(params: {
  orders: Order[];
  dispatchAllocations?: DispatchAllocation[];
  dispatchPoints?: DispatchPoint[];
  retailers: Retailer[];
  distributors: DistributorInstitution[];
  users: User[];
  invoices: Invoice[];
  payments: Payment[];
  defaultCreditLimit?: number;
}): ExcessDispatchAlert[] {
  const dpNameById = new Map((params.dispatchPoints || []).map((d) => [d.id, d.name]));
  const allocByOrderId = new Map((params.dispatchAllocations || []).map((a) => [a.order_id, a]));
  const alerts: ExcessDispatchAlert[] = [];

  for (const ord of params.orders || []) {
    if (ord.status === 'CANCELLED') continue;
    const alloc = allocByOrderId.get(ord.id);
    const excessLines: ExcessDispatchAlert['excessLineDetails'] = [];
    let totalOrdered = 0;
    let totalIssued = 0;

    for (const line of ord.lines || []) {
      const orderedQty = Number(line.ordered_qty ?? line.verified_quantity ?? line.quantity) || 0;
      const allocLine = alloc?.lines.find((al) => al.line_id === line.id || al.sku_id === line.sku_id);
      const rawIssued =
        line.issued_qty ??
        line.issued_quantity ??
        allocLine?.issued_qty ??
        allocLine?.issued_quantity ??
        null;
      const issuedQty = rawIssued !== null && rawIssued !== undefined ? Number(rawIssued) || 0 : orderedQty;

      totalOrdered += orderedQty;
      totalIssued += issuedQty;

      if (issuedQty > orderedQty) {
        excessLines.push({
          skuId: line.sku_id,
          skuName: line.sku_name,
          orderedQty,
          issuedQty,
          excessQty: issuedQty - orderedQty,
        });
      }
    }

    if (excessLines.length === 0) continue;

    const exposure = resolveOrderCreditExposure({
      order: ord,
      retailers: params.retailers,
      distributors: params.distributors,
      users: params.users,
      orders: params.orders,
      invoices: params.invoices,
      payments: params.payments,
      defaultCreditLimit: params.defaultCreditLimit,
    });

    alerts.push({
      id: `excess_disp_${ord.id}`,
      orderId: ord.id,
      orderNumber: ord.order_number,
      dispatchPointId: ord.dispatch_point_id,
      dispatchPointName: ord.dispatch_point_name || dpNameById.get(ord.dispatch_point_id) || ord.dispatch_point_id,
      retailerName: ord.retailer_name_raw,
      orderedQty: totalOrdered,
      issuedQty: totalIssued,
      excessQty: Math.max(0, totalIssued - totalOrdered),
      excessLineDetails: excessLines,
      creditExposure: exposure,
      timestamp: ord.dispatched_at || ord.delivered_at || ord.order_date,
    });
  }

  return alerts.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

export interface ClosingTransferDiscrepancyAlert {
  id: string;
  transferId: string;
  transferNumber: string;
  sourceDispatchPointId: string;
  sourceDispatchPointName: string;
  targetDispatchPointId: string;
  targetDispatchPointName: string;
  sentQty: number;
  receivedQty: number;
  varianceQty: number;
  proofImageUrl?: string | null;
  discrepancyNotes?: string | null;
  timestamp: string;
}

export function detectClosingTransferDiscrepancies(params: {
  stockTransfers: StockTransfer[];
  stockLedger: StockLedgerEntry[];
  dispatchPoints: DispatchPoint[];
}): ClosingTransferDiscrepancyAlert[] {
  const dpNameById = new Map((params.dispatchPoints || []).map((d) => [d.id, d.name]));
  const alerts: ClosingTransferDiscrepancyAlert[] = [];

  for (const tr of params.stockTransfers || []) {
    if (tr.status === 'CANCELLED') continue;
    const outEntries = (params.stockLedger || []).filter(
      (st) => st.entry_type === 'CLOSING_TRANSFER_OUT' && (st.transfer_id === tr.id || st.reference_doc_id === tr.id)
    );
    const inEntries = (params.stockLedger || []).filter(
      (st) => st.entry_type === 'CLOSING_TRANSFER_IN' && (st.transfer_id === tr.id || st.reference_doc_id === tr.id)
    );

    const ledgerOutQty = outEntries.reduce((s, e) => s + Math.max(0, Number(e.quantity) || 0), 0);
    const ledgerInQty = inEntries.reduce((s, e) => s + Math.max(0, Number(e.quantity) || 0), 0);

    const sentQty =
      tr.sent_qty !== undefined && tr.sent_qty !== null
        ? Number(tr.sent_qty) || 0
        : ledgerOutQty > 0
          ? ledgerOutQty
          : Number(tr.total_quantity) || 0;

    const hasExplicitReceived =
      (tr.received_at_central_qty !== undefined && tr.received_at_central_qty !== null) ||
      tr.status === 'RECEIVED' ||
      tr.status === 'COMPLETED' ||
      inEntries.length > 0;

    if (!hasExplicitReceived) continue;

    const receivedQty =
      tr.received_at_central_qty !== undefined && tr.received_at_central_qty !== null
        ? Number(tr.received_at_central_qty) || 0
        : inEntries.length > 0
          ? ledgerInQty
          : sentQty;

    if (receivedQty === sentQty && !tr.discrepancy_notes) continue;

    alerts.push({
      id: `tr_var_${tr.id}`,
      transferId: tr.id,
      transferNumber: tr.transfer_number,
      sourceDispatchPointId: tr.source_dispatch_point_id,
      sourceDispatchPointName:
        tr.source_dispatch_point_name || dpNameById.get(tr.source_dispatch_point_id) || tr.source_dispatch_point_id,
      targetDispatchPointId: tr.target_dispatch_point_id,
      targetDispatchPointName:
        tr.target_dispatch_point_name || dpNameById.get(tr.target_dispatch_point_id) || tr.target_dispatch_point_id,
      sentQty,
      receivedQty,
      varianceQty: receivedQty - sentQty,
      proofImageUrl: tr.proof_image_url || inEntries.find((e) => e.proof_image_url)?.proof_image_url || null,
      discrepancyNotes: tr.discrepancy_notes || inEntries.find((e) => e.dispute_reason)?.dispute_reason || null,
      timestamp: tr.completed_at || tr.updated_at || tr.created_at,
    });
  }

  return alerts.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}
