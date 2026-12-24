import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useAppStore } from '../../data/store';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import { Invoice, InvoiceType, Payment, PaymentMode, Order, Retailer } from '../../types';
import { PageHeader } from '../common/PageHeader';
import { formatINR } from '../../utils/currency';
import { resolveDisplayUserCode } from '../../utils/userCode';
import {
  computeIssuedQtyBillingSummary,
  getMappedCreditNoteRequestsForBE,
  getMappedInvoicesForBE,
  getMappedOrdersForBE,
  getMappedPartyIdsForBE,
  getMappedPaymentsForBE,
  isOrderAssignedToBE,
  getOrderFinancialSummary,
  recalculateOrderInclusiveTax,
  resolveEffectiveBEId,
  resolveEffectiveOrderSourceRole,
  resolveLineTaxRate,
} from '../../utils/caRoutingLogic';
import { isOrderAwaitingPhysicalDispatch } from '../../utils/stockAvailability';
import {
  buildDispatchSkuPartyMatrix,
  doesOrderBelongToDispatchPoint,
  doesOrderLineBelongToDispatchPoint,
  getDispatchPointDisplayLabel,
  getEffectiveLineCompanyId,
  isUnmappedDispatchPointId,
  resolveDispatchPointIdForCompany,
  resolveOrderPrimaryDispatchPointId,
  serializeDispatchMatrixToCsv,
  UNMAPPED_DISPATCH_POINT_ID,
  UNMAPPED_DISPATCH_POINT_LABEL
} from '../../utils/dispatchRouting';
import {
  addDaysToYYYYMMDD,
  getConsolidatedDispatchOrdersForDate,
  getISTDateString,
  getTodayISTDateString,
  getTomorrowISTDateString,
  getOrderEffectiveDispatchDate,
  isOrderAlreadyDispatched
} from '../../utils/dispatchBatching';
import {
  formatBestISTDateTime,
  formatCleanPaymentDescription,
  formatHumanPaymentMode,
  formatHumanRole,
  formatHumanStatus,
  formatISTDateOnly,
  formatISTDateTime,
  sortNewestFirst,
} from '../../utils/dateFormat';
import {
  buildPartyCreditRecords,
  canApproveCreditNoteDiscount,
  canVerifyB2BPayments,
  DEFAULT_PARTY_CREDIT_LIMIT,
  PartyCreditRecord,
} from '../../utils/creditLedger';
import { fetchNextSequentialDocNumber } from '../../utils/authClient';
import { generateClientRequestId } from '../../utils/orderIdempotency';
import {
  resolveCfsMarginRatePercent,
  resolveCfsUserForInvoice,
} from '../../utils/cfsMarginLedger';
import { KPICard } from '../common/KPICard';
import { CreditNoteApprovalsPanel } from '../common/CreditNoteApprovalsPanel';
import { DeliveryQuantityAdjustedCallout } from '../common/DeliveryQuantityAdjustedCallout';
import { TablePagination, AllowedPageSize } from '../common/TablePagination';
import { BEVerificationDashboard } from './BEVerificationDashboard';
import {
  Receipt,
  FileText,
  DollarSign,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Search,
  CreditCard,
  Building,
  Printer,
  Eye,
  Edit3,
  Clock,
  X,
  ShieldAlert,
  Calendar,
  Download,
  FileSpreadsheet,
  Lock,
  Unlock,
  ShieldCheck,
  Scale,
  ArrowRight,
  Truck,
  Users,
  UserCheck,
  Package,
  Copy,
  ChevronDown,
  ChevronUp,
  Share2,
  Layers,
  Warehouse,
  Table2
} from 'lucide-react';

interface BillingInvoicingProps {
  initialOrderId?: string | null;
  onConsumeInitialOrder?: () => void;
}

export const BillingInvoicing: React.FC<BillingInvoicingProps> = ({
  initialOrderId,
  onConsumeInitialOrder,
}) => {
  const {
    activeTenant,
    activeTenantSettings,
    activeRole,
    setActiveRole,
    invoices: rawInvoices,
    orders: rawOrders,
    payments: rawPayments,
    creditNoteRequests: rawCreditNoteRequests = [],
    stockCorrectionRequests = [],
    retailers: rawRetailers,
    distributors: rawDistributors = [],
    skus,
    companies,
    dispatchPoints = [],
    dispatchAllocations = [],
    stockLedger,
    users,
    currentUser,
    addInvoice,
    addPayment,
    addOrder,
    updateOrderStatus,
    verifyOrderWithParallelAlert,
    updateOrder,
    updateRetailerCreditLimit,
    updatePartyCreditLimit,
    updateInvoicePaidAmount,
    issueCreditNoteDiscount,
    toggleLockInvoice,
    updateInvoiceMetadata,
    carryForwardOrdersToDispatchDate,
    finalizeDispatchBatch,
  } = useAppStore();

  const effectiveRoleForTab = activeRole || currentUser?.role;
  const isAccountantOnlyRole = effectiveRoleForTab === 'ACCOUNTANT';
  const isBillingScoped = effectiveRoleForTab === 'BILLING';
  const scopedBeId = isBillingScoped ? currentUser?.id || null : null;

  // Single Source of Truth BE-scoped datasets (never leak unmapped orders/invoices/payments/CNs/parties to BILLING)
  const orders = isBillingScoped
    ? getMappedOrdersForBE(scopedBeId, rawOrders, users, rawDistributors)
    : rawOrders;
  const mappedPartyIdsForBE = isBillingScoped
    ? getMappedPartyIdsForBE(scopedBeId, orders, users, rawDistributors)
    : new Set<string>();
  const retailers = isBillingScoped
    ? rawRetailers.filter(
        (r) =>
          mappedPartyIdsForBE.has(r.id) ||
          Boolean(r.onboarded_by_user_id && mappedPartyIdsForBE.has(r.onboarded_by_user_id))
      )
    : rawRetailers;
  const distributors = isBillingScoped
    ? rawDistributors.filter(
        (d) =>
          (scopedBeId && resolveEffectiveBEId(d.billing_executive_id, users) === scopedBeId) ||
          mappedPartyIdsForBE.has(d.id)
      )
    : rawDistributors;
  const scopedPartyUsers = isBillingScoped
    ? users.filter(
        (u) =>
          (scopedBeId && resolveEffectiveBEId(u.billing_executive_id, users) === scopedBeId) ||
          mappedPartyIdsForBE.has(u.id)
      )
    : users;
  const invoices = isBillingScoped
    ? getMappedInvoicesForBE(rawInvoices, orders, mappedPartyIdsForBE)
    : rawInvoices;
  const payments = isBillingScoped
    ? getMappedPaymentsForBE(rawPayments, invoices, mappedPartyIdsForBE)
    : rawPayments;
  const creditNoteRequests = isBillingScoped
    ? getMappedCreditNoteRequestsForBE(scopedBeId, rawCreditNoteRequests, invoices)
    : rawCreditNoteRequests;
  const [activeTab, setActiveTab] = useState<
    | 'VERIFY_ORDERS'
    | 'DISPATCH_SHEET'
    | 'READY_TO_INVOICE'
    | 'INVOICES'
    | 'PAYMENTS'
    | 'DISCOUNT_APPROVALS'
    | 'APPROVED_CREDIT_NOTES'
  >(() => (isAccountantOnlyRole ? 'PAYMENTS' : 'VERIFY_ORDERS'));
  const [approvedCnSearch, setApprovedCnSearch] = useState<string>('');
  const [readyOrdersPage, setReadyOrdersPage] = useState<number>(1);
  const [readyOrdersPageSize, setReadyOrdersPageSize] = useState<AllowedPageSize>(20);

  // Morning Dispatcher Sheet State (Auto-selects Today IST if un-dispatched Today warehouse/confirmed orders exist, else Tomorrow IST)
  const todayIST = getTodayISTDateString();
  const yesterdayIST = addDaysToYYYYMMDD(todayIST, -1);
  const tomorrowIST = getTomorrowISTDateString();
  const manualDispatchDateRef = useRef<boolean>(false);
  const hasTodayReadyDispatchOrders = orders.some(
    (o) =>
      !isOrderAlreadyDispatched(o) &&
      (o.status === 'READY_FOR_DISPATCH' || o.status === 'CONFIRMED') &&
      getOrderEffectiveDispatchDate(o) === todayIST
  );
  const [dispatchDateFilter, setDispatchDateFilter] = useState<string>(() =>
    hasTodayReadyDispatchOrders ? todayIST : tomorrowIST
  );
  useEffect(() => {
    if (!manualDispatchDateRef.current) {
      setDispatchDateFilter(hasTodayReadyDispatchOrders ? todayIST : tomorrowIST);
    }
  }, [hasTodayReadyDispatchOrders, todayIST, tomorrowIST]);
  const [dispatchGroupBy, setDispatchGroupBy] = useState<'PARTY' | 'AGENT' | 'BEAT'>('PARTY');
  const [dispatchPointFilter, setDispatchPointFilter] = useState<string>('ALL');
  const [dispatchCompanyFilter, setDispatchCompanyFilter] = useState<string>('ALL');
  const [dispatchStatusScope, setDispatchStatusScope] = useState<'CONFIRMED_ONLY' | 'ALL_POST_PO'>('CONFIRMED_ONLY');
  const [dispatchViewMode, setDispatchViewMode] = useState<'MATRIX' | 'GROUPED'>('MATRIX');
  const [dispatchFeedback, setDispatchFeedback] = useState<string | null>(null);
  const [expandedGroupKey, setExpandedGroupKey] = useState<string | null>(null);
  const [showPriorBacklog, setShowPriorBacklog] = useState<boolean>(true);
  const [selectedBacklogOrderIds, setSelectedBacklogOrderIds] = useState<string[]>([]);
  const [confirmFinalizeOpen, setConfirmFinalizeOpen] = useState<boolean>(false);

  // All Invoices Filter States
  const [filterType, setFilterType] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [filterParty, setFilterParty] = useState<string>('ALL');
  const [filterDateFrom, setFilterDateFrom] = useState<string>('');
  const [filterDateTo, setFilterDateTo] = useState<string>('');
  const [filterInvoiceDp, setFilterInvoiceDp] = useState<string>('ALL');
  const [paymentFilterStatus, setPaymentFilterStatus] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Generate Invoice & Credit Note Discount Modal State (Strictly for DELIVERED orders)
  const [invoiceModalOrder, setInvoiceModalOrder] = useState<Order | null>(null);
  const [invModalType, setInvModalType] = useState<InvoiceType>('REGISTERED_GST');
  const [invDiscountType, setInvDiscountType] = useState<'NONE' | 'FLAT' | 'PERCENT'>('NONE');
  const [invDiscountValue, setInvDiscountValue] = useState<string>('');
  const [invCreditNoteNum, setInvCreditNoteNum] = useState<string>('');
  const [invCreditNoteReason, setInvCreditNoteReason] = useState<string>('');
  const [invoiceModalError, setInvoiceModalError] = useState<string | null>(null);
  // Optional Inline Payment Recording during Invoice Generation
  const [invRecordPayEnabled, setInvRecordPayEnabled] = useState<boolean>(false);
  const [invRecordPayMode, setInvRecordPayMode] = useState<PaymentMode>('UPI');
  const [invRecordPayAmount, setInvRecordPayAmount] = useState<string>('');
  const [invRecordPayRef, setInvRecordPayRef] = useState<string>('');
  // Direct Short / Excess Supply Amendment inside Generate Invoice Modal (BE / Admin / Sub-Admin)
  const [invLineIssuedQty, setInvLineIssuedQty] = useState<Record<string, number>>({});
  const [invShortSupplyReason, setInvShortSupplyReason] = useState<string>('');
  const canAmendIssuedQtyInInvoiceModal = ['BILLING', 'ADMIN', 'SUB_ADMIN'].includes(activeRole);

  // Modals
  const [isRecordPaymentOpen, setIsRecordPaymentOpen] = useState(false);
  const [isPunchOrderOpen, setIsPunchOrderOpen] = useState(false);
  const [selectedInvoiceForPayment, setSelectedInvoiceForPayment] = useState<Invoice | null>(null);
  const [selectedInvoiceForPrint, setSelectedInvoiceForPrint] = useState<Invoice | null>(null);
  const [selectedInvoiceForDetail, setSelectedInvoiceForDetail] = useState<Invoice | null>(null);
  const [isZohoSyncModalOpen, setIsZohoSyncModalOpen] = useState(false);
  const [isZohoPayloadModalOpen, setIsZohoPayloadModalOpen] = useState(false);
  const [zohoTargetInvoice, setZohoTargetInvoice] = useState<Invoice | null>(null);
  const [selectedOrderForEdit, setSelectedOrderForEdit] = useState<Order | null>(null);
  const [editLines, setEditLines] = useState<{ sku_id: string; quantity: number; unit_price: number }[]>([]);

  const [editingInvoicePartial, setEditingInvoicePartial] = useState<Invoice | null>(null);
  const [partialPayAmount, setPartialPayAmount] = useState<number>(0);
  const [partialPayMode, setPartialPayMode] = useState<PaymentMode>('CASH');
  const [partialPayRef, setPartialPayRef] = useState<string>('');

  // New Punch Order State
  const [punchRetailerId, setPunchRetailerId] = useState<string>('');
  const [punchCompanyId, setPunchCompanyId] = useState<string>('ALL');
  const [punchSkuId, setPunchSkuId] = useState<string>('');
  const [punchQty, setPunchQty] = useState<number>(50);
  const [punchUnitPrice, setPunchUnitPrice] = useState<number>(0);
  const [isPunchSubmitting, setIsPunchSubmitting] = useState<boolean>(false);
  const punchSubmitLockRef = useRef(false);
  const punchClientRequestIdRef = useRef<string>(generateClientRequestId('ord_bi'));

  // Payment Form State (used from All Invoices 'Record Pay')
  const [payRetailerId, setPayRetailerId] = useState<string>('');
  const [payAmount, setPayAmount] = useState<number>(10000);
  const [payMode, setPayMode] = useState<PaymentMode>('UPI');
  const [payRef, setPayRef] = useState<string>('');
  const [payNotes, setPayNotes] = useState<string>('');
  const [payAutoVerify, setPayAutoVerify] = useState<boolean>(true);

  // Credit Limit Edit State (Unified Party Credit Gate)
  const [editingCreditParty, setEditingCreditParty] = useState<PartyCreditRecord | null>(null);
  const [newCreditLimitVal, setNewCreditLimitVal] = useState<number>(DEFAULT_PARTY_CREDIT_LIMIT);

  // Non-blocking notification banner & Occasional Credit Note Modal State
  const [billingBanner, setBillingBanner] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [creditNoteInvoice, setCreditNoteInvoice] = useState<Invoice | null>(null);
  const [creditNoteAmt, setCreditNoteAmt] = useState<string>('');
  const [creditNoteNum, setCreditNoteNum] = useState<string>('');
  const [creditNoteReason, setCreditNoteReason] = useState<string>('');

  const showBillingBanner = (type: 'success' | 'error' | 'info', message: string) => {
    setBillingBanner({ type, message });
    setTimeout(() => {
      setBillingBanner((prev) => (prev?.message === message ? null : prev));
    }, 5500);
  };

  // Checks for Role Rights (SUB_ADMIN & ACCOUNTANT share parity with ADMIN on B2B payment reconciliation; invoice/CN/lock mutations require BILLING/ADMIN/SUB_ADMIN)
  const effectiveRole = activeRole || currentUser?.role;
  const isAccountantOnly = effectiveRole === 'ACCOUNTANT';
  const isAccountant = canVerifyB2BPayments(effectiveRole);
  const isBillingExec = effectiveRole === 'BILLING' || effectiveRole === 'ADMIN' || effectiveRole === 'SUB_ADMIN';
  const isCreditNoteApprover = canApproveCreditNoteDiscount(effectiveRole);
  const pendingCreditNoteApprovalsCount =
    creditNoteRequests.filter((r) => r.status === 'PENDING_ADMIN_APPROVAL').length +
    stockCorrectionRequests.filter((r) => r.status === 'PENDING_ADMIN_APPROVAL').length;

  useEffect(() => {
    if (
      isAccountantOnly &&
      (activeTab === 'VERIFY_ORDERS' ||
        activeTab === 'DISPATCH_SHEET' ||
        activeTab === 'READY_TO_INVOICE' ||
        activeTab === 'DISCOUNT_APPROVALS')
    ) {
      setActiveTab('PAYMENTS');
    } else if (!isAccountantOnly && activeTab === 'APPROVED_CREDIT_NOTES') {
      setActiveTab(isCreditNoteApprover ? 'DISCOUNT_APPROVALS' : 'VERIFY_ORDERS');
    }
  }, [isAccountantOnly, isCreditNoteApprover, activeTab]);

  // Approved Credit Notes read-only accounting register (deduplicated across creditNoteRequests + legacy approved invoices)
  const approvedCreditNoteRows = (() => {
    const seenKeys = new Set<string>();
    const rows: {
      id: string;
      creditNoteNumber: string;
      partyName: string;
      invoiceNumber: string;
      grossAmount: number;
      creditNoteAmount: number;
      netPayable: number;
      approvedBy: string;
      approvedByUserId?: string | null;
      reason: string;
      timestamp: string;
      fallbackTimestamps: (string | null | undefined)[];
    }[] = [];

    creditNoteRequests
      .filter((r) => r.status === 'APPROVED')
      .forEach((req) => {
        const cnNum = (req.credit_note_number || '').trim();
        if (cnNum) seenKeys.add(cnNum.toUpperCase());
        if (req.invoice_id) seenKeys.add(`INV:${req.invoice_id}`);
        const gross = Number(req.gross_amount) || 0;
        const cnAmt = Number(req.requested_discount_amount ?? req.discount_amount) || 0;
        const net =
          typeof req.proposed_net_amount === 'number' && !isNaN(req.proposed_net_amount)
            ? Math.max(0, req.proposed_net_amount)
            : Math.max(0, gross - cnAmt);
        rows.push({
          id: req.id,
          creditNoteNumber: cnNum || `CN-${req.id.slice(-6)}`,
          partyName: req.party_name || 'Direct Party',
          invoiceNumber: req.invoice_number || req.invoice_id || '—',
          grossAmount: gross,
          creditNoteAmount: cnAmt,
          netPayable: net,
          approvedBy: req.reviewed_by_name || req.reviewed_by_role || 'Admin / Sub-Admin',
          approvedByUserId: req.reviewed_by_user_id || null,
          reason: req.reason || '',
          timestamp: req.reviewed_at || req.updated_at || req.created_at || req.requested_at || '',
          fallbackTimestamps: [req.reviewed_at, req.updated_at, req.created_at, req.requested_at],
        });
      });

    invoices
      .filter(
        (inv) =>
          inv.is_credit_note_discount &&
          inv.discount_approval_status !== 'PENDING_ADMIN_APPROVAL' &&
          inv.discount_approval_status !== 'REJECTED' &&
          (Number(inv.credit_note_discount_amount) || 0) > 0
      )
      .forEach((inv) => {
        const cnNum = (inv.credit_note_number || '').trim();
        if ((cnNum && seenKeys.has(cnNum.toUpperCase())) || seenKeys.has(`INV:${inv.id}`)) {
          return;
        }
        const cnAmt = Number(inv.credit_note_discount_amount) || 0;
        const net = Math.max(0, Number(inv.total_amount) || 0);
        const gross =
          typeof inv.gross_amount === 'number' && inv.gross_amount >= net
            ? inv.gross_amount
            : net + cnAmt;
        rows.push({
          id: `inv_cn_${inv.id}`,
          creditNoteNumber: cnNum || `CN-${inv.invoice_number}`,
          partyName: inv.retailer_name || 'Direct Party',
          invoiceNumber: inv.invoice_number,
          grossAmount: gross,
          creditNoteAmount: cnAmt,
          netPayable: net,
          approvedBy: inv.discount_approved_by_name || inv.verified_by || 'Admin / Sub-Admin',
          approvedByUserId: inv.discount_approved_by_user_id || null,
          reason: inv.credit_note_reason || '',
          timestamp: inv.discount_approved_at || inv.verified_at || inv.invoice_date || '',
          fallbackTimestamps: [inv.discount_approved_at, inv.verified_at, inv.invoice_date],
        });
      });

    return sortNewestFirst(rows);
  })();

  // Effective Billing Executive ID (no silent fallback to another BE or hardcoded 'usr_billing_1')
  const effectiveBEId =
    currentUser?.role === 'BILLING'
      ? currentUser.id
      : isBillingScoped
      ? currentUser?.id || ''
      : '';

  // Pre-indexed O(1) lookup maps for render loops and handlers
  const skuById = useMemo(() => new Map(skus.map((s) => [s.id, s])), [skus]);
  const retailerById = useMemo(() => new Map(retailers.map((r) => [r.id, r])), [retailers]);
  const distributorById = useMemo(() => new Map(rawDistributors.map((d) => [d.id, d])), [rawDistributors]);
  const companyById = useMemo(() => new Map(companies.map((c) => [c.id, c])), [companies]);
  const userById = useMemo(() => new Map((users || []).map((u) => [u.id, u])), [users]);
  const orderById = useMemo(() => new Map(rawOrders.map((o) => [o.id, o])), [rawOrders]);

  // Keep reference active for O(1) lookups without unused-variable warnings
  void distributorById;
  void companyById;
  void orderById;

  // Orders taken by Commission Agents, Sales Reps & Distributors needing Billing Executive Verification
  const pendingVerificationOrders = useMemo(() => {
    const postVerifiedSet = new Set([
      'VERIFIED',
      'VERIFIED_BY_BILLING',
      'CONFIRMED',
      'READY_FOR_DISPATCH',
      'APPROVED',
      'PO_GENERATED',
      'PUNCHED_TO_PRINCIPAL',
      'PRINCIPAL_DISPATCHED',
    ]);
    const terminatedSet = new Set(['CANCELLED', 'INVOICED', 'DISPATCHED', 'DELIVERED']);
    const isBEScoped = activeRole === 'BILLING' || currentUser?.role === 'BILLING';
    return orders.filter((o) => {
      const isVerified = postVerifiedSet.has(o.status) || Boolean(o.verified_at);
      const isTerminated = terminatedSet.has(o.status);
      if (isVerified || isTerminated) return false;
      if (isBEScoped) {
        return isOrderAssignedToBE(o, effectiveBEId, users, rawDistributors);
      }
      return true;
    });
  }, [orders, activeRole, currentUser?.role, effectiveBEId, users, rawDistributors]);

  // Orders confirmed via Principal PO or Depot Stock Fast-Track (un-dispatched active queue)
  const confirmedOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          !o.dispatched_at &&
          (o.status === 'CONFIRMED' ||
            o.status === 'READY_FOR_DISPATCH' ||
            o.status === 'PUNCHED_TO_PRINCIPAL' ||
            o.status === 'APPROVED')
      ),
    [orders]
  );

  // Orders ready for Final Invoicing (Strictly locked until status === 'DELIVERED')
  const readyToInvoiceOrders = useMemo(() => {
    const isBEScoped = activeRole === 'BILLING' || currentUser?.role === 'BILLING';
    return sortNewestFirst(
      orders.filter((o) => {
        if (o.status !== 'DELIVERED') return false;
        if (isBEScoped) {
          return isOrderAssignedToBE(o, effectiveBEId, users, rawDistributors);
        }
        return true;
      })
    );
  }, [orders, activeRole, currentUser?.role, effectiveBEId, users, rawDistributors]);

  const totalReadyPages = Math.max(1, Math.ceil(readyToInvoiceOrders.length / readyOrdersPageSize));
  const safeReadyPage = Math.min(readyOrdersPage, totalReadyPages);
  const paginatedReadyToInvoiceOrders = useMemo(
    () =>
      readyToInvoiceOrders.slice(
        (safeReadyPage - 1) * readyOrdersPageSize,
        safeReadyPage * readyOrdersPageSize
      ),
    [readyToInvoiceOrders, safeReadyPage, readyOrdersPageSize]
  );

  useEffect(() => {
    if (readyOrdersPage > totalReadyPages) {
      setReadyOrdersPage(1);
    }
  }, [readyOrdersPage, totalReadyPages]);

  // Scope orders first by Dispatch Point & Principal Company filters (tenant-wide for Consolidated Dispatch Sheet)
  const dpAndCompanyScopedOrders = useMemo(
    () =>
      rawOrders.filter((o) => {
        if (dispatchPointFilter !== 'ALL' && !doesOrderBelongToDispatchPoint(o, dispatchPointFilter, companies, skus)) {
          return false;
        }
        if (dispatchCompanyFilter !== 'ALL') {
          const matchesOrderCompany =
            o.company_id === dispatchCompanyFilter ||
            (o.company_ids || []).includes(dispatchCompanyFilter) ||
            (o.lines || []).some((l) => getEffectiveLineCompanyId(l, o, skus) === dispatchCompanyFilter);
          if (!matchesOrderCompany) return false;
        }
        return true;
      }),
    [rawOrders, dispatchPointFilter, dispatchCompanyFilter, companies, skus]
  );

  // Strictly partition confirmed orders by selected Dispatch Batch Date (Tomorrow IST by default).
  // For past dates (< todayIST), reconstruct the full historical load sheet including DISPATCHED/DELIVERED/INVOICED orders.
  const {
    freshBatchOrders: freshDispatchOrders,
    priorBacklogOrders,
    dispatchedForDateOrders,
    isPastDate: isViewingPastDispatchDate,
    manifestOrders: dispatchManifestOrders,
  } = useMemo(
    () =>
      getConsolidatedDispatchOrdersForDate({
        orders: dpAndCompanyScopedOrders,
        targetDate: dispatchDateFilter,
        includeAlreadyDispatched: dispatchStatusScope === 'ALL_POST_PO',
        dispatchAllocations,
        stockLedger,
        todayIST,
      }),
    [dpAndCompanyScopedOrders, dispatchDateFilter, dispatchStatusScope, dispatchAllocations, stockLedger, todayIST]
  );

  // Compute DP-segregated SKU-vs-Party Matrices (each DP strictly pulls only SKUs from its mapped Principal Companies)
  const activeMatrixDispatchPointIds = useMemo(
    () =>
      dispatchPointFilter !== 'ALL'
        ? [dispatchPointFilter]
        : [...dispatchPoints.map((dp) => dp.id), UNMAPPED_DISPATCH_POINT_ID],
    [dispatchPointFilter, dispatchPoints]
  );

  const scopedCompaniesForMatrix = useMemo(
    () =>
      dispatchCompanyFilter === 'ALL'
        ? companies
        : companies.filter((c) => c.id === dispatchCompanyFilter),
    [dispatchCompanyFilter, companies]
  );

  const dispatchPointMatrices = useMemo(
    () =>
      activeMatrixDispatchPointIds
        .map((dpId) =>
          buildDispatchSkuPartyMatrix(
            dispatchManifestOrders,
            dpId,
            scopedCompaniesForMatrix,
            skus,
            users,
            dispatchPoints
          )
        )
        .filter((m) => m.rows.length > 0 || dispatchPointFilter !== 'ALL'),
    [activeMatrixDispatchPointIds, dispatchManifestOrders, scopedCompaniesForMatrix, skus, users, dispatchPoints, dispatchPointFilter]
  );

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

  // Handler: Export SKU-vs-Party Dispatch Sheet CSV (Strictly per Dispatch Point -> Principal Company mapping)
  const handleExportSkuPartyMatrixCsv = (targetDpId?: string) => {
    const dpIdsToExport = targetDpId
      ? [targetDpId]
      : dispatchPointMatrices.filter((m) => m.rows.length > 0).map((m) => m.dispatchPointId);

    if (dpIdsToExport.length === 0) {
      setDispatchFeedback('No confirmed orders match the selected Dispatch Point and Principal Company mapping.');
      return;
    }

    const exportedNames: string[] = [];

    dpIdsToExport.forEach((dpId) => {
      const matrix = buildDispatchSkuPartyMatrix(
        dispatchManifestOrders,
        dpId,
        scopedCompaniesForMatrix,
        skus,
        users,
        dispatchPoints
      );
      if (matrix.rows.length === 0) return;
      const csvContent = serializeDispatchMatrixToCsv(matrix);
      const safeCode = (matrix.dispatchPointCode || dpId).replace(/[^A-Za-z0-9_-]/g, '_');
      const filename = `Dispatch_Matrix_${safeCode}_${dispatchDateFilter}.csv`;
      downloadCsvFile(csvContent, filename);
      exportedNames.push(`${matrix.dispatchPointName} (${filename})`);
    });

    if (exportedNames.length > 0) {
      setDispatchFeedback(`Exported SKU-vs-Party Dispatch Matrix (${dispatchDateFilter}): ${exportedNames.join(', ')}`);
    } else {
      setDispatchFeedback('No SKU rows available for the selected Dispatch Point.');
    }
  };

  // Handler: Export Morning Dispatcher Sheet CSV (Detailed flat log)
  const handleExportMorningDispatcherSheetCsv = () => {
    if (dispatchManifestOrders.length === 0) {
      setDispatchFeedback('No orders available in current morning dispatch selection.');
      return;
    }

    const headers = [
      'Dispatch Point',
      'Commission Agent / Rep',
      'Sub-Distributor / Retail Outlet',
      'Beat / Delivery Route',
      'Principal Company',
      'Order Number',
      'Order Date',
      'Order Status',
      'SKU Code',
      'SKU Description',
      'Pack Size',
      'Quantity (Pcs)',
      'Unit Rate (INR)',
      'Line Total (INR)'
    ];

    const rows: string[] = [];

    dispatchManifestOrders.forEach((o) => {
      const raiserRole = resolveEffectiveOrderSourceRole(o, users, distributors);
      const raiserUser = users.find((u) => u.id === o.created_by_user_id || u.id === o.commission_agent_id);
      const agentName =
        o.order_raiser_name ||
        (raiserRole === 'COMMISSION_AGENT' ? o.commission_agent_name : undefined) ||
        raiserUser?.name ||
        (raiserRole === 'SALES_EXECUTIVE' ? 'Sales Executive' : raiserRole === 'DISTRIBUTOR' ? o.retailer_name_raw : 'GT Field Rep');

      (o.lines || []).forEach((l) => {
        if (dispatchPointFilter !== 'ALL' && !doesOrderLineBelongToDispatchPoint(l, o, dispatchPointFilter, companies, skus)) {
          return;
        }
        const compId = getEffectiveLineCompanyId(l, o, skus);
        if (dispatchCompanyFilter !== 'ALL' && compId !== dispatchCompanyFilter) {
          return;
        }
        const comp = companies.find((c) => c.id === compId);
        const dpId = resolveDispatchPointIdForCompany(compId, companies, dispatchPoints);
        const dpObj = dpId !== UNMAPPED_DISPATCH_POINT_ID ? dispatchPoints.find((d) => d.id === dpId) : undefined;
        const dpName = dpObj?.name || UNMAPPED_DISPATCH_POINT_LABEL;
        const skuObj = skus.find((s) => s.id === l.sku_id);
        rows.push(
          [
            `"${dpName.replace(/"/g, '""')}"`,
            `"${agentName.replace(/"/g, '""')}"`,
            `"${o.retailer_name_raw.replace(/"/g, '""')}"`,
            `"${o.beat_name.replace(/"/g, '""')}"`,
            `"${(comp?.name || 'Company').replace(/"/g, '""')}"`,
            `"${o.order_number}"`,
            `"${o.order_date}"`,
            `"${o.status}"`,
            `"${skuObj?.code || 'SKU-00'}"`,
            `"${l.sku_name.replace(/"/g, '""')}"`,
            `"${skuObj?.pack_size || '1x12'}"`,
            l.quantity,
            l.unit_price,
            l.total
          ].join(',')
        );
      });
    });

    const csvContent = [headers.join(','), ...rows].join('\n');
    const filename = `Morning_Dispatcher_Consignment_Sheet_${dispatchDateFilter}.csv`;
    downloadCsvFile(csvContent, filename);
    setDispatchFeedback(`Generated detailed load sheet (${filename}) with ${rows.length} line items.`);
  };

  // Finalize Selected Dispatch Date Batch (Marks pending orders DISPATCHED & adjusts Depot Stock ledger)
  const handleFinalizeSelectedDateBatch = () => {
    const targetIds = freshDispatchOrders.map((o) => o.id);
    if (targetIds.length === 0) {
      setDispatchFeedback(`No pending un-dispatched orders in batch ${dispatchDateFilter} to finalize.`);
      setConfirmFinalizeOpen(false);
      return;
    }
    const res = finalizeDispatchBatch(targetIds, currentUser?.name || 'Dispatch Manager');
    setConfirmFinalizeOpen(false);
    setDispatchFeedback(res.message);
  };

  // Carry Forward Prior Backlog Orders to Tomorrow's Fresh Batch
  const handleCarryForwardBacklog = (orderIds: string[]) => {
    if (orderIds.length === 0) return;
    const res = carryForwardOrdersToDispatchDate(
      orderIds,
      tomorrowIST,
      currentUser?.name || 'Dispatch Manager'
    );
    setSelectedBacklogOrderIds((prev) => prev.filter((id) => !orderIds.includes(id)));
    setDispatchFeedback(res.message);
  };

  // Clear / Mark Dispatched Prior Backlog Orders
  const handleClearBacklogAsDispatched = (orderIds: string[]) => {
    if (orderIds.length === 0) return;
    const res = finalizeDispatchBatch(orderIds, currentUser?.name || 'Dispatch Manager');
    setSelectedBacklogOrderIds((prev) => prev.filter((id) => !orderIds.includes(id)));
    setDispatchFeedback(res.message);
  };

  // Automated Dispatch Sync Info (CONFIRMED orders auto-populate MobileDispatcherApp)
  const handleSendManifestToDispatcher = () => {
    setDispatchFeedback(
      `Dispatch Batch ${dispatchDateFilter} is synced with Mobile Dispatcher App for ${freshDispatchOrders.length} fresh order(s). (${priorBacklogOrders.length} prior backlog order(s) isolated.)`
    );
  };

  // Helper: Copy party-wise summary to clipboard
  const handleCopyPartyConsignmentText = (partyName: string, partyOrders: Order[]) => {
    const skuMap: Record<string, { code: string; name: string; quantity: number; unit_price: number; total: number }> = {};

    partyOrders.forEach((o) => {
      (o.lines || []).forEach((l) => {
        const skuObj = skus.find((s) => s.id === l.sku_id);
        if (!skuMap[l.sku_id]) {
          skuMap[l.sku_id] = {
            code: skuObj?.code || 'SKU-00',
            name: l.sku_name,
            quantity: 0,
            unit_price: Number(l.unit_price) || 0,
                          total: 0,
                        };
                      }
                      const qty = Number(l.quantity) || 0;
                      const tot = Number(l.total) != null && !isNaN(Number(l.total)) ? Number(l.total) : qty * (Number(l.unit_price) || 0);
                      skuMap[l.sku_id].quantity += qty;
                      skuMap[l.sku_id].total += tot;
      });
    });

    const linesText = Object.values(skuMap)
      .map((r) => `- ${r.code} | ${r.name} | Qty: ${r.quantity} pcs | Rate: ₹${r.unit_price} | Total: ₹${r.total}`)
      .join('\n');

    const totalQty = Object.values(skuMap).reduce((s, r) => s + r.quantity, 0);
    const totalVal = Object.values(skuMap).reduce((s, r) => s + r.total, 0);

    const fullText = `=== MORNING DISPATCH CONSIGNMENT MANIFEST ===\nParty / Retailer: ${partyName}\nOrders Included: ${partyOrders.map((o) => o.order_number).join(', ')}\nBeat: ${partyOrders[0]?.beat_name || 'N/A'}\n------------------------------------------------\n${linesText}\n------------------------------------------------\nTOTAL CONSIGNMENT QUANTITY: ${totalQty} pcs\nTOTAL CONSIGNMENT GROSS VALUE: ₹${(totalVal || 0).toLocaleString('en-IN')}\n================================================`;

    navigator.clipboard.writeText(fullText);
    showBillingBanner('success', `Copied morning consignment manifest for ${partyName} to clipboard.`);
  };

  const isPendingPaymentStatus = (status?: string | null) =>
    status === 'PENDING' || status === 'PENDING_VERIFICATION';

  // Strictly isolate B2B Customer/Distributor/CFS payments for invoice tagging & Zoho B2B exports
  const b2bPayments = payments.filter((p) => p.payment_purpose !== 'SALES_REP_REMITTANCE');
  // Payments & Bank Recon inbox shows active-tenant B2B collections AND Sales Rep Remittances
  const reconPayments = payments;

  // Helper: Categorize Invoice Settlement Payment Mode (Cash vs Online vs Mixed)
  const getInvoicePaymentInfo = (inv: Invoice) => {
    const linkedPayments = b2bPayments.filter(
      (p) => p.matched_invoice_id === inv.id || (p.allocations && p.allocations.some((a) => a.invoice_id === inv.id))
    );

    const hasCash = linkedPayments.some((p) => p.payment_mode === 'CASH') || inv.invoice_type === 'CASH_NON_GST';
    const hasOnline = linkedPayments.some((p) => p.payment_mode === 'UPI' || p.payment_mode === 'NEFT_RTGS' || p.payment_mode === 'CHEQUE');

    let category: 'CASH' | 'ONLINE' | 'MIXED' | 'CREDIT' = 'CREDIT';
    if (hasCash && hasOnline) category = 'MIXED';
    else if (hasCash) category = 'CASH';
    else if (hasOnline) category = 'ONLINE';
    else if (inv.paid_amount > 0) category = 'CASH';

    return {
      category,
      linkedPayments,
      primaryMode: linkedPayments[0]?.payment_mode || (inv.invoice_type === 'CASH_NON_GST' ? 'CASH' : 'CREDIT')
    };
  };

  const getInvoiceNetTotal = (inv: Invoice): number => {
    if (inv.gross_amount !== undefined) {
      return Math.max(0, Number(inv.total_amount) || 0);
    }
    const cn = inv.is_credit_note_discount ? Number(inv.credit_note_discount_amount) || 0 : 0;
    return Math.max(0, (Number(inv.total_amount) || 0) - cn);
  };

  const resolvePartyDisplayName = (partyId?: string | null, fallback?: string | null): string => {
    const existing = (fallback || '').trim();
    if (existing) return existing;
    if (!partyId) return 'Direct Party';
    const party = partyCreditRecords.find((p) => p.id === partyId || p.matchIds.includes(partyId));
    if (party?.name) return party.name;
    const u = users.find((x) => x.id === partyId);
    if (u?.name) return u.name;
    const d = distributors.find((x) => x.id === partyId);
    if (d?.name) return d.name;
    const r = retailers.find((x) => x.id === partyId);
    if (r?.name) return r.name;
    return partyId;
  };

  // Distinct parties for All Invoices Party filter
  const invoicePartyNames = Array.from(
    new Set(invoices.map((i) => resolvePartyDisplayName(i.retailer_id, i.retailer_name)).filter(Boolean))
  ).sort();

  // Filtered Invoices (All Invoices Permanent Register)
  const filteredInvoices = sortNewestFirst(
    invoices.filter((inv) => {
      const payInfo = getInvoicePaymentInfo(inv);
      const displayPartyName = resolvePartyDisplayName(inv.retailer_id, inv.retailer_name);

      if (filterType === 'REGISTERED_GST' && inv.invoice_type !== 'REGISTERED_GST') return false;
      if (filterType === 'CASH_NON_GST' && inv.invoice_type !== 'CASH_NON_GST') return false;
      if (filterType === 'CASH' && payInfo.category !== 'CASH') return false;
      if (filterType === 'ONLINE' && payInfo.category !== 'ONLINE' && payInfo.category !== 'MIXED') return false;
      if (filterType === 'UNPAID' && inv.status === 'PAID') return false;
      if (filterType === 'WITH_CREDIT_NOTE' && !inv.is_credit_note_discount) return false;
      if (filterType === 'ZOHO_PENDING' && inv.zoho_exported_at) return false;

      if (filterStatus !== 'ALL' && inv.status !== filterStatus) return false;
      if (filterParty !== 'ALL' && displayPartyName !== filterParty) return false;
      if (filterInvoiceDp !== 'ALL' && inv.dispatch_point_id !== filterInvoiceDp) return false;
      const invYmd = getISTDateString(inv.invoice_date || inv.verified_at);
      if (filterDateFrom && invYmd < filterDateFrom) return false;
      if (filterDateTo && invYmd > filterDateTo) return false;

      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        return (
          (inv.invoice_number || '').toLowerCase().includes(q) ||
          displayPartyName.toLowerCase().includes(q) ||
          (inv.credit_note_number || '').toLowerCase().includes(q) ||
          (inv.e_way_bill_no || '').toLowerCase().includes(q)
        );
      }
      return true;
    })
  );

  // Filtered Payments (Tab 3 Recon)
  const filteredPayments = sortNewestFirst(
    reconPayments.filter((p) => {
      if (paymentFilterStatus === 'PENDING') {
        if (!isPendingPaymentStatus(p.status)) return false;
      } else if (paymentFilterStatus !== 'ALL' && p.status !== paymentFilterStatus) {
        return false;
      }
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const displayParty = resolvePartyDisplayName(p.retailer_id, p.retailer_name);
        return (
          (p.payment_number || '').toLowerCase().includes(q) ||
          displayParty.toLowerCase().includes(q) ||
          (p.remitted_by_name ? p.remitted_by_name.toLowerCase().includes(q) : false) ||
          (p.reference_number || '').toLowerCase().includes(q) ||
          (p.collector_name ? p.collector_name.toLowerCase().includes(q) : false)
        );
      }
      return true;
    })
  );

  // Live Party Credit Gate records across Retailers, Distributors & CFS (strictly BE-scoped when BILLING)
  const partyCreditRecords = buildPartyCreditRecords({
    retailers,
    distributors,
    users: scopedPartyUsers,
    orders,
    invoices,
    payments,
    defaultCreditLimit: activeTenantSettings?.credit_limit_default || DEFAULT_PARTY_CREDIT_LIMIT,
  });

  // Calculate Metrics
  const totalInvoicedValue = invoices.reduce((sum, i) => sum + (i.total_amount || 0), 0);
  const totalCollectedValue =
    Math.round(
      reconPayments
        .filter((p) => p.status === 'VERIFIED')
        .reduce((sum, p) => sum + Math.max(0, Number(p.verified_amount ?? p.amount) || 0), 0) * 100
    ) / 100;
  const totalOutstandingValue = partyCreditRecords.reduce((sum, p) => sum + p.total_liability, 0);

  const gstInvoicesCount = invoices.filter((i) => i.invoice_type === 'REGISTERED_GST').length;
  const cashInvoicesCount = invoices.filter((i) => i.invoice_type === 'CASH_NON_GST').length;
  const lockedInvoicesCount = invoices.filter((i) => i.is_locked).length;

  const cashSettledInvoices = invoices.filter((i) => getInvoicePaymentInfo(i).category === 'CASH');
  const onlineSettledInvoices = invoices.filter((i) => {
    const cat = getInvoicePaymentInfo(i).category;
    return cat === 'ONLINE' || cat === 'MIXED';
  });
  const cashInvoicedValue = cashSettledInvoices.reduce((sum, i) => sum + i.total_amount, 0);
  const onlineInvoicedValue = onlineSettledInvoices.reduce((sum, i) => sum + i.total_amount, 0);
  const zohoExportedCount = invoices.filter((i) => Boolean(i.zoho_exported_at)).length;

  const pendingPaymentsCount = reconPayments.filter((p) => isPendingPaymentStatus(p.status)).length;
  const pendingAdminApprovalPaymentsCount = reconPayments.filter((p) => p.status === 'PENDING_ADMIN_APPROVAL').length;
  const verifiedPaymentsCount = reconPayments.filter((p) => p.status === 'VERIFIED').length;

  // Zoho JSON API Payload Builder
  const generateZohoInvoicesJsonPayload = (targetInv?: Invoice | null) => {
    const list = targetInv ? [targetInv] : invoices;
    const payload = {
      organization_id: activeTenant?.id || 'ORGANIZATION',
      generated_at: new Date().toISOString(),
      total_records: list.length,
      invoices: list.map((inv) => {
        const payInfo = getInvoicePaymentInfo(inv);
        const ord = orders.find((o) => o.id === inv.order_id);
        const ret = retailers.find((r) => r.id === inv.retailer_id);
        const dist = distributors.find((d) => d.id === inv.retailer_id);
        const partyGstin = ret?.gstin || dist?.gstin || '';
        const netTotal = getInvoiceNetTotal(inv);
        return {
          invoice_number: inv.invoice_number,
          invoice_type: inv.invoice_type,
          customer_id: inv.retailer_id || '',
          customer_name: resolvePartyDisplayName(inv.retailer_id, inv.retailer_name),
          customer_gstin: partyGstin || (inv.invoice_type === 'REGISTERED_GST' ? 'PENDING_GSTIN' : 'URP_UNREGISTERED'),
          invoice_date: inv.invoice_date,
          due_date: inv.due_date,
          settlement_payment_mode: payInfo.category,
          primary_payment_mode: payInfo.primaryMode,
          zoho_exported_at: inv.zoho_exported_at || null,
          financial_summary: {
            subtotal_taxable_inr: inv.subtotal,
            cgst_inr: inv.cgst,
            sgst_inr: inv.sgst,
            igst_inr: inv.igst,
            total_amount_inr: inv.total_amount,
            paid_amount_inr: inv.paid_amount,
            credit_note_discount_inr: inv.is_credit_note_discount ? inv.credit_note_discount_amount || 0 : 0,
            outstanding_balance_inr: Math.max(0, netTotal - (Number(inv.paid_amount) || 0)),
            is_locked_and_reconciled: !!inv.is_locked,
          },
          compliance: {
            e_way_bill_no: inv.e_way_bill_no || null,
            irn_no: inv.irn_no || null,
          },
          linked_payments: payInfo.linkedPayments.map((p) => ({
            payment_number: p.payment_number,
            payment_mode: p.payment_mode,
            reference_utr: p.reference_number,
            amount_inr: p.amount,
            payment_date: p.payment_date,
            status: p.status,
            collector: p.collector_name || 'N/A',
          })),
          line_items: ord
            ? (ord.lines || []).map((l) => ({
                sku_code: skus.find((s) => s.id === l.sku_id)?.code || l.sku_id,
                sku_name: l.sku_name,
                quantity: l.quantity,
                unit_price_inr: l.unit_price,
                line_total_inr: l.total,
                is_below_cost_claim: l.is_below_cost,
              }))
            : [],
        };
      }),
    };
    return JSON.stringify(payload, null, 2);
  };

  // Export Zoho Books JSON file and record real zoho_exported_at timestamp
  const handleExportZohoJsonFile = (targetInv?: Invoice | null) => {
    const list = targetInv ? [targetInv] : invoices;
    if (list.length === 0) {
      showBillingBanner('error', 'No invoices available to export.');
      return;
    }
    const jsonContent = generateZohoInvoicesJsonPayload(targetInv);
    const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const dateSlug = new Date().toISOString().split('T')[0];
    link.setAttribute(
      'download',
      targetInv
        ? `Zoho_Books_Invoice_${targetInv.invoice_number}_${dateSlug}.json`
        : `Zoho_Books_Invoices_Export_${dateSlug}.json`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    const exportedAt = new Date().toISOString();
    list.forEach((inv) => {
      updateInvoiceMetadata(inv.id, { zoho_exported_at: exportedAt });
    });
    setIsZohoSyncModalOpen(false);
    showBillingBanner(
      'success',
      `Exported Zoho Books JSON for ${list.length} invoice(s). Marked export timestamp (${new Date(exportedAt).toLocaleTimeString('en-IN')}).`
    );
  };

  // Parties Exceeding Approved Credit Limit (Fund Shortage > 0)
  const creditExceededParties = partyCreditRecords.filter((p) => p.fund_shortage > 0);

  // Resolve original actor attribution without mutating immutable historical records
  const resolveActorDisplayName = (actorIdOrName?: string | null, fallbackName?: string | null): string => {
    const rawId = (actorIdOrName || '').trim();
    const rawName = (fallbackName || '').trim();
    if (rawId) {
      const matched = users.find(
        (u) => u.id === rawId || (u.firestore_doc_id && u.firestore_doc_id === rawId)
      );
      if (matched?.name) return matched.name;
    }
    if (rawName) {
      const matchedByRef = users.find(
        (u) => u.id === rawName || (u.firestore_doc_id && u.firestore_doc_id === rawName)
      );
      if (matchedByRef?.name) return matchedByRef.name;
      return rawName;
    }
    return rawId;
  };

  const isDifferentFromCurrentActor = (actorId?: string | null, actorName?: string | null): boolean => {
    if (!currentUser) return false;
    const rawId = (actorId || '').trim();
    const rawName = (actorName || '').trim();
    if (!rawId && !rawName) return false;

    const currentIds = new Set(
      [currentUser.id, currentUser.firestore_doc_id]
        .filter((v): v is string => Boolean(v && v.trim()))
        .map((v) => v.trim())
    );
    if (rawId && currentIds.has(rawId)) return false;
    if (rawName && currentIds.has(rawName)) return false;

    const resolvedName = resolveActorDisplayName(rawId, rawName).trim().toLowerCase();
    const currentName = (currentUser.name || '').trim().toLowerCase();
    if (resolvedName && currentName && resolvedName === currentName) return false;

    const genericLabels = new Set([
      'admin / sub-admin',
      'billing executive',
      'office staff',
      'field collector',
      'desk',
      'dispatcher / office',
    ]);
    if (!rawId && genericLabels.has(resolvedName)) return false;

    return Boolean(resolvedName);
  };

  // Open Invoice Modal for a DELIVERED Order
  const handleOpenInvoiceModal = (ord: Order) => {
    if (!isBillingExec) {
      showBillingBanner('error', 'Only Billing Executive, Sub-Admin, or Admin can generate invoices.');
      return;
    }
    if (ord.status !== 'DELIVERED') {
      showBillingBanner(
        'error',
        `Invoicing Blocked: Order ${ord.order_number} is currently "${ord.status}". Stock must be marked DELIVERED first.`
      );
      return;
    }
    setInvoiceModalOrder(ord);
    setInvoiceModalError(null);
    setInvModalType(ord.order_invoicing_type === 'UNREGISTERED_CASH' ? 'CASH_NON_GST' : 'REGISTERED_GST');
    setInvDiscountType('NONE');
    setInvDiscountValue('');
    setInvCreditNoteNum('');
    setInvCreditNoteReason('');
    setInvRecordPayEnabled(false);
    setInvRecordPayMode('UPI');
    setInvRecordPayAmount(String(Math.round((ord.final_billable_amount ?? ord.total_amount ?? 0) * 100) / 100));
    setInvRecordPayRef('');
    const initialIssued: Record<string, number> = {};
    (ord.lines || []).forEach((l) => {
      const key = l.id || l.sku_id;
      initialIssued[key] = Math.max(
        0,
        Number(l.issued_qty ?? l.issued_quantity ?? l.delivered_qty ?? l.verified_quantity ?? l.quantity) || 0
      );
    });
    setInvLineIssuedQty(initialIssued);
    setInvShortSupplyReason(ord.short_delivery_reason || ord.excess_delivery_reason || '');
  };

  // Auto-open Generate Invoice modal when deep-linked from BE Home Ready to Invoice queue
  useEffect(() => {
    if (!initialOrderId) return;
    const targetOrder = orders.find((o) => o.id === initialOrderId);
    if (targetOrder) {
      setActiveTab('READY_TO_INVOICE');
      if (targetOrder.status === 'DELIVERED') {
        handleOpenInvoiceModal(targetOrder);
      } else {
        showBillingBanner(
          'info',
          `Order ${targetOrder.order_number} is currently ${targetOrder.status}. Mark it DELIVERED before invoicing.`
        );
      }
      if (onConsumeInitialOrder) onConsumeInitialOrder();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOrderId, orders.length]);

  // Generate Invoice Handler (Strictly gated to DELIVERED orders; supports Flat/Percent Discount -> Auto Credit Note)
  const handleCreateInvoiceFromOrder = async (
    ord: Order,
    type: InvoiceType,
    discountOpts?: {
      discountType: 'NONE' | 'FLAT' | 'PERCENT';
      discountValue: number;
      rawDiscountInput?: string;
      creditNoteNumber?: string;
      creditNoteReason?: string;
      lineIssuedQty?: Record<string, number>;
      supplyAmendmentReason?: string;
    }
  ) => {
    setInvoiceModalError(null);
    if (ord.status !== 'DELIVERED') {
      const msg = `Invoicing Blocked: Order ${ord.order_number} is in "${ord.status}" status. Mark it DELIVERED first.`;
      setInvoiceModalError(msg);
      showBillingBanner('error', msg);
      return;
    }

    const cfsUser = resolveCfsUserForInvoice(
      { order_id: ord.id, company_id: ord.company_id } as Partial<Invoice>,
      ord,
      users,
      distributors
    );

    const lineOverrides = discountOpts?.lineIssuedQty;
    let hasAmendedQty = false;
    const amendedOrderForBilling: Order = lineOverrides
      ? {
          ...ord,
          lines: (ord.lines || []).map((l) => {
            const key = l.id || l.sku_id;
            const overrideVal =
              lineOverrides[key] ?? lineOverrides[l.id] ?? lineOverrides[l.sku_id];
            if (overrideVal === undefined || overrideVal === null || Number.isNaN(Number(overrideVal))) {
              return l;
            }
            const nextIssued = Math.max(0, Math.round(Number(overrideVal) * 100) / 100);
            const currIssued = Math.max(
              0,
              Number(l.issued_qty ?? l.issued_quantity ?? l.delivered_qty ?? l.verified_quantity ?? l.quantity) || 0
            );
            if (nextIssued !== currIssued) {
              hasAmendedQty = true;
            }
            return {
              ...l,
              issued_qty: nextIssued,
              issued_quantity: nextIssued,
            };
          }),
        }
      : ord;

    const billSummary = computeIssuedQtyBillingSummary(amendedOrderForBilling, skus);
    const trimmedSupplyReason = (discountOpts?.supplyAmendmentReason || '').trim();
    if (
      hasAmendedQty &&
      billSummary.hasSupplyVariance &&
      !trimmedSupplyReason &&
      !ord.short_delivery_reason &&
      !ord.excess_delivery_reason
    ) {
      const msg = 'Enter a Short / Excess Supply Reason before generating the invoice.';
      setInvoiceModalError(msg);
      showBillingBanner('error', msg);
      return;
    }

    const grossTotal =
      hasAmendedQty
        ? billSummary.finalBillableAmount
        : billSummary.finalBillableAmount || Math.round((Number(ord.total_amount) || 0) * 100) / 100;
    const tax = type === 'REGISTERED_GST' ? billSummary.gstAmount : 0;
    const subtotal = type === 'REGISTERED_GST' ? billSummary.taxableSubtotal : grossTotal;

    const dType = discountOpts?.discountType || 'NONE';
    let dVal = Math.max(0, Number(discountOpts?.discountValue) || 0);
    if (dType !== 'NONE') {
      const rawStr = (discountOpts?.rawDiscountInput ?? String(discountOpts?.discountValue ?? '')).trim();
      const parsedVal = Number(rawStr);
      if (!rawStr || Number.isNaN(parsedVal) || parsedVal <= 0) {
        const msg =
          dType === 'FLAT'
            ? 'Enter a valid flat discount amount greater than ₹0.'
            : 'Enter a valid discount percentage greater than 0%.';
        setInvoiceModalError(msg);
        showBillingBanner('error', msg);
        return;
      }
      if (dType === 'PERCENT' && parsedVal > 100) {
        const msg = 'Discount percentage cannot exceed 100%.';
        setInvoiceModalError(msg);
        showBillingBanner('error', msg);
        return;
      }
      if (dType === 'FLAT' && parsedVal > grossTotal + 0.01) {
        const msg = `Flat discount (₹${parsedVal.toLocaleString('en-IN')}) cannot exceed gross invoice total (₹${grossTotal.toLocaleString('en-IN')}).`;
        setInvoiceModalError(msg);
        showBillingBanner('error', msg);
        return;
      }
      if (!discountOpts?.creditNoteNumber?.trim()) {
        const msg = 'Auto Credit Note # is required when applying a discount.';
        setInvoiceModalError(msg);
        showBillingBanner('error', msg);
        return;
      }
      if (!discountOpts?.creditNoteReason?.trim()) {
        const msg = 'Discount / Credit Note Reason is required when applying a discount.';
        setInvoiceModalError(msg);
        showBillingBanner('error', msg);
        return;
      }
      dVal = Math.round(parsedVal * 100) / 100;
    }

    let discountAmt = 0;
    if (dType === 'FLAT') {
      discountAmt = Math.min(grossTotal, Math.round(dVal * 100) / 100);
    } else if (dType === 'PERCENT') {
      discountAmt = Math.min(grossTotal, Math.round(((grossTotal * dVal) / 100) * 100) / 100);
    }
    const netTotal = Math.max(0, Math.round((grossTotal - discountAmt) * 100) / 100);
    const hasCN = discountAmt > 0;
    const cnNumber = hasCN
      ? discountOpts?.creditNoteNumber?.trim() || (await fetchNextSequentialDocNumber('CN'))
      : null;

    const resolvedOrderRole = resolveEffectiveOrderSourceRole(ord, users, distributors);
    const resolvedPartyId =
      ord.retailer_id ||
      cfsUser?.id ||
      ord.commission_agent_id ||
      (resolvedOrderRole === 'DISTRIBUTOR' ? ord.created_by_user_id : '') ||
      '';

    const sequentialInvNumber = await fetchNextSequentialDocNumber('INV');
    const newInv: Invoice = {
      id: `inv_${Date.now()}`,
      tenant_id: activeTenant.id,
      invoice_number: sequentialInvNumber,
      invoice_type: type,
      order_id: ord.id,
      company_id: ord.company_id,
      retailer_id: resolvedPartyId,
      retailer_name: resolvePartyDisplayName(resolvedPartyId || ord.created_by_user_id, ord.retailer_name_raw),
      cfs_user_id: cfsUser?.id ?? null,
      dispatch_point_id: ord.dispatch_point_id,
      subtotal,
      cgst: type === 'REGISTERED_GST' ? billSummary.cgst : 0,
      sgst: type === 'REGISTERED_GST' ? billSummary.sgst : 0,
      igst: 0,
      gross_amount: grossTotal,
      discount_type: dType,
      discount_value: dVal,
      total_amount: netTotal,
      paid_amount: 0,
      status: netTotal === 0 ? 'PAID' : 'UNPAID',
      invoice_date: new Date().toISOString(),
      created_at: new Date().toISOString(),
      due_date: new Date(Date.now() + activeTenantSettings.credit_days_threshold * 86400000).toISOString(),
      e_way_bill_no: undefined,
      irn_no: undefined,
      is_locked: false,
      verified_by: currentUser?.name || 'Billing Executive',
      verified_at: new Date().toISOString(),
      is_credit_note_discount: hasCN,
      credit_note_discount_amount: discountAmt,
      credit_note_number: cnNumber,
      credit_note_reason: hasCN ? discountOpts?.creditNoteReason?.trim() || 'Invoice Discount Credit Note' : null,
    };

    let inlinePayment: Payment | null = null;
    if (invRecordPayEnabled) {
      const payAmt = Number(invRecordPayAmount) || 0;
      const cleanRef = invRecordPayRef.trim();
      if (payAmt > 0 && (invRecordPayMode === 'CASH' || cleanRef)) {
        const sequentialPayNumber = await fetchNextSequentialDocNumber('PAY');
        inlinePayment = {
          id: `pmt_${Date.now()}_${Math.floor(Math.random() * 100)}`,
          tenant_id: activeTenant.id,
          payment_number: sequentialPayNumber,
          retailer_id: newInv.retailer_id,
          retailer_name: newInv.retailer_name,
          amount: payAmt,
          submitted_amount: payAmt,
          verified_amount: null,
          amount_variance: null,
          discrepancy_status: 'NONE',
          payment_mode: invRecordPayMode,
          reference_number: cleanRef || 'CASH-ON-INVOICE',
          bank_name: null,
          payment_date: new Date().toISOString(),
          matched_invoice_id: newInv.id,
          status: 'PENDING',
          collector_name: currentUser?.name || activeRole || 'Billing Executive',
          submitted_by_user_id: currentUser?.id || null,
          submitted_by_name: currentUser?.name || activeRole || null,
          cash_status: invRecordPayMode === 'CASH' ? 'IN_SAFE' : undefined,
          notes: `Recorded inline during invoicing for ${newInv.invoice_number}`,
        };
      }
    }

    let res: { success: boolean; pendingApproval?: boolean; requestId?: string; invoice?: Invoice; error?: string };
    try {
      const resolvedSupplyReason =
        trimmedSupplyReason || ord.short_delivery_reason || ord.excess_delivery_reason || null;
      res = await addInvoice(
        newInv,
        {
          role: activeRole,
          userId: currentUser?.id,
          userName: currentUser?.name || activeRole,
        },
        inlinePayment,
        hasAmendedQty || billSummary.hasSupplyVariance
          ? {
              lineIssuedQty: lineOverrides,
              shortDeliveryReason: billSummary.shortUnits > 0 ? resolvedSupplyReason : null,
              excessDeliveryReason: billSummary.excessUnits > 0 ? resolvedSupplyReason : null,
            }
          : undefined
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error while posting invoice.';
      setInvoiceModalError(msg);
      showBillingBanner('error', msg);
      return;
    }

    if (res && !res.success) {
      const msg = res.error || 'Failed to generate invoice.';
      setInvoiceModalError(msg);
      showBillingBanner('error', msg);
      return;
    }

    const confirmedInvNumber = res?.invoice?.invoice_number || newInv.invoice_number;
    setInvoiceModalError(null);
    setInvRecordPayEnabled(false);
    setInvRecordPayAmount('');
    setInvRecordPayRef('');
    setInvoiceModalOrder(null);
    if (res?.pendingApproval) {
      showBillingBanner(
        'info',
        `Invoice ${confirmedInvNumber} saved & LOCKED at gross ₹${grossTotal.toLocaleString('en-IN')}. Credit Note #${cnNumber} (-₹${discountAmt.toLocaleString('en-IN')}) routed to Admin / Sub-Admin Approval Queue — Party Ledger remains unchanged until approved.${inlinePayment ? ' Payment recorded as PENDING verification.' : ''}`
      );
      return;
    }

    showBillingBanner(
      'success',
      hasCN
        ? `Invoice ${confirmedInvNumber} (Net ₹${netTotal.toLocaleString('en-IN')}) & Credit Note #${cnNumber} (-₹${discountAmt.toLocaleString('en-IN')}) approved & posted to All Invoices & Party Ledger.${inlinePayment ? ' Payment recorded as PENDING verification.' : ''}`
        : `Invoice ${confirmedInvNumber} (₹${netTotal.toLocaleString('en-IN')}) generated and added to All Invoices.${inlinePayment ? ' Payment recorded as PENDING verification.' : ''}`
    );
  };

  // Open Edit Order Modal (Permanently locked post-PO)
  const handleOpenEditOrder = (ord: Order) => {
    showBillingBanner(
      'error',
      `Post-PO Lock: Order ${ord.order_number} items, quantities, and Master PTR rates cannot be modified after BE verification. Final billing locks automatically to Dispatcher issued_qty × Master PTR.`
    );
  };

  // Save Edited Order (Permanently locked post-PO)
  const handleSaveEditedOrder = () => {
    setSelectedOrderForEdit(null);
    showBillingBanner(
      'error',
      'Post-PO Lock: Direct order line/rate edits are blocked. Use Credit Note discounts (Admin-approved) for post-delivery commercial adjustments.'
    );
  };

  // Record Payment Submit Handler (From All Invoices tab)
  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const party =
      partyCreditRecords.find((p) => p.id === payRetailerId || p.matchIds.includes(payRetailerId)) ||
      partyCreditRecords[0];
    if (!party) {
      showBillingBanner('error', 'Please select a valid party from the Credit Gate before recording a payment.');
      return;
    }

    const amt = Number(payAmount) || 0;
    if (amt <= 0) {
      showBillingBanner('error', 'Please enter a valid collection amount greater than zero.');
      return;
    }

    const cleanRef = payRef.trim();
    if (payMode !== 'CASH' && !cleanRef) {
      showBillingBanner('error', `Reference / UTR / Cheque number is required for ${payMode} payments.`);
      return;
    }

    const matchedInv = selectedInvoiceForPayment;
    const isAutoSettle = isAccountant && payAutoVerify;
    const sequentialPayNumber = await fetchNextSequentialDocNumber('PAY');

    const newPayment: Payment = {
      id: `pmt_${Date.now()}`,
      tenant_id: activeTenant.id,
      payment_number: sequentialPayNumber,
      retailer_id: party.id,
      retailer_name: party.name,
      amount: amt,
      submitted_amount: amt,
      verified_amount: isAutoSettle ? amt : null,
      amount_variance: isAutoSettle ? 0 : null,
      discrepancy_status: isAutoSettle ? 'NONE' : 'NONE',
      payment_mode: payMode,
      reference_number: payMode === 'CASH' ? cleanRef : cleanRef,
      bank_name: null,
      payment_date: new Date().toISOString(),
      matched_invoice_id: matchedInv ? matchedInv.id : null,
      status: isAutoSettle ? 'VERIFIED' : 'PENDING',
      collector_name: currentUser?.name || activeRole || 'Billing Staff',
      submitted_by_user_id: currentUser?.id || null,
      submitted_by_name: currentUser?.name || activeRole || null,
      cash_status: payMode === 'CASH' ? 'IN_SAFE' : undefined,
      notes: payNotes,
    };

    const addRes = addPayment(newPayment);
    if (addRes && !addRes.success) {
      showBillingBanner('error', addRes.error || 'Duplicate or invalid payment reference.');
      return;
    }

    setIsRecordPaymentOpen(false);
    setSelectedInvoiceForPayment(null);
    setPayNotes('');
    setPayRef('');

    if (isAutoSettle) {
      showBillingBanner('success', `Payment ${newPayment.payment_number} (₹${amt.toLocaleString('en-IN')}) recorded & VERIFIED. Party credit updated.`);
    } else {
      showBillingBanner('info', `Collection Entry ${newPayment.payment_number} recorded as PENDING for Credit & Payments verification.`);
    }
  };

  // Open Mark Partial Payment Modal on Invoice
  const handleOpenPartialPayInvoice = (inv: Invoice) => {
    if (inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL') {
      showBillingBanner(
        'error',
        `Invoice ${inv.invoice_number} is locked pending Admin / Sub-Admin approval of Credit Note #${inv.pending_credit_note_number || ''}.`
      );
      return;
    }
    const netTotal = getInvoiceNetTotal(inv);
    const remainingDue = Math.max(0, netTotal - (inv.paid_amount || 0));
    setEditingInvoicePartial(inv);
    if (isAccountant) {
      setPartialPayAmount(inv.paid_amount > 0 ? inv.paid_amount : Math.round(netTotal * 0.5));
    } else {
      setPartialPayAmount(remainingDue > 0 ? remainingDue : 0);
    }
    setPartialPayMode('CASH');
    setPartialPayRef(`PARTIAL-${Math.floor(100000 + Math.random() * 900000)}`);
  };

  // Save Partial Payment Amount on Invoice
  const handleSavePartialPayInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingInvoicePartial) return;

    const amt = Number(partialPayAmount) || 0;
    const netTotal = getInvoiceNetTotal(editingInvoicePartial);
    const prevPaid = Number(editingInvoicePartial.paid_amount) || 0;
    const remainingDue = Math.max(0, netTotal - prevPaid);

    if (!isAccountant) {
      if (amt <= 0 || amt > remainingDue) {
        showBillingBanner(
          'error',
          `Enter a collection amount between ₹1 and remaining due ₹${remainingDue.toLocaleString('en-IN')}.`
        );
        return;
      }
      // store.ts queues a PENDING Payment of delta without mutating invoice.paid_amount until verified
      updateInvoicePaidAmount(editingInvoicePartial.id, prevPaid + amt, partialPayMode, partialPayRef);
      showBillingBanner(
        'info',
        `Collection of ₹${amt.toLocaleString('en-IN')} against ${editingInvoicePartial.invoice_number} queued as PENDING for Accounts verification. Invoice paid balance updates once verified.`
      );
      setEditingInvoicePartial(null);
      return;
    }

    updateInvoicePaidAmount(editingInvoicePartial.id, amt, partialPayMode, partialPayRef);
    const remaining = Math.max(0, netTotal - amt);
    const newStatus = amt >= netTotal ? 'PAID' : amt > 0 ? 'PARTIAL' : 'UNPAID';

    showBillingBanner(
      'success',
      `Invoice ${editingInvoicePartial.invoice_number} updated (${newStatus}). Remaining Balance: ₹${remaining.toLocaleString('en-IN')}.`
    );
    setEditingInvoicePartial(null);
  };

  // Toggle Lock Invoice (Billing Executive / Sub-Admin / Admin)
  const handleToggleLockInvoice = (inv: Invoice) => {
    if (!isBillingExec) {
      showBillingBanner('error', 'Only Billing Executive, Sub-Admin, or Admin can lock/unlock invoices.');
      return;
    }
    if (inv.is_locked && inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL') {
      showBillingBanner(
        'error',
        `Invoice ${inv.invoice_number} is locked pending Admin / Sub-Admin approval of discount / Credit Note #${inv.pending_credit_note_number || ''}.`
      );
      return;
    }
    toggleLockInvoice(inv.id, currentUser?.name || activeRole || 'Accounts Exec');
    const newState = !inv.is_locked;
    showBillingBanner('info', `Invoice ${inv.invoice_number} is now ${newState ? 'LOCKED & RECONCILED' : 'UNLOCKED for editing'}.`);
  };

  // Export Payments formatted for Zoho Books / Zoho Finance
  const handleExportZohoPayments = () => {
    const headers = [
      'Payment Date',
      'Payment Number',
      'Customer Name',
      'Payment Mode',
      'Amount (INR)',
      'Reference Number',
      'Invoice Number',
      'Deposit Account',
      'Verification Status',
      'Collector Name',
      'Notes'
    ];

    const rows = b2bPayments.map((p) => {
      const matchedInv = invoices.find((inv) => inv.id === p.matched_invoice_id);
      return [
        `"${p.payment_date}"`,
        `"${p.payment_number}"`,
        `"${p.retailer_name?.replace(/"/g, '""') || 'Direct Outlet'}"`,
        `"${p.payment_mode}"`,
        p.amount,
        `"${p.reference_number || ''}"`,
        `"${matchedInv ? matchedInv.invoice_number : ''}"`,
        `"${p.payment_mode === 'CASH' ? 'Undeposited Cash Safe' : 'Main Bank Account'}"`,
        `"${p.status}"`,
        `"${p.collector_name || ''}"`,
        `"${(p.notes || '').replace(/"/g, '""')}"`
      ].join(',');
    });

    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Zoho_Finance_Payments_Export_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Export Sales Invoices Register (respecting All Invoices active filters when non-empty)
  const handleExportZohoSalesRegister = () => {
    const sourceList = filteredInvoices.length > 0 ? filteredInvoices : invoices;
    const headers = [
      'Invoice Date',
      'Invoice Number',
      'Customer Name',
      'GSTIN',
      'Invoice Type',
      'Subtotal / Taxable (INR)',
      'CGST (INR)',
      'SGST (INR)',
      'IGST (INR)',
      'Gross Amount (INR)',
      'Credit Note Discount (INR)',
      'Credit Note Number',
      'Net Payable Total (INR)',
      'Paid Amount (INR)',
      'Outstanding Balance (INR)',
      'Invoice Status',
      'E-Way Bill No',
      'IRN / e-Invoice No',
      'Reconciled & Locked'
    ];

    const rows = sourceList.map((inv) => {
      const ret = retailers.find((r) => r.id === inv.retailer_id);
      const dist = distributors.find((d) => d.id === inv.retailer_id);
      const partyGstin = ret?.gstin || dist?.gstin || '';
      const gstin = partyGstin || (inv.invoice_type === 'REGISTERED_GST' ? 'PENDING_GSTIN' : 'URP (Unregistered)');
      const cnAmt = inv.is_credit_note_discount ? Number(inv.credit_note_discount_amount) || 0 : 0;
      const grossAmt = inv.gross_amount ?? inv.total_amount;
      const netAmt = getInvoiceNetTotal(inv);
      const remaining = Math.max(0, netAmt - inv.paid_amount);

      return [
        `"${inv.invoice_date}"`,
        `"${inv.invoice_number}"`,
        `"${(resolvePartyDisplayName(inv.retailer_id, inv.retailer_name) || 'Party').replace(/"/g, '""')}"`,
        `"${gstin}"`,
        `"${inv.invoice_type}"`,
        inv.subtotal,
        inv.cgst,
        inv.sgst,
        inv.igst,
        grossAmt,
        cnAmt,
        `"${inv.credit_note_number || ''}"`,
        netAmt,
        inv.paid_amount,
        remaining,
        `"${inv.status}"`,
        `"${inv.e_way_bill_no || ''}"`,
        `"${inv.irn_no || ''}"`,
        `"${inv.is_locked ? 'YES' : 'NO'}"`
      ].join(',');
    });

    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `All_Invoices_Register_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    const exportedAt = new Date().toISOString();
    invoices.forEach((inv) => {
      updateInvoiceMetadata(inv.id, { zoho_exported_at: exportedAt });
    });
    showBillingBanner('success', `Exported Sales Register CSV for ${invoices.length} invoice(s).`);
  };

  // Open Punch Order Modal
  const handleOpenPunchOrder = () => {
    punchSubmitLockRef.current = false;
    setIsPunchSubmitting(false);
    punchClientRequestIdRef.current = generateClientRequestId('ord_bi');
    const firstRetId = retailers[0]?.id || partyCreditRecords[0]?.id || '';
    const firstComp = companies[0];
    const compSkus = firstComp ? skus.filter((s) => s.company_id === firstComp.id) : skus;
    const firstSku = compSkus[0] || skus[0];
    setPunchRetailerId(firstRetId);
    setPunchCompanyId(firstComp ? firstComp.id : 'ALL');
    setPunchSkuId(firstSku ? firstSku.id : '');
    setPunchQty(50);
    setPunchUnitPrice(firstSku ? firstSku.selling_price : 100);
    setIsPunchOrderOpen(true);
  };

  // Submit Punch Store Order
  const handleCreatePunchOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (punchSubmitLockRef.current) return;
    punchSubmitLockRef.current = true;
    setIsPunchSubmitting(true);

    try {
      if (!currentUser?.id) {
        showBillingBanner('error', 'Authentication required: Please sign in before punching an order.');
        return;
      }
      const retObj = retailerById.get(punchRetailerId);
      const partyObj = partyCreditRecords.find((p) => p.id === punchRetailerId || p.matchIds.includes(punchRetailerId));
      const resolvedParty = retObj
        ? { id: retObj.id, name: retObj.name, channel: retObj.channel || 'GT', beat_name: retObj.beat_name || 'Central Beat', commission_agent_id: (retObj as any).commission_agent_id }
        : partyObj
          ? { id: partyObj.id, name: partyObj.name, channel: partyObj.category === 'DISTRIBUTOR' ? 'DISTRIBUTOR' as const : 'GT' as const, beat_name: partyObj.routeOrLocation || 'Central Beat', commission_agent_id: partyObj.linkedUserId }
          : null;
      const targetSku = skuById.get(punchSkuId) || skus[0];
      if (!resolvedParty || !targetSku) return;

      const qty = Math.max(1, Number(punchQty) || 1);
      const rate = Math.max(0, Number(punchUnitPrice) || targetSku.selling_price);
      if (!isCreditNoteApprover && rate < targetSku.selling_price) {
        showBillingBanner(
          'error',
          `Price Reduction Blocked: Billing Executives cannot punch orders below SKU billing rate (₹${targetSku.selling_price}). Issue a Credit Note discount after invoicing so it routes for Admin / Sub-Admin approval.`
        );
        return;
      }

      const landing = targetSku.landing_price;
      const isBelow = rate < landing;
      const lineTotal = qty * rate;

      const orderId = `ord_punch_${Date.now()}`;
      const inclusive = recalculateOrderInclusiveTax(
        [
          {
            id: `ol_punch_${Date.now()}_1`,
            tenant_id: activeTenant.id,
            order_id: orderId,
            sku_id: targetSku.id,
            sku_name: targetSku.name,
            quantity: qty,
            verified_quantity: qty,
            unit_price: rate,
            landing_price: landing,
            total: lineTotal,
            is_below_cost: isBelow,
            expected_claim_total: isBelow ? (landing - rate) * qty : 0,
          },
        ],
        skus,
        { useVerifiedQty: false }
      );

      const sequentialOrderNumber = await fetchNextSequentialDocNumber('ORD');
      const resolvedCfsId =
        resolvedParty.commission_agent_id ||
        users?.find((u) => u.role === 'COMMISSION_AGENT')?.id ||
        null;
      const newOrder: Order = {
        id: orderId,
        tenant_id: activeTenant.id,
        order_number: sequentialOrderNumber,
        client_request_id: punchClientRequestIdRef.current,
        channel: resolvedParty.channel,
        company_id: targetSku.company_id,
        retailer_id: resolvedParty.id,
        retailer_name_raw: resolvedParty.name,
        beat_name: resolvedParty.beat_name,
        dispatch_point_id: resolveDispatchPointIdForCompany(targetSku.company_id, companies, dispatchPoints),
        created_by_user_id: currentUser.id,
        commission_agent_id: resolvedCfsId,
        commission_agent_name: resolvedCfsId
          ? (userById.get(resolvedCfsId)?.name || 'Commission Agent')
          : undefined,
        order_date: new Date().toISOString(),
        delivery_date: new Date(Date.now() + 86400000).toISOString(),
        status: 'PUNCHED',
        total_amount: inclusive.totalAmount,
        total_payable: inclusive.totalAmount,
        tax_amount: inclusive.taxAmount,
        gst_amount: inclusive.taxAmount,
        taxable_subtotal: inclusive.taxableSubtotal,
        gross_subtotal: inclusive.taxableSubtotal,
        is_tax_inclusive: true,
        has_below_cost_lines: isBelow,
        lines: inclusive.lines,
      };

      addOrder(newOrder);
      punchClientRequestIdRef.current = generateClientRequestId('ord_bi');
      setIsPunchOrderOpen(false);
      showBillingBanner('success', `New Store Order ${newOrder.order_number} punched for ${resolvedParty.name} & added to Billing Queue.`);
    } finally {
      punchSubmitLockRef.current = false;
      setIsPunchSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {billingBanner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            billingBanner.type === 'success'
              ? 'bg-success-subtle border-success-border text-success-fg'
              : billingBanner.type === 'error'
                ? 'bg-destructive-subtle border-destructive-border text-destructive-fg'
                : 'bg-info-subtle border-info-border text-info-fg'
          }`}
        >
          <span>{billingBanner.message}</span>
          <button
            type="button"
            onClick={() => setBillingBanner(null)}
            className="text-xs font-bold opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}
      {/* Unified Module Header */}
      <PageHeader
        icon={Receipt}
        title="Billing, Invoicing & Financial Accounting Console"
        actions={
          <>
            <button
              onClick={handleExportZohoSalesRegister}
              className={`${THEME_CLASSES.buttonSecondary} text-xs flex items-center gap-1.5`}
              title="Export GST Sales Register CSV formatted for Zoho Books or Tally ERP 9"
            >
              <FileSpreadsheet size={15} className="text-success-fg" /> Sales Register (Zoho/Tally)
            </button>
            <button
              onClick={handleExportZohoPayments}
              className={`${THEME_CLASSES.buttonPrimary} text-xs flex items-center gap-1.5`}
              title="Export Payment Receipts CSV formatted for Zoho Finance"
            >
              <Download size={15} /> Export Payments (Zoho)
            </button>
          </>
        }
      />

      {/* Financial KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Total Invoiced Value"
          value={formatINR(totalInvoicedValue)}
          subtitle={`${gstInvoicesCount} GST | ${cashInvoicesCount} Cash Invoices`}
          icon={FileText}
          status="info"
        />
        <KPICard
          title="Reconciled Bank Collections"
          value={formatINR(totalCollectedValue)}
          subtitle={`${verifiedPaymentsCount} Verified | ${pendingPaymentsCount} Pending Reconciliation`}
          icon={CheckCircle2}
          status="success"
        />
        <KPICard
          title="Accounts Receivable (Outstanding)"
          value={
            totalOutstandingValue < 0
              ? `${formatINR(Math.abs(totalOutstandingValue))} Cr`
              : formatINR(totalOutstandingValue)
          }
          subtitle={
            totalOutstandingValue < 0
              ? 'Party advance / credit balance'
              : `${creditExceededParties.length} Parties with Fund Shortage`
          }
          icon={DollarSign}
          status={totalOutstandingValue < 0 ? 'success' : totalOutstandingValue > 100000 ? 'warning' : 'neutral'}
        />
        <KPICard
          title="Reconciled & Locked Invoices"
          value={`${lockedInvoicesCount} / ${invoices.length}`}
          subtitle={`${lockedInvoicesCount} Invoices Secured against tampering`}
          icon={Lock}
          status="success"
        />
      </div>

      {/* Tab Navigation Bar */}
      <div className="flex border-b border-border gap-1 overflow-x-auto text-xs">
        {!isAccountantOnly && (
          <button
            onClick={() => setActiveTab('VERIFY_ORDERS')}
            className={`px-4 py-2.5 font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'VERIFY_ORDERS'
                ? 'border-brand-solid text-brand-fg bg-brand-subtle'
                : 'border-transparent text-fg-muted hover:text-fg-emphasized'
            }`}
          >
            <CheckCircle2 size={15} /> Verify Orders ({pendingVerificationOrders.length})
          </button>
        )}
        {!isAccountantOnly && (
          <button
            onClick={() => setActiveTab('DISPATCH_SHEET')}
            className={`px-4 py-2.5 font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'DISPATCH_SHEET'
                ? 'border-brand-solid text-brand-fg bg-brand-subtle'
                : 'border-transparent text-fg-muted hover:text-fg-emphasized'
            }`}
          >
            <Truck size={15} /> Dispatch Sheet ({confirmedOrders.length})
            {confirmedOrders.length > 0 && (
              <span className="bg-info-solid text-white text-[10px] px-1.5 py-0.5 rounded-md font-bold tabular-nums">
                {confirmedOrders.length}
              </span>
            )}
          </button>
        )}
        {!isAccountantOnly && (
          <button
            onClick={() => setActiveTab('READY_TO_INVOICE')}
            className={`px-4 py-2.5 font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'READY_TO_INVOICE'
                ? 'border-brand-solid text-brand-fg bg-brand-subtle'
                : 'border-transparent text-fg-muted hover:text-fg-emphasized'
            }`}
          >
            <Receipt size={15} /> Ready to Invoice ({readyToInvoiceOrders.length})
            {readyToInvoiceOrders.length > 0 && (
              <span className="bg-warning-solid text-white text-[10px] px-1.5 py-0.5 rounded-md font-bold tabular-nums">
                {readyToInvoiceOrders.length}
              </span>
            )}
          </button>
        )}
        <button
          onClick={() => setActiveTab('INVOICES')}
          className={`px-4 py-2.5 font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'INVOICES'
              ? 'border-brand-solid text-brand-fg bg-brand-subtle'
              : 'border-transparent text-fg-muted hover:text-fg-emphasized'
          }`}
        >
          <FileText size={15} /> All Invoices ({invoices.length})
        </button>
        <button
          onClick={() => setActiveTab('PAYMENTS')}
          className={`px-4 py-2.5 font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'PAYMENTS'
              ? 'border-brand-solid text-brand-fg bg-brand-subtle'
              : 'border-transparent text-fg-muted hover:text-fg-emphasized'
          }`}
        >
          <DollarSign size={15} /> Payments &amp; UTRs ({reconPayments.length})
          {pendingPaymentsCount > 0 && (
            <span className="bg-warning-solid text-white text-[10px] px-1.5 py-0.5 rounded-md font-bold tabular-nums">
              {pendingPaymentsCount}
            </span>
          )}
        </button>
        {isAccountantOnly && (
          <button
            onClick={() => setActiveTab('APPROVED_CREDIT_NOTES')}
            className={`px-4 py-2.5 font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'APPROVED_CREDIT_NOTES'
                ? 'border-brand-solid text-brand-fg bg-brand-subtle'
                : 'border-transparent text-fg-muted hover:text-fg-emphasized'
            }`}
          >
            <ShieldCheck size={15} /> Approved Credit Notes ({approvedCreditNoteRows.length})
          </button>
        )}
        {isCreditNoteApprover && (
          <button
            onClick={() => setActiveTab('DISCOUNT_APPROVALS')}
            className={`px-4 py-2.5 font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'DISCOUNT_APPROVALS'
                ? 'border-brand-solid text-brand-fg bg-brand-subtle'
                : 'border-transparent text-fg-muted hover:text-fg-emphasized'
            }`}
          >
            <ShieldCheck size={15} /> Approvals: Discounts &amp; Typo Corrections ({pendingCreditNoteApprovalsCount})
            {pendingCreditNoteApprovalsCount > 0 && (
              <span className="bg-warning-solid text-white text-[10px] px-1.5 py-0.5 rounded-md font-bold tabular-nums">
                {pendingCreditNoteApprovalsCount}
              </span>
            )}
          </button>
        )}
      </div>

      {/* TAB 1: ORDER VERIFICATION QUEUE (BILLING EXECUTIVE PRIMARY) */}
      {activeTab === 'VERIFY_ORDERS' && !isAccountantOnly && (
        <div className="space-y-6">
          <BEVerificationDashboard />
        </div>
      )}

      {activeTab === 'DISCOUNT_APPROVALS' && isCreditNoteApprover && (
        <CreditNoteApprovalsPanel onActionComplete={showBillingBanner} />
      )}

      {/* READ-ONLY APPROVED CREDIT NOTES ACCOUNTING TAB (ACCOUNTANT) */}
      {activeTab === 'APPROVED_CREDIT_NOTES' && isAccountantOnly && (() => {
        const q = approvedCnSearch.trim().toLowerCase();
        const filteredRows = approvedCreditNoteRows.filter((row) => {
          if (!q) return true;
          return (
            row.creditNoteNumber.toLowerCase().includes(q) ||
            row.partyName.toLowerCase().includes(q) ||
            row.invoiceNumber.toLowerCase().includes(q) ||
            row.approvedBy.toLowerCase().includes(q) ||
            row.reason.toLowerCase().includes(q)
          );
        });
        const totalGross = filteredRows.reduce((s, r) => s + r.grossAmount, 0);
        const totalCnAmt = filteredRows.reduce((s, r) => s + r.creditNoteAmount, 0);
        const totalNet = filteredRows.reduce((s, r) => s + r.netPayable, 0);

        const handleExportApprovedCreditNotesCsv = () => {
          const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
          const headers = [
            'Credit Note #',
            'Party Name',
            'Invoice #',
            'Gross Amount (INR)',
            'Credit Note Amount (INR)',
            'Net Payable (INR)',
            'Approved By',
            'Approved At (IST)',
            'Reason',
          ];
          const csvRows = filteredRows.map((r) =>
            [
              esc(r.creditNoteNumber),
              esc(r.partyName),
              esc(r.invoiceNumber),
              r.grossAmount.toFixed(2),
              r.creditNoteAmount.toFixed(2),
              r.netPayable.toFixed(2),
              esc(r.approvedBy),
              esc(formatBestISTDateTime(r.fallbackTimestamps)),
              esc(r.reason),
            ].join(',')
          );
          downloadCsvFile(
            [headers.join(','), ...csvRows].join('\n'),
            `Approved_Credit_Notes_${getISTDateString()}.csv`
          );
        };

        return (
          <div className="space-y-4">
            <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-3`}>
              <div>
                <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                  <ShieldCheck size={17} className="text-success-fg" />
                  Approved Credit Notes ({filteredRows.length})
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-2.5 text-fg-subtle" />
                  <input
                    type="text"
                    value={approvedCnSearch}
                    onChange={(e) => setApprovedCnSearch(e.target.value)}
                    placeholder="Search CN #, party, invoice..."
                    className={`${THEME_CLASSES.input} pl-8 pr-3 py-1.5 text-xs w-60`}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleExportApprovedCreditNotesCsv}
                  disabled={filteredRows.length === 0}
                  className={`${THEME_CLASSES.buttonSecondary} text-xs inline-flex items-center gap-1.5 disabled:opacity-50`}
                >
                  <FileSpreadsheet size={13} className="text-success-fg" /> Export Credit Notes (CSV)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className={`${THEME_CLASSES.card} p-3`}>
                <div className="text-[11px] uppercase tracking-wider text-fg-muted font-medium">Gross Invoice Value</div>
                <div className="text-base font-bold font-mono tabular-nums text-fg-emphasized mt-1">
                  ₹{totalGross.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
              <div className="bg-warning-subtle border border-warning-border p-3 rounded-xl">
                <div className="text-[11px] uppercase tracking-wider text-warning-fg font-medium">Total Credit Note Adjustment</div>
                <div className="text-base font-bold font-mono tabular-nums text-warning-fg mt-1">
                  -₹{totalCnAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
              <div className="bg-success-subtle border border-success-border p-3 rounded-xl">
                <div className="text-[11px] uppercase tracking-wider text-success-fg font-medium">Net Payable Total</div>
                <div className="text-base font-bold font-mono tabular-nums text-success-fg mt-1">
                  ₹{totalNet.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
            </div>

            <div className={THEME_CLASSES.tableWrapper}>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-fg">
                  <thead>
                    <tr className={THEME_CLASSES.tableHeadRow}>
                      <th className="py-3 px-4">Credit Note #</th>
                      <th className="py-3 px-4">Party Name</th>
                      <th className="py-3 px-4">Invoice #</th>
                      <th className="py-3 px-4 text-right">Gross Amount</th>
                      <th className="py-3 px-4 text-right">Credit Note Amount</th>
                      <th className="py-3 px-4 text-right">Net Payable</th>
                      <th className="py-3 px-4">Approved By</th>
                      <th className="py-3 px-4">IST Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-xs text-fg-muted">
                          No approved credit notes match the current filter.
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map((row) => (
                        <tr key={row.id} className={THEME_CLASSES.tableRow}>
                          <td className="py-3 px-4 font-mono font-bold text-brand-fg whitespace-nowrap">
                            {row.creditNoteNumber}
                          </td>
                          <td className="py-3 px-4 font-semibold text-fg-emphasized">
                            {row.partyName}
                            {row.reason && (
                              <div className="text-[10px] text-fg-muted font-normal mt-0.5 max-w-xs truncate" title={row.reason}>
                                {row.reason}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono text-fg whitespace-nowrap">
                            {row.invoiceNumber}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-fg-muted">
                            ₹{row.grossAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-warning-fg">
                            -₹{row.creditNoteAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-success-fg">
                            ₹{row.netPayable.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="py-3 px-4 text-fg-emphasized whitespace-nowrap">
                            <span className={THEME_CLASSES.badgeSuccess}>{row.approvedBy}</span>
                            {isDifferentFromCurrentActor(row.approvedByUserId, row.approvedBy) && (
                              <div className="mt-1">
                                <span className={THEME_CLASSES.badgeInfo}>
                                  Actioned by: {resolveActorDisplayName(row.approvedByUserId, row.approvedBy)}
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px] text-fg-muted tabular-nums whitespace-nowrap">
                            {formatBestISTDateTime(row.fallbackTimestamps)}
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

      {/* TAB: READY TO INVOICE (STRICTLY DELIVERED ORDERS ONLY) */}
      {activeTab === 'READY_TO_INVOICE' && !isAccountantOnly && (
        <div className="space-y-4">
          <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-3`}>
            <div>
              <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                <Receipt size={17} className="text-warning-fg" />
                Ready to Invoice — Delivered Orders Only ({readyToInvoiceOrders.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('INVOICES')}
              className={`${THEME_CLASSES.buttonSecondary} text-xs flex items-center gap-1.5`}
            >
              <FileText size={14} className="text-brand-fg" /> View All Invoices ({invoices.length}) &rarr;
            </button>
          </div>

          {readyToInvoiceOrders.length === 0 ? (
            <div className="p-10 text-center bg-surface border border-dashed border-border-strong rounded-xl text-xs text-fg-muted">
              <CheckCircle2 size={28} className="mx-auto text-fg-subtle mb-2" />
              <div className="text-sm font-bold text-fg-emphasized">No Delivered Orders Awaiting Invoicing</div>
            </div>
          ) : (
            <div className={THEME_CLASSES.tableWrapper}>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-fg">
                  <thead>
                    <tr className={THEME_CLASSES.tableHeadRow}>
                      <th className="py-3 px-4">Order # &amp; Delivery Date</th>
                      <th className="py-3 px-4">Party / Outlet</th>
                      <th className="py-3 px-4">Dispatch Point &amp; Source</th>
                      <th className="py-3 px-4">Delivery Proof / By</th>
                      <th className="py-3 px-4 text-center">Billing Type</th>
                      <th className="py-3 px-4 text-right">Locked Issued Value</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedReadyToInvoiceOrders.map((ord) => {
                      const billSummary = computeIssuedQtyBillingSummary(ord, skus);
                      const dpObj = dispatchPoints.find((d) => d.id === ord.dispatch_point_id);
                      const isCash = ord.order_invoicing_type === 'UNREGISTERED_CASH';

                      return (
                        <tr key={ord.id} className={THEME_CLASSES.tableRow}>
                          <td className="py-3 px-4">
                            <div className="font-mono font-bold text-fg-emphasized">{ord.order_number}</div>
                            <div className="text-[11px] text-success-fg tabular-nums">
                              Delivered: {formatBestISTDateTime([ord.delivered_at, ord.dispatched_at, ord.created_at, ord.order_date])}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-fg-emphasized">{ord.retailer_name_raw}</div>
                            <div className="text-[11px] text-fg-muted">
                              {formatHumanRole(ord.channel)} • {(ord.lines || []).length} SKUs • {billSummary.issuedQty} issued / {billSummary.orderedQty} ord pcs
                            </div>
                            {ord.verified_by_user_id && isDifferentFromCurrentActor(ord.verified_by_user_id) && (
                              <div className="mt-1">
                                <span className={THEME_CLASSES.badgeInfo}>
                                  Actioned by: {resolveActorDisplayName(ord.verified_by_user_id)}
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="text-fg-emphasized font-medium">{dpObj?.name || 'Dispatch Point'}</div>
                            <span
                              className={`inline-block mt-1 ${
                                ord.fulfillment_source === 'DEPOT_STOCK'
                                  ? THEME_CLASSES.badgeSuccess
                                  : THEME_CLASSES.badgeInfo
                              }`}
                            >
                              {ord.fulfillment_source === 'DEPOT_STOCK' ? 'DEPOT STOCK' : 'PRINCIPAL PO'}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <div className="text-fg-emphasized">{ord.delivered_by || 'Dispatcher / Office'}</div>
                            {ord.delivery_proof_ref && (
                              <div className="text-[11px] font-mono text-fg-muted">Ref: {ord.delivery_proof_ref}</div>
                            )}
                            {(ord.delivery_modified || (ord.undelivered_total_qty || 0) > 0) && (() => {
                              const expSum = (ord.lines || []).reduce(
                                (s, l) => s + Number(l.expected_qty ?? l.verified_quantity ?? l.quantity ?? 0),
                                0
                              );
                              const delSum = (ord.lines || []).reduce(
                                (s, l) => s + Number(l.delivered_qty ?? l.issued_qty ?? l.verified_quantity ?? l.quantity ?? 0),
                                0
                              );
                              const undel = ord.undelivered_total_qty ?? Math.max(0, expSum - delSum);
                              return (
                                <div className="mt-1.5 inline-flex flex-col gap-0.5 px-2 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800 text-[10px]">
                                  <span className="font-semibold">
                                    Modified at Delivery (-{undel} units)
                                  </span>
                                  <span>
                                    Expected {expSum} → Delivered {delSum} · By {ord.delivery_modified_by || ord.delivered_by || 'Staff'} at{' '}
                                    {formatBestISTDateTime([ord.delivery_modified_at, ord.delivered_at])}
                                  </span>
                                  {ord.short_delivery_reason && (
                                    <span className="opacity-90">Reason: {ord.short_delivery_reason}</span>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span className={isCash ? THEME_CLASSES.badgePending : THEME_CLASSES.badgeInfo}>
                              {isCash ? 'Cash Non-GST' : 'Registered GST'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            <div className="font-bold text-success-fg">
                              {formatINR(billSummary.finalBillableAmount)}
                            </div>
                            {billSummary.hasSupplyVariance && (
                              <div className="text-[10px] space-x-1 mt-0.5">
                                <span className="text-fg-subtle">Ord: {formatINR(billSummary.orderedTotal)}</span>
                                {billSummary.excessUnits > 0 && (
                                  <span className="text-warning-fg font-semibold">+{billSummary.excessUnits} Excess</span>
                                )}
                                {billSummary.shortUnits > 0 && (
                                  <span className="text-info-fg font-semibold">-{billSummary.shortUnits} Short</span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            {isBillingExec ? (
                              <button
                                type="button"
                                onClick={() => handleOpenInvoiceModal(ord)}
                                className={`${THEME_CLASSES.buttonPrimary} text-xs inline-flex items-center gap-1.5`}
                              >
                                <Receipt size={13} /> Generate Invoice
                              </button>
                            ) : (
                              <span className={THEME_CLASSES.badgeNeutral}>
                                <Lock size={11} /> Billing Exec Only
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <TablePagination
                totalItems={readyToInvoiceOrders.length}
                currentPage={safeReadyPage}
                pageSize={readyOrdersPageSize}
                onPageChange={setReadyOrdersPage}
                onPageSizeChange={(nextSize) => {
                  setReadyOrdersPageSize(nextSize);
                  setReadyOrdersPage(1);
                }}
                itemLabel="orders"
              />
            </div>
          )}
        </div>
      )}

      {/* TAB: MORNING DISPATCHER CONSIGNMENTS & SKU-vs-PARTY MATRIX */}
      {activeTab === 'DISPATCH_SHEET' && !isAccountantOnly && (
        <div className="space-y-6">
          {/* Header Banner */}
          <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-4`}>
            <div className="flex items-start gap-3 max-w-3xl">
              <div className="p-2.5 bg-info-subtle text-info-fg rounded-xl border border-info-border mt-0.5">
                <Truck size={20} />
              </div>
              <div>
                <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-info-fg">
                  <span>{isViewingPastDispatchDate ? 'Historical Dispatch Batch' : 'Daily Dispatch Batch'} ({dispatchDateFilter})</span>
                  <span className={THEME_CLASSES.badgeInfo}>{dispatchManifestOrders.length} Orders</span>
                </div>
                <h3 className="text-sm font-bold text-fg-emphasized mt-0.5">
                  Dispatch Point Consolidated Load Sheet
                </h3>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleExportSkuPartyMatrixCsv()}
                className={`${THEME_CLASSES.buttonSuccess} text-xs flex items-center gap-1.5`}
                title="Export SKU-vs-Party Dispatch Sheet Matrix CSV (strictly scoped per Dispatch Point -> Principal Company mapping)"
              >
                <FileSpreadsheet size={14} /> Export SKU-vs-Party Matrix (CSV)
              </button>
              <button
                type="button"
                onClick={handleExportMorningDispatcherSheetCsv}
                className={`${THEME_CLASSES.buttonPrimary} text-xs flex items-center gap-1.5`}
                title="Download flat order-line morning dispatcher load sheet as CSV"
              >
                <Download size={14} /> Export Flat Load Sheet (CSV)
              </button>
              <button
                type="button"
                disabled={freshDispatchOrders.length === 0}
                onClick={() => setConfirmFinalizeOpen(true)}
                className="px-3.5 py-2 rounded-lg bg-warning-solid hover:bg-warning-emph disabled:opacity-40 text-white font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                title="Mark all pending orders on the selected dispatch date as Dispatched and close this batch"
              >
                <CheckCircle2 size={14} /> Mark Selected Date Dispatched / Finalize Batch ({freshDispatchOrders.length})
              </button>
              <button
                type="button"
                onClick={handleSendManifestToDispatcher}
                className="px-3.5 py-2 rounded-lg bg-success-subtle text-success-fg border border-success-border hover:bg-success-muted font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                title="CONFIRMED orders for the active dispatch date are live in the Dispatcher Mobile App"
              >
                <CheckCircle2 size={14} /> Auto-Synced ({freshDispatchOrders.length})
              </button>
            </div>
          </div>

          {/* Inline Batch Finalization Confirmation Banner */}
          {confirmFinalizeOpen && (
            <div className="p-3.5 bg-warning-subtle border border-warning-border rounded-xl text-xs text-warning-fg flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertOctagon size={16} className="text-warning-fg shrink-0" />
                <span>
                  Finalize Dispatch Batch <strong>{dispatchDateFilter}</strong>? This will mark{' '}
                  <strong className="tabular-nums">{freshDispatchOrders.length}</strong> pending order(s) as{' '}
                  <strong>DISPATCHED</strong>, auto-adjust depot inventory for Depot Stock orders, and clear them from the fresh load sheet.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmFinalizeOpen(false)}
                  className={`${THEME_CLASSES.buttonSecondary} text-xs`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleFinalizeSelectedDateBatch}
                  className="px-3.5 py-1.5 rounded-lg bg-warning-solid hover:bg-warning-emph text-white font-semibold text-xs transition-colors cursor-pointer"
                >
                  Confirm &amp; Finalize Batch
                </button>
              </div>
            </div>
          )}

          {dispatchFeedback && (
            <div className="p-3 bg-success-subtle border border-success-border rounded-xl text-xs text-success-fg flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <CheckCircle2 size={14} className="text-success-fg shrink-0" />
                {dispatchFeedback}
              </span>
              <button
                type="button"
                onClick={() => setDispatchFeedback(null)}
                className="text-success-fg hover:text-fg-emphasized p-0.5"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* View Mode, Batch Date, Dispatch Point & Filter Controls Bar */}
          <div className={`${THEME_CLASSES.card} p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs`}>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-1 bg-muted p-1 rounded-lg border border-border">
                <button
                  type="button"
                  onClick={() => setDispatchViewMode('MATRIX')}
                  className={`px-3 py-1.5 rounded-md font-semibold text-xs flex items-center gap-1.5 transition-colors ${
                    dispatchViewMode === 'MATRIX'
                      ? 'bg-brand-solid text-white'
                      : 'text-fg-muted hover:text-fg-emphasized'
                  }`}
                >
                  <Table2 size={13} /> SKU-vs-Party Matrix
                </button>
                <button
                  type="button"
                  onClick={() => setDispatchViewMode('GROUPED')}
                  className={`px-3 py-1.5 rounded-md font-semibold text-xs flex items-center gap-1.5 transition-colors ${
                    dispatchViewMode === 'GROUPED'
                      ? 'bg-brand-solid text-white'
                      : 'text-fg-muted hover:text-fg-emphasized'
                  }`}
                >
                  <Layers size={13} /> Grouped Load Cards
                </button>
              </div>

              {/* Dispatch Date Quick Presets & Date Picker */}
              <div className="flex items-center gap-1.5 bg-muted p-1 rounded-lg border border-border flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    manualDispatchDateRef.current = true;
                    setDispatchDateFilter(tomorrowIST);
                    setDispatchStatusScope('CONFIRMED_ONLY');
                  }}
                  className={`px-2.5 py-1 rounded-md font-semibold text-xs flex items-center gap-1 transition-colors cursor-pointer ${
                    dispatchDateFilter === tomorrowIST
                      ? 'bg-brand-solid text-white'
                      : 'text-fg-muted hover:text-fg-emphasized'
                  }`}
                >
                  <Calendar size={12} /> Tomorrow ({tomorrowIST})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    manualDispatchDateRef.current = true;
                    setDispatchDateFilter(todayIST);
                    setDispatchStatusScope('ALL_POST_PO');
                  }}
                  className={`px-2.5 py-1 rounded-md font-semibold text-xs transition-colors cursor-pointer ${
                    dispatchDateFilter === todayIST
                      ? 'bg-brand-solid text-white'
                      : 'text-fg-muted hover:text-fg-emphasized'
                  }`}
                >
                  Today ({todayIST})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    manualDispatchDateRef.current = true;
                    setDispatchDateFilter(yesterdayIST);
                    setDispatchStatusScope('ALL_POST_PO');
                  }}
                  className={`px-2.5 py-1 rounded-md font-semibold text-xs transition-colors cursor-pointer ${
                    dispatchDateFilter === yesterdayIST
                      ? 'bg-brand-solid text-white'
                      : 'text-fg-muted hover:text-fg-emphasized'
                  }`}
                >
                  Yesterday ({yesterdayIST})
                </button>
                <input
                  type="date"
                  value={dispatchDateFilter}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    if (!nextDate) return;
                    manualDispatchDateRef.current = true;
                    setDispatchDateFilter(nextDate);
                    if (nextDate <= todayIST) {
                      setDispatchStatusScope('ALL_POST_PO');
                    }
                  }}
                  className="bg-surface border border-border-strong rounded-md px-2 py-1 text-xs text-fg-emphasized font-mono"
                  aria-label="Dispatch batch date"
                />
              </div>

              {dispatchViewMode === 'GROUPED' && (
                <div className="flex items-center gap-1 bg-muted p-1 rounded-lg border border-border">
                  <button
                    type="button"
                    onClick={() => setDispatchGroupBy('PARTY')}
                    className={`px-2.5 py-1 rounded-md font-semibold text-xs flex items-center gap-1 transition-colors ${
                      dispatchGroupBy === 'PARTY'
                        ? 'bg-brand-solid text-white'
                        : 'text-fg-muted hover:text-fg-emphasized'
                    }`}
                  >
                    <Building size={12} /> Party
                  </button>
                  <button
                    type="button"
                    onClick={() => setDispatchGroupBy('AGENT')}
                    className={`px-2.5 py-1 rounded-md font-semibold text-xs flex items-center gap-1 transition-colors ${
                      dispatchGroupBy === 'AGENT'
                        ? 'bg-brand-solid text-white'
                        : 'text-fg-muted hover:text-fg-emphasized'
                    }`}
                  >
                    <Users size={12} /> Agent
                  </button>
                  <button
                    type="button"
                    onClick={() => setDispatchGroupBy('BEAT')}
                    className={`px-2.5 py-1 rounded-md font-semibold text-xs flex items-center gap-1 transition-colors ${
                      dispatchGroupBy === 'BEAT'
                        ? 'bg-brand-solid text-white'
                        : 'text-fg-muted hover:text-fg-emphasized'
                    }`}
                  >
                    <Truck size={12} /> Beat
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-fg-muted font-medium flex items-center gap-1">
                  <Warehouse size={13} className="text-info-fg" /> Dispatch Point:
                </span>
                <select
                  value={dispatchPointFilter}
                  onChange={(e) => setDispatchPointFilter(e.target.value)}
                  className={`${THEME_CLASSES.select} py-1.5 text-xs`}
                >
                  <option value="ALL">All Dispatch Points (Segregated Sheets)</option>
                  {dispatchPoints.map((dp) => {
                    const mappedCount = companies.filter((c) => c.dispatch_point_id === dp.id).length;
                    return (
                      <option key={dp.id} value={dp.id}>
                        {dp.name} ({dp.code}) — {mappedCount} Co.
                      </option>
                    );
                  })}
                  <option value={UNMAPPED_DISPATCH_POINT_ID}>⚠ Unmapped Dispatch Point</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-fg-muted font-medium">Order Scope:</span>
                <select
                  value={isViewingPastDispatchDate ? 'ALL_POST_PO' : dispatchStatusScope}
                  disabled={isViewingPastDispatchDate}
                  onChange={(e) => setDispatchStatusScope(e.target.value as any)}
                  className={`${THEME_CLASSES.select} py-1.5 text-xs disabled:opacity-80`}
                >
                  {!isViewingPastDispatchDate && (
                    <option value="CONFIRMED_ONLY">Fresh Un-dispatched ({freshDispatchOrders.length})</option>
                  )}
                  <option value="ALL_POST_PO">
                    {isViewingPastDispatchDate
                      ? `All Scheduled & Dispatched on Date (${dispatchManifestOrders.length})`
                      : `Include Dispatched on Date (${dispatchManifestOrders.length})`}
                  </option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-fg-muted font-medium">Company:</span>
                <select
                  value={dispatchCompanyFilter}
                  onChange={(e) => setDispatchCompanyFilter(e.target.value)}
                  className={`${THEME_CLASSES.select} py-1.5 text-xs`}
                >
                  <option value="ALL">All Mapped Companies</option>
                  {companies
                    .filter((c) => dispatchPointFilter === 'ALL' || c.dispatch_point_id === dispatchPointFilter)
                    .map((c) => (
                      <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
                    ))}
                </select>
              </div>
            </div>
          </div>

          {/* VIEW 1: SKU-vs-PARTY MATRIX PER DISPATCH POINT */}
          {dispatchViewMode === 'MATRIX' ? (
            !dispatchPointMatrices.some((m) => m.rows.length > 0) ? (
              dispatchManifestOrders.length === 0 ? (
                <div className="p-8 text-center text-fg-muted bg-surface border border-dashed border-border-strong rounded-xl text-xs space-y-2">
                  <Table2 size={28} className="mx-auto text-fg-subtle" />
                  <div className="text-fg-emphasized font-semibold text-sm">
                    No SKU-vs-Party matrix entries found for {dispatchDateFilter}
                  </div>
                </div>
              ) : (
                <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Table2 size={16} className="text-info-fg" />
                      <h4 className="text-sm font-bold text-fg-emphasized">
                        Order Manifest for {dispatchDateFilter}
                      </h4>
                      <span className={`${THEME_CLASSES.badgeInfo} font-mono tabular-nums`}>
                        {dispatchManifestOrders.length} Order(s)
                      </span>
                    </div>
                  </div>
                  <div className={THEME_CLASSES.tableWrapper}>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className={`${THEME_CLASSES.tableHeadRow} text-[10px]`}>
                            <th className="py-2.5 px-3">Order #</th>
                            <th className="py-2.5 px-3">Batch Date</th>
                            <th className="py-2.5 px-3">Party / Outlet</th>
                            <th className="py-2.5 px-3">Dispatch Point</th>
                            <th className="py-2.5 px-3">Source</th>
                            <th className="py-2.5 px-3 text-center">Status</th>
                            <th className="py-2.5 px-3 text-right">Amount (₹)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border text-fg">
                          {dispatchManifestOrders.map((ord) => {
                            const effectiveDpId =
                              ord.dispatch_point_id && ord.dispatch_point_id !== UNMAPPED_DISPATCH_POINT_ID
                                ? ord.dispatch_point_id
                                : resolveOrderPrimaryDispatchPointId(ord, companies, skus, dispatchPoints);
                            const dpLabel = getDispatchPointDisplayLabel(effectiveDpId, dispatchPoints);
                            const effDate = getOrderEffectiveDispatchDate(ord);
                            return (
                              <tr key={ord.id || ord.order_number} className={THEME_CLASSES.tableRow}>
                                <td className="py-2 px-3">
                                  <div className="font-mono font-bold text-brand-fg">{ord.order_number}</div>
                                  <div className="text-[10px] text-fg-muted">{(ord.lines || []).length} SKUs</div>
                                </td>
                                <td className="py-2 px-3 font-mono text-fg tabular-nums">
                                  {formatISTDateOnly(effDate)}
                                </td>
                                <td className="py-2 px-3">
                                  <div className="font-semibold text-fg-emphasized">{ord.retailer_name_raw}</div>
                                  <div className="text-[10px] text-fg-muted">
                                    {ord.beat_name || 'General'} • {ord.commission_agent_name || ord.order_raiser_name || formatHumanRole(ord.channel)}
                                  </div>
                                </td>
                                <td className="py-2 px-3 font-medium text-fg">{dpLabel}</td>
                                <td className="py-2 px-3">
                                  <span className={ord.fulfillment_source === 'DEPOT_STOCK' ? THEME_CLASSES.badgeSuccess : THEME_CLASSES.badgeInfo}>
                                    {ord.fulfillment_source === 'DEPOT_STOCK' ? 'Depot Stock' : 'Principal PO'}
                                  </span>
                                </td>
                                <td className="py-2 px-3 text-center">
                                  <span className={getStatusBadgeClasses(ord.status)}>{ord.status}</span>
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-bold text-success-fg tabular-nums">
                                  {formatINR(ord.total_amount || 0)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )
            ) : (
              <div className="space-y-5">
                {dispatchPointMatrices.map((matrix) => (
                  <div
                    key={matrix.dispatchPointId}
                    className={`${THEME_CLASSES.card} p-4 space-y-3`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Warehouse
                            size={16}
                            className={matrix.dispatchPointId === UNMAPPED_DISPATCH_POINT_ID ? 'text-destructive-fg' : 'text-info-fg'}
                          />
                          <h4
                            className={`text-sm font-bold ${
                              matrix.dispatchPointId === UNMAPPED_DISPATCH_POINT_ID ? 'text-destructive-fg' : 'text-fg-emphasized'
                            }`}
                          >
                            {matrix.dispatchPointName}{' '}
                            <span
                              className={`font-mono text-xs ${
                                matrix.dispatchPointId === UNMAPPED_DISPATCH_POINT_ID ? 'text-warning-fg' : 'text-info-fg'
                              }`}
                            >
                              ({matrix.dispatchPointCode})
                            </span>
                          </h4>
                          <span className={THEME_CLASSES.badgeSuccess}>
                            {matrix.rows.length} SKUs × {matrix.parties.length} Parties
                          </span>
                          <span className={`${THEME_CLASSES.badgeInfo} font-mono tabular-nums`}>
                            {matrix.grandTotalQuantity.toLocaleString()} Total Pcs
                          </span>
                        </div>
                        <div className="text-[11px] text-fg-muted">
                          {matrix.dispatchPointId === UNMAPPED_DISPATCH_POINT_ID ? (
                            <span className="text-warning-fg font-semibold">
                              Exception: Map Principal Company ➔ Dispatch Point in Setup to route these SKUs to an active hub.
                            </span>
                          ) : (
                            <>
                              Mapped Principal Companies:{' '}
                              <span className="text-fg-emphasized font-semibold">
                                {matrix.mappedCompanyNames.length > 0
                                  ? matrix.mappedCompanyNames.join(', ')
                                  : 'None mapped'}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleExportSkuPartyMatrixCsv(matrix.dispatchPointId)}
                        disabled={matrix.rows.length === 0}
                        className={`${THEME_CLASSES.buttonSuccess} text-xs flex items-center gap-1.5 disabled:opacity-40`}
                      >
                        <Download size={13} /> Export {matrix.dispatchPointCode} Matrix CSV
                      </button>
                    </div>

                    {matrix.rows.length === 0 ? (
                      <div className="p-4 text-center text-xs text-fg-muted bg-muted rounded-xl border border-border">
                        No confirmed order lines for companies mapped to {matrix.dispatchPointName}.
                      </div>
                    ) : (
                      <div className="overflow-x-auto border border-border rounded-lg">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-muted border-b border-border text-fg font-semibold">
                              <th className="py-2.5 px-3 sticky left-0 bg-muted z-10 border-r border-border min-w-[220px]">
                                SKU Name (Column A)
                              </th>
                              {matrix.parties.map((party) => (
                                <th
                                  key={party.partyKey}
                                  className="py-2.5 px-3 text-right border-r border-border min-w-[140px]"
                                  title={`Beat: ${party.beatName || 'N/A'} | Orders: ${party.orderNumbers.join(', ')}`}
                                >
                                  <div className="text-fg-emphasized font-bold leading-tight">{party.partyName}</div>
                                  <div className="text-[10px] text-info-fg font-normal">
                                    {party.raiserRoleLabel}
                                    {party.raiserName && party.raiserName !== party.partyName ? `: ${party.raiserName}` : ''}
                                  </div>
                                </th>
                              ))}
                              <th className="py-2.5 px-3 text-right bg-muted font-bold text-warning-fg min-w-[100px]">
                                Total Qty
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border text-fg">
                            {matrix.rows.map((row) => (
                              <tr key={row.skuId || row.skuName} className="hover:bg-muted/60 transition-colors">
                                <td className="py-2 px-3 sticky left-0 bg-surface z-10 border-r border-border">
                                  <div className="font-semibold text-fg-emphasized">{row.skuName}</div>
                                  <div className="text-[10px] text-fg-muted font-mono">
                                    {row.companyCode} • {row.skuCode} • {row.packSize}
                                  </div>
                                </td>
                                {matrix.parties.map((party) => {
                                  const cellQty = row.quantitiesByPartyKey[party.partyKey] || 0;
                                  return (
                                    <td
                                      key={party.partyKey}
                                      className={`py-2 px-3 text-right font-mono tabular-nums border-r border-border ${
                                        cellQty > 0 ? 'text-fg-emphasized font-bold' : 'text-fg-subtle'
                                      }`}
                                    >
                                      {cellQty > 0 ? cellQty : '—'}
                                    </td>
                                  );
                                })}
                                <td className="py-2 px-3 text-right font-mono font-bold text-success-fg tabular-nums">
                                  {row.totalQuantity.toLocaleString()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr className="bg-muted border-t-2 border-border-strong font-mono font-bold text-xs tabular-nums">
                              <td className="py-2.5 px-3 sticky left-0 bg-muted z-10 border-r border-border text-warning-fg">
                                TOTAL QTY
                              </td>
                              {matrix.parties.map((party) => (
                                <td
                                  key={party.partyKey}
                                  className="py-2.5 px-3 text-right border-r border-border text-info-fg"
                                >
                                  {party.totalQuantity.toLocaleString()}
                                </td>
                              ))}
                              <td className="py-2.5 px-3 text-right text-success-fg">
                                {matrix.grandTotalQuantity.toLocaleString()}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )
          ) : dispatchManifestOrders.length === 0 ? (
            <div className="p-8 text-center text-fg-muted bg-surface border border-dashed border-border-strong rounded-xl text-xs space-y-2">
              <Truck size={28} className="mx-auto text-fg-subtle" />
              <div className="text-fg-emphasized font-semibold text-sm">
                No dispatch orders found for {dispatchDateFilter}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Calculate Grouped Data */}
              {(() => {
                // Grouping Map
                const groups: Record<
                  string,
                  { key: string; label: string; sublabel: string; orders: Order[] }
                > = {};

                dispatchManifestOrders.forEach((o) => {
                  let groupKey = '';
                  let groupLabel = '';
                  let groupSub = '';

                  if (dispatchGroupBy === 'PARTY') {
                    groupKey = o.retailer_name_raw || 'Unknown Party';
                    groupLabel = o.retailer_name_raw;
                    groupSub = `Beat: ${o.beat_name} | Channel: ${o.channel}`;
                  } else if (dispatchGroupBy === 'AGENT') {
                    const raiserRole = resolveEffectiveOrderSourceRole(o, users, distributors);
                    const raiserUser = users.find((u) => u.id === o.created_by_user_id || u.id === o.commission_agent_id);
                    const raiserName =
                      o.order_raiser_name ||
                      (raiserRole === 'COMMISSION_AGENT' ? o.commission_agent_name : undefined) ||
                      raiserUser?.name ||
                      (raiserRole === 'DISTRIBUTOR' ? o.retailer_name_raw : 'Field Rep');
                    const rolePrefix =
                      raiserRole === 'SALES_EXECUTIVE'
                        ? 'Sales Executive'
                        : raiserRole === 'DISTRIBUTOR'
                          ? 'Distributor'
                          : raiserRole === 'BE_DIRECT'
                            ? 'Direct / BE'
                            : 'Commission Agent';
                    const idKey = o.created_by_user_id || o.commission_agent_id || raiserName;
                    const raiserCode = raiserUser ? ` (${resolveDisplayUserCode(raiserUser)})` : '';
                    groupKey = `${raiserRole}_${idKey}`;
                    groupLabel = `${rolePrefix}: ${raiserName}${raiserCode}`;
                    groupSub = `Beat: ${o.beat_name}`;
                  } else {
                    groupKey = o.beat_name || 'General Route';
                    groupLabel = `Route / Beat: ${o.beat_name}`;
                    groupSub = `Channel: ${o.channel}`;
                  }

                  if (!groups[groupKey]) {
                    groups[groupKey] = {
                      key: groupKey,
                      label: groupLabel,
                      sublabel: groupSub,
                      orders: [],
                    };
                  }
                  groups[groupKey].orders.push(o);
                });

                const groupList = Object.values(groups);

                const groupCards = groupList.map((grp) => {
                  // Build SKU line items aggregation for this group (strictly filtered by DP & Company)
                  const skuMap: Record<
                    string,
                    { code: string; name: string; pack: string; quantity: number; unit_price: number; total: number }
                  > = {};

                  grp.orders.forEach((ord) => {
                    (ord.lines || []).forEach((l) => {
                      if (dispatchPointFilter !== 'ALL' && !doesOrderLineBelongToDispatchPoint(l, ord, dispatchPointFilter, companies, skus)) {
                        return;
                      }
                      if (dispatchCompanyFilter !== 'ALL' && getEffectiveLineCompanyId(l, ord, skus) !== dispatchCompanyFilter) {
                        return;
                      }
                      const skuObj = skus.find((s) => s.id === l.sku_id);
                      if (!skuMap[l.sku_id]) {
                        skuMap[l.sku_id] = {
                          code: skuObj?.code || 'SKU-00',
                          name: l.sku_name,
                          pack: skuObj?.pack_size || '1x12',
                          quantity: 0,
                          unit_price: Number(l.unit_price) || 0,
                          total: 0,
                        };
                      }
                      const qty = Number(l.issued_qty ?? l.delivered_qty ?? l.verified_quantity ?? l.quantity) || 0;
                      const tot = l.total != null && !isNaN(Number(l.total)) ? Number(l.total) : qty * (Number(l.unit_price) || 0);
                      skuMap[l.sku_id].quantity += qty;
                      skuMap[l.sku_id].total += tot;
                    });
                  });

                  const skuLines = Object.values(skuMap);
                  if (skuLines.length === 0) return null;
                  const groupTotalQty = skuLines.reduce((s, r) => s + r.quantity, 0);
                  const groupTotalVal = skuLines.reduce((s, r) => s + r.total, 0);
                  const isGroupExpanded = expandedGroupKey === grp.key;

                  return (
                    <div
                      key={grp.key}
                      className={`${THEME_CLASSES.card} p-4 space-y-3`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                        <div className="flex items-center gap-3">
                          <div className="p-2.5 bg-info-subtle text-info-fg rounded-xl border border-info-border">
                            {dispatchGroupBy === 'PARTY' ? <Building size={18} /> : dispatchGroupBy === 'AGENT' ? <Users size={18} /> : <Truck size={18} />}
                          </div>
                          <div>
                            <h4 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                              {grp.label}
                              <span className={`${THEME_CLASSES.badgeInfo} font-mono tabular-nums`}>
                                {grp.orders.length} Order(s)
                              </span>
                            </h4>
                            <p className="text-xs text-fg-muted mt-0.5 tabular-nums">
                              {grp.sublabel} | <span className="text-success-fg font-bold">{(groupTotalQty || 0).toLocaleString()} Pcs</span> | Total Value: <span className="text-fg-emphasized font-semibold">₹{(groupTotalVal || 0).toLocaleString('en-IN')}</span>
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleCopyPartyConsignmentText(grp.label, grp.orders)}
                            className={`${THEME_CLASSES.buttonSecondary} text-xs flex items-center gap-1.5`}
                            title="Copy formatted manifest text for WhatsApp/Email sharing with dispatcher"
                          >
                            <Copy size={13} /> Copy Manifest
                          </button>
                          <button
                            onClick={() => setExpandedGroupKey(isGroupExpanded ? null : grp.key)}
                            className={`${THEME_CLASSES.buttonSecondary} text-xs flex items-center gap-1`}
                          >
                            {isGroupExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            {isGroupExpanded ? 'Hide Lines' : 'View Detailed SKUs'}
                          </button>
                        </div>
                      </div>

                      {/* Detailed SKU Breakdown Table */}
                      <div className="overflow-x-auto border border-border rounded-lg">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className={THEME_CLASSES.tableHeadRow}>
                              <th className="py-2 px-3">SKU Code</th>
                              <th className="py-2 px-3">Product Description</th>
                              <th className="py-2 px-3">Pack Size</th>
                              <th className="py-2 px-3 text-right">Quantity (Pcs)</th>
                              <th className="py-2 px-3 text-right">Unit Rate (₹)</th>
                              <th className="py-2 px-3 text-right">Gross Total (₹)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {skuLines.map((line, idx) => (
                              <tr key={idx} className={`${THEME_CLASSES.tableRow} font-mono text-[11px]`}>
                                <td className="py-2 px-3 font-bold text-info-fg">{line.code}</td>
                                <td className="py-2 px-3 font-sans font-semibold text-fg-emphasized">{line.name}</td>
                                <td className="py-2 px-3 font-sans text-fg-muted">{line.pack}</td>
                                <td className="py-2 px-3 text-right font-bold text-warning-fg tabular-nums">{(line.quantity || 0).toLocaleString()}</td>
                                <td className="py-2 px-3 text-right text-fg tabular-nums">₹{line.unit_price}</td>
                                <td className="py-2 px-3 text-right font-bold text-success-fg tabular-nums">₹{(line.total || 0).toLocaleString('en-IN')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Expanded Orders Included View */}
                      {isGroupExpanded && (
                        <div className="bg-muted border border-border p-3 rounded-xl space-y-2 mt-2">
                          <div className="text-xs font-bold text-fg-emphasized">
                            Orders Included in this Manifest ({grp.orders.length}):
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {grp.orders.map((ord, idx) => (
                              <div
                                key={`${ord.id || ord.order_number}_${idx}`}
                                className="bg-surface border border-border p-2.5 rounded-lg flex items-center justify-between text-xs"
                              >
                                <div>
                                  <div className="font-mono font-bold text-brand-fg flex items-center gap-1.5">
                                    {ord.order_number}
                                    <span className={getStatusBadgeClasses(ord.status)}>
                                      {ord.status}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-fg-muted mt-0.5">
                                    {ord.retailer_name_raw} ({ord.beat_name})
                                  </div>
                                </div>
                                <div className="text-right font-mono tabular-nums">
                                  <div className="text-fg-muted text-[11px]">
                                    {(ord.lines || []).length} SKUs
                                  </div>
                                  <div className="font-bold text-success-fg text-xs">
                                    ₹{(ord.total_amount || 0).toLocaleString('en-IN')}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                }).filter(Boolean);

                if (groupCards.length > 0) {
                  return groupCards;
                }

                return (
                  <div className={`${THEME_CLASSES.card} p-4 space-y-2`}>
                    <div className="text-sm font-bold text-fg-emphasized">
                      Orders Matched for {dispatchDateFilter} ({dispatchManifestOrders.length})
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {dispatchManifestOrders.map((ord, idx) => (
                        <div
                          key={`${ord.id || ord.order_number}_${idx}`}
                          className="bg-surface border border-border p-2.5 rounded-lg flex items-center justify-between text-xs"
                        >
                          <div>
                            <div className="font-mono font-bold text-brand-fg flex items-center gap-1.5">
                              {ord.order_number}
                              <span className={getStatusBadgeClasses(ord.status)}>{ord.status}</span>
                            </div>
                            <div className="text-[11px] text-fg-muted mt-0.5">
                              {ord.retailer_name_raw} ({ord.beat_name || 'General'})
                            </div>
                          </div>
                          <div className="text-right font-mono font-bold text-success-fg tabular-nums">
                            {formatINR(ord.total_amount || 0)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* COLLAPSIBLE PRIOR UN-DISPATCHED BACKLOG SECTION (STRICTLY ISOLATED FROM TOMORROW'S MATRIX) */}
          {priorBacklogOrders.length > 0 && (
            <div className="bg-surface border border-warning-border rounded-xl overflow-hidden">
              <div className="p-4 bg-warning-subtle border-b border-warning-border flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setShowPriorBacklog((prev) => !prev)}
                  className="flex items-center gap-2.5 text-left"
                >
                  <div className="p-2 rounded-lg bg-surface text-warning-fg border border-warning-border">
                    <Clock size={16} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="text-sm font-bold text-fg-emphasized">
                        Prior Un-dispatched Backlog ({priorBacklogOrders.length})
                      </h4>
                      <span className={THEME_CLASSES.badgePending}>
                        ISOLATED FROM {dispatchDateFilter} FRESH MATRIX
                      </span>
                      {showPriorBacklog ? (
                        <ChevronUp size={15} className="text-warning-fg" />
                      ) : (
                        <ChevronDown size={15} className="text-warning-fg" />
                      )}
                    </div>
                  </div>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleCarryForwardBacklog(
                        selectedBacklogOrderIds.length > 0
                          ? selectedBacklogOrderIds
                          : priorBacklogOrders.map((o) => o.id)
                      )
                    }
                    className={`${THEME_CLASSES.buttonPrimary} text-xs flex items-center gap-1.5`}
                  >
                    <ArrowRight size={13} />
                    {selectedBacklogOrderIds.length > 0
                      ? `Carry Forward Selected (${selectedBacklogOrderIds.length}) to Tomorrow`
                      : `Carry Forward All (${priorBacklogOrders.length}) to Tomorrow`}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleClearBacklogAsDispatched(
                        selectedBacklogOrderIds.length > 0
                          ? selectedBacklogOrderIds
                          : priorBacklogOrders.map((o) => o.id)
                      )
                    }
                    className={`${THEME_CLASSES.buttonSuccess} text-xs flex items-center gap-1.5`}
                  >
                    <CheckCircle2 size={13} />
                    {selectedBacklogOrderIds.length > 0
                      ? `Mark Selected (${selectedBacklogOrderIds.length}) Dispatched / Clear`
                      : `Mark All (${priorBacklogOrders.length}) Dispatched / Clear`}
                  </button>
                </div>
              </div>

              {showPriorBacklog && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className={THEME_CLASSES.tableHeadRow}>
                        <th className="py-2.5 px-3 w-8">
                          <input
                            type="checkbox"
                            checked={
                              priorBacklogOrders.length > 0 &&
                              priorBacklogOrders.every((o) => selectedBacklogOrderIds.includes(o.id))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedBacklogOrderIds(priorBacklogOrders.map((o) => o.id));
                              } else {
                                setSelectedBacklogOrderIds([]);
                              }
                            }}
                            aria-label="Select all prior backlog orders"
                          />
                        </th>
                        <th className="py-2.5 px-3">Order #</th>
                        <th className="py-2.5 px-3">Scheduled Date</th>
                        <th className="py-2.5 px-3">Party / Outlet</th>
                        <th className="py-2.5 px-3">Dispatch Point</th>
                        <th className="py-2.5 px-3">Source</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Amount</th>
                        <th className="py-2.5 px-3 text-right">Backlog Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {priorBacklogOrders.map((ord) => {
                        const dpObj = dispatchPoints.find((d) => d.id === ord.dispatch_point_id);
                        const effDispatchDate = getOrderEffectiveDispatchDate(ord);
                        const isSelected = selectedBacklogOrderIds.includes(ord.id);
                        return (
                          <tr key={ord.id} className={THEME_CLASSES.tableRow}>
                            <td className="py-2.5 px-3">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedBacklogOrderIds((prev) => [...prev, ord.id]);
                                  } else {
                                    setSelectedBacklogOrderIds((prev) => prev.filter((id) => id !== ord.id));
                                  }
                                }}
                                aria-label={`Select backlog order ${ord.order_number}`}
                              />
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-brand-fg">{ord.order_number}</td>
                            <td className="py-2.5 px-3 font-mono text-warning-fg tabular-nums">{effDispatchDate}</td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-fg-emphasized">{ord.retailer_name_raw}</div>
                              <div className="text-[11px] text-fg-muted">{ord.beat_name}</div>
                            </td>
                            <td className="py-2.5 px-3 text-fg">
                              {isUnmappedDispatchPointId(ord.dispatch_point_id, dispatchPoints) ? (
                                <span className={THEME_CLASSES.badgePending}>
                                  {UNMAPPED_DISPATCH_POINT_LABEL}
                                </span>
                              ) : (
                                getDispatchPointDisplayLabel(ord.dispatch_point_id, dispatchPoints)
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={
                                  ord.fulfillment_source === 'DEPOT_STOCK'
                                    ? THEME_CLASSES.badgeSuccess
                                    : THEME_CLASSES.badgeInfo
                                }
                              >
                                {ord.fulfillment_source === 'DEPOT_STOCK' ? 'DEPOT STOCK' : 'PRINCIPAL PO'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3">
                              <span className={getStatusBadgeClasses(ord.status)}>
                                {ord.status}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-success-fg tabular-nums">
                              ₹{(ord.total_amount || 0).toLocaleString('en-IN')}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleCarryForwardBacklog([ord.id])}
                                  className="px-2.5 py-1 rounded-md bg-brand-solid hover:bg-brand-emph text-white font-semibold text-[11px] transition-colors cursor-pointer"
                                >
                                  Carry Forward to Tomorrow
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleClearBacklogAsDispatched([ord.id])}
                                  className="px-2.5 py-1 rounded-md bg-success-solid hover:bg-success-emph text-white font-semibold text-[11px] transition-colors cursor-pointer"
                                >
                                  Mark Dispatched / Clear
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: INVOICES LEDGER (SHARED / ACCOUNTANT RECONCILIATION & LOCKING) */}
      {activeTab === 'INVOICES' && (
        <div className="space-y-4">
          {/* KPI Summary Grid for Financial Transparency */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className={`${THEME_CLASSES.card} p-3`}>
              <div className="text-[11px] text-fg-muted font-medium uppercase tracking-wider">Total Invoices</div>
              <div className="text-base font-bold text-fg-emphasized font-mono mt-1 tabular-nums">
                {formatINR(totalInvoicedValue)}
              </div>
              <div className="text-[11px] text-fg-subtle font-medium mt-0.5 tabular-nums">{invoices.length} total generated</div>
            </div>

            <div className="bg-success-subtle border border-success-border p-3 rounded-xl">
              <div className="text-[11px] text-success-fg font-medium uppercase tracking-wider flex items-center justify-between">
                <span>Cash Settlement</span>
                <span className={THEME_CLASSES.badgeSuccess}>CASH</span>
              </div>
              <div className="text-base font-bold text-success-fg font-mono mt-1 tabular-nums">
                {formatINR(cashInvoicedValue)}
              </div>
              <div className="text-[11px] text-success-fg font-medium mt-0.5 tabular-nums">{cashSettledInvoices.length} cash invoices</div>
            </div>

            <div className="bg-info-subtle border border-info-border p-3 rounded-xl">
              <div className="text-[11px] text-info-fg font-medium uppercase tracking-wider flex items-center justify-between">
                <span>Online / Bank</span>
                <span className={THEME_CLASSES.badgeInfo}>UPI/NEFT</span>
              </div>
              <div className="text-base font-bold text-info-fg font-mono mt-1 tabular-nums">
                {formatINR(onlineInvoicedValue)}
              </div>
              <div className="text-[11px] text-info-fg font-medium mt-0.5 tabular-nums">{onlineSettledInvoices.length} bank invoices</div>
            </div>

            <div
              className={
                totalOutstandingValue < 0
                  ? 'bg-success-subtle border border-success-border p-3 rounded-xl'
                  : 'bg-warning-subtle border border-warning-border p-3 rounded-xl'
              }
            >
              <div
                className={`text-[11px] font-medium uppercase tracking-wider ${
                  totalOutstandingValue < 0 ? 'text-success-fg' : 'text-warning-fg'
                }`}
              >
                Total Balance Due
              </div>
              <div
                className={`text-base font-bold font-mono mt-1 tabular-nums ${
                  totalOutstandingValue < 0 ? 'text-success-fg' : 'text-warning-fg'
                }`}
              >
                {totalOutstandingValue < 0
                  ? `${formatINR(Math.abs(totalOutstandingValue))} Cr`
                  : formatINR(totalOutstandingValue)}
              </div>
              <div
                className={`text-[11px] font-medium mt-0.5 ${
                  totalOutstandingValue < 0 ? 'text-success-fg' : 'text-warning-fg'
                }`}
              >
                {totalOutstandingValue < 0 ? 'Party advance / credit balance' : 'Uncollected credit'}
              </div>
            </div>

            <div className="bg-brand-subtle border border-brand-border p-3 rounded-xl col-span-2 md:col-span-1">
              <div className="text-[11px] text-brand-fg font-medium uppercase tracking-wider">Zoho Books Export</div>
              <div className="text-base font-bold text-brand-fg font-mono mt-1 tabular-nums">
                {zohoExportedCount} / {invoices.length} Exported
              </div>
              <div className="text-[11px] text-brand-fg font-medium mt-0.5 tabular-nums">
                {invoices.length - zohoExportedCount > 0 ? `${invoices.length - zohoExportedCount} pending export` : 'All exported'}
              </div>
            </div>
          </div>

          {/* All Invoices Comprehensive Filter Toolbar */}
          <div className={`${THEME_CLASSES.card} p-4 space-y-3 text-xs`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-fg-emphasized flex items-center gap-2 text-sm">
                <FileText size={16} className="text-brand-fg" />
                All Invoices Data Register ({filteredInvoices.length} of {invoices.length})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleExportZohoSalesRegister}
                  className={`${THEME_CLASSES.buttonSuccess} text-xs inline-flex items-center gap-1.5`}
                >
                  <FileSpreadsheet size={13} /> Export Register (CSV)
                </button>
                <button
                  onClick={() => setIsZohoSyncModalOpen(true)}
                  className={`${THEME_CLASSES.buttonPrimary} text-xs inline-flex items-center gap-1.5`}
                >
                  <Share2 size={13} /> Export Zoho Books JSON / CSV
                </button>
                <button
                  onClick={() => {
                    setZohoTargetInvoice(null);
                    setIsZohoPayloadModalOpen(true);
                  }}
                  className={`${THEME_CLASSES.buttonSecondary} text-xs inline-flex items-center gap-1.5`}
                >
                  <Layers size={13} /> JSON Payload
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 pt-2 border-t border-border">
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-2.5 text-fg-subtle" />
                <input
                  type="text"
                  placeholder="Inv #, CN #, E-Way..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full pl-8 pr-2.5 py-1.5 text-xs`}
                />
              </div>

              <select
                value={filterParty}
                onChange={(e) => setFilterParty(e.target.value)}
                className={`${THEME_CLASSES.select} py-1.5 text-xs`}
              >
                <option value="ALL">All Parties ({invoicePartyNames.length})</option>
                {invoicePartyNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>

              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className={`${THEME_CLASSES.select} py-1.5 text-xs`}
              >
                <option value="ALL">All Statuses</option>
                <option value="UNPAID">UNPAID</option>
                <option value="PARTIAL">PARTIAL</option>
                <option value="PAID">PAID</option>
              </select>

              <select
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
                className={`${THEME_CLASSES.select} py-1.5 font-semibold text-xs`}
              >
                <option value="ALL">All Types &amp; CNs</option>
                <option value="REGISTERED_GST">GST Tax Invoices ({gstInvoicesCount})</option>
                <option value="CASH_NON_GST">Cash Non-GST ({cashInvoicesCount})</option>
                <option value="WITH_CREDIT_NOTE">Discount / Credit Note Applied</option>
                <option value="CASH">Cash Settled ({cashSettledInvoices.length})</option>
                <option value="ONLINE">Online / Bank ({onlineSettledInvoices.length})</option>
                <option value="UNPAID">Pending Due</option>
                <option value="ZOHO_PENDING">Pending Zoho Export</option>
              </select>

              <select
                value={filterInvoiceDp}
                onChange={(e) => setFilterInvoiceDp(e.target.value)}
                className={`${THEME_CLASSES.select} py-1.5 text-xs`}
              >
                <option value="ALL">All Dispatch Points</option>
                {dispatchPoints.map((dp) => (
                  <option key={dp.id} value={dp.id}>
                    {dp.name}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={filterDateFrom}
                  onChange={(e) => setFilterDateFrom(e.target.value)}
                  className={`${THEME_CLASSES.input} w-1/2 px-1.5 py-1.5 text-[11px] font-mono`}
                  title="Invoice Date From"
                />
                <input
                  type="date"
                  value={filterDateTo}
                  onChange={(e) => setFilterDateTo(e.target.value)}
                  className={`${THEME_CLASSES.input} w-1/2 px-1.5 py-1.5 text-[11px] font-mono`}
                  title="Invoice Date To"
                />
              </div>
            </div>

            {(filterType !== 'ALL' || filterStatus !== 'ALL' || filterParty !== 'ALL' || filterInvoiceDp !== 'ALL' || filterDateFrom || filterDateTo || searchQuery) && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setFilterType('ALL');
                    setFilterStatus('ALL');
                    setFilterParty('ALL');
                    setFilterInvoiceDp('ALL');
                    setFilterDateFrom('');
                    setFilterDateTo('');
                    setSearchQuery('');
                  }}
                  className="text-[11px] text-warning-fg hover:underline font-semibold"
                >
                  Clear All Invoice Filters
                </button>
              </div>
            )}
          </div>

          {/* All Invoices Permanent Data Table */}
          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-fg">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-3 px-4">Invoice # &amp; Date</th>
                    <th className="py-3 px-4">Party / Dispatch Point</th>
                    <th className="py-3 px-4">Type &amp; Credit Note</th>
                    <th className="py-3 px-4 text-center">Settlement</th>
                    <th className="py-3 px-4 text-right">Net Payable (Gross / Disc)</th>
                    <th className="py-3 px-4 text-right">Paid Amount</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-center">Lock</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {filteredInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-fg-muted font-sans">
                        No invoices match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredInvoices.map((inv) => {
                      const netTotal = getInvoiceNetTotal(inv);
                      const grossTotal = inv.gross_amount ?? inv.total_amount;
                      const discountAmt = inv.is_credit_note_discount ? Number(inv.credit_note_discount_amount) || 0 : 0;
                      const remaining = Math.max(0, netTotal - inv.paid_amount);
                      const payInfo = getInvoicePaymentInfo(inv);
                      const dpObj = dispatchPoints.find((d) => d.id === inv.dispatch_point_id);

                      return (
                        <tr key={inv.id} className={THEME_CLASSES.tableRow}>
                          <td className="py-3 px-4">
                            <div className="font-bold text-fg-emphasized">{inv.invoice_number}</div>
                            <div className="text-[11px] text-fg-subtle tabular-nums">{formatBestISTDateTime([inv.verified_at, inv.invoice_date])}</div>
                          </td>
                          <td className="py-3 px-4 font-sans">
                            <div className="font-semibold text-fg-emphasized">{resolvePartyDisplayName(inv.retailer_id, inv.retailer_name)}</div>
                            <div className="text-[11px] text-fg-muted">{dpObj?.name || 'Dispatch Point'}</div>
                            {inv.verified_by && isDifferentFromCurrentActor(inv.verified_by, inv.verified_by) && (
                              <div className="mt-1">
                                <span className={THEME_CLASSES.badgeInfo}>
                                  Actioned by: {resolveActorDisplayName(inv.verified_by, inv.verified_by)}
                                </span>
                              </div>
                            )}
                            {(() => {
                              const linkedOrder = inv.order_id
                                ? orders.find((o) => o.id === inv.order_id)
                                : undefined;
                              if (!linkedOrder || (!linkedOrder.delivery_modified && (linkedOrder.undelivered_total_qty || 0) <= 0)) {
                                return null;
                              }
                              const expSum = (linkedOrder.lines || []).reduce(
                                (s, l) => s + Number(l.expected_qty ?? l.verified_quantity ?? l.quantity ?? 0),
                                0
                              );
                              const delSum = (linkedOrder.lines || []).reduce(
                                (s, l) => s + Number(l.delivered_qty ?? l.issued_qty ?? l.verified_quantity ?? l.quantity ?? 0),
                                0
                              );
                              const undel = linkedOrder.undelivered_total_qty ?? Math.max(0, expSum - delSum);
                              return (
                                <div className="mt-1 inline-flex flex-col gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800 text-[10px]">
                                  <span className="font-semibold">Modified at Delivery (-{undel} units)</span>
                                  <span>
                                    Expected {expSum} → Delivered {delSum} · {linkedOrder.short_delivery_reason || 'Short delivery'}
                                  </span>
                                </div>
                              );
                            })()}
                          </td>
                          <td className="py-3 px-4 font-sans">
                            <span className={inv.invoice_type === 'REGISTERED_GST' ? THEME_CLASSES.badgeInfo : THEME_CLASSES.badgeNeutral}>
                              {inv.invoice_type === 'REGISTERED_GST' ? 'GST Tax Inv' : 'Cash Non-GST'}
                            </span>
                            {discountAmt > 0 && (
                              <div className="mt-1">
                                <span className={`${THEME_CLASSES.badgeInfo} font-mono tabular-nums`}>
                                  {inv.credit_note_number || 'CN'} (-{formatINR(discountAmt)})
                                </span>
                              </div>
                            )}
                            {inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL' && (
                              <div className="mt-1">
                                <span className={`${THEME_CLASSES.badgePending} font-mono tabular-nums`}>
                                  PENDING ADMIN APPROVAL ({inv.pending_credit_note_number || 'CN'}: -₹{(inv.pending_discount_amount || 0).toLocaleString('en-IN')})
                                </span>
                              </div>
                            )}
                            {inv.e_way_bill_no && (
                              <div className="text-[10px] text-fg-subtle font-mono mt-0.5">
                                E-Way: {inv.e_way_bill_no}
                              </div>
                            )}
                          </td>

                          {/* Settlement Mode Tag */}
                          <td className="py-3 px-4 text-center font-sans">
                            {payInfo.category === 'CASH' && (
                              <span className={THEME_CLASSES.badgeSuccess}>CASH</span>
                            )}
                            {payInfo.category === 'ONLINE' && (
                              <span className={THEME_CLASSES.badgeInfo}>{payInfo.primaryMode}</span>
                            )}
                            {payInfo.category === 'MIXED' && (
                              <span className={THEME_CLASSES.badgeInfo}>MIXED</span>
                            )}
                            {payInfo.category === 'CREDIT' && (
                              <span className={THEME_CLASSES.badgePending}>CREDIT DUE</span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right tabular-nums">
                            <div className="font-bold text-fg-emphasized">{formatINR(netTotal)}</div>
                            {discountAmt > 0 && (
                              <div className="text-[10px] text-fg-muted">
                                Gross {formatINR(grossTotal)}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right text-success-fg font-bold tabular-nums">
                            {formatINR(inv.paid_amount)}
                          </td>
                          <td className="py-3 px-4 text-center font-sans">
                            <span className={getStatusBadgeClasses(inv.status)}>
                              {inv.status}
                            </span>
                            {remaining > 0 && inv.status !== 'UNPAID' && (
                              <div className="text-[10px] text-destructive-fg mt-0.5 font-mono tabular-nums">
                                Due: {formatINR(remaining)}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-4 text-center font-sans">
                            {inv.is_locked ? (
                              isBillingExec ? (
                                <button
                                  onClick={() => handleToggleLockInvoice(inv)}
                                  className={`px-2 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer ${
                                    inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL'
                                      ? 'bg-warning-subtle text-warning-fg border-warning-border cursor-not-allowed'
                                      : 'bg-success-subtle text-success-fg border-success-border hover:bg-success-muted'
                                  }`}
                                  title={
                                    inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL'
                                      ? 'Locked awaiting Admin / Sub-Admin approval of Credit Note / discount'
                                      : 'Locked & Reconciled. Click to unlock.'
                                  }
                                >
                                  <Lock size={12} /> {inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL' ? 'Pending CN' : 'Locked'}
                                </button>
                              ) : (
                                <span
                                  className={`px-2 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 border ${
                                    inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL'
                                      ? 'bg-warning-subtle text-warning-fg border-warning-border'
                                      : 'bg-success-subtle text-success-fg border-success-border'
                                  }`}
                                  title="Read-only lock status: Only Billing Executive, Sub-Admin, or Admin can lock/unlock invoices."
                                >
                                  <Lock size={12} /> {inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL' ? 'Pending CN' : 'Locked'}
                                </span>
                              )
                            ) : isBillingExec ? (
                              <button
                                onClick={() => handleToggleLockInvoice(inv)}
                                className="px-2 py-1 rounded-md bg-muted text-fg-muted border border-border text-[11px] font-semibold inline-flex items-center gap-1 hover:text-fg-emphasized cursor-pointer"
                                title="Click to Lock & Reconcile invoice"
                              >
                                <Unlock size={12} /> Open
                              </button>
                            ) : (
                              <span
                                className="px-2 py-1 rounded-md bg-muted text-fg-muted border border-border text-[11px] font-semibold inline-flex items-center gap-1"
                                title="Read-only lock status: Only Billing Executive, Sub-Admin, or Admin can lock/unlock invoices."
                              >
                                <Unlock size={12} /> Open
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right space-x-1.5 font-sans whitespace-nowrap">
                            <button
                              onClick={() => setSelectedInvoiceForDetail(inv)}
                              className="px-2 py-1 rounded-md bg-info-subtle text-info-fg border border-info-border hover:bg-info-muted text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye size={12} /> View
                            </button>

                            <button
                              onClick={() => setSelectedInvoiceForPrint(inv)}
                              className="px-2 py-1 rounded-md bg-surface text-fg border border-border-strong hover:bg-muted text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Printer size={12} /> Print
                            </button>

                            <button
                              disabled={inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL'}
                              onClick={() => handleOpenPartialPayInvoice(inv)}
                              className="px-2 py-1 rounded-md bg-brand-subtle text-brand-fg border border-brand-border hover:bg-brand-muted disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Edit3 size={12} /> Partial Pay
                            </button>

                            {inv.status !== 'PAID' && (
                              <>
                                {isBillingExec && (
                                  <button
                                    disabled={inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL'}
                                    onClick={() => {
                                      setCreditNoteInvoice(inv);
                                      setCreditNoteAmt('');
                                      setCreditNoteNum('');
                                      setCreditNoteReason('');
                                    }}
                                    className="px-2 py-1 rounded-md bg-warning-subtle hover:bg-warning-muted disabled:opacity-40 disabled:cursor-not-allowed text-warning-fg border border-warning-border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                    title={
                                      inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL'
                                        ? 'Credit Note already awaiting Admin / Sub-Admin approval'
                                        : 'Issue additional Credit Note discount'
                                    }
                                  >
                                    Credit Note
                                  </button>
                                )}
                                <button
                                  onClick={() => {
                                    const matchedParty = partyCreditRecords.find(
                                      (p) => p.id === inv.retailer_id || p.matchIds.includes(inv.retailer_id || '')
                                    );
                                    setSelectedInvoiceForPayment(inv);
                                    setPayRetailerId(matchedParty?.id || inv.retailer_id || partyCreditRecords[0]?.id || '');
                                    setPayAmount(remaining);
                                    setIsRecordPaymentOpen(true);
                                  }}
                                  className="px-2 py-1 rounded-md bg-success-solid hover:bg-success-emph text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Plus size={12} /> Record Pay
                                </button>
                              </>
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

      {/* TAB 3: READ-ONLY PAYMENT STATUS OVERVIEW & ZOHO FINANCE EXPORT */}
      {activeTab === 'PAYMENTS' && (
        <div className="space-y-4">
          <div className={`${THEME_CLASSES.card} p-4 space-y-2`}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              <span className="text-fg-emphasized flex items-center gap-2">
                <DollarSign size={16} className="text-success-fg" />
                Payment Status Register &amp; Export (Read-Only)
              </span>
              <div className="flex items-center gap-3 text-fg-muted font-mono tabular-nums">
                <span>{pendingPaymentsCount} Pending Verification</span>
                {pendingAdminApprovalPaymentsCount > 0 && (
                  <span className="text-warning-fg">{pendingAdminApprovalPaymentsCount} Admin Review</span>
                )}
              </div>
            </div>
          </div>

          {/* Controls Bar (Read-Only Filter + Zoho CSV Export Only) */}
          <div className={`${THEME_CLASSES.card} flex flex-wrap items-center justify-between gap-3 p-3 text-xs`}>
            <div className="flex items-center gap-2">
              <span className="text-fg-muted font-medium">Filter Status:</span>
              <select
                value={paymentFilterStatus}
                onChange={(e) => setPaymentFilterStatus(e.target.value)}
                className={`${THEME_CLASSES.select} py-1 font-semibold text-xs`}
              >
                <option value="ALL">All Payments ({reconPayments.length})</option>
                <option value="PENDING">Pending Verification ({pendingPaymentsCount})</option>
                <option value="PENDING_ADMIN_APPROVAL">Admin Review — Short Receipt ({pendingAdminApprovalPaymentsCount})</option>
                <option value="VERIFIED">Verified &amp; Credited ({verifiedPaymentsCount})</option>
                <option value="FLAGGED">Flagged Discrepancies</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handleExportZohoPayments}
                className={`${THEME_CLASSES.buttonPrimary} text-xs flex items-center gap-1.5`}
                title="Export all payment records formatted for Zoho Books / Zoho Finance"
              >
                <FileSpreadsheet size={14} /> Export for Zoho Finance (CSV)
              </button>
            </div>
          </div>

          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-fg">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-3 px-4">Receipt # &amp; Date</th>
                    <th className="py-3 px-4">Customer / Payer</th>
                    <th className="py-3 px-4">Mode &amp; Ref/UTR</th>
                    <th className="py-3 px-4">Submitted / Collected By</th>
                    <th className="py-3 px-4 text-right">Amount (₹)</th>
                    <th className="py-3 px-4 text-center">Verification Status</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {filteredPayments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-xs text-fg-muted font-sans">
                        No payment records match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredPayments.map((pmt) => {
                      const isPending = isPendingPaymentStatus(pmt.status);
                      const isPendingAdmin = pmt.status === 'PENDING_ADMIN_APPROVAL';
                      const isFlagged = pmt.status === 'FLAGGED';
                      const isSalesRepRemit = pmt.payment_purpose === 'SALES_REP_REMITTANCE';
                      const linkedOrderTags = isSalesRepRemit
                        ? (pmt.linked_order_ids || []).map((oid) => orders.find((o) => o.id === oid)?.order_number || oid)
                        : [];
                      const submittedAmt = Number(pmt.submitted_amount ?? pmt.amount ?? 0);
                      const verifiedAmt = pmt.verified_amount != null ? Number(pmt.verified_amount) : null;
                      const hasMismatch = verifiedAmt !== null && Math.abs(verifiedAmt - submittedAmt) >= 0.01;
                      const displayAmt =
                        pmt.status === 'VERIFIED' && verifiedAmt !== null
                          ? verifiedAmt
                          : Number(pmt.amount ?? submittedAmt);

                      return (
                        <tr key={pmt.id} className={THEME_CLASSES.tableRow}>
                          <td className="py-3 px-4">
                            <div className="font-bold text-fg-emphasized">{pmt.payment_number}</div>
                            <div className="text-[11px] text-fg-subtle tabular-nums">{formatBestISTDateTime([pmt.verified_at, pmt.created_at, pmt.payment_date])}</div>
                          </td>
                          <td className="py-3 px-4 font-sans">
                            <div className="font-semibold text-fg-emphasized">
                              {isSalesRepRemit
                                ? pmt.remitted_by_name || pmt.retailer_name
                                : resolvePartyDisplayName(pmt.retailer_id, pmt.retailer_name)}
                            </div>
                            {isSalesRepRemit && (
                              <div className="flex flex-wrap items-center gap-1 mt-1">
                                <span className={THEME_CLASSES.badgeInfo}>
                                  Sales Rep Remittance
                                </span>
                                {linkedOrderTags.map((tag, idx) => (
                                  <span key={idx} className={`${THEME_CLASSES.badgeNeutral} font-mono`}>
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <span className={THEME_CLASSES.badgeNeutral}>{formatHumanPaymentMode(pmt.payment_mode)}</span>
                            <div className="text-[11px] text-fg-muted mt-0.5">
                              {formatCleanPaymentDescription({
                                paymentMode: pmt.payment_mode,
                                referenceNumber: pmt.reference_number || pmt.utr_number,
                                submittedAmount: pmt.submitted_amount ?? pmt.amount,
                                verifiedAmount: pmt.verified_amount,
                              })}
                            </div>
                            {pmt.payment_mode !== 'CASH' && pmt.bank_name && (
                              <div className="text-[10px] text-fg-subtle">{pmt.bank_name}</div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-sans text-fg">
                            <div>
                              {pmt.collector_name ||
                                pmt.submitted_by_name ||
                                (isSalesRepRemit ? pmt.remitted_by_name || 'Sales Executive' : 'Field Collector')}
                            </div>
                            {pmt.verified_by_user_id && isDifferentFromCurrentActor(pmt.verified_by_user_id) && (
                              <div className="mt-1">
                                <span className={THEME_CLASSES.badgeInfo}>
                                  Actioned by: {resolveActorDisplayName(pmt.verified_by_user_id)}
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-success-fg tabular-nums">
                            <div>₹{displayAmt.toLocaleString('en-IN')}</div>
                            {hasMismatch && (
                              <div className="text-[10px] font-normal text-warning-fg">
                                {isPendingAdmin
                                  ? `Proposed: ₹${verifiedAmt!.toLocaleString('en-IN')} • Submitted: ₹${submittedAmt.toLocaleString('en-IN')}`
                                  : `Verified ₹${verifiedAmt!.toLocaleString('en-IN')} (Submitted ₹${submittedAmt.toLocaleString('en-IN')})`}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center font-sans">
                            <span className={getStatusBadgeClasses(isPending ? 'PENDING' : pmt.status)}>
                              {isPendingAdmin
                                ? 'PENDING ADMIN APPROVAL'
                                : isPending
                                  ? 'PENDING'
                                  : pmt.status}
                            </span>
                            {isFlagged && pmt.flag_reason && (
                              <div className="text-[10px] text-destructive-fg truncate max-w-[180px] mx-auto mt-0.5" title={pmt.flag_reason}>
                                {pmt.flag_reason}
                              </div>
                            )}
                            {isPendingAdmin && pmt.mismatch_reason && (
                              <div className="text-[10px] text-warning-fg truncate max-w-[180px] mx-auto mt-0.5" title={pmt.mismatch_reason}>
                                {pmt.mismatch_reason}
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

      {/* DUPLICATE CREDIT_AUDIT TAB REMOVED (Canonical Credit Gate lives in Credit > Party Ledger & Credit Gate) */}

      {/* PRINT / VIEW GST TAX INVOICE MODAL */}
      {selectedInvoiceForPrint && (
        <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-2xl p-6 space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <h2 className="text-base font-bold text-fg-emphasized flex items-center gap-2">
                  <Printer size={18} className="text-brand-fg" />
                  Official GST Tax Invoice ({selectedInvoiceForPrint.invoice_number})
                </h2>
              </div>
              <button
                onClick={() => setSelectedInvoiceForPrint(null)}
                className={`${THEME_CLASSES.buttonSecondary} text-xs py-1 px-2.5`}
              >
                ✕ Close
              </button>
            </div>

            {/* Printable Invoice Card (Crisp White Paper Surface for PDF/Print Output) */}
            <div className="p-6 bg-white rounded-xl border border-neutral-border text-neutral-fg space-y-4 font-sans text-xs shadow-sm">
              {/* Header */}
              <div className="flex justify-between items-start border-b border-gray-200 pb-4">
                <div>
                  <div className="text-lg font-black text-gray-900">{activeTenant.name}</div>
                  <div className="text-gray-600 font-mono">GSTIN: {activeTenant.gstin || 'Unregistered / Not Set'}</div>
                  <div className="text-gray-600">{activeTenant.address || ''}</div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-sm font-bold text-blue-700">{selectedInvoiceForPrint.invoice_number}</div>
                  <div className="text-gray-600">Date: {formatBestISTDateTime([selectedInvoiceForPrint.verified_at, selectedInvoiceForPrint.invoice_date])}</div>
                  <div className="text-gray-600">Due: {formatISTDateOnly(selectedInvoiceForPrint.due_date)}</div>
                  {selectedInvoiceForPrint.e_way_bill_no && (
                    <div className="text-emerald-700 font-bold mt-1">E-Way Bill #: {selectedInvoiceForPrint.e_way_bill_no}</div>
                  )}
                </div>
              </div>

              {/* Bill To */}
              <div className="p-3 bg-gray-50 rounded-lg border border-gray-200">
                <span className="text-[10px] text-gray-500 uppercase tracking-wider font-bold block mb-1">Billed To Outlet:</span>
                <div className="text-sm font-bold text-gray-900">{selectedInvoiceForPrint.retailer_name}</div>
              </div>

              {/* Tax & Discount Breakup Summary */}
              {(() => {
                const printOrder = orders.find((o) => o.id === selectedInvoiceForPrint.order_id);
                const rates = Array.from(
                  new Set(
                    (printOrder?.lines || []).map((l) => {
                      const skuObj = skus.find((s) => s.id === l.sku_id);
                      return resolveLineTaxRate(l, skuObj) ?? 0;
                    })
                  )
                );
                const rateHalfLabel =
                  selectedInvoiceForPrint.invoice_type === 'CASH_NON_GST'
                    ? 'Non-GST'
                    : rates.length === 1
                      ? `${rates[0] / 2}%`
                      : 'Itemized';
                return (
                  <div className="space-y-1.5 font-mono text-xs pt-2 tabular-nums">
                    {printOrder && (
                      <div className="font-sans mb-2">
                        <DeliveryQuantityAdjustedCallout order={printOrder} skus={skus} />
                      </div>
                    )}
                    <div className="flex justify-between text-gray-600">
                      <span>
                        {selectedInvoiceForPrint.invoice_type === 'CASH_NON_GST'
                          ? 'Subtotal (GST-Incl. PTR Commercial):'
                          : 'Subtotal (Taxable Value):'}
                      </span>
                      <span>₹{(selectedInvoiceForPrint.subtotal || 0).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-gray-600">
                      <span>CGST ({rateHalfLabel}):</span>
                      <span>₹{(selectedInvoiceForPrint.cgst || 0).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-gray-600">
                      <span>SGST ({rateHalfLabel}):</span>
                      <span>₹{(selectedInvoiceForPrint.sgst || 0).toLocaleString('en-IN')}</span>
                    </div>
                  </div>
                );
              })()}
              <div className="space-y-1.5 font-mono text-xs tabular-nums">
                {selectedInvoiceForPrint.is_credit_note_discount && (selectedInvoiceForPrint.credit_note_discount_amount || 0) > 0 && (
                  <>
                    <div className="flex justify-between text-gray-700 pt-1 border-t border-gray-200">
                      <span>Gross Invoice Total:</span>
                      <span>₹{(selectedInvoiceForPrint.gross_amount ?? selectedInvoiceForPrint.total_amount).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-blue-700 font-semibold">
                      <span>
                        Credit Note Discount ({selectedInvoiceForPrint.credit_note_number || 'CN'}):
                      </span>
                      <span>- ₹{(selectedInvoiceForPrint.credit_note_discount_amount || 0).toLocaleString('en-IN')}</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between text-gray-900 font-bold text-sm pt-2 border-t border-gray-200">
                  <span>Net Payable Invoice Value:</span>
                  <span className="text-emerald-700">₹{getInvoiceNetTotal(selectedInvoiceForPrint).toLocaleString('en-IN')}</span>
                </div>
              </div>

              {selectedInvoiceForPrint.is_locked && (
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-center text-emerald-800 font-bold text-xs flex items-center justify-center gap-2">
                  <Lock size={14} /> Certified, Reconciled & Locked in Financial Ledger
                </div>
              )}

              <div className="pt-2 border-t border-gray-100 text-[10px] text-gray-400 text-center">
                Generated via GroPulse by Aixper Technologies
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => {
                  window.print();
                }}
                className={`${THEME_CLASSES.buttonPrimary} text-xs flex items-center gap-1.5`}
              >
                <Printer size={14} /> Print / Save as PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RECORD PAYMENT MODAL */}
      {isRecordPaymentOpen && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-md p-6 space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                <Plus size={16} className="text-success-fg" />
                Record Field Collection Entry
              </h2>
              <button onClick={() => setIsRecordPaymentOpen(false)} className="text-fg-muted hover:text-fg-emphasized text-xs">
                ✕
              </button>
            </div>

            <form onSubmit={handleRecordPayment} className="space-y-3 text-xs">
              {selectedInvoiceForPayment && (
                <div className="p-3 bg-info-subtle border border-info-border rounded-xl space-y-1">
                  <div className="text-[10px] text-info-fg font-bold uppercase tracking-wide">
                    Linked Tax Invoice
                  </div>
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-bold text-fg-emphasized">{selectedInvoiceForPayment.invoice_number}</span>
                    <span className="font-mono text-success-fg font-bold tabular-nums">
                      Due: ₹{Math.max(0, getInvoiceNetTotal(selectedInvoiceForPayment) - (selectedInvoiceForPayment.paid_amount || 0)).toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-fg mb-1 font-medium">Select Party (Distributor / CFS / Outlet)</label>
                <select
                  value={payRetailerId}
                  onChange={(e) => setPayRetailerId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full`}
                  required
                >
                  <option value="">-- Choose Party --</option>
                  {partyCreditRecords.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} • {p.categoryLabel} (Liability: ₹{(p.total_liability || 0).toLocaleString('en-IN')})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-fg mb-1 font-medium">Collection Amount (₹)</label>
                  <input
                    type="number"
                    value={payAmount}
                    onChange={(e) => setPayAmount(Number(e.target.value))}
                    className={`${THEME_CLASSES.input} w-full font-mono font-bold tabular-nums`}
                    min={1}
                    required
                  />
                </div>

                <div>
                  <label className="block text-fg mb-1 font-medium">Payment Mode</label>
                  <select
                    value={payMode}
                    onChange={(e) => setPayMode(e.target.value as PaymentMode)}
                    className={`${THEME_CLASSES.select} w-full font-semibold`}
                  >
                    <option value="UPI">UPI / QR Code</option>
                    <option value="NEFT_RTGS">NEFT / RTGS Bank Transfer</option>
                    <option value="CHEQUE">Cheque</option>
                    <option value="CASH">Cash Deposit</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-fg mb-1 font-medium">
                  {payMode === 'CASH' ? 'Receipt / Voucher # (Optional)' : 'Reference / UTR / Cheque # *'}
                </label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full font-mono`}
                  placeholder={payMode === 'CASH' ? 'Optional cash receipt number' : 'e.g. UTR92038102391'}
                  required={payMode !== 'CASH'}
                />
              </div>

              {isAccountant ? (
                <div className="p-3 bg-muted border border-border rounded-xl space-y-2">
                  <label className="flex items-center gap-2 cursor-pointer text-xs text-fg-emphasized font-semibold">
                    <input
                      type="checkbox"
                      checked={payAutoVerify}
                      onChange={(e) => setPayAutoVerify(e.target.checked)}
                      className="rounded border-border-strong bg-surface text-success-solid"
                    />
                    <span>Settle & Verify Immediately in Bank Ledger</span>
                  </label>
                </div>
              ) : null}

              <div className="flex justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setIsRecordPaymentOpen(false)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={THEME_CLASSES.buttonSuccess}
                >
                  {isAccountant && payAutoVerify ? 'Submit & Verify Payment' : 'Queue Pending Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PUNCH NEW STORE ORDER MODAL */}
      {isPunchOrderOpen && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-md p-6 space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                <Plus size={16} className="text-brand-fg" />
                Punch New Store Order
              </h2>
              <button onClick={() => setIsPunchOrderOpen(false)} className="text-fg-muted hover:text-fg-emphasized text-xs">
                ✕
              </button>
            </div>

            <form onSubmit={handleCreatePunchOrder} className="space-y-3 text-xs">
              <div>
                <label className="block text-fg mb-1 font-medium">Select Party / Retail Outlet</label>
                <select
                  value={punchRetailerId}
                  onChange={(e) => setPunchRetailerId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full`}
                >
                  {(retailers.length > 0
                    ? retailers.map((r) => ({ id: r.id, label: `${r.name} | Beat: ${r.beat_name || 'Central'}` }))
                    : partyCreditRecords.map((p) => ({ id: p.id, label: `${p.name} • ${p.categoryLabel}` }))
                  ).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-fg mb-1 font-medium">Principal Company</label>
                <select
                  id="select-punch-principal-company"
                  value={punchCompanyId}
                  onChange={(e) => {
                    const compId = e.target.value;
                    setPunchCompanyId(compId);
                    const filtered = compId === 'ALL' ? skus : skus.filter((s) => s.company_id === compId);
                    if (filtered.length > 0) {
                      setPunchSkuId(filtered[0].id);
                      setPunchUnitPrice(filtered[0].selling_price);
                    }
                  }}
                  className={`${THEME_CLASSES.select} w-full font-semibold cursor-pointer`}
                >
                  <option value="ALL">All Principal Companies</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-fg mb-1 font-medium">Select Principal SKU Product</label>
                <select
                  id="select-punch-sku-product"
                  value={punchSkuId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setPunchSkuId(id);
                    const selected = skus.find((s) => s.id === id);
                    if (selected) setPunchUnitPrice(selected.selling_price);
                  }}
                  className={`${THEME_CLASSES.select} w-full cursor-pointer`}
                >
                  {(punchCompanyId === 'ALL'
                    ? skus
                    : skus.filter((s) => s.company_id === punchCompanyId)
                  ).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} (Billing ₹{s.selling_price} | Landing ₹{s.landing_price})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-fg mb-1 font-medium">Quantity</label>
                  <input
                    type="number"
                    value={punchQty}
                    onChange={(e) => setPunchQty(Number(e.target.value))}
                    className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                    min={1}
                    required
                  />
                </div>

                <div>
                  <label className="block text-fg mb-1 font-medium">Unit Billing Rate (₹)</label>
                  <input
                    type="number"
                    value={punchUnitPrice}
                    onChange={(e) => setPunchUnitPrice(Number(e.target.value))}
                    className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                    min={0}
                    required
                  />
                </div>
              </div>

              <div className="p-3 bg-muted rounded-xl border border-border text-xs flex justify-between items-center">
                <span className="text-fg-muted font-medium">Calculated Total:</span>
                <span className="font-mono font-bold text-success-fg text-sm tabular-nums">
                  ₹{(punchQty * punchUnitPrice).toLocaleString('en-IN')}
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setIsPunchOrderOpen(false)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPunchSubmitting}
                  className={THEME_CLASSES.buttonPrimary}
                >
                  {isPunchSubmitting ? 'Punching Order...' : 'Punch Order to Queue'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PUNCH NEW STORE ORDER MODAL CLOSES ABOVE */}

      {/* MARK / EDIT PARTIAL PAYMENT MODAL */}
      {editingInvoicePartial && (() => {
        const netTotal = getInvoiceNetTotal(editingInvoicePartial);
        const currentPaid = Number(editingInvoicePartial.paid_amount) || 0;
        const remainingBeforeEntry = Math.max(0, netTotal - currentPaid);
        const previewRemaining = isAccountant
          ? Math.max(0, netTotal - (partialPayAmount || 0))
          : Math.max(0, remainingBeforeEntry - (partialPayAmount || 0));

        return (
          <div className={THEME_CLASSES.modalBackdrop}>
            <div className={`${THEME_CLASSES.modalPanel} w-full max-w-md p-6 space-y-4`}>
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                  <DollarSign size={16} className="text-success-fg" />
                  Record Partial Payment ({editingInvoicePartial.invoice_number})
                </h2>
                <button onClick={() => setEditingInvoicePartial(null)} className="text-fg-muted hover:text-fg-emphasized text-xs">
                  ✕
                </button>
              </div>

              <form onSubmit={handleSavePartialPayInvoice} className="space-y-3 text-xs">
                <div className="p-3 bg-muted rounded-xl border border-border space-y-1">
                  <div className="flex justify-between text-fg-muted">
                    <span>Party:</span>
                    <span className="font-semibold text-fg-emphasized">
                      {resolvePartyDisplayName(editingInvoicePartial.retailer_id, editingInvoicePartial.retailer_name)}
                    </span>
                  </div>
                  <div className="flex justify-between text-fg-muted">
                    <span>Invoice Net Total:</span>
                    <span className="font-mono font-bold text-fg-emphasized tabular-nums">₹{netTotal.toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between text-fg-muted">
                    <span>Current Paid Amount:</span>
                    <span className="font-mono font-bold text-success-fg tabular-nums">₹{currentPaid.toLocaleString('en-IN')}</span>
                  </div>
                </div>

                <div>
                  <label className="block text-fg mb-1 font-medium">
                    {isAccountant ? 'Accumulated Paid Amount (₹)' : 'Collection Amount Received Now (₹)'}
                  </label>
                  <input
                    type="number"
                    value={partialPayAmount}
                    onChange={(e) => setPartialPayAmount(Number(e.target.value))}
                    className={`${THEME_CLASSES.input} w-full font-mono font-bold text-base tabular-nums`}
                    min={isAccountant ? 0 : 1}
                    max={isAccountant ? netTotal : Math.max(1, remainingBeforeEntry)}
                    required
                  />
                  <p className="text-[11px] text-fg-muted mt-1">
                    {isAccountant ? 'Remaining Due After Update: ' : 'Projected Balance Once Verified: '}
                    <strong className="text-destructive-fg font-mono tabular-nums">₹{previewRemaining.toLocaleString('en-IN')}</strong>
                  </p>
                </div>

                {!isAccountant && (
                  <div className="p-2.5 bg-info-subtle border border-info-border rounded-xl text-[11px] text-info-fg">
                    Maker-Checker Control: This receipt will enter <strong>PENDING</strong> status. Invoice paid balance updates after Accounts / Admin verification.
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-fg mb-1 font-medium">Payment Mode</label>
                    <select
                      value={partialPayMode}
                      onChange={(e) => setPartialPayMode(e.target.value as PaymentMode)}
                      className={`${THEME_CLASSES.select} w-full font-semibold`}
                    >
                      <option value="CASH">Cash Deposit</option>
                      <option value="UPI">UPI / QR Code</option>
                      <option value="NEFT_RTGS">NEFT / RTGS Bank Transfer</option>
                      <option value="CHEQUE">Cheque</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-fg mb-1 font-medium">Reference / UTR #</label>
                    <input
                      type="text"
                      value={partialPayRef}
                      onChange={(e) => setPartialPayRef(e.target.value)}
                      className={`${THEME_CLASSES.input} w-full font-mono`}
                      placeholder="e.g. UTR10293812"
                      required
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-border">
                  <button
                    type="button"
                    onClick={() => setEditingInvoicePartial(null)}
                    className={THEME_CLASSES.buttonSecondary}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={THEME_CLASSES.buttonSuccess}
                  >
                    {isAccountant ? 'Save & Settle Ledger' : 'Queue Pending for Accounts'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* ADJUST CREDIT LIMIT MODAL */}
      {editingCreditParty && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-md p-6 space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h2 className="text-sm font-bold text-fg-emphasized">
                Adjust Approved Credit Limit ({editingCreditParty.name})
              </h2>
              <button onClick={() => setEditingCreditParty(null)} className="text-fg-muted hover:text-fg-emphasized text-xs">
                ✕
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await updatePartyCreditLimit(editingCreditParty.partyKind, editingCreditParty.id, newCreditLimitVal, {
                  linkedUserId: editingCreditParty.linkedUserId,
                  linkedDistributorId: editingCreditParty.linkedDistributorId,
                });
                const updatedName = editingCreditParty.name;
                setEditingCreditParty(null);
                showBillingBanner('success', `Approved credit limit for ${updatedName} updated to ₹${newCreditLimitVal.toLocaleString('en-IN')} in Firestore.`);
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block text-fg mb-1 font-medium">New Approved Credit Limit (₹)</label>
                <input
                  type="number"
                  value={newCreditLimitVal}
                  onChange={(e) => setNewCreditLimitVal(Number(e.target.value))}
                  className={`${THEME_CLASSES.input} w-full font-mono font-bold tabular-nums`}
                  required
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setEditingCreditParty(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-warning-solid hover:bg-warning-emph text-white rounded-lg font-semibold text-xs transition-colors cursor-pointer"
                >
                  Save Credit Limit
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREDIT LIMIT MODAL CLOSES ABOVE */}

      {/* INSPECT INVOICE DETAILS & CASH/ONLINE SETTLEMENT MODAL */}
      {selectedInvoiceForDetail && (() => {
        const inv = selectedInvoiceForDetail;
        const payInfo = getInvoicePaymentInfo(inv);
        const linkedOrder = orders.find((o) => o.id === inv.order_id);
        const retailerObj = retailers.find((r) => r.id === inv.retailer_id);

        return (
          <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
            <div className={`${THEME_CLASSES.modalPanel} w-full max-w-4xl p-6 space-y-5 my-8 max-h-[90vh] overflow-y-auto`}>
              {/* Modal Header */}
              <div className="flex flex-wrap items-center justify-between pb-4 border-b border-border gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-lg font-bold text-fg-emphasized flex items-center gap-2">
                      <Receipt size={20} className="text-brand-fg" />
                      Invoice Inspector: {inv.invoice_number}
                    </h2>
                    <span className={inv.invoice_type === 'REGISTERED_GST' ? THEME_CLASSES.badgeInfo : THEME_CLASSES.badgeNeutral}>
                      {inv.invoice_type === 'REGISTERED_GST' ? 'GST TAX INVOICE' : 'CASH NON-GST INVOICE'}
                    </span>
                  </div>
                  <p className="text-xs text-fg-muted mt-1 tabular-nums">
                    Invoice Date: <strong className="text-fg-emphasized">{formatBestISTDateTime([inv.verified_at, inv.invoice_date])}</strong> | Payment Due Date: <strong className="text-fg-emphasized">{formatISTDateOnly(inv.due_date)}</strong>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {inv.zoho_exported_at ? (
                    <span className={`${THEME_CLASSES.badgeSuccess} inline-flex items-center gap-1.5`}>
                      <CheckCircle2 size={13} /> Exported to Zoho ({formatISTDateOnly(inv.zoho_exported_at)})
                    </span>
                  ) : (
                    <button
                      onClick={() => handleExportZohoJsonFile(inv)}
                      className={`${THEME_CLASSES.buttonPrimary} text-xs flex items-center gap-1.5`}
                    >
                      <Download size={13} /> Export Zoho Books JSON
                    </button>
                  )}
                  <button
                    onClick={() => setSelectedInvoiceForDetail(null)}
                    className="p-1.5 rounded-lg bg-muted text-fg-muted hover:text-fg-emphasized border border-border transition-colors"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {linkedOrder && (
                <DeliveryQuantityAdjustedCallout order={linkedOrder} skus={skus} />
              )}

              {/* Outlet & Settlement Information Panel */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                {/* Outlet Info */}
                <div className="bg-muted p-4 rounded-xl border border-border space-y-2">
                  <div className="font-bold text-info-fg text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <Building size={14} /> Party / Outlet Details
                  </div>
                  <div>
                    <div className="text-sm font-bold text-fg-emphasized">{inv.retailer_name}</div>
                    <div className="text-fg-muted mt-0.5">{retailerObj?.address || linkedOrder?.beat_name || 'Address on file'}</div>
                    <div className="text-fg-muted mt-0.5">Contact: <span className="text-fg-emphasized font-medium">{retailerObj?.contact_person || inv.retailer_name} {retailerObj?.phone ? `(${retailerObj.phone})` : ''}</span></div>
                  </div>
                  <div className="pt-2 border-t border-border grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div>
                      <span className="text-fg-subtle block text-[10px] uppercase">GSTIN / URP</span>
                      <span className="font-bold text-fg-emphasized">{retailerObj?.gstin || (inv.invoice_type === 'REGISTERED_GST' ? 'Pending GSTIN' : 'URP (Unregistered)')}</span>
                    </div>
                    <div>
                      <span className="text-fg-subtle block text-[10px] uppercase">E-Way Bill #</span>
                      <span className="font-bold text-fg-emphasized">{inv.e_way_bill_no || 'N/A'}</span>
                    </div>
                  </div>
                </div>

                {/* Settlement & Payment Mode Audit */}
                <div className="bg-muted p-4 rounded-xl border border-border space-y-2">
                  <div className="font-bold text-success-fg text-xs uppercase tracking-wider flex items-center justify-between">
                    <span className="flex items-center gap-1.5"><CreditCard size={14} /> Settlement Mode Audit</span>
                    {payInfo.category === 'CASH' && (
                      <span className={THEME_CLASSES.badgeSuccess}>CASH SETTLEMENT</span>
                    )}
                    {payInfo.category === 'ONLINE' && (
                      <span className={THEME_CLASSES.badgeInfo}>ONLINE ({payInfo.primaryMode})</span>
                    )}
                    {payInfo.category === 'MIXED' && (
                      <span className={THEME_CLASSES.badgeInfo}>MIXED (CASH + ONLINE)</span>
                    )}
                    {payInfo.category === 'CREDIT' && (
                      <span className={THEME_CLASSES.badgePending}>UNPAID / CREDIT</span>
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-fg-muted text-xs">
                      <span>Total Invoice Amount:</span>
                      <span className="font-mono font-bold text-fg-emphasized tabular-nums">₹{(inv.total_amount || 0).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-fg-muted text-xs">
                      <span>Reconciled Paid Amount:</span>
                      <span className="font-mono font-bold text-success-fg tabular-nums">₹{(inv.paid_amount || 0).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="flex justify-between text-fg-muted text-xs">
                      <span>Outstanding Balance Due:</span>
                      <span className="font-mono font-bold text-destructive-fg tabular-nums">₹{Math.max(0, (inv.total_amount || 0) - (inv.paid_amount || 0)).toLocaleString('en-IN')}</span>
                    </div>
                  </div>

                  {/* Linked Receipts Table */}
                  <div className="pt-2 border-t border-border">
                    <div className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">
                      Matched Collection Receipts ({payInfo.linkedPayments.length}):
                    </div>
                    {payInfo.linkedPayments.length === 0 ? (
                      <div className="text-[11px] text-fg-subtle italic">No receipt entries matched yet. Status: Pending collection.</div>
                    ) : (
                      <div className="space-y-1 max-h-24 overflow-y-auto">
                        {payInfo.linkedPayments.map((p) => (
                          <div key={p.id} className="flex items-center justify-between bg-surface p-1.5 rounded border border-border text-[11px] font-mono">
                            <div>
                              <span className="font-bold text-fg-emphasized">{p.payment_number}</span>
                              <span className="text-fg-muted text-[10px] ml-1.5">({formatHumanPaymentMode(p.payment_mode)})</span>
                              <div className="text-[10px] text-fg-subtle">{p.reference_number ? `Ref: ${p.reference_number} · ` : ''}{formatBestISTDateTime([p.verified_at, p.created_at, p.payment_date])}</div>
                            </div>
                            <div className="text-right tabular-nums">
                              <span className="font-bold text-success-fg">₹{(p.amount || 0).toLocaleString('en-IN')}</span>
                              <div className="text-[10px] text-fg-muted">{formatHumanStatus(p.status)}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* SKU Itemization Lines Table */}
              <div className="space-y-2">
                <div className="font-bold text-xs text-fg-emphasized uppercase tracking-wider flex items-center justify-between">
                  <span>SKU Itemization & Line Breakdowns</span>
                  <span className="text-xs text-fg-muted font-mono font-normal">
                    Order Reference: <strong className="text-brand-fg">{linkedOrder?.order_number || 'N/A'}</strong>
                  </span>
                </div>

                <div className={THEME_CLASSES.tableWrapper}>
                  <table className="w-full text-left text-xs text-fg">
                    <thead>
                      <tr className={THEME_CLASSES.tableHeadRow}>
                        <th className="py-2.5 px-3">SKU Code & Name</th>
                        <th className="py-2.5 px-3">HSN</th>
                        <th className="py-2.5 px-3 text-right">Pack Size</th>
                        <th className="py-2.5 px-3 text-right">Quantity</th>
                        <th className="py-2.5 px-3 text-right">PTR Rate (₹)</th>
                        <th className="py-2.5 px-3 text-right">Tax Rate</th>
                        <th className="py-2.5 px-3 text-right">Line Total (INR)</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono text-[11px]">
                      {linkedOrder?.lines && linkedOrder.lines.length > 0 ? (
                        linkedOrder.lines.map((line, idx) => {
                          const skuObj = skus.find((s) => s.id === line.sku_id);
                          return (
                            <tr key={line.id || idx} className={THEME_CLASSES.tableRow}>
                              <td className="py-2 px-3">
                                <div className="font-bold text-fg-emphasized font-sans">{line.sku_name}</div>
                                <div className="text-[10px] text-fg-subtle">{skuObj?.code || line.sku_id}</div>
                              </td>
                              <td className="py-2 px-3 text-fg-muted">{skuObj?.hsn_code || '19053100'}</td>
                              <td className="py-2 px-3 text-right text-fg-muted">{skuObj?.pack_size || 'Std Case'}</td>
                              <td className="py-2 px-3 text-right font-bold text-fg-emphasized tabular-nums">{line.quantity}</td>
                              <td className="py-2 px-3 text-right text-fg tabular-nums">₹{(line.unit_price || 0).toFixed(2)}</td>
                              <td className="py-2 px-3 text-right text-fg-muted tabular-nums">{resolveLineTaxRate(line, skuObj) ?? 0}%</td>
                              <td className="py-2 px-3 text-right font-bold text-success-fg tabular-nums">
                                ₹{(line.total || 0).toLocaleString('en-IN')}
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={7} className="py-4 text-center text-fg-subtle italic font-sans">
                            Order SKU line details generated from consolidated billing manifest.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Financial Totals Summary Bar */}
              <div className="bg-muted p-4 rounded-xl border border-border flex flex-wrap items-center justify-between gap-4 font-mono text-xs">
                <div className="space-y-0.5 text-fg-muted text-[11px] tabular-nums">
                  <div>Taxable Subtotal: <strong className="text-fg-emphasized">₹{(inv.subtotal || 0).toLocaleString('en-IN')}</strong></div>
                  <div>GST Tax Component (SKU Itemized CGST + SGST): <strong className="text-fg-emphasized">₹{((inv.cgst || 0) + (inv.sgst || 0)).toLocaleString('en-IN')}</strong></div>
                </div>

                <div className="text-right tabular-nums">
                  <div className="text-[10px] text-fg-muted uppercase tracking-wider font-sans">Grand Total Invoiced</div>
                  <div className="text-xl font-bold text-fg-emphasized">₹{(inv.total_amount || 0).toLocaleString('en-IN')}</div>
                  <div className="text-[11px] text-success-fg">
                    Paid: ₹{(inv.paid_amount || 0).toLocaleString('en-IN')} | Outstanding: ₹{Math.max(0, (inv.total_amount || 0) - (inv.paid_amount || 0)).toLocaleString('en-IN')}
                  </div>
                </div>
              </div>

              {/* Bottom Action Footer */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setZohoTargetInvoice(inv);
                      setIsZohoPayloadModalOpen(true);
                    }}
                    className={`${THEME_CLASSES.buttonSecondary} text-xs inline-flex items-center gap-1.5`}
                  >
                    <Layers size={13} /> View Zoho API Payload
                  </button>

                  <button
                    onClick={() => {
                      setSelectedInvoiceForDetail(null);
                      setSelectedInvoiceForPrint(inv);
                    }}
                    className={`${THEME_CLASSES.buttonSecondary} text-xs inline-flex items-center gap-1.5`}
                  >
                    <Printer size={13} /> Print GST Invoice
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleExportZohoJsonFile(inv)}
                    className={`${THEME_CLASSES.buttonPrimary} text-xs inline-flex items-center gap-1.5`}
                  >
                    <Download size={13} /> Export Zoho Books JSON
                  </button>
                  <button
                    onClick={() => setSelectedInvoiceForDetail(null)}
                    className={`${THEME_CLASSES.buttonSecondary} text-xs`}
                  >
                    Close Inspector
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ZOHO BOOKS JSON / CSV EXPORT CENTER MODAL */}
      {isZohoSyncModalOpen && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-lg p-6 space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                <Download size={18} className="text-brand-fg" />
                Export Zoho Books JSON / CSV
              </h2>
              <button onClick={() => setIsZohoSyncModalOpen(false)} className="text-fg-muted text-xs hover:text-fg-emphasized">
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 bg-brand-subtle border border-brand-border rounded-xl">
                <div className="font-bold text-brand-fg">Offline Export for Zoho Books / Tally</div>
              </div>

              {/* Data Summary Stats */}
              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                <div className="bg-muted p-3 rounded-xl border border-border">
                  <div className="text-[10px] text-fg-subtle uppercase">Invoices Records</div>
                  <div className="text-base font-bold text-fg-emphasized mt-0.5 tabular-nums">{invoices.length} Invoices</div>
                  <div className="text-[11px] text-brand-fg tabular-nums">{invoices.length - zohoExportedCount} pending export</div>
                </div>

                <div className="bg-muted p-3 rounded-xl border border-border">
                  <div className="text-[10px] text-fg-subtle uppercase">Payment Receipts</div>
                  <div className="text-base font-bold text-success-fg mt-0.5 tabular-nums">{b2bPayments.length} Payments</div>
                  <div className="text-[11px] text-fg-muted">Cash &amp; Bank UTRs</div>
                </div>
              </div>

              <div className="pt-2 flex flex-wrap justify-end gap-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setIsZohoSyncModalOpen(false)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleExportZohoSalesRegister();
                    setIsZohoSyncModalOpen(false);
                  }}
                  className={`${THEME_CLASSES.buttonSuccess} inline-flex items-center gap-1.5`}
                >
                  <FileSpreadsheet size={13} /> Export CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleExportZohoJsonFile(null)}
                  className={`${THEME_CLASSES.buttonPrimary} inline-flex items-center gap-1.5`}
                >
                  <Download size={13} /> Export JSON
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ZOHO JSON API PAYLOAD INSPECTOR MODAL */}
      {isZohoPayloadModalOpen && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-3xl p-6 space-y-4 my-8 max-h-[90vh] flex flex-col`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                <Layers size={18} className="text-info-fg" />
                Zoho Books API Push Payload Viewer
                {zohoTargetInvoice && <span className="text-xs text-info-fg">({zohoTargetInvoice.invoice_number})</span>}
              </h2>
              <button onClick={() => setIsZohoPayloadModalOpen(false)} className="text-fg-muted text-xs hover:text-fg-emphasized">
                ✕
              </button>
            </div>

            <div className="bg-muted p-3 rounded-xl border border-border flex-1 overflow-y-auto font-mono text-[11px] text-fg whitespace-pre">
              {generateZohoInvoicesJsonPayload(zohoTargetInvoice)}
            </div>

            <div className="flex justify-between items-center pt-3 border-t border-border">
              <button
                onClick={() => {
                  navigator.clipboard.writeText(generateZohoInvoicesJsonPayload(zohoTargetInvoice));
                  showBillingBanner('success', 'Zoho API JSON payload copied to clipboard.');
                }}
                className={`${THEME_CLASSES.buttonSecondary} text-xs inline-flex items-center gap-1.5`}
              >
                <Copy size={13} /> Copy JSON Payload
              </button>

              <button
                type="button"
                onClick={() => setIsZohoPayloadModalOpen(false)}
                className={THEME_CLASSES.buttonPrimary}
              >
                Close Viewer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OCCASIONAL CREDIT NOTE DISCOUNT MODAL (EXPLICIT ONLY) */}
      {creditNoteInvoice && (() => {
        const unpaidDue = Math.max(0, Math.round((getInvoiceNetTotal(creditNoteInvoice) - (creditNoteInvoice.paid_amount || 0)) * 100) / 100);
        return (
          <div className={THEME_CLASSES.modalBackdrop}>
            <div className={`${THEME_CLASSES.modalPanel} w-full max-w-md p-6 space-y-4`}>
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <div>
                  <span className="text-[10px] font-mono text-brand-fg uppercase font-bold">
                    Occasional Credit Note Discount
                  </span>
                  <h2 className="text-sm font-bold text-fg-emphasized">
                    {creditNoteInvoice.invoice_number} — {creditNoteInvoice.retailer_name}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setCreditNoteInvoice(null)}
                  className="text-fg-muted hover:text-fg-emphasized text-xs"
                >
                  ✕
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const amt = Number(creditNoteAmt);
                  if (unpaidDue <= 0) {
                    showBillingBanner('error', 'Credit Note blocked: this invoice has zero unpaid balance remaining.');
                    return;
                  }
                  if (!amt || amt <= 0) {
                    showBillingBanner('error', 'Credit discount amount must be greater than zero.');
                    return;
                  }
                  if (amt > unpaidDue) {
                    showBillingBanner('error', `Credit discount cannot exceed unpaid invoice balance (₹${unpaidDue.toLocaleString('en-IN')}).`);
                    return;
                  }
                  const res = await issueCreditNoteDiscount({
                    invoiceId: creditNoteInvoice.id,
                    discountAmount: amt,
                    creditNoteNumber: creditNoteNum,
                    reason: creditNoteReason || 'Occasional Credit Note Discount',
                    issuedByUserId: currentUser?.id,
                    issuedByName: currentUser?.name || activeRole || 'Billing Executive',
                    requestedByRole: activeRole,
                  });
                  if (!res.success) {
                    showBillingBanner('error', res.error || 'Failed to apply credit note.');
                    return;
                  }
                  showBillingBanner(
                    'info',
                    `Credit Note ${creditNoteNum} (-₹${amt.toLocaleString('en-IN')}) sent to Admin / Sub-Admin Approval Queue. Invoice ${creditNoteInvoice.invoice_number} is locked until approved.`
                  );
                  setCreditNoteInvoice(null);
                }}
                className="space-y-3 text-xs"
              >
                <div className="p-3 bg-muted border border-border rounded-xl font-mono text-[11px] space-y-1 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-fg-muted font-sans">Invoice Total:</span>
                    <strong className="text-fg-emphasized">₹{getInvoiceNetTotal(creditNoteInvoice).toLocaleString('en-IN')}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-fg-muted font-sans">Paid So Far:</span>
                    <strong className="text-success-fg">₹{(creditNoteInvoice.paid_amount || 0).toLocaleString('en-IN')}</strong>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-border">
                    <span className="text-fg-muted font-sans">Max Allowable Credit Note:</span>
                    <strong className={unpaidDue > 0 ? 'text-brand-fg' : 'text-destructive-fg'}>
                      ₹{unpaidDue.toLocaleString('en-IN')}
                    </strong>
                  </div>
                </div>

                {unpaidDue <= 0 ? (
                  <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl text-[11px] text-destructive-fg">
                    This invoice is already fully settled (₹0 unpaid balance). A Credit Note cannot be issued against a fully paid invoice.
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block text-fg mb-1 font-medium">Credit Note Number *</label>
                      <input
                        type="text"
                        required
                        value={creditNoteNum}
                        onChange={(e) => setCreditNoteNum(e.target.value)}
                        className={`${THEME_CLASSES.input} w-full font-mono`}
                      />
                    </div>
                    <div>
                      <label className="block text-fg mb-1 font-medium">Credit Discount Amount (₹) *</label>
                      <input
                        type="number"
                        min={1}
                        max={unpaidDue}
                        step="0.01"
                        required
                        value={creditNoteAmt}
                        onChange={(e) => setCreditNoteAmt(e.target.value)}
                        className={`${THEME_CLASSES.input} w-full font-mono font-bold tabular-nums`}
                      />
                    </div>
                    <div>
                      <label className="block text-fg mb-1 font-medium">Reason for Discount *</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Short supply / damaged goods claim"
                        value={creditNoteReason}
                        onChange={(e) => setCreditNoteReason(e.target.value)}
                        className={`${THEME_CLASSES.input} w-full`}
                      />
                    </div>
                    <div className="p-2.5 bg-warning-subtle border border-warning-border rounded-xl text-[11px] text-warning-fg">
                      Every Credit Note enters <strong>Pending Admin Approval</strong> and will deduct from invoice/ledger only after explicit Admin or Sub-Admin approval.
                    </div>
                  </>
                )}

                <div className="flex justify-end gap-2 pt-3 border-t border-border">
                  <button
                    type="button"
                    onClick={() => setCreditNoteInvoice(null)}
                    className={THEME_CLASSES.buttonSecondary}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={unpaidDue <= 0}
                    className={`${THEME_CLASSES.buttonPrimary} disabled:opacity-40 disabled:cursor-not-allowed`}
                  >
                    Submit for Admin Approval
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* GENERATE INVOICE & DISCOUNT / AUTO CREDIT NOTE MODAL (STRICT DELIVERED ORDERS) */}
      {invoiceModalOrder && (() => {
        let hasLiveQtyAmendment = false;
        const previewOrder: Order = {
          ...invoiceModalOrder,
          lines: (invoiceModalOrder.lines || []).map((l) => {
            const key = l.id || l.sku_id;
            const overrideVal = invLineIssuedQty[key];
            if (overrideVal === undefined || overrideVal === null || Number.isNaN(Number(overrideVal))) {
              return l;
            }
            const nextIssued = Math.max(0, Math.round(Number(overrideVal) * 100) / 100);
            const origIssued = Math.max(
              0,
              Number(l.issued_qty ?? l.issued_quantity ?? l.delivered_qty ?? l.verified_quantity ?? l.quantity) || 0
            );
            if (nextIssued !== origIssued) {
              hasLiveQtyAmendment = true;
            }
            return {
              ...l,
              issued_qty: nextIssued,
              issued_quantity: nextIssued,
            };
          }),
        };
        const billSummary = computeIssuedQtyBillingSummary(previewOrder, skus);
        const grossTotal = hasLiveQtyAmendment
          ? billSummary.finalBillableAmount
          : billSummary.finalBillableAmount || Math.round((Number(invoiceModalOrder.total_amount) || 0) * 100) / 100;
        const tax = invModalType === 'REGISTERED_GST' ? billSummary.gstAmount : 0;
        const subtotal = invModalType === 'REGISTERED_GST' ? billSummary.taxableSubtotal : grossTotal;
        const rawDiscountVal = Math.max(0, Number(invDiscountValue) || 0);
        const computedDiscountAmt =
          invDiscountType === 'FLAT'
            ? Math.min(grossTotal, Math.round(rawDiscountVal * 100) / 100)
            : invDiscountType === 'PERCENT'
            ? Math.min(grossTotal, Math.round(((grossTotal * rawDiscountVal) / 100) * 100) / 100)
            : 0;
        const netPayable = Math.max(0, Math.round((grossTotal - computedDiscountAmt) * 100) / 100);

        return (
          <div className={THEME_CLASSES.modalBackdrop}>
            <div className={`${THEME_CLASSES.modalPanel} w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4`}>
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <div>
                  <span className="text-[10px] font-mono text-success-fg uppercase font-bold flex items-center gap-1">
                    <Lock size={11} /> {canAmendIssuedQtyInInvoiceModal ? 'Master PTR Locked · Short/Excess Issued Qty Editable' : 'Locked to Dispatcher Issued Qty × Master PTR'}
                  </span>
                  <h2 className="text-sm font-bold text-fg-emphasized mt-0.5">
                    {invoiceModalOrder.order_number} — {invoiceModalOrder.retailer_name_raw}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setInvoiceModalError(null);
                    setInvoiceModalOrder(null);
                  }}
                  className={`${THEME_CLASSES.buttonSecondary} text-xs py-1 px-2`}
                >
                  ✕
                </button>
              </div>

              {invoiceModalOrder.partial_inward_warning && (
                <div className="p-2.5 rounded-lg bg-warning-subtle border border-warning-border text-warning-fg text-[11px] flex items-start gap-2">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <div>
                    <strong className="font-bold">Short Inward Warning:</strong>{' '}
                    {invoiceModalOrder.inward_short_supply_notes || 'Principal PO arrived with short stock. Amend Issued Qty below before generating the final invoice.'}
                  </div>
                </div>
              )}

              <form
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  handleCreateInvoiceFromOrder(invoiceModalOrder, invModalType, {
                    discountType: invDiscountType,
                    discountValue: rawDiscountVal,
                    rawDiscountInput: invDiscountValue,
                    creditNoteNumber: invCreditNoteNum,
                    creditNoteReason: invCreditNoteReason,
                    lineIssuedQty: invLineIssuedQty,
                    supplyAmendmentReason: invShortSupplyReason,
                  });
                }}
                className="space-y-4 text-xs"
              >
                {/* Editable Issued Qty vs Ordered Qty Breakdown (Preserves Ordered & Verified Qty Untouched) */}
                <div className="border border-border rounded-xl overflow-hidden bg-surface">
                  <div className="px-3 py-2 bg-muted border-b border-border flex items-center justify-between text-[11px]">
                    <span className="font-bold text-fg-emphasized flex items-center gap-1.5">
                      <Lock size={12} className="text-brand-fg" /> Supply-Verified SKU Line Items ({billSummary.lines.length})
                    </span>
                    <div className="flex items-center gap-2">
                      {billSummary.hasSupplyVariance ? (
                        <span className="font-mono tabular-nums text-warning-fg font-semibold">
                          Ordered ₹{billSummary.orderedTotal.toLocaleString('en-IN')} &rarr; Billable ₹{grossTotal.toLocaleString('en-IN')}
                        </span>
                      ) : (
                        <span className="text-success-fg font-semibold">Exact Fulfilment</span>
                      )}
                      {canAmendIssuedQtyInInvoiceModal && hasLiveQtyAmendment && (
                        <button
                          type="button"
                          onClick={() => {
                            const resetMap: Record<string, number> = {};
                            (invoiceModalOrder.lines || []).forEach((l) => {
                              const key = l.id || l.sku_id;
                              resetMap[key] = Math.max(0, Number(l.verified_quantity ?? l.quantity) || 0);
                            });
                            setInvLineIssuedQty(resetMap);
                          }}
                          className="text-[10px] text-brand-fg hover:underline font-semibold cursor-pointer"
                        >
                          Reset Ordered
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="max-h-52 overflow-y-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="sticky top-0 bg-muted/80 border-b border-border text-[10px] uppercase text-fg-subtle font-bold">
                        <tr>
                          <th className="py-1.5 px-3">SKU</th>
                          <th className="py-1.5 px-2 text-right">Master PTR</th>
                          <th className="py-1.5 px-2 text-center">Ordered</th>
                          <th className="py-1.5 px-2 text-center">Issued</th>
                          <th className="py-1.5 px-2 text-center">Variance</th>
                          <th className="py-1.5 px-3 text-right">Locked Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border font-mono tabular-nums">
                        {billSummary.lines.map((line) => {
                          const lineKey = line.lineId || line.skuId;
                          return (
                            <tr key={lineKey}>
                              <td className="py-1.5 px-3 font-sans font-medium text-fg-emphasized">{line.skuName}</td>
                              <td className="py-1.5 px-2 text-right text-fg-muted">₹{line.masterPtr.toLocaleString('en-IN')}</td>
                              <td className="py-1.5 px-2 text-center text-fg-muted">{line.orderedQty}</td>
                              <td className="py-1.5 px-2 text-center font-bold text-fg-emphasized">
                                {canAmendIssuedQtyInInvoiceModal ? (
                                  <input
                                    type="number"
                                    min={0}
                                    step={1}
                                    value={invLineIssuedQty[lineKey] ?? line.issuedQty}
                                    onChange={(e) => {
                                      const parsed = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0);
                                      setInvLineIssuedQty((prev) => ({
                                        ...prev,
                                        [lineKey]: parsed,
                                      }));
                                    }}
                                    aria-label={`Issued qty for ${line.skuName}`}
                                    className="w-16 px-1.5 py-0.5 text-center rounded border border-border-strong bg-surface font-mono font-bold text-fg-emphasized focus:outline-none focus:border-brand-solid"
                                  />
                                ) : (
                                  line.issuedQty
                                )}
                              </td>
                              <td className="py-1.5 px-2 text-center">
                                {line.deltaQty > 0 ? (
                                  <span className="text-warning-fg font-semibold">+{line.deltaQty} Excess</span>
                                ) : line.deltaQty < 0 ? (
                                  <span className="text-info-fg font-semibold">{line.deltaQty} Short</span>
                                ) : (
                                  <span className="text-fg-subtle">0</span>
                                )}
                              </td>
                              <td className="py-1.5 px-3 text-right font-bold text-fg-emphasized">
                                ₹{line.lineGrossTotal.toLocaleString('en-IN')}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {billSummary.hasSupplyVariance && (
                    <div className="p-3 bg-muted/60 border-t border-border space-y-1">
                      <label className="block text-[11px] font-bold text-warning-fg">
                        Short / Excess Supply Reason * (Required when Issued Qty ≠ Ordered Qty)
                      </label>
                      <input
                        type="text"
                        value={invShortSupplyReason}
                        onChange={(e) => setInvShortSupplyReason(e.target.value)}
                        placeholder="e.g. Principal short inwarded 2 pcs / customer accepted partial crate"
                        className={`${THEME_CLASSES.input} w-full`}
                        required
                      />
                    </div>
                  )}
                </div>

                {/* Invoice Type Switch */}
                <div>
                  <label className="block text-fg-muted mb-1.5 font-semibold">Invoice Format</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setInvModalType('REGISTERED_GST')}
                      className={`py-2 px-3 rounded-lg font-semibold border text-xs transition-colors cursor-pointer ${
                        invModalType === 'REGISTERED_GST'
                          ? 'bg-brand-solid text-white border-brand-solid'
                          : 'bg-surface text-fg-muted border-border hover:text-fg-emphasized'
                      }`}
                    >
                      Registered GST Tax Invoice
                    </button>
                    <button
                      type="button"
                      onClick={() => setInvModalType('CASH_NON_GST')}
                      className={`py-2 px-3 rounded-lg font-semibold border text-xs transition-colors cursor-pointer ${
                        invModalType === 'CASH_NON_GST'
                          ? 'bg-warning-solid text-white border-warning-solid'
                          : 'bg-surface text-fg-muted border-border hover:text-fg-emphasized'
                      }`}
                    >
                      Cash Non-GST Invoice
                    </button>
                  </div>
                </div>

                {/* Optional Invoice Trade Discount / Credit Note (Strictly separate from CFS Partner Margin %) */}
                {(() => {
                  const cfsForModal = resolveCfsUserForInvoice(
                    { order_id: invoiceModalOrder.id, company_id: invoiceModalOrder.company_id } as Partial<Invoice>,
                    invoiceModalOrder,
                    users,
                    distributors
                  );
                  return (
                    <div className="p-3.5 bg-muted border border-border rounded-xl space-y-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-bold text-brand-fg block">
                          Occasional Invoice Trade Discount / Credit Note
                        </span>
                        <div className="flex items-center gap-1 bg-surface p-0.5 rounded-lg border border-border">
                          {(['NONE', 'FLAT', 'PERCENT'] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => {
                                setInvDiscountType(mode);
                                if (mode === 'NONE') setInvDiscountValue('');
                              }}
                              className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                                invDiscountType === mode
                                  ? 'bg-brand-solid text-white'
                                  : 'text-fg-muted hover:text-fg-emphasized'
                              }`}
                            >
                              {mode === 'NONE' ? 'No Discount' : mode === 'FLAT' ? 'Flat (₹)' : 'Percent (%)'}
                            </button>
                          ))}
                        </div>
                      </div>
                      {cfsForModal && resolveCfsMarginRatePercent(cfsForModal, invoiceModalOrder.company_id) === 0 && (
                        <div className="p-2 rounded-md bg-amber-50 border border-amber-200 text-amber-900 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-200 text-[11px]">
                          <div className="font-semibold">
                            0% CFS Margin: This invoice will be billed at standard base rates with ₹0 CFS margin accrual.
                          </div>
                        </div>
                      )}

                  {invDiscountType !== 'NONE' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-fg-muted mb-1">
                          {invDiscountType === 'FLAT' ? 'Discount Amount (₹)' : 'Discount Percentage (%)'}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={invDiscountType === 'PERCENT' ? 100 : grossTotal}
                          step="0.01"
                          value={invDiscountValue}
                          onChange={(e) => setInvDiscountValue(e.target.value)}
                          placeholder={invDiscountType === 'FLAT' ? 'e.g. 500' : 'e.g. 2.5'}
                          className={`${THEME_CLASSES.input} w-full font-mono font-bold tabular-nums`}
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-fg-muted mb-1">Auto Credit Note #</label>
                        <input
                          type="text"
                          value={invCreditNoteNum}
                          onChange={(e) => setInvCreditNoteNum(e.target.value)}
                          className={`${THEME_CLASSES.input} w-full font-mono`}
                          required
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-fg-muted mb-1">Discount / Credit Note Reason</label>
                        <input
                          type="text"
                          value={invCreditNoteReason}
                          onChange={(e) => setInvCreditNoteReason(e.target.value)}
                          placeholder="e.g. Trade scheme / short supply / cash discount"
                          className={`${THEME_CLASSES.input} w-full`}
                          required
                        />
                      </div>
                      </div>
                    )}
                    </div>
                  );
                })()}

                {/* Live Calculation Breakdown */}
                <div className="p-3.5 bg-muted border border-border rounded-xl font-mono space-y-1.5 text-xs tabular-nums">
                  {invModalType === 'REGISTERED_GST' ? (
                    <>
                      <div className="flex justify-between text-fg-muted">
                        <span className="font-sans">Taxable Subtotal (Excl. GST):</span>
                        <span>₹{subtotal.toLocaleString('en-IN')}</span>
                      </div>
                      <div className="flex justify-between text-fg-muted">
                        <span className="font-sans">Included GST (SKU Itemized CGST + SGST):</span>
                        <span>₹{tax.toLocaleString('en-IN')}</span>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between text-warning-fg text-[11px]">
                      <span className="font-sans">Commercial Cash Bill (GST-Inclusive PTR Preserved):</span>
                      <span>Incl. ₹{billSummary.gstAmount.toLocaleString('en-IN')} GST</span>
                    </div>
                  )}
                  <div className="flex justify-between text-fg-emphasized font-semibold">
                    <span className="font-sans">Locked Gross Invoice Total (Issued Qty × PTR):</span>
                    <span>₹{grossTotal.toLocaleString('en-IN')}</span>
                  </div>
                  {computedDiscountAmt > 0 && (
                    <div className="flex justify-between text-brand-fg font-semibold">
                      <span className="font-sans">Credit Note Discount ({invCreditNoteNum}):</span>
                      <span>- ₹{computedDiscountAmt.toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-fg-emphasized font-bold text-sm pt-2 border-t border-border">
                    <span className="font-sans">Final Net Payable Invoice:</span>
                    <span className="text-success-fg">₹{netPayable.toLocaleString('en-IN')}</span>
                  </div>
                </div>

                {/* Optional Inline Payment Recording During Invoice Generation */}
                <div className="p-3.5 bg-muted border border-border rounded-xl space-y-3">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="font-bold text-fg-emphasized block">
                      Record Payment Received Now (Optional)
                    </span>
                    <input
                      type="checkbox"
                      checked={invRecordPayEnabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setInvRecordPayEnabled(checked);
                        if (checked && !invRecordPayAmount) {
                          setInvRecordPayAmount(String(netPayable));
                        }
                      }}
                      className="rounded border-border-strong accent-brand-solid w-4 h-4 cursor-pointer"
                    />
                  </label>

                  {invRecordPayEnabled && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-border">
                      <div>
                        <label className="block text-[11px] text-fg-muted mb-1">Mode</label>
                        <select
                          value={invRecordPayMode}
                          onChange={(e) => setInvRecordPayMode(e.target.value as PaymentMode)}
                          className={`${THEME_CLASSES.select} w-full`}
                        >
                          <option value="CASH">Cash</option>
                          <option value="UPI">UPI</option>
                          <option value="NEFT_RTGS">NEFT / RTGS</option>
                          <option value="CHEQUE">Cheque</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-fg-muted mb-1">Amount Received (₹) *</label>
                        <input
                          type="number"
                          min={0.01}
                          step="0.01"
                          value={invRecordPayAmount}
                          onChange={(e) => setInvRecordPayAmount(e.target.value)}
                          placeholder={String(netPayable)}
                          className={`${THEME_CLASSES.input} w-full font-mono font-bold tabular-nums`}
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-fg-muted mb-1">
                          {invRecordPayMode === 'CASH' ? 'Receipt Ref (Optional)' : 'UTR / Reference No. *'}
                        </label>
                        <input
                          type="text"
                          value={invRecordPayRef}
                          onChange={(e) => setInvRecordPayRef(e.target.value)}
                          placeholder={invRecordPayMode === 'CASH' ? 'e.g. CASH-REC-01' : 'e.g. UTR12345678'}
                          className={`${THEME_CLASSES.input} w-full font-mono`}
                          required={invRecordPayMode !== 'CASH'}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {computedDiscountAmt > 0 && (
                  <div className="p-3 bg-warning-subtle border border-warning-border rounded-xl text-[11px] text-warning-fg flex items-start gap-2">
                    <ShieldAlert size={15} className="text-warning-fg shrink-0 mt-0.5" />
                    <span>
                      <strong>Admin / Sub-Admin Approval Required:</strong> All invoice discounts &amp; Credit Notes require independent Admin or Sub-Admin sign-off. Submitted by{' '}
                      <span className="font-mono font-bold">{activeRole}</span> — the invoice will be created &amp;{' '}
                      <strong>locked at Gross ₹{grossTotal.toLocaleString('en-IN')}</strong> until approved for Credit Note{' '}
                      <span className="font-mono font-bold">#{invCreditNoteNum}</span> (-₹{computedDiscountAmt.toLocaleString('en-IN')}).
                    </span>
                  </div>
                )}

                {invoiceModalError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 dark:bg-rose-950/30 dark:border-rose-800 dark:text-rose-200 text-xs font-medium flex items-start gap-2">
                    <ShieldAlert size={15} className="shrink-0 mt-0.5" />
                    <span className="flex-1">{invoiceModalError}</span>
                    <button
                      type="button"
                      onClick={() => setInvoiceModalError(null)}
                      className="text-rose-700 dark:text-rose-300 font-bold opacity-80 hover:opacity-100 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-border">
                  <button
                    type="button"
                    onClick={() => {
                      setInvoiceModalError(null);
                      setInvoiceModalOrder(null);
                    }}
                    className={THEME_CLASSES.buttonSecondary}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={`${THEME_CLASSES.buttonPrimary} flex items-center gap-1.5`}
                  >
                    <CheckCircle2 size={14} /> Confirm &amp; Post Invoice
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

