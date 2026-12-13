import {
  CfsMarginLedgerEntry,
  CfsMarginLedgerStatus,
  CfsMarginSummary,
  CfsPayoutCycle,
  Company,
  DistributorInstitution,
  Invoice,
  MarginPayoutMode,
  MarginPayoutRequest,
  MarginPayoutRequestStatus,
  Order,
  TenantSettings,
  User,
  UserRole,
} from '../types';
import { resolveEffectiveOrderSourceRole } from './caRoutingLogic';
import { resolveDisplayUserCode } from './userCode';

export function round2Margin(val: number): number {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export function canInitiateMarginPayout(role?: UserRole | string | null): boolean {
  return role === 'ACCOUNTANT' || role === 'ADMIN' || role === 'SUB_ADMIN';
}

export function canApproveMarginPayout(role?: UserRole | string | null): boolean {
  return role === 'ADMIN' || role === 'SUB_ADMIN';
}

export function canDisburseMarginPayout(role?: UserRole | string | null): boolean {
  return role === 'ACCOUNTANT' || role === 'ADMIN' || role === 'SUB_ADMIN';
}

export function normalizeCfsPayoutCycle(raw?: string | null, fallback: CfsPayoutCycle = 'WEEKLY'): CfsPayoutCycle {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'BI_WEEKLY' || s === 'BIWEEKLY') return 'BI_WEEKLY';
  if (s === 'MONTHLY') return 'MONTHLY';
  if (s === 'WEEKLY') return 'WEEKLY';
  return fallback;
}

export function normalizeCfsMarginLedgerStatus(raw?: string | null): CfsMarginLedgerStatus {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'ELIGIBLE_FOR_PAYOUT') return 'ELIGIBLE_FOR_PAYOUT';
  if (s === 'REQUESTED') return 'REQUESTED';
  if (s === 'APPROVED_FOR_PAYOUT') return 'APPROVED_FOR_PAYOUT';
  if (s === 'PAID') return 'PAID';
  return 'LOCKED_UNPAID_INVOICE';
}

export function normalizeMarginPayoutRequestStatus(raw?: string | null): MarginPayoutRequestStatus {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'APPROVED_FOR_PAYOUT') return 'APPROVED_FOR_PAYOUT';
  if (s === 'REJECTED') return 'REJECTED';
  if (s === 'PAID') return 'PAID';
  return 'PENDING_ADMIN_APPROVAL';
}

export function normalizeMarginPayoutMode(raw?: string | null): MarginPayoutMode {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'UPI') return 'UPI';
  if (s === 'CHEQUE') return 'CHEQUE';
  if (s === 'CASH') return 'CASH';
  return 'NEFT_RTGS';
}

/**
 * Resolves whether an order belongs to a CFS (COMMISSION_AGENT) and returns their canonical User.id.
 * Never returns a SALES_EXECUTIVE, DISTRIBUTOR, or BE_DIRECT creator.
 */
export function resolveCfsUserIdForOrder(
  order: Partial<Order> | null | undefined,
  users: User[] = [],
  distributors: DistributorInstitution[] = []
): string | null {
  if (!order) return null;
  const effectiveRole = resolveEffectiveOrderSourceRole(order, users, distributors);
  if (effectiveRole !== 'COMMISSION_AGENT') return null;

  const candidateIds = [order.commission_agent_id, order.created_by_user_id].filter(Boolean) as string[];
  for (const cid of candidateIds) {
    const matched = users.find((u) => u.id === cid || u.firestore_doc_id === cid);
    if (matched && matched.role === 'COMMISSION_AGENT') {
      return matched.id;
    }
  }
  return order.commission_agent_id || order.created_by_user_id || null;
}

export function resolveCfsUserForInvoice(
  invoice: Partial<Invoice> | null | undefined,
  order: Partial<Order> | null | undefined,
  users: User[] = [],
  distributors: DistributorInstitution[] = []
): User | undefined {
  if (invoice?.cfs_user_id) {
    const direct = users.find((u) => u.id === invoice.cfs_user_id || u.firestore_doc_id === invoice.cfs_user_id);
    if (direct && direct.role === 'COMMISSION_AGENT') return direct;
  }
  const cfsId = resolveCfsUserIdForOrder(order, users, distributors);
  if (!cfsId) return undefined;
  return users.find((u) => (u.id === cfsId || u.firestore_doc_id === cfsId) && u.role === 'COMMISSION_AGENT');
}

export function resolveCfsMarginRatePercent(
  cfsUser: Partial<User> | null | undefined,
  companyId?: string | null
): number {
  if (!cfsUser) return 0;
  if (companyId && cfsUser.cfs_company_margin_rates && cfsUser.cfs_company_margin_rates[companyId] !== undefined) {
    const override = Number(cfsUser.cfs_company_margin_rates[companyId]);
    if (!Number.isNaN(override)) {
      return Math.min(100, Math.max(0, round2Margin(override)));
    }
  }
  const base = Number(cfsUser.cfs_margin_rate_percent ?? 0);
  if (Number.isNaN(base)) return 0;
  return Math.min(100, Math.max(0, round2Margin(base)));
}

export function resolveCfsPayoutCycle(
  cfsUser?: Partial<User> | null,
  tenantSettings?: Partial<TenantSettings> | null
): CfsPayoutCycle {
  return normalizeCfsPayoutCycle(
    cfsUser?.cfs_payout_cycle || tenantSettings?.default_cfs_payout_cycle,
    'WEEKLY'
  );
}

export function isInvoiceGrossFullyPaid(invoice: Partial<Invoice> | null | undefined): boolean {
  if (!invoice) return false;
  if (invoice.status === 'PAID') return true;
  const total = round2Margin(Number(invoice.total_amount) || 0);
  const paid = round2Margin(Number(invoice.paid_amount) || 0);
  return total >= 0 && paid >= Math.max(0, total - 0.01);
}

/**
 * Builds deterministic idempotent CFS Margin Accrual ledger entry (`cml_inv_<invoiceId>`).
 */
export function buildCfsMarginAccrualEntry(params: {
  invoice: Invoice;
  order?: Order | null;
  cfsUser: User;
  companies?: Company[];
  existingEntry?: CfsMarginLedgerEntry | null;
  createdByUser?: Partial<User> | null;
  nowIso?: string;
}): CfsMarginLedgerEntry {
  const { invoice, order, cfsUser, companies = [], existingEntry, createdByUser } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const ratePercent =
    existingEntry && existingEntry.status !== 'LOCKED_UNPAID_INVOICE' && existingEntry.margin_rate_percent > 0
      ? existingEntry.margin_rate_percent
      : resolveCfsMarginRatePercent(cfsUser, invoice.company_id);

  const grossAmount = round2Margin(Math.max(0, Number(invoice.total_amount) || 0));
  const computedMargin = round2Margin(grossAmount * (ratePercent / 100));
  const paidInFull = isInvoiceGrossFullyPaid(invoice);

  let nextStatus: CfsMarginLedgerStatus = paidInFull ? 'ELIGIBLE_FOR_PAYOUT' : 'LOCKED_UNPAID_INVOICE';
  if (existingEntry) {
    if (
      existingEntry.status === 'REQUESTED' ||
      existingEntry.status === 'APPROVED_FOR_PAYOUT' ||
      existingEntry.status === 'PAID'
    ) {
      nextStatus = existingEntry.status;
    } else if (existingEntry.status === 'ELIGIBLE_FOR_PAYOUT') {
      nextStatus = 'ELIGIBLE_FOR_PAYOUT';
    }
  }

  const companyName =
    (companies || []).find((c) => c.id === invoice.company_id)?.name ||
    existingEntry?.company_name ||
    invoice.company_id;

  const shouldPreserveLockedAmount =
    existingEntry &&
    (existingEntry.status === 'REQUESTED' ||
      existingEntry.status === 'APPROVED_FOR_PAYOUT' ||
      existingEntry.status === 'PAID');

  const finalCredit = shouldPreserveLockedAmount ? existingEntry.credit_amount : computedMargin;

  return {
    id: `cml_inv_${invoice.id}`,
    tenant_id: invoice.tenant_id || cfsUser.tenant_id,
    cfs_user_id: cfsUser.id,
    cfs_user_code: resolveDisplayUserCode(cfsUser, ''),
    cfs_name: cfsUser.name,
    entry_type: 'ORDER_MARGIN_ACCRUED',
    order_id: invoice.order_id || order?.id || null,
    order_number: order?.order_number || existingEntry?.order_number || null,
    invoice_id: invoice.id,
    invoice_number: invoice.invoice_number,
    company_id: invoice.company_id,
    company_name: companyName,
    retailer_id: invoice.retailer_id || order?.retailer_id || null,
    retailer_name: invoice.retailer_name || order?.retailer_name_raw || null,
    gross_order_amount: shouldPreserveLockedAmount ? existingEntry.gross_order_amount : grossAmount,
    margin_rate_percent: ratePercent,
    credit_amount: finalCredit,
    debit_amount: 0,
    status: nextStatus,
    payout_request_id: existingEntry?.payout_request_id || null,
    unlocked_at:
      existingEntry?.unlocked_at || (nextStatus !== 'LOCKED_UNPAID_INVOICE' ? nowIso : null),
    notes:
      existingEntry?.notes ||
      `CFS Margin (${ratePercent}%) on ${invoice.invoice_number}${
        order?.order_number ? ` (${order.order_number})` : ''
      }`,
    created_by_user_id: existingEntry?.created_by_user_id || createdByUser?.id || null,
    created_by_name: existingEntry?.created_by_name || createdByUser?.name || null,
    created_at: existingEntry?.created_at || invoice.invoice_date || nowIso,
    updated_at: nowIso,
  };
}

/**
 * Transitions LOCKED_UNPAID_INVOICE accruals to ELIGIBLE_FOR_PAYOUT once their invoice reaches PAID,
 * and recalculates LOCKED accruals if an Admin-approved Credit Note reduces invoice total_amount.
 */
export function syncCfsMarginLedgerWithInvoices(params: {
  entries: CfsMarginLedgerEntry[];
  invoices: Invoice[];
  users?: User[];
  nowIso?: string;
}): {
  nextEntries: CfsMarginLedgerEntry[];
  changedEntries: CfsMarginLedgerEntry[];
} {
  const { entries, invoices, users = [] } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const invoiceById = new Map<string, Invoice>();
  (invoices || []).forEach((inv) => {
    if (inv?.id) invoiceById.set(inv.id, inv);
  });

  const changedEntries: CfsMarginLedgerEntry[] = [];
  const nextEntries = (entries || []).map((entry) => {
    if (entry.entry_type !== 'ORDER_MARGIN_ACCRUED' || !entry.invoice_id) return entry;
    const inv = invoiceById.get(entry.invoice_id);
    if (!inv) return entry;

    let updated = entry;
    let mutated = false;

    const invGross = round2Margin(Math.max(0, Number(inv.total_amount) || 0));
    if (
      entry.status === 'LOCKED_UNPAID_INVOICE' &&
      Math.abs(invGross - round2Margin(entry.gross_order_amount)) >= 0.01
    ) {
      const cfsUser = users.find((u) => u.id === entry.cfs_user_id || u.firestore_doc_id === entry.cfs_user_id);
      const rate = entry.margin_rate_percent || resolveCfsMarginRatePercent(cfsUser, inv.company_id);
      updated = {
        ...updated,
        gross_order_amount: invGross,
        credit_amount: round2Margin(invGross * (rate / 100)),
        updated_at: nowIso,
      };
      mutated = true;
    }

    if (updated.status === 'LOCKED_UNPAID_INVOICE' && isInvoiceGrossFullyPaid(inv)) {
      updated = {
        ...updated,
        status: 'ELIGIBLE_FOR_PAYOUT',
        unlocked_at: updated.unlocked_at || nowIso,
        updated_at: nowIso,
      };
      mutated = true;
    }

    if (mutated) {
      changedEntries.push(updated);
    }
    return updated;
  });

  return { nextEntries, changedEntries };
}

export function buildCfsMarginPayoutDebitEntry(params: {
  request: MarginPayoutRequest;
  disbursedByUser: Partial<User>;
  payoutMode: MarginPayoutMode;
  utrNumber: string;
  payoutDate: string;
  notes?: string | null;
  nowIso?: string;
}): CfsMarginLedgerEntry {
  const nowIso = params.nowIso || new Date().toISOString();
  const { request, disbursedByUser, payoutMode, utrNumber, payoutDate, notes } = params;
  return {
    id: `cml_payout_${request.id}`,
    tenant_id: request.tenant_id,
    cfs_user_id: request.cfs_user_id,
    cfs_user_code: request.cfs_user_code || null,
    cfs_name: request.cfs_name,
    entry_type: 'PAYOUT_RELEASED',
    gross_order_amount: round2Margin(request.total_gross_amount),
    margin_rate_percent:
      request.total_gross_amount > 0
        ? round2Margin((request.total_margin_amount / request.total_gross_amount) * 100)
        : 0,
    credit_amount: 0,
    debit_amount: round2Margin(request.total_margin_amount),
    status: 'PAID',
    payout_request_id: request.id,
    payout_mode: payoutMode,
    utr_number: utrNumber.trim(),
    payout_date: payoutDate,
    notes:
      notes?.trim() ||
      `Margin Payout ${request.request_number} via ${payoutMode} (Ref/UTR: ${utrNumber.trim()})`,
    created_by_user_id: disbursedByUser.id || null,
    created_by_name: disbursedByUser.name || null,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export function computeCfsMarginSummary(params: {
  cfsUser: Partial<User> & { id: string; name: string };
  ledgerEntries: CfsMarginLedgerEntry[];
  tenantSettings?: Partial<TenantSettings> | null;
}): CfsMarginSummary {
  const { cfsUser, ledgerEntries, tenantSettings } = params;
  const userEntries = (ledgerEntries || []).filter(
    (e) => e.cfs_user_id === cfsUser.id || (cfsUser.firestore_doc_id && e.cfs_user_id === cfsUser.firestore_doc_id)
  );

  let lockedMargin = 0;
  let eligibleMargin = 0;
  let pendingApprovalMargin = 0;
  let approvedReadyMargin = 0;
  let paidMarginAccruals = 0;
  let paidPayoutDebits = 0;
  let totalGrossSalesInvoiced = 0;

  let lockedCount = 0;
  let eligibleCount = 0;
  let requestedCount = 0;
  let approvedCount = 0;
  let paidCount = 0;

  userEntries.forEach((entry) => {
    if (entry.entry_type === 'PAYOUT_RELEASED') {
      paidPayoutDebits = round2Margin(paidPayoutDebits + (Number(entry.debit_amount) || 0));
      return;
    }

    const credit = round2Margin(Number(entry.credit_amount) || 0);
    totalGrossSalesInvoiced = round2Margin(totalGrossSalesInvoiced + (Number(entry.gross_order_amount) || 0));

    switch (entry.status) {
      case 'LOCKED_UNPAID_INVOICE':
        lockedMargin = round2Margin(lockedMargin + credit);
        lockedCount += 1;
        break;
      case 'ELIGIBLE_FOR_PAYOUT':
        eligibleMargin = round2Margin(eligibleMargin + credit);
        eligibleCount += 1;
        break;
      case 'REQUESTED':
        pendingApprovalMargin = round2Margin(pendingApprovalMargin + credit);
        requestedCount += 1;
        break;
      case 'APPROVED_FOR_PAYOUT':
        approvedReadyMargin = round2Margin(approvedReadyMargin + credit);
        approvedCount += 1;
        break;
      case 'PAID':
        paidMarginAccruals = round2Margin(paidMarginAccruals + credit);
        paidCount += 1;
        break;
    }
  });

  const paidMarginTotal = paidPayoutDebits > 0 ? paidPayoutDebits : paidMarginAccruals;
  const netUnpaidMarginBalance = round2Margin(
    lockedMargin + eligibleMargin + pendingApprovalMargin + approvedReadyMargin
  );

  return {
    cfs_user_id: cfsUser.id,
    cfs_user_code: resolveDisplayUserCode(cfsUser, ''),
    cfs_name: cfsUser.name,
    margin_rate_percent: resolveCfsMarginRatePercent(cfsUser),
    company_margin_rates: cfsUser.cfs_company_margin_rates,
    payout_cycle: resolveCfsPayoutCycle(cfsUser, tenantSettings),
    locked_margin: lockedMargin,
    eligible_margin: eligibleMargin,
    pending_approval_margin: pendingApprovalMargin,
    approved_ready_margin: approvedReadyMargin,
    paid_margin_total: paidMarginTotal,
    net_unpaid_margin_balance: netUnpaidMarginBalance,
    total_gross_sales_invoiced: totalGrossSalesInvoiced,
    locked_count: lockedCount,
    eligible_count: eligibleCount,
    requested_count: requestedCount,
    approved_count: approvedCount,
    paid_count: paidCount,
  };
}

export function deduplicateCfsMarginLedger(entries: CfsMarginLedgerEntry[]): CfsMarginLedgerEntry[] {
  const byId = new Map<string, CfsMarginLedgerEntry>();
  const statusWeight: Record<CfsMarginLedgerStatus, number> = {
    LOCKED_UNPAID_INVOICE: 1,
    ELIGIBLE_FOR_PAYOUT: 2,
    REQUESTED: 3,
    APPROVED_FOR_PAYOUT: 4,
    PAID: 5,
  };
  for (const e of entries || []) {
    if (!e?.id) continue;
    const prev = byId.get(e.id);
    if (!prev) {
      byId.set(e.id, e);
      continue;
    }
    const prevWeight = statusWeight[prev.status] || 0;
    const currWeight = statusWeight[e.status] || 0;
    const prevTime = new Date(prev.updated_at || prev.created_at || 0).getTime();
    const currTime = new Date(e.updated_at || e.created_at || 0).getTime();
    if (currWeight > prevWeight || (currWeight === prevWeight && currTime >= prevTime)) {
      byId.set(e.id, e);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
  );
}

export function normalizeCfsMarginLedgerEntry(docId: string, raw: any): CfsMarginLedgerEntry {
  const data = (raw || {}) as CfsMarginLedgerEntry;
  const entryType = data.entry_type === 'PAYOUT_RELEASED' ? 'PAYOUT_RELEASED' : 'ORDER_MARGIN_ACCRUED';
  return {
    ...data,
    id: data.id || docId,
    tenant_id: data.tenant_id || 'tenant_ms_enterprises',
    cfs_user_id: data.cfs_user_id || '',
    cfs_user_code: data.cfs_user_code ?? null,
    cfs_name: data.cfs_name || 'CFS Partner',
    entry_type: entryType,
    gross_order_amount: round2Margin(Number(data.gross_order_amount) || 0),
    margin_rate_percent: round2Margin(Number(data.margin_rate_percent) || 0),
    credit_amount: round2Margin(Number(data.credit_amount) || 0),
    debit_amount: round2Margin(Number(data.debit_amount) || 0),
    status: normalizeCfsMarginLedgerStatus(data.status),
    payout_request_id: data.payout_request_id ?? null,
    payout_mode: data.payout_mode ? normalizeMarginPayoutMode(data.payout_mode) : null,
    utr_number: data.utr_number ?? null,
    payout_date: data.payout_date ?? null,
    unlocked_at: data.unlocked_at ?? null,
    created_at: data.created_at || new Date().toISOString(),
  };
}

export function normalizeMarginPayoutRequest(docId: string, raw: any): MarginPayoutRequest {
  const data = (raw || {}) as MarginPayoutRequest;
  return {
    ...data,
    id: data.id || docId,
    tenant_id: data.tenant_id || 'tenant_ms_enterprises',
    request_number: data.request_number || `MPR-${String(data.id || docId).slice(-6).toUpperCase()}`,
    cfs_user_id: data.cfs_user_id || '',
    cfs_user_code: data.cfs_user_code ?? null,
    cfs_name: data.cfs_name || 'CFS Partner',
    payout_cycle: normalizeCfsPayoutCycle(data.payout_cycle),
    ledger_entry_ids: Array.isArray(data.ledger_entry_ids) ? data.ledger_entry_ids : [],
    order_ids: Array.isArray(data.order_ids) ? data.order_ids : [],
    invoice_ids: Array.isArray(data.invoice_ids) ? data.invoice_ids : [],
    total_gross_amount: round2Margin(Number(data.total_gross_amount) || 0),
    total_margin_amount: round2Margin(Number(data.total_margin_amount) || 0),
    status: normalizeMarginPayoutRequestStatus(data.status),
    requested_by_user_id: data.requested_by_user_id || '',
    requested_by_name: data.requested_by_name || 'Accountant',
    requested_at: data.requested_at || data.created_at || new Date().toISOString(),
    reviewed_by_user_id: data.reviewed_by_user_id ?? null,
    reviewed_by_name: data.reviewed_by_name ?? null,
    reviewed_at: data.reviewed_at ?? null,
    rejection_reason: data.rejection_reason ?? null,
    disbursed_by_user_id: data.disbursed_by_user_id ?? null,
    disbursed_by_name: data.disbursed_by_name ?? null,
    payout_mode: data.payout_mode ? normalizeMarginPayoutMode(data.payout_mode) : null,
    utr_number: data.utr_number ?? null,
    payout_date: data.payout_date ?? null,
    notes: data.notes ?? null,
  };
}
