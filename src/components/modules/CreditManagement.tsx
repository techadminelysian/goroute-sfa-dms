import React, { useState, useMemo, useEffect } from 'react';
import { useAppStore } from '../../data/store';
import { Payment, PaymentMode, PaymentAllocation, Invoice } from '../../types';
import { PageHeader } from '../common/PageHeader';
import { formatINR } from '../../utils/currency';
import {
  buildPartyCreditRecords,
  canApproveCreditNoteDiscount,
  canVerifyB2BPayments,
  CreditPartyCategory,
  doesInvoiceBelongToPartySet,
  evaluatePaymentVerificationMismatch,
  PartyCreditRecord,
  PAYMENT_MISMATCH_REASONS,
} from '../../utils/creditLedger';
import { CreditNoteApprovalsPanel } from '../common/CreditNoteApprovalsPanel';
import {
  canApproveMarginPayout,
  canDisburseMarginPayout,
  canInitiateMarginPayout,
  computeCfsMarginSummary,
  isCfsMarginRateConfigured,
  resolveCfsMarginRatePercent,
  resolveCfsPayoutCycle,
} from '../../utils/cfsMarginLedger';
import {
  getISTDateString,
  getOrderEffectiveDispatchDate,
  isOrderAlreadyDispatched,
} from '../../utils/dispatchBatching';
import {
  formatBestISTDateTime,
  formatCleanLedgerDescription,
  formatCleanPaymentDescription,
  formatHumanPaymentMode,
  formatHumanStatus,
  formatISTDateOnly,
  formatISTDateTime,
  parseTimestampMs,
  sortNewestFirst,
} from '../../utils/dateFormat';
import {
  buildSalesRepRemittanceSummaries,
  canVerifySalesRepRemittance,
  CAN_VERIFY_REMITTANCE_ROLES,
  SalesRepRemittanceSummaryRow,
} from '../../utils/salesRepMetrics';
import { KPICard } from '../common/KPICard';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import { resolveDisplayUserCode } from '../../utils/userCode';
import {
  AlertTriangle,
  DollarSign,
  ShieldAlert,
  ShieldCheck,
  Search,
  CheckCircle2,
  Clock,
  Lock,
  Unlock,
  Building,
  Filter,
  Plus,
  FileText,
  CheckSquare,
  XCircle,
  Eye,
  Download,
  Layers,
  HelpCircle,
  RefreshCw,
  Wallet,
  Banknote,
  QrCode,
  AlertOctagon,
  ArrowRightLeft,
  FileCheck,
  Shield,
  Send,
  UserCheck,
  Trash2,
  Edit2,
  Users,
  Database,
  Calendar,
  Coins,
  Target,
  Truck
} from 'lucide-react';

export const CreditManagement: React.FC = () => {
  const {
    activeTenant,
    activeTenantSettings,
    activeRole,
    currentUser,
    retailers,
    distributors = [],
    users = [],
    companies = [],
    orders,
    invoices,
    payments,
    partyLedger = [],
    creditNoteRequests = [],
    stockCorrectionRequests = [],
    salesRepRemittanceLedger = [],
    cfsMarginLedger = [],
    marginPayoutRequests = [],
    addPayment,
    reviewAndVerifyPayment,
    rejectShortReceiptPayment,
    verifySalesRepRemittance,
    flagPayment,
    unflagPayment,
    markCashBanked,
    syncCreditGateFromFirestore,
    updatePartyCreditLimit,
    removeCreditParty,
    createMarginPayoutRequest,
    disburseMarginPayoutRequest,
    deduplicateAndSyncCfsMarginLedger
  } = useAppStore();

  // Active Sub-Tab: 'INBOX' | 'MODE_HELPERS' | 'LEDGER_CREDIT' | 'SALES_REP_REMITTANCE' | 'DISCOUNT_APPROVALS' | 'CFS_MARGIN_PAYOUTS'
  const [activeTab, setActiveTab] = useState<
    'INBOX' | 'MODE_HELPERS' | 'LEDGER_CREDIT' | 'SALES_REP_REMITTANCE' | 'DISCOUNT_APPROVALS' | 'CFS_MARGIN_PAYOUTS'
  >('INBOX');

  // Non-blocking feedback banner
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [isSyncingFirestore, setIsSyncingFirestore] = useState(false);

  // Sync live party records from Cloud Firestore on mount & tab focus
  useEffect(() => {
    let active = true;
    const runSync = async () => {
      setIsSyncingFirestore(true);
      try {
        await syncCreditGateFromFirestore();
      } finally {
        if (active) setIsSyncingFirestore(false);
      }
    };
    runSync();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Filters
  const [filterMode, setFilterMode] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterOverLimit, setFilterOverLimit] = useState<boolean>(false);
  const [filterPartyCategory, setFilterPartyCategory] = useState<'ALL' | CreditPartyCategory>('ALL');

  // Modals & Active Selections
  const [isNewPaymentModalOpen, setIsNewPaymentModalOpen] = useState(false);
  const [selectedPaymentForProof, setSelectedPaymentForProof] = useState<Payment | null>(null);
  const [reviewingPayment, setReviewingPayment] = useState<Payment | null>(null);
  const [reviewVerifiedAmount, setReviewVerifiedAmount] = useState<string>('');
  const [reviewMismatchReason, setReviewMismatchReason] = useState<string>('');
  const [reviewVerificationNote, setReviewVerificationNote] = useState<string>('');
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);
  const [reviewModalError, setReviewModalError] = useState<string | null>(null);
  const [reviewImgError, setReviewImgError] = useState<boolean>(false);
  const [rejectingShortReceiptPayment, setRejectingShortReceiptPayment] = useState<Payment | null>(null);
  const [shortReceiptRejectReason, setShortReceiptRejectReason] = useState<string>('');

  const [selectedPartyForLedger, setSelectedPartyForLedger] = useState<PartyCreditRecord | null>(null);
  const [ledgerDateFrom, setLedgerDateFrom] = useState<string>('');
  const [ledgerDateTo, setLedgerDateTo] = useState<string>('');
  const [ledgerDispatchStatusFilter, setLedgerDispatchStatusFilter] = useState<
    'ALL' | 'PENDING_CONFIRMATION' | 'QUEUED_FOR_DISPATCH' | 'DISPATCHED' | 'INVOICED' | 'CANCELLED'
  >('ALL');
  const [ledgerDispatchDateFilter, setLedgerDispatchDateFilter] = useState<string>('');

  // Adjust Credit Limit & Remove Party Modals
  const [adjustingParty, setAdjustingParty] = useState<PartyCreditRecord | null>(null);
  const [adjustLimitInput, setAdjustLimitInput] = useState<string>('50000');
  const [isSavingCreditLimit, setIsSavingCreditLimit] = useState(false);
  const [removingParty, setRemovingParty] = useState<PartyCreditRecord | null>(null);
  const [isRemovingParty, setIsRemovingParty] = useState(false);

  // Flag Modal State
  const [flaggingPayment, setFlaggingPayment] = useState<Payment | null>(null);
  const [flagReasonInput, setFlagReasonInput] = useState('');

  // Sales Rep Remittance Statement Modal & Search
  const [selectedRepForLedger, setSelectedRepForLedger] = useState<SalesRepRemittanceSummaryRow | null>(null);
  const [remittanceStatusFilter, setRemittanceStatusFilter] = useState<'ALL' | 'PENDING' | 'VERIFIED' | 'FLAGGED'>('ALL');
  const [isVerifyingRemittanceId, setIsVerifyingRemittanceId] = useState<string | null>(null);

  const effectiveRole = activeRole || currentUser?.role;
  const canVerifyRemittance = canVerifySalesRepRemittance(effectiveRole);
  const canVerifyPayments = canVerifyB2BPayments(effectiveRole);
  const isCreditNoteApprover = canApproveCreditNoteDiscount(effectiveRole);
  const canManageCreditLimitsAndParties = effectiveRole === 'ADMIN' || effectiveRole === 'SUB_ADMIN';
  const canManageCfsMarginPayouts =
    canInitiateMarginPayout(effectiveRole) ||
    canDisburseMarginPayout(effectiveRole) ||
    canApproveMarginPayout(effectiveRole);
  const pendingCreditNoteCount =
    creditNoteRequests.filter((r) => r.status === 'PENDING_ADMIN_APPROVAL').length +
    stockCorrectionRequests.filter((r) => r.status === 'PENDING_ADMIN_APPROVAL').length +
    marginPayoutRequests.filter((r) => r.status === 'PENDING_ADMIN_APPROVAL').length;
  const pendingOrApprovedMarginCount = marginPayoutRequests.filter(
    (r) => r.status === 'PENDING_ADMIN_APPROVAL' || r.status === 'APPROVED_FOR_PAYOUT'
  ).length;

  // Tab 6: CFS Margin & Payouts State
  const [selectedCfsFilterId, setSelectedCfsFilterId] = useState<string>('ALL');
  const [cfsLedgerStatusFilter, setCfsLedgerStatusFilter] = useState<
    'ALL' | 'LOCKED_UNPAID_INVOICE' | 'ELIGIBLE_FOR_PAYOUT' | 'REQUESTED' | 'PAID'
  >('ALL');
  const [selectedMarginEntryIds, setSelectedMarginEntryIds] = useState<string[]>([]);
  const [isCreateMarginPayoutOpen, setIsCreateMarginPayoutOpen] = useState(false);
  const [marginPayoutNotes, setMarginPayoutNotes] = useState('');
  const [isSubmittingMarginPayout, setIsSubmittingMarginPayout] = useState(false);
  const [disbursingPayoutReqId, setDisbursingPayoutReqId] = useState<string | null>(null);
  const [disburseMode, setDisburseMode] = useState<'NEFT_RTGS' | 'UPI' | 'CHEQUE' | 'CASH'>('NEFT_RTGS');
  const [disburseUtr, setDisburseUtr] = useState('');
  const [disburseDate, setDisburseDate] = useState(() => getISTDateString());
  const [disburseNotes, setDisburseNotes] = useState('');
  const [isSubmittingDisbursement, setIsSubmittingDisbursement] = useState(false);
  const [isDeduplicatingCfsLedger, setIsDeduplicatingCfsLedger] = useState(false);

  // Unified Party Credit Gate Records (Retailers + Distributors + Active CFS Users)
  const partyCreditRecords = useMemo(() => {
    return buildPartyCreditRecords({
      retailers,
      distributors,
      users,
      orders,
      invoices,
      payments,
      defaultCreditLimit: activeTenantSettings?.credit_limit_default || 50000,
    });
  }, [retailers, distributors, users, orders, invoices, payments, activeTenantSettings?.credit_limit_default]);

  // New Payment Form State (zero hardcoded bank/collector defaults)
  const [newPayRetailerId, setNewPayRetailerId] = useState<string>(partyCreditRecords[0]?.id || retailers[0]?.id || '');
  const [newPayAmount, setNewPayAmount] = useState<number>(0);
  const [newPayMode, setNewPayMode] = useState<PaymentMode>('NEFT_RTGS');
  const [newPayRef, setNewPayRef] = useState<string>('');
  const [newPayCollector, setNewPayCollector] = useState<string>(currentUser?.name || '');
  const [newPayBank, setNewPayBank] = useState<string>('');
  const [newPayInvoiceId, setNewPayInvoiceId] = useState<string>('');
  const [newPayNotes, setNewPayNotes] = useState<string>('');

  // Invoice Split Allocation State inside Review & Verify Modal
  const [splitAllocations, setSplitAllocations] = useState<{ invoice_id: string; amount: number }[]>([]);
  const [proofImgError, setProofImgError] = useState(false);

  useEffect(() => {
    setProofImgError(false);
  }, [selectedPaymentForProof?.id]);

  useEffect(() => {
    setReviewImgError(false);
  }, [reviewingPayment?.id]);

  const showToast = (type: 'success' | 'error' | 'info', message: string) => {
    setStatusBanner({ type, message });
    setTimeout(() => {
      setStatusBanner((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  };

  const isPendingPaymentStatus = (status?: string | null) =>
    status === 'PENDING' || status === 'PENDING_VERIFICATION';

  const getInvoiceNetTotal = (inv: Invoice): number => {
    if (inv.gross_amount !== undefined) {
      return Math.max(0, Number(inv.total_amount) || 0);
    }
    const cn = inv.is_credit_note_discount ? Number(inv.credit_note_discount_amount) || 0 : 0;
    return Math.max(0, (Number(inv.total_amount) || 0) - cn);
  };

  const isSafeProofImageUrl = (url?: string | null): boolean => {
    if (!url) return false;
    const trimmed = url.trim();
    return /^(https?:\/\/|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(trimmed);
  };

  // Strict separation: Tab 1 (Inbox) = B2B Customer Payments ONLY; Tab 4 = Sales Rep Remittances
  const partyPayments = useMemo(
    () => payments.filter((p) => p.payment_purpose !== 'SALES_REP_REMITTANCE'),
    [payments]
  );
  const salesRepRemittances = useMemo(
    () => payments.filter((p) => p.payment_purpose === 'SALES_REP_REMITTANCE'),
    [payments]
  );
  const salesRepSummaries = useMemo(
    () =>
      buildSalesRepRemittanceSummaries({
        tenantId: activeTenant.id,
        users,
        orders,
        payments,
        remittanceLedger: salesRepRemittanceLedger,
      }),
    [activeTenant.id, users, orders, payments, salesRepRemittanceLedger]
  );

  // Filter B2B Payment Verification Inbox (strictly partyPayments)
  const filteredPayments = sortNewestFirst(
    partyPayments.filter((p) => {
      const modeMatch =
        filterMode === 'ALL' ||
        p.payment_mode === filterMode ||
        (filterMode === 'NEFT_RTGS' && (p.payment_mode as string) === 'NEFT');
      if (!modeMatch) return false;
      if (filterStatus === 'PENDING') {
        if (!isPendingPaymentStatus(p.status)) return false;
      } else if (filterStatus !== 'ALL' && p.status !== filterStatus) {
        return false;
      }
      if (searchQuery && activeTab === 'INBOX') {
        const q = searchQuery.toLowerCase();
        return (
          (p.payment_number || '').toLowerCase().includes(q) ||
          (p.retailer_name || '').toLowerCase().includes(q) ||
          (p.reference_number || '').toLowerCase().includes(q) ||
          (p.collector_name && p.collector_name.toLowerCase().includes(q)) ||
          (p.notes && p.notes.toLowerCase().includes(q))
        );
      }
      return true;
    })
  );

  // Filter Unified Parties for Party Ledger & Credit Gate View
  const filteredParties = partyCreditRecords.filter((p) => {
    if (filterPartyCategory !== 'ALL' && p.category !== filterPartyCategory) return false;
    if (filterOverLimit && !p.is_credit_blocked) return false;
    if (searchQuery && activeTab === 'LEDGER_CREDIT') {
      const q = searchQuery.toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.routeOrLocation.toLowerCase().includes(q) ||
        p.categoryLabel.toLowerCase().includes(q) ||
        (p.mobileOrPhone && p.mobileOrPhone.toLowerCase().includes(q))
      );
    }
    return true;
  });

  // KPI Calculations (B2B Inbox strictly separated from Sales Rep Remittances)
  const verifiedPayments = partyPayments.filter((p) => p.status === 'VERIFIED');
  const pendingPayments = partyPayments.filter((p) => isPendingPaymentStatus(p.status));
  const pendingAdminShortReceipts = partyPayments.filter((p) => p.status === 'PENDING_ADMIN_APPROVAL');
  const flaggedPayments = partyPayments.filter((p) => p.status === 'FLAGGED');
  const pendingRemittances = salesRepRemittances.filter((p) => isPendingPaymentStatus(p.status));

  const totalVerifiedSum = verifiedPayments.reduce((sum, p) => sum + (Number(p.verified_amount ?? p.amount) || 0), 0);
  const totalPendingSum = pendingPayments.reduce((sum, p) => sum + (Number(p.submitted_amount ?? p.amount) || 0), 0);
  const totalOutstanding = partyCreditRecords.reduce((sum, p) => sum + p.total_liability, 0);
  const totalCreditLimit = partyCreditRecords.reduce((sum, p) => sum + p.credit_limit, 0);
  const totalFundShortage = partyCreditRecords.reduce((sum, p) => sum + p.fund_shortage, 0);
  const overLimitCount = partyCreditRecords.filter((p) => p.is_credit_blocked).length;

  const retailerPartyCount = partyCreditRecords.filter((p) => p.category === 'RETAILER').length;
  const distributorPartyCount = partyCreditRecords.filter((p) => p.category === 'DISTRIBUTOR').length;
  const cfsPartyCount = partyCreditRecords.filter((p) => p.category === 'CFS').length;

  // Handlers
  const handleManualFirestoreRefresh = async () => {
    setIsSyncingFirestore(true);
    const ok = await syncCreditGateFromFirestore();
    setIsSyncingFirestore(false);
    showToast(
      ok ? 'success' : 'info',
      ok
        ? 'Party Ledger & Credit Gate synced directly from Cloud Firestore.'
        : 'Showing live synced store records.'
    );
  };

  const escapeCsvCell = (value: unknown): string => `"${String(value ?? '').replace(/"/g, '""')}"`;

  const downloadCsvFile = (csvContent: string, filename: string) => {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportPartyOutstandingCsv = () => {
    const headers = [
      'Party Name',
      'Code',
      'Category',
      'Territory / Beat',
      'Mobile',
      'Credit Limit (INR)',
      'Orders Total (INR)',
      'Approved Credit Notes (INR)',
      'Verified Payments (INR)',
      'Total Liability (INR)',
      'Remaining Credit (INR)',
      'Fund Shortage (INR)',
      'Exposure %',
      'Credit Gate Status',
    ];
    const rows = filteredParties.map((party) => {
      const pct =
        party.credit_limit > 0
          ? Math.min(100, Math.round((party.total_liability / party.credit_limit) * 100))
          : party.total_liability > 0
            ? 100
            : 0;
      const isExceeded = party.fund_shortage > 0 || party.is_credit_blocked;
      return [
        escapeCsvCell(party.name),
        escapeCsvCell(party.code),
        escapeCsvCell(party.categoryLabel),
        escapeCsvCell(party.routeOrLocation),
        escapeCsvCell(party.mobileOrPhone || ''),
        party.credit_limit.toFixed(2),
        party.non_cancelled_orders_total.toFixed(2),
        party.credit_note_discounts_total.toFixed(2),
        party.verified_payments_total.toFixed(2),
        party.total_liability.toFixed(2),
        party.remaining_credit.toFixed(2),
        party.fund_shortage.toFixed(2),
        `${pct}%`,
        escapeCsvCell(isExceeded ? 'Shortage Hold' : 'Clear'),
      ].join(',');
    });
    downloadCsvFile(
      [headers.join(','), ...rows].join('\n'),
      `Party_Outstanding_Register_${getISTDateString()}.csv`
    );
    showToast('success', `Exported ${filteredParties.length} party balance record(s) to CSV.`);
  };

  const handleOpenAdjustModal = (party: PartyCreditRecord) => {
    if (!canManageCreditLimitsAndParties) {
      showToast('error', 'Only Admin or Sub-Admin can adjust party credit limits.');
      return;
    }
    setAdjustingParty(party);
    setAdjustLimitInput(String(party.credit_limit));
  };

  const handleConfirmAdjustLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageCreditLimitsAndParties) {
      showToast('error', 'Only Admin or Sub-Admin can adjust party credit limits.');
      return;
    }
    if (!adjustingParty) return;
    const numericLimit = Number(adjustLimitInput);
    if (isNaN(numericLimit) || numericLimit < 0) {
      showToast('error', 'Please enter a valid non-negative credit limit.');
      return;
    }

    setIsSavingCreditLimit(true);
    try {
      await updatePartyCreditLimit(adjustingParty.partyKind, adjustingParty.id, numericLimit, {
        linkedUserId: adjustingParty.linkedUserId,
        linkedDistributorId: adjustingParty.linkedDistributorId,
      });
      showToast(
        'success',
        `Credit limit for ${adjustingParty.name} (${adjustingParty.categoryLabel}) updated to ₹${numericLimit.toLocaleString('en-IN')} and persisted to Cloud Firestore.`
      );
      setAdjustingParty(null);
    } finally {
      setIsSavingCreditLimit(false);
    }
  };

  const handleConfirmRemoveParty = async () => {
    if (!canManageCreditLimitsAndParties) {
      showToast('error', 'Only Admin or Sub-Admin can remove parties from the Credit Gate.');
      return;
    }
    if (!removingParty) return;
    setIsRemovingParty(true);
    try {
      await removeCreditParty(removingParty.partyKind, removingParty.id, {
        linkedUserId: removingParty.linkedUserId,
        linkedDistributorId: removingParty.linkedDistributorId,
      });
      showToast(
        'success',
        `${removingParty.name} (${removingParty.categoryLabel}) removed from active Party Ledger & Credit Gate in Cloud Firestore.`
      );
      setRemovingParty(null);
    } finally {
      setIsRemovingParty(false);
    }
  };

  const buildDefaultAllocationsForAmount = (pay: Payment, targetAmt: number) => {
    const party = partyCreditRecords.find(
      (p) => p.id === pay.retailer_id || (pay.retailer_id ? p.matchIds.includes(pay.retailer_id) : false)
    );
    const partyMatchIds = new Set(party?.matchIds || (pay.retailer_id ? [pay.retailer_id] : []));
    const ordersById = new Map((orders || []).map((o) => [o.id, o]));
    const retInvoices = invoices
      .filter(
        (i) =>
          doesInvoiceBelongToPartySet({
            invoice: i,
            matchIdSet: partyMatchIds,
            partyRole: party?.role,
            ordersById,
          }) && i.status !== 'PAID'
      )
      .sort((a, b) => new Date(a.invoice_date || 0).getTime() - new Date(b.invoice_date || 0).getTime());

    if (retInvoices.length === 0) return [];
    let remaining = Math.max(0, targetAmt);
    return retInvoices.map((inv) => {
      const invDue = Math.max(0, getInvoiceNetTotal(inv) - (Number(inv.paid_amount) || 0));
      const allocated = Math.min(remaining, invDue);
      remaining = Math.max(0, remaining - allocated);
      return { invoice_id: inv.id, amount: Math.round(allocated * 100) / 100 };
    });
  };

  const handleOpenReviewModal = (pay: Payment) => {
    const initialAmt = Number(pay.verified_amount ?? pay.submitted_amount ?? pay.amount) || 0;
    setReviewingPayment(pay);
    setReviewModalError(null);
    setReviewVerifiedAmount(String(initialAmt));
    setReviewMismatchReason(pay.mismatch_reason || '');
    setReviewVerificationNote(pay.verification_note || '');
    setSplitAllocations(buildDefaultAllocationsForAmount(pay, initialAmt));
  };

  const handleSubmitReviewAndVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingPayment) return;
    setReviewModalError(null);
    const numericVerified = Math.round((Number(reviewVerifiedAmount) || 0) * 100) / 100;
    if (numericVerified <= 0) {
      const msg = 'Actual verified received amount must be greater than zero.';
      setReviewModalError(msg);
      showToast('error', msg);
      return;
    }

    const paymentPartyType = (reviewingPayment as Payment & { party_type?: string }).party_type;
    const isSalesRepRemittancePayment =
      reviewingPayment.payment_purpose === 'SALES_REP_REMITTANCE' ||
      paymentPartyType === 'SALES_EXECUTIVE';

    if (!isSalesRepRemittancePayment) {
      const totalAllocated = splitAllocations.reduce((s, a) => s + (Number(a.amount) || 0), 0);
      if (totalAllocated > numericVerified + 0.01) {
        const msg = `Allocated total (₹${totalAllocated.toLocaleString('en-IN')}) exceeds verified amount (₹${numericVerified.toLocaleString('en-IN')}).`;
        setReviewModalError(msg);
        showToast('error', msg);
        return;
      }

      for (const alloc of splitAllocations) {
        if (alloc.amount <= 0) continue;
        const inv = invoices.find((i) => i.id === alloc.invoice_id);
        if (!inv) continue;
        const invDue = Math.max(0, getInvoiceNetTotal(inv) - (Number(inv.paid_amount) || 0));
        if (alloc.amount > invDue + 0.01) {
          const msg = `Allocation for ${inv.invoice_number} (₹${alloc.amount.toLocaleString('en-IN')}) exceeds invoice due (₹${invDue.toLocaleString('en-IN')}).`;
          setReviewModalError(msg);
          showToast('error', msg);
          return;
        }
      }
    }

    const formattedAllocations: PaymentAllocation[] = splitAllocations
      .filter((s) => s.amount > 0)
      .map((s) => {
        const inv = invoices.find((i) => i.id === s.invoice_id);
        return {
          invoice_id: s.invoice_id,
          invoice_number: inv?.invoice_number || 'INV-000',
          amount: Math.round(Number(s.amount) * 100) / 100,
        };
      });

    setIsSubmittingReview(true);
    try {
      const res: { success: boolean; error?: string; pendingAdminApproval?: boolean } =
        isSalesRepRemittancePayment
          ? await verifySalesRepRemittance(reviewingPayment.id, 'VERIFY')
          : await reviewAndVerifyPayment({
              paymentId: reviewingPayment.id,
              verifiedAmount: numericVerified,
              mismatchReason: reviewMismatchReason,
              verificationNote: reviewVerificationNote,
              allocations: formattedAllocations,
            });

      if (!res.success) {
        const errMsg = res.error || 'Unable to verify payment.';
        setReviewModalError(errMsg);
        showToast('error', errMsg);
        return;
      }

      if (isSalesRepRemittancePayment) {
        showToast(
          'success',
          `Sales Rep remittance #${reviewingPayment.payment_number} verified and credited!`
        );
      } else if (res.pendingAdminApproval) {
        showToast(
          'info',
          `Payment #${reviewingPayment.payment_number} routed to Pending Admin Approval (short receipt ₹${numericVerified.toLocaleString('en-IN')} vs submitted ₹${(Number(reviewingPayment.submitted_amount ?? reviewingPayment.amount) || 0).toLocaleString('en-IN')}). Ledger remains uncredited until Admin approves.`
        );
      } else {
        showToast(
          'success',
          `Payment #${reviewingPayment.payment_number} verified at ₹${numericVerified.toLocaleString('en-IN')} and posted to Customer Account Ledger!`
        );
      }
      setReviewModalError(null);
      setReviewingPayment(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error while verifying payment.';
      setReviewModalError(msg);
      showToast('error', msg);
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const handleConfirmRejectShortReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingShortReceiptPayment) return;
    const cleanReason = shortReceiptRejectReason.trim();
    if (!cleanReason) {
      showToast('error', 'Please enter a rejection reason.');
      return;
    }
    const res = await rejectShortReceiptPayment(rejectingShortReceiptPayment.id, cleanReason);
    if (!res.success) {
      showToast('error', res.error || 'Failed to reject short-receipt request.');
      return;
    }
    showToast(
      'info',
      `Short-receipt discrepancy for #${rejectingShortReceiptPayment.payment_number} rejected and flagged.`
    );
    setRejectingShortReceiptPayment(null);
    setShortReceiptRejectReason('');
  };

  const handleUnflag = (paymentId: string) => {
    unflagPayment(paymentId);
    showToast('info', 'Payment collection flag removed. Status reset to Pending Review.');
  };

  const handleRemittanceAction = async (
    paymentId: string,
    action: 'VERIFY' | 'FLAG' | 'UNFLAG',
    reason?: string
  ) => {
    if (!canVerifyRemittance) {
      showToast(
        'error',
        `Read-only access: Only ${Array.from(CAN_VERIFY_REMITTANCE_ROLES).join(', ')} can verify or flag Sales Rep remittances.`
      );
      return;
    }
    setIsVerifyingRemittanceId(paymentId);
    try {
      const res = await verifySalesRepRemittance(paymentId, action, reason);
      if (!res.success) {
        showToast('error', res.error || 'Failed to update remittance status.');
      } else {
        showToast(
          action === 'FLAG' ? 'info' : 'success',
          action === 'VERIFY'
            ? 'Sales Rep remittance verified! Pending Remittance balance reduced and Sales Rep notified.'
            : action === 'FLAG'
              ? 'Sales Rep remittance flagged for Accounts clarification.'
              : 'Sales Rep remittance flag cleared and returned to Pending Verification.'
        );
      }
    } finally {
      setIsVerifyingRemittanceId(null);
    }
  };

  const handleOpenFlagModal = (pay: Payment) => {
    setFlaggingPayment(pay);
    setFlagReasonInput('');
  };

  const handleConfirmFlag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!flaggingPayment) return;
    if (flaggingPayment.payment_purpose === 'SALES_REP_REMITTANCE') {
      await handleRemittanceAction(
        flaggingPayment.id,
        'FLAG',
        flagReasonInput || 'Mismatch identified during Sales Rep remittance verification.'
      );
      setFlaggingPayment(null);
      setFlagReasonInput('');
      return;
    }
    flagPayment(flaggingPayment.id, flagReasonInput || 'Mismatch identified during Account Executive verification.');
    setFlaggingPayment(null);
    setFlagReasonInput('');
  };

  const handleCreateNewPayment = (e: React.FormEvent) => {
    e.preventDefault();
    const matchedParty = partyCreditRecords.find((p) => p.id === newPayRetailerId) || partyCreditRecords[0];
    if (!matchedParty) {
      showToast('error', 'Please select a valid customer party.');
      return;
    }
    const partyName = matchedParty.name;

    const inv = invoices.find((i) => i.id === newPayInvoiceId);
    const amt = Number(newPayAmount) || 0;
    if (amt <= 0) {
      showToast('error', 'Enter a valid payment amount greater than zero.');
      return;
    }

    const cleanRef = newPayRef.trim();
    if (newPayMode !== 'CASH' && !cleanRef) {
      showToast('error', 'Transaction Reference / UTR number is required for non-cash payments.');
      return;
    }

    const canDirectVerify = canVerifyB2BPayments(effectiveRole);
    const newPaymentObj: Payment = {
      id: `pay_${Date.now()}`,
      tenant_id: activeTenant.id,
      payment_number: `PAY-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
      retailer_id: matchedParty.id,
      retailer_name: partyName,
      amount: amt,
      submitted_amount: amt,
      submitted_by_user_id: currentUser?.id || null,
      payment_mode: newPayMode,
      reference_number: newPayMode === 'CASH' ? cleanRef : cleanRef,
      payment_date: new Date().toISOString(),
      matched_invoice_id: newPayInvoiceId || null,
      allocations: inv
        ? [{ invoice_id: inv.id, invoice_number: inv.invoice_number, amount: Math.min(amt, Math.max(0, getInvoiceNetTotal(inv) - (inv.paid_amount || 0))) }]
        : [],
      status: canDirectVerify ? 'VERIFIED' : 'PENDING',
      collector_name: currentUser?.name || newPayCollector.trim() || effectiveRole || 'Accounts',
      bank_name: newPayMode === 'CASH' ? null : (newPayBank.trim() || null),
      notes: newPayNotes.trim() || formatCleanPaymentDescription({ paymentMode: newPayMode, referenceNumber: cleanRef }),
    };

    const addRes = addPayment(newPaymentObj);
    if (addRes && !addRes.success) {
      showToast('error', addRes.error || 'Unable to log payment.');
      return;
    }

    setIsNewPaymentModalOpen(false);
    setNewPayAmount(0);
    setNewPayRef('');
    setNewPayBank('');
    setNewPayNotes('');
    showToast(
      canDirectVerify ? 'success' : 'info',
      canDirectVerify
        ? `Payment ${newPaymentObj.payment_number} for ₹${newPaymentObj.amount.toLocaleString('en-IN')} logged and verified in Customer Account Ledger!`
        : `Payment ${newPaymentObj.payment_number} queued as PENDING for Accounts verification.`
    );
  };

  return (
    <div className="space-y-6">
      {statusBanner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            statusBanner.type === 'success'
              ? 'bg-success-subtle border-success-border text-success-fg'
              : statusBanner.type === 'error'
                ? 'bg-destructive-subtle border-destructive-border text-destructive-fg'
                : 'bg-info-subtle border-info-border text-info-fg'
          }`}
        >
          <span>{statusBanner.message}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-xs font-bold opacity-80 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Unified Module Header */}
      <PageHeader
        icon={ShieldCheck}
        title="Incoming Payment Verification, Ledger Balancing & Credit Controls"
        subtitle="Verify incoming UPI, Cash, and RTGS/NEFT payments against invoices, balance party ledgers, and flag mismatches."
        actions={
          <button
            onClick={() => {
              setNewPayRetailerId((prev) => prev || partyCreditRecords[0]?.id || '');
              setIsNewPaymentModalOpen(true);
            }}
            className={`${THEME_CLASSES.buttonSuccess} px-4 py-2 text-xs flex items-center gap-1.5`}
          >
            <Plus size={16} /> Log Direct Bank/RTGS Payment
          </button>
        }
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Verified Ledger Collections"
          value={formatINR(totalVerifiedSum)}
          delta={{ value: `${verifiedPayments.length} Payments`, isPositive: true, label: 'locked in ledger' }}
          icon={CheckCircle2}
          subtext="Matched & verified"
          status="success"
        />
        <KPICard
          title="Pending Verification Inbox"
          value={`₹${totalPendingSum.toLocaleString('en-IN')}`}
          delta={{ value: `${pendingPayments.length} Payments`, isPositive: false, label: 'requires AE review' }}
          icon={Clock}
          subtext="UPI, Cash & RTGS queue"
          badge="Inbox"
          status="warning"
        />
        <KPICard
          title="Flagged Mismatches"
          value={flaggedPayments.length}
          delta={{ value: 'Under Escalation', isPositive: false, label: 'mismatched proofs' }}
          icon={AlertOctagon}
          subtext="Amount / screenshot mismatch"
          status="danger"
        />
        <KPICard
          title="Total Party Liability"
          value={`₹${totalOutstanding.toLocaleString('en-IN')}`}
          delta={{
            value: `${overLimitCount} Over Limit`,
            isPositive: overLimitCount === 0,
            label: totalFundShortage > 0 ? `Shortage ₹${totalFundShortage.toLocaleString('en-IN')}` : 'credit gate active',
          }}
          icon={Building}
          subtext={`Pool: ₹${totalCreditLimit.toLocaleString('en-IN')} (${partyCreditRecords.length} parties)`}
          status="info"
        />
      </div>

      {/* Primary Sub-Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-border pb-2 overflow-x-auto text-xs font-semibold">
        <button
          onClick={() => setActiveTab('INBOX')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors border cursor-pointer shrink-0 ${
            activeTab === 'INBOX'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <Layers size={15} />
          1. B2B Payment Verification Inbox ({pendingPayments.length + pendingAdminShortReceipts.length} Open)
        </button>

        <button
          onClick={() => setActiveTab('MODE_HELPERS')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors border cursor-pointer shrink-0 ${
            activeTab === 'MODE_HELPERS'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <ArrowRightLeft size={15} />
          2. Mode-Specific Operations (UPI, Cash Tally, RTGS UTR)
        </button>

        <button
          onClick={() => setActiveTab('LEDGER_CREDIT')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors border cursor-pointer shrink-0 ${
            activeTab === 'LEDGER_CREDIT'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <FileText size={15} />
          3. Party Ledger &amp; Credit Gate ({partyCreditRecords.length})
        </button>

        <button
          onClick={() => setActiveTab('SALES_REP_REMITTANCE')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors border cursor-pointer shrink-0 ${
            activeTab === 'SALES_REP_REMITTANCE'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <Coins size={15} />
          4. Sales Rep Remittances &amp; Accountability ({pendingRemittances.length} Pending)
        </button>

        {isCreditNoteApprover && (
          <button
            onClick={() => setActiveTab('DISCOUNT_APPROVALS')}
            className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors border cursor-pointer shrink-0 ${
              activeTab === 'DISCOUNT_APPROVALS'
                ? 'bg-brand-solid text-white border-brand-solid font-bold'
                : 'bg-surface text-fg-muted hover:text-fg border-border'
            }`}
          >
            <Shield size={15} />
            5. Approvals Queue ({pendingCreditNoteCount} Pending)
          </button>
        )}

        {canManageCfsMarginPayouts && (
          <button
            onClick={() => setActiveTab('CFS_MARGIN_PAYOUTS')}
            className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors border cursor-pointer shrink-0 ${
              activeTab === 'CFS_MARGIN_PAYOUTS'
                ? 'bg-brand-solid text-white border-brand-solid font-bold'
                : 'bg-surface text-fg-muted hover:text-fg border-border'
            }`}
          >
            <Wallet size={15} />
            6. CFS Margin &amp; Payouts ({pendingOrApprovedMarginCount})
          </button>
        )}
      </div>

      {activeTab === 'DISCOUNT_APPROVALS' && isCreditNoteApprover && (
        <CreditNoteApprovalsPanel onActionComplete={showToast} />
      )}

      {activeTab === 'CFS_MARGIN_PAYOUTS' && canManageCfsMarginPayouts && (() => {
        const cfsUsers = users.filter((u) => u.role === 'COMMISSION_AGENT');
        const selectedCfsUser =
          selectedCfsFilterId === 'ALL'
            ? null
            : cfsUsers.find((u) => u.id === selectedCfsFilterId) || null;

        const scopedLedgerEntries = sortNewestFirst(
          cfsMarginLedger.filter((e) => (selectedCfsFilterId === 'ALL' ? true : e.cfs_user_id === selectedCfsFilterId))
        );

        const filteredLedgerEntries = scopedLedgerEntries.filter((e) =>
          cfsLedgerStatusFilter === 'ALL' ? true : e.status === cfsLedgerStatusFilter
        );

        const scopedPayoutRequests = sortNewestFirst(
          marginPayoutRequests.filter((r) => (selectedCfsFilterId === 'ALL' ? true : r.cfs_user_id === selectedCfsFilterId))
        );

        const summary = selectedCfsUser
          ? computeCfsMarginSummary({
              cfsUser: selectedCfsUser,
              ledgerEntries: cfsMarginLedger,
              tenantSettings: activeTenantSettings,
            })
          : {
              cfs_user_id: 'ALL',
              cfs_name: 'All CFS Partners',
              cfs_user_code: `${cfsUsers.length} Partners`,
              margin_rate_percent: 0,
              payout_cycle: resolveCfsPayoutCycle(undefined, activeTenantSettings),
              locked_margin: scopedLedgerEntries
                .filter((e) => e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.status === 'LOCKED_UNPAID_INVOICE')
                .reduce((s, e) => s + (Number(e.credit_amount) || 0), 0),
              eligible_margin: scopedLedgerEntries
                .filter((e) => e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.status === 'ELIGIBLE_FOR_PAYOUT')
                .reduce((s, e) => s + (Number(e.credit_amount) || 0), 0),
              pending_approval_margin: scopedPayoutRequests
                .filter((r) => r.status === 'PENDING_ADMIN_APPROVAL')
                .reduce((s, r) => s + (Number(r.total_margin_amount) || 0), 0),
              approved_ready_margin: scopedPayoutRequests
                .filter((r) => r.status === 'APPROVED_FOR_PAYOUT')
                .reduce((s, r) => s + (Number(r.total_margin_amount) || 0), 0),
              paid_margin_total: (() => {
                const paidDebits = scopedLedgerEntries
                  .filter((e) => e.entry_type === 'PAYOUT_RELEASED')
                  .reduce((s, e) => s + (Number(e.debit_amount) || 0), 0);
                if (paidDebits > 0) return paidDebits;
                return scopedLedgerEntries
                  .filter((e) => e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.status === 'PAID')
                  .reduce((s, e) => s + (Number(e.credit_amount) || 0), 0);
              })(),
              net_unpaid_margin_balance: 0,
            };

        const selectedEntries = cfsMarginLedger.filter((e) => selectedMarginEntryIds.includes(e.id));
        const selectedTargetCfsId = selectedEntries[0]?.cfs_user_id || (selectedCfsUser ? selectedCfsUser.id : '');
        const selectedTargetCfsUser = cfsUsers.find((u) => u.id === selectedTargetCfsId) || null;
        const selectedTotalAmount = Math.round(
          selectedEntries.reduce((s, e) => s + (Number(e.credit_amount) || 0), 0) * 100
        ) / 100;

        const eligibleEntriesForTarget = scopedLedgerEntries.filter(
          (e) =>
            e.entry_type === 'ORDER_MARGIN_ACCRUED' &&
            e.status === 'ELIGIBLE_FOR_PAYOUT' &&
            (!selectedTargetCfsId || e.cfs_user_id === selectedTargetCfsId)
        );

        const toggleEntrySelection = (entryId: string, cfsId: string) => {
          setSelectedMarginEntryIds((prev) => {
            if (prev.includes(entryId)) {
              return prev.filter((id) => id !== entryId);
            }
            const firstSelected = cfsMarginLedger.find((e) => e.id === prev[0]);
            if (firstSelected && firstSelected.cfs_user_id !== cfsId) {
              showToast('error', 'Select eligible invoices for one CFS Partner per Payout Release Request.');
              return prev;
            }
            return [...prev, entryId];
          });
        };

        const handleSelectAllEligibleForActiveCfs = () => {
          if (!selectedCfsUser) {
            showToast('info', 'Select a specific CFS Partner in the filter dropdown to select all eligible entries.');
            return;
          }
          const ids = scopedLedgerEntries
            .filter(
              (e) =>
                e.cfs_user_id === selectedCfsUser.id &&
                e.entry_type === 'ORDER_MARGIN_ACCRUED' &&
                e.status === 'ELIGIBLE_FOR_PAYOUT'
            )
            .map((e) => e.id);
          setSelectedMarginEntryIds(ids);
        };

        const handleSubmitCreatePayout = async (e: React.FormEvent) => {
          e.preventDefault();
          if (!selectedTargetCfsId || selectedMarginEntryIds.length === 0) return;
          setIsSubmittingMarginPayout(true);
          try {
            const res = await createMarginPayoutRequest({
              cfsUserId: selectedTargetCfsId,
              ledgerEntryIds: selectedMarginEntryIds,
              notes: marginPayoutNotes,
            });
            if (!res.success) {
              showToast('error', res.error || 'Failed to create CFS Margin Payout Request.');
              return;
            }
            setIsCreateMarginPayoutOpen(false);
            setSelectedMarginEntryIds([]);
            setMarginPayoutNotes('');
            showToast(
              'success',
              `Margin Release Request ${res.request?.request_number || ''} created for ₹${selectedTotalAmount.toLocaleString('en-IN')} and routed for Admin / Sub-Admin approval.`
            );
          } finally {
            setIsSubmittingMarginPayout(false);
          }
        };

        const activeDisburseRequest = disbursingPayoutReqId
          ? marginPayoutRequests.find((r) => r.id === disbursingPayoutReqId) || null
          : null;

        const handleSubmitDisbursement = async (e: React.FormEvent) => {
          e.preventDefault();
          if (!activeDisburseRequest) return;
          if (!disburseUtr.trim()) {
            showToast('error', 'Please enter a valid UTR / Reference Number before recording payout.');
            return;
          }
          setIsSubmittingDisbursement(true);
          try {
            const res = await disburseMarginPayoutRequest({
              requestId: activeDisburseRequest.id,
              payoutMode: disburseMode,
              utrNumber: disburseUtr.trim(),
              payoutDate: disburseDate || getISTDateString(),
              notes: disburseNotes.trim() || undefined,
            });
            if (!res.success) {
              showToast('error', res.error || 'Failed to record margin disbursement.');
              return;
            }
            setDisbursingPayoutReqId(null);
            setDisburseUtr('');
            setDisburseNotes('');
            showToast(
              'success',
              `Recorded payout ${activeDisburseRequest.request_number} (₹${activeDisburseRequest.total_margin_amount.toLocaleString('en-IN')}) via ${disburseMode} (${disburseUtr.trim()}). CFS Margin Ledger debited.`
            );
          } finally {
            setIsSubmittingDisbursement(false);
          }
        };

        const unconfiguredCfsUsers = cfsUsers.filter((u) => !isCfsMarginRateConfigured(u));

        const handleDeduplicateAndSyncCfsLedger = async () => {
          setIsDeduplicatingCfsLedger(true);
          try {
            const res = await deduplicateAndSyncCfsMarginLedger();
            if (!res.success) {
              showToast('error', res.error || 'Failed to deduplicate & sync CFS Margin Ledger.');
              return;
            }
            showToast(
              'success',
              `CFS Margin Ledger synced to Firestore: removed ${res.deletedCount} legacy/duplicate doc(s), published ${res.upsertedCount} canonical accrual(s), updated ${res.updatedUsersCount} user account summary doc(s).`
            );
          } finally {
            setIsDeduplicatingCfsLedger(false);
          }
        };

        return (
          <div className="space-y-4">
            {unconfiguredCfsUsers.length > 0 && (
              <div className="px-4 py-3 rounded-xl border bg-warning-subtle border-warning-border text-warning-fg text-xs flex items-start gap-2.5">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">
                    CFS Margin Rate Unconfigured ({unconfiguredCfsUsers.length} partner{unconfiguredCfsUsers.length > 1 ? 's' : ''})
                  </div>
                  <div className="text-[11px] mt-0.5 text-fg">
                    {unconfiguredCfsUsers
                      .map((u) => `${u.name} (${resolveDisplayUserCode(u)})`)
                      .join(', ')}{' '}
                    currently ha{unconfiguredCfsUsers.length > 1 ? 've' : 's'} 0% / missing <code className="font-mono">cfs_margin_rate_percent</code>. Configure their rate in <strong>Setup &gt; Users</strong> before invoicing so margin accrues cleanly instead of ₹0.
                  </div>
                </div>
              </div>
            )}

            {/* Isolation Principle & Filter Header */}
            <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-3 text-xs`}>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                    <Wallet size={16} className="text-brand-fg" />
                    Dedicated CFS (Commission Agent) Margin &amp; Payout Ledger
                  </h2>
                  {selectedCfsUser && (
                    <span className={THEME_CLASSES.badgeBrand}>
                      Rate: {resolveCfsMarginRatePercent(selectedCfsUser)}% • Cycle: {resolveCfsPayoutCycle(selectedCfsUser, activeTenantSettings)}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-fg-muted max-w-3xl">
                  100% gross invoice receivables remain locked in the Party Ledger. CFS commission accrues separately as{' '}
                  <strong className="text-fg">Locked</strong> until verified customer payments settle 100% of the gross invoice, then unlocks for Maker-Checker payout release.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const headers = [
                      'Request #',
                      'CFS Partner Name',
                      'CFS Code',
                      'Payout Cycle',
                      'Invoice Accruals Count',
                      'Gross Amount (INR)',
                      'Margin Payout Amount (INR)',
                      'Status',
                      'Requested By',
                      'Requested At (IST)',
                      'Reviewed By',
                      'Reviewed At (IST)',
                      'Payout Mode',
                      'UTR / Ref #',
                      'Paid At / Payout Date (IST)',
                    ];
                    const rows = scopedPayoutRequests.map((req) =>
                      [
                        escapeCsvCell(req.request_number),
                        escapeCsvCell(req.cfs_name),
                        escapeCsvCell(req.cfs_user_code || ''),
                        escapeCsvCell(req.payout_cycle),
                        req.ledger_entry_ids.length,
                        (Number(req.total_gross_amount) || 0).toFixed(2),
                        (Number(req.total_margin_amount) || 0).toFixed(2),
                        escapeCsvCell(req.status),
                        escapeCsvCell(req.requested_by_name),
                        escapeCsvCell(formatISTDateTime(req.requested_at)),
                        escapeCsvCell(req.reviewed_by_name || ''),
                        escapeCsvCell(req.reviewed_at ? formatISTDateTime(req.reviewed_at) : ''),
                        escapeCsvCell(req.payout_mode || ''),
                        escapeCsvCell(req.utr_number || req.utr_reference || ''),
                        escapeCsvCell(
                          req.paid_at
                            ? formatISTDateTime(req.paid_at)
                            : req.payout_date || ''
                        ),
                      ].join(',')
                    );
                    downloadCsvFile(
                      [headers.join(','), ...rows].join('\n'),
                      `CFS_Margin_Payouts_${getISTDateString()}.csv`
                    );
                    showToast('success', `Exported ${scopedPayoutRequests.length} CFS margin payout request(s) to CSV.`);
                  }}
                  disabled={scopedPayoutRequests.length === 0}
                  className={`${THEME_CLASSES.buttonSecondary} px-3 py-1.5 text-xs inline-flex items-center gap-1.5 disabled:opacity-50`}
                >
                  <Download size={13} className="text-success-fg" />
                  Export CFS Margin Payouts (CSV)
                </button>

                <button
                  type="button"
                  onClick={handleDeduplicateAndSyncCfsLedger}
                  disabled={isDeduplicatingCfsLedger}
                  className={`${THEME_CLASSES.buttonSecondary} px-3 py-1.5 text-xs inline-flex items-center gap-1.5 disabled:opacity-50`}
                  title="Deletes legacy/duplicate cfs_margin_ledger docs (e.g. cml_inv_inv_*) and republishes canonical cml_<invoice_id> docs + users.account_summary"
                >
                  <RefreshCw size={13} className={isDeduplicatingCfsLedger ? 'animate-spin' : ''} />
                  {isDeduplicatingCfsLedger ? 'Deduplicating...' : 'Deduplicate & Sync CFS Margin Ledger'}
                </button>

                <select
                  value={selectedCfsFilterId}
                  onChange={(e) => {
                    setSelectedCfsFilterId(e.target.value);
                    setSelectedMarginEntryIds([]);
                  }}
                  className={`${THEME_CLASSES.select} py-1.5 px-3 text-xs font-semibold`}
                >
                  <option value="ALL">All CFS Partners ({cfsUsers.length})</option>
                  {cfsUsers.map((cfs) => (
                    <option key={cfs.id} value={cfs.id}>
                      {cfs.name} ({resolveDisplayUserCode(cfs)}) • {resolveCfsMarginRatePercent(cfs)}% • {resolveCfsPayoutCycle(cfs, activeTenantSettings)}
                    </option>
                  ))}
                </select>

                <select
                  value={cfsLedgerStatusFilter}
                  onChange={(e) => setCfsLedgerStatusFilter(e.target.value as any)}
                  className={`${THEME_CLASSES.select} py-1.5 px-3 text-xs font-semibold`}
                >
                  <option value="ALL">All Statuses</option>
                  <option value="LOCKED_UNPAID_INVOICE">Locked (Unpaid Invoice)</option>
                  <option value="ELIGIBLE_FOR_PAYOUT">Eligible for Payout</option>
                  <option value="REQUESTED">Requested / Pending</option>
                  <option value="PAID">Paid</option>
                </select>
              </div>
            </div>

            {/* 5 Margin Lifecycle KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div className="card-surface rounded-2xl p-3.5 border border-warning-border/60">
                <div className="text-[10px] font-bold uppercase text-fg-muted flex items-center justify-between">
                  <span>Locked (Unpaid Inv)</span>
                  <Lock size={13} className="text-warning-fg" />
                </div>
                <div className="text-lg font-mono font-bold text-warning-fg mt-1 tabular-nums">
                  ₹{Math.round(summary.locked_margin).toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-fg-muted mt-0.5">Awaiting 100% gross settlement</div>
              </div>

              <div className="card-surface rounded-2xl p-3.5 border border-success-border/60">
                <div className="text-[10px] font-bold uppercase text-fg-muted flex items-center justify-between">
                  <span>Eligible Ready</span>
                  <Unlock size={13} className="text-success-fg" />
                </div>
                <div className="text-lg font-mono font-bold text-success-fg mt-1 tabular-nums">
                  ₹{Math.round(summary.eligible_margin).toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-fg-muted mt-0.5">Unlocked for payout request</div>
              </div>

              <div className="card-surface rounded-2xl p-3.5 border border-brand-border/60">
                <div className="text-[10px] font-bold uppercase text-fg-muted flex items-center justify-between">
                  <span>Pending Admin Approval</span>
                  <Clock size={13} className="text-brand-fg" />
                </div>
                <div className="text-lg font-mono font-bold text-brand-fg mt-1 tabular-nums">
                  ₹{Math.round(summary.pending_approval_margin).toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-fg-muted mt-0.5">In Maker-Checker review</div>
              </div>

              <div className="card-surface rounded-2xl p-3.5 border border-info-border/60">
                <div className="text-[10px] font-bold uppercase text-fg-muted flex items-center justify-between">
                  <span>Approved Ready to Pay</span>
                  <CheckCircle2 size={13} className="text-info-fg" />
                </div>
                <div className="text-lg font-mono font-bold text-info-fg mt-1 tabular-nums">
                  ₹{Math.round(summary.approved_ready_margin).toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-fg-muted mt-0.5">Ready for UTR disbursement</div>
              </div>

              <div className="card-surface rounded-2xl p-3.5 border border-border">
                <div className="text-[10px] font-bold uppercase text-fg-muted flex items-center justify-between">
                  <span>Total Margin Paid</span>
                  <Banknote size={13} className="text-success-fg" />
                </div>
                <div className="text-lg font-mono font-bold text-fg-emphasized mt-1 tabular-nums">
                  ₹{Math.round(summary.paid_margin_total).toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-fg-muted mt-0.5">Disbursed via UTR</div>
              </div>
            </div>

            {/* Payout Requests Queue */}
            <div className={`${THEME_CLASSES.card} p-4 space-y-3 text-xs`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-fg-emphasized flex items-center gap-2">
                    <Send size={14} className="text-brand-fg" />
                    CFS Margin Payout Requests ({scopedPayoutRequests.length})
                  </h3>
                  <p className="text-[11px] text-fg-muted mt-0.5">
                    Accountant creates request → Admin / Sub-Admin approves → Accountant records Bank/UPI UTR payout.
                  </p>
                </div>
                {isCreditNoteApprover && marginPayoutRequests.some((r) => r.status === 'PENDING_ADMIN_APPROVAL') && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('DISCOUNT_APPROVALS')}
                    className={`${THEME_CLASSES.buttonSecondary} px-3 py-1.5 text-xs`}
                  >
                    Open Admin Approval Queue →
                  </button>
                )}
              </div>

              {scopedPayoutRequests.length === 0 ? (
                <div className="p-4 bg-muted border border-border rounded-xl text-center text-fg-muted">
                  No CFS Margin Payout Requests created yet. Select unlocked eligible invoices below to initiate a payout release.
                </div>
              ) : (
                <div className="space-y-2">
                  {scopedPayoutRequests.map((req) => (
                    <div
                      key={req.id}
                      className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                        req.status === 'APPROVED_FOR_PAYOUT'
                          ? 'bg-info-subtle/30 border-info-border'
                          : req.status === 'PENDING_ADMIN_APPROVAL'
                            ? 'bg-warning-subtle/30 border-warning-border'
                            : req.status === 'PAID'
                              ? 'bg-success-subtle/30 border-success-border'
                              : 'bg-destructive-subtle/20 border-destructive-border'
                      }`}
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-fg-emphasized">{req.request_number}</span>
                          <span className="font-bold text-fg">{req.cfs_name}</span>
                          {req.cfs_user_code && (
                            <span className="text-[10px] font-mono font-bold text-brand-fg">{req.cfs_user_code}</span>
                          )}
                          <span className={getStatusBadgeClasses(req.status)}>{req.status}</span>
                        </div>
                        <div className="text-[11px] text-fg-muted flex flex-wrap items-center gap-2">
                          <span>{req.ledger_entry_ids.length} invoice accrual(s)</span>
                          <span>•</span>
                          <span>Cycle: {req.payout_cycle}</span>
                          <span>•</span>
                          <span>Requested by {req.requested_by_name} · {formatISTDateTime(req.requested_at)}</span>
                          {req.reviewed_by_name && (
                            <>
                              <span>•</span>
                              <span>
                                {req.status === 'REJECTED' ? 'Rejected' : 'Approved'} by {req.reviewed_by_name}
                              </span>
                            </>
                          )}
                        </div>
                        {req.status === 'REJECTED' && req.rejection_reason && (
                          <div className="text-[11px] text-destructive-fg font-semibold">
                            Rejection Reason: {req.rejection_reason}
                          </div>
                        )}
                        {req.status === 'PAID' && (
                          <div className="text-[11px] text-success-fg font-mono font-semibold tabular-nums">
                            Disbursed via {formatHumanPaymentMode(req.payout_mode)} • UTR: {req.utr_number} • {formatBestISTDateTime([req.paid_at, req.payout_date])}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="text-right font-mono tabular-nums">
                          <div className="text-sm font-bold text-fg-emphasized">
                            ₹{Number(req.total_margin_amount || 0).toLocaleString('en-IN')}
                          </div>
                          <div className="text-[10px] text-fg-muted">Net Payout</div>
                        </div>

                        {req.status === 'APPROVED_FOR_PAYOUT' && canDisburseMarginPayout(effectiveRole) && (
                          <button
                            type="button"
                            onClick={() => {
                              setDisbursingPayoutReqId(req.id);
                              setDisburseMode('NEFT_RTGS');
                              setDisburseUtr('');
                              setDisburseDate(getISTDateString());
                              setDisburseNotes('');
                            }}
                            className={`${THEME_CLASSES.buttonSuccess} px-3 py-1.5 text-xs`}
                          >
                            <Banknote size={14} /> Record Payout &amp; UTR
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Order-Wise CFS Margin Ledger Table */}
            <div className={`${THEME_CLASSES.card} p-4 space-y-3 text-xs`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-fg-emphasized">
                    Order-Wise CFS Margin Ledger ({filteredLedgerEntries.length} entries)
                  </h3>
                  <p className="text-[11px] text-fg-muted mt-0.5">
                    Only <strong className="text-success-fg">ELIGIBLE_FOR_PAYOUT</strong> entries (100% gross invoice settled) can be selected into a Margin Release Request.
                  </p>
                </div>

                {canInitiateMarginPayout(effectiveRole) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedCfsUser && (
                      <button
                        type="button"
                        onClick={handleSelectAllEligibleForActiveCfs}
                        className={`${THEME_CLASSES.buttonSecondary} px-3 py-1.5 text-xs`}
                      >
                        Select All Eligible ({eligibleEntriesForTarget.length})
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={selectedMarginEntryIds.length === 0}
                      onClick={() => setIsCreateMarginPayoutOpen(true)}
                      className={`${THEME_CLASSES.buttonPrimary} px-3.5 py-1.5 text-xs disabled:opacity-50 disabled:cursor-not-allowed`}
                    >
                      <Plus size={14} />
                      Create Margin Release Request ({selectedMarginEntryIds.length} • ₹{selectedTotalAmount.toLocaleString('en-IN')})
                    </button>
                  </div>
                )}
              </div>

              <div className={THEME_CLASSES.tableWrapper}>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className={THEME_CLASSES.tableHeadRow}>
                      <th className="py-2.5 px-3 w-10 text-center">Sel</th>
                      <th className="py-2.5 px-3">Date / Type</th>
                      <th className="py-2.5 px-3">CFS Partner</th>
                      <th className="py-2.5 px-3">Invoice / Order / Outlet</th>
                      <th className="py-2.5 px-3 text-right">Gross Invoice</th>
                      <th className="py-2.5 px-3 text-right">Rate</th>
                      <th className="py-2.5 px-3 text-right">Margin ₹</th>
                      <th className="py-2.5 px-3">Status / UTR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border text-fg">
                    {filteredLedgerEntries.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-fg-muted">
                          No CFS Margin Ledger entries match the selected filter.
                        </td>
                      </tr>
                    ) : (
                      filteredLedgerEntries.map((entry) => {
                        const isAccrual = entry.entry_type === 'ORDER_MARGIN_ACCRUED';
                        const isEligible = isAccrual && entry.status === 'ELIGIBLE_FOR_PAYOUT';
                        const isLocked = isAccrual && entry.status === 'LOCKED_UNPAID_INVOICE';
                        const isSelected = selectedMarginEntryIds.includes(entry.id);
                        const linkedInv = entry.invoice_id
                          ? invoices.find((i) => i.id === entry.invoice_id)
                          : undefined;
                        const compName =
                          entry.company_name ||
                          companies.find((c) => c.id === entry.company_id)?.name ||
                          '';

                        return (
                          <tr key={entry.id} className={THEME_CLASSES.tableRow}>
                            <td className="py-2.5 px-3 text-center">
                              {isAccrual ? (
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  disabled={!isEligible || !canInitiateMarginPayout(effectiveRole)}
                                  title={
                                    isLocked
                                      ? 'Locked: Awaiting 100% Gross Invoice Payment'
                                      : isEligible
                                        ? 'Select eligible invoice margin for payout release'
                                        : `Status: ${entry.status}`
                                  }
                                  onChange={() => toggleEntrySelection(entry.id, entry.cfs_user_id)}
                                  className="cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                />
                              ) : (
                                <span className="text-fg-subtle">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] tabular-nums whitespace-nowrap">
                              <div>{formatISTDateTime(entry.created_at)}</div>
                              <div className="text-[10px] text-fg-muted font-sans">
                                {isAccrual ? 'Accrual (+)' : 'Payout Debit (-)'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-fg-emphasized">{entry.cfs_name}</div>
                              {entry.cfs_user_code && (
                                <div className="text-[10px] font-mono text-brand-fg">{entry.cfs_user_code}</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              {isAccrual ? (
                                <>
                                  <div className="font-mono font-bold text-info-fg">
                                    {entry.invoice_number || entry.invoice_id}
                                    {entry.order_number ? ` • ${entry.order_number}` : ''}
                                  </div>
                                  <div className="text-[10px] text-fg-muted">
                                    {entry.retailer_name || 'Outlet'}
                                    {compName ? ` • ${compName}` : ''}
                                  </div>
                                </>
                              ) : (
                                <div className="text-[11px] text-success-fg font-semibold">
                                  {entry.notes || 'Margin Payout Disbursed'}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {isAccrual ? (
                                <>
                                  <div className="font-bold">
                                    ₹{Number(entry.gross_order_amount || 0).toLocaleString('en-IN')}
                                  </div>
                                  {linkedInv && (
                                    <div className="text-[10px] text-fg-muted">
                                      Paid ₹{Number(linkedInv.paid_amount || 0).toLocaleString('en-IN')} ({linkedInv.status})
                                    </div>
                                  )}
                                </>
                              ) : (
                                <span className="text-fg-subtle">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {isAccrual ? `${Number(entry.margin_rate_percent || 0)}%` : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">
                              {isAccrual ? (
                                <span className="text-success-fg">
                                  +₹{Number(entry.credit_amount || 0).toLocaleString('en-IN')}
                                </span>
                              ) : (
                                <span className="text-destructive-fg">
                                  -₹{Number(entry.debit_amount || 0).toLocaleString('en-IN')}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={
                                  entry.status === 'ELIGIBLE_FOR_PAYOUT' || entry.status === 'PAID'
                                    ? THEME_CLASSES.badgeSuccess
                                    : entry.status === 'LOCKED_UNPAID_INVOICE'
                                      ? THEME_CLASSES.badgePending
                                      : THEME_CLASSES.badgeBrand
                                }
                              >
                                {isLocked && <Lock size={10} className="inline mr-1" />}
                                {entry.status}
                              </span>
                              {entry.utr_number && (
                                <div className="text-[10px] font-mono text-fg-muted mt-0.5">
                                  {entry.payout_mode} • {entry.utr_number}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Create Margin Payout Request Modal */}
            {isCreateMarginPayoutOpen && (
              <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
                <div className={`${THEME_CLASSES.modalPanel} w-full max-w-lg p-6 text-fg space-y-4`}>
                  <div className="flex items-center justify-between pb-3 border-b border-border">
                    <div>
                      <span className="text-[10px] font-mono text-brand-fg uppercase font-bold">
                        Maker-Checker Margin Release
                      </span>
                      <h3 className="text-base font-bold text-fg-emphasized">
                        Create CFS Margin Release Request
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsCreateMarginPayoutOpen(false)}
                      className="text-fg-muted hover:text-fg text-xs font-bold cursor-pointer"
                    >
                      ✕ Close
                    </button>
                  </div>

                  <form onSubmit={handleSubmitCreatePayout} className="space-y-4 text-xs">
                    <div className="p-3 bg-muted border border-border rounded-xl space-y-1.5">
                      <div className="flex justify-between">
                        <span className="text-fg-muted">CFS Partner:</span>
                        <span className="font-bold text-fg-emphasized">
                          {selectedTargetCfsUser?.name || selectedEntries[0]?.cfs_name} (
                          {selectedTargetCfsUser ? resolveDisplayUserCode(selectedTargetCfsUser) : selectedEntries[0]?.cfs_user_code})
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-fg-muted">Payout Cycle:</span>
                        <span className="font-mono font-semibold">
                          {resolveCfsPayoutCycle(selectedTargetCfsUser, activeTenantSettings)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-fg-muted">Selected Fully-Paid Invoices:</span>
                        <span className="font-mono font-bold">{selectedEntries.length}</span>
                      </div>
                      <div className="flex justify-between pt-1.5 border-t border-border">
                        <span className="font-semibold text-fg">Total Margin to Release:</span>
                        <span className="font-mono font-bold text-sm text-success-fg tabular-nums">
                          ₹{selectedTotalAmount.toLocaleString('en-IN')}
                        </span>
                      </div>
                    </div>

                    <div className="max-h-40 overflow-y-auto border border-border rounded-xl divide-y divide-border">
                      {selectedEntries.map((ent) => (
                        <div key={ent.id} className="px-3 py-2 flex items-center justify-between text-[11px]">
                          <div>
                            <span className="font-mono font-bold text-info-fg">{ent.invoice_number}</span>
                            <span className="text-fg-muted ml-2">
                              (Gross ₹{Number(ent.gross_order_amount || 0).toLocaleString('en-IN')} @ {ent.margin_rate_percent}%)
                            </span>
                          </div>
                          <span className="font-mono font-bold text-success-fg">
                            ₹{Number(ent.credit_amount || 0).toLocaleString('en-IN')}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div>
                      <label className="block text-[11px] text-fg-muted mb-1 font-medium">
                        Notes for Admin / Sub-Admin Reviewer (Optional)
                      </label>
                      <input
                        type="text"
                        value={marginPayoutNotes}
                        onChange={(e) => setMarginPayoutNotes(e.target.value)}
                        placeholder="e.g. Weekly cycle commission release after verified bank settlements"
                        className={`${THEME_CLASSES.input} w-full p-2`}
                      />
                    </div>

                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setIsCreateMarginPayoutOpen(false)}
                        className={`${THEME_CLASSES.buttonSecondary} px-4 py-2`}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isSubmittingMarginPayout}
                        className={`${THEME_CLASSES.buttonPrimary} px-4 py-2 disabled:opacity-50`}
                      >
                        {isSubmittingMarginPayout ? 'Submitting...' : 'Submit for Admin Approval'}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

            {/* Record Margin Payout & UTR Modal */}
            {activeDisburseRequest && (
              <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
                <div className={`${THEME_CLASSES.modalPanel} w-full max-w-md p-6 text-fg space-y-4`}>
                  <div className="flex items-center justify-between pb-3 border-b border-border">
                    <div>
                      <span className="text-[10px] font-mono text-success-fg uppercase font-bold">
                        Approved Margin Settlement
                      </span>
                      <h3 className="text-base font-bold text-fg-emphasized">
                        Record Payout &amp; UTR ({activeDisburseRequest.request_number})
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDisbursingPayoutReqId(null)}
                      className="text-fg-muted hover:text-fg text-xs font-bold cursor-pointer"
                    >
                      ✕ Close
                    </button>
                  </div>

                  <form onSubmit={handleSubmitDisbursement} className="space-y-3 text-xs">
                    <div className="p-3 bg-muted border border-border rounded-xl space-y-1">
                      <div className="flex justify-between">
                        <span className="text-fg-muted">CFS Partner:</span>
                        <span className="font-bold text-fg-emphasized">{activeDisburseRequest.cfs_name}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-fg-muted">Approved Payout Amount:</span>
                        <span className="font-mono font-bold text-sm text-success-fg">
                          ₹{Number(activeDisburseRequest.total_margin_amount || 0).toLocaleString('en-IN')}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-fg-muted mb-1 font-medium">Payout Mode *</label>
                        <select
                          value={disburseMode}
                          onChange={(e) => setDisburseMode(e.target.value as any)}
                          className={`${THEME_CLASSES.select} w-full p-2`}
                        >
                          <option value="NEFT_RTGS">NEFT / RTGS</option>
                          <option value="UPI">UPI</option>
                          <option value="CHEQUE">Cheque</option>
                          <option value="CASH">Cash</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-fg-muted mb-1 font-medium">Payout Date *</label>
                        <input
                          type="date"
                          value={disburseDate}
                          onChange={(e) => setDisburseDate(e.target.value)}
                          className={`${THEME_CLASSES.input} w-full p-2 font-mono`}
                          required
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] text-fg-muted mb-1 font-medium">
                        UTR / Bank Reference Number *
                      </label>
                      <input
                        type="text"
                        value={disburseUtr}
                        onChange={(e) => setDisburseUtr(e.target.value)}
                        placeholder="e.g. UTRHDFC202604109988"
                        className={`${THEME_CLASSES.input} w-full p-2 font-mono`}
                        required
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] text-fg-muted mb-1 font-medium">Settlement Notes (Optional)</label>
                      <input
                        type="text"
                        value={disburseNotes}
                        onChange={(e) => setDisburseNotes(e.target.value)}
                        placeholder="Optional bank transfer narration"
                        className={`${THEME_CLASSES.input} w-full p-2`}
                      />
                    </div>

                    <div className="flex justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setDisbursingPayoutReqId(null)}
                        className={`${THEME_CLASSES.buttonSecondary} px-4 py-2`}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isSubmittingDisbursement}
                        className={`${THEME_CLASSES.buttonSuccess} px-4 py-2 disabled:opacity-50`}
                      >
                        {isSubmittingDisbursement ? 'Recording...' : 'Confirm Payout & Debit Margin Ledger'}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* TAB 1: B2B CUSTOMER PAYMENT VERIFICATION INBOX */}
      {activeTab === 'INBOX' && (
        <div className="space-y-4">
          {pendingAdminShortReceipts.length > 0 && (
            <div className="p-3 rounded-xl border border-warning-border bg-warning-subtle text-warning-fg text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert size={16} className="shrink-0" />
                <span>
                  <strong>{pendingAdminShortReceipts.length}</strong> payment(s) flagged for Short Receipt Discrepancy awaiting Admin / Sub-Admin approval before Customer Account Ledger credit.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setFilterStatus('PENDING_ADMIN_APPROVAL')}
                className="px-2.5 py-1 rounded-md bg-surface border border-warning-border text-warning-fg font-bold hover:opacity-90 cursor-pointer"
              >
                Filter Short-Receipt Queue
              </button>
            </div>
          )}

          {/* Filters Bar */}
          <div className={`${THEME_CLASSES.card} p-3 flex flex-wrap items-center justify-between gap-3 text-xs`}>
            <div className="flex items-center gap-3 flex-wrap">
              {/* Payment Mode Filter */}
              <div className="flex items-center gap-1.5">
                <Filter size={14} className="text-fg-muted" />
                <span className="text-fg-muted font-medium">Payment Mode:</span>
                <select
                  value={filterMode}
                  onChange={(e) => setFilterMode(e.target.value)}
                  className={`${THEME_CLASSES.select} px-2.5 py-1 text-xs font-medium`}
                >
                  <option value="ALL">All Modes (UPI, Cash, RTGS, Cheque)</option>
                  <option value="UPI">UPI (Field / Direct)</option>
                  <option value="CASH">Cash Handover</option>
                  <option value="NEFT_RTGS">RTGS / NEFT (Bank)</option>
                  <option value="CHEQUE">Cheque / IMPS</option>
                </select>
              </div>

              {/* Status Filter */}
              <div className="flex items-center gap-1.5">
                <span className="text-fg-muted font-medium">Verification Status:</span>
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value)}
                  className={`${THEME_CLASSES.select} px-2.5 py-1 text-xs font-semibold`}
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PENDING">PENDING (Awaiting Verification)</option>
                  <option value="PENDING_ADMIN_APPROVAL">PENDING ADMIN APPROVAL (Short Receipt)</option>
                  <option value="VERIFIED">VERIFIED (Locked in Ledger)</option>
                  <option value="FLAGGED">FLAGGED (Mismatch / Unclear)</option>
                </select>
              </div>
            </div>

            {/* Search Bar */}
            <div className="relative w-full sm:w-64">
              <Search size={14} className="absolute left-2.5 top-2.5 text-fg-subtle" />
              <input
                type="text"
                placeholder="Search ref #, UTR, party, staff..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`${THEME_CLASSES.input} w-full pl-8 pr-3 py-1.5 text-xs`}
              />
            </div>
          </div>

          {/* Inbox Table */}
          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-3 px-4">Payment # &amp; Date</th>
                    <th className="py-3 px-4">Payment Mode &amp; Ref / UTR</th>
                    <th className="py-3 px-4">Customer / Payer</th>
                    <th className="py-3 px-4">Submitted By</th>
                    <th className="py-3 px-4 text-right">Amount (₹)</th>
                    <th className="py-3 px-4">Matched Invoice(s)</th>
                    <th className="py-3 px-4">Verification Status</th>
                    <th className="py-3 px-4 text-right">Verification Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-fg">
                  {filteredPayments.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-fg-muted">
                        No customer payments match the selected criteria.
                      </td>
                    </tr>
                  ) : (
                    filteredPayments.map((p) => {
                      const matchedInv = invoices.find((i) => i.id === p.matched_invoice_id);
                      const isPending = isPendingPaymentStatus(p.status);
                      const isPendingAdmin = p.status === 'PENDING_ADMIN_APPROVAL';
                      const submittedAmt = Number(p.submitted_amount ?? p.amount) || 0;
                      const verifiedAmt = p.verified_amount !== undefined && p.verified_amount !== null ? Number(p.verified_amount) : null;
                      const hasMismatch = verifiedAmt !== null && Math.abs(verifiedAmt - submittedAmt) >= 0.01;

                      return (
                        <tr
                          key={p.id}
                          className={`${THEME_CLASSES.tableRow} ${
                            p.status === 'FLAGGED'
                              ? 'bg-destructive-subtle/40'
                              : isPendingAdmin
                                ? 'bg-warning-subtle/30'
                                : ''
                          }`}
                        >
                          <td className="py-3 px-4 font-mono font-bold text-fg tabular-nums">
                            {p.payment_number}
                            <div className="text-[10px] text-fg-subtle font-sans font-normal">{formatBestISTDateTime([p.verified_at, p.created_at, p.payment_date])}</div>
                          </td>

                          <td className="py-3 px-4">
                            <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                              {p.payment_mode === 'UPI' && (
                                <span className="px-1.5 py-0.5 rounded-md bg-brand-subtle text-brand-fg font-bold border border-brand-border text-[10px] inline-flex items-center gap-1">
                                  <QrCode size={12} /> UPI
                                </span>
                              )}
                              {p.payment_mode === 'CASH' && (
                                <span className="px-1.5 py-0.5 rounded-md bg-success-subtle text-success-fg font-bold border border-success-border text-[10px] inline-flex items-center gap-1">
                                  <Banknote size={12} /> CASH
                                </span>
                              )}
                              {(p.payment_mode === 'NEFT_RTGS' || (p.payment_mode as string) === 'NEFT') && (
                                <span className="px-1.5 py-0.5 rounded-md bg-info-subtle text-info-fg font-bold border border-info-border text-[10px] inline-flex items-center gap-1">
                                  <Building size={12} /> RTGS/NEFT
                                </span>
                              )}
                              {p.payment_mode === 'CHEQUE' && (
                                <span className="px-1.5 py-0.5 rounded-md bg-warning-subtle text-warning-fg font-bold border border-warning-border text-[10px] inline-flex items-center gap-1">
                                  <FileCheck size={12} /> CHEQUE
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-fg-muted font-semibold truncate max-w-[180px]">
                              {p.reference_number || p.utr_number || '—'}
                            </div>
                          </td>

                          <td className="py-3 px-4 font-semibold text-fg">
                            <div>{p.retailer_name}</div>
                            {p.payment_mode !== 'CASH' && p.bank_name && (
                              <div className="text-[10px] text-fg-muted font-normal">{p.bank_name}</div>
                            )}
                          </td>

                          <td className="py-3 px-4 text-fg-muted">
                            <span className="font-medium text-fg">
                              {p.collector_name || 'Staff'}
                            </span>
                            {p.proof_url && (
                              <button
                                type="button"
                                onClick={() => setSelectedPaymentForProof(p)}
                                className="block text-[10px] text-brand-fg hover:underline mt-0.5 flex items-center gap-1 cursor-pointer"
                              >
                                <Eye size={10} /> View Proof Screenshot
                              </button>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {hasMismatch ? (
                              isPendingAdmin ? (
                                <div>
                                  <div className="font-bold text-sm text-fg">
                                    ₹{submittedAmt.toLocaleString('en-IN')}
                                  </div>
                                  <div className="text-[10px] font-semibold text-warning-fg">
                                    Proposed: ₹{verifiedAmt!.toLocaleString('en-IN')}
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <div className="font-bold text-sm text-success-fg">
                                    Verified ₹{verifiedAmt!.toLocaleString('en-IN')}
                                  </div>
                                  <div className="text-[10px] text-fg-muted">
                                    Submitted ₹{submittedAmt.toLocaleString('en-IN')}
                                  </div>
                                </div>
                              )
                            ) : (
                              <span className="font-bold text-sm text-success-fg">
                                ₹{(Number(p.verified_amount ?? p.amount) || 0).toLocaleString('en-IN')}
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-xs">
                            {p.allocations && p.allocations.length > 0 ? (
                              <div className="space-y-0.5">
                                {p.allocations.map((a, idx) => (
                                  <span
                                    key={idx}
                                    className="block font-mono text-[10px] text-info-fg bg-info-subtle px-1.5 py-0.5 rounded-md border border-info-border tabular-nums"
                                  >
                                    {a.invoice_number}: ₹{a.amount.toLocaleString('en-IN')}
                                  </span>
                                ))}
                              </div>
                            ) : matchedInv ? (
                              <span className="font-mono text-[11px] text-fg font-bold">
                                {matchedInv.invoice_number}
                              </span>
                            ) : (
                              <span className="text-fg-subtle italic text-[11px]">Unallocated Credit</span>
                            )}
                          </td>

                          <td className="py-3 px-4">
                            <div className="flex flex-col gap-0.5">
                              <span className={`${getStatusBadgeClasses(p.status)} inline-block w-max`}>
                                {isPending
                                  ? 'Pending Verification'
                                  : isPendingAdmin
                                    ? 'Pending Admin Approval'
                                    : p.status}
                              </span>
                              {p.mismatch_reason && (
                                <span className="text-[10px] text-warning-fg max-w-xs truncate" title={p.mismatch_reason}>
                                  {p.mismatch_reason}
                                </span>
                              )}
                              {p.flag_reason && (
                                <span className="text-[10px] text-destructive-fg italic max-w-xs truncate">
                                  {p.flag_reason}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="py-3 px-4 text-right space-x-1 whitespace-nowrap">
                            {p.status === 'VERIFIED' ? (
                              <span className="text-[10px] text-success-fg font-mono font-bold inline-flex items-center justify-end gap-1">
                                <CheckCircle2 size={12} /> Verified &amp; Locked
                              </span>
                            ) : isPendingAdmin ? (
                              isCreditNoteApprover ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenReviewModal(p)}
                                    className={`${THEME_CLASSES.buttonSuccess} px-2.5 py-1 text-[10px]`}
                                  >
                                    Admin Review &amp; Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRejectingShortReceiptPayment(p);
                                      setShortReceiptRejectReason('');
                                    }}
                                    className={`${THEME_CLASSES.buttonDestructiveSubtle} px-2 py-1 text-[10px]`}
                                  >
                                    Reject
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[10px] text-warning-fg inline-flex items-center gap-1 bg-warning-subtle border border-warning-border px-2 py-1 rounded-md">
                                  <Lock size={10} /> Pending Admin Approval
                                </span>
                              )
                            ) : !canVerifyPayments ? (
                              <span className="text-[10px] text-fg-muted inline-flex items-center gap-1 bg-muted border border-border px-2 py-1 rounded-md">
                                <Lock size={10} className="text-warning-fg" /> Accountant / Admin Only
                              </span>
                            ) : p.status === 'FLAGGED' ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleUnflag(p.id)}
                                  className={`${THEME_CLASSES.buttonSecondary} px-2 py-1 text-[10px]`}
                                  title="Remove flag and return payment to Pending queue"
                                >
                                  Remove Flag
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenReviewModal(p)}
                                  className={`${THEME_CLASSES.buttonPrimary} px-2.5 py-1 text-[10px]`}
                                >
                                  Review &amp; Verify
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenReviewModal(p)}
                                  className={`${THEME_CLASSES.buttonSuccess} px-2.5 py-1 text-[10px]`}
                                >
                                  Review &amp; Verify
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenFlagModal(p)}
                                  className={`${THEME_CLASSES.buttonDestructiveSubtle} px-2 py-1 text-[10px]`}
                                >
                                  Flag
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MODE-SPECIFIC OPERATIONS */}
      {activeTab === 'MODE_HELPERS' && (
        <div className="space-y-6">
          {/* Helper 1: UPI Collections */}
          <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-brand-subtle text-brand-fg border border-brand-border">
                  <QrCode size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-fg">
                    1. UPI Collected Field &amp; Direct Transfers
                  </h3>
                  <p className="text-xs text-fg-muted">
                    Field staff or customer uploads UPI screenshot &amp; UTR. Accounts reviews received amount and posts to Customer Account Ledger.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              {partyPayments
                .filter((p) => p.payment_mode === 'UPI')
                .map((p) => (
                  <div key={p.id} className="bg-muted border border-border p-3 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-fg text-[11px]">{p.payment_number}</span>
                      <span className={getStatusBadgeClasses(p.status)}>
                        {p.status === 'PENDING_ADMIN_APPROVAL' ? 'Pending Admin' : p.status}
                      </span>
                    </div>

                    <div className="font-semibold text-fg">{p.retailer_name}</div>
                    <div className="font-mono font-bold text-success-fg text-sm tabular-nums">
                      ₹{(Number(p.verified_amount ?? p.amount) || 0).toLocaleString('en-IN')}
                    </div>
                    <div className="text-[10px] text-fg-muted font-mono">Ref: {p.reference_number || '—'}</div>
                    <div className="text-[10px] text-fg-subtle">Submitted by: {p.collector_name || 'Staff'}</div>

                    {p.proof_url && (
                      <button
                        type="button"
                        onClick={() => setSelectedPaymentForProof(p)}
                        className="text-[10px] text-brand-fg hover:underline flex items-center gap-1 pt-1 cursor-pointer"
                      >
                        <Eye size={12} /> Inspect Proof Screenshot
                      </button>
                    )}

                    {(isPendingPaymentStatus(p.status) || (p.status === 'PENDING_ADMIN_APPROVAL' && isCreditNoteApprover)) && canVerifyPayments && (
                      <div className="flex items-center gap-2 pt-2 border-t border-border">
                        <button
                          type="button"
                          onClick={() => handleOpenReviewModal(p)}
                          className={`${THEME_CLASSES.buttonSuccess} w-full py-1.5 text-[10px]`}
                        >
                          {p.status === 'PENDING_ADMIN_APPROVAL' ? 'Admin Review & Approve' : 'Review & Verify'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
            </div>
          </div>

          {/* Helper 2: Cash Handover Tally */}
          <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-success-subtle text-success-fg border border-success-border">
                  <Banknote size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-fg">
                    2. Agent Cash Handover Tally &amp; Safe-to-Bank Accounting
                  </h3>
                  <p className="text-xs text-fg-muted">
                    Agent physically hands over field cash to Account Executive. AE counts physical cash, logs against retailer/agent ledger, and tracks banking status.
                  </p>
                </div>
              </div>
            </div>

            <div className={THEME_CLASSES.tableWrapper}>
              <div className="overflow-x-auto text-xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className={THEME_CLASSES.tableHeadRow}>
                      <th className="py-2.5 px-3">Receipt #</th>
                      <th className="py-2.5 px-3">Agent Name</th>
                      <th className="py-2.5 px-3">Retailer Store</th>
                      <th className="py-2.5 px-3 text-right">Physical Cash (₹)</th>
                      <th className="py-2.5 px-3">Safe Status</th>
                      <th className="py-2.5 px-3 text-right">Banking Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border font-mono text-[11px] text-fg">
                    {partyPayments
                      .filter((p) => p.payment_mode === 'CASH')
                      .map((p) => (
                        <tr key={p.id} className={THEME_CLASSES.tableRow}>
                          <td className="py-2.5 px-3 font-bold text-fg">{p.payment_number}</td>
                          <td className="py-2.5 px-3 font-sans text-fg-muted">{p.collector_name || 'Staff'}</td>
                          <td className="py-2.5 px-3 font-sans font-semibold text-fg">{p.retailer_name}</td>
                          <td className="py-2.5 px-3 text-right font-bold text-success-fg tabular-nums">
                            ₹{(Number(p.verified_amount ?? p.amount) || 0).toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 px-3 font-sans">
                            {p.cash_status === 'BANKED' ? (
                              <span className={THEME_CLASSES.badgeInfo}>
                                Banked in Branch
                              </span>
                            ) : (
                              <span className={THEME_CLASSES.badgePending}>
                                In Safe (Vault)
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-sans space-x-1">
                            {(isPendingPaymentStatus(p.status) || (p.status === 'PENDING_ADMIN_APPROVAL' && isCreditNoteApprover)) && canVerifyPayments && (
                              <button
                                type="button"
                                onClick={() => handleOpenReviewModal(p)}
                                className={`${THEME_CLASSES.buttonSuccess} px-2 py-1 text-[10px]`}
                              >
                                Review &amp; Verify Cash
                              </button>
                            )}

                            {p.cash_status !== 'BANKED' && (
                              <button
                                type="button"
                                onClick={() => {
                                  markCashBanked(p.id);
                                  showToast('success', `Marked cash receipt ${p.payment_number} as banked in branch.`);
                                }}
                                className={`${THEME_CLASSES.buttonSecondary} px-2 py-1 text-[10px]`}
                              >
                                Mark Banked
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Helper 3: RTGS / NEFT Institution Split Allocation */}
          <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-info-subtle text-info-fg border border-info-border">
                  <Building size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-fg">
                    3. RTGS / NEFT Institutional Multi-Invoice Split Allocator
                  </h3>
                  <p className="text-xs text-fg-muted">
                    Distributors and institutional buyers transfer bulk payments via bank. Accounts verifies bank statement UTR and allocates across open bills.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {partyPayments
                .filter((p) => p.payment_mode === 'NEFT_RTGS' || (p.payment_mode as string) === 'NEFT')
                .map((p) => (
                  <div key={p.id} className="bg-muted border border-border p-4 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-fg">{p.payment_number}</span>
                      <span className={getStatusBadgeClasses(p.status)}>
                        {p.status === 'PENDING_ADMIN_APPROVAL' ? 'Pending Admin' : p.status}
                      </span>
                    </div>

                    <div className="font-bold text-fg text-sm">{p.retailer_name}</div>
                    <div className="font-mono font-bold text-success-fg text-base tabular-nums">
                      ₹{(Number(p.verified_amount ?? p.amount) || 0).toLocaleString('en-IN')}
                    </div>
                    <div className="text-[11px] font-mono text-fg-muted bg-surface p-2 rounded-lg border border-border">
                      Bank Ref / UTR: <span className="text-info-fg font-bold">{p.reference_number || '—'}</span>
                    </div>

                    {(isPendingPaymentStatus(p.status) || (p.status === 'PENDING_ADMIN_APPROVAL' && isCreditNoteApprover)) && canVerifyPayments && (
                      <button
                        type="button"
                        onClick={() => handleOpenReviewModal(p)}
                        className={`${THEME_CLASSES.buttonPrimary} w-full py-2 text-xs flex items-center justify-center gap-1.5`}
                      >
                        <ArrowRightLeft size={14} /> Review, Verify &amp; Allocate
                      </button>
                    )}
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PARTY LEDGER & CREDIT GATE */}
      {activeTab === 'LEDGER_CREDIT' && (
        <div className="space-y-4">
          {/* Renamed Section Header + Live Firestore Sync Bar */}
          <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-3`}>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-fg flex items-center gap-2">
                  <Shield size={18} className="text-success-fg" /> Party Ledger &amp; Credit Gate
                </h2>
                <span className={THEME_CLASSES.badgeSuccess}>
                  <Database size={10} /> Firestore Synced
                </span>
              </div>
              <p className="text-xs text-fg-muted mt-0.5">
                Unified credit control across {distributorPartyCount} Distributors, {cfsPartyCount} active CFS Agents, and {retailerPartyCount} Retail Outlets. Limit updates and party removals sync live to the Mobile App.
              </p>
            </div>

            <button
              type="button"
              onClick={handleManualFirestoreRefresh}
              disabled={isSyncingFirestore}
              className={`${THEME_CLASSES.buttonSecondary} px-3 py-1.5 text-xs inline-flex items-center gap-1.5 disabled:opacity-60`}
            >
              <RefreshCw size={13} className={isSyncingFirestore ? 'animate-spin text-success-fg' : 'text-success-fg'} />
              {isSyncingFirestore ? 'Syncing Firestore...' : 'Refresh from Firestore'}
            </button>
          </div>

          {/* Controls Bar */}
          <div className={`${THEME_CLASSES.card} p-3 flex flex-wrap items-center justify-between gap-3 text-xs`}>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1 bg-muted p-1 rounded-lg border border-border">
                {(
                  [
                    { key: 'ALL', label: `All Parties (${partyCreditRecords.length})` },
                    { key: 'DISTRIBUTOR', label: `Distributors (${distributorPartyCount})` },
                    { key: 'CFS', label: `CFS Users (${cfsPartyCount})` },
                    { key: 'RETAILER', label: `Retailers (${retailerPartyCount})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setFilterPartyCategory(item.key)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                      filterPartyCategory === item.key
                        ? 'bg-brand-solid text-white'
                        : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setFilterOverLimit(!filterOverLimit)}
                className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 border transition-all cursor-pointer ${
                  filterOverLimit
                    ? 'bg-warning-subtle text-warning-fg border-warning-border'
                    : 'bg-surface text-fg-muted border-border hover:text-fg'
                }`}
              >
                <AlertTriangle size={14} /> Over Limit Only ({overLimitCount})
              </button>
            </div>

            <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-end">
              <button
                type="button"
                onClick={handleExportPartyOutstandingCsv}
                disabled={filteredParties.length === 0}
                className={`${THEME_CLASSES.buttonSecondary} px-3 py-1.5 text-xs inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50`}
              >
                <Download size={13} className="text-success-fg" />
                Export Party Outstanding (CSV)
              </button>

              <div className="relative w-full sm:w-72">
                <Search size={14} className="absolute left-2.5 top-2.5 text-fg-subtle" />
                <input
                  type="text"
                  placeholder="Search party name, role, mobile, beat..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full pl-8 pr-3 py-1.5 text-xs`}
                />
              </div>
            </div>
          </div>

          {/* Unified Party Ledger Table */}
          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-3 px-4">Party Name, Code &amp; Type</th>
                    <th className="py-3 px-4">Territory / Contact</th>
                    <th className="py-3 px-4 text-right">Credit Limit (₹)</th>
                    <th className="py-3 px-4 text-right">Total Liability (₹)</th>
                    <th className="py-3 px-4 text-right">Remaining Credit (₹)</th>
                    <th className="py-3 px-4 text-right">Fund Shortage (₹)</th>
                    <th className="py-3 px-4 text-center">Exposure %</th>
                    <th className="py-3 px-4 text-center">Credit Gate</th>
                    <th className="py-3 px-4 text-right">Party Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-fg">
                  {filteredParties.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-fg-muted">
                        No active parties match your selected filter criteria.
                      </td>
                    </tr>
                  ) : (
                    filteredParties.map((party) => {
                      const isExceeded = party.is_credit_blocked;
                      const pct = party.credit_limit > 0
                        ? Math.min(100, Math.round((party.total_liability / party.credit_limit) * 100))
                        : party.total_liability > 0
                          ? 100
                          : 0;

                      const badgeClass =
                        party.category === 'DISTRIBUTOR'
                          ? THEME_CLASSES.badgeInfo
                          : party.category === 'CFS'
                            ? THEME_CLASSES.badgeBrand
                            : THEME_CLASSES.badgeNeutral;

                      return (
                        <tr key={`${party.partyKind}_${party.id}`} className={THEME_CLASSES.tableRow}>
                          <td className="py-3 px-4 font-semibold text-fg">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span>{party.name}</span>
                              <span className={`${badgeClass} uppercase`}>
                                {party.categoryLabel}
                              </span>
                            </div>
                            <div className="text-[10px] text-fg-subtle font-mono mt-0.5 font-normal">{party.code}</div>
                          </td>
                          <td className="py-3 px-4 text-fg-muted">
                            <div className="text-fg">{party.routeOrLocation}</div>
                            {party.mobileOrPhone && (
                              <div className="text-[10px] text-fg-subtle font-mono">{party.mobileOrPhone}</div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-fg tabular-nums">
                            ₹{party.credit_limit.toLocaleString('en-IN')}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono font-bold text-sm tabular-nums ${
                              party.total_liability < 0
                                ? 'text-success-fg'
                                : isExceeded
                                  ? 'text-destructive-fg'
                                  : 'text-warning-fg'
                            }`}
                          >
                            {party.total_liability < 0
                              ? `₹${Math.abs(party.total_liability).toLocaleString('en-IN')} Cr`
                              : `₹${party.total_liability.toLocaleString('en-IN')}`}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono font-bold text-sm tabular-nums ${
                              party.remaining_credit === 0 && party.total_liability > 0 ? 'text-warning-fg' : 'text-success-fg'
                            }`}
                          >
                            ₹{party.remaining_credit.toLocaleString('en-IN')}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono font-bold text-sm tabular-nums ${
                              party.fund_shortage > 0 ? 'text-destructive-fg' : 'text-fg-subtle'
                            }`}
                          >
                            {party.fund_shortage > 0 ? `₹${party.fund_shortage.toLocaleString('en-IN')}` : '₹0'}
                          </td>

                          <td className="py-3 px-4 text-center">
                            <div className="w-24 mx-auto bg-muted rounded-full h-2 border border-border overflow-hidden mb-1">
                              <div
                                className={`h-full ${isExceeded ? 'bg-destructive-solid' : 'bg-success-solid'}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="text-[10px] font-mono font-bold text-fg-muted tabular-nums">{pct}%</span>
                          </td>

                          <td className="py-3 px-4 text-center">
                            {isExceeded ? (
                              <span className={THEME_CLASSES.badgeAlert}>
                                <Lock size={12} /> Shortage Hold
                              </span>
                            ) : (
                              <span className={THEME_CLASSES.badgeSuccess}>
                                <Unlock size={12} /> Clear
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => setSelectedPartyForLedger(party)}
                                className={`${THEME_CLASSES.buttonPrimary} px-2.5 py-1 text-[10px]`}
                              >
                                Statement
                              </button>

                              {canManageCreditLimitsAndParties && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenAdjustModal(party)}
                                    className={`${THEME_CLASSES.buttonSecondary} px-2 py-1 text-[10px] inline-flex items-center gap-1`}
                                  >
                                    <Edit2 size={11} /> Adjust Limit
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => setRemovingParty(party)}
                                    className={`${THEME_CLASSES.buttonDestructiveSubtle} px-2 py-1 text-[10px] inline-flex items-center gap-1`}
                                    title="Remove party from Credit Gate in Cloud Firestore"
                                  >
                                    <Trash2 size={11} /> Remove
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SALES REP REMITTANCES & CASH ACCOUNTABILITY */}
      {activeTab === 'SALES_REP_REMITTANCE' && (() => {
        const totalPickedUpValue = salesRepSummaries.reduce((s, r) => s + r.totalDispatchedStockValue, 0);
        const totalVerifiedRemittedValue = salesRepSummaries.reduce((s, r) => s + r.totalVerifiedRemitted, 0);
        const totalPendingBalanceValue = salesRepSummaries.reduce((s, r) => s + r.pendingRemittance, 0);
        const totalAwaitingVerification = salesRepSummaries.reduce((s, r) => s + r.pendingVerificationRemittance, 0);

        const filteredRemittances = sortNewestFirst(
          salesRepRemittances.filter((p) => {
            if (remittanceStatusFilter === 'PENDING') {
              if (!isPendingPaymentStatus(p.status)) return false;
            } else if (remittanceStatusFilter !== 'ALL' && p.status !== remittanceStatusFilter) {
              return false;
            }
            if (searchQuery) {
              const q = searchQuery.toLowerCase();
              return (
                p.payment_number.toLowerCase().includes(q) ||
                (p.remitted_by_name || p.retailer_name || '').toLowerCase().includes(q) ||
                p.reference_number.toLowerCase().includes(q) ||
                (p.notes || '').toLowerCase().includes(q)
              );
            }
            return true;
          })
        );

        return (
          <div className="space-y-6">
            {/* Isolation & RBAC Banner */}
            <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-3 text-xs`}>
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-bold text-info-fg flex-wrap">
                  <Coins size={16} />
                  <span>Sales Executive Pending Remittance Accountability</span>
                  <span className={`${THEME_CLASSES.badgeInfo}`}>
                    Employee Remittance Account
                  </span>
                </div>
                <p className="text-[11px] text-fg-muted max-w-3xl">
                  Stock becomes a Sales Rep&apos;s Pending Remittance liability when DISPATCHED from Depot. Sales Reps remit against their overall running balance (with optional order tags). Strictly isolated from B2B Customer Party Ledger &amp; Credit Limits.
                </p>
              </div>
              <div
                className={`px-3 py-1.5 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 ${
                  canVerifyRemittance
                    ? 'bg-success-subtle border-success-border text-success-fg'
                    : 'bg-warning-subtle border-warning-border text-warning-fg'
                }`}
              >
                {canVerifyRemittance ? <Shield size={13} /> : <Lock size={13} />}
                <span>
                  {canVerifyRemittance
                    ? `Verification Enabled (${effectiveRole})`
                    : `Read-Only (${effectiveRole} • Accountant / Admin Verifies)`}
                </span>
              </div>
            </div>

            {/* Remittance KPI Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className={`${THEME_CLASSES.card} p-4`}>
                <div className="text-[11px] text-fg-muted font-semibold">Stock Picked Up (Dispatched)</div>
                <div className="text-xl font-bold font-mono text-fg mt-1 tabular-nums">
                  ₹{totalPickedUpValue.toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-fg-subtle mt-0.5">
                  Across {salesRepSummaries.length} Sales Executives
                </div>
              </div>

              <div className={`${THEME_CLASSES.card} p-4`}>
                <div className="text-[11px] text-fg-muted font-semibold">Verified Remittances</div>
                <div className="text-xl font-bold font-mono text-success-fg mt-1 tabular-nums">
                  ₹{totalVerifiedRemittedValue.toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-fg-subtle mt-0.5">Approved by Accountant / Admin</div>
              </div>

              <div className={`${THEME_CLASSES.card} border-warning-border p-4`}>
                <div className="text-[11px] text-warning-fg font-semibold">Live Pending Remittance Balance</div>
                <div className="text-xl font-bold font-mono text-warning-fg mt-1 tabular-nums">
                  ₹{totalPendingBalanceValue.toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-fg-muted mt-0.5">Net liability owed to company</div>
              </div>

              <div className={`${THEME_CLASSES.card} p-4`}>
                <div className="text-[11px] text-fg-muted font-semibold">Awaiting Accounts Verification</div>
                <div className="text-xl font-bold font-mono text-info-fg mt-1 tabular-nums">
                  ₹{totalAwaitingVerification.toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-fg-subtle mt-0.5">
                  {pendingRemittances.length} pending submission(s)
                </div>
              </div>
            </div>

            {/* Table 1: Per-Sales-Rep Running Balance Roster */}
            <div className={`${THEME_CLASSES.tableWrapper} text-xs`}>
              <div className="px-4 py-3 border-b border-border flex items-center justify-between bg-surface">
                <h3 className="font-bold text-fg flex items-center gap-2">
                  <Users size={15} className="text-info-fg" />
                  <span>Sales Executive Running Remittance Balances</span>
                </h3>
                <span className="text-[11px] text-fg-muted">Zero Credit Limit • Running Stock Liability</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className={THEME_CLASSES.tableHeadRow}>
                      <th className="py-3 px-4">Sales Executive</th>
                      <th className="py-3 px-4">Dispatched Orders</th>
                      <th className="py-3 px-4 text-right">Stock Picked Up (₹)</th>
                      <th className="py-3 px-4 text-right">Verified Remitted (₹)</th>
                      <th className="py-3 px-4 text-right">Pending Verification (₹)</th>
                      <th className="py-3 px-4 text-right">Live Pending Remittance (₹)</th>
                      <th className="py-3 px-4 text-right">Ledger Statement</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border text-fg">
                    {salesRepSummaries.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-fg-muted">
                          No Sales Executive users configured in this tenant yet.
                        </td>
                      </tr>
                    ) : (
                      salesRepSummaries.map((rep) => {
                        const ledgerEntriesCount = (salesRepRemittanceLedger || []).filter(
                          (e) => e.sales_rep_id === rep.rep.id
                        ).length;
                        return (
                          <tr key={rep.rep.id} className={THEME_CLASSES.tableRow}>
                            <td className="py-3 px-4">
                              <div className="font-bold text-fg">{rep.rep.name}</div>
                              <div className="text-[10px] font-mono font-bold text-brand-fg">{resolveDisplayUserCode(rep.rep)}</div>
                            </td>
                            <td className="py-3 px-4 font-mono text-fg-muted tabular-nums">
                              {rep.dispatchedOrderCount} order(s)
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-semibold text-destructive-fg tabular-nums">
                              ₹{rep.totalDispatchedStockValue.toLocaleString('en-IN')}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-semibold text-success-fg tabular-nums">
                              ₹{rep.totalVerifiedRemitted.toLocaleString('en-IN')}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-info-fg tabular-nums">
                              ₹{rep.pendingVerificationRemittance.toLocaleString('en-IN')}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold text-sm tabular-nums">
                              <span className={rep.pendingRemittance > 0 ? 'text-warning-fg' : 'text-success-fg'}>
                                ₹{rep.pendingRemittance.toLocaleString('en-IN')}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => setSelectedRepForLedger(rep)}
                                className={`${THEME_CLASSES.buttonSecondary} px-3 py-1 text-[11px]`}
                              >
                                View Ledger ({ledgerEntriesCount})
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Table 2: Remittance Verification Queue */}
            <div className={`${THEME_CLASSES.tableWrapper} text-xs`}>
              <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-surface">
                <h3 className="font-bold text-fg flex items-center gap-2">
                  <CheckSquare size={15} className="text-success-fg" />
                  <span>Submitted Sales Rep Remittances ({filteredRemittances.length})</span>
                </h3>
                <div className="flex items-center gap-2 flex-wrap">
                  <select
                    value={remittanceStatusFilter}
                    onChange={(e) => setRemittanceStatusFilter(e.target.value as 'ALL' | 'PENDING' | 'VERIFIED' | 'FLAGGED')}
                    className={`${THEME_CLASSES.select} px-2.5 py-1 text-xs font-semibold`}
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="PENDING">Pending Verification</option>
                    <option value="VERIFIED">Verified</option>
                    <option value="FLAGGED">Flagged</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Search rep, RMT #, UTR..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className={`${THEME_CLASSES.input} px-2.5 py-1 text-xs`}
                  />
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className={THEME_CLASSES.tableHeadRow}>
                      <th className="py-3 px-4">Remittance # &amp; Date</th>
                      <th className="py-3 px-4">Sales Executive</th>
                      <th className="py-3 px-4">Mode &amp; Ref / UTR</th>
                      <th className="py-3 px-4">Optional Order Tags</th>
                      <th className="py-3 px-4 text-right">Amount (₹)</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Accounts Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border text-fg">
                    {filteredRemittances.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-fg-muted">
                          No Sales Rep remittances found matching current filters.
                        </td>
                      </tr>
                    ) : (
                      filteredRemittances.map((pmt) => {
                        const linkedOrdersList = (pmt.linked_order_ids || [])
                          .map((oid) => orders.find((o) => o.id === oid)?.order_number || oid);
                        return (
                          <tr key={pmt.id} className={THEME_CLASSES.tableRow}>
                            <td className="py-3 px-4 font-mono font-bold text-fg tabular-nums">
                              {pmt.payment_number}
                              <div className="text-[10px] text-fg-subtle font-sans font-normal">{formatBestISTDateTime([pmt.verified_at, pmt.created_at, pmt.payment_date])}</div>
                            </td>
                            <td className="py-3 px-4 font-semibold text-fg">
                              {pmt.remitted_by_name || pmt.retailer_name}
                              <div className="text-[10px] text-fg-muted font-normal">Overall Running Balance</div>
                            </td>
                            <td className="py-3 px-4">
                              <span className={`${THEME_CLASSES.badgeInfo} font-mono mr-1.5`}>
                                {formatHumanPaymentMode(pmt.payment_mode)}
                              </span>
                              <span className="font-mono text-fg-muted">{pmt.reference_number || '—'}</span>
                              {pmt.notes && <div className="text-[10px] text-fg-muted mt-0.5 max-w-xs truncate">{pmt.notes}</div>}
                            </td>
                            <td className="py-3 px-4">
                              {linkedOrdersList.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {linkedOrdersList.map((ordNum, idx) => (
                                    <span
                                      key={idx}
                                      className="px-1.5 py-0.5 rounded-md bg-info-subtle border border-info-border text-info-fg font-mono text-[10px]"
                                    >
                                      {ordNum}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-fg-subtle italic text-[10px]">Unassigned (Running Balance)</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold text-sm text-success-fg tabular-nums">
                              ₹{pmt.amount.toLocaleString('en-IN')}
                            </td>
                            <td className="py-3 px-4">
                              <span className={getStatusBadgeClasses(pmt.status)}>
                                {pmt.status}
                              </span>
                              {pmt.flag_reason && (
                                <div className="text-[10px] text-destructive-fg italic mt-0.5 max-w-xs truncate">
                                  {pmt.flag_reason}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {pmt.status === 'VERIFIED' ? (
                                <span className="text-[10px] text-success-fg font-mono font-bold inline-flex items-center gap-1">
                                  <CheckCircle2 size={12} /> Verified
                                </span>
                              ) : !canVerifyRemittance ? (
                                <span className="text-[10px] text-fg-muted inline-flex items-center gap-1 bg-muted border border-border px-2 py-1 rounded-md">
                                  <Lock size={10} className="text-warning-fg" /> Accountant / Admin Only
                                </span>
                              ) : isPendingPaymentStatus(pmt.status) ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isVerifyingRemittanceId === pmt.id}
                                    onClick={() => handleRemittanceAction(pmt.id, 'VERIFY')}
                                    className={`${THEME_CLASSES.buttonSuccess} px-2.5 py-1 text-[10px] disabled:opacity-50`}
                                  >
                                    {isVerifyingRemittanceId === pmt.id ? 'Verifying...' : 'Verify Remittance'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenFlagModal(pmt)}
                                    className={`${THEME_CLASSES.buttonDestructiveSubtle} px-2 py-1 text-[10px]`}
                                  >
                                    Flag
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleRemittanceAction(pmt.id, 'UNFLAG')}
                                    className={`${THEME_CLASSES.buttonSecondary} px-2 py-1 text-[10px]`}
                                  >
                                    Remove Flag
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemittanceAction(pmt.id, 'VERIFY')}
                                    className={`${THEME_CLASSES.buttonPrimary} px-2.5 py-1 text-[10px]`}
                                  >
                                    Clear &amp; Verify
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL 1: NEW DIRECT COLLECTION ENTRY */}
      {isNewPaymentModalOpen && (
        <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-lg p-6 text-fg space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <span className="text-[10px] font-mono text-success-fg uppercase font-bold">
                  Direct Collection Entry
                </span>
                <h3 className="text-base font-bold text-fg flex items-center gap-2">
                  <Plus size={18} className="text-success-fg" /> Log Customer Collection
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsNewPaymentModalOpen(false)}
                className="text-fg-muted hover:text-fg font-bold text-xs cursor-pointer"
              >
                ✕ Close
              </button>
            </div>

            <form onSubmit={handleCreateNewPayment} className="space-y-4 text-xs">
              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-medium">Select Party (Retailer / Distributor / CFS)</label>
                <select
                  value={newPayRetailerId}
                  onChange={(e) => setNewPayRetailerId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full p-2`}
                >
                  {partyCreditRecords.map((p) => (
                    <option key={`${p.partyKind}_${p.id}`} value={p.id}>
                      [{p.categoryLabel}] {p.name} ({p.code}) [Bal: {p.total_liability < 0 ? `₹${Math.abs(p.total_liability).toLocaleString('en-IN')} Cr` : `₹${p.current_outstanding.toLocaleString('en-IN')}`}]
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-fg-muted mb-1 font-medium">Collection Amount (₹) *</label>
                  <input
                    type="number"
                    min={1}
                    step="0.01"
                    value={newPayAmount || ''}
                    onChange={(e) => setNewPayAmount(Number(e.target.value))}
                    placeholder="Enter received amount"
                    className={`${THEME_CLASSES.input} w-full p-2 font-mono font-bold tabular-nums`}
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-fg-muted mb-1 font-medium">Payment Mode</label>
                  <select
                    value={newPayMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as PaymentMode;
                      setNewPayMode(nextMode);
                      if (nextMode === 'CASH') setNewPayBank('');
                    }}
                    className={`${THEME_CLASSES.select} w-full p-2 font-bold`}
                  >
                    <option value="NEFT_RTGS">RTGS / NEFT (Direct Bank)</option>
                    <option value="UPI">UPI Transfer</option>
                    <option value="CHEQUE">Cheque / Demand Draft</option>
                    <option value="CASH">Counter Cash</option>
                  </select>
                </div>
              </div>

              <div className={`grid grid-cols-1 ${newPayMode !== 'CASH' ? 'sm:grid-cols-2' : ''} gap-3`}>
                <div>
                  <label className="block text-[11px] text-fg-muted mb-1 font-medium">
                    {newPayMode === 'CASH' ? 'Cash Receipt / Voucher # (Optional)' : 'UTR / Transaction Ref # *'}
                  </label>
                  <input
                    type="text"
                    placeholder={newPayMode === 'CASH' ? 'Optional cash receipt ref' : 'Enter unique UTR / Cheque / UPI Ref #'}
                    value={newPayRef}
                    onChange={(e) => setNewPayRef(e.target.value)}
                    className={`${THEME_CLASSES.input} w-full p-2 font-mono`}
                    required={newPayMode !== 'CASH'}
                  />
                </div>

                {newPayMode !== 'CASH' && (
                  <div>
                    <label className="block text-[11px] text-fg-muted mb-1 font-medium">Firm Bank Account</label>
                    <input
                      type="text"
                      placeholder="Enter receiving bank name"
                      value={newPayBank}
                      onChange={(e) => setNewPayBank(e.target.value)}
                      className={`${THEME_CLASSES.input} w-full p-2`}
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-medium">Link Specific Invoice (Optional)</label>
                <select
                  value={newPayInvoiceId}
                  onChange={(e) => setNewPayInvoiceId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full p-2`}
                >
                  <option value="">-- Apply as Ledger Credit (Unallocated) --</option>
                  {(() => {
                    const selectedParty = partyCreditRecords.find((p) => p.id === newPayRetailerId);
                    const matchSet = new Set(selectedParty?.matchIds || (newPayRetailerId ? [newPayRetailerId] : []));
                    const ordersById = new Map((orders || []).map((o) => [o.id, o]));
                    return invoices
                      .filter(
                        (i) =>
                          doesInvoiceBelongToPartySet({
                            invoice: i,
                            matchIdSet: matchSet,
                            partyRole: selectedParty?.role,
                            ordersById,
                          }) && i.status !== 'PAID'
                      )
                      .map((i) => {
                        const netTot = getInvoiceNetTotal(i);
                        const due = Math.max(0, netTot - (i.paid_amount || 0));
                        return (
                          <option key={i.id} value={i.id}>
                            {i.invoice_number} - Net ₹{netTot.toLocaleString('en-IN')} (Due ₹{due.toLocaleString('en-IN')})
                          </option>
                        );
                      });
                  })()}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-medium">Narration / Notes</label>
                <input
                  type="text"
                  placeholder="Optional verification or bank statement notes"
                  value={newPayNotes}
                  onChange={(e) => setNewPayNotes(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full p-2`}
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewPaymentModalOpen(false)}
                  className={`${THEME_CLASSES.buttonSecondary} px-4 py-2`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`${THEME_CLASSES.buttonSuccess} px-5 py-2`}
                >
                  Confirm &amp; Post to Ledger
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: UNIFIED REVIEW, MISMATCH AUDIT & SPLIT VERIFICATION MODAL */}
      {reviewingPayment && (() => {
        const submittedAmt = Math.max(
          0,
          Math.round((Number(reviewingPayment.submitted_amount ?? reviewingPayment.amount) || 0) * 100) / 100
        );
        const proposedVerifiedAmt = Math.max(0, Math.round((Number(reviewVerifiedAmount) || 0) * 100) / 100);
        const evalResult = evaluatePaymentVerificationMismatch({
          submittedAmount: submittedAmt,
          verifiedAmount: proposedVerifiedAmt,
          actorRole: effectiveRole,
        });
        const totalAllocated = splitAllocations.reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
        const remainingUnallocated = Math.round((proposedVerifiedAmt - totalAllocated) * 100) / 100;
        const isOverAllocated = totalAllocated > proposedVerifiedAmt + 0.01;
        const hasLineExceedingDue = splitAllocations.some((a) => {
          const inv = invoices.find((i) => i.id === a.invoice_id);
          if (!inv) return false;
          const due = Math.max(0, getInvoiceNetTotal(inv) - (Number(inv.paid_amount) || 0));
          return a.amount > due + 0.01;
        });

        return (
          <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
            <div className={`${THEME_CLASSES.modalPanel} w-full max-w-2xl p-6 text-fg space-y-4 my-6 max-h-[92vh] overflow-y-auto`}>
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <div>
                  <span className="text-[10px] font-mono text-brand-fg uppercase font-bold">
                    Tamper-Proof Payment Verification &amp; Allocation
                  </span>
                  <h3 className="text-base font-bold text-fg flex items-center gap-2">
                    <Shield size={18} className="text-brand-fg" /> Review &amp; Verify #{reviewingPayment.payment_number}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setReviewingPayment(null)}
                  className="text-fg-muted hover:text-fg font-bold text-xs cursor-pointer"
                >
                  ✕ Close
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 bg-muted border border-border rounded-xl space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-fg-muted">Customer Party:</span>
                    <span className="font-bold text-fg">{reviewingPayment.retailer_name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-fg-muted">Mode &amp; Date:</span>
                    <span className="font-mono font-semibold text-fg">
                      {formatHumanPaymentMode(reviewingPayment.payment_mode)} • {formatBestISTDateTime([reviewingPayment.verified_at, reviewingPayment.created_at, reviewingPayment.payment_date])}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-fg-muted">Reference / UTR:</span>
                    <span className="font-mono font-bold text-info-fg">
                      {reviewingPayment.reference_number || reviewingPayment.utr_number || '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-fg-muted">Submitted By:</span>
                    <span className="text-fg font-medium">{reviewingPayment.collector_name || 'Staff'}</span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-border">
                    <span className="text-fg-muted font-semibold">User Submitted Amount (Immutable):</span>
                    <span className="font-mono font-bold text-sm text-fg tabular-nums">
                      ₹{submittedAmt.toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>

                {/* Inline Receipt Proof Viewer */}
                <div className="p-3 bg-muted border border-dashed border-brand-border rounded-xl flex flex-col items-center justify-center text-center">
                  {isSafeProofImageUrl(reviewingPayment.proof_url) && !reviewImgError ? (
                    <img
                      src={reviewingPayment.proof_url!}
                      alt={`Receipt proof for ${reviewingPayment.payment_number}`}
                      className="max-h-36 mx-auto rounded-lg border border-border object-contain bg-surface"
                      onError={() => setReviewImgError(true)}
                    />
                  ) : (
                    <div className="space-y-1">
                      <div className="w-10 h-10 rounded-lg bg-brand-subtle text-brand-fg border border-brand-border mx-auto flex items-center justify-center font-bold">
                        {reviewingPayment.payment_mode}
                      </div>
                      <div className="font-mono text-[11px] font-bold text-fg break-all">
                        {reviewingPayment.proof_url || reviewingPayment.reference_number || 'No image proof uploaded'}
                      </div>
                      <p className="text-[10px] text-fg-muted">Verify against bank statement / cash vault before posting.</p>
                    </div>
                  )}
                </div>
              </div>

              <form onSubmit={handleSubmitReviewAndVerify} className="space-y-4 text-xs">
                {/* Actual Received / Verified Amount Input */}
                <div className="p-3.5 rounded-xl border border-border bg-surface space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                    <div>
                      <label className="block text-[11px] font-bold text-fg mb-1">
                        Actual Received / Verified Amount (₹) *
                      </label>
                      <input
                        type="number"
                        min={1}
                        step="0.01"
                        required
                        value={reviewVerifiedAmount}
                        onChange={(e) => setReviewVerifiedAmount(e.target.value)}
                        className={`${THEME_CLASSES.input} w-full px-3 py-2 text-sm font-mono font-bold text-success-fg tabular-nums`}
                      />
                    </div>

                    <div className="text-[11px] pt-1">
                      <span className="text-fg-muted block font-medium mb-1">Variance Analysis</span>
                      {!evalResult.hasMismatch ? (
                        <div className="p-2 rounded-lg bg-success-subtle border border-success-border text-success-fg font-semibold">
                          Exact match (₹0 variance). Ready to verify &amp; credit ledger.
                        </div>
                      ) : evalResult.isOverReceipt ? (
                        <div className="p-2 rounded-lg bg-info-subtle border border-info-border text-info-fg font-semibold">
                          Over-Receipt (+₹{evalResult.variance.toLocaleString('en-IN')}): Allowed for immediate verification; reason required.
                        </div>
                      ) : evalResult.requiresAdminApproval ? (
                        <div className="p-2 rounded-lg bg-warning-subtle border border-warning-border text-warning-fg font-semibold">
                          Short Receipt (₹{evalResult.variance.toLocaleString('en-IN')}): Routes to Pending Admin Approval. Ledger stays uncredited until Admin / Sub-Admin approves.
                        </div>
                      ) : (
                        <div className="p-2 rounded-lg bg-warning-subtle border border-warning-border text-warning-fg font-semibold">
                          Short Receipt (₹{evalResult.variance.toLocaleString('en-IN')}): Admin / Sub-Admin authority will credit verified ₹{proposedVerifiedAmt.toLocaleString('en-IN')}.
                        </div>
                      )}
                    </div>
                  </div>

                  {evalResult.hasMismatch && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border">
                      <div>
                        <label className="block text-[11px] font-semibold text-fg mb-1">
                          Mismatch Reason *
                        </label>
                        <select
                          required
                          value={reviewMismatchReason}
                          onChange={(e) => setReviewMismatchReason(e.target.value)}
                          className={`${THEME_CLASSES.select} w-full p-2 text-xs`}
                        >
                          <option value="">-- Select Mismatch Reason --</option>
                          {PAYMENT_MISMATCH_REASONS.map((r) => (
                            <option key={r.value} value={r.label}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-fg mb-1">
                          Verification / Audit Note
                        </label>
                        <input
                          type="text"
                          placeholder="Bank statement ref / shortfall explanation"
                          value={reviewVerificationNote}
                          onChange={(e) => setReviewVerificationNote(e.target.value)}
                          className={`${THEME_CLASSES.input} w-full p-2 text-xs`}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Invoice Split Allocations */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-fg">Optional Invoice Split Allocation</span>
                    <span className={`font-mono font-bold text-[11px] tabular-nums ${isOverAllocated ? 'text-destructive-fg' : 'text-fg-muted'}`}>
                      ₹{totalAllocated.toLocaleString('en-IN')} allocated • {remainingUnallocated >= 0 ? `₹${remainingUnallocated.toLocaleString('en-IN')} advance / unallocated` : `Over by ₹${Math.abs(remainingUnallocated).toLocaleString('en-IN')}`}
                    </span>
                  </div>

                  {(isOverAllocated || hasLineExceedingDue) && (
                    <div className="p-2.5 bg-destructive-subtle border border-destructive-border rounded-xl text-[11px] text-destructive-fg font-semibold">
                      {isOverAllocated
                        ? 'Total allocated exceeds the verified payment amount. Reduce invoice allocations.'
                        : 'One or more allocations exceed the invoice remaining due balance.'}
                    </div>
                  )}

                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {splitAllocations.length === 0 ? (
                      <div className="p-3 bg-muted border border-border rounded-xl text-center text-fg-muted">
                        No open unpaid invoices found for this party. Full verified amount posts as open Customer Account Ledger credit.
                      </div>
                    ) : (
                      splitAllocations.map((alloc, idx) => {
                        const inv = invoices.find((i) => i.id === alloc.invoice_id);
                        if (!inv) return null;
                        const netTotal = getInvoiceNetTotal(inv);
                        const due = Math.max(0, netTotal - (Number(inv.paid_amount) || 0));
                        const exceedsLine = alloc.amount > due + 0.01;

                        return (
                          <div key={inv.id} className="p-2.5 bg-muted border border-border rounded-xl flex items-center justify-between gap-3">
                            <div>
                              <div className="font-mono font-bold text-fg">{inv.invoice_number}</div>
                              <div className="text-[10px] text-fg-muted tabular-nums">
                                Net ₹{netTotal.toLocaleString('en-IN')} | Due ₹{due.toLocaleString('en-IN')}
                              </div>
                            </div>

                            <div className="w-36">
                              <label className="block text-[9px] text-fg-muted mb-0.5">Apply Amount (₹)</label>
                              <input
                                type="number"
                                min={0}
                                max={due}
                                step="0.01"
                                value={alloc.amount}
                                onChange={(e) => {
                                  const val = Math.max(0, Number(e.target.value) || 0);
                                  const copy = [...splitAllocations];
                                  copy[idx] = { ...copy[idx], amount: val };
                                  setSplitAllocations(copy);
                                }}
                                className={`${THEME_CLASSES.input} w-full px-2 py-1 text-xs font-mono font-bold tabular-nums ${exceedsLine ? 'border-destructive-border text-destructive-fg' : 'text-success-fg'}`}
                              />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Append-Only Audit History if present */}
                {Array.isArray(reviewingPayment.verification_audit_log) && reviewingPayment.verification_audit_log.length > 0 && (
                  <div className="p-3 bg-muted border border-border rounded-xl space-y-1.5">
                    <span className="text-[10px] font-bold uppercase text-fg-muted block">Verification Audit Trail</span>
                    <div className="space-y-1 max-h-28 overflow-y-auto text-[11px]">
                      {reviewingPayment.verification_audit_log.map((log) => {
                        const reasonLabel = log.mismatch_reason || log.reason;
                        const logTime = log.created_at || log.timestamp || '';
                        return (
                          <div key={log.id} className="flex items-center justify-between gap-2 text-fg-muted">
                            <span>
                              <strong className="text-fg">{log.actor_name || log.actor_role}</strong> ({log.actor_role}) — {log.action.replace(/_/g, ' ')}
                              {reasonLabel ? ` • ${reasonLabel}` : ''}
                            </span>
                            <span className="font-mono text-[10px] shrink-0">
                              {logTime ? new Date(logTime).toLocaleString('en-IN') : '—'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {reviewModalError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 dark:bg-rose-950/30 dark:border-rose-800 dark:text-rose-200 text-xs font-medium flex items-start gap-2">
                    <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                    <span className="flex-1">{reviewModalError}</span>
                    <button
                      type="button"
                      onClick={() => setReviewModalError(null)}
                      className="text-rose-700 dark:text-rose-300 font-bold opacity-80 hover:opacity-100 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                <div className="pt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setReviewModalError(null);
                      setReviewingPayment(null);
                    }}
                    className={`${THEME_CLASSES.buttonSecondary} px-4 py-2`}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingReview || isOverAllocated || hasLineExceedingDue}
                    className={`${
                      evalResult.requiresAdminApproval ? THEME_CLASSES.buttonPrimary : THEME_CLASSES.buttonSuccess
                    } px-5 py-2 disabled:opacity-50 disabled:cursor-not-allowed`}
                  >
                    {isSubmittingReview
                      ? 'Saving...'
                      : evalResult.requiresAdminApproval
                        ? 'Submit Short Receipt for Admin Approval'
                        : reviewingPayment.status === 'PENDING_ADMIN_APPROVAL' && isCreditNoteApprover
                          ? `Approve & Verify (₹${proposedVerifiedAmt.toLocaleString('en-IN')})`
                          : `Confirm & Verify Payment (₹${proposedVerifiedAmt.toLocaleString('en-IN')})`}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL 2B: REJECT SHORT RECEIPT DISCREPANCY (ADMIN / SUB-ADMIN) */}
      {rejectingShortReceiptPayment && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-md p-6 text-fg space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h3 className="text-base font-bold text-destructive-fg flex items-center gap-2">
                <XCircle size={18} /> Reject Short-Receipt Adjustment
              </h3>
              <button
                type="button"
                onClick={() => setRejectingShortReceiptPayment(null)}
                className="text-fg-muted hover:text-fg font-bold text-xs cursor-pointer"
              >
                ✕ Close
              </button>
            </div>

            <form onSubmit={handleConfirmRejectShortReceipt} className="space-y-3 text-xs">
              <p className="text-fg-muted">
                Reject short-receipt request on <strong className="font-mono text-fg">{rejectingShortReceiptPayment.payment_number}</strong> (Submitted ₹{(Number(rejectingShortReceiptPayment.submitted_amount ?? rejectingShortReceiptPayment.amount) || 0).toLocaleString('en-IN')}, Proposed ₹{(Number(rejectingShortReceiptPayment.verified_amount ?? rejectingShortReceiptPayment.amount) || 0).toLocaleString('en-IN')}). Payment will be marked FLAGGED without crediting Customer Account Ledger.
              </p>
              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-medium">Rejection Reason *</label>
                <textarea
                  rows={3}
                  required
                  placeholder="Specify reason for rejecting short receipt claim..."
                  value={shortReceiptRejectReason}
                  onChange={(e) => setShortReceiptRejectReason(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full p-2.5 text-xs`}
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectingShortReceiptPayment(null)}
                  className={`${THEME_CLASSES.buttonSecondary} px-4 py-2`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`${THEME_CLASSES.buttonDestructiveSolid} px-5 py-2`}
                >
                  Confirm Reject &amp; Flag
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: FLAG MISMATCH */}
      {flaggingPayment && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-md p-6 text-fg space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h3 className="text-base font-bold text-destructive-fg flex items-center gap-2">
                <AlertOctagon size={18} /> Flag Payment Mismatch
              </h3>
              <button onClick={() => setFlaggingPayment(null)} className="text-fg-muted hover:text-fg font-bold text-xs cursor-pointer">
                ✕ Close
              </button>
            </div>

            <form onSubmit={handleConfirmFlag} className="space-y-3 text-xs">
              <p className="text-fg-muted">
                Flag payment <span className="font-mono font-bold text-fg">{flaggingPayment.payment_number}</span> (₹{flaggingPayment.amount.toLocaleString('en-IN')}) for clarification or escalation.
              </p>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-medium">Mismatch Reason / Clarification Required</label>
                <textarea
                  rows={3}
                  required
                  placeholder="e.g. Screenshot amount ₹14,500 does not match bank credit statement ₹12,500."
                  value={flagReasonInput}
                  onChange={(e) => setFlagReasonInput(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full p-2.5 text-xs`}
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFlaggingPayment(null)}
                  className={`${THEME_CLASSES.buttonSecondary} px-4 py-2`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`${THEME_CLASSES.buttonDestructiveSolid} px-5 py-2`}
                >
                  Flag Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: PROOF / SCREENSHOT INSPECTOR */}
      {selectedPaymentForProof && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-md p-6 text-fg space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h3 className="text-sm font-bold text-fg flex items-center gap-2">
                <QrCode size={16} className="text-brand-fg" /> Payment Proof Inspector
              </h3>
              <button onClick={() => setSelectedPaymentForProof(null)} className="text-fg-muted hover:text-fg font-bold text-xs cursor-pointer">
                ✕ Close
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 bg-muted border border-border rounded-xl space-y-1">
                <div className="flex justify-between"><span className="text-fg-muted">Payer Store:</span> <span className="font-bold text-fg">{selectedPaymentForProof.retailer_name}</span></div>
                <div className="flex justify-between"><span className="text-fg-muted">Amount:</span> <span className="font-mono font-bold text-success-fg tabular-nums">₹{selectedPaymentForProof.amount.toLocaleString('en-IN')}</span></div>
                <div className="flex justify-between"><span className="text-fg-muted">Reference:</span> <span className="font-mono text-info-fg">{selectedPaymentForProof.reference_number}</span></div>
                <div className="flex justify-between"><span className="text-fg-muted">Submitted By:</span> <span className="text-fg">{selectedPaymentForProof.collector_name || 'Agent'}</span></div>
              </div>

              {/* Attached Digital Payment Proof Box */}
              <div className="bg-muted border border-dashed border-brand-border rounded-xl p-4 text-center space-y-2">
                {isSafeProofImageUrl(selectedPaymentForProof.proof_url) && !proofImgError ? (
                  <div className="space-y-2">
                    <img
                      src={selectedPaymentForProof.proof_url!}
                      alt={`Payment proof for ${selectedPaymentForProof.payment_number}`}
                      className="max-h-72 mx-auto rounded-lg border border-border object-contain bg-surface"
                      onError={() => setProofImgError(true)}
                    />
                    {selectedPaymentForProof.proof_url!.trim().startsWith('http') && (
                      <div className="text-[10px] text-fg-muted break-all font-mono">
                        {selectedPaymentForProof.proof_url}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="w-12 h-12 rounded-xl bg-brand-subtle text-brand-fg border border-brand-border mx-auto flex items-center justify-center font-bold">
                      {selectedPaymentForProof.payment_mode}
                    </div>
                    <div className="font-mono text-xs font-bold text-brand-fg break-all">
                      {selectedPaymentForProof.proof_url || selectedPaymentForProof.reference_number || 'No image proof attached'}
                    </div>
                    <p className="text-[10px] text-fg-muted">
                      {proofImgError
                        ? 'Preview image failed to load; showing submitted payment proof reference.'
                        : 'Digital payment receipt reference submitted by field collector.'}
                    </p>
                  </>
                )}
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  onClick={() => setSelectedPaymentForProof(null)}
                  className={`${THEME_CLASSES.buttonSecondary} px-4 py-2 font-bold`}
                >
                  Close Inspection
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: UNIFIED CHRONOLOGICAL PARTY LEDGER STATEMENT */}
      {selectedPartyForLedger && (() => {
        const liveParty =
          partyCreditRecords.find(
            (p) => p.id === selectedPartyForLedger.id && p.partyKind === selectedPartyForLedger.partyKind
          ) || selectedPartyForLedger;
        const matchIdSet = new Set(liveParty.matchIds);

        const matchesParty = (entityId?: string | null) =>
          Boolean(entityId && matchIdSet.has(entityId));

        const isWithinLedgerDates = (rawDate?: string | null) => {
          if (!ledgerDateFrom && !ledgerDateTo) return true;
          if (!rawDate) return false;
          const ymd = getISTDateString(rawDate);
          if (ledgerDateFrom && ymd < ledgerDateFrom) return false;
          if (ledgerDateTo && ymd > ledgerDateTo) return false;
          return true;
        };

        const matchesOrderDispatchFilters = (ord?: typeof orders[number] | null) => {
          if (!ledgerDispatchDateFilter && ledgerDispatchStatusFilter === 'ALL') return true;
          if (!ord) return false;
          if (ledgerDispatchDateFilter) {
            const effDispatchDate = getOrderEffectiveDispatchDate(ord);
            if (effDispatchDate !== ledgerDispatchDateFilter) return false;
          }
          if (ledgerDispatchStatusFilter === 'CANCELLED') return ord.status === 'CANCELLED';
          if (ledgerDispatchStatusFilter === 'PENDING_CONFIRMATION') {
            return ['PENDING_VERIFICATION', 'VERIFIED', 'VERIFIED_BY_BILLING', 'PUNCHED', 'FLAGGED', 'CLEARED'].includes(ord.status);
          }
          if (ledgerDispatchStatusFilter === 'QUEUED_FOR_DISPATCH') {
            return (
              !isOrderAlreadyDispatched(ord) &&
              ['CONFIRMED', 'PUNCHED_TO_PRINCIPAL', 'APPROVED', 'INVOICED'].includes(ord.status)
            );
          }
          if (ledgerDispatchStatusFilter === 'DISPATCHED') {
            return isOrderAlreadyDispatched(ord);
          }
          if (ledgerDispatchStatusFilter === 'INVOICED') {
            return ord.status === 'INVOICED' || Boolean(ord.invoiced_at);
          }
          return true;
        };

        const normalizeOrderKey = (raw?: string | null) =>
          (raw || '').trim().replace(/^#/, '').replace(/^ord_/, '');

        const ordersById = new Map((orders || []).map((o) => [o.id, o]));
        const partyOrdersAll = orders.filter(
          (o) =>
            matchesParty(o.retailer_id) ||
            (liveParty.role === 'DISTRIBUTOR' &&
              o.created_by_user_id === liveParty.linkedUserId &&
              (o.channel === 'DISTRIBUTOR' || o.order_source_role === 'DISTRIBUTOR')) ||
            (liveParty.role === 'COMMISSION_AGENT' &&
              o.order_source_role !== 'SALES_EXECUTIVE' &&
              (matchesParty(o.commission_agent_id) ||
                matchesParty(o.party_id) ||
                (o.created_by_user_id === liveParty.linkedUserId &&
                  (o.order_source_role === 'COMMISSION_AGENT' || Boolean(o.commission_agent_id) || !o.retailer_id))))
        );

        const findOrderForRef = (orderId?: string | null, orderNumber?: string | null) => {
          const cleanId = normalizeOrderKey(orderId);
          const cleanNum = normalizeOrderKey(orderNumber);
          return (
            partyOrdersAll.find(
              (o) =>
                (orderId && o.id === orderId) ||
                (cleanId && normalizeOrderKey(o.id) === cleanId) ||
                (cleanNum && normalizeOrderKey(o.order_number) === cleanNum)
            ) || null
          );
        };

        type UnifiedStatementRow = {
          id: string;
          rawDate: string;
          dateDisplay: string;
          sortTime: number;
          eventType: string;
          refNumber: string;
          notes: string;
          debit: number;
          credit: number;
          runningBalance: number;
          linkedOrder: typeof orders[number] | null;
          badgeClass: string;
          statusLabel: string;
        };

        const rawLedgerForParty = (partyLedger || []).filter((le) => matchesParty(le.party_id));
        // Deduplicate mobile DEBIT ('led_ord_*') vs canonical ORDER_DEBIT ('pl_ord_debit_*') for the same order
        const canonicalOrderKeys = new Set<string>();
        rawLedgerForParty.forEach((le) => {
          if (le.entry_type === 'ORDER_DEBIT') {
            if (le.order_id) canonicalOrderKeys.add(normalizeOrderKey(le.order_id));
            if (le.order_number) canonicalOrderKeys.add(normalizeOrderKey(le.order_number));
          }
        });

        const coveredOrderKeys = new Set<string>();
        const coveredPaymentIds = new Set<string>();
        const coveredCreditNotes = new Set<string>();

        const statementRows: UnifiedStatementRow[] = [];

        rawLedgerForParty.forEach((le) => {
          const ordKey = normalizeOrderKey(le.order_id || le.order_number);
          if ((le.entry_type as string) === 'DEBIT' && ordKey && canonicalOrderKeys.has(ordKey)) {
            return;
          }
          if (le.order_id) coveredOrderKeys.add(normalizeOrderKey(le.order_id));
          if (le.order_number) coveredOrderKeys.add(normalizeOrderKey(le.order_number));
          const linkedPayment = le.payment_id ? payments.find((p) => p.id === le.payment_id) : undefined;
          if (le.payment_id) coveredPaymentIds.add(le.payment_id);
          if (linkedPayment?.payment_number) coveredPaymentIds.add(linkedPayment.payment_number);
          if (le.entry_type === 'CREDIT_NOTE_DISCOUNT') {
            if (le.invoice_id) coveredCreditNotes.add(le.invoice_id);
            if (le.credit_note_number) coveredCreditNotes.add(le.credit_note_number);
          }

          const linkedOrder = findOrderForRef(le.order_id, le.order_number);
          const rawDate =
            le.created_at ||
            linkedPayment?.verified_at ||
            linkedPayment?.created_at ||
            linkedPayment?.payment_date ||
            linkedOrder?.created_at ||
            linkedOrder?.order_date ||
            '';
          const debit = Number(le.debit_amount) || 0;
          const credit = Number(le.credit_amount) || 0;
          const badgeClass =
            le.entry_type === 'ORDER_CANCELLATION_REVERSAL' || le.entry_type === 'PAYMENT_CREDIT'
              ? THEME_CLASSES.badgeSuccess
              : le.entry_type === 'CREDIT_NOTE_DISCOUNT'
                ? THEME_CLASSES.badgeBrand
                : le.entry_type === 'ORDER_AMEND_ADJUSTMENT'
                  ? THEME_CLASSES.badgePending
                  : THEME_CLASSES.badgeAlert;

          const cleanDescription = formatCleanLedgerDescription({
            entryType: le.entry_type,
            orderNumber: le.order_number || linkedOrder?.order_number,
            invoiceNumber: le.invoice_number,
            creditNoteNumber: le.credit_note_number,
            paymentMode: linkedPayment?.payment_mode,
            referenceNumber: linkedPayment?.reference_number || linkedPayment?.utr_number,
            submittedAmount: linkedPayment?.submitted_amount ?? linkedPayment?.amount,
            verifiedAmount: linkedPayment?.verified_amount,
            rawNotes: le.notes,
          });

          statementRows.push({
            id: `pl_${le.id}`,
            rawDate,
            dateDisplay: formatBestISTDateTime([
              le.created_at,
              linkedPayment?.verified_at,
              linkedPayment?.created_at,
              linkedPayment?.payment_date,
              linkedOrder?.created_at,
              linkedOrder?.order_date,
            ]),
            sortTime: parseTimestampMs(rawDate),
            eventType: le.entry_type,
            refNumber: le.order_number || linkedPayment?.payment_number || le.invoice_number || le.credit_note_number || 'LEDGER',
            notes: cleanDescription,
            debit,
            credit,
            runningBalance: 0,
            linkedOrder,
            badgeClass,
            statusLabel: linkedOrder ? formatHumanStatus(linkedOrder.status) : formatHumanStatus(le.entry_type),
          });
        });

        // Add any active Orders not yet written into party_ledger
        partyOrdersAll.forEach((ord) => {
          const idKey = normalizeOrderKey(ord.id);
          const numKey = normalizeOrderKey(ord.order_number);
          if ((idKey && coveredOrderKeys.has(idKey)) || (numKey && coveredOrderKeys.has(numKey))) {
            return;
          }
          if (idKey) coveredOrderKeys.add(idKey);
          if (numKey) coveredOrderKeys.add(numKey);

          const isCancelled = ord.status === 'CANCELLED';
          const amt = Number(ord.total_amount) || 0;
          const ordTimestamp = ord.created_at || ord.order_date || '';
          statementRows.push({
            id: `ord_stmt_${ord.id}`,
            rawDate: ordTimestamp,
            dateDisplay: formatBestISTDateTime([ord.created_at, ord.order_date]),
            sortTime: parseTimestampMs(ordTimestamp),
            eventType: isCancelled ? 'ORDER_CANCELLED' : 'ORDER_DEBIT',
            refNumber: ord.order_number,
            notes: formatCleanLedgerDescription({
              entryType: isCancelled ? 'ORDER_CANCELLED' : 'ORDER_DEBIT',
              orderNumber: ord.order_number,
            }),
            debit: isCancelled ? 0 : amt,
            credit: 0,
            runningBalance: 0,
            linkedOrder: ord,
            badgeClass: isCancelled ? THEME_CLASSES.badgeNeutral : THEME_CLASSES.badgeAlert,
            statusLabel: formatHumanStatus(ord.status),
          });
        });

        // Add standalone Invoices (with no backing order) or un-posted approved Credit Notes
        const openAndAllInvoices = invoices.filter((i) =>
          doesInvoiceBelongToPartySet({
            invoice: i,
            matchIdSet,
            partyRole: liveParty.role,
            ordersById,
          })
        );
        openAndAllInvoices.forEach((inv) => {
          const orderCovered =
            (inv.order_id && coveredOrderKeys.has(normalizeOrderKey(inv.order_id))) ||
            (inv.order_id && partyOrdersAll.some((o) => o.id === inv.order_id));

          if (!orderCovered) {
            const netAmt = getInvoiceNetTotal(inv);
            const invTimestamp = inv.verified_at || inv.invoice_date || '';
            statementRows.push({
              id: `inv_stmt_${inv.id}`,
              rawDate: invTimestamp,
              dateDisplay: formatBestISTDateTime([inv.verified_at, inv.invoice_date]),
              sortTime: parseTimestampMs(invTimestamp),
              eventType: 'INVOICE_DEBIT',
              refNumber: inv.invoice_number,
              notes: formatCleanLedgerDescription({
                entryType: 'INVOICE_DEBIT',
                invoiceNumber: inv.invoice_number,
              }),
              debit: inv.gross_amount ?? netAmt,
              credit: 0,
              runningBalance: 0,
              linkedOrder: null,
              badgeClass: THEME_CLASSES.badgeAlert,
              statusLabel: formatHumanStatus(inv.status),
            });
          }

          if (
            inv.is_credit_note_discount &&
            (Number(inv.credit_note_discount_amount) || 0) > 0 &&
            !coveredCreditNotes.has(inv.id) &&
            !(inv.credit_note_number && coveredCreditNotes.has(inv.credit_note_number))
          ) {
            const cnAmt = Number(inv.credit_note_discount_amount) || 0;
            const cnTimestamp = inv.verified_at || inv.invoice_date || '';
            statementRows.push({
              id: `cn_stmt_${inv.id}`,
              rawDate: cnTimestamp,
              dateDisplay: formatBestISTDateTime([inv.verified_at, inv.invoice_date]),
              sortTime: parseTimestampMs(cnTimestamp),
              eventType: 'CREDIT_NOTE_DISCOUNT',
              refNumber: inv.credit_note_number || inv.invoice_number,
              notes: formatCleanLedgerDescription({
                entryType: 'CREDIT_NOTE_DISCOUNT',
                creditNoteNumber: inv.credit_note_number,
                invoiceNumber: inv.invoice_number,
                reason: inv.credit_note_reason,
              }),
              debit: 0,
              credit: cnAmt,
              runningBalance: 0,
              linkedOrder: findOrderForRef(inv.order_id, null),
              badgeClass: THEME_CLASSES.badgeBrand,
              statusLabel: 'Approved CN',
            });
          }
        });

        // Add Verified Payments not yet represented in party_ledger
        payments
          .filter(
            (p) =>
              p.status === 'VERIFIED' &&
              p.payment_purpose !== 'SALES_REP_REMITTANCE' &&
              matchesParty(p.retailer_id)
          )
          .forEach((pay) => {
            if (coveredPaymentIds.has(pay.id) || (pay.payment_number && coveredPaymentIds.has(pay.payment_number))) {
              return;
            }
            const rawDate = pay.verified_at || pay.created_at || pay.payment_date || '';
            const submittedAmt = Number(pay.submitted_amount ?? pay.amount ?? 0);
            const verifiedAmt = pay.verified_amount != null ? Number(pay.verified_amount) : Number(pay.amount || 0);
            statementRows.push({
              id: `pay_stmt_${pay.id}`,
              rawDate,
              dateDisplay: formatBestISTDateTime([pay.verified_at, pay.created_at, pay.payment_date]),
              sortTime: parseTimestampMs(rawDate),
              eventType: 'PAYMENT_CREDIT',
              refNumber: pay.payment_number,
              notes: formatCleanPaymentDescription({
                paymentMode: pay.payment_mode,
                referenceNumber: pay.reference_number || pay.utr_number,
                submittedAmount: pay.submitted_amount != null ? submittedAmt : undefined,
                verifiedAmount: verifiedAmt,
              }),
              debit: 0,
              credit: verifiedAmt,
              runningBalance: 0,
              linkedOrder: null,
              badgeClass: THEME_CLASSES.badgeSuccess,
              statusLabel: 'Verified',
            });
          });

        // Step 1: Sort strictly oldest -> newest to compute accurate signed Running Balance
        statementRows.sort((a, b) => {
          if (a.sortTime !== b.sortTime) return a.sortTime - b.sortTime;
          if (a.debit !== b.debit) return b.debit - a.debit;
          return a.id.localeCompare(b.id);
        });

        let running = 0;
        statementRows.forEach((row) => {
          running = Math.round((running + row.debit - row.credit) * 100) / 100;
          row.runningBalance = running;
        });

        // Step 2: Filter, then display strictly newest on top (top row's balance matches closing balance)
        const filteredStatementRows = statementRows
          .filter((row) => {
            if (!isWithinLedgerDates(row.rawDate)) return false;
            if (ledgerDispatchDateFilter || ledgerDispatchStatusFilter !== 'ALL') {
              return matchesOrderDispatchFilters(row.linkedOrder);
            }
            return true;
          })
          .reverse();

        return (
          <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
            <div className={`${THEME_CLASSES.modalPanel} w-full max-w-5xl p-6 text-fg space-y-4 my-6 max-h-[90vh] overflow-y-auto`}>
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <div>
                  <span className="text-[10px] font-mono text-brand-fg uppercase font-bold">
                    Single-Source Chronological Party Ledger ({liveParty.categoryLabel})
                  </span>
                  <h3 className="text-base font-bold text-fg">
                    Statement of Account: {liveParty.name} ({liveParty.code})
                  </h3>
                </div>
                <button onClick={() => setSelectedPartyForLedger(null)} className="text-fg-muted hover:text-fg font-bold text-xs cursor-pointer">
                  ✕ Close
                </button>
              </div>

              {/* Account Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-3 bg-muted border border-border rounded-xl text-xs text-center font-mono">
                <div>
                  <span className="text-fg-muted text-[10px] block font-sans">Credit Limit</span>
                  <span className="font-bold text-fg text-sm tabular-nums">₹{liveParty.credit_limit.toLocaleString('en-IN')}</span>
                </div>
                <div>
                  <span className="text-fg-muted text-[10px] block font-sans">
                    {liveParty.total_liability < 0 ? 'Advance Credit' : 'Total Liability (Utilized)'}
                  </span>
                  <span className={`font-bold text-sm tabular-nums ${liveParty.total_liability < 0 ? 'text-success-fg' : 'text-warning-fg'}`}>
                    {liveParty.total_liability < 0
                      ? `₹${Math.abs(liveParty.total_liability).toLocaleString('en-IN')} Cr`
                      : `₹${liveParty.total_liability.toLocaleString('en-IN')}`}
                  </span>
                </div>
                <div>
                  <span className="text-fg-muted text-[10px] block font-sans">Remaining Credit</span>
                  <span className="font-bold text-success-fg text-sm tabular-nums">₹{liveParty.remaining_credit.toLocaleString('en-IN')}</span>
                </div>
                <div>
                  <span className="text-fg-muted text-[10px] block font-sans">Fund Shortage</span>
                  <span className={`font-bold text-sm tabular-nums ${liveParty.fund_shortage > 0 ? 'text-destructive-fg' : 'text-fg-muted'}`}>
                    ₹{liveParty.fund_shortage.toLocaleString('en-IN')}
                  </span>
                </div>
                <div>
                  <span className="text-fg-muted text-[10px] block font-sans">Credit Gate</span>
                  <span className={`font-bold text-xs ${liveParty.is_credit_blocked ? 'text-destructive-fg' : 'text-success-fg'}`}>
                    {liveParty.is_credit_blocked ? 'OVER-LIMIT HOLD' : liveParty.total_liability < 0 ? 'ADVANCE CREDIT' : 'ACTIVE'}
                  </span>
                </div>
              </div>

              {/* Formula Breakdown Banner */}
              <div className="px-3 py-2 rounded-xl bg-muted border border-border text-[11px] font-mono flex flex-wrap items-center justify-between gap-2 text-fg-muted tabular-nums">
                <span>
                  Non-Cancelled Orders: <strong className="text-destructive-fg">₹{liveParty.non_cancelled_orders_total.toLocaleString('en-IN')}</strong>
                </span>
                <span>
                  Verified Payments: <strong className="text-success-fg">-₹{liveParty.verified_payments_total.toLocaleString('en-IN')}</strong>
                </span>
                <span>
                  Approved Credit Notes: <strong className="text-brand-fg">-₹{liveParty.credit_note_discounts_total.toLocaleString('en-IN')}</strong>
                </span>
              </div>

              {/* Unified Chronological Statement */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-fg text-xs block">
                    Chronological Statement ({filteredStatementRows.length} {filteredStatementRows.length === 1 ? 'entry' : 'entries'})
                  </span>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <div className="flex items-center gap-1">
                      <Calendar size={12} className="text-brand-fg" />
                      <span className="text-fg-muted">From:</span>
                      <input
                        type="date"
                        value={ledgerDateFrom}
                        onChange={(e) => setLedgerDateFrom(e.target.value)}
                        className={`${THEME_CLASSES.input} px-2 py-1 text-[11px] font-mono`}
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-fg-muted">To:</span>
                      <input
                        type="date"
                        value={ledgerDateTo}
                        onChange={(e) => setLedgerDateTo(e.target.value)}
                        className={`${THEME_CLASSES.input} px-2 py-1 text-[11px] font-mono`}
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-fg-muted">Dispatch Batch:</span>
                      <input
                        type="date"
                        value={ledgerDispatchDateFilter}
                        onChange={(e) => setLedgerDispatchDateFilter(e.target.value)}
                        className={`${THEME_CLASSES.input} px-2 py-1 text-[11px] font-mono`}
                      />
                    </div>
                    <select
                      value={ledgerDispatchStatusFilter}
                      onChange={(e) => setLedgerDispatchStatusFilter(e.target.value as any)}
                      className={`${THEME_CLASSES.select} px-2 py-1 text-[11px]`}
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="PENDING_CONFIRMATION">Pre-Confirmation</option>
                      <option value="QUEUED_FOR_DISPATCH">Queued for Dispatch</option>
                      <option value="DISPATCHED">Dispatched / Delivered</option>
                      <option value="INVOICED">Invoiced</option>
                      <option value="CANCELLED">Cancelled</option>
                    </select>
                    {(ledgerDateFrom || ledgerDateTo || ledgerDispatchDateFilter || ledgerDispatchStatusFilter !== 'ALL') && (
                      <button
                        type="button"
                        onClick={() => {
                          setLedgerDateFrom('');
                          setLedgerDateTo('');
                          setLedgerDispatchDateFilter('');
                          setLedgerDispatchStatusFilter('ALL');
                        }}
                        className={`${THEME_CLASSES.buttonSecondary} px-2 py-1 text-[11px]`}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>

                <div className={`${THEME_CLASSES.tableWrapper} overflow-x-auto text-xs`}>
                  <table className="w-full text-left">
                    <thead>
                      <tr className={THEME_CLASSES.tableHeadRow}>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Event Type</th>
                        <th className="py-2.5 px-3">Doc / Ref #</th>
                        <th className="py-2.5 px-3">Particulars / Dispatch</th>
                        <th className="py-2.5 px-3 text-right">Debit (+)</th>
                        <th className="py-2.5 px-3 text-right">Credit (-)</th>
                        <th className="py-2.5 px-3 text-right">Running Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border font-mono text-[11px] text-fg">
                      {filteredStatementRows.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-fg-muted font-sans">
                            No statement entries match the selected filters for {liveParty.name}.
                          </td>
                        </tr>
                      ) : (
                        filteredStatementRows.map((row) => (
                          <tr
                            key={row.id}
                            className={`${THEME_CLASSES.tableRow} ${row.eventType === 'PAYMENT_CREDIT' ? 'bg-success-subtle/20' : row.eventType === 'ORDER_CANCELLED' ? 'opacity-70' : ''}`}
                          >
                            <td className="py-2 px-3 text-fg-muted whitespace-nowrap tabular-nums">{row.dateDisplay}</td>
                            <td className="py-2 px-3 font-sans">
                              <span className={row.badgeClass}>{formatHumanStatus(row.eventType)}</span>
                            </td>
                            <td className="py-2 px-3 font-bold text-fg whitespace-nowrap">{row.refNumber}</td>
                            <td className="py-2 px-3 font-sans text-fg max-w-xs">
                              <div className="truncate" title={row.notes}>{row.notes || row.statusLabel}</div>
                              {row.linkedOrder && row.linkedOrder.status !== 'CANCELLED' && (
                                <div className="text-[10px] text-fg-muted font-mono tabular-nums">
                                  {formatHumanStatus(row.linkedOrder.status)}
                                  {row.linkedOrder.dispatched_at
                                    ? ` · Dispatched ${formatISTDateTime(row.linkedOrder.dispatched_at)}`
                                    : ['CONFIRMED', 'PUNCHED_TO_PRINCIPAL', 'APPROVED', 'DISPATCHED', 'INVOICED', 'DELIVERED'].includes(row.linkedOrder.status)
                                      ? ` · Batch ${formatISTDateOnly(getOrderEffectiveDispatchDate(row.linkedOrder))}`
                                      : ''}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right text-destructive-fg font-bold tabular-nums whitespace-nowrap">
                              {row.debit > 0 ? `+₹${row.debit.toLocaleString('en-IN')}` : '-'}
                            </td>
                            <td className="py-2 px-3 text-right text-success-fg font-bold tabular-nums whitespace-nowrap">
                              {row.credit > 0 ? `-₹${row.credit.toLocaleString('en-IN')}` : '-'}
                            </td>
                            <td className={`py-2 px-3 text-right font-bold tabular-nums whitespace-nowrap ${row.runningBalance < 0 ? 'text-success-fg' : 'text-fg'}`}>
                              {row.runningBalance < 0
                                ? `₹${Math.abs(row.runningBalance).toLocaleString('en-IN')} Cr`
                                : `₹${row.runningBalance.toLocaleString('en-IN')}`}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  onClick={() => setSelectedPartyForLedger(null)}
                  className={`${THEME_CLASSES.buttonSecondary} px-4 py-2 font-bold text-xs`}
                >
                  Close Statement
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL 6: ADJUST PARTY CREDIT LIMIT (FIRESTORE SYNCED) */}
      {adjustingParty && canManageCreditLimitsAndParties && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-md p-6 text-fg space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <span className="text-[10px] font-mono text-success-fg uppercase font-bold">
                  Cloud Firestore Credit Control
                </span>
                <h3 className="text-base font-bold text-fg">Adjust Credit Limit</h3>
              </div>
              <button
                type="button"
                onClick={() => setAdjustingParty(null)}
                className="text-fg-muted hover:text-fg font-bold text-xs cursor-pointer"
              >
                ✕ Close
              </button>
            </div>

            <form onSubmit={handleConfirmAdjustLimit} className="space-y-4 text-xs">
              <div className="p-3 bg-muted border border-border rounded-xl space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-fg text-sm">{adjustingParty.name}</span>
                  <span className={`${THEME_CLASSES.badgeInfo} uppercase`}>
                    {adjustingParty.categoryLabel}
                  </span>
                </div>
                <div className="flex justify-between text-fg-muted">
                  <span>Current Limit:</span>
                  <span className="font-mono font-bold text-fg tabular-nums">₹{adjustingParty.credit_limit.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between text-fg-muted">
                  <span>Current Outstanding:</span>
                  <span className="font-mono font-bold text-warning-fg tabular-nums">₹{adjustingParty.current_outstanding.toLocaleString('en-IN')}</span>
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                  New Approved Credit Limit (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step={500}
                  required
                  value={adjustLimitInput}
                  onChange={(e) => setAdjustLimitInput(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full px-3 py-2 text-sm font-mono font-bold text-success-fg tabular-nums`}
                />
                <p className="text-[10px] text-fg-muted mt-1">
                  Updates immediately in Cloud Firestore and syncs live to the Mobile App.
                </p>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustingParty(null)}
                  className={`${THEME_CLASSES.buttonSecondary} px-4 py-2`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingCreditLimit}
                  className={`${THEME_CLASSES.buttonSuccess} px-5 py-2 disabled:opacity-60`}
                >
                  {isSavingCreditLimit ? 'Saving to Firestore...' : 'Save Credit Limit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 7: CONFIRM REMOVE PARTY FROM CREDIT GATE */}
      {removingParty && canManageCreditLimitsAndParties && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} border-destructive-border w-full max-w-md p-6 text-fg space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h3 className="text-base font-bold text-destructive-fg flex items-center gap-2">
                <Trash2 size={18} /> Remove Party from Credit Gate
              </h3>
              <button
                type="button"
                onClick={() => setRemovingParty(null)}
                className="text-fg-muted hover:text-fg font-bold text-xs cursor-pointer"
              >
                ✕ Close
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <p className="text-fg-muted leading-relaxed">
                Are you sure you want to remove <strong className="text-fg">{removingParty.name}</strong> ({removingParty.categoryLabel}) from the active Party Ledger &amp; Credit Gate?
              </p>

              <div className="p-3 bg-muted border border-border rounded-xl space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-fg-muted">Credit Limit:</span>
                  <span className="font-mono text-fg tabular-nums">₹{removingParty.credit_limit.toLocaleString('en-IN')}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-fg-muted">Current Outstanding:</span>
                  <span className="font-mono font-bold text-warning-fg tabular-nums">₹{removingParty.current_outstanding.toLocaleString('en-IN')}</span>
                </div>
              </div>

              <p className="text-[11px] text-fg-muted">
                {removingParty.partyKind === 'USER'
                  ? 'This disables active credit tracking on their Cloud Firestore profile.'
                  : 'This permanently deletes the party record from Cloud Firestore.'}
              </p>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRemovingParty(null)}
                  className={`${THEME_CLASSES.buttonSecondary} px-4 py-2`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isRemovingParty}
                  onClick={handleConfirmRemoveParty}
                  className={`${THEME_CLASSES.buttonDestructiveSolid} px-5 py-2 disabled:opacity-60`}
                >
                  {isRemovingParty ? 'Removing from Firestore...' : 'Confirm Remove'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 9: SALES REP REMITTANCE STATEMENT */}
      {selectedRepForLedger && (() => {
        const liveRepSummary =
          salesRepSummaries.find((r) => r.rep.id === selectedRepForLedger.rep.id) ||
          selectedRepForLedger;
        const repEntries = sortNewestFirst(
          (salesRepRemittanceLedger || []).filter((e) => e.sales_rep_id === liveRepSummary.rep.id)
        );

        return (
          <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
            <div className={`${THEME_CLASSES.modalPanel} w-full max-w-3xl p-6 text-fg space-y-4 my-6 max-h-[90vh] overflow-y-auto`}>
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <div>
                  <span className="text-[10px] font-mono text-info-fg uppercase font-bold">
                    Employee Remittance Account
                  </span>
                  <h3 className="text-base font-bold text-fg flex items-center gap-2">
                    <span>Remittance Statement: {liveRepSummary.rep.name}</span>
                    <span className={THEME_CLASSES.badgeBrand}>{resolveDisplayUserCode(liveRepSummary.rep)}</span>
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedRepForLedger(null)}
                  className="text-fg-muted hover:text-fg font-bold text-xs cursor-pointer"
                >
                  ✕ Close
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 bg-muted border border-border rounded-xl text-xs font-mono text-center">
                <div>
                  <span className="text-fg-muted text-[10px] block font-sans">Stock Picked Up</span>
                  <span className="font-bold text-destructive-fg text-sm tabular-nums">
                    ₹{liveRepSummary.totalDispatchedStockValue.toLocaleString('en-IN')}
                  </span>
                </div>
                <div>
                  <span className="text-fg-muted text-[10px] block font-sans">Verified Remitted</span>
                  <span className="font-bold text-success-fg text-sm tabular-nums">
                    ₹{liveRepSummary.totalVerifiedRemitted.toLocaleString('en-IN')}
                  </span>
                </div>
                <div>
                  <span className="text-fg-muted text-[10px] block font-sans">Awaiting Check</span>
                  <span className="font-bold text-info-fg text-sm tabular-nums">
                    ₹{liveRepSummary.pendingVerificationRemittance.toLocaleString('en-IN')}
                  </span>
                </div>
                <div>
                  <span className="text-fg-muted text-[10px] block font-sans">Live Pending Balance</span>
                  <span className="font-bold text-warning-fg text-sm tabular-nums">
                    ₹{liveRepSummary.pendingRemittance.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>

              <div className={`${THEME_CLASSES.tableWrapper} text-xs`}>
                <table className="w-full text-left">
                  <thead>
                    <tr className={THEME_CLASSES.tableHeadRow}>
                      <th className="py-2 px-3">Timestamp</th>
                      <th className="py-2 px-3">Entry Type</th>
                      <th className="py-2 px-3">Ref / Notes</th>
                      <th className="py-2 px-3 text-right">Stock Debit (+)</th>
                      <th className="py-2 px-3 text-right">Remit Credit (-)</th>
                      <th className="py-2 px-3 text-right">Running Owed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border font-mono text-[11px] text-fg">
                    {repEntries.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-fg-muted font-sans">
                          No remittance ledger entries recorded yet for this Sales Executive.
                        </td>
                      </tr>
                    ) : (
                      repEntries.map((entry) => (
                        <tr key={entry.id} className={THEME_CLASSES.tableRow}>
                          <td className="py-2 px-3 text-fg-muted whitespace-nowrap tabular-nums">
                            {formatISTDateTime(entry.created_at)}
                          </td>
                          <td className="py-2 px-3 font-sans">
                            <span
                              className={
                                entry.entry_type === 'REMITTANCE_VERIFIED_CREDIT'
                                  ? THEME_CLASSES.badgeSuccess
                                  : THEME_CLASSES.badgePending
                              }
                            >
                              {formatHumanStatus(entry.entry_type)}
                            </span>
                          </td>
                          <td className="py-2 px-3 font-sans text-fg max-w-xs truncate">
                            {entry.order_number || entry.payment_number || ''}{' '}
                            <span className="text-fg-muted">{entry.notes}</span>
                          </td>
                          <td className="py-2 px-3 text-right text-destructive-fg font-bold tabular-nums">
                            {entry.debit_amount > 0 ? `+₹${entry.debit_amount.toLocaleString('en-IN')}` : '-'}
                          </td>
                          <td className="py-2 px-3 text-right text-success-fg font-bold tabular-nums">
                            {entry.credit_amount > 0 ? `-₹${entry.credit_amount.toLocaleString('en-IN')}` : '-'}
                          </td>
                          <td className="py-2 px-3 text-right text-fg font-bold tabular-nums">
                            ₹{(entry.balance_after || 0).toLocaleString('en-IN')}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

// Helper Icon Component
function ShieldCheckIcon() {
  return (
    <svg className="w-4 h-4 text-success-fg" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
    </svg>
  );
}
