import React, { useState, useEffect, useMemo } from 'react';
import { useAppStore } from '../../data/store';
import { Order, OrderInvoicingType } from '../../types';
import { PageHeader } from '../common/PageHeader';
import {
  getCoveredAbsentBEs,
  getMappedCreditNoteRequestsForBE,
  getMappedInvoicesForBE,
  getMappedOrdersForBE,
  getMappedPartyIdsForBE,
  isOrderAssignedToBE,
  isOrderUnassignedToAnyBE,
  getOrderFinancialSummary,
  resolveEffectiveBEId,
  resolveEffectiveOrderSourceRole,
  resolveLineTaxRate,
  resolveOrderPrimaryOwnerBEId,
} from '../../utils/caRoutingLogic';
import { buildPartyCreditRecords, resolveOrderCreditExposure } from '../../utils/creditLedger';
import { isOnboardingAuthorized } from '../../utils/authClient';
import {
  getEffectiveLineCompanyId,
  resolveOrderPrimaryDispatchPointId,
  UNMAPPED_DISPATCH_POINT_ID,
  UNMAPPED_DISPATCH_POINT_LABEL,
} from '../../utils/dispatchRouting';
import {
  buildSalesRepRemittanceSummaries,
} from '../../utils/salesRepMetrics';
import {
  isStockAdditionEntry,
  isStockSubtractionEntry,
} from '../../utils/dispatcherSync';
import {
  detectInwardGrnVariances,
  detectExcessDispatchAllocations,
  detectClosingTransferDiscrepancies,
  getDepotAvailableStockMap,
} from '../../utils/stockAvailability';
import {
  formatBestISTDateTime,
  formatISTDateTime,
  parseTimestampMs,
  sortNewestFirst,
  sortOldestFirst,
} from '../../utils/dateFormat';
import { KPICard } from '../common/KPICard';
import { CompanyLogo } from '../common/CompanyLogo';
import { AdminOwnerAnalytics, DASHBOARD_PERIOD_LABELS, DashboardPeriod, isPartyOverLimit, isSellableSku } from './AdminOwnerAnalytics';
import { StockDeliveryVarianceAudit } from '../common/StockDeliveryVarianceAudit';
import { formatINR } from '../../utils/currency';
import { addDaysToYYYYMMDD, getISTDateString } from '../../utils/dispatchBatching';
import { computeTodayPulseSummary } from '../../utils/dailyBusinessReports';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import { resolveDisplayUserCode } from '../../utils/userCode';
import { BEDistributorOrderPunchModal } from '../common/BEDistributorOrderPunchModal';
import {
  Home,
  ShoppingCart,
  Boxes,
  Receipt,
  AlertTriangle,
  FileCheck2,
  CheckCircle2,
  TrendingUp,
  Clock,
  Send,
  Plus,
  RefreshCw,
  Building,
  Building2,
  ShieldAlert,
  ShieldCheck,
  ChevronRight,
  ArrowUpRight,
  DollarSign,
  Truck,
  Lock,
  Eye,
  X,
  FileText,
  UserCheck,
  MapPin,
  Calendar,
  CreditCard,
  Info,
  Coins,
  FileSpreadsheet,
  Target,
  Wallet,
  Users,
  Search,
  Filter
} from 'lucide-react';

interface HomeViewProps {
  onNavigate: (module: string) => void;
  onOpenBillingOrder?: (orderId: string) => void;
  onOpenReportTab?: (tabId: 'COLLECTIONS_WITH_LEDGER' | 'DAILY_USER_ACTIVITY') => void;
  onOpenOnboarding: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  onNavigate,
  onOpenBillingOrder,
  onOpenReportTab,
  onOpenOnboarding,
}) => {
  const {
    activeTenant,
    activeTenantSettings,
    activeRole = 'ADMIN',
    orders = [],
    invoices = [],
    claims = [],
    skus = [],
    retailers = [],
    distributors = [],
    stockLedger = [],
    inwardReceipts = [],
    dispatchAllocations = [],
    stockTransfers = [],
    dispatchPoints = [],
    companies = [],
    payments = [],
    creditNoteRequests = [],
    stockCorrectionRequests = [],
    marginPayoutRequests = [],
    cfsMarginLedger = [],
    salesRepRemittanceLedger = [],
    returnableAssetLedger = [],
    users = [],
    currentUser,
    updateOrderStatus,
    markOrdersDelivered,
    updateClaimStatus,
    addOrder,
    updateOrder,
    verifyAndApproveOrderByBilling,
  } = useAppStore();

  const [selectedOrderForReview, setSelectedOrderForReview] = useState<Order | null>(null);
  const [homeReviewInvoicingType, setHomeReviewInvoicingType] = useState<OrderInvoicingType>('REGISTERED_GST');
  const [homeReviewError, setHomeReviewError] = useState<string | null>(null);
  const [isBEPunchOpen, setIsBEPunchOpen] = useState(false);
  const [selectedBEClientId, setSelectedBEClientId] = useState<string | undefined>(undefined);
  const [homeBanner, setHomeBanner] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [triageTab, setTriageTab] = useState<'ALL' | 'GRN' | 'PARTIAL' | 'EXCESS' | 'TRANSFER' | 'TYPO'>('ALL');
  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);
  const [dashboardPeriod, setDashboardPeriod] = useState<DashboardPeriod>('ALL');
  const [beLookupQuery, setBeLookupQuery] = useState('');
  const [beBlockedOnlyFilter, setBeBlockedOnlyFilter] = useState(false);
  const [beCnTrackerFilter, setBeCnTrackerFilter] = useState<'ALL' | 'PENDING_ADMIN_APPROVAL' | 'APPROVED' | 'REJECTED'>('ALL');

  // Strict access gate: Tenant Setup is restricted to authorized platform administrators
  const isOnboardingAdmin = isOnboardingAuthorized(currentUser);

  // Sync invoicing classification default whenever an order is opened for review
  useEffect(() => {
    setHomeReviewError(null);
    if (selectedOrderForReview) {
      if (selectedOrderForReview.order_invoicing_type) {
        setHomeReviewInvoicingType(selectedOrderForReview.order_invoicing_type);
      } else {
        const ret = retailers.find(
          (r) =>
            r.id === selectedOrderForReview.retailer_id ||
            r.name.toLowerCase() === selectedOrderForReview.retailer_name_raw.toLowerCase()
        );
        setHomeReviewInvoicingType(ret?.gstin ? 'REGISTERED_GST' : 'UNREGISTERED_CASH');
      }
    }
  }, [selectedOrderForReview, retailers]);

  const safeOrders = orders || [];
  const safeInvoices = invoices || [];
  const safeClaims = claims || [];
  const safeSkus = skus || [];
  const safeRetailers = retailers || [];
  const safeStockLedger = stockLedger || [];
  const safeDispatchPoints = dispatchPoints || [];

  // Common calculations (strictly exclude CANCELLED orders; compute cash collected from VERIFIED B2B payments)
  const activeNonCancelledOrders = useMemo(
    () => safeOrders.filter((o) => o.status !== 'CANCELLED'),
    [safeOrders]
  );
  const totalSalesValue = activeNonCancelledOrders.reduce((sum, o) => sum + (o.total_amount || 0), 0);
  const pendingOrders = activeNonCancelledOrders.filter(
    (o) =>
      o.status === 'PENDING_VERIFICATION' ||
      o.status === 'PUNCHED' ||
      o.status === 'FLAGGED'
  );
  const flaggedOrders = activeNonCancelledOrders.filter((o) => o.has_below_cost_lines);

  const creditThreshold = activeTenantSettings?.credit_limit_default ?? 50000;
  const partyCreditRecords = useMemo(
    () =>
      buildPartyCreditRecords({
        retailers: safeRetailers,
        distributors,
        users,
        orders: safeOrders,
        invoices: safeInvoices,
        payments,
        defaultCreditLimit: creditThreshold,
      }),
    [safeRetailers, distributors, users, safeOrders, safeInvoices, payments, creditThreshold]
  );

  const todayPulse = useMemo(
    () =>
      computeTodayPulseSummary({
        users,
        distributors,
        retailers: safeRetailers,
        orders: safeOrders,
        invoices: safeInvoices,
        payments,
        salesRepRemittanceLedger,
        defaultCreditLimit: creditThreshold,
        precomputedPartyCreditRecords: partyCreditRecords,
      }),
    [
      users,
      distributors,
      safeRetailers,
      safeOrders,
      safeInvoices,
      payments,
      salesRepRemittanceLedger,
      creditThreshold,
      partyCreditRecords,
    ]
  );

  const verifiedB2BPayments = useMemo(
    () =>
      (payments || []).filter(
        (p) => p.status === 'VERIFIED' && p.payment_purpose !== 'SALES_REP_REMITTANCE'
      ),
    [payments]
  );
  const totalInvoicedValue = safeInvoices.reduce((sum, i) => sum + (i.total_amount || 0), 0);
  const totalCollectedValue =
    Math.round(
      verifiedB2BPayments.reduce(
        (sum, p) => sum + Math.max(0, Number(p.verified_amount ?? p.amount) || 0),
        0
      ) * 100
    ) / 100;
  const collectionEfficiencyPct =
    totalSalesValue > 0 ? (totalCollectedValue / totalSalesValue) * 100 : 0;
  const totalOutstandingValue =
    Math.round(
      partyCreditRecords.reduce((sum, p) => sum + (p.total_liability || 0), 0) * 100
    ) / 100;

  const openClaims = safeClaims.filter((c) => c.status !== 'SETTLED' && c.status !== 'REJECTED');
  const openClaimsVal = Math.round(openClaims.reduce((s, c) => s + (c.claim_amount || 0), 0) * 100) / 100;
  const openLeakageFlaggedCount = openClaims.filter((c) => c.is_leakage_flagged).length;

  const overLimitParties = partyCreditRecords.filter(isPartyOverLimit);

  const sellableSkus = useMemo(() => safeSkus.filter(isSellableSku), [safeSkus]);
  const { totalPhysicalUnits, closingStockValue } = useMemo(() => {
    const sellableById = new Map(sellableSkus.map((s) => [s.id, s]));
    const dpIds = new Set<string>(safeDispatchPoints.map((d) => d.id));
    for (const st of safeStockLedger) {
      if (st.dispatch_point_id) dpIds.add(st.dispatch_point_id);
    }
    let units = 0;
    let value = 0;
    for (const dpId of dpIds) {
      const stockMap = getDepotAvailableStockMap(dpId, safeStockLedger, activeNonCancelledOrders);
      for (const [skuId, info] of Object.entries(stockMap)) {
        const sku = sellableById.get(skuId);
        if (!sku || info.physicalOnHand <= 0) continue;
        units += info.physicalOnHand;
        value += info.physicalOnHand * (Number(sku.landing_price) || 0);
      }
    }
    return {
      totalPhysicalUnits: Math.round(units),
      closingStockValue: Math.round(value * 100) / 100,
    };
  }, [sellableSkus, safeDispatchPoints, safeStockLedger, activeNonCancelledOrders]);

  const cfsEligibleMarginTotal = useMemo(
    () =>
      (cfsMarginLedger || [])
        .filter((e) => e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.status === 'ELIGIBLE_FOR_PAYOUT')
        .reduce((s, e) => s + (Number(e.credit_amount) || 0), 0),
    [cfsMarginLedger]
  );
  const cfsApprovedReadyTotal = useMemo(
    () =>
      (marginPayoutRequests || [])
        .filter((r) => r.status === 'APPROVED_FOR_PAYOUT')
        .reduce((s, r) => s + (Number(r.total_margin_amount) || 0), 0),
    [marginPayoutRequests]
  );
  const cfsMarginPayableTotal = Math.round((cfsEligibleMarginTotal + cfsApprovedReadyTotal) * 100) / 100;

  const recentOrdersSorted = useMemo(
    () => sortNewestFirst(safeOrders).slice(0, 6),
    [safeOrders]
  );

  const salesRepSummaries = useMemo(
    () =>
      buildSalesRepRemittanceSummaries({
        tenantId: activeTenant?.id || 'tenant_ms_enterprises',
        users,
        orders:
          activeRole === 'BILLING'
            ? getMappedOrdersForBE(currentUser?.id, safeOrders, users, distributors)
            : safeOrders,
        payments,
        remittanceLedger: salesRepRemittanceLedger,
        companies,
        dispatchPoints,
        billingExecutiveIdFilter:
          activeRole === 'BILLING' ? currentUser?.id || '__none__' : null,
      }),
    [activeTenant?.id, activeRole, currentUser?.id, users, safeOrders, distributors, payments, salesRepRemittanceLedger, companies, dispatchPoints]
  );
  const totalSalesRepPendingRemittance = salesRepSummaries.reduce((s, r) => s + r.pendingRemittance, 0);
  const pendingSalesRepRemittancesCount = payments.filter(
    (p) =>
      p.payment_purpose === 'SALES_REP_REMITTANCE' &&
      (p.status === 'PENDING' || (p.status as string) === 'PENDING_VERIFICATION')
  ).length;
  const pendingCreditNoteRequests = (creditNoteRequests || []).filter(
    (r) => r.status === 'PENDING_ADMIN_APPROVAL'
  );
  const pendingCreditNoteTotal = pendingCreditNoteRequests.reduce(
    (sum, r) => sum + (Number(r.requested_discount_amount ?? r.discount_amount) || 0),
    0
  );
  const pendingStockCorrections = useMemo(
    () =>
      (stockCorrectionRequests || [])
        .filter((r) => r.status === 'PENDING_ADMIN_APPROVAL')
        .sort((a, b) => new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime()),
    [stockCorrectionRequests]
  );
  const pendingMarginPayoutRequests = useMemo(
    () =>
      (marginPayoutRequests || [])
        .filter((r) => r.status === 'PENDING_ADMIN_APPROVAL')
        .sort((a, b) => new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime()),
    [marginPayoutRequests]
  );
  const pendingMarginPayoutTotal = pendingMarginPayoutRequests.reduce(
    (sum, r) => sum + (Number(r.total_margin_amount) || 0),
    0
  );

  const inwardGrnVariances = useMemo(
    () =>
      detectInwardGrnVariances({
        inwardReceipts,
        stockLedger: safeStockLedger,
        dispatchPoints: safeDispatchPoints,
        companies,
        skus: safeSkus,
      }),
    [inwardReceipts, safeStockLedger, safeDispatchPoints, companies, safeSkus]
  );

  const excessDispatchAlerts = useMemo(
    () =>
      detectExcessDispatchAllocations({
        orders: safeOrders,
        dispatchAllocations,
        dispatchPoints: safeDispatchPoints,
        retailers: safeRetailers,
        distributors,
        users,
        invoices: safeInvoices,
        payments,
        defaultCreditLimit: creditThreshold,
      }),
    [safeOrders, dispatchAllocations, safeDispatchPoints, safeRetailers, distributors, users, safeInvoices, payments, creditThreshold]
  );

  const closingTransferVariances = useMemo(
    () =>
      detectClosingTransferDiscrepancies({
        stockTransfers,
        stockLedger: safeStockLedger,
        dispatchPoints: safeDispatchPoints,
      }),
    [stockTransfers, safeStockLedger, safeDispatchPoints]
  );

  const partialDeliveryOrders = useMemo(
    () =>
      safeOrders
        .filter(
          (o) =>
            o.status !== 'CANCELLED' &&
            (o.delivery_modified ||
              (o.undelivered_total_qty || 0) > 0 ||
              (o.lines || []).some((l) => (l.undelivered_qty || 0) > 0))
        )
        .sort((a, b) =>
          String(b.delivery_modified_at || b.delivered_at || '').localeCompare(
            String(a.delivery_modified_at || a.delivered_at || '')
          )
        ),
    [safeOrders]
  );

  const totalOperationalVariancesCount =
    inwardGrnVariances.length +
    excessDispatchAlerts.length +
    partialDeliveryOrders.length +
    closingTransferVariances.length +
    pendingStockCorrections.length;

  const companyWiseSales = useMemo(() => {
    return (companies || []).map((comp) => {
      let salesValue = 0;
      let orderCount = 0;
      safeOrders.forEach((ord) => {
        if (ord.status === 'CANCELLED') return;
        const lines = (ord.lines || []).filter(
          (l) => getEffectiveLineCompanyId(l, ord, safeSkus) === comp.id
        );
        if (lines.length > 0) {
          orderCount += 1;
          lines.forEach((l) => {
            const qty = l.verified_quantity ?? l.quantity ?? 0;
            salesValue += Number(l.total) || qty * (Number(l.unit_price) || 0);
          });
        } else if (ord.company_id === comp.id && (!ord.lines || ord.lines.length === 0)) {
          orderCount += 1;
          salesValue += Number(ord.total_amount) || 0;
        }
      });
      return {
        company: comp,
        salesValue: Math.round(salesValue * 100) / 100,
        orderCount,
      };
    });
  }, [companies, safeOrders, safeSkus]);

  // Period-filtered datasets using IST calendar boundaries (for Admin/Sub-Admin Executive Cockpit)
  const periodBounds = useMemo(() => {
    const todayIST = getISTDateString(new Date());
    const sevenDaysAgoIST = addDaysToYYYYMMDD(todayIST, -6);
    const monthStartIST = `${todayIST.slice(0, 7)}-01`;
    return { todayIST, sevenDaysAgoIST, monthStartIST };
  }, []);

  const matchesDashboardPeriod = (dateRaw?: string | null): boolean => {
    if (dashboardPeriod === 'ALL') return true;
    if (!dateRaw) return false;
    const dayKey = getISTDateString(dateRaw);
    if (!dayKey) return false;
    if (dashboardPeriod === 'TODAY') return dayKey === periodBounds.todayIST;
    if (dashboardPeriod === '7D') {
      return dayKey >= periodBounds.sevenDaysAgoIST && dayKey <= periodBounds.todayIST;
    }
    return dayKey >= periodBounds.monthStartIST && dayKey <= periodBounds.todayIST;
  };

  const periodOrders = useMemo(
    () =>
      dashboardPeriod === 'ALL'
        ? activeNonCancelledOrders
        : activeNonCancelledOrders.filter((ord) =>
            matchesDashboardPeriod(
              ord.order_date ||
                ord.created_at ||
                ord.confirmed_at ||
                ord.verified_at ||
                ord.dispatched_at ||
                ord.delivered_at
            )
          ),
    [activeNonCancelledOrders, dashboardPeriod, periodBounds]
  );

  const periodVerifiedB2BPayments = useMemo(
    () =>
      dashboardPeriod === 'ALL'
        ? verifiedB2BPayments
        : verifiedB2BPayments.filter((p) =>
            matchesDashboardPeriod(p.verified_at || p.payment_date || p.created_at)
          ),
    [verifiedB2BPayments, dashboardPeriod, periodBounds]
  );

  const periodSalesValue = periodOrders.reduce((sum, o) => sum + (o.total_amount || 0), 0);
  const periodCollectedValue =
    Math.round(
      periodVerifiedB2BPayments.reduce(
        (sum, p) => sum + Math.max(0, Number(p.verified_amount ?? p.amount) || 0),
        0
      ) * 100
    ) / 100;
  const periodCollectionEfficiencyPct =
    periodSalesValue > 0 ? (periodCollectedValue / periodSalesValue) * 100 : 0;
  const periodInvoicesCount = useMemo(
    () =>
      dashboardPeriod === 'ALL'
        ? safeInvoices.length
        : safeInvoices.filter((i) =>
            matchesDashboardPeriod(i.invoice_date || i.verified_at)
          ).length,
    [safeInvoices, dashboardPeriod, periodBounds]
  );

  const periodCfsMarginPayableTotal = useMemo(() => {
    if (dashboardPeriod === 'ALL') return cfsMarginPayableTotal;
    const eligible = (cfsMarginLedger || [])
      .filter(
        (e) =>
          e.entry_type === 'ORDER_MARGIN_ACCRUED' &&
          e.status === 'ELIGIBLE_FOR_PAYOUT' &&
          matchesDashboardPeriod(e.created_at)
      )
      .reduce((s, e) => s + (Number(e.credit_amount) || 0), 0);
    const approvedReady = (marginPayoutRequests || [])
      .filter(
        (r) =>
          r.status === 'APPROVED_FOR_PAYOUT' &&
          matchesDashboardPeriod(r.reviewed_at || r.requested_at)
      )
      .reduce((s, r) => s + (Number(r.total_margin_amount) || 0), 0);
    return Math.round((eligible + approvedReady) * 100) / 100;
  }, [cfsMarginLedger, marginPayoutRequests, cfsMarginPayableTotal, dashboardPeriod, periodBounds]);

  const periodOpenClaims = useMemo(
    () =>
      dashboardPeriod === 'ALL'
        ? openClaims
        : openClaims.filter((c) => matchesDashboardPeriod(c.raised_date)),
    [openClaims, dashboardPeriod, periodBounds]
  );
  const periodOpenClaimsVal =
    Math.round(periodOpenClaims.reduce((s, c) => s + (c.claim_amount || 0), 0) * 100) / 100;
  const periodOpenLeakageFlaggedCount = periodOpenClaims.filter((c) => c.is_leakage_flagged).length;

  const periodCompanyWiseSales = useMemo(() => {
    return (companies || []).map((comp) => {
      let salesValue = 0;
      let orderCount = 0;
      periodOrders.forEach((ord) => {
        const lines = (ord.lines || []).filter(
          (l) => getEffectiveLineCompanyId(l, ord, safeSkus) === comp.id
        );
        if (lines.length > 0) {
          orderCount += 1;
          lines.forEach((l) => {
            const qty = l.verified_quantity ?? l.quantity ?? 0;
            salesValue += Number(l.total) || qty * (Number(l.unit_price) || 0);
          });
        } else if (ord.company_id === comp.id && (!ord.lines || ord.lines.length === 0)) {
          orderCount += 1;
          salesValue += Number(ord.total_amount) || 0;
        }
      });
      return {
        company: comp,
        salesValue: Math.round(salesValue * 100) / 100,
        orderCount,
      };
    });
  }, [companies, periodOrders, safeSkus]);

  // ---------------------------------------------------------------------------
  // 1. ADMIN / SUB-ADMIN HOME (Cross-Module Overview)
  // ---------------------------------------------------------------------------
  if (activeRole === 'ADMIN' || activeRole === 'SUB_ADMIN') {
    const unassignedOrders = safeOrders.filter(
      (o) => o.status !== 'CANCELLED' && isOrderUnassignedToAnyBE(o, users, distributors)
    );
    const activeBEs = users.filter((u) => u.role === 'BILLING' && u.is_active !== false);
    const quickNavChips = [
      { label: 'Orders', icon: ShoppingCart, module: 'orders', color: 'text-info-fg', count: activeNonCancelledOrders.length, roles: ['ADMIN', 'SUB_ADMIN', 'BILLING', 'ORDER_PUNCHER', 'COMMISSION_AGENT'] },
      { label: 'Inventory', icon: Boxes, module: 'inventory', color: 'text-success-fg', count: sellableSkus.length, roles: ['ADMIN', 'SUB_ADMIN', 'DISPATCHER'] },
      { label: 'Billing', icon: Receipt, module: 'billing', color: 'text-brand-fg', count: safeInvoices.length, roles: ['ADMIN', 'SUB_ADMIN', 'BILLING', 'ACCOUNTANT'] },
      { label: 'Credit', icon: AlertTriangle, module: 'credit', color: 'text-warning-fg', count: overLimitParties.length, roles: ['ADMIN', 'SUB_ADMIN', 'ACCOUNTANT'] },
      { label: 'Claims', icon: FileCheck2, module: 'claims', color: 'text-destructive-fg', count: openClaims.length, roles: ['ADMIN', 'SUB_ADMIN'] },
    ].filter((item) => item.roles.includes(activeRole));

    const hasAnyExpandedQueue =
      pendingCreditNoteRequests.length > 0 ||
      pendingMarginPayoutRequests.length > 0 ||
      unassignedOrders.length > 0;

    return (
      <div className="space-y-4">
        <PageHeader
          icon={Home}
          title="Operational Overview"
          actions={
            <div
              className="inline-flex items-center rounded-lg border border-border bg-muted p-0.5"
              role="group"
              aria-label="Global Dashboard Time-Frame Filter"
            >
              {(['TODAY', '7D', 'MTD', 'ALL'] as const).map((periodKey) => (
                <button
                  key={periodKey}
                  type="button"
                  onClick={() => setDashboardPeriod(periodKey)}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                    dashboardPeriod === periodKey
                      ? 'bg-brand-solid text-white shadow-sm'
                      : 'text-fg-muted hover:text-fg-emphasized'
                  }`}
                >
                  {DASHBOARD_PERIOD_LABELS[periodKey]}
                </button>
              ))}
            </div>
          }
        />

        {/* Clickable Top 5 KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-stretch">
          {[
            {
              key: 'sales',
              title: 'Net Billed Sales',
              value: `₹${Math.round(periodSalesValue || 0).toLocaleString('en-IN')}`,
              footer: `${periodOrders.length} active ${periodOrders.length === 1 ? 'order' : 'orders'}`,
              icon: ShoppingCart,
              iconClass: 'text-[#2563eb] bg-blue-50 border-blue-200/80 dark:bg-blue-950/40 dark:border-blue-800/60',
              target: 'orders',
              tooltip: 'Open Orders',
            },
            {
              key: 'stock',
              title: 'Closing Stock Value',
              value: `₹${Math.round(closingStockValue || 0).toLocaleString('en-IN')}`,
              footer: `${totalPhysicalUnits.toLocaleString('en-IN')} units`,
              icon: Boxes,
              iconClass: 'text-emerald-600 bg-emerald-50 border-emerald-200/80 dark:bg-emerald-950/40 dark:border-emerald-800/60',
              target: 'inventory',
              tooltip: 'Open Inventory',
            },
            {
              key: 'collected',
              title: 'Cash & Bank Collected',
              value: `₹${Math.round(periodCollectedValue || 0).toLocaleString('en-IN')}`,
              footer: `${periodCollectionEfficiencyPct.toFixed(1)}% collected • ${periodVerifiedB2BPayments.length} ${periodVerifiedB2BPayments.length === 1 ? 'receipt' : 'receipts'}`,
              icon: Receipt,
              iconClass: 'text-blue-600 bg-blue-50 border-blue-200/80 dark:bg-blue-950/40 dark:border-blue-800/60',
              target: 'billing',
              tooltip: 'Open Billing',
            },
            {
              key: 'receivable',
              title: 'Money to Collect',
              value: `₹${Math.round(totalOutstandingValue || 0).toLocaleString('en-IN')}`,
              footer: `${overLimitParties.length} over-limit ${overLimitParties.length === 1 ? 'party' : 'parties'}`,
              icon: AlertTriangle,
              iconClass: 'text-amber-600 bg-amber-50 border-amber-200/80 dark:bg-amber-950/40 dark:border-amber-800/60',
              target: 'credit',
              tooltip: 'Open Credit Management',
            },
            {
              key: 'claims',
              title: 'CFS Margin & Claims',
              value: `₹${Math.round(periodCfsMarginPayableTotal || 0).toLocaleString('en-IN')}`,
              footer: `${formatINR(periodOpenClaimsVal)} open claims`,
              icon: Wallet,
              iconClass: 'text-rose-600 bg-rose-50 border-rose-200/80 dark:bg-rose-950/40 dark:border-rose-800/60',
              target: 'claims',
              tooltip: 'Open Claims & Margin Recovery',
            },
          ].map((card) => (
            <button
              key={card.key}
              type="button"
              onClick={() => onNavigate(card.target)}
              title={card.tooltip}
              className="flex flex-col justify-between p-4 rounded-xl bg-white dark:bg-surface border border-slate-200/80 dark:border-border hover:border-slate-300 dark:hover:border-border-strong text-left w-full h-full cursor-pointer transition-all hover:-translate-y-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid shadow-[var(--shadow-card)]"
            >
              <div className="flex items-center justify-between gap-2 min-h-[28px] w-full">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-fg-muted whitespace-nowrap truncate">
                  {card.title}
                </span>
                <span
                  className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${card.iconClass}`}
                >
                  <card.icon size={14} />
                </span>
              </div>

              <div className="text-2xl font-bold text-slate-900 dark:text-fg-emphasized font-mono tabular-nums mt-2 tracking-tight whitespace-nowrap truncate w-full">
                {card.value}
              </div>

              <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-border text-xs text-slate-500 dark:text-fg-muted tabular-nums whitespace-nowrap truncate w-full">
                {card.footer}
              </div>
            </button>
          ))}
        </div>

        {/* Compact 1-Row Daily Pulse with Merged Module Jump Chips & Report Shortcuts */}
        <div className={`${THEME_CLASSES.card} px-4 py-2.5 flex flex-wrap items-center justify-between gap-3`}>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800">
                <DollarSign size={14} />
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider font-semibold text-fg-subtle">
                  Today&apos;s Verified Collections
                </div>
                <div className="text-sm font-bold font-mono tabular-nums text-emerald-800 dark:text-emerald-200">
                  {formatINR(todayPulse.todayVerifiedCollections)}
                </div>
              </div>
            </div>

            <div className="hidden sm:block h-7 w-px bg-border" />

            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800">
                <UserCheck size={14} />
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider font-semibold text-fg-subtle">
                  Active Users
                </div>
                <div className="text-sm font-bold font-mono tabular-nums text-fg-emphasized">
                  {todayPulse.activeOrderingCount} / {todayPulse.totalActiveUsers}
                </div>
              </div>
            </div>

            <div className="hidden sm:block h-7 w-px bg-border" />

            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">
                <Users size={14} />
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider font-semibold text-fg-subtle">
                  Inactive Users
                </div>
                <div className="text-sm font-bold font-mono tabular-nums text-amber-800 dark:text-amber-200">
                  {todayPulse.inactiveOrderingCount}
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {quickNavChips.map((item) => (
              <button
                key={item.module}
                type="button"
                onClick={() => onNavigate(item.module)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-muted hover:bg-surface border border-border hover:border-border-strong text-[11px] font-semibold text-fg-emphasized transition-colors cursor-pointer"
              >
                <item.icon size={12} className={item.color} />
                <span>{item.label}</span>
                <span className="font-mono tabular-nums text-[10px] text-fg-muted">
                  ({item.count})
                </span>
              </button>
            ))}

            <div className="hidden md:block h-5 w-px bg-border mx-0.5" />

            <button
              type="button"
              onClick={() =>
                onOpenReportTab
                  ? onOpenReportTab('COLLECTIONS_WITH_LEDGER')
                  : onNavigate('reports')
              }
              className={`${THEME_CLASSES.buttonSecondary} !px-2 !py-1 !text-[11px] inline-flex items-center gap-1`}
            >
              Collections &amp; Due
              <ChevronRight size={12} />
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenReportTab
                  ? onOpenReportTab('DAILY_USER_ACTIVITY')
                  : onNavigate('reports')
              }
              className={`${THEME_CLASSES.buttonSecondary} !px-2 !py-1 !text-[11px] inline-flex items-center gap-1`}
            >
              Active / Inactive Users
              <ChevronRight size={12} />
            </button>
          </div>
        </div>

        {/* 2-Column Urgent Action Queues: Recent Orders + Critical Operational Alerts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Recent Orders Needing Verification */}
          <div className={`${THEME_CLASSES.card} p-4 space-y-2.5`}>
            <div className="flex items-center justify-between pb-2 border-b border-border">
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <ShoppingCart size={14} className="text-info-fg" />
                Recent Orders ({pendingOrders.length} Pending Approval)
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('orders')}
                className="text-xs font-semibold text-brand-fg hover:underline cursor-pointer"
              >
                View All →
              </button>
            </div>

            <div className="space-y-1.5 max-h-[210px] overflow-y-auto pr-1">
              {recentOrdersSorted.map((ord, idx) => (
                <div
                  key={`${ord.id || ord.order_number}_${idx}`}
                  className="p-2 bg-muted border border-border rounded-lg flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                      {ord.order_number}
                      <span className={THEME_CLASSES.badgeNeutral}>
                        {ord.channel}
                      </span>
                    </div>
                    <div className="text-[11px] text-fg-muted mt-0.5 tabular-nums truncate">
                      {ord.retailer_name_raw} · ₹{(ord.total_amount || 0).toLocaleString('en-IN')} ·{' '}
                      <span className="font-mono text-[10px] text-fg-subtle">
                        {formatBestISTDateTime([
                          ord.verified_at,
                          ord.delivered_at,
                          ord.dispatched_at,
                          ord.created_at,
                          ord.order_date,
                        ])}
                      </span>
                    </div>
                  </div>

                  <span className={`${getStatusBadgeClasses(ord.status)} shrink-0`}>
                    {ord.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Critical Risk & Leakage Flags */}
          <div className={`${THEME_CLASSES.card} p-4 space-y-2.5`}>
            <div className="flex items-center justify-between pb-2 border-b border-border">
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <ShieldAlert size={14} className="text-destructive-fg" />
                Critical Operational Alerts
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('claims')}
                className="text-xs font-semibold text-destructive-fg hover:underline cursor-pointer"
              >
                Review Claims →
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-fg-emphasized">Below-Cost Margin Flags ({flaggedOrders.length})</div>
                  <div className="text-[11px] text-fg-muted">Selling price below landing price detected</div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('claims')}
                  className={THEME_CLASSES.buttonDestructiveSolid}
                >
                  Fix Claims
                </button>
              </div>

              <div className="p-3 bg-warning-subtle border border-warning-border rounded-xl flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-fg-emphasized">Over-Limit Parties ({overLimitParties.length})</div>
                  <div className="text-[11px] text-fg-muted">CFS, Distributors &amp; Retailers exceeding their credit limit</div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('credit')}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Manage Credit
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Actionable Exception Status Strip (Collapses zero-count queues into compact pills) */}
        <div className="space-y-3">
          <div className={`${THEME_CLASSES.card} px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs`}>
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-fg-muted">
              <ShieldCheck size={14} className={hasAnyExpandedQueue ? 'text-warning-fg' : 'text-success-fg'} />
              Approval &amp; Routing Queues
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('billing')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                  pendingCreditNoteRequests.length > 0
                    ? 'bg-warning-subtle text-warning-fg border-warning-border'
                    : 'bg-success-subtle text-success-fg border-success-border'
                }`}
              >
                {pendingCreditNoteRequests.length > 0 ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
                Credit Notes: {pendingCreditNoteRequests.length}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('credit')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                  pendingMarginPayoutRequests.length > 0
                    ? 'bg-warning-subtle text-warning-fg border-warning-border'
                    : 'bg-success-subtle text-success-fg border-success-border'
                }`}
              >
                {pendingMarginPayoutRequests.length > 0 ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
                Payout Releases: {pendingMarginPayoutRequests.length}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('billing')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                  unassignedOrders.length > 0
                    ? 'bg-warning-subtle text-warning-fg border-warning-border'
                    : 'bg-success-subtle text-success-fg border-success-border'
                }`}
              >
                {unassignedOrders.length > 0 ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
                Unassigned BE: {unassignedOrders.length}
              </button>
            </div>
          </div>

          {/* Auto-expanded Pending Discount & Credit Note Approvals */}
          {pendingCreditNoteRequests.length > 0 && (
            <div className={`${THEME_CLASSES.card} p-4 space-y-3 border-warning-border`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                    <ShieldCheck size={16} className="text-warning-fg" />
                    Pending Discount &amp; Credit Note Approvals ({pendingCreditNoteRequests.length})
                  </h2>
                  <p className="text-[11px] text-fg-muted mt-0.5">
                    {pendingCreditNoteRequests.length} discount / Credit Note request(s) totaling ₹{pendingCreditNoteTotal.toLocaleString('en-IN')} awaiting Admin / Sub-Admin approval before posting to Party Ledger.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('billing')}
                  className={`${THEME_CLASSES.buttonPrimary} px-3 py-1.5 text-xs`}
                >
                  Review &amp; Approve in Billing →
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                {pendingCreditNoteRequests.slice(0, 3).map((req) => (
                  <div
                    key={req.id}
                    className="p-3 bg-warning-subtle/50 border border-warning-border rounded-xl flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-fg-emphasized truncate">
                        {req.credit_note_number} • {req.invoice_number}
                      </div>
                      <div className="text-[11px] text-fg-muted truncate">
                        {req.party_name || req.party_id || 'Party'} • By {req.requested_by_name}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-bold text-warning-fg tabular-nums">
                        -₹{(Number(req.requested_discount_amount ?? req.discount_amount) || 0).toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-fg-muted">Pending</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Auto-expanded Pending CFS Margin Payout Releases */}
          {pendingMarginPayoutRequests.length > 0 && (
            <div className={`${THEME_CLASSES.card} p-4 space-y-3 border-warning-border`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                    <Wallet size={16} className="text-warning-fg" />
                    Pending CFS Margin Payout Releases ({pendingMarginPayoutRequests.length})
                  </h2>
                  <p className="text-[11px] text-fg-muted mt-0.5">
                    {pendingMarginPayoutRequests.length} CFS commission payout request(s) totaling ₹{pendingMarginPayoutTotal.toLocaleString('en-IN')} awaiting Admin / Sub-Admin approval before UTR disbursement.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('credit')}
                  className={`${THEME_CLASSES.buttonPrimary} px-3 py-1.5 text-xs`}
                >
                  Review in Credit Approvals →
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                {pendingMarginPayoutRequests.slice(0, 3).map((req) => (
                  <div
                    key={req.id}
                    className="p-3 bg-warning-subtle/50 border border-warning-border rounded-xl flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-fg-emphasized truncate">
                        {req.request_number} • {req.payout_cycle}
                      </div>
                      <div className="text-[11px] text-fg-muted truncate">
                        {req.cfs_name} ({req.ledger_entry_ids.length} inv) • By {req.requested_by_name}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-bold text-success-fg tabular-nums">
                        ₹{Number(req.total_margin_amount || 0).toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-warning-fg">Pending</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Auto-expanded Unassigned BE Mapping Exception Queue */}
          {unassignedOrders.length > 0 && (
            <div className={`${THEME_CLASSES.card} border-warning-border p-4 space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
                <div>
                  <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                    <AlertTriangle size={15} className="text-warning-fg" />
                    Unassigned BE Mapping Exception Queue ({unassignedOrders.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('billing')}
                  className="text-xs font-semibold text-warning-fg hover:underline cursor-pointer"
                >
                  Open BE Verification Console →
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {unassignedOrders.map((ord) => (
                  <div
                    key={ord.id}
                    className="p-3 bg-muted border border-warning-border rounded-xl flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-mono font-bold text-fg-emphasized flex items-center gap-2">
                        {ord.order_number}
                        <span className={THEME_CLASSES.badgePending}>
                          {ord.channel}
                        </span>
                      </div>
                      <div className="text-[11px] text-fg-muted mt-0.5 tabular-nums">
                        {ord.retailer_name_raw} | Raiser: {ord.order_raiser_name || ord.commission_agent_name || 'Unmapped'} | ₹{(ord.total_amount || 0).toLocaleString('en-IN')}
                      </div>
                    </div>
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        if (!e.target.value) return;
                        updateOrder(ord.id, { billing_executive_id: e.target.value });
                      }}
                      className={`${THEME_CLASSES.select} py-1.5 font-semibold cursor-pointer`}
                    >
                      <option value="">Assign BE Desk...</option>
                      {activeBEs.map((be) => (
                        <option key={be.id} value={be.id}>
                          {be.name} ({resolveDisplayUserCode(be)})
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Interactive Executive Analytics Cockpit */}
        <AdminOwnerAnalytics
          activeNonCancelledOrders={periodOrders}
          allActiveNonCancelledOrders={activeNonCancelledOrders}
          verifiedB2BPayments={periodVerifiedB2BPayments}
          allVerifiedB2BPayments={verifiedB2BPayments}
          dashboardPeriod={dashboardPeriod}
          skus={safeSkus}
          companies={companies}
          companyWiseSales={periodCompanyWiseSales}
          dispatchPoints={safeDispatchPoints}
          stockLedger={safeStockLedger}
          returnableAssetLedger={returnableAssetLedger}
          retailers={safeRetailers}
          distributors={distributors}
          users={users}
          partyCreditRecords={partyCreditRecords}
          cfsMarginLedger={cfsMarginLedger}
          marginPayoutRequests={marginPayoutRequests}
          onNavigate={onNavigate}
        />

        {/* Unified Approvals & Discrepancy Workspace */}
        <div
          className={`${THEME_CLASSES.card} p-4 space-y-3 ${
            totalOperationalVariancesCount > 0 ? 'border-warning-border' : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-border">
            <div>
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2 flex-wrap">
                <AlertTriangle
                  size={15}
                  className={totalOperationalVariancesCount > 0 ? 'text-warning-fg' : 'text-success-fg'}
                />
                Unified Approvals &amp; Discrepancy Workspace ({totalOperationalVariancesCount})
              </h2>
            </div>
            <div className="flex items-center gap-2">
              {pendingStockCorrections.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate('billing')}
                  className={`${THEME_CLASSES.buttonPrimary} px-3 py-1.5 text-xs`}
                >
                  Review {pendingStockCorrections.length} Pending Verification{pendingStockCorrections.length === 1 ? '' : 's'} →
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                { id: 'ALL', label: 'All Variances' },
                { id: 'GRN', label: `Inward GRN (${inwardGrnVariances.length})` },
                { id: 'PARTIAL', label: `Modified Deliveries (${partialDeliveryOrders.length})` },
                { id: 'EXCESS', label: `Excess Dispatch (${excessDispatchAlerts.length})` },
                { id: 'TRANSFER', label: `Closing Transfers (${closingTransferVariances.length})` },
                { id: 'TYPO', label: `Pending Verification (${pendingStockCorrections.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTriageTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg font-semibold border transition-colors cursor-pointer ${
                  triageTab === tab.id
                    ? 'bg-brand-solid text-white border-brand-solid'
                    : 'bg-muted text-fg-muted border-border hover:text-fg'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {triageTab === 'ALL' && (
            <StockDeliveryVarianceAudit compact maxRows={8} />
          )}

          {triageTab === 'GRN' && (
            inwardGrnVariances.length === 0 ? (
              <div className="p-3 bg-muted border border-border rounded-xl text-xs text-fg-muted">
                No Inward GRN quantity variances detected across depot receipts.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {inwardGrnVariances.slice(0, 6).map((alert) => (
                  <div
                    key={alert.id}
                    className="p-3 bg-muted border border-warning-border rounded-xl flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold text-fg-emphasized">{alert.poNumber}</span>
                        <span className={alert.varianceQty > 0 ? THEME_CLASSES.badgeInfo : THEME_CLASSES.badgePending}>
                          {alert.varianceLabel === 'EXCESS_INWARD' ? 'Excess Inward' : 'Short Inward'}
                        </span>
                      </div>
                      <div className="text-[11px] text-fg font-semibold truncate">
                        {alert.skuName || alert.skuId} • {alert.companyName}
                      </div>
                      <div className="text-[11px] text-fg-muted">
                        Depot: {alert.dispatchPointName}
                        {alert.reason ? ` • ${alert.reason}` : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <div className="font-mono font-bold tabular-nums text-warning-fg">
                        {alert.expectedQty} → {alert.receivedQty} ({alert.varianceQty > 0 ? `+${alert.varianceQty}` : alert.varianceQty})
                      </div>
                      {alert.proofImageUrl && (
                        <button
                          type="button"
                          onClick={() => setPreviewProofUrl(alert.proofImageUrl || null)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-info-fg hover:underline cursor-pointer"
                        >
                          <Eye size={12} /> Challan Photo
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )
          )}

          {triageTab === 'EXCESS' && (
            excessDispatchAlerts.length === 0 ? (
              <div className="p-3 bg-muted border border-border rounded-xl text-xs text-fg-muted">
                All dispatched orders match or fall within verified ordered quantities.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {excessDispatchAlerts.slice(0, 6).map((alert) => {
                  const hasCreditRisk =
                    alert.creditExposure.creditTracked !== false && alert.creditExposure.isExceeded;
                  return (
                    <div
                      key={alert.id}
                      className={`p-3 bg-muted rounded-xl border flex items-start justify-between gap-3 ${
                        hasCreditRisk ? 'border-destructive-border' : 'border-warning-border'
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-bold text-fg-emphasized">{alert.orderNumber}</span>
                          <span className={hasCreditRisk ? THEME_CLASSES.badgeAlert : THEME_CLASSES.badgePending}>
                            {hasCreditRisk
                              ? `Credit Shortage ₹${alert.creditExposure.fundShortage.toLocaleString('en-IN')}`
                              : 'Within Credit Limit'}
                          </span>
                        </div>
                        <div className="text-[11px] text-fg font-semibold truncate">
                          {alert.retailerName} • {alert.dispatchPointName}
                        </div>
                        <div className="text-[11px] text-fg-muted truncate">
                          {alert.excessLineDetails
                            .map((d) => `${d.skuName}: ${d.orderedQty}→${d.issuedQty}`)
                            .join(', ')}
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono tabular-nums">
                        <div className="font-bold text-warning-fg">+{alert.excessQty} pcs</div>
                        <div className="text-[10px] text-fg-muted">
                          {alert.orderedQty} → {alert.issuedQty}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}

          {triageTab === 'PARTIAL' && (
            partialDeliveryOrders.length === 0 ? (
              <div className="p-3 bg-muted border border-border rounded-xl text-xs text-fg-muted">
                No partial or short-delivered orders recorded. All deliveries matched expected quantities.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {partialDeliveryOrders.slice(0, 8).map((ord) => {
                  const totalExpected = (ord.lines || []).reduce(
                    (s, l) => s + Number(l.expected_qty ?? l.verified_quantity ?? l.quantity ?? 0),
                    0
                  );
                  const totalDelivered = (ord.lines || []).reduce(
                    (s, l) => s + Number(l.delivered_qty ?? l.issued_qty ?? l.verified_quantity ?? l.quantity ?? 0),
                    0
                  );
                  const totalUndelivered =
                    ord.undelivered_total_qty ?? Math.max(0, totalExpected - totalDelivered);
                  return (
                    <div
                      key={ord.id}
                      className="p-3 bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded-xl flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-bold text-fg-emphasized">{ord.order_number}</span>
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800">
                            Modified at Delivery (-{totalUndelivered} units)
                          </span>
                        </div>
                        <div className="text-[11px] text-fg font-semibold truncate">
                          {ord.retailer_name_raw}
                        </div>
                        <div className="text-[11px] text-amber-900/80 dark:text-amber-200/80">
                          Reason: {ord.short_delivery_reason || 'Short delivery'} · By {ord.delivery_modified_by || ord.delivered_by || 'Staff'}
                        </div>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <div className="font-mono font-bold tabular-nums text-amber-800 dark:text-amber-200">
                          {totalExpected} → {totalDelivered}
                        </div>
                        {ord.delivery_proof_photo_url && (
                          <button
                            type="button"
                            onClick={() => setPreviewProofUrl(ord.delivery_proof_photo_url || null)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-info-fg hover:underline cursor-pointer"
                          >
                            <Eye size={12} /> Challan Photo
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          )}

          {triageTab === 'TRANSFER' && (
            closingTransferVariances.length === 0 ? (
              <div className="p-3 bg-muted border border-border rounded-xl text-xs text-fg-muted">
                No Spoke-to-Central closing stock transfer variances detected.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {closingTransferVariances.slice(0, 6).map((alert) => (
                  <div
                    key={alert.id}
                    className="p-3 bg-muted border border-warning-border rounded-xl flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold text-fg-emphasized">{alert.transferNumber}</span>
                        <span className={THEME_CLASSES.badgePending}>Closing Stock Variance</span>
                      </div>
                      <div className="text-[11px] text-fg font-semibold truncate">
                        {alert.sourceDispatchPointName} → {alert.targetDispatchPointName}
                      </div>
                      {alert.discrepancyNotes && (
                        <div className="text-[11px] text-fg-muted truncate">Note: {alert.discrepancyNotes}</div>
                      )}
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <div className="font-mono font-bold tabular-nums text-warning-fg">
                        Sent {alert.sentQty} → Recv {alert.receivedQty} ({alert.varianceQty > 0 ? `+${alert.varianceQty}` : alert.varianceQty})
                      </div>
                      {alert.proofImageUrl && (
                        <button
                          type="button"
                          onClick={() => setPreviewProofUrl(alert.proofImageUrl || null)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-info-fg hover:underline cursor-pointer"
                        >
                          <Eye size={12} /> Proof Photo
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )
          )}

          {triageTab === 'TYPO' && (
            pendingStockCorrections.length === 0 ? (
              <div className="p-3 bg-muted border border-border rounded-xl text-xs text-fg-muted">
                No Dispatcher pending verification requests awaiting approval.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                {pendingStockCorrections.slice(0, 6).map((req) => (
                  <div
                    key={req.id}
                    className="p-3 bg-warning-subtle/50 border border-warning-border rounded-xl flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-mono font-bold text-fg-emphasized truncate">
                        {req.correction_type} • {req.reference_doc_number || req.reference_doc_id}
                      </div>
                      <div className="text-[11px] text-fg font-semibold truncate">{req.sku_name}</div>
                      <div className="text-[11px] text-fg-muted truncate">
                        By {req.requested_by_name} • {req.reason}
                      </div>
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <div className="font-mono font-bold text-warning-fg tabular-nums">
                        {req.original_qty} → {req.corrected_qty} ({req.delta_qty >= 0 ? `+${req.delta_qty}` : req.delta_qty})
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('billing')}
                        className="text-[11px] font-bold text-brand-fg hover:underline cursor-pointer"
                      >
                        Approve / Reject →
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}
        </div>

        {/* Sales Rep Targets & Pending Remittance Overview */}
        {salesRepSummaries.length > 0 && (
          <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
              <div>
                <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                  <Target size={15} className="text-info-fg" />
                  Sales Rep Monthly Targets &amp; Pending Remittance ({salesRepSummaries.length})
                </h2>
                <p className="text-[11px] text-fg-muted mt-0.5">
                  Total Unremitted Stock Liability: <strong className="text-warning-fg font-mono tabular-nums">₹{totalSalesRepPendingRemittance.toLocaleString('en-IN')}</strong> • {pendingSalesRepRemittancesCount} remittance(s) awaiting verification
                </p>
              </div>
              <button
                onClick={() => onNavigate('credit')}
                className="text-xs font-semibold text-brand-fg hover:underline cursor-pointer"
              >
                Open Remittance Verification Hub →
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
              {salesRepSummaries.map((rep) => (
                <div
                  key={rep.rep.id}
                  className="p-3 bg-muted border border-border rounded-xl space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-bold text-fg-emphasized truncate">{rep.rep.name}</span>
                      <span className="text-[10px] font-mono font-bold text-brand-fg shrink-0">
                        {resolveDisplayUserCode(rep.rep)}
                      </span>
                    </div>
                    <span className={`font-mono tabular-nums font-bold ${rep.pendingRemittance > 0 ? 'text-warning-fg' : 'text-success-fg'}`}>
                      Owed: ₹{rep.pendingRemittance.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="text-[11px] text-info-fg font-mono tabular-nums flex items-center justify-between">
                    <span>Today: ₹{rep.todaysSales.toLocaleString('en-IN')}</span>
                    <span>MTD: ₹{rep.mtdSales.toLocaleString('en-IN')} / ₹{rep.monthlyTarget.toLocaleString('en-IN')} ({rep.targetAchievementPct}%)</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Proof Photo Preview Modal */}
        {previewProofUrl && (
          <div
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
            onClick={() => setPreviewProofUrl(null)}
          >
            <div
              className="card-surface rounded-2xl p-4 max-w-2xl w-full space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-fg-emphasized">Discrepancy Proof Attachment</h3>
                <button
                  type="button"
                  onClick={() => setPreviewProofUrl(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  <X size={14} /> Close
                </button>
              </div>
              <img
                src={previewProofUrl}
                alt="Discrepancy Proof"
                className="w-full max-h-[70vh] object-contain rounded-xl border border-border bg-muted"
              />
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 2. BILLING EXECUTIVE HOME (Billing Queue)
  // ---------------------------------------------------------------------------
  if (activeRole === 'BILLING') {
    // Strictly scoped to the signed-in Billing Executive's user ID (no fallback to another BE or 'usr_billing_1')
    const currentBEUser =
      currentUser?.role === 'BILLING'
        ? currentUser
        : users.find((u) => u.id === currentUser?.id && u.role === 'BILLING') || null;

    const effectiveCurrentBEId = currentBEUser?.id || '';
    const currentBEName = currentBEUser?.name || 'Unassigned BE';
    const isSelfOnLeave = currentBEUser?.leave_status === 'ON_LEAVE';
    const selfCoverBE = currentBEUser?.delegate_be_id
      ? users.find((u) => u.id === currentBEUser.delegate_be_id)
      : undefined;

    // Absent BEs whose desk is currently delegated to this BE
    const coveredAbsentBEs = getCoveredAbsentBEs(effectiveCurrentBEId, users);

    // Commission Agents assigned to this BE (or covered absent BEs)
    const assignedCAs = users.filter(
      (u) =>
        u.role === 'COMMISSION_AGENT' &&
        resolveEffectiveBEId(u.billing_executive_id, users) === effectiveCurrentBEId
    );

    // Unified Single Source of Truth BE-scoped datasets
    const beQueueOrders = getMappedOrdersForBE(
      effectiveCurrentBEId,
      safeOrders,
      users,
      distributors
    );
    const beMappedPartyIds = getMappedPartyIdsForBE(
      effectiveCurrentBEId,
      beQueueOrders,
      users,
      distributors
    );
    const beInvoices = getMappedInvoicesForBE(safeInvoices, beQueueOrders, beMappedPartyIds);
    const beCreditNoteRequests = getMappedCreditNoteRequestsForBE(
      effectiveCurrentBEId,
      creditNoteRequests || [],
      beInvoices
    );

    // Helper: identify whether an order belongs to a delegated absent BE desk
    const getCoverSourceBE = (ord: Order) => {
      const ownerId = resolveOrderPrimaryOwnerBEId(ord, users, distributors);
      if (!ownerId || ownerId === effectiveCurrentBEId) return null;
      return coveredAbsentBEs.find((b) => b.id === ownerId) || null;
    };

    const formatAgeCompact = (tsInput?: string | number | null): string => {
      const ms = parseTimestampMs(tsInput);
      if (!ms) return '—';
      const diffMins = Math.max(0, Math.floor((Date.now() - ms) / 60000));
      if (diffMins < 60) return `${diffMins}m`;
      const hours = Math.floor(diffMins / 60);
      const mins = diffMins % 60;
      if (hours < 24) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
      const days = Math.floor(hours / 24);
      const remHours = hours % 24;
      return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
    };

    const beInvoiceOrderIds = new Set(beInvoices.map((inv) => inv.order_id));

    // Exclude CANCELLED and INVOICED orders from active Home work queues
    const activeWorkOrders = beQueueOrders.filter(
      (o) =>
        o.status !== 'CANCELLED' &&
        o.status !== 'INVOICED' &&
        o.status !== 'VERIFIED_AND_INVOICED' &&
        !beInvoiceOrderIds.has(o.id)
    );

    // Step 1: Orders Pending Verification (FIFO Oldest-First)
    const postVerifiedStatuses = [
      'VERIFIED',
      'VERIFIED_BY_BILLING',
      'CONFIRMED',
      'APPROVED',
      'PO_GENERATED',
      'PUNCHED_TO_PRINCIPAL',
      'PRINCIPAL_DISPATCHED',
    ];
    const pendingVerificationOrders = sortOldestFirst(
      activeWorkOrders.filter((o) => {
        const isVerified = postVerifiedStatuses.includes(o.status) || Boolean(o.verified_at);
        const isDispatchedOrDelivered = ['DISPATCHED', 'DELIVERED'].includes(o.status);
        return !isVerified && !isDispatchedOrDelivered;
      }),
      (o) => o.created_at || o.order_date
    );

    let overLimitCount = 0;
    let priceVarianceCount = 0;
    let missingModeCount = 0;
    const verificationBlockFlagsByOrderId = new Map<
      string,
      { overLimit: boolean; priceGap: boolean; missingMode: boolean; isBlocked: boolean }
    >();

    pendingVerificationOrders.forEach((ord) => {
      const fin = getOrderFinancialSummary(ord, safeSkus);
      const exp = resolveOrderCreditExposure({
        order: ord,
        overrideOrderValue: fin.totalAmountWithGst,
        retailers: safeRetailers,
        distributors,
        users,
        orders: safeOrders,
        invoices: safeInvoices,
        payments,
        defaultCreditLimit: creditThreshold,
      });
      const overLimit = exp.creditTracked !== false && exp.isExceeded;
      const priceGap =
        Boolean(ord.has_below_cost_lines) ||
        (ord.lines || []).some((l) => l.is_below_cost || l.unit_price < l.landing_price);
      const missingMode = !ord.order_invoicing_type;
      const isBlocked = overLimit || priceGap || missingMode;

      if (overLimit) overLimitCount += 1;
      if (priceGap) priceVarianceCount += 1;
      if (missingMode) missingModeCount += 1;

      verificationBlockFlagsByOrderId.set(ord.id, {
        overLimit,
        priceGap,
        missingMode,
        isBlocked,
      });
    });

    const blockedHeldOrders = pendingVerificationOrders.filter(
      (o) => verificationBlockFlagsByOrderId.get(o.id)?.isBlocked
    );
    const displayedVerificationOrders = beBlockedOnlyFilter
      ? blockedHeldOrders
      : pendingVerificationOrders;

    const oldestPendingAge =
      pendingVerificationOrders.length > 0
        ? formatAgeCompact(
            pendingVerificationOrders[0].created_at || pendingVerificationOrders[0].order_date
          )
        : '—';

    // Step 2: Out for Delivery (FIFO Oldest-First)
    const dispatchedMappedOrders = sortOldestFirst(
      activeWorkOrders.filter(
        (o) => o.status === 'DISPATCHED' || o.status === 'PRINCIPAL_DISPATCHED'
      ),
      (o) => o.dispatched_at || o.dispatch_date || o.updated_at || o.created_at || o.order_date
    );
    const oldestDispatchedAge =
      dispatchedMappedOrders.length > 0
        ? formatAgeCompact(
            dispatchedMappedOrders[0].dispatched_at ||
              dispatchedMappedOrders[0].dispatch_date ||
              dispatchedMappedOrders[0].updated_at ||
              dispatchedMappedOrders[0].created_at ||
              dispatchedMappedOrders[0].order_date
          )
        : '—';

    // Step 3: Delivered, Not Yet Billed (Strictly DELIVERED & Uninvoiced, FIFO Oldest-First)
    const readyToInvoiceOrders = sortOldestFirst(
      activeWorkOrders.filter((o) => o.status === 'DELIVERED'),
      (o) => o.delivered_at || o.updated_at || o.dispatched_at || o.created_at || o.order_date
    );
    const readyToInvoiceTotalValue = readyToInvoiceOrders.reduce(
      (sum, ord) => sum + (getOrderFinancialSummary(ord, safeSkus).totalAmountWithGst || 0),
      0
    );
    const oldestDeliveredAge =
      readyToInvoiceOrders.length > 0
        ? formatAgeCompact(
            readyToInvoiceOrders[0].delivered_at ||
              readyToInvoiceOrders[0].updated_at ||
              readyToInvoiceOrders[0].created_at ||
              readyToInvoiceOrders[0].order_date
          )
        : '—';

    // Step 4: Today's Billing & Admin Approvals (strictly by inv.created_at when available)
    const todayIST = getISTDateString(new Date());
    const invoicesRaisedToday = beInvoices.filter((inv) => {
      const dateSource = inv.created_at || inv.invoice_date;
      return Boolean(dateSource) && getISTDateString(dateSource) === todayIST;
    });
    const pendingBECNApprovalsCount = beCreditNoteRequests.filter(
      (r) => r.status === 'PENDING_ADMIN_APPROVAL'
    ).length;

    // CN Request Tracker counts & filtered rows
    const sortedBECnRequests = sortNewestFirst(beCreditNoteRequests, (r) => r.requested_at || r.created_at);
    const cnApprovedCount = beCreditNoteRequests.filter((r) => r.status === 'APPROVED').length;
    const cnRejectedCount = beCreditNoteRequests.filter((r) => r.status === 'REJECTED').length;
    const filteredBECnRequests =
      beCnTrackerFilter === 'ALL'
        ? sortedBECnRequests
        : sortedBECnRequests.filter((r) => r.status === beCnTrackerFilter);

    // Read-Only Tenant-Wide Order & Invoice Status Lookup (no action buttons for non-mapped records)
    const trimmedLookup = beLookupQuery.trim().toLowerCase();
    const lookupOrderMatches =
      trimmedLookup.length >= 2
        ? sortNewestFirst(
            safeOrders.filter(
              (o) =>
                o.order_number.toLowerCase().includes(trimmedLookup) ||
                o.retailer_name_raw.toLowerCase().includes(trimmedLookup)
            )
          ).slice(0, 6)
        : [];
    const lookupInvoiceMatches =
      trimmedLookup.length >= 2
        ? sortNewestFirst(
            safeInvoices.filter(
              (inv) =>
                inv.invoice_number.toLowerCase().includes(trimmedLookup) ||
                inv.retailer_name.toLowerCase().includes(trimmedLookup)
            ),
            (inv) => inv.created_at || inv.invoice_date
          ).slice(0, 6)
        : [];
    const mappedOrderIdSet = new Set(beQueueOrders.map((o) => o.id));
    const mappedInvoiceIdSet = new Set(beInvoices.map((i) => i.id));

    // Strictly scoped direct Distributor / Institutional orders (NO Universal BE Queue leak)
    const directBEOrders = sortNewestFirst(
      activeWorkOrders.filter(
        (o) =>
          o.is_direct_be_order ||
          o.channel === 'DISTRIBUTOR' ||
          o.channel === 'INSTITUTIONAL' ||
          o.source_type === 'BE_DIRECT'
      )
    );

    const handleInlineVerifyOrder = async (ord: Order) => {
      if (!effectiveCurrentBEId) {
        setHomeBanner({
          type: 'error',
          message: 'Your Billing Executive profile is missing or unassigned. Contact Admin.',
        });
        return;
      }
      const fin = getOrderFinancialSummary(ord, safeSkus);
      const exposure = resolveOrderCreditExposure({
        order: ord,
        overrideOrderValue: fin.totalAmountWithGst,
        retailers: safeRetailers,
        distributors,
        users,
        orders: safeOrders,
        invoices: safeInvoices,
        payments,
        defaultCreditLimit: creditThreshold,
      });
      const ret = safeRetailers.find(
        (r) => r.id === ord.retailer_id || r.name.toLowerCase() === ord.retailer_name_raw.toLowerCase()
      );
      const invType: OrderInvoicingType =
        ord.order_invoicing_type || (ret?.gstin ? 'REGISTERED_GST' : 'UNREGISTERED_CASH');
      const isOverCredit = exposure.creditTracked !== false && exposure.isExceeded;
      const reason = isOverCredit
        ? `Billing Executive Authorized: Credit variance (Shortage ₹${exposure.fundShortage.toLocaleString('en-IN')}) approved (${invType === 'REGISTERED_GST' ? 'Registered GST' : 'Unregistered Cash'}).`
        : `Verified & Approved by Billing Executive (${invType === 'REGISTERED_GST' ? 'Registered GST' : 'Unregistered Cash'})`;

      const res = await verifyAndApproveOrderByBilling(ord.id, effectiveCurrentBEId, reason, undefined, invType);
      if (!res.success) {
        setHomeBanner({
          type: 'error',
          message: res.error || `Unable to verify order ${ord.order_number}.`,
        });
        return;
      }
      setHomeBanner({
        type: 'success',
        message: `Order ${ord.order_number} verified and queued for Dispatch / PO confirmation.`,
      });
    };

    const handleInlineMarkDelivered = (ord: Order) => {
      const res = markOrdersDelivered({
        orderIds: [ord.id],
        deliveredByName: currentUser?.name || 'Billing Executive',
        deliveredByRole: 'BILLING',
        proofRef: 'PAPER-SHEET-HOME',
      });
      if (!res.success) {
        setHomeBanner({
          type: 'error',
          message: res.message || `Failed to mark ${ord.order_number} delivered.`,
        });
        return;
      }
      setHomeBanner({
        type: 'success',
        message: `Order ${ord.order_number} marked DELIVERED and unlocked in Ready to Invoice.`,
      });
    };

    return (
      <div className="space-y-4">
        {homeBanner && (
          <div
            className={`p-3 rounded-xl border flex items-center justify-between gap-3 text-xs ${
              homeBanner.type === 'error'
                ? 'bg-destructive-subtle border-destructive-border text-destructive-fg'
                : homeBanner.type === 'info'
                  ? 'bg-info-subtle border-info-border text-info-fg'
                  : 'bg-success-subtle border-success-border text-success-fg'
            }`}
          >
            <div className="flex items-center gap-2">
              {homeBanner.type === 'error' ? (
                <AlertTriangle size={15} className="shrink-0" />
              ) : (
                <CheckCircle2 size={15} className="shrink-0" />
              )}
              <span>{homeBanner.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setHomeBanner(null)}
              className="px-2 py-0.5 rounded text-xs font-semibold hover:underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active Leave Status Banner (Self on leave) */}
        {isSelfOnLeave && (
          <div className="p-3.5 rounded-xl bg-warning-subtle border border-warning-border text-warning-fg text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              <Calendar size={15} className="shrink-0" />
              <span>
                Your desk is currently marked <strong>ON LEAVE</strong>
                {selfCoverBE ? ` and delegated to ${selfCoverBE.name} (${resolveDisplayUserCode(selfCoverBE)})` : ' with no active cover assigned'}.
              </span>
            </div>
            <span className="text-[11px] opacity-90">
              Admin can restore your desk from Setup &gt; BE Leave Cover.
            </span>
          </div>
        )}

        {/* Covering Absent Desk Banner */}
        {coveredAbsentBEs.length > 0 && (
          <div className="p-3 rounded-xl bg-info-subtle border border-info-border text-info-fg text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              <Users size={15} className="shrink-0" />
              <span>
                Covering Absent Desk:{' '}
                {coveredAbsentBEs
                  .map((b) => `${b.name}${b.leave_until ? ` (until ${b.leave_until})` : ''}`)
                  .join(', ')}
              </span>
            </div>
            <span className="text-[11px] opacity-90">
              Delegated orders are tagged with a Cover badge below.
            </span>
          </div>
        )}

        {/* Billing Executive Desk Header + Read-Only Status Lookup */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-brand-fg uppercase tracking-wider mb-1">
                <Home size={15} /> Billing Executive Console
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className={THEME_CLASSES.heading1}>
                  Billing Operations Queue
                </h1>
                <span className={THEME_CLASSES.badgeBrand}>
                  <UserCheck size={12} />
                  <span>Desk: {currentBEName}</span>
                </span>
              </div>
              <div className="text-[11px] text-fg-muted mt-1 flex flex-wrap items-center gap-1.5">
                <span className="text-fg-subtle font-semibold">Mapped CFS ({assignedCAs.length}):</span>
                {assignedCAs.length > 0 ? (
                  assignedCAs.map((ca) => (
                    <span key={ca.id} className={THEME_CLASSES.badgeNeutral}>
                      {ca.name} ({resolveDisplayUserCode(ca)})
                    </span>
                  ))
                ) : (
                  <span className="text-warning-fg italic">No CFS assigned</span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
                <input
                  type="text"
                  value={beLookupQuery}
                  onChange={(e) => setBeLookupQuery(e.target.value)}
                  placeholder="Read-only lookup: Order #, Inv #, Party..."
                  className={`${THEME_CLASSES.input} pl-8 pr-7 w-64 text-xs`}
                />
                {beLookupQuery && (
                  <button
                    type="button"
                    onClick={() => setBeLookupQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg-emphasized cursor-pointer"
                    title="Clear lookup"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedBEClientId(undefined);
                  setIsBEPunchOpen(true);
                }}
                className={THEME_CLASSES.buttonPrimary}
              >
                <ShoppingCart size={14} />
                <span>+ Direct Order</span>
              </button>
            </div>
          </div>

          {trimmedLookup.length > 0 && (
            <div className="p-3 rounded-xl bg-muted border border-border space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-fg-emphasized flex items-center gap-1.5">
                  <Eye size={13} className="text-info-fg" />
                  Read-Only Order &amp; Invoice Status Lookup
                </span>
                <span className="text-[11px] text-fg-muted">
                  {trimmedLookup.length < 2
                    ? 'Type at least 2 characters'
                    : `${lookupOrderMatches.length} order(s) • ${lookupInvoiceMatches.length} invoice(s)`}
                </span>
              </div>
              {trimmedLookup.length >= 2 &&
                lookupOrderMatches.length === 0 &&
                lookupInvoiceMatches.length === 0 && (
                  <div className="text-[11px] text-fg-muted">
                    No matching orders or invoices found for &ldquo;{beLookupQuery.trim()}&rdquo;.
                  </div>
                )}
              {(lookupOrderMatches.length > 0 || lookupInvoiceMatches.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {lookupOrderMatches.map((ord) => {
                    const isMyDesk = mappedOrderIdSet.has(ord.id);
                    const dpName = safeDispatchPoints.find(
                      (dp) =>
                        dp.id ===
                        resolveOrderPrimaryDispatchPointId(ord, companies, safeSkus, safeDispatchPoints)
                    )?.name;
                    return (
                      <div
                        key={`lk_ord_${ord.id}`}
                        className="p-2.5 rounded-lg bg-surface border border-border flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                            <span>{ord.order_number}</span>
                            <span className={getStatusBadgeClasses(ord.status)}>{ord.status}</span>
                            <span className={isMyDesk ? THEME_CLASSES.badgeBrand : THEME_CLASSES.badgeNeutral}>
                              {isMyDesk ? 'My Desk' : 'Other Desk (Read-Only)'}
                            </span>
                          </div>
                          <div className="text-[11px] text-fg-muted truncate mt-0.5">
                            {ord.retailer_name_raw}
                            {dpName ? ` • ${dpName}` : ''}
                            {ord.order_date ? ` • ${ord.order_date}` : ''}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums font-bold text-fg-emphasized shrink-0">
                          ₹{getOrderFinancialSummary(ord, safeSkus).totalAmountWithGst.toLocaleString('en-IN')}
                        </span>
                      </div>
                    );
                  })}
                  {lookupInvoiceMatches.map((inv) => {
                    const isMyDesk = mappedInvoiceIdSet.has(inv.id);
                    const balanceDue = Math.max(
                      0,
                      (Number(inv.total_amount) || 0) - (Number(inv.paid_amount) || 0)
                    );
                    return (
                      <div
                        key={`lk_inv_${inv.id}`}
                        className="p-2.5 rounded-lg bg-surface border border-border flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                            <span>{inv.invoice_number}</span>
                            <span className={getStatusBadgeClasses(inv.status)}>{inv.status}</span>
                            <span className={isMyDesk ? THEME_CLASSES.badgeBrand : THEME_CLASSES.badgeNeutral}>
                              {isMyDesk ? 'My Desk' : 'Other Desk (Read-Only)'}
                            </span>
                          </div>
                          <div className="text-[11px] text-fg-muted truncate mt-0.5">
                            {inv.retailer_name} • Due: ₹{balanceDue.toLocaleString('en-IN')}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums font-bold text-success-fg shrink-0">
                          ₹{(inv.total_amount || 0).toLocaleString('en-IN')}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Top 5 Actionable KPI Cards (Uniform height, single sub-line) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="flex flex-col justify-between p-4 rounded-xl bg-white dark:bg-surface border border-slate-200/80 dark:border-border">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-fg-muted">
              <span className="truncate">Pending Verification</span>
              <Receipt size={15} className="text-brand-fg shrink-0" />
            </div>
            <div className="text-2xl font-bold text-fg-emphasized font-mono tabular-nums mt-2">
              {pendingVerificationOrders.length}
            </div>
            <div className="text-[11px] text-fg-muted mt-1 truncate">
              {pendingVerificationOrders.length > 0
                ? `${pendingVerificationOrders.length} orders • Oldest: ${oldestPendingAge}`
                : 'All clear • 0 pending'}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setBeBlockedOnlyFilter((prev) => !prev)}
            className={`text-left flex flex-col justify-between p-4 rounded-xl border transition-colors cursor-pointer ${
              beBlockedOnlyFilter
                ? 'bg-warning-subtle/40 border-warning-border ring-2 ring-warning-border'
                : 'bg-white dark:bg-surface border-slate-200/80 dark:border-border hover:border-warning-border'
            }`}
            title="Click to toggle Blocked Only filter in Verification Queue"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-fg-muted">
              <span className="truncate">Blocked / Held Orders</span>
              <AlertTriangle size={15} className="text-warning-fg shrink-0" />
            </div>
            <div className="text-2xl font-bold text-fg-emphasized font-mono tabular-nums mt-2">
              {blockedHeldOrders.length}
            </div>
            <div className="text-[11px] text-fg-muted mt-1 truncate">
              {overLimitCount} Limit • {priceVarianceCount} Price • {missingModeCount} Mode
            </div>
          </button>

          <div className="flex flex-col justify-between p-4 rounded-xl bg-white dark:bg-surface border border-slate-200/80 dark:border-border">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-fg-muted">
              <span className="truncate">Out for Delivery</span>
              <Truck size={15} className="text-info-fg shrink-0" />
            </div>
            <div className="text-2xl font-bold text-fg-emphasized font-mono tabular-nums mt-2">
              {dispatchedMappedOrders.length}
            </div>
            <div className="text-[11px] text-fg-muted mt-1 truncate">
              {dispatchedMappedOrders.length > 0
                ? `Oldest dispatch: ${oldestDispatchedAge}`
                : 'Awaiting delivery confirmation'}
            </div>
          </div>

          <div className="flex flex-col justify-between p-4 rounded-xl bg-white dark:bg-surface border border-slate-200/80 dark:border-border">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-fg-muted">
              <span className="truncate">Delivered, Not Yet Billed</span>
              <CheckCircle2 size={15} className="text-success-fg shrink-0" />
            </div>
            <div className="text-2xl font-bold text-fg-emphasized font-mono tabular-nums mt-2">
              {readyToInvoiceOrders.length}
            </div>
            <div className="text-[11px] text-fg-muted mt-1 truncate font-mono tabular-nums">
              {readyToInvoiceOrders.length > 0
                ? `${readyToInvoiceOrders.length} orders • Oldest: ${oldestDeliveredAge} • ₹${Math.round(readyToInvoiceTotalValue).toLocaleString('en-IN')}`
                : '₹0 unbilled value'}
            </div>
          </div>

          <div className="flex flex-col justify-between p-4 rounded-xl bg-white dark:bg-surface border border-slate-200/80 dark:border-border">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-fg-muted">
              <span className="truncate">Today&apos;s Billing &amp; Approvals</span>
              <ShieldAlert size={15} className="text-warning-fg shrink-0" />
            </div>
            <div className="text-2xl font-bold text-fg-emphasized font-mono tabular-nums mt-2">
              {invoicesRaisedToday.length}
            </div>
            <div className="text-[11px] text-fg-muted mt-1 truncate">
              {pendingBECNApprovalsCount} Discounts/CNs pending Admin
            </div>
          </div>
        </div>

        {/* Primary 2-Column Triage Workspace (Above the Fold) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT: Orders Pending Verification (FIFO Oldest-First) */}
          <div className={`lg:col-span-6 ${THEME_CLASSES.card} p-4 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
              <div>
                <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                  <Receipt size={15} className="text-brand-fg" />
                  Orders Pending Verification ({displayedVerificationOrders.length}
                  {beBlockedOnlyFilter ? ` / ${pendingVerificationOrders.length}` : ''})
                </h2>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setBeBlockedOnlyFilter((prev) => !prev)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                    beBlockedOnlyFilter
                      ? 'bg-warning-subtle border-warning-border text-warning-fg'
                      : 'bg-muted border-border text-fg-muted hover:text-fg-emphasized'
                  }`}
                >
                  <Filter size={11} />
                  Blocked Only ({blockedHeldOrders.length})
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('billing')}
                  className="text-[11px] text-brand-fg hover:underline font-semibold cursor-pointer"
                >
                  Full Queue →
                </button>
              </div>
            </div>

            {displayedVerificationOrders.length === 0 ? (
              <div className="p-8 text-center text-fg-muted text-xs bg-muted rounded-xl border border-border">
                {beBlockedOnlyFilter
                  ? 'No blocked or held orders match this filter.'
                  : `All Clear — No pending orders in ${currentBEName}'s queue.`}
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1 text-xs">
                {displayedVerificationOrders.map((ord, idx) => {
                  const coverBE = getCoverSourceBE(ord);
                  const fin = getOrderFinancialSummary(ord, safeSkus);
                  const flags = verificationBlockFlagsByOrderId.get(ord.id);
                  const ageLabel = formatAgeCompact(ord.created_at || ord.order_date);
                  const raiserRole = resolveEffectiveOrderSourceRole(ord, users, distributors);
                  const raiserUser = users.find(
                    (u) =>
                      u.id === ord.created_by_user_id ||
                      (raiserRole === 'COMMISSION_AGENT' && u.id === ord.commission_agent_id)
                  );
                  const raiserName =
                    ord.order_raiser_name ||
                    (raiserRole === 'COMMISSION_AGENT' ? ord.commission_agent_name : undefined) ||
                    raiserUser?.name ||
                    'Assigned Raiser';

                  return (
                    <div
                      key={`${ord.id || ord.order_number}_${idx}`}
                      className="p-3 bg-muted border border-border rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="font-mono font-bold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                          <span>{ord.order_number}</span>
                          <span className={getStatusBadgeClasses(ord.status)}>{ord.status}</span>
                          <span className={THEME_CLASSES.badgeNeutral} title="Age in queue">
                            <Clock size={10} /> {ageLabel}
                          </span>
                          {flags?.overLimit && (
                            <span className={THEME_CLASSES.badgeAlert}>Over-Limit</span>
                          )}
                          {flags?.priceGap && (
                            <span className={THEME_CLASSES.badgePending}>Price Gap</span>
                          )}
                          {flags?.missingMode && (
                            <span className={THEME_CLASSES.badgeInfo}>No Sale Mode</span>
                          )}
                          {coverBE && (
                            <span className={THEME_CLASSES.badgeInfo}>
                              Cover: {coverBE.name}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-fg font-medium truncate">
                          {ord.retailer_name_raw} •{' '}
                          <strong className="text-success-fg font-mono tabular-nums">
                            ₹{fin.totalAmountWithGst.toLocaleString('en-IN')}
                          </strong>
                        </div>
                        <div className="text-[11px] text-fg-muted truncate">
                          Raiser: <strong className="text-fg-emphasized">{raiserName}</strong>
                          {ord.beat_name ? ` • ${ord.beat_name}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleInlineVerifyOrder(ord)}
                          className={`${THEME_CLASSES.buttonSuccess} py-1.5 px-2.5 text-[11px]`}
                        >
                          <CheckCircle2 size={12} /> Verify / Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedOrderForReview(ord)}
                          className={`${THEME_CLASSES.buttonSecondary} py-1.5 px-2.5 text-[11px]`}
                        >
                          <Eye size={12} /> Amend &amp; Verify
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* RIGHT: Paper Sheet Delivery & Delivered, Not Yet Billed */}
          <div className="lg:col-span-6 space-y-4">
            {/* Paper Sheet Delivery Entry (FIFO Oldest-First) */}
            <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
                <div>
                  <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                    <Truck size={15} className="text-info-fg" />
                    Paper Sheet Delivery Entry ({dispatchedMappedOrders.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('inventory')}
                  className="text-[11px] text-info-fg hover:underline font-semibold cursor-pointer shrink-0"
                >
                  Dispatch &amp; Depot →
                </button>
              </div>

              {dispatchedMappedOrders.length === 0 ? (
                <div className="p-5 text-center text-fg-muted text-xs bg-muted rounded-xl border border-border">
                  No dispatched orders awaiting paper delivery entry.
                </div>
              ) : (
                <div className="space-y-2 max-h-[240px] overflow-y-auto pr-1 text-xs">
                  {dispatchedMappedOrders.map((ord, idx) => {
                    const coverBE = getCoverSourceBE(ord);
                    const dispatchAge = formatAgeCompact(
                      ord.dispatched_at || ord.dispatch_date || ord.updated_at || ord.created_at || ord.order_date
                    );
                    return (
                      <div
                        key={`${ord.id || ord.order_number}_${idx}`}
                        className="p-2.5 bg-muted border border-border rounded-xl flex items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                            <span>{ord.order_number}</span>
                            <span className={THEME_CLASSES.badgeNeutral}>
                              <Clock size={10} /> {dispatchAge}
                            </span>
                            {coverBE && (
                              <span className={THEME_CLASSES.badgeInfo}>
                                Cover: {coverBE.name}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-fg-muted truncate tabular-nums">
                            {ord.retailer_name_raw} • ₹{getOrderFinancialSummary(ord, safeSkus).totalAmountWithGst.toLocaleString('en-IN')}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleInlineMarkDelivered(ord)}
                          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer"
                        >
                          <CheckCircle2 size={12} /> Mark Delivered
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Delivered, Not Yet Billed (FIFO Oldest-First) */}
            <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
                <div>
                  <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                    <CheckCircle2 size={15} className="text-success-fg" />
                    Delivered, Not Yet Billed ({readyToInvoiceOrders.length})
                  </h2>
                </div>
              </div>

              {readyToInvoiceOrders.length === 0 ? (
                <div className="p-5 text-center text-fg-muted text-xs bg-muted rounded-xl border border-border">
                  No delivered orders awaiting invoicing currently.
                </div>
              ) : (
                <div className="space-y-2 max-h-[240px] overflow-y-auto pr-1 text-xs">
                  {readyToInvoiceOrders.map((ord, idx) => {
                    const coverBE = getCoverSourceBE(ord);
                    const deliveryAge = formatAgeCompact(
                      ord.delivered_at || ord.updated_at || ord.created_at || ord.order_date
                    );
                    return (
                      <div
                        key={`${ord.id || ord.order_number}_${idx}`}
                        className="p-2.5 bg-muted border border-border rounded-xl flex items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                            <span>{ord.order_number}</span>
                            <span className={THEME_CLASSES.badgePending} title="Time since delivery">
                              <Clock size={10} /> {deliveryAge} since delivery
                            </span>
                            {coverBE && (
                              <span className={THEME_CLASSES.badgeInfo}>
                                Cover: {coverBE.name}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-fg-muted truncate tabular-nums">
                            {ord.retailer_name_raw} • ₹{getOrderFinancialSummary(ord, safeSkus).totalAmountWithGst.toLocaleString('en-IN')}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (onOpenBillingOrder) {
                              onOpenBillingOrder(ord.id);
                            } else {
                              onNavigate('billing');
                            }
                          }}
                          className={`${THEME_CLASSES.buttonPrimary} py-1.5 px-2.5 text-[11px] shrink-0`}
                        >
                          <Receipt size={12} /> Generate Invoice
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Tracker: My Discount & Credit-Note Requests */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
            <div>
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <ShieldAlert size={15} className="text-brand-fg" />
                My Discount &amp; Credit-Note Requests ({beCreditNoteRequests.length})
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
              {(
                [
                  { id: 'ALL', label: `All (${beCreditNoteRequests.length})` },
                  { id: 'PENDING_ADMIN_APPROVAL', label: `Pending Admin (${pendingBECNApprovalsCount})` },
                  { id: 'APPROVED', label: `Approved (${cnApprovedCount})` },
                  { id: 'REJECTED', label: `Rejected (${cnRejectedCount})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setBeCnTrackerFilter(pill.id)}
                  className={`px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                    beCnTrackerFilter === pill.id
                      ? 'bg-brand-solid text-white border-brand-solid'
                      : 'bg-muted text-fg-muted border-border hover:text-fg-emphasized'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>

          {filteredBECnRequests.length === 0 ? (
            <div className="p-4 text-center text-fg-muted text-xs bg-muted rounded-xl border border-border">
              No credit-note or discount requests in this status.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {filteredBECnRequests.slice(0, 9).map((req) => {
                const reqAmt = Number(req.requested_discount_amount ?? req.discount_amount) || 0;
                return (
                  <div
                    key={req.id}
                    className="p-3 bg-muted border border-border rounded-xl flex flex-col justify-between gap-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                          <span>{req.credit_note_number}</span>
                          <span className={getStatusBadgeClasses(req.status)}>
                            {req.status === 'PENDING_ADMIN_APPROVAL'
                              ? 'Pending Admin'
                              : req.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-fg-muted truncate mt-0.5">
                          {req.invoice_number} • {req.party_name}
                        </div>
                      </div>
                      <span className="font-mono tabular-nums font-bold text-brand-fg shrink-0">
                        -₹{reqAmt.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="text-[11px] text-fg-muted truncate" title={req.reason}>
                      {req.reason}
                    </div>
                    <div className="text-[10px] text-fg-subtle flex items-center justify-between gap-2">
                      <span>{formatISTDateTime(req.requested_at || req.created_at)}</span>
                      {req.reviewed_by_name && (
                        <span className="truncate">
                          {req.status === 'REJECTED' && req.rejection_reason
                            ? `Rejected (${req.reviewed_by_name}): ${req.rejection_reason}`
                            : `${req.status === 'APPROVED' ? 'Approved' : 'Reviewed'} by ${req.reviewed_by_name}`}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Strictly BE-Scoped Direct Distributor & Institutional Orders */}
        {directBEOrders.length > 0 && (
          <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <Building2 size={15} className="text-brand-fg" />
                <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider">
                  My Active Direct Orders ({directBEOrders.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('billing')}
                className="text-xs text-brand-fg hover:underline font-semibold cursor-pointer"
              >
                View in Billing →
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {directBEOrders.slice(0, 6).map((ord, idx) => {
                const coverBE = getCoverSourceBE(ord);
                return (
                  <div
                    key={`${ord.id || ord.order_number}_${idx}`}
                    className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-mono font-bold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                        <span>{ord.order_number}</span>
                        <span className={getStatusBadgeClasses(ord.status)}>{ord.status}</span>
                        {coverBE && (
                          <span className={THEME_CLASSES.badgeInfo}>Cover: {coverBE.name}</span>
                        )}
                      </div>
                      <div className="text-[11px] text-fg-muted truncate">{ord.retailer_name_raw}</div>
                    </div>
                    <span className="font-mono tabular-nums font-bold text-success-fg shrink-0">
                      ₹{(ord.total_amount || 0).toLocaleString('en-IN')}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ORDER DETAILS & VERIFICATION MODAL FOR BILLING EXECUTIVE */}
        {selectedOrderForReview && (
          <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
            <div className={`${THEME_CLASSES.modalPanel} w-full max-w-2xl p-5 sm:p-6 text-fg space-y-4 max-h-[90vh] flex flex-col`}>
              {/* Modal Header */}
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-brand-subtle border border-brand-border text-brand-fg">
                    <FileText size={18} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className={`${THEME_CLASSES.heading2} font-mono`}>
                        {selectedOrderForReview.order_number}
                      </h3>
                      <span className={getStatusBadgeClasses(selectedOrderForReview.status)}>
                        {selectedOrderForReview.status}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedOrderForReview(null)}
                  className="p-1.5 text-fg-muted hover:text-fg-emphasized rounded-lg hover:bg-muted transition-colors cursor-pointer"
                  title="Close"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Scrollable Content */}
              <div className="overflow-y-auto pr-1 space-y-4 text-xs flex-1">
                {(() => {
                  const retailerObj = safeRetailers.find(
                    (r) =>
                      r.id === selectedOrderForReview.retailer_id ||
                      r.name.toLowerCase() === selectedOrderForReview.retailer_name_raw.toLowerCase()
                  );
                  const resolvedDpId = resolveOrderPrimaryDispatchPointId(
                    selectedOrderForReview,
                    companies,
                    safeSkus,
                    safeDispatchPoints
                  );
                  const dpObj = resolvedDpId !== UNMAPPED_DISPATCH_POINT_ID
                    ? safeDispatchPoints.find((dp) => dp.id === resolvedDpId)
                    : undefined;
                  const raiserRole = resolveEffectiveOrderSourceRole(
                    selectedOrderForReview,
                    users,
                    distributors
                  );
                  const agentObj = (users || []).find(
                    (u) =>
                      u.id === selectedOrderForReview.created_by_user_id ||
                      (raiserRole === 'COMMISSION_AGENT' &&
                        u.id === selectedOrderForReview.commission_agent_id)
                  );
                  const agentName =
                    selectedOrderForReview.order_raiser_name ||
                    (raiserRole === 'COMMISSION_AGENT'
                      ? selectedOrderForReview.commission_agent_name
                      : undefined) ||
                    agentObj?.name ||
                    (raiserRole === 'SALES_EXECUTIVE'
                      ? 'Sales Rep'
                      : raiserRole === 'DISTRIBUTOR'
                        ? 'Distributor'
                        : 'Commission Agent');
                  const raiserRoleDisplay =
                    raiserRole === 'SALES_EXECUTIVE'
                      ? 'Sales Rep'
                      : raiserRole === 'DISTRIBUTOR'
                        ? 'Distributor'
                        : raiserRole === 'BE_DIRECT'
                          ? 'Direct / BE'
                          : 'CFS (Agent)';

                  const financialSummary = getOrderFinancialSummary(selectedOrderForReview, safeSkus);
                  const creditExposure = resolveOrderCreditExposure({
                    order: selectedOrderForReview,
                    overrideOrderValue: financialSummary.totalAmountWithGst,
                    retailers: safeRetailers,
                    distributors,
                    users,
                    orders: safeOrders,
                    invoices: safeInvoices,
                    payments,
                    defaultCreditLimit: creditThreshold,
                  });
                  const creditLimit = creditExposure.creditLimit;
                  const priorUnpaidOrders = creditExposure.priorUnpaidOrders;
                  const projectedTotal = creditExposure.totalLiability;
                  const remainingCredit = creditExposure.remainingCredit;
                  const fundShortage = creditExposure.fundShortage;
                  const isOverCredit = creditExposure.creditTracked !== false && creditExposure.isExceeded;

                  const hasBelowCost =
                    selectedOrderForReview.has_below_cost_lines ||
                    (selectedOrderForReview.lines || []).some(
                      (l) => l.is_below_cost || l.unit_price < l.landing_price
                    );

                  return (
                    <div className="space-y-3">
                      {/* Store & Route Details */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-muted border border-border rounded-xl">
                        <div>
                          <span className="text-[10px] text-fg-subtle uppercase font-semibold block mb-0.5">
                            Buyer / Retail Store
                          </span>
                          <strong className="text-fg-emphasized text-sm block">
                            {selectedOrderForReview.retailer_name_raw}
                          </strong>
                          <div className="text-[11px] text-fg-muted mt-1 space-y-0.5">
                            <div>
                              Beat:{' '}
                              <span className="text-fg font-medium">
                                {selectedOrderForReview.beat_name || 'Standard Route'}
                              </span>{' '}
                              | Channel:{' '}
                              <span className="text-info-fg font-medium">
                                {selectedOrderForReview.channel || 'GT'}
                              </span>
                            </div>
                            {retailerObj?.contact_person && (
                              <div>
                                Contact:{' '}
                                <span className="text-fg">
                                  {retailerObj.contact_person} ({retailerObj.phone})
                                </span>
                              </div>
                            )}
                            {retailerObj?.gstin && (
                              <div className="font-mono text-[11px] text-fg-muted">
                                GSTIN: {retailerObj.gstin}
                              </div>
                            )}
                          </div>
                        </div>

                        <div>
                          <span className="text-[10px] text-fg-subtle uppercase font-semibold block mb-0.5">
                            Fulfillment & Route
                          </span>
                          <div className="text-[11px] text-fg-muted space-y-1">
                            <div className="flex items-center gap-1.5">
                              <UserCheck size={13} className="text-brand-fg shrink-0" />
                              <span>
                                {raiserRoleDisplay}:{' '}
                                <strong className="text-fg-emphasized">{agentName}</strong>
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <MapPin size={13} className="text-info-fg shrink-0" />
                              <span>
                                Warehouse:{' '}
                                <strong className="text-fg-emphasized">
                                  {dpObj?.name || UNMAPPED_DISPATCH_POINT_LABEL}
                                </strong>
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Calendar size={13} className="text-fg-muted shrink-0" />
                              <span>
                                Booked:{' '}
                                <span className="text-fg">
                                  {selectedOrderForReview.order_date}
                                </span>{' '}
                                | Delivery:{' '}
                                <span className="text-success-fg font-medium">
                                  {selectedOrderForReview.delivery_date}
                                </span>
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Party Credit Health & Over-Limit Liability (Distributors & CFS Only) */}
                      {creditExposure.creditTracked === false ? (
                        <div className="p-3 rounded-xl border border-info-border bg-info-subtle flex items-center justify-between gap-2 text-xs text-info-fg">
                          <div className="flex items-center gap-2 font-semibold">
                            <UserCheck size={15} className="shrink-0" />
                            <span>Sales Executive Order — Zero Credit Limit / No Party Ledger Impact</span>
                          </div>
                          <span className="font-mono text-[11px] opacity-80">Credit Gate N/A</span>
                        </div>
                      ) : (
                        <div
                          className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                            isOverCredit
                              ? 'bg-destructive-subtle border-destructive-border'
                              : 'bg-muted border-border'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <CreditCard
                              size={16}
                              className={isOverCredit ? 'text-destructive-fg' : 'text-fg-muted'}
                            />
                            <div>
                              <span className="text-[10px] text-fg-muted font-semibold uppercase block">
                                Party Credit Exposure (Live Ledger)
                              </span>
                              <div className="text-xs text-fg flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                                <span>
                                  Prior Unpaid:{' '}
                                  <span className="font-mono font-bold text-warning-fg">
                                    ₹{priorUnpaidOrders.toLocaleString('en-IN')}
                                  </span>
                                </span>
                                <span>
                                  Limit:{' '}
                                  <span className="font-mono font-semibold text-fg-emphasized">
                                    ₹{creditLimit.toLocaleString('en-IN')}
                                  </span>
                                </span>
                                <span>
                                  Remaining:{' '}
                                  <span className={`font-mono font-bold ${remainingCredit <= 0 ? 'text-destructive-fg' : 'text-success-fg'}`}>
                                    ₹{remainingCredit.toLocaleString('en-IN')}
                                  </span>
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="text-right">
                            <span className="text-[10px] text-fg-muted block">
                              Total Liability {fundShortage > 0 ? '& Fund Shortage' : ''}
                            </span>
                            <span
                              className={`font-mono tabular-nums font-bold text-xs ${
                                isOverCredit ? 'text-destructive-fg' : 'text-success-fg'
                              }`}
                            >
                              ₹{projectedTotal.toLocaleString('en-IN')}{' '}
                              {fundShortage > 0
                                ? `(Shortage: ₹${fundShortage.toLocaleString('en-IN')})`
                                : '(Within Limit)'}
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Warning Notice if Below Cost */}
                      {hasBelowCost && (
                        <div className="p-3 bg-warning-subtle border border-warning-border rounded-xl flex items-start gap-2.5 text-xs text-warning-fg">
                          <AlertTriangle
                            size={16}
                            className="shrink-0 mt-0.5"
                          />
                          <div>
                            <strong className="block font-semibold">
                              Pricing Sanity Alert: Below Cost Rates Detected
                            </strong>
                            <p className="text-[11px] opacity-90 mt-0.5">
                              One or more lines in this order are priced below the master
                              landing price. Please verify the negotiated rates before
                              verifying and approving.
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Line Items Table */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-fg-emphasized uppercase tracking-wider text-[11px]">
                            Order Line Items (
                            {selectedOrderForReview.lines?.length || 0})
                          </span>
                          <span className="text-[11px] text-fg-muted">
                            Check SKU, quantities & rates
                          </span>
                        </div>

                        <div className={THEME_CLASSES.tableWrapper}>
                          <table className="w-full text-left text-[11px]">
                            <thead className={THEME_CLASSES.tableHeadRow}>
                              <tr>
                                <th className="p-2.5">Item / SKU</th>
                                <th className="p-2.5 text-center">Qty</th>
                                <th className="p-2.5 text-right">Unit Rate</th>
                                <th className="p-2.5 text-right">Landing Cost</th>
                                <th className="p-2.5 text-right">Total</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(selectedOrderForReview.lines || []).map((line, idx) => {
                                const skuObj = safeSkus.find((s) => s.id === line.sku_id);
                                const taxRate = resolveLineTaxRate(line, skuObj) ?? 0;
                                const compObj = companies.find(
                                  (c) =>
                                    c.id === line.company_id ||
                                    c.id === skuObj?.company_id
                                );
                                const isBelow =
                                  line.is_below_cost ||
                                  line.unit_price < line.landing_price;

                                return (
                                  <tr
                                    key={line.id || idx}
                                    className={`${THEME_CLASSES.tableRow} ${
                                      isBelow ? 'bg-warning-subtle/40' : ''
                                    }`}
                                  >
                                    <td className="p-2.5">
                                      <div className="font-semibold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                                        <span>{line.sku_name || skuObj?.name || line.sku_id}</span>
                                        <span className={THEME_CLASSES.badgeInfo}>
                                          GST {taxRate}%
                                        </span>
                                      </div>
                                      <div className="text-[11px] text-fg-muted flex items-center gap-1.5 mt-0.5">
                                        {compObj && (
                                          <span className="text-brand-fg font-medium">
                                            {compObj.name}
                                          </span>
                                        )}
                                        {skuObj?.pack_size && (
                                          <span>• {skuObj.pack_size}</span>
                                        )}
                                        {isBelow && (
                                          <span className={THEME_CLASSES.badgePending}>
                                            BELOW COST
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="p-2.5 text-center font-mono tabular-nums font-bold text-fg-emphasized">
                                      {line.quantity}
                                    </td>
                                    <td className="p-2.5 text-right font-mono tabular-nums text-fg">
                                      ₹{line.unit_price.toFixed(2)}
                                    </td>
                                    <td className="p-2.5 text-right font-mono tabular-nums text-fg-muted">
                                      ₹{line.landing_price.toFixed(2)}
                                    </td>
                                    <td className="p-2.5 text-right font-mono tabular-nums font-bold text-success-fg">
                                      ₹
                                      {(line.total || 0).toLocaleString('en-IN', {
                                        minimumFractionDigits: 2,
                                      })}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Order Invoicing Classification */}
                      <div className="p-3 bg-muted border border-border rounded-xl space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-fg-emphasized flex items-center gap-1.5">
                            <FileText size={14} className="text-brand-fg" />
                            Order Invoicing Classification <span className="text-destructive-fg font-bold">*</span>
                          </span>
                          <span className="text-[11px] text-fg-muted">
                            {retailerObj?.gstin ? (
                              <span className="text-info-fg font-mono font-medium">Customer GSTIN: {retailerObj.gstin}</span>
                            ) : (
                              <span className="text-warning-fg font-medium">Unregistered Customer (Cash/Composite)</span>
                            )}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setHomeReviewInvoicingType('UNREGISTERED_CASH')}
                            className={`p-2.5 rounded-xl text-left border transition-colors cursor-pointer ${
                              homeReviewInvoicingType === 'UNREGISTERED_CASH'
                                ? 'bg-warning-subtle border-warning-border text-warning-fg ring-1 ring-warning-border'
                                : 'bg-surface border-border text-fg-muted hover:text-fg hover:bg-muted'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 font-bold text-xs">
                              <Coins size={14} />
                              Unregistered Cash
                            </div>
                            <div className="text-[11px] text-fg-muted mt-1">
                              Cash retail or composite sale. Form-08 commercial bill without B2B GST tax credit.
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => setHomeReviewInvoicingType('REGISTERED_GST')}
                            className={`p-2.5 rounded-xl text-left border transition-colors cursor-pointer ${
                              homeReviewInvoicingType === 'REGISTERED_GST'
                                ? 'bg-brand-subtle border-brand-border text-brand-fg ring-1 ring-brand-border'
                                : 'bg-surface border-border text-fg-muted hover:text-fg hover:bg-muted'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 font-bold text-xs">
                              <FileSpreadsheet size={14} />
                              Registered GST
                            </div>
                            <div className="text-[11px] text-fg-muted mt-1">
                              Official B2B Tax Invoice with item-level GST tax credit pass-through.
                            </div>
                          </button>
                        </div>
                      </div>

                      {/* Financial Totals Summary with GST Included */}
                      <div className="p-3.5 bg-muted border border-border rounded-xl space-y-2 tabular-nums">
                        <div className="flex justify-between text-fg-muted text-xs">
                          <span>Product Value (Taxable Amount):</span>
                          <span className="font-mono text-fg">
                            ₹
                            {financialSummary.productValue.toLocaleString('en-IN', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                        <div className="flex justify-between text-fg-muted text-xs">
                          <span className="flex items-center gap-1.5">
                            <span>Included GST (SKU Itemized):</span>
                            <span className={THEME_CLASSES.badgePending}>
                              FMCG Tax
                            </span>
                          </span>
                          <span className="font-mono text-warning-fg font-semibold">
                            Incl. ₹
                            {financialSummary.gstAmount.toLocaleString('en-IN', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                        <div className="flex justify-between text-fg-emphasized font-bold text-sm pt-2.5 border-t border-border">
                          <div className="space-y-0.5">
                            <span className="flex items-center gap-1.5">
                              <span>Total Amount (PTR):</span>
                              <span className={THEME_CLASSES.badgeSuccess}>
                                GST Included
                              </span>
                            </span>
                            <span className="text-[11px] text-fg-muted block font-normal">
                              (Taxable Value ₹{financialSummary.productValue.toLocaleString('en-IN')} + Included GST ₹{financialSummary.gstAmount.toLocaleString('en-IN')})
                            </span>
                          </div>
                          <span className="font-mono text-success-fg text-base font-bold">
                            ₹
                            {financialSummary.totalAmountWithGst.toLocaleString(
                              'en-IN',
                              { minimumFractionDigits: 2, maximumFractionDigits: 2 }
                            )}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {homeReviewError && (
                <div className="p-2.5 bg-destructive-subtle border border-destructive-border rounded-xl text-xs text-destructive-fg font-semibold flex items-center gap-2">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>{homeReviewError}</span>
                </div>
              )}

              {/* Modal Action Buttons Footer */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setSelectedOrderForReview(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Close
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedOrderForReview(null);
                      onNavigate('billing');
                    }}
                    className={THEME_CLASSES.buttonSecondary}
                  >
                    Open in Billing Ledger
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      const fin = getOrderFinancialSummary(selectedOrderForReview, safeSkus);
                      const exposure = resolveOrderCreditExposure({
                        order: selectedOrderForReview,
                        overrideOrderValue: fin.totalAmountWithGst,
                        retailers: safeRetailers,
                        distributors,
                        users,
                        orders: safeOrders,
                        invoices: safeInvoices,
                        payments,
                        defaultCreditLimit: creditThreshold,
                      });
                      const isOverCredit = exposure.creditTracked !== false && exposure.isExceeded;

                      const reason = isOverCredit
                        ? `Billing Executive Authorized: Credit variance (Fund Shortage ₹${exposure.fundShortage.toLocaleString('en-IN')}) approved under B2B terms (${homeReviewInvoicingType === 'REGISTERED_GST' ? 'Registered GST' : 'Unregistered Cash'}).`
                        : `Verified & Approved by Billing Executive (${homeReviewInvoicingType === 'REGISTERED_GST' ? 'Registered GST' : 'Unregistered Cash'})`;

                      // Uniform backend logic & status with Billing Verification Queue
                      const res = await verifyAndApproveOrderByBilling(
                        selectedOrderForReview.id,
                        effectiveCurrentBEId,
                        reason,
                        undefined,
                        homeReviewInvoicingType
                      );

                      if (!res.success) {
                        const errMsg = res.error || 'Order verification blocked: order is already locked or in a post-PO stage.';
                        setHomeReviewError(errMsg);
                        setHomeBanner({
                          type: 'error',
                          message: errMsg,
                        });
                        return;
                      }

                      setHomeReviewError(null);
                      setHomeBanner({
                        type: 'success',
                        message: `Order ${selectedOrderForReview.order_number} verified (${homeReviewInvoicingType === 'REGISTERED_GST' ? 'Registered GST' : 'Unregistered Cash'}) for ₹${fin.totalAmountWithGst.toLocaleString('en-IN', { minimumFractionDigits: 2 })} and queued for PO / Depot Stock confirmation.`,
                      });
                      setSelectedOrderForReview(null);
                    }}
                    className={THEME_CLASSES.buttonSuccess}
                  >
                    <CheckCircle2 size={16} /> Verify & Approve Order
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: DIRECT BE ORDER PUNCH DESK */}
        {isBEPunchOpen && (
          <BEDistributorOrderPunchModal
            isOpen={isBEPunchOpen}
            onClose={() => {
              setIsBEPunchOpen(false);
              setSelectedBEClientId(undefined);
            }}
            initialClientId={selectedBEClientId}
          />
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 3. ORDER PUNCHER HOME (Order Review Queue)
  // ---------------------------------------------------------------------------
  if (activeRole === 'ORDER_PUNCHER') {
    const newOrdersQueue = orders.filter(
      (o) => o.status === 'PENDING_VERIFICATION' || o.status === 'PUNCHED'
    );

    return (
      <div className="space-y-6">
        <div className={`flex flex-wrap items-center justify-between gap-4 ${THEME_CLASSES.card} p-4`}>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-brand-fg uppercase tracking-wider mb-1">
              <Home size={16} /> Home — Order Review Queue
            </div>
            <h1 className={THEME_CLASSES.heading1}>
              Omnichannel Order Capture & Verification Queue
            </h1>
          </div>

          <button
            onClick={() => onNavigate('orders')}
            className={THEME_CLASSES.buttonPrimary}
          >
            + Punch New Order
          </button>
        </div>

        {/* Order Puncher KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <KPICard
            title="Pending Verification Queue"
            value={newOrdersQueue.length}
            delta={{ value: 'Requires Review', isPositive: true, label: 'new orders' }}
            icon={Clock}
            subtext="Awaiting approval"
            accentColor="#3b82f6"
          />
          <KPICard
            title="Total Sales Booked"
            value={`₹${(totalSalesValue || 0).toLocaleString('en-IN')}`}
            delta={{ value: `${orders.length} total`, isPositive: true, label: 'all channels' }}
            icon={ShoppingCart}
            subtext="Gross sales value"
          />
          <KPICard
            title="Below-Cost Margin Warnings"
            value={flaggedOrders.length}
            delta={{ value: 'Auto-Scheme Claim', isPositive: false, label: 'price < landing' }}
            icon={AlertTriangle}
            subtext="Scheme claim triggered"
            accentColor="#f59e0b"
          />
        </div>

        {/* Order Review Task List */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
            <Clock size={16} className="text-info-fg" />
            Unverified Orders Needing Approval ({newOrdersQueue.length})
          </h2>

          <div className="space-y-2 text-xs">
            {newOrdersQueue.length === 0 ? (
              <div className="p-6 text-center text-fg-muted">
                All order queues are clear! No pending orders.
              </div>
            ) : (
              newOrdersQueue.map((ord, idx) => (
                <div
                  key={`${ord.id || ord.order_number}_${idx}`}
                  className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-mono font-bold text-fg-emphasized flex items-center gap-2">
                      {ord.order_number}
                      <span className={THEME_CLASSES.badgeInfo}>
                        {ord.channel}
                      </span>
                    </div>
                    <div className="text-[11px] text-fg-muted mt-0.5 tabular-nums">
                      {ord.retailer_name_raw} | Value: <strong className="text-fg-emphasized">₹{(ord.total_amount || 0).toLocaleString('en-IN')}</strong>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => onNavigate('billing')}
                      className={THEME_CLASSES.buttonSuccess}
                    >
                      Verify in Billing Queue
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 4. DISPATCHER HOME (Mobile Field Inventory Home)
  // ---------------------------------------------------------------------------
  if (activeRole === 'DISPATCHER') {
    const dp = dispatchPoints[0] || { name: UNMAPPED_DISPATCH_POINT_LABEL, code: 'UNMAPPED' };

    return (
      <div className="space-y-4 max-w-md mx-auto">
        <div className={`${THEME_CLASSES.card} p-4 text-xs space-y-2`}>
          <div className="flex items-center justify-between text-success-fg font-semibold">
            <span className="flex items-center gap-1.5">
              <Boxes size={16} /> Location: {dp.name} ({dp.code})
            </span>
            <span className={THEME_CLASSES.badgeSuccess}>
              Hard Gate Active
            </span>
          </div>
          <h1 className={THEME_CLASSES.heading2}>
            Today's Dispatch Point Stock Snapshot
          </h1>
        </div>

        {/* Stock Ledger Snapshot */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3 text-xs`}>
          <div className="flex items-center justify-between border-b border-border pb-2">
            <span className="font-bold text-fg-emphasized">Tracked SKU Stock Levels</span>
            <button
              onClick={() => onNavigate('inventory')}
              className="text-success-fg font-bold hover:underline cursor-pointer"
            >
              + Log Movement
            </button>
          </div>

          <div className="space-y-2">
            {skus.map((sku) => {
              const skuLedger = stockLedger.filter((st) => st.sku_id === sku.id);
              const inward = skuLedger
                .filter((st) => isStockAdditionEntry(st.entry_type))
                .reduce((s, st) => s + st.quantity, 0);
              const outward = skuLedger
                .filter((st) => isStockSubtractionEntry(st.entry_type))
                .reduce((s, st) => s + st.quantity, 0);
              const currentStock = Math.max(0, inward - outward);

              return (
                <div
                  key={sku.id}
                  className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between"
                >
                  <div>
                    <div className="font-semibold text-fg-emphasized">{sku.name}</div>
                    <div className="text-[11px] text-fg-muted font-mono">{sku.code}</div>
                  </div>

                  <div className="text-right">
                    <div className="font-mono tabular-nums font-bold text-success-fg text-sm">
                      {currentStock} units
                    </div>
                    <div className="text-[11px] text-fg-subtle font-mono tabular-nums">
                      In: +{inward} | Out: -{outward}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 5. ACCOUNTANT HOME (Collections View)
  // ---------------------------------------------------------------------------
  if (activeRole === 'ACCOUNTANT') {
    const uncollectedInvoices = safeInvoices.filter((i) => i.status !== 'PAID');
    const invoicedUnpaidBalance =
      Math.round(
        uncollectedInvoices.reduce(
          (sum, i) => sum + Math.max(0, (Number(i.total_amount) || 0) - (Number(i.paid_amount) || 0)),
          0
        ) * 100
      ) / 100;
    const sortedPartyRecords = [...partyCreditRecords].sort(
      (a, b) => b.total_liability - a.total_liability
    );

    return (
      <div className="space-y-6">
        <div className={`flex flex-wrap items-center justify-between gap-4 ${THEME_CLASSES.card} p-4`}>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-success-fg uppercase tracking-wider mb-1">
              <Home size={16} /> Home — Collections & Verification Queue
            </div>
            <h1 className={THEME_CLASSES.heading1}>
              Accountant Collections Dashboard
            </h1>
          </div>

          <button
            onClick={() => onNavigate('credit')}
            className={THEME_CLASSES.buttonPrimary}
          >
            Go to Credit Management →
          </button>
        </div>

        {/* Accountant KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KPICard
            title="Total Net Party Liability"
            value={`₹${(totalOutstandingValue || 0).toLocaleString('en-IN')}`}
            delta={{
              value: `₹${invoicedUnpaidBalance.toLocaleString('en-IN')}`,
              isPositive: invoicedUnpaidBalance === 0,
              label: `invoiced (${uncollectedInvoices.length} inv)`,
            }}
            icon={DollarSign}
            subtext={`${partyCreditRecords.length} parties tracked`}
            accentColor="#e11d48"
          />
          <KPICard
            title="Verified Collections"
            value={`₹${(totalCollectedValue || 0).toLocaleString('en-IN')}`}
            delta={{
              value: `${verifiedB2BPayments.length} receipts`,
              isPositive: true,
              label: 'verified',
            }}
            icon={CheckCircle2}
            subtext="Incl. advances & UTRs"
            accentColor="#10b981"
          />
          <KPICard
            title="Credit Limit Exceeded"
            value={overLimitParties.length}
            delta={{ value: 'Credit Gate', isPositive: overLimitParties.length === 0, label: 'flagged' }}
            icon={AlertTriangle}
            subtext="Over-Limit Parties"
            accentColor="#f59e0b"
          />
          <KPICard
            title="Sales Rep Pending Remittance"
            value={`₹${totalSalesRepPendingRemittance.toLocaleString('en-IN')}`}
            delta={{ value: `${pendingSalesRepRemittancesCount} Pending`, isPositive: pendingSalesRepRemittancesCount === 0, label: 'to verify' }}
            icon={Coins}
            subtext={`${salesRepSummaries.length} Sales Reps`}
            accentColor="#06b6d4"
          />
        </div>

        {/* Sales Rep Remittance Quick Verification Panel */}
        {salesRepSummaries.length > 0 && (
          <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                  <Coins size={15} className="text-info-fg" />
                  Sales Executive Pending Remittances ({pendingSalesRepRemittancesCount} Awaiting Verification)
                </h2>
              </div>
              <button
                onClick={() => onNavigate('credit')}
                className={THEME_CLASSES.buttonPrimary}
              >
                Verify Sales Rep Remittances →
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
              {salesRepSummaries.map((rep) => (
                <div
                  key={rep.rep.id}
                  className="p-2.5 bg-muted border border-border rounded-xl flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-fg-emphasized truncate flex items-center gap-1.5">
                      <span className="truncate">{rep.rep.name}</span>
                      <span className="text-[10px] font-mono font-bold text-brand-fg shrink-0">
                        {resolveDisplayUserCode(rep.rep)}
                      </span>
                    </div>
                    <div className="text-[11px] text-fg-muted font-mono tabular-nums">
                      Picked: ₹{rep.totalDispatchedStockValue.toLocaleString('en-IN')} • Remitted: ₹{rep.totalVerifiedRemitted.toLocaleString('en-IN')}
                    </div>
                  </div>
                  <div className={`font-mono tabular-nums font-bold ${rep.pendingRemittance > 0 ? 'text-warning-fg' : 'text-success-fg'}`}>
                    ₹{rep.pendingRemittance.toLocaleString('en-IN')}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* CFS Margin & Payout Summary Card (Accountant — All 4 Live Rupee Buckets) */}
        {(() => {
          const eligibleMarginTotal = (cfsMarginLedger || [])
            .filter((e) => e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.status === 'ELIGIBLE_FOR_PAYOUT')
            .reduce((s, e) => s + (Number(e.credit_amount) || 0), 0);
          const approvedReadyReqs = (marginPayoutRequests || []).filter(
            (r) => r.status === 'APPROVED_FOR_PAYOUT'
          );
          const approvedReadyTotal = approvedReadyReqs.reduce(
            (s, r) => s + (Number(r.total_margin_amount) || 0),
            0
          );
          const paidDebits = (cfsMarginLedger || [])
            .filter((e) => e.entry_type === 'PAYOUT_RELEASED')
            .reduce((s, e) => s + (Number(e.debit_amount) || 0), 0);
          const paidAccruals = (cfsMarginLedger || [])
            .filter((e) => e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.status === 'PAID')
            .reduce((s, e) => s + (Number(e.credit_amount) || 0), 0);
          const paidRequestsTotal = (marginPayoutRequests || [])
            .filter((r) => r.status === 'PAID')
            .reduce((s, r) => s + (Number(r.total_margin_amount) || 0), 0);
          const paidToDateTotal = paidDebits > 0 ? paidDebits : Math.max(paidAccruals, paidRequestsTotal);

          return (
            <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                  <Wallet size={15} className="text-brand-fg" />
                  CFS (Commission Agent) Margin &amp; Payouts
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('credit')}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Open CFS Margin &amp; Payouts →
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-success-subtle border border-success-border">
                  <div className="text-[10px] font-bold uppercase text-success-fg">Eligible (100% Paid Inv.)</div>
                  <div className="text-base font-bold font-mono tabular-nums text-success-fg mt-1">
                    ₹{Math.round(eligibleMarginTotal).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-warning-subtle border border-warning-border">
                  <div className="text-[10px] font-bold uppercase text-warning-fg">Pending Admin Approval</div>
                  <div className="text-base font-bold font-mono tabular-nums text-warning-fg mt-1">
                    ₹{Math.round(pendingMarginPayoutTotal).toLocaleString('en-IN')}
                    <span className="text-[11px] font-normal ml-1.5">({pendingMarginPayoutRequests.length})</span>
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-info-subtle border border-info-border">
                  <div className="text-[10px] font-bold uppercase text-info-fg">Approved Ready for UTR</div>
                  <div className="text-base font-bold font-mono tabular-nums text-info-fg mt-1">
                    ₹{Math.round(approvedReadyTotal).toLocaleString('en-IN')}
                    <span className="text-[11px] font-normal ml-1.5">({approvedReadyReqs.length})</span>
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-muted border border-border">
                  <div className="text-[10px] font-bold uppercase text-fg-muted">Paid to Date</div>
                  <div className="text-base font-bold font-mono tabular-nums text-fg-emphasized mt-1">
                    ₹{Math.round(paidToDateTotal).toLocaleString('en-IN')}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Party-Wise Receivable & Credit Summary Table */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <Users size={15} className="text-brand-fg" />
                Party-Wise Receivable &amp; Credit Summary ({sortedPartyRecords.length} Parties)
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('credit')}
              className={THEME_CLASSES.buttonSecondary}
            >
              Open Full Ledger →
            </button>
          </div>

          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-2.5 px-3">Party Name</th>
                    <th className="py-2.5 px-3">Role</th>
                    <th className="py-2.5 px-3 text-right">Credit Limit</th>
                    <th className="py-2.5 px-3 text-right">Gross Orders</th>
                    <th className="py-2.5 px-3 text-right">Verified Payments</th>
                    <th className="py-2.5 px-3 text-right">Credit Notes</th>
                    <th className="py-2.5 px-3 text-right">Net Receivable / Advance</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedPartyRecords.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-xs text-fg-muted">
                        No active credit parties found for this tenant.
                      </td>
                    </tr>
                  ) : (
                    sortedPartyRecords.map((party) => {
                      const isAdvance = party.total_liability < 0;
                      const isExceeded = party.fund_shortage > 0 || party.is_credit_blocked;
                      return (
                        <tr key={`${party.partyKind}_${party.id}`} className={THEME_CLASSES.tableRow}>
                          <td className="py-2.5 px-3 font-semibold text-fg-emphasized">
                            {party.name}
                            <div className="text-[10px] font-mono text-fg-subtle font-normal">{party.code}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={
                                party.category === 'CFS'
                                  ? THEME_CLASSES.badgeBrand
                                  : party.category === 'DISTRIBUTOR'
                                    ? THEME_CLASSES.badgeInfo
                                    : THEME_CLASSES.badgeNeutral
                              }
                            >
                              {party.category === 'CFS' ? 'CFS' : party.categoryLabel}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-muted">
                            ₹{party.credit_limit.toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg">
                            ₹{party.non_cancelled_orders_total.toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-success-fg font-semibold">
                            ₹{party.verified_payments_total.toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-warning-fg">
                            ₹{party.credit_note_discounts_total.toLocaleString('en-IN')}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold ${
                              isAdvance
                                ? 'text-success-fg'
                                : isExceeded
                                  ? 'text-destructive-fg'
                                  : 'text-fg-emphasized'
                            }`}
                          >
                            {isAdvance
                              ? `₹${Math.abs(party.total_liability).toLocaleString('en-IN')} Cr`
                              : `₹${party.total_liability.toLocaleString('en-IN')}`}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => onNavigate('credit')}
                              className={`${THEME_CLASSES.buttonSecondary} px-2.5 py-1 text-[11px]`}
                            >
                              View Ledger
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
        </div>

        {/* Uncollected Invoices Verification Task Queue */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
              <DollarSign size={16} className="text-success-fg" />
              Uncollected Invoices Needing Verification ({uncollectedInvoices.length})
            </h2>
            <span className="text-[11px] font-mono tabular-nums text-fg-muted">
              Unpaid Invoice Total: ₹{invoicedUnpaidBalance.toLocaleString('en-IN')}
            </span>
          </div>

          {uncollectedInvoices.length === 0 ? (
            <div className="p-6 text-center bg-muted border border-dashed border-border-strong rounded-xl space-y-1 text-xs">
              <CheckCircle2 size={24} className="mx-auto text-success-fg" />
              <div className="font-bold text-fg-emphasized">All generated invoices are collected</div>
            </div>
          ) : (
            <div className="space-y-2 text-xs">
              {uncollectedInvoices.map((inv) => (
                <div
                  key={inv.id}
                  className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-mono font-bold text-fg-emphasized">{inv.invoice_number}</div>
                    <div className="text-[11px] text-fg-muted tabular-nums">
                      Party: <strong className="text-fg-emphasized">{inv.retailer_name}</strong> | Due: ₹{Math.max(0, (inv.total_amount || 0) - (inv.paid_amount || 0)).toLocaleString('en-IN')}
                    </div>
                  </div>

                  <button
                    onClick={() => onNavigate('billing')}
                    className={THEME_CLASSES.buttonSuccess}
                  >
                    Match Payment
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 6. COMMISSION AGENT HOME (Mobile Capture CTA & Orders List)
  // ---------------------------------------------------------------------------
  return (
    <div className="max-w-md mx-auto space-y-4 text-xs">
      {homeBanner && (
        <div className="p-3 bg-success-subtle border border-success-border rounded-xl flex items-center justify-between gap-2 text-xs text-success-fg">
          <span>{homeBanner.message}</span>
          <button
            type="button"
            onClick={() => setHomeBanner(null)}
            className="font-semibold hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
      {/* Primary Action Hero Header */}
      <div className={`p-5 ${THEME_CLASSES.card} text-center space-y-3`}>
        <span className={THEME_CLASSES.badgeBrand}>
          Field Beat Action Home
        </span>

        <h1 className={THEME_CLASSES.heading1}>
          Field Commission Agent
        </h1>

        <button
          onClick={() => onNavigate('orders')}
          className={`w-full py-3 text-sm ${THEME_CLASSES.buttonPrimary}`}
        >
          <Send size={18} /> Capture New Beat Order
        </button>
      </div>

      {/* Today's Orders List */}
      <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
        <div className="flex items-center justify-between pb-2 border-b border-border">
          <span className="font-bold text-fg-emphasized">Today's Captured Orders ({orders.length})</span>
          <button
            onClick={() => onNavigate('orders')}
            className="text-brand-fg font-bold hover:underline cursor-pointer"
          >
            History →
          </button>
        </div>

        <div className="space-y-2">
          {orders.map((ord, idx) => {
            const isInvoiced = ord.status === 'INVOICED' || ord.status === 'VERIFIED_AND_INVOICED';
            const isDelivered = ord.status === 'DELIVERED';
            const isPendingVerification =
              ord.status === 'PENDING_VERIFICATION' ||
              ord.status === 'PUNCHED' ||
              ord.status === 'CLEARED' ||
              ord.status === 'FLAGGED';
            const isVerified = [
              'VERIFIED',
              'VERIFIED_BY_BILLING',
              'APPROVED',
              'DISPATCHED',
              'PUNCHED_TO_PRINCIPAL',
            ].includes(ord.status);

            return (
              <div
                key={`${ord.id || ord.order_number}_${idx}`}
                className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-mono font-bold text-fg-emphasized">{ord.order_number}</div>
                  <div className="text-[11px] text-fg-muted">{ord.retailer_name_raw}</div>
                </div>

                <div className="text-right flex flex-col items-end gap-1">
                  <div className="font-mono tabular-nums font-bold text-success-fg text-xs">
                    ₹{(ord.total_amount || 0).toLocaleString('en-IN')}
                  </div>

                  {isInvoiced ? (
                    <span className={THEME_CLASSES.badgeSuccess}>
                      <CheckCircle2 size={10} /> Invoiced
                    </span>
                  ) : isDelivered ? (
                    <span className={THEME_CLASSES.badgeSuccess}>
                      <CheckCircle2 size={10} /> Delivered
                    </span>
                  ) : isPendingVerification ? (
                    <span
                      title="Cannot mark delivered until Billing Executive verifies order"
                      className={`${THEME_CLASSES.badgeNeutral} cursor-not-allowed`}
                    >
                      <Lock size={10} /> Pending Verification
                    </span>
                  ) : isVerified ? (
                    <span className={THEME_CLASSES.badgeInfo}>
                      <CheckCircle2 size={10} /> {ord.status}
                    </span>
                  ) : (
                    <span className={getStatusBadgeClasses(ord.status)}>
                      {ord.status}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
