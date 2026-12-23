import { Company, DispatchAllocation, DispatchPoint, Order, SKU, StockLedgerEntry } from '../types';
import {
  resolveOrderPrimaryDispatchPointId,
  UNMAPPED_DISPATCH_POINT_ID,
  UNMAPPED_DISPATCH_POINT_LABEL,
} from './dispatchRouting';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_REGEX = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[\s,T]+(.*))?$/;

export type DateInputLike =
  | string
  | number
  | Date
  | { toDate?: () => Date; seconds?: number; nanoseconds?: number; _seconds?: number; _nanoseconds?: number }
  | null
  | undefined;

function formatValidCalendarYMD(y: number, m: number, d: number): string {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return '';
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return '';
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return '';
  }
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function extractEpochMs(input: DateInputLike): number | null {
  if (input === null || input === undefined || input === '') return null;

  if (input instanceof Date) {
    const ms = input.getTime();
    return Number.isNaN(ms) ? null : ms;
  }

  if (typeof input === 'number') {
    return Number.isFinite(input) && !Number.isNaN(new Date(input).getTime()) ? input : null;
  }

  if (typeof input === 'object') {
    const obj = input as Record<string, any>;
    if (typeof obj.toDate === 'function') {
      try {
        const dt = obj.toDate();
        if (dt instanceof Date && !Number.isNaN(dt.getTime())) {
          return dt.getTime();
        }
      } catch {
        return null;
      }
    }
    const rawSeconds =
      typeof obj.seconds === 'number'
        ? obj.seconds
        : typeof obj._seconds === 'number'
        ? obj._seconds
        : null;
    if (rawSeconds !== null && Number.isFinite(rawSeconds)) {
      const rawNanos =
        typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : typeof obj._nanoseconds === 'number'
          ? obj._nanoseconds
          : 0;
      const ms = rawSeconds * 1000 + Math.round((Number.isFinite(rawNanos) ? rawNanos : 0) / 1e6);
      return Number.isFinite(ms) ? ms : null;
    }
    return null;
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }

  return null;
}

/**
 * Normalizes Firestore Timestamp objects, Date instances, epoch ms, and DD-MM-YYYY / YYYY-MM-DD / ISO
 * strings into clean ISO-8601 (or preserved YYYY-MM-DD) strings during store/Firestore hydration.
 */
export function normalizeTimestampToISO(input: unknown): string | null {
  if (input === null || input === undefined || input === '') return null;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;

    const ymdMatch = DATE_ONLY_REGEX.exec(trimmed);
    if (ymdMatch) {
      const validYmd = formatValidCalendarYMD(Number(ymdMatch[1]), Number(ymdMatch[2]), Number(ymdMatch[3]));
      return validYmd || null;
    }

    const dmyMatch = DMY_REGEX.exec(trimmed);
    if (dmyMatch) {
      const validYmd = formatValidCalendarYMD(Number(dmyMatch[3]), Number(dmyMatch[2]), Number(dmyMatch[1]));
      if (validYmd) {
        const timePart = (dmyMatch[4] || '').trim();
        if (timePart) {
          const parsedWithIsoDate = Date.parse(`${validYmd} ${timePart}`);
          if (!Number.isNaN(parsedWithIsoDate)) {
            return new Date(parsedWithIsoDate).toISOString();
          }
        }
        return validYmd;
      }
    }

    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : trimmed;
  }

  const ms = extractEpochMs(input as DateInputLike);
  if (ms === null) return null;
  return new Date(ms).toISOString();
}

/**
 * Converts a Date, Firestore Timestamp, epoch ms, YYYY-MM-DD, DD-MM-YYYY / DD/MM/YYYY, or ISO
 * string into YYYY-MM-DD in IST (Asia/Kolkata, UTC+5:30).
 * Returns '' when an explicit input is missing, empty, or unparseable so invalid past dates never
 * silently coerce to Today. When invoked with 0 arguments, returns Today's IST YYYY-MM-DD.
 */
export function getISTDateString(input?: DateInputLike): string {
  if (arguments.length === 0) {
    return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
  }

  if (input === null || input === undefined || input === '') {
    return '';
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return '';

    const ymdMatch = DATE_ONLY_REGEX.exec(trimmed);
    if (ymdMatch) {
      return formatValidCalendarYMD(Number(ymdMatch[1]), Number(ymdMatch[2]), Number(ymdMatch[3]));
    }

    const dmyMatch = DMY_REGEX.exec(trimmed);
    if (dmyMatch) {
      const validYmd = formatValidCalendarYMD(Number(dmyMatch[3]), Number(dmyMatch[2]), Number(dmyMatch[1]));
      if (!validYmd) return '';
      const timePart = (dmyMatch[4] || '').trim();
      if (timePart) {
        const parsedWithTime = Date.parse(`${validYmd}T${timePart}+05:30`);
        if (!Number.isNaN(parsedWithTime)) {
          return new Date(parsedWithTime + IST_OFFSET_MS).toISOString().slice(0, 10);
        }
        const parsedLoose = Date.parse(`${validYmd} ${timePart}`);
        if (!Number.isNaN(parsedLoose)) {
          return new Date(parsedLoose + IST_OFFSET_MS).toISOString().slice(0, 10);
        }
      }
      return validYmd;
    }
  }

  const utcMs = extractEpochMs(input);
  if (utcMs === null || Number.isNaN(utcMs)) {
    return '';
  }

  return new Date(utcMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Adds (or subtracts) calendar days to a YYYY-MM-DD string deterministically in UTC.
 */
export function addDaysToYYYYMMDD(ymd: string, days: number): string {
  const normalized = DATE_ONLY_REGEX.test(ymd) ? ymd : getISTDateString(ymd);
  if (!normalized) {
    return getISTDateString(new Date(Date.now() + days * 86400000));
  }
  const [yStr, mStr, dStr] = normalized.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (!y || !m || !d) {
    return getISTDateString(new Date(Date.now() + days * 86400000));
  }
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function getTodayISTDateString(now: Date = new Date()): string {
  return getISTDateString(now);
}

export function getTomorrowISTDateString(now: Date = new Date()): string {
  return addDaysToYYYYMMDD(getISTDateString(now), 1);
}

export interface NextDayDispatchAssignment {
  confirmed_at: string;
  dispatch_date: string;
  dispatch_batch_id: string;
}

/**
 * Assigns next-day dispatch_date (D + 1 in IST) strictly from the confirmation timestamp.
 * Orders confirmed between 00:00 and 23:59 IST on Day D map to dispatch_date = D + 1.
 */
export function computeNextDayDispatchAssignment(
  confirmationTimestamp?: string | Date
): NextDayDispatchAssignment {
  const confirmedAtIso =
    confirmationTimestamp instanceof Date
      ? confirmationTimestamp.toISOString()
      : typeof confirmationTimestamp === 'string' && confirmationTimestamp.trim()
      ? confirmationTimestamp.trim()
      : new Date().toISOString();

  const confirmDayIST = getISTDateString(confirmedAtIso) || getTodayISTDateString();
  const dispatchDate = addDaysToYYYYMMDD(confirmDayIST, 1);

  return {
    confirmed_at: confirmedAtIso,
    dispatch_date: dispatchDate,
    dispatch_batch_id: `BATCH-${dispatchDate}`,
  };
}

/**
 * Strict Stage Gate: Only post-confirmation orders (Principal PO CONFIRMED / DEPOT_STOCK CONFIRMED
 * or un-dispatched INVOICED orders) can enter a Dispatch Sheet.
 * Never returns true for PENDING_VERIFICATION or unconfirmed VERIFIED orders.
 */
export const ORDER_FORWARD_STATUS_RANK: Record<string, number> = {
  FLAGGED: 0,
  PENDING_VERIFICATION: 1,
  PUNCHED: 1,
  CLEARED: 1,
  VERIFIED: 5,
  VERIFIED_BY_BILLING: 5,
  APPROVED: 6,
  PO_GENERATED: 7,
  CONFIRMED: 10,
  READY_FOR_DISPATCH: 10,
  PUNCHED_TO_PRINCIPAL: 10,
  PRINCIPAL_DISPATCHED: 10,
  DISPATCHED: 11,
  DELIVERED: 12,
  INVOICED: 13,
  VERIFIED_AND_INVOICED: 13,
  CANCELLED: 99,
};

export function getOrderForwardStatusRank(status?: string | null): number {
  const key = String(status || '').trim().toUpperCase();
  return ORDER_FORWARD_STATUS_RANK[key] ?? 0;
}

export function formatAlreadyDeliveredConflictMessage(
  liveOrder?: Partial<Pick<Order, 'status' | 'delivery_proof_ref' | 'delivery_notes' | 'delivered_by'>> | null
): string {
  if (!liveOrder) {
    return 'Order has already moved past this stage.';
  }
  const proof = String(liveOrder.delivery_proof_ref || '').toUpperCase();
  const notes = String(liveOrder.delivery_notes || '');
  const actor = String(liveOrder.delivered_by || '');
  if (
    liveOrder.status === 'DELIVERED' &&
    (proof.startsWith('MOB-') ||
      notes.toLowerCase().includes('dispatcher mobile app') ||
      actor.toLowerCase().includes('dispatcher'))
  ) {
    return 'Order already marked Delivered via Dispatcher App';
  }
  if (
    liveOrder.status === 'DELIVERED' &&
    (proof.startsWith('SHEET-') || notes.toLowerCase().includes('offline dispatch sheet'))
  ) {
    return 'Order already marked Delivered via Offline Dispatch Sheet';
  }
  if (liveOrder.status === 'INVOICED' || liveOrder.status === 'VERIFIED_AND_INVOICED') {
    return 'Order is already Invoiced and closed.';
  }
  if (liveOrder.status === 'DELIVERED') {
    return 'Order already marked Delivered.';
  }
  return `Order is already in ${liveOrder.status} status.`;
}

export function isOrderStageEligibleForDispatchQueue(
  order: Order,
  options?: { includePreDispatchVerified?: boolean }
): boolean {
  if (!order) return false;
  const st = String(order.status || '').trim().toUpperCase();
  if (
    st === 'CANCELLED' ||
    st === 'DISPATCHED' ||
    st === 'DELIVERED' ||
    Boolean(order.dispatched_at) ||
    Boolean(order.delivered_at)
  ) {
    return false;
  }

  if (
    st === 'CONFIRMED' ||
    st === 'READY_FOR_DISPATCH' ||
    st === 'PUNCHED_TO_PRINCIPAL' ||
    st === 'PRINCIPAL_DISPATCHED' ||
    st === 'APPROVED' ||
    st === 'INVOICED' ||
    st === 'VERIFIED_AND_INVOICED'
  ) {
    return true;
  }

  if (options?.includePreDispatchVerified) {
    return (
      st === 'PO_GENERATED' ||
      st === 'VERIFIED' ||
      st === 'VERIFIED_BY_BILLING'
    );
  }

  return false;
}

/**
 * Checks whether an order has already been dispatched or delivered.
 * Note: INVOICED orders without dispatched_at/delivered_at remain eligible for physical dispatch.
 */
export function isOrderAlreadyDispatched(order: Order): boolean {
  if (!order) return false;
  const st = String(order.status || '').trim().toUpperCase();
  return (
    st === 'DISPATCHED' ||
    st === 'DELIVERED' ||
    Boolean(order.dispatched_at) ||
    Boolean(order.delivered_at)
  );
}

/**
 * Resolves the effective dispatch_date (YYYY-MM-DD in IST) for an order:
 * 1. Explicit `order.dispatch_date` (normalized to IST YYYY-MM-DD even if stored as ISO timestamp or Firestore Timestamp).
 * 2. Derived `D + 1` (IST) from `order.confirmed_at`.
 * 3. `order.dispatched_at` IST date when present without dispatch_date/confirmed_at.
 * 4. Legacy fallback (`verified_at`, `invoiced_at`, or `order_date` + 1 day) for historical confirmed orders
 *    created before dispatch_date stamping — cleanly isolating them into Prior Backlog.
 */
export function getOrderEffectiveDispatchDate(order: Order): string {
  const rawDispatchDate = (order as any).dispatch_date;
  const explicitDispatchYmd =
    typeof rawDispatchDate === 'string'
      ? rawDispatchDate.trim()
        ? getISTDateString(rawDispatchDate.trim())
        : ''
      : getISTDateString(rawDispatchDate);
  if (explicitDispatchYmd) {
    return explicitDispatchYmd;
  }

  const confirmedYmd = getISTDateString(order.confirmed_at);
  if (confirmedYmd) {
    return addDaysToYYYYMMDD(confirmedYmd, 1);
  }

  const dispatchedYmd = getISTDateString(order.dispatched_at);
  if (dispatchedYmd) {
    return dispatchedYmd;
  }

  const legacyAnchorYmd =
    getISTDateString(order.verified_at) ||
    getISTDateString(order.invoiced_at) ||
    getISTDateString(order.order_date);
  if (legacyAnchorYmd) {
    return addDaysToYYYYMMDD(legacyAnchorYmd, 1);
  }

  return getTodayISTDateString();
}

export interface PartitionedDispatchOrders {
  targetDispatchDate: string;
  freshBatchOrders: Order[];
  priorBacklogOrders: Order[];
  futureScheduledOrders: Order[];
  dispatchedForDateOrders: Order[];
}

/**
 * Partitions confirmed orders strictly by `targetDispatchDate` (default Tomorrow IST):
 * - freshBatchOrders: un-dispatched confirmed orders scheduled strictly for `targetDispatchDate`
 * - priorBacklogOrders: older un-dispatched confirmed orders (`dispatch_date < targetDispatchDate`)
 * - futureScheduledOrders: orders scheduled for dates after `targetDispatchDate`
 * - dispatchedForDateOrders: already-dispatched orders belonging to `targetDispatchDate`
 */
export function partitionDispatchOrdersForDate(
  orders: Order[],
  targetDispatchDate: string = getTomorrowISTDateString()
): PartitionedDispatchOrders {
  const normalizedTarget =
    (DATE_ONLY_REGEX.test(targetDispatchDate) ? targetDispatchDate : getISTDateString(targetDispatchDate)) ||
    getTomorrowISTDateString();

  const freshBatchOrders: Order[] = [];
  const priorBacklogOrders: Order[] = [];
  const futureScheduledOrders: Order[] = [];
  const dispatchedForDateOrders: Order[] = [];

  for (const ord of orders || []) {
    if (!ord || String(ord.status || '').trim().toUpperCase() === 'CANCELLED') continue;

    const effDate = getOrderEffectiveDispatchDate(ord);

    if (isOrderAlreadyDispatched(ord)) {
      if (effDate === normalizedTarget) {
        dispatchedForDateOrders.push(ord);
      }
      continue;
    }

    if (!isOrderStageEligibleForDispatchQueue(ord)) {
      continue;
    }

    if (effDate === normalizedTarget) {
      freshBatchOrders.push(ord);
    } else if (effDate < normalizedTarget) {
      priorBacklogOrders.push(ord);
    } else {
      futureScheduledOrders.push(ord);
    }
  }

  return {
    targetDispatchDate: normalizedTarget,
    freshBatchOrders,
    priorBacklogOrders,
    futureScheduledOrders,
    dispatchedForDateOrders,
  };
}

export interface ConsolidatedDispatchSheetResult extends PartitionedDispatchOrders {
  isPastDate: boolean;
  manifestOrders: Order[];
}

/**
 * Reconstructs the Consolidated Dispatch Sheet for any target IST date (past, today, or future).
 * When viewing a past date (`targetDate < todayIST`), always includes all non-cancelled
 * scheduled, verified/PO-generated, dispatched, delivered, and invoiced orders matching that IST date across
 * order timestamps, dispatch allocations, and DISPATCH_OUT ledger entries.
 */
export function getConsolidatedDispatchOrdersForDate(params: {
  orders: Order[];
  targetDate: string;
  includeAlreadyDispatched?: boolean;
  dispatchAllocations?: DispatchAllocation[];
  stockLedger?: StockLedgerEntry[];
  todayIST?: string;
}): ConsolidatedDispatchSheetResult {
  const {
    orders = [],
    targetDate,
    includeAlreadyDispatched = false,
    dispatchAllocations = [],
    stockLedger = [],
    todayIST = getTodayISTDateString(),
  } = params;

  const normalizedTarget = getISTDateString(targetDate) || todayIST;
  const isPastDate = normalizedTarget < todayIST;
  const partitioned = partitionDispatchOrdersForDate(orders, normalizedTarget);

  if (!isPastDate && !includeAlreadyDispatched) {
    return {
      ...partitioned,
      isPastDate,
      manifestOrders: partitioned.freshBatchOrders,
    };
  }

  const allocationMatchedOrderIds = new Set<string>();
  const allocationMatchedOrderNumbers = new Set<string>();
  for (const alloc of dispatchAllocations) {
    if (!alloc || String(alloc.status || '').trim().toUpperCase() === 'CANCELLED') continue;
    const allocDispatchYmd = getISTDateString(alloc.dispatch_date);
    const allocDispatchedYmd = getISTDateString(alloc.dispatched_at);
    const allocDateMatches =
      (allocDispatchYmd !== '' && allocDispatchYmd === normalizedTarget) ||
      (allocDispatchedYmd !== '' && allocDispatchedYmd === normalizedTarget);
    if (allocDateMatches) {
      if (alloc.order_id) allocationMatchedOrderIds.add(alloc.order_id);
      if (alloc.order_number) allocationMatchedOrderNumbers.add(alloc.order_number);
    }
  }

  const ledgerMatchedOrderIds = new Set<string>();
  const ledgerMatchedOrderNumbers = new Set<string>();
  for (const st of stockLedger) {
    if (!st || st.entry_type !== 'DISPATCH_OUT') continue;
    const ledgerYmd = getISTDateString(st.timestamp);
    if (!ledgerYmd || ledgerYmd !== normalizedTarget) continue;
    if (st.linked_order_id) ledgerMatchedOrderIds.add(st.linked_order_id);
    if (st.reference_doc_type === 'ORDER' && st.reference_doc_id) {
      ledgerMatchedOrderNumbers.add(st.reference_doc_id);
    }
  }

  const matchedManifestOrders: Order[] = [];
  const seenIds = new Set<string>();

  const pushUnique = (ord: Order) => {
    const key = ord.id || ord.order_number;
    if (!key || seenIds.has(key)) return;
    seenIds.add(key);
    matchedManifestOrders.push(ord);
  };

  partitioned.freshBatchOrders.forEach(pushUnique);
  partitioned.dispatchedForDateOrders.forEach(pushUnique);

  for (const ord of orders) {
    if (!ord || String(ord.status || '').trim().toUpperCase() === 'CANCELLED') continue;
    const isDispatchLifecycleOrder =
      isOrderStageEligibleForDispatchQueue(ord, { includePreDispatchVerified: isPastDate }) ||
      isOrderAlreadyDispatched(ord);
    if (!isDispatchLifecycleOrder) continue;

    const effDate = getOrderEffectiveDispatchDate(ord);
    const matchesOrderDates =
      effDate === normalizedTarget ||
      getISTDateString(ord.dispatch_date) === normalizedTarget ||
      getISTDateString(ord.dispatched_at) === normalizedTarget ||
      (isPastDate &&
        (getISTDateString(ord.delivered_at) === normalizedTarget ||
          getISTDateString(ord.delivery_date) === normalizedTarget ||
          getISTDateString(ord.confirmed_at) === normalizedTarget ||
          getISTDateString(ord.invoiced_at) === normalizedTarget ||
          getISTDateString(ord.order_date) === normalizedTarget ||
          getISTDateString(ord.created_at) === normalizedTarget));

    const matchesAllocOrLedger =
      Boolean(ord.id && (allocationMatchedOrderIds.has(ord.id) || ledgerMatchedOrderIds.has(ord.id))) ||
      Boolean(
        ord.order_number &&
          (allocationMatchedOrderNumbers.has(ord.order_number) ||
            ledgerMatchedOrderNumbers.has(ord.order_number))
      );

    if (matchesOrderDates || matchesAllocOrLedger) {
      pushUnique(ord);
    }
  }

  return {
    ...partitioned,
    isPastDate,
    dispatchedForDateOrders: matchedManifestOrders.filter((o) => isOrderAlreadyDispatched(o)),
    manifestOrders: matchedManifestOrders,
  };
}

export interface DispatchBatchSummary {
  batchId: string;
  dispatchDate: string;
  dispatchPointId: string;
  dispatchPointName: string;
  dispatchPointCode: string;
  totalOrders: number;
  dispatchedCount: number;
  pendingCount: number;
  invoicedCount: number;
  totalUnits: number;
  totalValue: number;
  status: 'FINALIZED' | 'PARTIAL' | 'QUEUED';
  companyNames: string[];
  partyNames: string[];
  orders: Order[];
}

/**
 * Builds daily dispatch batch history summaries grouped by (dispatch_date x dispatch_point_id)
 * for audit & reporting across confirmed, invoiced, and dispatched batches.
 */
export function buildDispatchBatchHistorySummaries(
  orders: Order[],
  dispatchPoints: DispatchPoint[] = [],
  companies: Company[] = [],
  skus: SKU[] = []
): DispatchBatchSummary[] {
  const map = new Map<string, DispatchBatchSummary>();

  for (const ord of orders || []) {
    if (!ord || ord.status === 'CANCELLED') continue;
    const isConfirmedOrPost =
      isOrderStageEligibleForDispatchQueue(ord) || isOrderAlreadyDispatched(ord);
    if (!isConfirmedOrPost) continue;

    const dispatchDate = getOrderEffectiveDispatchDate(ord);
    const resolvedDpId = resolveOrderPrimaryDispatchPointId(ord, companies, skus, dispatchPoints);
    const dpObj = resolvedDpId !== UNMAPPED_DISPATCH_POINT_ID
      ? dispatchPoints.find((d) => d.id === resolvedDpId)
      : undefined;
    const dpId = dpObj ? dpObj.id : UNMAPPED_DISPATCH_POINT_ID;
    const key = `${dispatchDate}__${dpId}`;

    let entry = map.get(key);
    if (!entry) {
      entry = {
        batchId: ord.dispatch_batch_id || `BATCH-${dispatchDate}`,
        dispatchDate,
        dispatchPointId: dpId,
        dispatchPointName: dpObj?.name || UNMAPPED_DISPATCH_POINT_LABEL,
        dispatchPointCode: dpObj?.code || 'UNMAPPED',
        totalOrders: 0,
        dispatchedCount: 0,
        pendingCount: 0,
        invoicedCount: 0,
        totalUnits: 0,
        totalValue: 0,
        status: 'QUEUED',
        companyNames: [],
        partyNames: [],
        orders: [],
      };
      map.set(key, entry);
    }

    entry.totalOrders += 1;
    if (isOrderAlreadyDispatched(ord)) {
      entry.dispatchedCount += 1;
    } else {
      entry.pendingCount += 1;
    }
    if (ord.status === 'INVOICED' || Boolean(ord.invoiced_at)) {
      entry.invoicedCount += 1;
    }

    const orderUnits = (ord.lines || []).reduce(
      (sum, l) => sum + (l.verified_quantity != null ? Number(l.verified_quantity) : Number(l.quantity) || 0),
      0
    );
    entry.totalUnits += orderUnits;
    entry.totalValue += Number(ord.total_amount) || 0;

    if (ord.retailer_name_raw && !entry.partyNames.includes(ord.retailer_name_raw)) {
      entry.partyNames.push(ord.retailer_name_raw);
    }

    (ord.lines || []).forEach((l) => {
      const compId = l.company_id || skus.find((s) => s.id === l.sku_id)?.company_id || ord.company_id;
      const comp = companies.find((c) => c.id === compId);
      const compLabel = comp?.name || l.company_name;
      if (compLabel && !entry!.companyNames.includes(compLabel)) {
        entry!.companyNames.push(compLabel);
      }
    });

    entry.orders.push(ord);
  }

  const list = Array.from(map.values()).map((entry) => {
    const status: DispatchBatchSummary['status'] =
      entry.pendingCount === 0 && entry.dispatchedCount > 0
        ? 'FINALIZED'
        : entry.dispatchedCount > 0
        ? 'PARTIAL'
        : 'QUEUED';
    return {
      ...entry,
      totalValue: Math.round(entry.totalValue * 100) / 100,
      status,
    };
  });

  return list.sort((a, b) => {
    const dateCmp = b.dispatchDate.localeCompare(a.dispatchDate);
    if (dateCmp !== 0) return dateCmp;
    return a.dispatchPointName.localeCompare(b.dispatchPointName);
  });
}
