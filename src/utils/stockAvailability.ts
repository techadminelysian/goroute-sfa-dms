import {
  Company,
  DispatchAllocation,
  DispatchPoint,
  DistributorInstitution,
  Invoice,
  InwardReceipt,
  Order,
  Payment,
  Retailer,
  SKU,
  StockLedgerEntry,
  StockTransfer,
  User,
} from '../types';
import { OrderCreditExposureSummary, resolveOrderCreditExposure } from './creditLedger';
import { resolveDispatchPointIdForCompany, resolveOrderPrimaryDispatchPointId, UNMAPPED_DISPATCH_POINT_ID } from './dispatchRouting';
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
    order.status === 'READY_FOR_DISPATCH' ||
    order.status === 'APPROVED' ||
    order.status === 'PO_GENERATED' ||
    order.status === 'PUNCHED_TO_PRINCIPAL' ||
    order.status === 'PRINCIPAL_DISPATCHED'
  );
}

/**
 * Determines whether an order physically reserves already-on-hand depot stock.
 * Strictly covers CONFIRMED, READY_FOR_DISPATCH, and APPROVED orders whose
 * DISPATCH_OUT has not yet occurred, and excludes un-inwarded Principal PO orders
 * (PO_GENERATED, PUNCHED_TO_PRINCIPAL, PRINCIPAL_DISPATCHED) so pending factory POs
 * never drain physical leftover warehouse stock on paper.
 */
export function isOrderReservingDepotStock(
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
    order.status === 'READY_FOR_DISPATCH' ||
    order.status === 'APPROVED'
  );
}

/**
 * Computes live depot stock availability per SKU at a given dispatch point:
 *   physicalOnHand = SUM(INWARD + RETURN + CLOSING_TRANSFER_IN) - SUM(DISPATCH_OUT + ADJUSTMENT_DAMAGE + CLOSING_TRANSFER_OUT)
 *   reservedUndispatched = SUM(lines of un-dispatched CONFIRMED/READY_FOR_DISPATCH/APPROVED orders at same depot)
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
    if (!isOrderReservingDepotStock(ord, stockLedger)) continue;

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
    const tentativeDeductions: Array<{ skuId: string; qty: number }> = [];

    for (const l of allLines) {
      const skuComp = l.company_id || skus.find((s) => s.id === l.sku_id)?.company_id;
      // Within a company card, lines of other companies cannot be fast-tracked silently unless evaluated too
      const isTargetCompanyLine = !companyId || companyId === 'ALL' || skuComp === companyId || !skuComp;
      const orderedQty = l.verified_quantity != null ? Number(l.verified_quantity) : Number(l.quantity) || 0;
      const avail = isTargetCompanyLine ? Math.max(0, rem[l.sku_id] || 0) : 0;
      const fulfillableQty = isTargetCompanyLine ? Math.min(orderedQty, avail) : 0;
      const shortageQty = Math.max(0, orderedQty - fulfillableQty);

      if (isTargetCompanyLine && fulfillableQty > 0) {
        tentativeDeductions.push({ skuId: l.sku_id, qty: fulfillableQty });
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

    // Only commit stock deduction when the entire order achieves FULL_STOCK;
    // partial-stock orders go through Net Principal PO and must never drain stock
    // needed by subsequent FULL_STOCK orders.
    if (status === 'FULL_STOCK') {
      for (const ded of tentativeDeductions) {
        rem[ded.skuId] = Math.max(0, (rem[ded.skuId] || 0) - ded.qty);
      }
    }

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

export interface NetPrincipalPoSkuPlanItem {
  dispatchPointId: string;
  companyId: string;
  skuId: string;
  skuCode: string;
  skuName: string;
  packSize: string;
  landingPrice: number;
  unitPriceAvg: number;
  totalVerifiedDemand: number;
  leftoverAvailable: number;
  netPoQuantity: number;
  coveredByStockQuantity: number;
  totalOrderValue: number;
  netPoLandingValue: number;
  linkedOrderIds: string[];
}

/**
 * Determines whether an order is still un-punched for a specific Principal Company.
 * Supports single-brand and MULTI-brand orders across VERIFIED, VERIFIED_BY_BILLING,
 * and PO_GENERATED (when that specific company has not yet been punched).
 */
export function isOrderUnpunchedForCompany(order: Order, companyId: string): boolean {
  if (!order || order.status === 'CANCELLED') return false;
  if (order.status === 'VERIFIED' || order.status === 'VERIFIED_BY_BILLING') {
    return true;
  }
  if (order.status === 'PO_GENERATED') {
    const punchedSet = new Set(order.po_punched_company_ids || []);
    const hasCompanyPo = Boolean(order.po_ids_by_company?.[companyId]);
    return !punchedSet.has(companyId) && !hasCompanyPo;
  }
  return false;
}

/**
 * Computes consolidated Net Principal PO requirements grouped by (dispatchPointId, companyId, skuId):
 *   totalVerifiedDemand = SUM(verified_quantity ?? quantity) across un-punched verified orders
 *   leftoverAvailable   = unreserved leftover depot stock at dispatchPointId
 *   netPoQuantity       = Math.max(0, totalVerifiedDemand - leftoverAvailable)
 *
 * Ensures single customer orders stay intact without -STK splitting while never over-ordering
 * stock that already sits leftover in the warehouse.
 */
export function computeNetPrincipalPoSkuPlan(params: {
  orders: Order[];
  companies: Company[];
  skus: SKU[];
  dispatchPoints?: DispatchPoint[];
  stockLedger: StockLedgerEntry[];
  companyId?: string;
  dispatchPointId?: string;
}): NetPrincipalPoSkuPlanItem[] {
  const {
    orders = [],
    companies = [],
    skus = [],
    dispatchPoints = [],
    stockLedger = [],
    companyId: filterCompanyId,
    dispatchPointId: filterDispatchPointId,
  } = params;

  const skuById = new Map<string, SKU>(skus.map((s) => [s.id, s]));
  const stockMapCache = new Map<string, Record<string, DepotSkuStockInfo>>();

  const getStockAvail = (dpId: string, skuId: string): number => {
    if (!dpId || dpId === UNMAPPED_DISPATCH_POINT_ID) return 0;
    let dpMap = stockMapCache.get(dpId);
    if (!dpMap) {
      dpMap = getDepotAvailableStockMap(dpId, stockLedger, orders);
      stockMapCache.set(dpId, dpMap);
    }
    return Math.max(0, dpMap[skuId]?.availableForConfirmation || 0);
  };

  interface Accumulator {
    dispatchPointId: string;
    companyId: string;
    skuId: string;
    skuCode: string;
    skuName: string;
    packSize: string;
    landingPrice: number;
    totalVerifiedDemand: number;
    totalOrderValue: number;
    linkedOrderIds: Set<string>;
  }

  const accumulators = new Map<string, Accumulator>();

  for (const ord of orders) {
    if (!ord || ord.status === 'CANCELLED') continue;
    const isEligibleStatus =
      ord.status === 'VERIFIED' ||
      ord.status === 'VERIFIED_BY_BILLING' ||
      ord.status === 'PO_GENERATED';
    if (!isEligibleStatus) continue;

    for (const line of ord.lines || []) {
      const skuObj = skuById.get(line.sku_id);
      const compId = line.company_id || skuObj?.company_id || (ord.company_id !== 'MULTI' ? ord.company_id : '') || '';
      if (!compId) continue;
      if (filterCompanyId && compId !== filterCompanyId) continue;
      if (!isOrderUnpunchedForCompany(ord, compId)) continue;

      const resolvedCompDpId = resolveDispatchPointIdForCompany(compId, companies, dispatchPoints);
      const dpId =
        resolvedCompDpId !== UNMAPPED_DISPATCH_POINT_ID
          ? resolvedCompDpId
          : (ord.dispatch_point_id || UNMAPPED_DISPATCH_POINT_ID);
      if (filterDispatchPointId && dpId !== filterDispatchPointId) continue;

      const qty = Math.max(0, Number(line.verified_quantity ?? line.quantity) || 0);
      if (qty <= 0) continue;

      const key = `${dpId}::${compId}::${line.sku_id}`;
      let acc = accumulators.get(key);
      if (!acc) {
        const landing =
          Number(skuObj?.landing_price ?? line.landing_price) ||
          Math.round((Number(line.unit_price) || 0) * 0.85 * 100) / 100;
        acc = {
          dispatchPointId: dpId,
          companyId: compId,
          skuId: line.sku_id,
          skuCode: skuObj?.code || 'SKU-00',
          skuName: line.sku_name || skuObj?.name || line.sku_id,
          packSize: skuObj?.pack_size || '1x12',
          landingPrice: landing,
          totalVerifiedDemand: 0,
          totalOrderValue: 0,
          linkedOrderIds: new Set<string>(),
        };
        accumulators.set(key, acc);
      }
      acc.totalVerifiedDemand += qty;
      acc.totalOrderValue += Number(line.total) || qty * (Number(line.unit_price) || 0);
      acc.linkedOrderIds.add(ord.id);
    }
  }

  const results: NetPrincipalPoSkuPlanItem[] = [];
  for (const acc of accumulators.values()) {
    const leftoverAvailable = getStockAvail(acc.dispatchPointId, acc.skuId);
    const netPoQuantity = Math.max(0, acc.totalVerifiedDemand - leftoverAvailable);
    const coveredByStockQuantity = Math.min(acc.totalVerifiedDemand, leftoverAvailable);
    const unitPriceAvg =
      acc.totalVerifiedDemand > 0
        ? Math.round((acc.totalOrderValue / acc.totalVerifiedDemand) * 100) / 100
        : 0;
    results.push({
      dispatchPointId: acc.dispatchPointId,
      companyId: acc.companyId,
      skuId: acc.skuId,
      skuCode: acc.skuCode,
      skuName: acc.skuName,
      packSize: acc.packSize,
      landingPrice: acc.landingPrice,
      unitPriceAvg,
      totalVerifiedDemand: acc.totalVerifiedDemand,
      leftoverAvailable,
      netPoQuantity,
      coveredByStockQuantity,
      totalOrderValue: Math.round(acc.totalOrderValue * 100) / 100,
      netPoLandingValue: Math.round(netPoQuantity * acc.landingPrice * 100) / 100,
      linkedOrderIds: Array.from(acc.linkedOrderIds),
    });
  }

  return results;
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
