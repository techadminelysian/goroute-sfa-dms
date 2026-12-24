import { Order } from '../types';

export const DUPLICATE_ORDER_GUARD_WINDOW_MS = 30_000;

export function generateClientRequestId(prefix = 'creq'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export function normalizePartyKey(order: Pick<Order, 'retailer_id' | 'retailer_name_raw'>): string {
  const retailerId = String(order.retailer_id || '').trim();
  if (retailerId) return `id:${retailerId}`;
  return `name:${String(order.retailer_name_raw || '').trim().toLowerCase()}`;
}

export function buildOrderContentSignature(
  order: Pick<Order, 'tenant_id' | 'retailer_id' | 'retailer_name_raw' | 'created_by_user_id' | 'total_amount' | 'lines'>
): string {
  const tenantId = String(order.tenant_id || '').trim();
  const partyKey = normalizePartyKey(order);
  const userId = String(order.created_by_user_id || '').trim();
  const roundedTotal = Math.round((Number(order.total_amount) || 0) * 100);
  const lineParts = (order.lines || [])
    .map((l) => {
      const skuId = String(l.sku_id || '').trim();
      const qty = Math.round((Number(l.quantity) || 0) * 1000) / 1000;
      const price = Math.round((Number(l.unit_price) || 0) * 100);
      return `${skuId}:${qty}:${price}`;
    })
    .sort()
    .join('|');
  return `${tenantId}::${partyKey}::${userId}::${roundedTotal}::${lineParts}`;
}

export function parseOrderTimestampMs(order: Pick<Order, 'created_at' | 'order_date' | 'updated_at'>): number {
  const raw = order.created_at || order.updated_at || order.order_date;
  if (!raw) return 0;
  const parsed = Date.parse(String(raw));
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Finds an existing non-cancelled order (or all split sibling orders) that matches either:
 * 1. The exact `client_request_id` within the same tenant, OR
 * 2. The same tenant + party + user + rounded total + identical sorted SKU lines within `windowMs` (default 30s).
 */
export function findDuplicateOrders(
  existingOrders: Order[],
  candidate: Order,
  options?: { windowMs?: number; nowMs?: number }
): Order[] {
  const windowMs = options?.windowMs ?? DUPLICATE_ORDER_GUARD_WINDOW_MS;
  const nowMs = options?.nowMs ?? Date.now();
  const candidateTenant = String(candidate.tenant_id || '').trim();
  const candidateReqId = String(candidate.client_request_id || '').trim();

  // 1. Exact client_request_id idempotency (same tenant)
  if (candidateReqId) {
    const reqMatches = existingOrders.filter(
      (o) =>
        o.status !== 'CANCELLED' &&
        String(o.tenant_id || '').trim() === candidateTenant &&
        String(o.client_request_id || '').trim() === candidateReqId
    );
    if (reqMatches.length > 0) {
      return reqMatches;
    }
  }

  // 2. 30-second duplicate-content retry guard
  const candidateSig = buildOrderContentSignature(candidate);
  const candidateParentId = String(candidate.parent_order_id || '').trim();
  const contentMatches = existingOrders.filter((o) => {
    if (o.status === 'CANCELLED') return false;
    if (String(o.tenant_id || '').trim() !== candidateTenant) return false;
    // Allow sibling split orders from the exact same parent order id
    if (candidateParentId && String(o.parent_order_id || '').trim() === candidateParentId && o.id !== candidate.id) {
      return false;
    }
    const existingMs = parseOrderTimestampMs(o);
    // If order has no parseable timestamp (e.g. legacy), skip time-window match
    if (!existingMs || Math.abs(nowMs - existingMs) > windowMs) return false;
    return buildOrderContentSignature(o) === candidateSig;
  });

  if (contentMatches.length === 0) return [];

  // If the matched order belongs to a multi-DP split group, return all active siblings
  const matchedParentId = String(contentMatches[0].parent_order_id || '').trim();
  if (matchedParentId) {
    return existingOrders.filter(
      (o) =>
        o.status !== 'CANCELLED' &&
        String(o.tenant_id || '').trim() === candidateTenant &&
        String(o.parent_order_id || '').trim() === matchedParentId
    );
  }
  return [contentMatches[0]];
}

export function findDuplicateOrderForSingleUpsert(
  existingOrders: Order[],
  candidate: Order,
  options?: { windowMs?: number; nowMs?: number }
): Order | undefined {
  const windowMs = options?.windowMs ?? DUPLICATE_ORDER_GUARD_WINDOW_MS;
  const nowMs = options?.nowMs ?? Date.now();
  const candidateTenant = String(candidate.tenant_id || '').trim();
  const candidateReqId = String(candidate.client_request_id || '').trim();
  const candidateParentId = String(candidate.parent_order_id || '').trim();

  // First check exact ID / firestore_doc_id match (normal upsert)
  const exactId = existingOrders.find(
    (o) => o.id === candidate.id || (candidate.firestore_doc_id && o.firestore_doc_id === candidate.firestore_doc_id)
  );
  if (exactId) return exactId;

  // Check client_request_id + same dispatch point (or single order) so multi-DP splits don't collide with each other
  if (candidateReqId) {
    const reqMatch = existingOrders.find(
      (o) =>
        o.status !== 'CANCELLED' &&
        String(o.tenant_id || '').trim() === candidateTenant &&
        String(o.client_request_id || '').trim() === candidateReqId &&
        (!candidate.dispatch_point_id || !o.dispatch_point_id || o.dispatch_point_id === candidate.dispatch_point_id) &&
        (!candidateParentId || !o.parent_order_id || o.parent_order_id !== candidateParentId || o.dispatch_point_id === candidate.dispatch_point_id)
    );
    if (reqMatch) return reqMatch;
  }

  // 30-second duplicate-content retry guard (same DP / parent exclusion for legitimate splits)
  const candidateSig = buildOrderContentSignature(candidate);
  return existingOrders.find((o) => {
    if (o.status === 'CANCELLED') return false;
    if (String(o.tenant_id || '').trim() !== candidateTenant) return false;
    if (candidateParentId && String(o.parent_order_id || '').trim() === candidateParentId && o.id !== candidate.id) {
      return false;
    }
    const existingMs = parseOrderTimestampMs(o);
    if (!existingMs || Math.abs(nowMs - existingMs) > windowMs) return false;
    return buildOrderContentSignature(o) === candidateSig;
  });
}
