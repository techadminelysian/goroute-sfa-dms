import {
  AccountSummary,
  AccountSummaryMargin,
  DistributorInstitution,
  Invoice,
  Order,
  PartyLedgerEntry,
  Payment,
  Retailer,
  SalesRepRemittanceEntry,
  TenantSettings,
  User,
  UserRole,
  CfsMarginLedgerEntry,
  CfsMarginSummary,
  MarginPayoutRequest,
} from '../types';
import { resolveEffectiveOrderSourceRole } from './caRoutingLogic';
import {
  computeCfsMarginSummary,
  normalizeCfsPayoutCycle,
  resolveCfsMarginRatePercent,
  round2Margin,
} from './cfsMarginLedger';
import {
  computeSalesRepLivePendingRemittance,
  isSalesRepOrderOwnedBy,
} from './salesRepMetrics';
import { normalizeUserCode, resolveDisplayUserCode } from './userCode';
import {
  ensureFullISO,
  formatCleanPaymentDescription,
  sortNewestFirst,
} from './dateFormat';

export const DEFAULT_PARTY_CREDIT_LIMIT = 50000;

export const CREDIT_TRACKED_USER_ROLES: ReadonlyArray<UserRole> = [
  'DISTRIBUTOR',
  'COMMISSION_AGENT',
];

export function isCreditTrackedUserRole(role?: UserRole | string | null): boolean {
  return role === 'DISTRIBUTOR' || role === 'COMMISSION_AGENT';
}

/**
 * Only DISTRIBUTOR and COMMISSION_AGENT (CFS) accounts may have credit_gate_enabled = true.
 * SALES_EXECUTIVE and all other internal/dispatch roles strictly resolve to false.
 */
export function normalizeUserCreditGate(
  role?: UserRole | string | null,
  rawCreditGateEnabled?: boolean | null
): boolean {
  if (!isCreditTrackedUserRole(role)) return false;
  return rawCreditGateEnabled === false ? false : true;
}

export function canApproveCreditNoteDiscount(role?: UserRole | string | null): boolean {
  return role === 'ADMIN' || role === 'SUB_ADMIN';
}

export function canVerifyB2BPayments(role?: UserRole | string | null): boolean {
  return role === 'ADMIN' || role === 'SUB_ADMIN' || role === 'ACCOUNTANT';
}

export function normalizePaymentStatusValue(rawStatus?: string | null): Payment['status'] {
  const s = String(rawStatus || '').trim().toUpperCase();
  if (s === 'VERIFIED') return 'VERIFIED';
  if (s === 'PENDING_ADMIN_APPROVAL') return 'PENDING_ADMIN_APPROVAL';
  if (s === 'FLAGGED') return 'FLAGGED';
  if (s === 'REJECTED') return 'REJECTED';
  return 'PENDING';
}

export const PAYMENT_MISMATCH_REASONS = [
  { value: 'SHORT_DEPOSIT_BANK_MISMATCH', label: 'Short deposit / less received in bank' },
  { value: 'BANK_CHARGES_DEDUCTED', label: 'Bank / RTGS / payment gateway charges deducted' },
  { value: 'CASH_COUNT_SHORTAGE', label: 'Physical cash count shortage' },
  { value: 'EXCESS_OR_BONUS_RECEIVED', label: 'Excess amount received in bank / UPI' },
  { value: 'TYPO_IN_SUBMITTED_AMOUNT', label: 'Data-entry typo in submitted receipt amount' },
  { value: 'PARTIAL_CHEQUE_CLEARANCE', label: 'Partial / split instrument clearance' },
  { value: 'OTHER', label: 'Other verified reason (specify in note)' },
] as const;

export interface PaymentMismatchEvaluation {
  submittedAmount: number;
  verifiedAmount: number;
  variance: number;
  hasMismatch: boolean;
  isShortReceipt: boolean;
  isOverReceipt: boolean;
  requiresAdminApproval: boolean;
  nextStatus: Payment['status'];
  discrepancyStatus: NonNullable<Payment['discrepancy_status']>;
}

/**
 * Enforces asymmetric anti-forgery rules on payment verification:
 * - Exact match or Over-receipt (verified >= submitted): Accountant / Admin / Sub-Admin can verify immediately.
 * - Short-receipt (verified < submitted): Accountant CANNOT lower submitted amount unilaterally; routes to PENDING_ADMIN_APPROVAL.
 *   Only ADMIN / SUB_ADMIN can verify/approve a downward reduction.
 */
export function evaluatePaymentVerificationMismatch(params: {
  submittedAmount: number;
  verifiedAmount: number;
  actorRole?: UserRole | string | null;
}): PaymentMismatchEvaluation {
  const submitted = Math.max(0, Math.round((Number(params.submittedAmount) || 0) * 100) / 100);
  const verified = Math.max(0, Math.round((Number(params.verifiedAmount) || 0) * 100) / 100);
  const variance = Math.round((verified - submitted) * 100) / 100;
  const hasMismatch = Math.abs(variance) >= 0.01;
  const isShortReceipt = variance <= -0.01;
  const isOverReceipt = variance >= 0.01;
  const isApprover = canApproveCreditNoteDiscount(params.actorRole);
  const requiresAdminApproval = isShortReceipt && !isApprover;

  const nextStatus: Payment['status'] = requiresAdminApproval
    ? 'PENDING_ADMIN_APPROVAL'
    : 'VERIFIED';

  const discrepancyStatus: NonNullable<Payment['discrepancy_status']> = isShortReceipt
    ? requiresAdminApproval
      ? 'SHORT_RECEIPT_APPROVAL'
      : 'SHORT_RECEIPT_APPROVED'
    : isOverReceipt
      ? 'OVER_RECEIPT_VERIFIED'
      : 'NONE';

  return {
    submittedAmount: submitted,
    verifiedAmount: verified,
    variance,
    hasMismatch,
    isShortReceipt,
    isOverReceipt,
    requiresAdminApproval,
    nextStatus,
    discrepancyStatus,
  };
}

export function normalizePaymentReference(ref?: string | null): string {
  return String(ref || '').trim().toUpperCase();
}

const PLACEHOLDER_PAYMENT_REFERENCES = new Set([
  'cash',
  'bycash',
  'na',
  'n/a',
  'none',
  'nil',
  'null',
  'self',
  '-',
  '0',
]);

export function isPlaceholderPaymentReference(ref?: string | null): boolean {
  const normalized = normalizePaymentReference(ref).toLowerCase();
  if (!normalized) return true;
  const compact = normalized.replace(/\s+/g, '');
  return (
    PLACEHOLDER_PAYMENT_REFERENCES.has(normalized) ||
    PLACEHOLDER_PAYMENT_REFERENCES.has(compact)
  );
}

export function findDuplicatePaymentReference(params: {
  payments: Payment[];
  paymentMode: Payment['payment_mode'] | string;
  referenceNumber?: string | null;
  excludePaymentId?: string | null;
  tenantId?: string | null;
}): Payment | undefined {
  const mode = String(params.paymentMode || '').trim().toUpperCase();
  if (mode === 'CASH') return undefined;
  const cleanRef = normalizePaymentReference(params.referenceNumber);
  if (!cleanRef || isPlaceholderPaymentReference(cleanRef)) return undefined;

  return (params.payments || []).find((p) => {
    if (params.excludePaymentId && p.id === params.excludePaymentId) return false;
    if (params.tenantId && p.tenant_id && p.tenant_id !== params.tenantId) return false;
    const pMode = String(p.payment_mode || '').trim().toUpperCase();
    if (pMode === 'CASH') return false;
    const st = normalizePaymentStatusValue(p.status);
    if (st === 'REJECTED' || st === 'FLAGGED') return false;
    const existingRef = normalizePaymentReference(p.reference_number || p.utr_number);
    if (!existingRef || isPlaceholderPaymentReference(existingRef)) return false;
    return existingRef === cleanRef;
  });
}

export type CreditPartyKind = 'RETAILER' | 'DISTRIBUTOR_INSTITUTION' | 'USER';
export type CreditPartyCategory = 'RETAILER' | 'DISTRIBUTOR' | 'CFS';

export interface PartyCreditBreakdown {
  nonCancelledOrdersCount: number;
  nonCancelledOrdersTotal: number;
  standaloneInvoicesTotal: number;
  creditNoteDiscountsTotal: number;
  verifiedPaymentsTotal: number;
  totalLiability: number;
  advanceCredit: number;
  creditLimit: number;
  remainingCredit: number;
  fundShortage: number;
  hasAnyTransactionHistory: boolean;
}

export interface PartyCreditRecord {
  id: string;
  partyKind: CreditPartyKind;
  category: CreditPartyCategory;
  categoryLabel: 'Retailer' | 'Distributor' | 'CFS';
  name: string;
  code: string;
  routeOrLocation: string;
  mobileOrPhone?: string;
  role?: UserRole;
  credit_limit: number;
  current_outstanding: number; // Alias for Total Liability / Utilized Credit
  utilized_credit: number;
  total_liability: number;
  available_credit: number; // Alias for Remaining Credit = Max(0, Limit - Total Liability)
  remaining_credit: number;
  over_limit_amount: number; // Alias for Fund Shortage = Max(0, Total Liability - Limit)
  fund_shortage: number;
  non_cancelled_orders_total: number;
  verified_payments_total: number;
  credit_note_discounts_total: number;
  is_credit_blocked: boolean;
  linkedUserId?: string;
  linkedDistributorId?: string;
  firestoreDocId?: string;
  matchIds: string[];
  matchNames: string[];
}

export interface PartyCreditProfile {
  userId: string;
  name: string;
  role: UserRole;
  partyKind: 'USER' | 'DISTRIBUTOR_INSTITUTION';
  linkedDistributorId?: string;
  credit_limit: number;
  current_outstanding: number;
  utilized_credit: number;
  total_liability: number;
  available_credit: number;
  remaining_credit: number;
  over_limit_amount: number;
  fund_shortage: number;
  is_credit_blocked: boolean;
  credit_tracked?: boolean;
  syncedAt: string;
  cfs_margin_summary?: CfsMarginSummary;
  cfs_margin_ledger?: CfsMarginLedgerEntry[];
  margin_payout_requests?: MarginPayoutRequest[];
}

export interface OrderCreditExposureSummary {
  partyId: string | null;
  partyKind: CreditPartyKind | 'UNLINKED';
  partyName: string;
  creditTracked?: boolean;
  creditLimit: number;
  priorUnpaidOrders: number;
  newOrderValue: number;
  totalLiability: number;
  remainingCredit: number;
  fundShortage: number;
  isExceeded: boolean;
  recommendation: 'APPROVE' | 'FLAG_HIGH_RISK';
}

export function sanitizeCreditPhone(phone?: string | null): string {
  if (!phone) return '';
  return String(phone).replace(/[\s\-\(\)\+]/g, '').slice(-10);
}

function normalizePartyName(name?: string | null): string {
  return String(name || '').trim().toLowerCase();
}

export function doesOrderBelongToParty(
  ord: Order,
  idSet: Set<string>,
  _nameSet: Set<string>,
  includeDirectUserDistributorOrdersForUserId?: string,
  includeDirectCfsOrdersForUserId?: string
): boolean {
  if (ord.retailer_id && idSet.has(ord.retailer_id)) {
    return true;
  }
  if (
    includeDirectUserDistributorOrdersForUserId &&
    ord.created_by_user_id === includeDirectUserDistributorOrdersForUserId &&
    (ord.channel === 'DISTRIBUTOR' || ord.order_source_role === 'DISTRIBUTOR')
  ) {
    return true;
  }
  if (
    includeDirectCfsOrdersForUserId &&
    ord.order_source_role !== 'SALES_EXECUTIVE' &&
    ((ord.commission_agent_id &&
      (ord.commission_agent_id === includeDirectCfsOrdersForUserId || idSet.has(ord.commission_agent_id))) ||
      (ord.party_id && (ord.party_id === includeDirectCfsOrdersForUserId || idSet.has(ord.party_id))) ||
      ((ord.created_by_user_id === includeDirectCfsOrdersForUserId ||
        (ord.created_by_user_id && idSet.has(ord.created_by_user_id))) &&
        (ord.order_source_role === 'COMMISSION_AGENT' || Boolean(ord.commission_agent_id) || !ord.retailer_id)))
  ) {
    return true;
  }
  return false;
}

export function doesInvoiceBelongToPartySet(params: {
  invoice: Invoice;
  matchIdSet: Set<string>;
  partyRole?: string;
  ordersById?: Map<string, Order>;
}): boolean {
  const { invoice, matchIdSet, partyRole, ordersById } = params;
  if (invoice.retailer_id && matchIdSet.has(invoice.retailer_id)) return true;
  if (invoice.cfs_user_id && matchIdSet.has(invoice.cfs_user_id)) return true;
  if (invoice.order_id && ordersById) {
    const ord = ordersById.get(invoice.order_id);
    if (ord) {
      if (ord.retailer_id && matchIdSet.has(ord.retailer_id)) return true;
      if (ord.commission_agent_id && matchIdSet.has(ord.commission_agent_id)) return true;
      if (ord.party_id && matchIdSet.has(ord.party_id)) return true;
      if (
        ord.created_by_user_id &&
        matchIdSet.has(ord.created_by_user_id) &&
        ord.order_source_role !== 'SALES_EXECUTIVE' &&
        (partyRole === 'COMMISSION_AGENT' ||
          partyRole === 'DISTRIBUTOR' ||
          ord.order_source_role === 'COMMISSION_AGENT' ||
          ord.order_source_role === 'DISTRIBUTOR' ||
          ord.channel === 'DISTRIBUTOR')
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Computes real-time Credit Utilization / Total Liability breakdown:
 *   Total Liability = Sum(All Non-Cancelled Orders, including PENDING_VERIFICATION, VERIFIED,
 *                     CONFIRMED, INVOICED, DISPATCHED, DELIVERED)
 *                   + Sum(Standalone Unmatched Invoices without an order record)
 *                   - Sum(Verified B2B Party Payments, excluding SALES_REP_REMITTANCE)
 *                   - Sum(Approved Explicit Credit Note Discounts)
 *   Remaining Credit = Max(0, Credit Limit - Total Liability)
 *   Fund Shortage    = Max(0, Total Liability - Credit Limit)
 */
export function calculatePartyCreditBreakdown(options: {
  matchIds: string[];
  matchNames: string[];
  creditLimit?: number;
  fallbackOutstanding?: number;
  orders: Order[];
  invoices: Invoice[];
  payments: Payment[];
  includeDirectUserDistributorOrdersForUserId?: string;
  includeDirectCfsOrdersForUserId?: string;
  excludeOrderId?: string;
}): PartyCreditBreakdown {
  const idSet = new Set(options.matchIds.filter(Boolean));
  const emptyNameSet = new Set<string>();

  const matchesCanonicalId = (entityId?: string | null): boolean => {
    return Boolean(entityId && idSet.has(entityId));
  };

  // 1. All orders for this party strictly matched by canonical party IDs (including CFS attribution when scoped to a CFS party)
  const matchedAllOrders = (options.orders || []).filter((ord) => {
    if (options.excludeOrderId && ord.id === options.excludeOrderId) return false;
    return doesOrderBelongToParty(
      ord,
      idSet,
      emptyNameSet,
      options.includeDirectUserDistributorOrdersForUserId,
      options.includeDirectCfsOrdersForUserId
    );
  });

  const nonCancelledOrders = matchedAllOrders.filter((ord) => ord.status !== 'CANCELLED');
  const matchedOrderIds = new Set(matchedAllOrders.map((o) => o.id));

  // 2. Matched invoices for this party by canonical retailer_id, cfs_user_id (when CFS), or matched order_id
  const matchedInvoices = (options.invoices || []).filter(
    (inv) =>
      matchesCanonicalId(inv.retailer_id) ||
      (Boolean(options.includeDirectCfsOrdersForUserId) && matchesCanonicalId(inv.cfs_user_id)) ||
      (Boolean(inv.order_id) && matchedOrderIds.has(inv.order_id))
  );

  let creditNoteDiscountsTotal = 0;

  // Sum all non-cancelled orders (reserves PENDING_VERIFICATION immediately through DELIVERED/INVOICED)
  const nonCancelledOrdersTotal = nonCancelledOrders.reduce((sum, ord) => {
    const linkedInv = matchedInvoices.find((inv) => inv.order_id === ord.id);
    const isPendingAdminApproval =
      (ord as any).discount_approval_status === 'PENDING_ADMIN_APPROVAL' ||
      linkedInv?.discount_approval_status === 'PENDING_ADMIN_APPROVAL';
    const explicitCreditNote = isPendingAdminApproval
      ? 0
      : Math.max(
          ord.is_credit_note_discount ? Number(ord.credit_note_discount_amount) || 0 : 0,
          linkedInv?.is_credit_note_discount ? Number(linkedInv.credit_note_discount_amount) || 0 : 0
        );
    creditNoteDiscountsTotal += explicitCreditNote;
    const gross = Number(ord.total_amount) || 0;
    return sum + Math.max(0, gross);
  }, 0);

  // Include standalone invoices ONLY if their order_id is not present in matchedAllOrders (avoids double counting)
  const standaloneInvoices = matchedInvoices.filter(
    (inv) => !inv.order_id || !matchedOrderIds.has(inv.order_id)
  );
  const standaloneInvoicesTotal = standaloneInvoices.reduce((sum, inv) => {
    const isPendingAdminApproval = inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL';
    const explicitCreditNote =
      !isPendingAdminApproval && inv.is_credit_note_discount
        ? Number(inv.credit_note_discount_amount) || 0
        : 0;
    creditNoteDiscountsTotal += explicitCreditNote;
    const grossInv = Number(inv.gross_amount ?? inv.total_amount) || 0;
    return sum + Math.max(0, grossInv);
  }, 0);

  // 3. Verified B2B Party Payments (explicitly excluding SALES_REP_REMITTANCE)
  const matchedVerifiedPayments = (options.payments || []).filter(
    (pay) =>
      pay.payment_purpose !== 'SALES_REP_REMITTANCE' &&
      pay.status === 'VERIFIED' &&
      matchesCanonicalId(pay.retailer_id)
  );
  const explicitVerifiedPaymentsTotal = matchedVerifiedPayments.reduce(
    (sum, pay) => sum + Math.max(0, Number(pay.verified_amount ?? pay.amount) || 0),
    0
  );

  // Guard for standalone pre-seeded invoices that carry paid_amount without a Payment doc
  const areAllVerifiedPaymentsExplicitlyAllocated =
    matchedVerifiedPayments.length === 0 ||
    matchedVerifiedPayments.every(
      (p) => Boolean(p.matched_invoice_id) || (Array.isArray(p.allocations) && p.allocations.length > 0)
    );

  const unlinkedStandalonePaid = areAllVerifiedPaymentsExplicitlyAllocated
    ? standaloneInvoices.reduce((sum, inv) => {
        const hasLinkedPayment = matchedVerifiedPayments.some(
          (p) =>
            p.matched_invoice_id === inv.id ||
            (Array.isArray(p.allocations) && p.allocations.some((a) => a.invoice_id === inv.id))
        );
        return hasLinkedPayment ? sum : sum + Math.max(0, Number(inv.paid_amount) || 0);
      }, 0)
    : 0;

  const verifiedPaymentsTotal = explicitVerifiedPaymentsTotal + unlinkedStandalonePaid;

  const hasAnyTransactionHistory =
    matchedAllOrders.length > 0 ||
    matchedInvoices.length > 0 ||
    matchedVerifiedPayments.length > 0;

  // Signed net balance: positive = party owes us; negative = advance / Cr balance
  const computedLiability =
    Math.round(
      (nonCancelledOrdersTotal +
        standaloneInvoicesTotal -
        verifiedPaymentsTotal -
        creditNoteDiscountsTotal) *
        100
    ) / 100;

  const totalLiability = hasAnyTransactionHistory
    ? computedLiability
    : Number(options.fallbackOutstanding) || 0;

  const advanceCredit = Math.max(0, Math.round(-totalLiability * 100) / 100);
  const creditLimit = Math.max(0, Number(options.creditLimit) || 0);
  const remainingCredit = Math.max(0, Math.round((creditLimit - totalLiability) * 100) / 100);
  const fundShortage = Math.max(0, Math.round((totalLiability - creditLimit) * 100) / 100);

  return {
    nonCancelledOrdersCount: nonCancelledOrders.length,
    nonCancelledOrdersTotal: Math.round(nonCancelledOrdersTotal * 100) / 100,
    standaloneInvoicesTotal: Math.round(standaloneInvoicesTotal * 100) / 100,
    creditNoteDiscountsTotal: Math.round(creditNoteDiscountsTotal * 100) / 100,
    verifiedPaymentsTotal: Math.round(verifiedPaymentsTotal * 100) / 100,
    totalLiability,
    advanceCredit,
    creditLimit,
    remainingCredit,
    fundShortage,
    hasAnyTransactionHistory,
  };
}

export function calculatePartyLiveOutstanding(options: {
  matchIds: string[];
  matchNames: string[];
  fallbackOutstanding?: number;
  orders: Order[];
  invoices: Invoice[];
  payments: Payment[];
  includeDirectUserDistributorOrdersForUserId?: string;
  includeDirectCfsOrdersForUserId?: string;
}): number {
  return calculatePartyCreditBreakdown(options).totalLiability;
}

/**
 * Finds the matching DistributorInstitution for a DISTRIBUTOR user account (if both exist).
 */
export function findLinkedDistributorForUser(
  user: User,
  distributors: DistributorInstitution[] = []
): DistributorInstitution | undefined {
  if (!user || user.role !== 'DISTRIBUTOR') return undefined;
  const userPhone = sanitizeCreditPhone(user.mobile_number);
  const userNormName = normalizePartyName(user.name);

  return (
    distributors.find((d) => user.distributor_id && d.id === user.distributor_id) ||
    distributors.find((d) => userPhone && sanitizeCreditPhone(d.phone) === userPhone) ||
    distributors.find((d) => userNormName && normalizePartyName(d.name) === userNormName)
  );
}

/**
 * Builds the unified list of all Credit Gate parties across:
 * 1. Institutional / Sub-Distributors (DistributorInstitution[])
 * 2. Active Distributors & CFS (Commission Agent) users from Users & Roles
 * 3. Retailers (Retailer[])
 */
export function buildPartyCreditRecords(params: {
  retailers: Retailer[];
  distributors: DistributorInstitution[];
  users: User[];
  orders: Order[];
  invoices: Invoice[];
  payments: Payment[];
  defaultCreditLimit?: number;
}): PartyCreditRecord[] {
  const defaultLimit =
    typeof params.defaultCreditLimit === 'number' && params.defaultCreditLimit >= 0
      ? params.defaultCreditLimit
      : 50000;

  const records: PartyCreditRecord[] = [];
  const consumedUserIds = new Set<string>();

  const distributorUsers = (params.users || []).filter(
    (u) => u.role === 'DISTRIBUTOR' && u.is_active !== false && u.credit_gate_enabled !== false
  );

  // 1. Institutional / Registered Distributors
  (params.distributors || []).forEach((dist) => {
    if (dist.phase_status === 'BLOCKED') return;

    const distPhone = sanitizeCreditPhone(dist.phone);
    const distNormName = normalizePartyName(dist.name);
    const linkedUser = distributorUsers.find(
      (u) =>
        u.distributor_id === dist.id ||
        (distPhone && sanitizeCreditPhone(u.mobile_number) === distPhone) ||
        (distNormName && normalizePartyName(u.name) === distNormName)
    );

    if (linkedUser) {
      consumedUserIds.add(linkedUser.id);
    }

    const matchIds = Array.from(
      new Set(
        [
          dist.id,
          ...(linkedUser ? [linkedUser.id, linkedUser.firestore_doc_id, linkedUser.user_code] : []),
        ].filter((v): v is string => Boolean(v && String(v).trim()))
      )
    );
    const matchNames = [dist.name, ...(linkedUser ? [linkedUser.name] : [])];

    const creditLimit =
      typeof dist.credit_limit === 'number'
        ? Math.max(0, dist.credit_limit)
        : typeof linkedUser?.credit_limit === 'number'
          ? Math.max(0, linkedUser.credit_limit)
          : defaultLimit;

    const breakdown = calculatePartyCreditBreakdown({
      matchIds,
      matchNames,
      creditLimit,
      fallbackOutstanding:
        linkedUser?.current_outstanding !== undefined
          ? Math.max(Number(dist.current_outstanding) || 0, Number(linkedUser.current_outstanding) || 0)
          : dist.current_outstanding,
      orders: params.orders,
      invoices: params.invoices,
      payments: params.payments,
      includeDirectUserDistributorOrdersForUserId: linkedUser?.id,
    });

    records.push({
      id: dist.id,
      partyKind: 'DISTRIBUTOR_INSTITUTION',
      category: 'DISTRIBUTOR',
      categoryLabel: 'Distributor',
      name: dist.name,
      code:
        dist.code && dist.code !== 'DIST'
          ? dist.code
          : resolveDisplayUserCode(linkedUser, dist.code || 'DIST'),
      routeOrLocation: dist.beat_name || dist.city || 'Institutional / Direct',
      mobileOrPhone: dist.phone || linkedUser?.mobile_number,
      role: 'DISTRIBUTOR',
      credit_limit: creditLimit,
      current_outstanding: breakdown.totalLiability,
      utilized_credit: breakdown.totalLiability,
      total_liability: breakdown.totalLiability,
      available_credit: breakdown.remainingCredit,
      remaining_credit: breakdown.remainingCredit,
      over_limit_amount: breakdown.fundShortage,
      fund_shortage: breakdown.fundShortage,
      non_cancelled_orders_total: breakdown.nonCancelledOrdersTotal,
      verified_payments_total: breakdown.verifiedPaymentsTotal,
      credit_note_discounts_total: breakdown.creditNoteDiscountsTotal,
      is_credit_blocked: breakdown.totalLiability > creditLimit,
      linkedUserId: linkedUser?.id,
      linkedDistributorId: dist.id,
      firestoreDocId: dist.id,
      matchIds,
      matchNames,
    });
  });

  // 2. Active Distributors & CFS Users from Users collection (not already merged above)
  (params.users || []).forEach((user) => {
    if (user.role !== 'DISTRIBUTOR' && user.role !== 'COMMISSION_AGENT') return;
    if (user.is_active === false || user.credit_gate_enabled === false) return;
    if (consumedUserIds.has(user.id)) return;

    const isDistributor = user.role === 'DISTRIBUTOR';
    const matchIds = Array.from(
      new Set(
        [user.id, user.firestore_doc_id, user.user_code].filter(
          (v): v is string => Boolean(v && String(v).trim())
        )
      )
    );
    const matchNames = [user.name];

    const creditLimit =
      typeof user.credit_limit === 'number' ? Math.max(0, user.credit_limit) : defaultLimit;

    const breakdown = calculatePartyCreditBreakdown({
      matchIds,
      matchNames,
      creditLimit,
      fallbackOutstanding: user.current_outstanding,
      orders: params.orders,
      invoices: params.invoices,
      payments: params.payments,
      includeDirectUserDistributorOrdersForUserId: isDistributor ? user.id : undefined,
      includeDirectCfsOrdersForUserId: user.role === 'COMMISSION_AGENT' ? user.id : undefined,
    });

    records.push({
      id: user.id,
      partyKind: 'USER',
      category: isDistributor ? 'DISTRIBUTOR' : 'CFS',
      categoryLabel: isDistributor ? 'Distributor' : 'CFS',
      name: user.name,
      code: resolveDisplayUserCode(user, isDistributor ? 'DIST' : 'CFS'),
      routeOrLocation: user.beat_name || (isDistributor ? 'Direct Distributor Network' : 'Field CFS Territory'),
      mobileOrPhone: user.mobile_number,
      role: user.role,
      credit_limit: creditLimit,
      current_outstanding: breakdown.totalLiability,
      utilized_credit: breakdown.totalLiability,
      total_liability: breakdown.totalLiability,
      available_credit: breakdown.remainingCredit,
      remaining_credit: breakdown.remainingCredit,
      over_limit_amount: breakdown.fundShortage,
      fund_shortage: breakdown.fundShortage,
      non_cancelled_orders_total: breakdown.nonCancelledOrdersTotal,
      verified_payments_total: breakdown.verifiedPaymentsTotal,
      credit_note_discounts_total: breakdown.creditNoteDiscountsTotal,
      is_credit_blocked: breakdown.totalLiability > creditLimit,
      linkedUserId: user.id,
      firestoreDocId: user.firestore_doc_id || user.id,
      matchIds,
      matchNames,
    });
  });

  // 3. Retail Outlets
  (params.retailers || []).forEach((ret) => {
    if (ret.phase_status === 'BLOCKED') return;

    const matchIds = [ret.id];
    const matchNames = [ret.name];

    const creditLimit =
      typeof ret.credit_limit === 'number' ? Math.max(0, ret.credit_limit) : defaultLimit;

    const breakdown = calculatePartyCreditBreakdown({
      matchIds,
      matchNames,
      creditLimit,
      fallbackOutstanding: ret.current_outstanding,
      orders: params.orders,
      invoices: params.invoices,
      payments: params.payments,
    });

    records.push({
      id: ret.id,
      partyKind: 'RETAILER',
      category: 'RETAILER',
      categoryLabel: 'Retailer',
      name: ret.name,
      code: ret.code || 'RET',
      routeOrLocation: ret.beat_name || ret.city || 'Unassigned Beat',
      mobileOrPhone: ret.phone,
      credit_limit: creditLimit,
      current_outstanding: breakdown.totalLiability,
      utilized_credit: breakdown.totalLiability,
      total_liability: breakdown.totalLiability,
      available_credit: breakdown.remainingCredit,
      remaining_credit: breakdown.remainingCredit,
      over_limit_amount: breakdown.fundShortage,
      fund_shortage: breakdown.fundShortage,
      non_cancelled_orders_total: breakdown.nonCancelledOrdersTotal,
      verified_payments_total: breakdown.verifiedPaymentsTotal,
      credit_note_discounts_total: breakdown.creditNoteDiscountsTotal,
      is_credit_blocked: breakdown.totalLiability > creditLimit,
      firestoreDocId: ret.id,
      matchIds,
      matchNames,
    });
  });

  return records;
}

/**
 * Computes the live credit profile for a mobile Distributor or CFS User directly
 * from Firestore/store user, distributor, invoice, order, and payment records.
 */
export function computeUserLiveCreditProfile(
  user: User,
  params: {
    distributors: DistributorInstitution[];
    orders: Order[];
    invoices: Invoice[];
    payments: Payment[];
    defaultCreditLimit?: number;
  }
): PartyCreditProfile {
  // Strictly block Sales Executives & non-credit roles from the Credit Gate / Credit Limit system
  if (!isCreditTrackedUserRole(user.role) || user.credit_gate_enabled === false) {
    return {
      userId: user.id,
      name: user.name,
      role: user.role,
      partyKind: 'USER',
      credit_limit: 0,
      current_outstanding: 0,
      utilized_credit: 0,
      total_liability: 0,
      available_credit: 0,
      remaining_credit: 0,
      over_limit_amount: 0,
      fund_shortage: 0,
      is_credit_blocked: false,
      credit_tracked: false,
      syncedAt: new Date().toISOString(),
    };
  }

  const defaultLimit =
    typeof params.defaultCreditLimit === 'number' && params.defaultCreditLimit >= 0
      ? params.defaultCreditLimit
      : 50000;

  const linkedDist = findLinkedDistributorForUser(user, params.distributors);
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
  const matchNames = [user.name, ...(linkedDist ? [linkedDist.name] : [])];

  const creditLimit =
    typeof user.credit_limit === 'number'
      ? Math.max(0, user.credit_limit)
      : typeof linkedDist?.credit_limit === 'number'
        ? Math.max(0, linkedDist.credit_limit)
        : defaultLimit;

  const breakdown = calculatePartyCreditBreakdown({
    matchIds,
    matchNames,
    creditLimit,
    fallbackOutstanding:
      user.current_outstanding !== undefined
        ? user.current_outstanding
        : linkedDist?.current_outstanding,
    orders: params.orders,
    invoices: params.invoices,
    payments: params.payments,
    includeDirectUserDistributorOrdersForUserId:
      user.role === 'DISTRIBUTOR' ? user.id : undefined,
    includeDirectCfsOrdersForUserId:
      user.role === 'COMMISSION_AGENT' ? user.id : undefined,
  });

  return {
    userId: user.id,
    name: user.name,
    role: user.role,
    partyKind: linkedDist ? 'DISTRIBUTOR_INSTITUTION' : 'USER',
    linkedDistributorId: linkedDist?.id,
    credit_limit: creditLimit,
    current_outstanding: breakdown.totalLiability,
    utilized_credit: breakdown.totalLiability,
    total_liability: breakdown.totalLiability,
    available_credit: breakdown.remainingCredit,
    remaining_credit: breakdown.remainingCredit,
    over_limit_amount: breakdown.fundShortage,
    fund_shortage: breakdown.fundShortage,
    is_credit_blocked: breakdown.totalLiability > creditLimit,
    credit_tracked: true,
    syncedAt: new Date().toISOString(),
  };
}

/**
 * Resolves the live credit party record for any Order (Retailer, Distributor, or CFS user)
 * and computes exact Prior Unpaid Orders + New Order Value = Total Liability, Remaining Credit,
 * and Fund Shortage. Works both when the order already exists in `orders` and for a new draft order.
 */
export function resolveOrderCreditExposure(params: {
  order: Pick<Order, 'id' | 'retailer_id' | 'retailer_name_raw' | 'created_by_user_id' | 'commission_agent_id' | 'channel' | 'order_source_role' | 'total_amount' | 'status'> & {
    party_id?: string | null;
  };
  overrideOrderValue?: number;
  retailers: Retailer[];
  distributors: DistributorInstitution[];
  users: User[];
  orders: Order[];
  invoices: Invoice[];
  payments: Payment[];
  defaultCreditLimit?: number;
}): OrderCreditExposureSummary {
  const defaultLimit =
    typeof params.defaultCreditLimit === 'number' && params.defaultCreditLimit >= 0
      ? params.defaultCreditLimit
      : 50000;

  const partyRecords = buildPartyCreditRecords({
    retailers: params.retailers,
    distributors: params.distributors,
    users: params.users,
    orders: params.orders,
    invoices: params.invoices,
    payments: params.payments,
    defaultCreditLimit: defaultLimit,
  });

  const ord = params.order;
  const ordNormName = normalizePartyName(ord.retailer_name_raw);

  // Match party by retailer_id -> normalized name -> CFS / Distributor owner
  let matchedParty =
    (ord.retailer_id
      ? partyRecords.find((p) => p.matchIds.includes(ord.retailer_id!))
      : undefined) ||
    (ordNormName
      ? partyRecords.find((p) => p.matchNames.some((n) => normalizePartyName(n) === ordNormName))
      : undefined);

  if (!matchedParty) {
    if (ord.commission_agent_id) {
      matchedParty = partyRecords.find((p) => p.matchIds.includes(ord.commission_agent_id!));
    }
    if (!matchedParty && ord.party_id) {
      matchedParty = partyRecords.find((p) => p.matchIds.includes(ord.party_id!));
    }
    if (
      !matchedParty &&
      ord.created_by_user_id &&
      (ord.channel === 'DISTRIBUTOR' ||
        ord.order_source_role === 'DISTRIBUTOR' ||
        ord.order_source_role === 'COMMISSION_AGENT')
    ) {
      matchedParty = partyRecords.find((p) => p.matchIds.includes(ord.created_by_user_id));
    }
  }

  const effectiveOrderVal = Math.max(
    0,
    params.overrideOrderValue !== undefined ? Number(params.overrideOrderValue) || 0 : Number(ord.total_amount) || 0
  );

  if (!matchedParty) {
    const resolvedSourceRole = resolveEffectiveOrderSourceRole(
      ord as Partial<Order>,
      params.users,
      params.distributors
    );
    if (resolvedSourceRole === 'SALES_EXECUTIVE') {
      return {
        partyId: ord.retailer_id || null,
        partyKind: 'UNLINKED',
        partyName: ord.retailer_name_raw || 'Field Sales Rep Order',
        creditTracked: false,
        creditLimit: 0,
        priorUnpaidOrders: 0,
        newOrderValue: effectiveOrderVal,
        totalLiability: 0,
        remainingCredit: 0,
        fundShortage: 0,
        isExceeded: false,
        recommendation: 'APPROVE',
      };
    }

    const totalLiability = ord.status === 'CANCELLED' ? 0 : effectiveOrderVal;
    const remainingCredit = Math.max(0, defaultLimit - totalLiability);
    const fundShortage = Math.max(0, totalLiability - defaultLimit);
    return {
      partyId: ord.retailer_id || null,
      partyKind: 'UNLINKED',
      partyName: ord.retailer_name_raw || 'Direct Party',
      creditTracked: true,
      creditLimit: defaultLimit,
      priorUnpaidOrders: 0,
      newOrderValue: effectiveOrderVal,
      totalLiability,
      remainingCredit,
      fundShortage,
      isExceeded: fundShortage > 0,
      recommendation: fundShortage > 0 ? 'FLAG_HIGH_RISK' : 'APPROVE',
    };
  }

  const orderAlreadyInList = Boolean(
    ord.id && (params.orders || []).some((o) => o.id === ord.id)
  );

  const effectiveOrdersForAll =
    orderAlreadyInList && params.overrideOrderValue !== undefined
      ? (params.orders || []).map((o) =>
          o.id === ord.id ? { ...o, total_amount: effectiveOrderVal } : o
        )
      : params.orders;

  const breakdownAll = calculatePartyCreditBreakdown({
    matchIds: matchedParty.matchIds,
    matchNames: matchedParty.matchNames,
    creditLimit: matchedParty.credit_limit,
    orders: effectiveOrdersForAll,
    invoices: params.invoices,
    payments: params.payments,
    includeDirectUserDistributorOrdersForUserId:
      matchedParty.role === 'DISTRIBUTOR' ? matchedParty.linkedUserId : undefined,
    includeDirectCfsOrdersForUserId:
      matchedParty.role === 'COMMISSION_AGENT' ? matchedParty.linkedUserId : undefined,
  });

  const withoutThis = orderAlreadyInList
    ? calculatePartyCreditBreakdown({
        matchIds: matchedParty.matchIds,
        matchNames: matchedParty.matchNames,
        creditLimit: matchedParty.credit_limit,
        orders: params.orders,
        invoices: params.invoices,
        payments: params.payments,
        includeDirectUserDistributorOrdersForUserId:
          matchedParty.role === 'DISTRIBUTOR' ? matchedParty.linkedUserId : undefined,
        includeDirectCfsOrdersForUserId:
          matchedParty.role === 'COMMISSION_AGENT' ? matchedParty.linkedUserId : undefined,
        excludeOrderId: ord.id,
      })
    : breakdownAll;

  const priorUnpaidOrders = withoutThis.totalLiability;

  const totalLiability = orderAlreadyInList
    ? breakdownAll.totalLiability
    : ord.status === 'CANCELLED'
      ? priorUnpaidOrders
      : calculatePartyCreditBreakdown({
          matchIds: matchedParty.matchIds,
          matchNames: matchedParty.matchNames,
          creditLimit: matchedParty.credit_limit,
          orders: [
            ...(params.orders || []),
            {
              ...(ord as Order),
              total_amount: effectiveOrderVal,
            },
          ],
          invoices: params.invoices,
          payments: params.payments,
          includeDirectUserDistributorOrdersForUserId:
            matchedParty.role === 'DISTRIBUTOR' ? matchedParty.linkedUserId : undefined,
          includeDirectCfsOrdersForUserId:
            matchedParty.role === 'COMMISSION_AGENT' ? matchedParty.linkedUserId : undefined,
        }).totalLiability;

  const remainingCredit = Math.max(
    0,
    Math.round((matchedParty.credit_limit - totalLiability) * 100) / 100
  );
  const fundShortage = Math.max(
    0,
    Math.round((totalLiability - matchedParty.credit_limit) * 100) / 100
  );

  return {
    partyId: matchedParty.id,
    partyKind: matchedParty.partyKind,
    partyName: matchedParty.name,
    creditTracked: true,
    creditLimit: matchedParty.credit_limit,
    priorUnpaidOrders,
    newOrderValue: effectiveOrderVal,
    totalLiability,
    remainingCredit,
    fundShortage,
    isExceeded: fundShortage > 0,
    recommendation: fundShortage > 0 ? 'FLAG_HIGH_RISK' : 'APPROVE',
  };
}

export function extractPaymentNumberFromText(rawText?: string | null): string | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const match = rawText.match(/\b((?:PAY|RMT)-(?:\d{4}-)?\d{3,10})\b/i);
  return match ? match[1].toUpperCase() : null;
}

export interface CanonicalLedgerPartyIdentity {
  partyId: string;
  userCode: string | null;
  partyName: string;
  partyKind: PartyLedgerEntry['party_kind'];
  matchedUser?: User;
  matchedDistributor?: DistributorInstitution;
  matchedRetailer?: Retailer;
}

/**
 * Resolves canonical party_id (preferring user.id when a linked User account exists so
 * Android & Web queries on user.id match uniformly), user_code (CFS-0001 / DIST-001),
 * party_kind, and party_name.
 */
export function resolveCanonicalPartyIdentityForLedger(params: {
  rawPartyId?: string | null;
  users?: User[];
  distributors?: DistributorInstitution[];
  retailers?: Retailer[];
  fallbackName?: string | null;
  fallbackKind?: PartyLedgerEntry['party_kind'];
  existingUserCode?: string | null;
  tenantId?: string | null;
}): CanonicalLedgerPartyIdentity {
  const users = params.users || [];
  const distributors = params.distributors || [];
  const retailers = params.retailers || [];
  const rawId = typeof params.rawPartyId === 'string' ? params.rawPartyId.trim() : '';
  const cleanName = typeof params.fallbackName === 'string' ? params.fallbackName.trim() : '';
  const tenantFilter = (itemTenant?: string | null) =>
    !params.tenantId || !itemTenant || itemTenant === params.tenantId;

  let matchedDist = rawId
    ? distributors.find((d) => tenantFilter(d.tenant_id) && (d.id === rawId || d.code === rawId))
    : undefined;

  let matchedUser = rawId
    ? users.find(
        (u) =>
          tenantFilter(u.tenant_id) &&
          (u.id === rawId ||
            u.firestore_doc_id === rawId ||
            u.user_code === rawId ||
            (u.distributor_id && u.distributor_id === rawId))
      )
    : undefined;

  if (!matchedUser && matchedDist) {
    const distNameLower = matchedDist.name?.trim().toLowerCase();
    matchedUser = users.find(
      (u) =>
        tenantFilter(u.tenant_id) &&
        u.role === 'DISTRIBUTOR' &&
        (u.distributor_id === matchedDist!.id ||
          u.id === matchedDist!.id ||
          (distNameLower && u.name?.trim().toLowerCase() === distNameLower))
    );
  }

  if (!matchedDist && matchedUser?.distributor_id) {
    matchedDist = distributors.find(
      (d) => tenantFilter(d.tenant_id) && d.id === matchedUser!.distributor_id
    );
  }

  const matchedRet =
    !matchedUser && !matchedDist && rawId
      ? retailers.find((r) => tenantFilter(r.tenant_id) && (r.id === rawId || r.code === rawId))
      : undefined;

  // Fallback exact name lookup only if rawId yielded nothing
  if (!matchedUser && !matchedDist && !matchedRet && cleanName) {
    const lowerName = cleanName.toLowerCase();
    matchedUser = users.find(
      (u) =>
        tenantFilter(u.tenant_id) &&
        isCreditTrackedUserRole(u.role) &&
        u.name?.trim().toLowerCase() === lowerName
    );
    if (!matchedUser) {
      matchedDist = distributors.find(
        (d) => tenantFilter(d.tenant_id) && d.name?.trim().toLowerCase() === lowerName
      );
    }
  }

  const partyId =
    matchedUser?.id ||
    matchedDist?.id ||
    matchedRet?.id ||
    rawId;

  const userCode =
    (matchedUser
      ? normalizeUserCode(matchedUser.user_code, matchedUser.role) ||
        matchedUser.user_code ||
        resolveDisplayUserCode(matchedUser, matchedUser.role === 'COMMISSION_AGENT' ? 'CFS' : 'DIST')
      : null) ||
    matchedDist?.code ||
    matchedRet?.code ||
    (params.existingUserCode ? params.existingUserCode.trim() : null) ||
    null;

  const partyName =
    matchedUser?.name?.trim() ||
    matchedDist?.name?.trim() ||
    matchedRet?.name?.trim() ||
    cleanName ||
    '';

  const partyKind: PartyLedgerEntry['party_kind'] = matchedUser
    ? params.fallbackKind || (matchedDist ? 'DISTRIBUTOR_INSTITUTION' : 'USER')
    : matchedDist
      ? 'DISTRIBUTOR_INSTITUTION'
      : matchedRet
        ? 'RETAILER'
        : params.fallbackKind || 'USER';

  return {
    partyId,
    userCode,
    partyName,
    partyKind,
    matchedUser,
    matchedDistributor: matchedDist,
    matchedRetailer: matchedRet,
  };
}

export interface PartyLedgerDocCandidate {
  docId?: string;
  entry: PartyLedgerEntry;
}

export interface PartyLedgerReconciliationResult {
  deduplicatedEntries: PartyLedgerEntry[];
  docIdsToDelete: string[];
  docsToUpsert: PartyLedgerEntry[];
}

function isPaymentCreditLedgerRow(entry: PartyLedgerEntry): boolean {
  const t = String(entry.entry_type || '').trim().toUpperCase();
  return t === 'PAYMENT_CREDIT' || t === 'CREDIT' || Boolean(entry.payment_id) || entry.id.startsWith('pl_pay_');
}

/**
 * Deduplicates payment rows in `party_ledger` (e.g., an old random `pl_1796...` doc alongside
 * a canonical `pl_pay_<payment.id>` doc referencing the same payment_id or payment_number),
 * backfills `payment_number` (PAY-2026-...), canonical `party_id` (user.id), and `user_code`
 * (CFS-0001 / DIST-001), and ensures every VERIFIED B2B payment has a single deterministic
 * `pl_pay_<payment.id>` ledger entry.
 */
export function reconcileAndDeduplicatePartyLedgerEntries(params: {
  entries: Array<PartyLedgerEntry | PartyLedgerDocCandidate>;
  payments?: Payment[];
  users?: User[];
  distributors?: DistributorInstitution[];
  retailers?: Retailer[];
  orders?: Order[];
  invoices?: Invoice[];
  defaultCreditLimit?: number;
  backfillMissingVerifiedPayments?: boolean;
}): PartyLedgerReconciliationResult {
  const users = params.users || [];
  const distributors = params.distributors || [];
  const retailers = params.retailers || [];
  const payments = params.payments || [];

  const paymentById = new Map<string, Payment>();
  const paymentByNumber = new Map<string, Payment>();
  payments.forEach((p) => {
    if (p.id) paymentById.set(p.id, p);
    if (p.payment_number) {
      const key = `${p.tenant_id || 'tenant_ms_enterprises'}::${String(p.payment_number).trim().toUpperCase()}`;
      if (!paymentByNumber.has(key)) paymentByNumber.set(key, p);
      const bareKey = String(p.payment_number).trim().toUpperCase();
      if (!paymentByNumber.has(bareKey)) paymentByNumber.set(bareKey, p);
    }
  });

  // Pre-compute party credit profiles if orders/invoices provided so synthesized/backfilled entries carry accurate snapshots
  const partyRecords =
    params.orders || params.invoices
      ? buildPartyCreditRecords({
          retailers,
          distributors,
          users,
          orders: params.orders || [],
          invoices: params.invoices || [],
          payments,
          defaultCreditLimit: params.defaultCreditLimit ?? 50000,
        })
      : [];

  const findPartyMetrics = (matchKey?: string | null) =>
    matchKey ? partyRecords.find((pr) => pr.id === matchKey || pr.matchIds.includes(matchKey)) : undefined;

  const normalizedCandidates: Array<{ docId: string; entry: PartyLedgerEntry }> = (params.entries || []).map(
    (item) => {
      if ('entry' in item && item.entry) {
        return {
          docId: item.docId || item.entry.id,
          entry: item.entry,
        };
      }
      const entry = item as PartyLedgerEntry;
      return {
        docId: entry.id,
        entry,
      };
    }
  );

  const nonPaymentEntries: PartyLedgerEntry[] = [];
  const paymentGroups = new Map<string, Array<{ docId: string; entry: PartyLedgerEntry; matchedPayment?: Payment; resolvedPayNum: string | null }>>();

  normalizedCandidates.forEach(({ docId, entry }) => {
    if (!isPaymentCreditLedgerRow(entry)) {
      const identity = resolveCanonicalPartyIdentityForLedger({
        rawPartyId: entry.party_id,
        users,
        distributors,
        retailers,
        fallbackName: entry.party_name,
        fallbackKind: entry.party_kind,
        existingUserCode: entry.user_code,
        tenantId: entry.tenant_id,
      });
      nonPaymentEntries.push({
        ...entry,
        party_id: identity.partyId || entry.party_id,
        user_code: entry.user_code ?? identity.userCode,
        party_name: identity.partyName || entry.party_name,
      });
      return;
    }

    const extractedPayNum =
      (entry.payment_number ? String(entry.payment_number).trim().toUpperCase() : null) ||
      extractPaymentNumberFromText(entry.notes);

    const idDerivedPayId = docId.startsWith('pl_pay_')
      ? docId.slice('pl_pay_'.length)
      : entry.id.startsWith('pl_pay_')
        ? entry.id.slice('pl_pay_'.length)
        : null;

    const matchedPayment =
      (entry.payment_id ? paymentById.get(entry.payment_id) : undefined) ||
      (idDerivedPayId ? paymentById.get(idDerivedPayId) : undefined) ||
      (extractedPayNum
        ? paymentByNumber.get(`${entry.tenant_id || 'tenant_ms_enterprises'}::${extractedPayNum}`) ||
          paymentByNumber.get(extractedPayNum)
        : undefined);

    const resolvedPayId = matchedPayment?.id || entry.payment_id || idDerivedPayId || null;
    const resolvedPayNum =
      (matchedPayment?.payment_number ? String(matchedPayment.payment_number).trim().toUpperCase() : null) ||
      extractedPayNum ||
      null;

    const groupKey = resolvedPayId
      ? `payid::${resolvedPayId}`
      : resolvedPayNum
        ? `paynum::${entry.tenant_id || 'tenant_ms_enterprises'}::${resolvedPayNum}`
        : `doc::${docId}`;

    const list = paymentGroups.get(groupKey) || [];
    list.push({ docId, entry, matchedPayment, resolvedPayNum });
    paymentGroups.set(groupKey, list);
  });

  const docIdsToDeleteSet = new Set<string>();
  const docsToUpsertMap = new Map<string, PartyLedgerEntry>();
  const finalPaymentEntries: PartyLedgerEntry[] = [];
  const coveredPaymentIds = new Set<string>();
  const coveredPaymentNumbers = new Set<string>();

  paymentGroups.forEach((group, groupKey) => {
    const matchedPayment = group.find((g) => g.matchedPayment)?.matchedPayment;
    const resolvedPayId =
      matchedPayment?.id ||
      group.find((g) => g.entry.payment_id)?.entry.payment_id ||
      (groupKey.startsWith('payid::') ? groupKey.slice('payid::'.length) : null);

    const canonicalId = resolvedPayId
      ? `pl_pay_${resolvedPayId}`
      : group.find((g) => g.docId.startsWith('pl_pay_'))?.docId || group[0].docId;

    const existingCanonicalItem = group.find((g) => g.docId === canonicalId);
    // Pick best template row: prefer existing canonical row, else newest/most complete random row
    const sortedFallback = [...group].sort((a, b) => {
      const aHasPayId = a.entry.payment_id ? 1 : 0;
      const bHasPayId = b.entry.payment_id ? 1 : 0;
      if (bHasPayId !== aHasPayId) return bHasPayId - aHasPayId;
      const aTime = new Date(a.entry.created_at || 0).getTime() || 0;
      const bTime = new Date(b.entry.created_at || 0).getTime() || 0;
      return bTime - aTime;
    });
    const sourceItem = existingCanonicalItem || sortedFallback[0];
    const sourceEntry = sourceItem.entry;

    const tenantId = matchedPayment?.tenant_id || sourceEntry.tenant_id || 'tenant_ms_enterprises';
    const identity = resolveCanonicalPartyIdentityForLedger({
      rawPartyId: matchedPayment?.retailer_id || sourceEntry.party_id,
      users,
      distributors,
      retailers,
      fallbackName: matchedPayment?.retailer_name || sourceEntry.party_name,
      fallbackKind: sourceEntry.party_kind,
      existingUserCode: sourceEntry.user_code,
      tenantId,
    });

    const paymentNumber =
      matchedPayment?.payment_number ||
      group.find((g) => g.resolvedPayNum)?.resolvedPayNum ||
      sourceEntry.payment_number ||
      null;

    if (resolvedPayId) coveredPaymentIds.add(resolvedPayId);
    if (paymentNumber) coveredPaymentNumbers.add(String(paymentNumber).trim().toUpperCase());

    const creditAmount = matchedPayment
      ? Math.max(0, Math.round((Number(matchedPayment.verified_amount ?? matchedPayment.amount) || 0) * 100) / 100)
      : Math.max(0, Math.round((Number(sourceEntry.credit_amount) || 0) * 100) / 100);

    const partyMetrics = findPartyMetrics(identity.partyId) || findPartyMetrics(matchedPayment?.retailer_id || sourceEntry.party_id);
    const defaultNotes = matchedPayment
      ? formatCleanPaymentDescription({
          paymentMode: matchedPayment.payment_mode,
          referenceNumber: matchedPayment.reference_number,
          submittedAmount: matchedPayment.submitted_amount ?? matchedPayment.amount,
          verifiedAmount: matchedPayment.verified_amount ?? matchedPayment.amount,
        })
      : sourceEntry.notes || (paymentNumber ? `Payment #${paymentNumber}` : 'Payment');

    const canonicalEntry: PartyLedgerEntry = {
      ...sourceEntry,
      id: canonicalId,
      tenant_id: tenantId,
      party_id: identity.partyId || sourceEntry.party_id,
      user_code: identity.userCode ?? sourceEntry.user_code ?? null,
      party_kind: identity.partyKind || sourceEntry.party_kind || 'USER',
      party_name: identity.partyName || sourceEntry.party_name,
      entry_type: 'PAYMENT_CREDIT',
      payment_id: resolvedPayId ?? sourceEntry.payment_id ?? null,
      payment_number: paymentNumber,
      debit_amount: 0,
      credit_amount: creditAmount,
      balance_after:
        sourceEntry.balance_after !== undefined
          ? sourceEntry.balance_after
          : partyMetrics?.total_liability ?? -creditAmount,
      credit_limit_snapshot: sourceEntry.credit_limit_snapshot ?? partyMetrics?.credit_limit ?? 0,
      remaining_credit_after: sourceEntry.remaining_credit_after ?? partyMetrics?.remaining_credit ?? 0,
      fund_shortage_after: sourceEntry.fund_shortage_after ?? partyMetrics?.fund_shortage ?? 0,
      is_credit_note_discount: false,
      credit_note_number: null,
      notes: sourceEntry.notes || defaultNotes,
      created_at: ensureFullISO(
        sourceEntry.created_at ||
          matchedPayment?.verified_at ||
          matchedPayment?.created_at ||
          matchedPayment?.payment_date
      ),
    };

    // Mark every non-canonical doc (e.g. random `pl_1796...`) in this duplicate group for Firestore deletion
    group.forEach((item) => {
      if (item.docId && item.docId !== canonicalId) {
        docIdsToDeleteSet.add(item.docId);
      }
    });

    const needsUpsert =
      !existingCanonicalItem ||
      existingCanonicalItem.entry.id !== canonicalEntry.id ||
      existingCanonicalItem.entry.party_id !== canonicalEntry.party_id ||
      (canonicalEntry.user_code && existingCanonicalItem.entry.user_code !== canonicalEntry.user_code) ||
      (canonicalEntry.payment_number && existingCanonicalItem.entry.payment_number !== canonicalEntry.payment_number) ||
      (canonicalEntry.payment_id && existingCanonicalItem.entry.payment_id !== canonicalEntry.payment_id) ||
      existingCanonicalItem.entry.entry_type !== canonicalEntry.entry_type ||
      Math.abs((Number(existingCanonicalItem.entry.credit_amount) || 0) - canonicalEntry.credit_amount) >= 0.01;

    if (needsUpsert) {
      docsToUpsertMap.set(canonicalId, canonicalEntry);
    }

    finalPaymentEntries.push(canonicalEntry);
  });

  // Ensure all VERIFIED B2B payments have a deterministic canonical pl_pay_<payment.id> entry
  if (params.backfillMissingVerifiedPayments !== false && payments.length > 0) {
    payments.forEach((pay) => {
      if (!pay.id || pay.payment_purpose === 'SALES_REP_REMITTANCE') return;
      if (normalizePaymentStatusValue(pay.status) !== 'VERIFIED') return;
      const upperNum = pay.payment_number ? String(pay.payment_number).trim().toUpperCase() : '';
      if (coveredPaymentIds.has(pay.id) || (upperNum && coveredPaymentNumbers.has(upperNum))) {
        return;
      }

      const tenantId = pay.tenant_id || 'tenant_ms_enterprises';
      const identity = resolveCanonicalPartyIdentityForLedger({
        rawPartyId: pay.retailer_id,
        users,
        distributors,
        retailers,
        fallbackName: pay.retailer_name,
        tenantId,
      });
      if (!identity.partyId) return;

      const creditVal = Math.max(
        0,
        Math.round((Number(pay.verified_amount ?? pay.amount) || 0) * 100) / 100
      );
      if (creditVal <= 0) return;

      const canonicalId = `pl_pay_${pay.id}`;
      const partyMetrics = findPartyMetrics(identity.partyId) || findPartyMetrics(pay.retailer_id);
      const backfilledEntry: PartyLedgerEntry = {
        id: canonicalId,
        tenant_id: tenantId,
        party_id: identity.partyId,
        user_code: identity.userCode,
        party_kind: identity.partyKind,
        party_name: identity.partyName || pay.retailer_name || 'Customer Account',
        entry_type: 'PAYMENT_CREDIT',
        order_id: null,
        order_number: null,
        invoice_id: pay.matched_invoice_id || null,
        invoice_number: null,
        payment_id: pay.id,
        payment_number: pay.payment_number || null,
        debit_amount: 0,
        credit_amount: creditVal,
        balance_after: partyMetrics?.total_liability ?? -creditVal,
        credit_limit_snapshot: partyMetrics?.credit_limit ?? 0,
        remaining_credit_after: partyMetrics?.remaining_credit ?? 0,
        fund_shortage_after: partyMetrics?.fund_shortage ?? 0,
        is_credit_note_discount: false,
        credit_note_number: null,
        notes: formatCleanPaymentDescription({
          paymentMode: pay.payment_mode,
          referenceNumber: pay.reference_number,
          submittedAmount: pay.submitted_amount ?? pay.amount,
          verifiedAmount: pay.verified_amount ?? pay.amount,
        }),
        created_by_user_id: pay.verified_by_user_id || pay.submitted_by_user_id || null,
        created_by_name: pay.collector_name || 'Accounts',
        created_at: ensureFullISO(pay.verified_at || pay.created_at || pay.payment_date),
      };

      coveredPaymentIds.add(pay.id);
      if (upperNum) coveredPaymentNumbers.add(upperNum);
      finalPaymentEntries.push(backfilledEntry);
      docsToUpsertMap.set(canonicalId, backfilledEntry);
    });
  }

  const deduplicatedEntries = sortNewestFirst([...finalPaymentEntries, ...nonPaymentEntries]);

  return {
    deduplicatedEntries,
    docIdsToDelete: Array.from(docIdsToDeleteSet),
    docsToUpsert: Array.from(docsToUpsertMap.values()),
  };
}

export const POST_VERIFICATION_ORDER_STATUSES: ReadonlySet<string> = new Set([
  'VERIFIED',
  'VERIFIED_BY_BILLING',
  'APPROVED',
  'PO_GENERATED',
  'CONFIRMED',
  'PUNCHED_TO_PRINCIPAL',
  'PRINCIPAL_DISPATCHED',
  'DISPATCHED',
  'DELIVERED',
  'INVOICED',
  'VERIFIED_AND_INVOICED',
]);

/**
 * Computes the single canonical `account_summary` map published onto `users/{userId}`
 * in Firestore so the Android Mobile App operates strictly as a real-time mirror with
 * zero local shadow calculations.
 */
export function computeUserAccountSummary(
  user: User,
  params: {
    orders: Order[];
    invoices: Invoice[];
    payments: Payment[];
    distributors?: DistributorInstitution[];
    cfsMarginLedger?: CfsMarginLedgerEntry[];
    salesRepRemittanceLedger?: SalesRepRemittanceEntry[];
    tenantSettings?: Partial<TenantSettings> | null;
    allUsers?: User[];
    defaultCreditLimit?: number;
    nowIso?: string;
  }
): AccountSummary {
  const updatedAt = params.nowIso || new Date().toISOString();
  const tenantId = user.tenant_id;
  const scopedOrders = (params.orders || []).filter((o) => !tenantId || !o.tenant_id || o.tenant_id === tenantId);
  const scopedInvoices = (params.invoices || []).filter((i) => !tenantId || !i.tenant_id || i.tenant_id === tenantId);
  const scopedPayments = (params.payments || []).filter((p) => !tenantId || !p.tenant_id || p.tenant_id === tenantId);
  const scopedMarginLedger = (params.cfsMarginLedger || []).filter(
    (e) => !tenantId || !e.tenant_id || e.tenant_id === tenantId
  );

  const defaultMarginSummary: AccountSummaryMargin = {
    total_earned: 0,
    locked_margin: 0,
    eligible_margin: 0,
    pending_approval_margin: 0,
    approved_margin: 0,
    paid_margin: 0,
    margin_rate_percent:
      user.role === 'COMMISSION_AGENT' ? resolveCfsMarginRatePercent(user) : 0,
    payout_cycle: normalizeCfsPayoutCycle(
      user.cfs_payout_cycle || params.tenantSettings?.default_cfs_payout_cycle,
      'WEEKLY'
    ),
  };

  if (user.role === 'SALES_EXECUTIVE') {
    const repBreakdown = computeSalesRepLivePendingRemittance({
      rep: user,
      remittanceLedger: params.salesRepRemittanceLedger || [],
      orders: scopedOrders,
      payments: scopedPayments,
      users: params.allUsers || [user],
    });
    const repVerifiedOrders = scopedOrders.filter(
      (ord) =>
        ord.status !== 'CANCELLED' &&
        POST_VERIFICATION_ORDER_STATUSES.has(String(ord.status || '').toUpperCase()) &&
        isSalesRepOrderOwnedBy(ord, user, params.allUsers || [user])
    );
    const verifiedOrderValue = round2Margin(
      repVerifiedOrders.reduce((sum, ord) => sum + Math.max(0, Number(ord.total_amount) || 0), 0)
    );

    return {
      verified_order_value: verifiedOrderValue,
      gross_order_payable: repBreakdown.totalDispatchedStockValue,
      total_liability: repBreakdown.pendingRemittance,
      available_credit: 0,
      credit_limit: 0,
      remittance_collected: repBreakdown.totalVerifiedRemitted,
      pending_remittance: repBreakdown.pendingRemittance,
      crate_custody_balance: Math.max(0, Number(user.crate_custody_balance) || 0),
      margin_summary: defaultMarginSummary,
      updated_at: updatedAt,
    };
  }

  const linkedDist = findLinkedDistributorForUser(user, params.distributors || []);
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
  const idSet = new Set(matchIds);
  const matchNames = [user.name, ...(linkedDist ? [linkedDist.name] : [])];

  const defaultLimit =
    typeof params.defaultCreditLimit === 'number' && params.defaultCreditLimit >= 0
      ? params.defaultCreditLimit
      : 50000;

  const creditLimit =
    typeof user.credit_limit === 'number'
      ? Math.max(0, user.credit_limit)
      : typeof linkedDist?.credit_limit === 'number'
        ? Math.max(0, linkedDist.credit_limit)
        : defaultLimit;

  const breakdown = calculatePartyCreditBreakdown({
    matchIds,
    matchNames,
    creditLimit,
    fallbackOutstanding:
      user.current_outstanding !== undefined
        ? user.current_outstanding
        : linkedDist?.current_outstanding,
    orders: scopedOrders,
    invoices: scopedInvoices,
    payments: scopedPayments,
    includeDirectUserDistributorOrdersForUserId:
      user.role === 'DISTRIBUTOR' ? user.id : undefined,
    includeDirectCfsOrdersForUserId:
      user.role === 'COMMISSION_AGENT' ? user.id : undefined,
  });

  // Verified order value across unique non-cancelled post-verification orders owned by this party
  const seenOrderIds = new Set<string>();
  let verifiedOrderValue = 0;
  for (const ord of scopedOrders) {
    if (!ord?.id || seenOrderIds.has(ord.id)) continue;
    if (ord.status === 'CANCELLED') continue;
    if (!POST_VERIFICATION_ORDER_STATUSES.has(String(ord.status || '').toUpperCase())) continue;

    const belongsToParty =
      doesOrderBelongToParty(
        ord,
        idSet,
        new Set<string>(),
        user.role === 'DISTRIBUTOR' ? user.id : undefined,
        user.role === 'COMMISSION_AGENT' ? user.id : undefined
      ) ||
      (user.role === 'COMMISSION_AGENT' &&
        Boolean(
          (ord.commission_agent_id && idSet.has(ord.commission_agent_id)) ||
            (ord.created_by_user_id &&
              idSet.has(ord.created_by_user_id) &&
              resolveEffectiveOrderSourceRole(
                ord,
                params.allUsers || [user],
                params.distributors || []
              ) === 'COMMISSION_AGENT')
        ));

    if (!belongsToParty) continue;
    seenOrderIds.add(ord.id);
    verifiedOrderValue += Math.max(0, Number(ord.total_amount) || 0);
  }

  let marginSummary = defaultMarginSummary;
  if (user.role === 'COMMISSION_AGENT') {
    const cfsSummary = computeCfsMarginSummary({
      cfsUser: user,
      ledgerEntries: scopedMarginLedger,
      tenantSettings: params.tenantSettings,
    });
    marginSummary = {
      total_earned: round2Margin(
        cfsSummary.total_earned ??
          cfsSummary.locked_margin +
            cfsSummary.eligible_margin +
            cfsSummary.pending_approval_margin +
            cfsSummary.approved_ready_margin +
            cfsSummary.paid_margin_total
      ),
      locked_margin: cfsSummary.locked_margin,
      eligible_margin: cfsSummary.eligible_margin,
      pending_approval_margin: cfsSummary.pending_approval_margin,
      approved_margin: cfsSummary.approved_ready_margin,
      paid_margin: cfsSummary.paid_margin_total,
      margin_rate_percent: cfsSummary.margin_rate_percent,
      payout_cycle: cfsSummary.payout_cycle,
    };
  }

  const grossOrderPayable = round2Margin(
    breakdown.nonCancelledOrdersTotal + breakdown.standaloneInvoicesTotal
  );
  const totalLiability = round2Margin(breakdown.totalLiability);

  return {
    verified_order_value: round2Margin(verifiedOrderValue),
    gross_order_payable: grossOrderPayable,
    total_liability: totalLiability,
    available_credit: round2Margin(breakdown.remainingCredit),
    credit_limit: round2Margin(creditLimit),
    remittance_collected: round2Margin(breakdown.verifiedPaymentsTotal),
    pending_remittance: round2Margin(Math.max(0, totalLiability)),
    crate_custody_balance: Math.max(0, Number(user.crate_custody_balance) || 0),
    margin_summary: marginSummary,
    updated_at: updatedAt,
  };
}

function getCanonicalInvoiceNetPayable(inv: Invoice): number {
  if (inv.gross_amount !== undefined) {
    return Math.max(0, round2Margin(Number(inv.total_amount) || 0));
  }
  const cnDiscount = inv.is_credit_note_discount
    ? Math.max(0, Number(inv.credit_note_discount_amount) || 0)
    : 0;
  return Math.max(0, round2Margin((Number(inv.total_amount) || 0) - cnDiscount));
}

export function reconcileUnallocatedVerifiedPayments(params: {
  payments: Payment[];
  invoices: Invoice[];
  orders: Order[];
  users: User[];
  distributors: DistributorInstitution[];
  retailers: Retailer[];
  defaultCreditLimit?: number;
}): {
  payments: Payment[];
  invoices: Invoice[];
  changedPayments: Payment[];
  changedInvoices: Invoice[];
  affectedPartyUserIds: string[];
} {
  const {
    payments,
    invoices,
    orders,
    users,
    distributors,
    retailers,
    defaultCreditLimit = 50000,
  } = params;

  const workingPayments = payments.map((p) => ({
    ...p,
    allocations: Array.isArray(p.allocations) ? p.allocations.map((a) => ({ ...a })) : undefined,
  }));
  const workingInvoices = invoices.map((i) => ({ ...i }));

  const invoiceById = new Map<string, Invoice>();
  workingInvoices.forEach((inv) => invoiceById.set(inv.id, inv));

  const ordersById = new Map<string, Order>();
  orders.forEach((ord) => ordersById.set(ord.id, ord));

  const tenantIds = Array.from(
    new Set([
      ...workingPayments.map((p) => p.tenant_id || 'tenant_ms_enterprises'),
      ...workingInvoices.map((i) => i.tenant_id || 'tenant_ms_enterprises'),
    ])
  );

  const partyRecordsByTenant = new Map<string, PartyCreditRecord[]>();
  tenantIds.forEach((tId) => {
    partyRecordsByTenant.set(
      tId,
      buildPartyCreditRecords({
        retailers: retailers.filter((r) => !r.tenant_id || r.tenant_id === tId),
        distributors: distributors.filter((d) => !d.tenant_id || d.tenant_id === tId),
        users: users.filter((u) => !u.tenant_id || u.tenant_id === tId),
        orders: orders.filter((o) => !o.tenant_id || o.tenant_id === tId),
        invoices: workingInvoices.filter((i) => !i.tenant_id || i.tenant_id === tId),
        payments: workingPayments.filter((p) => !p.tenant_id || p.tenant_id === tId),
        defaultCreditLimit,
      })
    );
  });

  // Process oldest verified unallocated payments first for deterministic FIFO settlement
  const candidatePayments = workingPayments
    .filter((p) => {
      if (!p || p.status !== 'VERIFIED' || p.payment_purpose === 'SALES_REP_REMITTANCE') {
        return false;
      }
      const hasAllocations = Array.isArray(p.allocations) && p.allocations.length > 0;
      if (hasAllocations) return false;
      const amt = Math.max(0, round2Margin(Number(p.verified_amount ?? p.amount) || 0));
      return amt > 0;
    })
    .sort((a, b) => {
      const dateCmp = String(a.payment_date || a.verified_at || '').localeCompare(
        String(b.payment_date || b.verified_at || '')
      );
      if (dateCmp !== 0) return dateCmp;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });

  const changedPaymentIds = new Set<string>();
  const changedInvoiceIds = new Set<string>();
  const affectedUserIds = new Set<string>();

  for (const pay of candidatePayments) {
    const tId = pay.tenant_id || 'tenant_ms_enterprises';
    const tenantParties = partyRecordsByTenant.get(tId) || [];
    const matchedParty = pay.retailer_id
      ? tenantParties.find((p) => p.matchIds.includes(pay.retailer_id!))
      : undefined;
    const matchIdSet = new Set<string>(
      matchedParty ? matchedParty.matchIds : pay.retailer_id ? [pay.retailer_id] : []
    );
    if (matchIdSet.size === 0 && !pay.matched_invoice_id) continue;

    let remainingBudget = Math.max(0, round2Margin(Number(pay.verified_amount ?? pay.amount) || 0));
    if (remainingBudget <= 0) continue;

    const allocations: Array<{ invoice_id: string; invoice_number: string; amount: number }> = [];
    const settledInvIds = new Set<string>();

    const applyToInv = (inv: Invoice) => {
      if (remainingBudget <= 0) return;
      if (settledInvIds.has(inv.id)) return;
      if (inv.tenant_id && pay.tenant_id && inv.tenant_id !== pay.tenant_id) return;
      if (inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL') return;
      if (inv.status === 'PAID') return;

      const netTotal = getCanonicalInvoiceNetPayable(inv);
      const currentPaid = Math.max(0, Number(inv.paid_amount) || 0);
      const due = Math.max(0, round2Margin(netTotal - currentPaid));
      if (due <= 0.005) return;

      const applied = round2Margin(Math.min(remainingBudget, due));
      if (applied <= 0) return;

      const nextPaid = Math.min(netTotal, round2Margin(currentPaid + applied));
      const nextStatus: Invoice['status'] =
        nextPaid >= netTotal - 0.005 ? 'PAID' : nextPaid > 0 ? 'PARTIAL' : inv.status;

      inv.paid_amount = nextPaid;
      inv.status = nextStatus;

      // Backfill canonical party linkage on settled CFS / distributor invoices
      if (!inv.retailer_id && matchedParty?.id) {
        inv.retailer_id = matchedParty.id;
      } else if (!inv.retailer_id && inv.cfs_user_id) {
        inv.retailer_id = inv.cfs_user_id;
      } else if (!inv.retailer_id && pay.retailer_id) {
        inv.retailer_id = pay.retailer_id;
      }
      if (!inv.cfs_user_id && (matchedParty?.role === 'COMMISSION_AGENT' || matchedParty?.category === 'CFS')) {
        inv.cfs_user_id = matchedParty.id;
      }

      changedInvoiceIds.add(inv.id);
      if (inv.cfs_user_id) affectedUserIds.add(inv.cfs_user_id);
      if (inv.retailer_id) affectedUserIds.add(inv.retailer_id);

      remainingBudget = Math.max(0, round2Margin(remainingBudget - applied));
      settledInvIds.add(inv.id);
      allocations.push({
        invoice_id: inv.id,
        invoice_number: inv.invoice_number || '',
        amount: applied,
      });
    };

    if (pay.matched_invoice_id) {
      const explicitInv = invoiceById.get(pay.matched_invoice_id);
      if (explicitInv) applyToInv(explicitInv);
    }

    if (remainingBudget > 0 && matchIdSet.size > 0) {
      const openInvoices = workingInvoices
        .filter((inv) => {
          if (settledInvIds.has(inv.id)) return false;
          if (inv.tenant_id && pay.tenant_id && inv.tenant_id !== pay.tenant_id) return false;
          if (inv.status === 'PAID') return false;
          if (inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL') return false;
          const belongs = doesInvoiceBelongToPartySet({
            invoice: inv,
            matchIdSet,
            partyRole: matchedParty?.role,
            ordersById,
          });
          if (!belongs) return false;
          const netTotal = getCanonicalInvoiceNetPayable(inv);
          return netTotal - (Number(inv.paid_amount) || 0) > 0.005;
        })
        .sort(
          (a, b) =>
            String(a.invoice_date || '').localeCompare(String(b.invoice_date || '')) ||
            String(a.id || '').localeCompare(String(b.id || ''))
        );

      for (const inv of openInvoices) {
        if (remainingBudget <= 0) break;
        applyToInv(inv);
      }
    }

    if (allocations.length > 0) {
      pay.allocations = allocations;
      if (!pay.matched_invoice_id && allocations[0]?.invoice_id) {
        pay.matched_invoice_id = allocations[0].invoice_id;
      }
      changedPaymentIds.add(pay.id);
      if (pay.retailer_id) affectedUserIds.add(pay.retailer_id);
      if (matchedParty?.id) affectedUserIds.add(matchedParty.id);
    }
  }

  return {
    payments: workingPayments,
    invoices: workingInvoices,
    changedPayments: workingPayments.filter((p) => changedPaymentIds.has(p.id)),
    changedInvoices: workingInvoices.filter((i) => changedInvoiceIds.has(i.id)),
    affectedPartyUserIds: Array.from(affectedUserIds),
  };
}



