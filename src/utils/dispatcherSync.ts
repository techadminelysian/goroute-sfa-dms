import {
  Company,
  DispatchAllocation,
  DispatchAllocationLine,
  DispatchAllocationStatus,
  DispatchPoint,
  InwardReceipt,
  InwardReceiptItem,
  InwardReceiptStatus,
  Order,
  PrinciplePurchaseOrder,
  SKU,
  StockCorrectionRequest,
  StockCorrectionStatus,
  StockCorrectionType,
  StockEntryType,
  StockLedgerEntry,
  StockTransfer,
  StockTransferItem,
  StockTransferStatus,
} from '../types';
import { getISTDateString, getOrderEffectiveDispatchDate, normalizeTimestampToISO } from './dispatchBatching';
import { resolveOrderPrimaryDispatchPointId, UNMAPPED_DISPATCH_POINT_ID } from './dispatchRouting';

export function isStockAdditionEntry(entryType?: StockEntryType | string | null): boolean {
  return (
    entryType === 'INWARD' ||
    entryType === 'RETURN' ||
    entryType === 'CLOSING_TRANSFER_IN'
  );
}

export function isStockSubtractionEntry(entryType?: StockEntryType | string | null): boolean {
  return (
    entryType === 'DISPATCH_OUT' ||
    entryType === 'ADJUSTMENT_DAMAGE' ||
    entryType === 'CLOSING_TRANSFER_OUT'
  );
}

export function isStockCorrectionEntry(entryType?: StockEntryType | string | null): boolean {
  return entryType === 'INWARD_CORRECTION' || entryType === 'DISPATCH_CORRECTION';
}

export function calculateSignedStockDelta(
  entryType?: StockEntryType | string | null,
  quantity: number = 0,
  deltaQuantity?: number | null
): number {
  if (isStockCorrectionEntry(entryType)) {
    if (deltaQuantity !== undefined && deltaQuantity !== null && !Number.isNaN(Number(deltaQuantity))) {
      return Number(deltaQuantity);
    }
    const rawQty = Number(quantity) || 0;
    return rawQty;
  }
  const qty = Math.max(0, Number(quantity) || 0);
  if (isStockAdditionEntry(entryType)) return qty;
  if (isStockSubtractionEntry(entryType)) return -qty;
  return 0;
}

export function getStockLedgerEntrySignedDelta(entry: Pick<StockLedgerEntry, 'entry_type' | 'quantity' | 'delta_quantity'>): number {
  return calculateSignedStockDelta(entry.entry_type, entry.quantity, entry.delta_quantity);
}

export function mapPOStatusToInwardReceiptStatus(poStatus?: PrinciplePurchaseOrder['status'] | string | null): InwardReceiptStatus {
  const normalized = String(poStatus || '').toUpperCase();
  if (normalized === 'INWARDED_AT_DEPOT' || normalized === 'INWARDED' || normalized === 'RECEIVED') {
    return 'INWARDED';
  }
  if (normalized === 'DISPATCHED_BY_PRINCIPLE' || normalized === 'IN_TRANSIT') {
    return 'IN_TRANSIT';
  }
  if (normalized === 'CANCELLED') {
    return 'CANCELLED';
  }
  return 'PENDING';
}

export function resolveDispatchPointForPO(
  po: PrinciplePurchaseOrder,
  companies: Company[] = [],
  dispatchPoints: DispatchPoint[] = []
): { dispatchPointId: string; dispatchPointName: string | null } {
  const company = companies.find((c) => c.id === po.company_id);
  const candidateId =
    po.depot_id ||
    company?.dispatch_point_id ||
    dispatchPoints.find((dp) => dp.is_central_warehouse)?.id ||
    dispatchPoints[0]?.id ||
    UNMAPPED_DISPATCH_POINT_ID;

  const matchedDp = dispatchPoints.find((dp) => dp.id === candidateId);
  return {
    dispatchPointId: candidateId,
    dispatchPointName: matchedDp?.name || company?.dispatch_point_name || null,
  };
}

export function buildInwardReceiptFromPO(
  po: PrinciplePurchaseOrder,
  companies: Company[] = [],
  dispatchPoints: DispatchPoint[] = [],
  receivedQtyOverride?: number
): InwardReceipt {
  const now = new Date().toISOString();
  const { dispatchPointId, dispatchPointName } = resolveDispatchPointForPO(po, companies, dispatchPoints);
  const receiptStatus = mapPOStatusToInwardReceiptStatus(po.status);

  const items: InwardReceiptItem[] = (po.items || []).map((item) => {
    const expected = Number(item.total_quantity ?? item.demanded_quantity ?? 0) || 0;
    const received =
      receiptStatus === 'INWARDED'
        ? receivedQtyOverride !== undefined && po.total_quantity > 0
          ? Math.round((receivedQtyOverride / po.total_quantity) * expected)
          : expected
        : 0;
    return {
      sku_id: item.sku_id,
      sku_code: item.sku_code || '',
      sku_name: item.sku_name,
      pack_size: item.pack_size || '',
      expected_quantity: expected,
      received_quantity: received,
      purchase_price: Number(item.purchase_price ?? item.master_landing_price ?? 0) || 0,
      total_amount: Number(item.total_amount) || 0,
    };
  });

  return {
    id: `inw_${po.id}`,
    tenant_id: po.tenant_id || 'tenant_ms_enterprises',
    dispatch_point_id: dispatchPointId,
    dispatch_point_name: dispatchPointName,
    po_id: po.id,
    po_number: po.po_number,
    company_id: po.company_id,
    company_name: po.company_name,
    company_code: po.company_code,
    status: receiptStatus,
    items,
    total_quantity: Number(po.total_quantity) || items.reduce((s, i) => s + i.expected_quantity, 0),
    total_amount: Number(po.total_amount) || items.reduce((s, i) => s + i.total_amount, 0),
    linked_order_ids: Array.isArray(po.linked_order_ids) ? [...po.linked_order_ids] : [],
    transporter_lr_no: po.transporter_lr_no || null,
    vehicle_no: po.vehicle_no || null,
    created_at: po.created_at || now,
    updated_at: now,
  };
}

export function normalizeInwardReceipt(
  docId: string,
  raw: Record<string, any>
): InwardReceipt {
  const items: InwardReceiptItem[] = Array.isArray(raw.items)
    ? raw.items.map((it: any) => ({
        sku_id: String(it.sku_id || ''),
        sku_code: String(it.sku_code || ''),
        sku_name: String(it.sku_name || ''),
        pack_size: String(it.pack_size || ''),
        expected_quantity: Number(it.expected_quantity ?? it.total_quantity ?? 0) || 0,
        received_quantity: Number(it.received_quantity ?? it.actual_received_qty ?? 0) || 0,
        purchase_price: Number(it.purchase_price ?? 0) || 0,
        total_amount: Number(it.total_amount ?? 0) || 0,
        variance_reason: it.variance_reason || null,
      }))
    : [];

  return {
    id: raw.id || docId,
    tenant_id: raw.tenant_id || 'tenant_ms_enterprises',
    dispatch_point_id: raw.dispatch_point_id || raw.depot_id || UNMAPPED_DISPATCH_POINT_ID,
    dispatch_point_name: raw.dispatch_point_name || null,
    po_id: raw.po_id || '',
    po_number: raw.po_number || '',
    company_id: raw.company_id || '',
    company_name: raw.company_name || '',
    company_code: raw.company_code || undefined,
    status: mapPOStatusToInwardReceiptStatus(raw.status),
    items,
    total_quantity:
      Number(raw.total_quantity) || items.reduce((s, i) => s + i.expected_quantity, 0),
    total_received_quantity:
      raw.total_received_quantity !== undefined && raw.total_received_quantity !== null
        ? Number(raw.total_received_quantity)
        : items.reduce((s, i) => s + i.received_quantity, 0),
    total_amount:
      Number(raw.total_amount) || items.reduce((s, i) => s + i.total_amount, 0),
    linked_order_ids: Array.isArray(raw.linked_order_ids) ? raw.linked_order_ids : [],
    transporter_lr_no: raw.transporter_lr_no || null,
    vehicle_no: raw.vehicle_no || null,
    challan_photo_url: raw.challan_photo_url || raw.proof_image_url || null,
    proof_image_url: raw.proof_image_url || raw.challan_photo_url || null,
    created_at: raw.created_at || new Date().toISOString(),
    updated_at: raw.updated_at || raw.created_at || new Date().toISOString(),
  };
}

export function mapOrderStatusToDispatchAllocationStatus(order: Order): DispatchAllocationStatus {
  if (order.status === 'CANCELLED') return 'CANCELLED';
  if (order.status === 'DELIVERED') return 'DELIVERED';
  if (order.status === 'DISPATCHED' || Boolean(order.dispatched_at)) return 'DISPATCHED';
  return 'QUEUED';
}

export function isOrderEligibleForDispatchAllocation(order: Order): boolean {
  return (
    order.status === 'CONFIRMED' ||
    order.status === 'READY_FOR_DISPATCH' ||
    order.status === 'DISPATCHED' ||
    order.status === 'DELIVERED' ||
    order.status === 'INVOICED' ||
    order.status === 'APPROVED' ||
    order.status === 'PO_GENERATED' ||
    order.status === 'PUNCHED_TO_PRINCIPAL' ||
    order.status === 'PRINCIPAL_DISPATCHED'
  );
}

export function buildDispatchAllocationFromOrder(
  order: Order,
  companies: Company[] = [],
  skus: SKU[] = [],
  dispatchPoints: DispatchPoint[] = []
): DispatchAllocation {
  const now = new Date().toISOString();
  const resolvedDpId =
    companies.length > 0
      ? resolveOrderPrimaryDispatchPointId(order, companies, skus, dispatchPoints)
      : order.dispatch_point_id || UNMAPPED_DISPATCH_POINT_ID;
  const effectiveDpId =
    resolvedDpId !== UNMAPPED_DISPATCH_POINT_ID
      ? resolvedDpId
      : order.dispatch_point_id || UNMAPPED_DISPATCH_POINT_ID;
  const dp = dispatchPoints.find((d) => d.id === effectiveDpId);
  const effDate = getOrderEffectiveDispatchDate(order);

  const lines: DispatchAllocationLine[] = (order.lines || []).map((l) => {
    const sku = skus.find((s) => s.id === l.sku_id);
    const orderedQty = Number(l.ordered_qty ?? l.verified_quantity ?? l.quantity) || 0;
    const issuedQty = l.issued_qty ?? l.issued_quantity ?? null;
    const qty = issuedQty !== null && issuedQty !== undefined ? Number(issuedQty) || 0 : orderedQty;
    return {
      line_id: l.id,
      sku_id: l.sku_id,
      sku_code: sku?.code || '',
      sku_name: l.sku_name,
      quantity: qty,
      ordered_qty: orderedQty,
      issued_qty: issuedQty !== null && issuedQty !== undefined ? Number(issuedQty) : null,
      issued_quantity: issuedQty !== null && issuedQty !== undefined ? Number(issuedQty) : null,
      unit_price: Number(l.unit_price) || 0,
      total: Number(l.total) || 0,
      company_id: l.company_id || sku?.company_id || order.company_id,
    };
  });

  const totalQuantity = lines.reduce((sum, l) => sum + l.quantity, 0);

  return {
    id: `da_${order.id}`,
    tenant_id: order.tenant_id || 'tenant_ms_enterprises',
    dispatch_point_id: effectiveDpId,
    dispatch_point_name: dp?.name || order.dispatch_point_name || null,
    dispatch_batch_id: order.dispatch_batch_id || `BATCH-${effDate}`,
    dispatch_date: effDate,
    order_id: order.id,
    order_number: order.order_number,
    status: mapOrderStatusToDispatchAllocationStatus(order),
    fulfillment_source: order.fulfillment_source || null,
    retailer_id: order.retailer_id || null,
    retailer_name: order.retailer_name_raw || 'Retail Outlet',
    order_source_role: order.order_source_role,
    created_by_user_id: order.created_by_user_id || null,
    commission_agent_id: order.commission_agent_id || null,
    billing_executive_id: order.billing_executive_id || null,
    company_id: order.company_id,
    company_ids: order.company_ids,
    total_quantity: totalQuantity,
    total_amount: Number(order.total_amount) || 0,
    lines,
    confirmed_at: order.confirmed_at || null,
    dispatched_at: order.dispatched_at || null,
    delivered_at: order.delivered_at || null,
    delivered_by: order.delivered_by || null,
    updated_at: now,
  };
}

export function normalizeDispatchAllocation(
  docId: string,
  raw: Record<string, any>
): DispatchAllocation {
  const lines: DispatchAllocationLine[] = Array.isArray(raw.lines)
    ? raw.lines.map((l: any) => {
        const orderedQty = Number(l.ordered_qty ?? l.verified_quantity ?? l.quantity ?? 0) || 0;
        const rawIssued = l.issued_qty ?? l.issued_quantity ?? null;
        const issuedQty = rawIssued !== null && rawIssued !== undefined ? Number(rawIssued) : null;
        return {
          line_id: String(l.line_id || l.id || ''),
          sku_id: String(l.sku_id || ''),
          sku_code: l.sku_code ? String(l.sku_code) : undefined,
          sku_name: String(l.sku_name || ''),
          quantity: issuedQty !== null ? issuedQty : Number(l.quantity ?? l.verified_quantity ?? 0) || 0,
          ordered_qty: orderedQty,
          issued_qty: issuedQty,
          issued_quantity: issuedQty,
          unit_price: Number(l.unit_price ?? 0) || 0,
          total: Number(l.total ?? 0) || 0,
          company_id: l.company_id ? String(l.company_id) : undefined,
        };
      })
    : [];

  const statusUpper = String(raw.status || 'QUEUED').toUpperCase();
  const status: DispatchAllocationStatus =
    statusUpper === 'DELIVERED' ||
    statusUpper === 'DISPATCHED' ||
    statusUpper === 'CANCELLED'
      ? (statusUpper as DispatchAllocationStatus)
      : 'QUEUED';

  const normDispatchDate =
    getISTDateString(raw.dispatch_date) || normalizeTimestampToISO(raw.dispatch_date) || '';
  const normConfirmedAt = normalizeTimestampToISO(raw.confirmed_at);
  const normDispatchedAt = normalizeTimestampToISO(raw.dispatched_at);
  const normDeliveredAt = normalizeTimestampToISO(raw.delivered_at);
  const normUpdatedAt = normalizeTimestampToISO(raw.updated_at) || new Date().toISOString();
  const batchDatePart = normDispatchDate ? getISTDateString(normDispatchDate) : '';

  return {
    id: raw.id || docId,
    tenant_id: raw.tenant_id || 'tenant_ms_enterprises',
    dispatch_point_id: raw.dispatch_point_id || UNMAPPED_DISPATCH_POINT_ID,
    dispatch_point_name: raw.dispatch_point_name || null,
    dispatch_batch_id: raw.dispatch_batch_id || (batchDatePart ? `BATCH-${batchDatePart}` : ''),
    dispatch_date: normDispatchDate,
    order_id: raw.order_id || '',
    order_number: raw.order_number || '',
    status,
    fulfillment_source: raw.fulfillment_source || null,
    retailer_id: raw.retailer_id || null,
    retailer_name: raw.retailer_name || '',
    order_source_role: raw.order_source_role || undefined,
    created_by_user_id: raw.created_by_user_id || null,
    commission_agent_id: raw.commission_agent_id || null,
    billing_executive_id: raw.billing_executive_id || null,
    company_id: raw.company_id || '',
    company_ids: Array.isArray(raw.company_ids) ? raw.company_ids : undefined,
    total_quantity: Number(raw.total_quantity) || lines.reduce((s, l) => s + l.quantity, 0),
    total_amount: Number(raw.total_amount) || 0,
    lines,
    confirmed_at: normConfirmedAt,
    dispatched_at: normDispatchedAt,
    delivered_at: normDeliveredAt,
    delivered_by: raw.delivered_by || null,
    updated_at: normUpdatedAt,
  };
}

export function normalizeStockTransfer(
  docId: string,
  raw: Record<string, any>
): StockTransfer {
  const items: StockTransferItem[] = Array.isArray(raw.items)
    ? raw.items.map((it: any) => ({
        sku_id: String(it.sku_id || ''),
        sku_code: it.sku_code ? String(it.sku_code) : undefined,
        sku_name: String(it.sku_name || ''),
        quantity: Number(it.quantity ?? 0) || 0,
        sent_qty: it.sent_qty !== undefined ? Number(it.sent_qty) || 0 : Number(it.quantity ?? 0) || 0,
        received_at_central_qty:
          it.received_at_central_qty !== undefined && it.received_at_central_qty !== null
            ? Number(it.received_at_central_qty)
            : undefined,
        company_id: it.company_id ? String(it.company_id) : undefined,
      }))
    : [];

  const statusUpper = String(raw.status || 'COMPLETED').toUpperCase();
  const allowedStatuses: StockTransferStatus[] = [
    'INITIATED',
    'IN_TRANSIT',
    'RECEIVED',
    'COMPLETED',
    'CANCELLED',
  ];
  const status: StockTransferStatus = allowedStatuses.includes(statusUpper as StockTransferStatus)
    ? (statusUpper as StockTransferStatus)
    : 'COMPLETED';

  const totalQty = Number(raw.total_quantity) || items.reduce((s, i) => s + i.quantity, 0);

  return {
    id: raw.id || docId,
    tenant_id: raw.tenant_id || 'tenant_ms_enterprises',
    transfer_number: raw.transfer_number || docId,
    source_dispatch_point_id:
      raw.source_dispatch_point_id || raw.from_dispatch_point_id || UNMAPPED_DISPATCH_POINT_ID,
    source_dispatch_point_name:
      raw.source_dispatch_point_name || raw.from_dispatch_point_name || null,
    target_dispatch_point_id:
      raw.target_dispatch_point_id || raw.to_dispatch_point_id || UNMAPPED_DISPATCH_POINT_ID,
    target_dispatch_point_name:
      raw.target_dispatch_point_name || raw.to_dispatch_point_name || null,
    status,
    transfer_date:
      raw.transfer_date ||
      (typeof raw.created_at === 'string' ? raw.created_at.slice(0, 10) : new Date().toISOString().slice(0, 10)),
    items,
    total_quantity: totalQty,
    sent_qty: raw.sent_qty !== undefined ? Number(raw.sent_qty) || 0 : totalQty,
    received_at_central_qty:
      raw.received_at_central_qty !== undefined && raw.received_at_central_qty !== null
        ? Number(raw.received_at_central_qty)
        : undefined,
    initiated_by_user_id: raw.initiated_by_user_id || raw.created_by_user_id || null,
    received_by_user_id: raw.received_by_user_id || null,
    proof_image_url: raw.proof_image_url || null,
    discrepancy_notes: raw.discrepancy_notes || null,
    notes: raw.notes || undefined,
    created_at: raw.created_at || new Date().toISOString(),
    completed_at: raw.completed_at || null,
    updated_at: raw.updated_at || raw.completed_at || raw.created_at || new Date().toISOString(),
  };
}

export function normalizeStockCorrectionRequest(
  docId: string,
  raw: Record<string, any>
): StockCorrectionRequest {
  const corrTypeUpper = String(raw.correction_type || 'INWARD').toUpperCase();
  const correctionType: StockCorrectionType = corrTypeUpper === 'DISPATCH' ? 'DISPATCH' : 'INWARD';

  const statusUpper = String(raw.status || 'PENDING_ADMIN_APPROVAL').toUpperCase();
  const status: StockCorrectionStatus =
    statusUpper === 'APPROVED' || statusUpper === 'REJECTED'
      ? (statusUpper as StockCorrectionStatus)
      : 'PENDING_ADMIN_APPROVAL';

  const originalQty = Math.max(0, Number(raw.original_qty ?? raw.original_quantity ?? 0) || 0);
  const correctedQty = Math.max(0, Number(raw.corrected_qty ?? raw.corrected_quantity ?? 0) || 0);
  const computedDelta = correctedQty - originalQty;

  return {
    id: raw.id || docId,
    tenant_id: raw.tenant_id || 'tenant_ms_enterprises',
    dispatch_point_id: raw.dispatch_point_id || UNMAPPED_DISPATCH_POINT_ID,
    dispatch_point_name: raw.dispatch_point_name || null,
    correction_type: correctionType,
    reference_doc_id: raw.reference_doc_id || raw.order_id || raw.inward_receipt_id || '',
    reference_doc_number: raw.reference_doc_number || raw.order_number || null,
    original_ledger_entry_id: raw.original_ledger_entry_id || null,
    order_id: raw.order_id || null,
    order_number: raw.order_number || null,
    inward_receipt_id: raw.inward_receipt_id || null,
    sku_id: String(raw.sku_id || ''),
    sku_name: String(raw.sku_name || ''),
    original_qty: originalQty,
    corrected_qty: correctedQty,
    delta_qty: raw.delta_qty !== undefined && raw.delta_qty !== null ? Number(raw.delta_qty) : computedDelta,
    reason: String(raw.reason || ''),
    proof_image_url: raw.proof_image_url || raw.challan_photo_url || null,
    status,
    requested_by_user_id: String(raw.requested_by_user_id || ''),
    requested_by_name: String(raw.requested_by_name || 'Dispatcher'),
    requested_by_role: raw.requested_by_role || 'DISPATCHER',
    requested_at: raw.requested_at || raw.created_at || new Date().toISOString(),
    reviewed_by_user_id: raw.reviewed_by_user_id || null,
    reviewed_by_name: raw.reviewed_by_name || null,
    reviewed_by_role: raw.reviewed_by_role || null,
    reviewed_at: raw.reviewed_at || null,
    rejection_reason: raw.rejection_reason || null,
    resulting_ledger_entry_id: raw.resulting_ledger_entry_id || null,
    created_at: raw.created_at || raw.requested_at || new Date().toISOString(),
    updated_at: raw.updated_at || raw.reviewed_at || raw.requested_at || new Date().toISOString(),
  };
}
