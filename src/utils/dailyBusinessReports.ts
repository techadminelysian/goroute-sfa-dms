import {
  DistributorInstitution,
  Invoice,
  Order,
  Payment,
  Retailer,
  SalesRepRemittanceEntry,
  User,
} from '../types';
import {
  buildPartyCreditRecords,
  doesOrderBelongToParty,
  findLinkedDistributorForUser,
  normalizePaymentStatusValue,
  PartyCreditRecord,
} from './creditLedger';
import { resolveCfsUserIdForOrder } from './cfsMarginLedger';
import {
  computeSalesRepLivePendingRemittance,
  getISTDateStringSafe,
  isSalesRepOrderOwnedBy,
} from './salesRepMetrics';
import { resolveDisplayUserCode } from './userCode';

export type TrackedReportRole = 'SALES_EXECUTIVE' | 'COMMISSION_AGENT' | 'DISTRIBUTOR';

export const REPORT_ROLE_LABELS: Record<TrackedReportRole, string> = {
  SALES_EXECUTIVE: 'Sales Rep',
  COMMISSION_AGENT: 'CFS',
  DISTRIBUTOR: 'Distributor',
};

export interface OrderingUserEntity {
  entityKey: string;
  id: string;
  name: string;
  code: string;
  role: TrackedReportRole;
  roleLabel: string;
  kind: 'USER' | 'DISTRIBUTOR_INSTITUTION';
  user?: User;
  distributor?: DistributorInstitution;
  matchIds: string[];
  currentLedgerDue: number;
}

export interface DailyCollectionRow {
  payment: Payment;
  dateIST: string;
  timestamp: string;
  partyKey: string;
  partyName: string;
  partyCode: string;
  role: TrackedReportRole;
  roleLabel: string;
  referenceNumber: string;
  modeLabel: string;
  normalizedModeBucket: 'CASH' | 'UPI' | 'NEFT_RTGS' | 'CHEQUE' | 'OTHER';
  normalizedStatus: 'VERIFIED' | 'PENDING' | 'REJECTED' | 'FLAGGED';
  statusLabel: string;
  receivedAmount: number;
  currentLedgerDue: number;
}

export interface DailyUserActivityRow extends OrderingUserEntity {
  ordersOnDateCount: number;
  ordersOnDateValue: number;
  lastOrderDateIST: string | null;
  daysSinceLastOrder: number | null;
  isActiveOnDate: boolean;
}

export interface DailyUserActivitySummary {
  targetDateIST: string;
  totalActiveUsers: number;
  activeRows: DailyUserActivityRow[];
  inactiveRows: DailyUserActivityRow[];
  activeCount: number;
  inactiveCount: number;
  participationRate: number;
}

export function diffISTDays(earlierYYYYMMDD: string, laterYYYYMMDD: string): number {
  const [y1, m1, d1] = earlierYYYYMMDD.split('-').map(Number);
  const [y2, m2, d2] = laterYYYYMMDD.split('-').map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return 0;
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  return Math.max(0, Math.round((utc2 - utc1) / (1000 * 60 * 60 * 24)));
}

export function shiftISTDate(yyyyMmDd: string, deltaDays: number): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  if (!y || !m || !d) return getISTDateStringSafe();
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getISTMonthStart(yyyyMmDd: string): string {
  const [y, m] = yyyyMmDd.split('-');
  if (!y || !m) return getISTDateStringSafe();
  return `${y}-${m}-01`;
}

export function normalizePaymentModeBucket(
  rawMode?: string | null
): 'CASH' | 'UPI' | 'NEFT_RTGS' | 'CHEQUE' | 'OTHER' {
  const mode = String(rawMode || '').trim().toUpperCase();
  if (mode === 'CASH') return 'CASH';
  if (mode === 'UPI' || mode === 'QR' || mode === 'GPAY' || mode === 'PHONEPE') return 'UPI';
  if (mode === 'NEFT' || mode === 'RTGS' || mode === 'NEFT_RTGS' || mode === 'IMPS' || mode === 'BANK_TRANSFER') {
    return 'NEFT_RTGS';
  }
  if (mode === 'CHEQUE' || mode === 'PDC' || mode === 'DD') return 'CHEQUE';
  return 'OTHER';
}

export function formatModeDisplayLabel(rawMode?: string | null): string {
  const bucket = normalizePaymentModeBucket(rawMode);
  if (bucket === 'CASH') return 'Cash';
  if (bucket === 'UPI') return 'UPI';
  if (bucket === 'NEFT_RTGS') return 'NEFT / RTGS';
  if (bucket === 'CHEQUE') return 'Cheque';
  return String(rawMode || 'Other').replace(/_/g, ' ');
}

function buildPartyDueLookup(params: {
  partyCreditRecords: PartyCreditRecord[];
  users: User[];
  orders: Order[];
  payments: Payment[];
  salesRepRemittanceLedger: SalesRepRemittanceEntry[];
}): {
  byId: Map<string, number>;
  recordById: Map<string, PartyCreditRecord>;
  repDueById: Map<string, number>;
} {
  const byId = new Map<string, number>();
  const recordById = new Map<string, PartyCreditRecord>();
  params.partyCreditRecords.forEach((rec) => {
    recordById.set(rec.id, rec);
    byId.set(rec.id, Number(rec.total_liability) || 0);
    rec.matchIds.forEach((mid) => {
      if (mid) {
        recordById.set(mid, rec);
        byId.set(mid, Number(rec.total_liability) || 0);
      }
    });
  });

  const repDueById = new Map<string, number>();
  params.users
    .filter((u) => u.role === 'SALES_EXECUTIVE')
    .forEach((rep) => {
      const breakdown = computeSalesRepLivePendingRemittance({
        rep,
        remittanceLedger: params.salesRepRemittanceLedger,
        orders: params.orders,
        payments: params.payments,
        users: params.users,
      });
      const due = Number(breakdown.pendingRemittance) || 0;
      repDueById.set(rep.id, due);
      if (rep.firestore_doc_id) repDueById.set(rep.firestore_doc_id, due);
    });

  return { byId, recordById, repDueById };
}

/**
 * Returns the canonical universe of active ordering entities:
 * - Active users (is_active !== false) with role SALES_EXECUTIVE, COMMISSION_AGENT, or DISTRIBUTOR
 * - Active distributors[] institutions (phase_status !== 'BLOCKED') not already represented by a user record
 */
export function getDailyOrderingUsersUniverse(params: {
  users: User[];
  distributors: DistributorInstitution[];
  retailers: Retailer[];
  orders: Order[];
  invoices: Invoice[];
  payments: Payment[];
  salesRepRemittanceLedger: SalesRepRemittanceEntry[];
  defaultCreditLimit?: number;
  precomputedPartyCreditRecords?: PartyCreditRecord[];
}): OrderingUserEntity[] {
  const partyCreditRecords =
    params.precomputedPartyCreditRecords ||
    buildPartyCreditRecords({
      retailers: params.retailers,
      distributors: params.distributors,
      users: params.users,
      orders: params.orders,
      invoices: params.invoices,
      payments: params.payments,
      defaultCreditLimit: params.defaultCreditLimit ?? 50000,
    });

  const { byId, repDueById } = buildPartyDueLookup({
    partyCreditRecords,
    users: params.users,
    orders: params.orders,
    payments: params.payments,
    salesRepRemittanceLedger: params.salesRepRemittanceLedger,
  });

  const entities: OrderingUserEntity[] = [];
  const representedDistributorIds = new Set<string>();

  const activeUsers = (params.users || []).filter(
    (u) =>
      u.is_active !== false &&
      (u.role === 'SALES_EXECUTIVE' || u.role === 'COMMISSION_AGENT' || u.role === 'DISTRIBUTOR')
  );

  for (const user of activeUsers) {
    const role = user.role as TrackedReportRole;
    const linkedDist =
      role === 'DISTRIBUTOR' ? findLinkedDistributorForUser(user, params.distributors) : undefined;
    if (linkedDist) representedDistributorIds.add(linkedDist.id);
    if (user.distributor_id) representedDistributorIds.add(user.distributor_id);

    const matchIds = Array.from(
      new Set(
        [
          user.id,
          user.firestore_doc_id,
          user.user_code,
          ...(linkedDist ? [linkedDist.id] : []),
        ].filter((v): v is string => Boolean(v && String(v).trim()))
      )
    );

    const currentLedgerDue =
      role === 'SALES_EXECUTIVE'
        ? repDueById.get(user.id) ?? 0
        : byId.get(user.id) ??
          (linkedDist ? byId.get(linkedDist.id) : undefined) ??
          Number(user.current_outstanding) ??
          0;

    const fallbackPrefix =
      role === 'SALES_EXECUTIVE' ? 'REP' : role === 'COMMISSION_AGENT' ? 'CFS' : 'DIST';

    entities.push({
      entityKey: `user_${user.id}`,
      id: user.id,
      name: user.name || 'Unnamed User',
      code: resolveDisplayUserCode(user, linkedDist?.code || fallbackPrefix),
      role,
      roleLabel: REPORT_ROLE_LABELS[role],
      kind: 'USER',
      user,
      distributor: linkedDist,
      matchIds,
      currentLedgerDue,
    });
  }

  // Add active institutional distributors not already represented by a user account
  for (const dist of params.distributors || []) {
    if (dist.phase_status === 'BLOCKED') continue;
    if (representedDistributorIds.has(dist.id)) continue;

    const matchIds = Array.from(
      new Set([dist.id, dist.code].filter((v): v is string => Boolean(v && String(v).trim())))
    );

    entities.push({
      entityKey: `dist_${dist.id}`,
      id: dist.id,
      name: dist.name || 'Unnamed Distributor',
      code: dist.code || 'DIST',
      role: 'DISTRIBUTOR',
      roleLabel: REPORT_ROLE_LABELS.DISTRIBUTOR,
      kind: 'DISTRIBUTOR_INSTITUTION',
      distributor: dist,
      matchIds,
      currentLedgerDue: byId.get(dist.id) ?? Number(dist.current_outstanding) ?? 0,
    });
  }

  return entities.sort((a, b) => a.name.localeCompare(b.name));
}

function doesOrderMatchEntity(
  order: Order,
  entity: OrderingUserEntity,
  users: User[],
  distributors: DistributorInstitution[]
): boolean {
  if (entity.role === 'SALES_EXECUTIVE') {
    if (!entity.user) return false;
    return isSalesRepOrderOwnedBy(order, entity.user, users);
  }

  const idSet = new Set(entity.matchIds);

  if (entity.role === 'COMMISSION_AGENT') {
    const resolvedCfsId = resolveCfsUserIdForOrder(order, users, distributors);
    if (resolvedCfsId && (resolvedCfsId === entity.id || idSet.has(resolvedCfsId))) {
      return true;
    }
    return doesOrderBelongToParty(order, idSet, new Set<string>(), undefined, entity.id);
  }

  // DISTRIBUTOR
  return doesOrderBelongToParty(
    order,
    idSet,
    new Set<string>(),
    entity.kind === 'USER' ? entity.id : undefined,
    undefined
  );
}

export function computeDailyUserActivity(params: {
  targetDateIST: string;
  users: User[];
  distributors: DistributorInstitution[];
  retailers: Retailer[];
  orders: Order[];
  invoices: Invoice[];
  payments: Payment[];
  salesRepRemittanceLedger: SalesRepRemittanceEntry[];
  defaultCreditLimit?: number;
  precomputedPartyCreditRecords?: PartyCreditRecord[];
}): DailyUserActivitySummary {
  const universe = getDailyOrderingUsersUniverse(params);
  const nonCancelledOrders = (params.orders || []).filter((o) => o.status !== 'CANCELLED');

  // Pre-compute IST date for every non-cancelled order once
  const ordersWithIST = nonCancelledOrders.map((order) => ({
    order,
    dateIST: getISTDateStringSafe(order.order_date || order.created_at),
  }));

  const activeRows: DailyUserActivityRow[] = [];
  const inactiveRows: DailyUserActivityRow[] = [];

  for (const entity of universe) {
    let ordersOnDateCount = 0;
    let ordersOnDateValue = 0;
    let lastOrderDateIST: string | null = null;

    for (const item of ordersWithIST) {
      if (!doesOrderMatchEntity(item.order, entity, params.users, params.distributors)) continue;
      if (item.dateIST === params.targetDateIST) {
        ordersOnDateCount += 1;
        ordersOnDateValue += Math.max(0, Number(item.order.total_amount) || 0);
      }
      if (item.dateIST && item.dateIST <= params.targetDateIST) {
        if (!lastOrderDateIST || item.dateIST > lastOrderDateIST) {
          lastOrderDateIST = item.dateIST;
        }
      } else if (item.dateIST && !lastOrderDateIST) {
        // Only fall back if no order on or before target date? No — keep historical strictly <= targetDateIST
      }
    }

    const daysSinceLastOrder = lastOrderDateIST
      ? diffISTDays(lastOrderDateIST, params.targetDateIST)
      : null;

    const row: DailyUserActivityRow = {
      ...entity,
      ordersOnDateCount,
      ordersOnDateValue: Math.round(ordersOnDateValue * 100) / 100,
      lastOrderDateIST,
      daysSinceLastOrder,
      isActiveOnDate: ordersOnDateCount > 0,
    };

    if (row.isActiveOnDate) {
      activeRows.push(row);
    } else {
      inactiveRows.push(row);
    }
  }

  activeRows.sort((a, b) => b.ordersOnDateValue - a.ordersOnDateValue || a.name.localeCompare(b.name));
  inactiveRows.sort((a, b) => {
    const daysA = a.daysSinceLastOrder ?? 999999;
    const daysB = b.daysSinceLastOrder ?? 999999;
    return daysB - daysA || a.name.localeCompare(b.name);
  });

  const totalActiveUsers = universe.length;
  const activeCount = activeRows.length;
  const inactiveCount = inactiveRows.length;
  const participationRate =
    totalActiveUsers > 0 ? Math.round((activeCount / totalActiveUsers) * 1000) / 10 : 0;

  return {
    targetDateIST: params.targetDateIST,
    totalActiveUsers,
    activeRows,
    inactiveRows,
    activeCount,
    inactiveCount,
    participationRate,
  };
}

export function buildDailyCollectionRows(params: {
  payments: Payment[];
  users: User[];
  distributors: DistributorInstitution[];
  retailers: Retailer[];
  orders: Order[];
  invoices: Invoice[];
  salesRepRemittanceLedger: SalesRepRemittanceEntry[];
  defaultCreditLimit?: number;
  precomputedPartyCreditRecords?: PartyCreditRecord[];
}): DailyCollectionRow[] {
  const partyCreditRecords =
    params.precomputedPartyCreditRecords ||
    buildPartyCreditRecords({
      retailers: params.retailers,
      distributors: params.distributors,
      users: params.users,
      orders: params.orders,
      invoices: params.invoices,
      payments: params.payments,
      defaultCreditLimit: params.defaultCreditLimit ?? 50000,
    });

  const { byId, recordById, repDueById } = buildPartyDueLookup({
    partyCreditRecords,
    users: params.users,
    orders: params.orders,
    payments: params.payments,
    salesRepRemittanceLedger: params.salesRepRemittanceLedger,
  });

  const userByAnyId = new Map<string, User>();
  (params.users || []).forEach((u) => {
    userByAnyId.set(u.id, u);
    if (u.firestore_doc_id) userByAnyId.set(u.firestore_doc_id, u);
    if (u.user_code) userByAnyId.set(u.user_code, u);
  });

  const distById = new Map<string, DistributorInstitution>();
  (params.distributors || []).forEach((d) => {
    distById.set(d.id, d);
    if (d.code) distById.set(d.code, d);
  });

  const rows: DailyCollectionRow[] = [];

  for (const p of params.payments || []) {
    const rawStatus = normalizePaymentStatusValue(p.status);
    if (rawStatus === 'REJECTED' || rawStatus === 'FLAGGED') continue;

    const isPending = rawStatus === 'PENDING' || rawStatus === 'PENDING_ADMIN_APPROVAL';
    const normalizedStatus: DailyCollectionRow['normalizedStatus'] =
      rawStatus === 'VERIFIED' ? 'VERIFIED' : 'PENDING';
    const statusLabel =
      rawStatus === 'VERIFIED'
        ? 'Verified'
        : rawStatus === 'PENDING_ADMIN_APPROVAL'
        ? 'Pending Admin Approval'
        : 'Pending Verification';

    const candidateIds = [
      p.remitted_by_user_id,
      p.retailer_id,
      p.party_id,
      p.submitted_by_user_id,
    ].filter((v): v is string => Boolean(v && String(v).trim()));

    let matchedUser: User | undefined;
    for (const cid of candidateIds) {
      const u = userByAnyId.get(cid);
      if (u && (u.role === 'SALES_EXECUTIVE' || u.role === 'COMMISSION_AGENT' || u.role === 'DISTRIBUTOR')) {
        matchedUser = u;
        break;
      }
    }

    const isRepRemittance =
      p.payment_purpose === 'SALES_REP_REMITTANCE' || matchedUser?.role === 'SALES_EXECUTIVE';

    let role: TrackedReportRole = 'DISTRIBUTOR';
    let partyName = p.retailer_name || p.remitted_by_name || p.submitted_by_name || 'Unknown Party';
    let partyCode = 'N/A';
    let partyKey = p.retailer_id || p.party_id || p.id;
    let currentLedgerDue = 0;

    if (isRepRemittance) {
      role = 'SALES_EXECUTIVE';
      const repUser =
        (matchedUser?.role === 'SALES_EXECUTIVE' ? matchedUser : undefined) ||
        (p.remitted_by_user_id ? userByAnyId.get(p.remitted_by_user_id) : undefined) ||
        (p.retailer_id ? userByAnyId.get(p.retailer_id) : undefined);

      partyName = repUser?.name || p.remitted_by_name || p.retailer_name || 'Sales Rep';
      partyCode = resolveDisplayUserCode(repUser, 'REP');
      partyKey = repUser ? `rep_${repUser.id}` : `rep_${p.remitted_by_user_id || p.retailer_id || partyName}`;
      currentLedgerDue = repUser ? repDueById.get(repUser.id) ?? 0 : 0;
    } else if (matchedUser?.role === 'COMMISSION_AGENT') {
      role = 'COMMISSION_AGENT';
      partyName = matchedUser.name || p.retailer_name || 'CFS Partner';
      partyCode = resolveDisplayUserCode(matchedUser, 'CFS');
      partyKey = `cfs_${matchedUser.id}`;
      currentLedgerDue = byId.get(matchedUser.id) ?? Number(matchedUser.current_outstanding) ?? 0;
    } else {
      const matchedDist = candidateIds.map((cid) => distById.get(cid)).find(Boolean);
      const matchedRec = candidateIds.map((cid) => recordById.get(cid)).find(Boolean);
      if (matchedRec?.role === 'COMMISSION_AGENT' || matchedRec?.category === 'CFS') {
        role = 'COMMISSION_AGENT';
        partyName = matchedRec.name || p.retailer_name || 'CFS Partner';
        partyCode = matchedRec.code || 'CFS';
        partyKey = `cfs_${matchedRec.id}`;
        currentLedgerDue = Number(matchedRec.total_liability) || 0;
      } else {
        role = 'DISTRIBUTOR';
        partyName = matchedUser?.name || matchedDist?.name || matchedRec?.name || p.retailer_name || 'Distributor';
        partyCode =
          (matchedUser ? resolveDisplayUserCode(matchedUser, matchedDist?.code || 'DIST') : null) ||
          matchedDist?.code ||
          matchedRec?.code ||
          'DIST';
        partyKey = matchedUser
          ? `dist_${matchedUser.id}`
          : matchedDist
          ? `dist_${matchedDist.id}`
          : matchedRec
          ? `party_${matchedRec.id}`
          : `party_${p.retailer_id || partyName}`;
        currentLedgerDue =
          (matchedUser ? byId.get(matchedUser.id) : undefined) ??
          (matchedDist ? byId.get(matchedDist.id) : undefined) ??
          (matchedRec ? Number(matchedRec.total_liability) : undefined) ??
          0;
      }
    }

    const timestamp = p.payment_date || p.created_at || '';
    const dateIST = getISTDateStringSafe(timestamp);
    const receivedAmount =
      rawStatus === 'VERIFIED'
        ? Math.max(0, Number(p.verified_amount ?? p.amount) || 0)
        : Math.max(0, Number(p.submitted_amount ?? p.amount) || 0);

    const ref = String(p.reference_number || p.utr_number || '').trim();

    rows.push({
      payment: p,
      dateIST,
      timestamp,
      partyKey,
      partyName,
      partyCode,
      role,
      roleLabel: REPORT_ROLE_LABELS[role],
      referenceNumber: ref || p.payment_number || 'No Ref',
      modeLabel: formatModeDisplayLabel(p.payment_mode),
      normalizedModeBucket: normalizePaymentModeBucket(p.payment_mode),
      normalizedStatus: isPending ? 'PENDING' : normalizedStatus,
      statusLabel,
      receivedAmount: Math.round(receivedAmount * 100) / 100,
      currentLedgerDue: Math.round(currentLedgerDue * 100) / 100,
    });
  }

  return rows.sort((a, b) => {
    const tA = new Date(a.timestamp || 0).getTime();
    const tB = new Date(b.timestamp || 0).getTime();
    return tB - tA;
  });
}

export interface TodayPulseSummary {
  todayIST: string;
  todayVerifiedCollections: number;
  todayVerifiedCount: number;
  activeOrderingCount: number;
  totalActiveUsers: number;
  inactiveOrderingCount: number;
}

export function computeTodayPulseSummary(params: {
  users: User[];
  distributors: DistributorInstitution[];
  retailers: Retailer[];
  orders: Order[];
  invoices: Invoice[];
  payments: Payment[];
  salesRepRemittanceLedger: SalesRepRemittanceEntry[];
  defaultCreditLimit?: number;
  precomputedPartyCreditRecords?: PartyCreditRecord[];
}): TodayPulseSummary {
  const todayIST = getISTDateStringSafe();
  const todayVerifiedPayments = (params.payments || []).filter((p) => {
    if (normalizePaymentStatusValue(p.status) !== 'VERIFIED') return false;
    return getISTDateStringSafe(p.payment_date || p.created_at) === todayIST;
  });

  const todayVerifiedCollections = Math.round(
    todayVerifiedPayments.reduce(
      (sum, p) => sum + Math.max(0, Number(p.verified_amount ?? p.amount) || 0),
      0
    ) * 100
  ) / 100;

  const activity = computeDailyUserActivity({
    ...params,
    targetDateIST: todayIST,
  });

  return {
    todayIST,
    todayVerifiedCollections,
    todayVerifiedCount: todayVerifiedPayments.length,
    activeOrderingCount: activity.activeCount,
    totalActiveUsers: activity.totalActiveUsers,
    inactiveOrderingCount: activity.inactiveCount,
  };
}
