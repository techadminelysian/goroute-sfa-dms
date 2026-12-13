import type {
  Company,
  DispatchPoint,
  Order,
  OrderStatus,
  Payment,
  SalesRepRemittanceEntry,
  User,
  UserRole,
} from '../types';
import { resolveEffectiveOrderSourceRole } from './caRoutingLogic';
import { resolveOrderPrimaryDispatchPointId } from './dispatchRouting';

/**
 * Confirmed business rule:
 * Sales Rep sales metrics (Today's Sales & Target vs Sales) count ONLY orders
 * that have reached CONFIRMED, DISPATCHED, or DELIVERED (plus INVOICED post-delivery
 * and legacy confirmed aliases). Draft/punched/verified/flagged/cancelled orders
 * are strictly excluded.
 */
export const SALES_REP_COUNTED_SALE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'CONFIRMED',
  'DISPATCHED',
  'DELIVERED',
  'INVOICED',
  'APPROVED',
  'PO_GENERATED',
  'PUNCHED_TO_PRINCIPAL',
  'PRINCIPAL_DISPATCHED',
]);

/**
 * Confirmed orders that are ready for Sales Rep pickup at the Dispatch Point
 * (before physical dispatch handover).
 */
export const SALES_REP_READY_FOR_PICKUP_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'CONFIRMED',
  'APPROVED',
  'PO_GENERATED',
  'PUNCHED_TO_PRINCIPAL',
  'PRINCIPAL_DISPATCHED',
]);

/**
 * Orders whose stock has left the depot / been picked up by or dispatched to the Sales Rep.
 */
export const SALES_REP_DISPATCHED_REMITTANCE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'DISPATCHED',
  'DELIVERED',
  'INVOICED',
]);

/**
 * Roles permitted to Verify, Flag, Unflag, or Adjust Sales Rep Remittances.
 * Billing Executives (BILLING) get read-only visibility only.
 */
export const CAN_VERIFY_REMITTANCE_ROLES: ReadonlySet<UserRole> = new Set([
  'ADMIN',
  'SUB_ADMIN',
  'ACCOUNTANT',
]);

export function canVerifySalesRepRemittance(role?: UserRole | string | null): boolean {
  if (!role) return false;
  return CAN_VERIFY_REMITTANCE_ROLES.has(String(role).toUpperCase() as UserRole);
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function getISTDateStringSafe(dateInput?: string | Date | null): string {
  const raw = dateInput instanceof Date ? dateInput : dateInput ? new Date(dateInput) : new Date();
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const ts = raw.getTime();
  if (Number.isNaN(ts)) {
    const nowIst = new Date(Date.now() + IST_OFFSET_MS);
    return nowIst.toISOString().split('T')[0];
  }
  return new Date(ts + IST_OFFSET_MS).toISOString().split('T')[0];
}

export function getISTMonthStringSafe(dateInput?: string | Date | null): string {
  return getISTDateStringSafe(dateInput).slice(0, 7);
}

export function normalizeRoundCurrency(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

export function isSalesRepCountedSaleOrder(order: Order): boolean {
  if (!order) return false;
  return SALES_REP_COUNTED_SALE_STATUSES.has(order.status);
}

export function isSalesRepOrderReadyForPickup(order: Order): boolean {
  if (!order) return false;
  return SALES_REP_READY_FOR_PICKUP_STATUSES.has(order.status);
}

export function isSalesRepOrderDispatchedForRemittance(order: Order): boolean {
  if (!order || order.status === 'CANCELLED') return false;
  if (SALES_REP_DISPATCHED_REMITTANCE_STATUSES.has(order.status)) return true;
  return Boolean(order.dispatched_at || order.picked_up_at);
}

export function isSalesRepOrderOwnedBy(
  order: Order,
  rep: Pick<User, 'id' | 'firestore_doc_id' | 'role'>,
  users: User[] = []
): boolean {
  const effectiveRole = resolveEffectiveOrderSourceRole(order, users);
  if (effectiveRole !== 'SALES_EXECUTIVE') return false;

  const repIds = new Set(
    [rep.id, rep.firestore_doc_id]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  );

  return Boolean(
    (order.created_by_user_id && repIds.has(order.created_by_user_id)) ||
      (order.commission_agent_id && repIds.has(order.commission_agent_id))
  );
}

export function isSalesRepRemittancePayment(payment: Payment): boolean {
  return payment?.payment_purpose === 'SALES_REP_REMITTANCE';
}

export function isPaymentForSalesRep(
  payment: Payment,
  rep: Pick<User, 'id' | 'firestore_doc_id'>
): boolean {
  if (!isSalesRepRemittancePayment(payment)) return false;
  const repIds = new Set(
    [rep.id, rep.firestore_doc_id]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  );
  return Boolean(
    (payment.remitted_by_user_id && repIds.has(payment.remitted_by_user_id)) ||
      (payment.retailer_id && repIds.has(payment.retailer_id))
  );
}

export function canonicalRemittanceOrderKey(
  orderId?: string | null,
  orderNumber?: string | null
): string | null {
  const raw = String(orderId || orderNumber || '').trim();
  if (!raw) return null;
  if (raw.startsWith('ord_')) return raw;
  const stripped = raw.replace(/^#/, '').trim();
  return stripped ? `ord_${stripped}` : null;
}

function getRemittanceEntryPrecedence(entry: SalesRepRemittanceEntry): number {
  const id = String(entry.id || '');
  if (entry.entry_type === 'STOCK_PICKUP_DEBIT') {
    if (id.startsWith('srl_pickup_ord_')) return 3;
    if (id.startsWith('srl_pickup_')) return 2;
    return 1;
  }
  if (entry.entry_type === 'REMITTANCE_VERIFIED_CREDIT') {
    if (id.startsWith('srl_remit_')) return 3;
    return 1;
  }
  return 2;
}

/**
 * Deduplicates sales_rep_remittance_ledger rows by canonical order key for STOCK_PICKUP_DEBIT
 * (eliminating legacy srl_pickup_#... vs srl_pickup_ord_... vs srrem_pickup_... duplicates)
 * and by payment_id for REMITTANCE_VERIFIED_CREDIT.
 */
export function deduplicateSalesRepRemittanceLedger(
  entries: SalesRepRemittanceEntry[] = []
): SalesRepRemittanceEntry[] {
  const byKey = new Map<string, SalesRepRemittanceEntry>();

  for (const rawEntry of entries) {
    if (!rawEntry) continue;
    let dedupeKey = `id:${rawEntry.id}`;
    let normalizedEntry = rawEntry;

    if (rawEntry.entry_type === 'STOCK_PICKUP_DEBIT') {
      const canonicalOrderId = canonicalRemittanceOrderKey(rawEntry.order_id, rawEntry.order_number);
      if (canonicalOrderId) {
        dedupeKey = `pickup:${rawEntry.sales_rep_id}:${canonicalOrderId}`;
        normalizedEntry =
          rawEntry.order_id === canonicalOrderId
            ? rawEntry
            : { ...rawEntry, order_id: canonicalOrderId };
      }
    } else if (rawEntry.entry_type === 'REMITTANCE_VERIFIED_CREDIT' && rawEntry.payment_id) {
      dedupeKey = `remit:${rawEntry.sales_rep_id}:${rawEntry.payment_id}`;
    }

    const existing = byKey.get(dedupeKey);
    if (!existing) {
      byKey.set(dedupeKey, normalizedEntry);
    } else {
      const incomingScore = getRemittanceEntryPrecedence(normalizedEntry);
      const existingScore = getRemittanceEntryPrecedence(existing);
      if (incomingScore > existingScore) {
        byKey.set(dedupeKey, normalizedEntry);
      }
    }
  }

  return Array.from(byKey.values());
}

export interface ReadyForPickupOrderSummary {
  order: Order;
  dispatchPointId: string;
  dispatchPointName: string;
  dispatchPointAddress: string;
  dispatchPointPhone: string;
}

export interface SalesRepLiveRemittanceBreakdown {
  pendingRemittance: number;
  totalDispatchedStockValue: number;
  totalVerifiedRemitted: number;
  pendingVerificationRemittance: number;
  dispatchedOrderCount: number;
  backfillOrderCount: number;
}

export function computeSalesRepLivePendingRemittance(params: {
  rep: User;
  remittanceLedger: SalesRepRemittanceEntry[];
  orders: Order[];
  payments: Payment[];
  users?: User[];
}): SalesRepLiveRemittanceBreakdown {
  const { rep, remittanceLedger = [], orders = [], payments = [], users = [] } = params;
  const repIds = new Set(
    [rep.id, rep.firestore_doc_id]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  );

  const repLedger = deduplicateSalesRepRemittanceLedger(
    remittanceLedger.filter(
      (e) => (!e.tenant_id || !rep.tenant_id || e.tenant_id === rep.tenant_id) && repIds.has(e.sales_rep_id)
    )
  );

  const ledgerDebitedOrderKeys = new Set<string>();
  const ledgerCreditedPaymentIds = new Set<string>();

  let totalDebits = 0;
  let totalCredits = 0;

  repLedger.forEach((entry) => {
    totalDebits += Number(entry.debit_amount || 0);
    totalCredits += Number(entry.credit_amount || 0);
    if (entry.entry_type === 'STOCK_PICKUP_DEBIT') {
      const canonicalOrderKey = canonicalRemittanceOrderKey(entry.order_id, entry.order_number);
      if (canonicalOrderKey) ledgerDebitedOrderKeys.add(canonicalOrderKey);
      if (entry.order_id) ledgerDebitedOrderKeys.add(entry.order_id);
    }
    if (entry.entry_type === 'REMITTANCE_VERIFIED_CREDIT' && entry.payment_id) {
      ledgerCreditedPaymentIds.add(entry.payment_id);
    }
  });

  // Backfill any dispatched/delivered Sales Rep orders that do not yet have a ledger debit
  const repDispatchedOrders = orders.filter(
    (o) =>
      (!o.tenant_id || !rep.tenant_id || o.tenant_id === rep.tenant_id) &&
      isSalesRepOrderOwnedBy(o, rep, users) &&
      isSalesRepOrderDispatchedForRemittance(o)
  );

  let backfillDebit = 0;
  let backfillOrderCount = 0;
  repDispatchedOrders.forEach((o) => {
    const canonicalOrderKey = canonicalRemittanceOrderKey(o.id, o.order_number);
    const hasLedgerDebit =
      ledgerDebitedOrderKeys.has(o.id) ||
      (canonicalOrderKey ? ledgerDebitedOrderKeys.has(canonicalOrderKey) : false);
    if (!hasLedgerDebit) {
      backfillDebit += Number(o.total_amount || 0);
      backfillOrderCount += 1;
    }
  });

  // Backfill any VERIFIED remittances that do not yet have a ledger credit
  const repPayments = payments.filter(
    (p) => (!p.tenant_id || !rep.tenant_id || p.tenant_id === rep.tenant_id) && isPaymentForSalesRep(p, rep)
  );

  let backfillCredit = 0;
  let pendingVerificationRemittance = 0;
  repPayments.forEach((p) => {
    const rawStatus = String((p as any).status || '').trim().toUpperCase();
    if (rawStatus === 'PENDING' || rawStatus === 'PENDING_VERIFICATION') {
      pendingVerificationRemittance += Number(p.amount || 0);
    } else if (rawStatus === 'VERIFIED' && !ledgerCreditedPaymentIds.has(p.id)) {
      backfillCredit += Number(p.amount || 0);
    }
  });

  const totalDispatchedStockValue = normalizeRoundCurrency(totalDebits + backfillDebit);
  const totalVerifiedRemitted = normalizeRoundCurrency(totalCredits + backfillCredit);
  const pendingRemittance = normalizeRoundCurrency(
    Math.max(0, totalDispatchedStockValue - totalVerifiedRemitted)
  );

  return {
    pendingRemittance,
    totalDispatchedStockValue,
    totalVerifiedRemitted,
    pendingVerificationRemittance: normalizeRoundCurrency(pendingVerificationRemittance),
    dispatchedOrderCount: repDispatchedOrders.length,
    backfillOrderCount,
  };
}

export interface SalesRepPerformanceMetrics {
  rep: User;
  todayStr: string;
  currentMonthStr: string;
  todaysSales: number;
  todaysOrderCount: number;
  mtdSales: number;
  mtdOrderCount: number;
  monthlyTarget: number;
  targetAchievementPct: number;
  remainingTarget: number;
  pendingRemittance: number;
  totalDispatchedStockValue: number;
  totalVerifiedRemitted: number;
  pendingVerificationRemittance: number;
  dispatchedOrderCount: number;
  readyForPickupOrders: ReadyForPickupOrderSummary[];
  dispatchedOrders: Order[];
  countedOrders: Order[];
}

export function resolveDispatchPointDetailsForOrder(
  order: Order,
  companies: Company[] = [],
  dispatchPoints: DispatchPoint[] = []
): { id: string; name: string; address: string; phone: string } {
  const resolvedDpId = resolveOrderPrimaryDispatchPointId(order, companies, [], dispatchPoints);
  const dpId =
    resolvedDpId && resolvedDpId !== 'UNMAPPED_DISPATCH_POINT'
      ? resolvedDpId
      : order.dispatch_point_id || resolvedDpId;
  const dp = dispatchPoints.find((d) => d.id === dpId);
  return {
    id: dpId,
    name: dp?.name || order.dispatch_point_name || dpId || 'Assigned Depot',
    address: dp?.address || '',
    phone: dp?.phone || '',
  };
}

export function computeSalesRepPerformanceMetrics(params: {
  rep: User;
  orders: Order[];
  payments: Payment[];
  remittanceLedger: SalesRepRemittanceEntry[];
  users?: User[];
  companies?: Company[];
  dispatchPoints?: DispatchPoint[];
  referenceDate?: Date;
}): SalesRepPerformanceMetrics {
  const {
    rep,
    orders = [],
    payments = [],
    remittanceLedger = [],
    users = [],
    companies = [],
    dispatchPoints = [],
    referenceDate,
  } = params;

  const todayStr = getISTDateStringSafe(referenceDate || new Date());
  const currentMonthStr = todayStr.slice(0, 7);

  const repOrders = orders.filter(
    (o) => o.tenant_id === rep.tenant_id && isSalesRepOrderOwnedBy(o, rep, users)
  );

  // Strictly count ONLY CONFIRMED, DISPATCHED, DELIVERED (plus INVOICED/confirmed aliases)
  const countedOrders = repOrders.filter(isSalesRepCountedSaleOrder);

  const todaysOrders = countedOrders.filter((o) => {
    const orderDay = getISTDateStringSafe(o.order_date || o.confirmed_at || o.dispatched_at || o.delivered_at);
    return orderDay === todayStr;
  });

  const mtdOrders = countedOrders.filter((o) => {
    const orderMonth = getISTMonthStringSafe(o.order_date || o.confirmed_at || o.dispatched_at || o.delivered_at);
    return orderMonth === currentMonthStr;
  });

  const todaysSales = normalizeRoundCurrency(
    todaysOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0)
  );
  const mtdSales = normalizeRoundCurrency(
    mtdOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0)
  );

  const monthlyTarget = Math.max(0, Number(rep.monthly_sales_target || 0));
  const targetAchievementPct =
    monthlyTarget > 0 ? Math.min(999, Math.round((mtdSales / monthlyTarget) * 100)) : 0;
  const remainingTarget = normalizeRoundCurrency(Math.max(0, monthlyTarget - mtdSales));

  const remittance = computeSalesRepLivePendingRemittance({
    rep,
    remittanceLedger,
    orders,
    payments,
    users,
  });

  const readyForPickupOrders: ReadyForPickupOrderSummary[] = repOrders
    .filter(isSalesRepOrderReadyForPickup)
    .map((order) => {
      const dpInfo = resolveDispatchPointDetailsForOrder(order, companies, dispatchPoints);
      return {
        order,
        dispatchPointId: dpInfo.id,
        dispatchPointName: dpInfo.name,
        dispatchPointAddress: dpInfo.address,
        dispatchPointPhone: dpInfo.phone,
      };
    });

  const dispatchedOrders = repOrders.filter(isSalesRepOrderDispatchedForRemittance);

  return {
    rep,
    todayStr,
    currentMonthStr,
    todaysSales,
    todaysOrderCount: todaysOrders.length,
    mtdSales,
    mtdOrderCount: mtdOrders.length,
    monthlyTarget,
    targetAchievementPct,
    remainingTarget,
    pendingRemittance: remittance.pendingRemittance,
    totalDispatchedStockValue: remittance.totalDispatchedStockValue,
    totalVerifiedRemitted: remittance.totalVerifiedRemitted,
    pendingVerificationRemittance: remittance.pendingVerificationRemittance,
    dispatchedOrderCount: remittance.dispatchedOrderCount,
    readyForPickupOrders,
    dispatchedOrders,
    countedOrders,
  };
}

export interface SalesRepRemittanceSummaryRow {
  rep: User;
  beName: string;
  todaysSales: number;
  mtdSales: number;
  monthlyTarget: number;
  targetAchievementPct: number;
  totalDispatchedStockValue: number;
  totalVerifiedRemitted: number;
  pendingVerificationRemittance: number;
  pendingRemittance: number;
  readyForPickupCount: number;
  dispatchedOrderCount: number;
}

export function buildSalesRepRemittanceSummaries(params: {
  tenantId: string;
  users: User[];
  orders: Order[];
  payments: Payment[];
  remittanceLedger: SalesRepRemittanceEntry[];
  companies?: Company[];
  dispatchPoints?: DispatchPoint[];
  billingExecutiveIdFilter?: string | null;
  referenceDate?: Date;
}): SalesRepRemittanceSummaryRow[] {
  const {
    tenantId,
    users = [],
    orders = [],
    payments = [],
    remittanceLedger = [],
    companies = [],
    dispatchPoints = [],
    billingExecutiveIdFilter,
    referenceDate,
  } = params;

  const salesReps = users.filter(
    (u) =>
      u.tenant_id === tenantId &&
      u.role === 'SALES_EXECUTIVE' &&
      u.is_active !== false &&
      (!billingExecutiveIdFilter || !u.billing_executive_id || u.billing_executive_id === billingExecutiveIdFilter)
  );

  return salesReps
    .map((rep) => {
      const m = computeSalesRepPerformanceMetrics({
        rep,
        orders,
        payments,
        remittanceLedger,
        users,
        companies,
        dispatchPoints,
        referenceDate,
      });
      const mappedBe = rep.billing_executive_id
        ? users.find((u) => u.id === rep.billing_executive_id)
        : undefined;
      return {
        rep,
        beName: mappedBe?.name || 'All Mapped BEs',
        todaysSales: m.todaysSales,
        mtdSales: m.mtdSales,
        monthlyTarget: m.monthlyTarget,
        targetAchievementPct: m.targetAchievementPct,
        totalDispatchedStockValue: m.totalDispatchedStockValue,
        totalVerifiedRemitted: m.totalVerifiedRemitted,
        pendingVerificationRemittance: m.pendingVerificationRemittance,
        pendingRemittance: m.pendingRemittance,
        readyForPickupCount: m.readyForPickupOrders.length,
        dispatchedOrderCount: m.dispatchedOrderCount,
      };
    })
    .sort((a, b) => b.pendingRemittance - a.pendingRemittance || b.mtdSales - a.mtdSales);
}
