import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../../data/store';
import { KPICard } from '../common/KPICard';
import { PageHeader } from '../common/PageHeader';
import { CompanyLogo } from '../common/CompanyLogo';
import { StockDeliveryVarianceAudit } from '../common/StockDeliveryVarianceAudit';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import { buildPartyCreditRecords } from '../../utils/creditLedger';
import {
  getMappedCreditNoteRequestsForBE,
  getMappedInvoicesForBE,
  getMappedOrdersForBE,
  getMappedPartyIdsForBE,
  getMappedPaymentsForBE,
  getOrderFinancialSummary,
  resolveEffectiveBEId,
  resolveEffectiveOrderSourceRole,
} from '../../utils/caRoutingLogic';
import { getStockLedgerEntrySignedDelta } from '../../utils/dispatcherSync';
import { formatISTDateOnly, formatISTDateTime } from '../../utils/dateFormat';
import {
  addDaysToYYYYMMDD,
  buildDispatchBatchHistorySummaries,
  getISTDateString,
  getOrderEffectiveDispatchDate,
  isOrderAlreadyDispatched,
} from '../../utils/dispatchBatching';
import {
  doesOrderBelongToDispatchPoint,
  getEffectiveLineCompanyId,
  UNMAPPED_DISPATCH_POINT_ID,
} from '../../utils/dispatchRouting';
import {
  DateRangePreset,
  downloadCsvFile,
  formatCompactINR,
  getDateRangeBounds,
  getOrderBookDateInput,
  getOrderEffectiveLineQty,
  getOrderReconciledAmount,
  getOrderReconciledLineValue,
  getPartyHealthStatus,
  getSkuUnitValuationPrice,
  isDateInPreset,
  isPartyOverLimit,
  isSellableSku,
  VALUATION_BASIS_LABELS,
  ValuationBasis,
} from './reporting/reportUtils';
import {
  BEBillingRegisterTab,
  BillWiseOutstandingAgeingTab,
  ClaimsAgingTab,
  DeliveredNotBilledAgeingTab,
  DiscountCreditNoteVerificationAuditTab,
  ReturnableCrateRegisterTab,
  SkuPerformanceTab,
} from './reporting/ReportingExtendedTabs';
import { DailyCollectionsWithDueTab } from './reporting/DailyCollectionsWithDueTab';
import { DailyUserActivityTab } from './reporting/DailyUserActivityTab';
import {
  BarChart3,
  TrendingUp,
  PieChart,
  ShieldAlert,
  FileSpreadsheet,
  Building,
  DollarSign,
  AlertTriangle,
  Calendar,
  Truck,
  Download,
  ChevronDown,
  ChevronUp,
  Warehouse,
  CheckCircle2,
  Clock,
  Search,
  PackageX,
  Boxes,
  Users,
  Receipt,
} from 'lucide-react';

type ReportTabId =
  | 'SALES_VS_COLLECTION'
  | 'INVENTORY_VALUATION'
  | 'SKU_PERFORMANCE'
  | 'CHANNEL_PERFORMANCE'
  | 'OUTSTANDING_CREDIT'
  | 'CLAIMS_AGING'
  | 'CRATE_REGISTER'
  | 'DISPATCH_BATCH_HISTORY'
  | 'VARIANCE_AUDIT'
  | 'COLLECTIONS_WITH_LEDGER'
  | 'DAILY_USER_ACTIVITY'
  | 'BILL_WISE_AGEING'
  | 'DELIVERED_NOT_BILLED_AGEING'
  | 'BE_BILLING_REGISTER'
  | 'DISCOUNT_CN_AUDIT';

const DATE_PRESETS: Array<{ id: DateRangePreset; label: string }> = [
  { id: 'TODAY', label: 'Today' },
  { id: '7D', label: '7D' },
  { id: '30D', label: '30D' },
  { id: 'THIS_MONTH', label: 'This Month' },
  { id: 'ALL', label: 'All' },
];

const VALID_REPORT_TABS: ReadonlySet<ReportTabId> = new Set([
  'SALES_VS_COLLECTION',
  'INVENTORY_VALUATION',
  'SKU_PERFORMANCE',
  'CHANNEL_PERFORMANCE',
  'OUTSTANDING_CREDIT',
  'CLAIMS_AGING',
  'CRATE_REGISTER',
  'DISPATCH_BATCH_HISTORY',
  'VARIANCE_AUDIT',
  'COLLECTIONS_WITH_LEDGER',
  'DAILY_USER_ACTIVITY',
  'BILL_WISE_AGEING',
  'DELIVERED_NOT_BILLED_AGEING',
  'BE_BILLING_REGISTER',
  'DISCOUNT_CN_AUDIT',
]);

const BE_REPORT_TABS: ReadonlySet<ReportTabId> = new Set([
  'BE_BILLING_REGISTER',
  'DELIVERED_NOT_BILLED_AGEING',
  'BILL_WISE_AGEING',
  'COLLECTIONS_WITH_LEDGER',
  'OUTSTANDING_CREDIT',
  'DAILY_USER_ACTIVITY',
  'DISCOUNT_CN_AUDIT',
  'DISPATCH_BATCH_HISTORY',
]);

interface ReportingLayerProps {
  initialTab?: string;
  onConsumeInitialTab?: () => void;
}

export const ReportingLayer: React.FC<ReportingLayerProps> = ({ initialTab, onConsumeInitialTab }) => {
  const {
    activeTenant,
    activeTenantSettings,
    activeRole,
    currentUser,
    companies,
    dispatchPoints = [],
    skus,
    orders: rawOrders,
    invoices: rawInvoices,
    payments: rawPayments = [],
    claims,
    retailers: rawRetailers,
    distributors: rawDistributors = [],
    users: rawUsers = [],
    stockLedger,
    returnableAssetLedger: rawReturnableAssetLedger = [],
    salesRepRemittanceLedger: rawSalesRepRemittanceLedger = [],
    creditNoteRequests: rawCreditNoteRequests = [],
  } = useAppStore();

  const isBillingScoped = (activeRole || currentUser?.role) === 'BILLING';
  const orders = useMemo(
    () =>
      isBillingScoped
        ? getMappedOrdersForBE(currentUser?.id, rawOrders, rawUsers, rawDistributors)
        : rawOrders,
    [isBillingScoped, currentUser?.id, rawOrders, rawUsers, rawDistributors]
  );
  const mappedPartyIdsForBE = useMemo(
    () =>
      isBillingScoped
        ? getMappedPartyIdsForBE(currentUser?.id, orders, rawUsers, rawDistributors)
        : null,
    [isBillingScoped, currentUser?.id, orders, rawUsers, rawDistributors]
  );
  const invoices = useMemo(
    () => (isBillingScoped ? getMappedInvoicesForBE(rawInvoices, orders, mappedPartyIdsForBE) : rawInvoices),
    [isBillingScoped, rawInvoices, orders, mappedPartyIdsForBE]
  );
  const creditNoteRequests = useMemo(
    () =>
      isBillingScoped
        ? getMappedCreditNoteRequestsForBE(currentUser?.id, rawCreditNoteRequests, invoices)
        : rawCreditNoteRequests,
    [isBillingScoped, currentUser?.id, rawCreditNoteRequests, invoices]
  );
  const payments = useMemo(
    () =>
      isBillingScoped && mappedPartyIdsForBE
        ? getMappedPaymentsForBE(rawPayments, invoices, mappedPartyIdsForBE)
        : rawPayments,
    [isBillingScoped, rawPayments, invoices, mappedPartyIdsForBE]
  );
  const retailers = useMemo(
    () =>
      isBillingScoped && mappedPartyIdsForBE
        ? rawRetailers.filter(
            (r) =>
              mappedPartyIdsForBE.has(r.id) ||
              Boolean(r.onboarded_by_user_id && mappedPartyIdsForBE.has(r.onboarded_by_user_id))
          )
        : rawRetailers,
    [isBillingScoped, rawRetailers, mappedPartyIdsForBE]
  );
  const distributors = useMemo(
    () =>
      isBillingScoped && mappedPartyIdsForBE
        ? rawDistributors.filter(
            (d) =>
              (currentUser?.id && resolveEffectiveBEId(d.billing_executive_id, rawUsers) === currentUser.id) ||
              mappedPartyIdsForBE.has(d.id)
          )
        : rawDistributors,
    [isBillingScoped, rawDistributors, mappedPartyIdsForBE, currentUser?.id, rawUsers]
  );
  const users = useMemo(
    () =>
      isBillingScoped && mappedPartyIdsForBE
        ? rawUsers.filter(
            (u) =>
              (currentUser?.id && resolveEffectiveBEId(u.billing_executive_id, rawUsers) === currentUser.id) ||
              mappedPartyIdsForBE.has(u.id)
          )
        : rawUsers,
    [isBillingScoped, rawUsers, mappedPartyIdsForBE, currentUser?.id]
  );
  const salesRepRemittanceLedger = useMemo(
    () =>
      isBillingScoped && mappedPartyIdsForBE
        ? rawSalesRepRemittanceLedger.filter((e) => mappedPartyIdsForBE.has(e.sales_rep_id))
        : rawSalesRepRemittanceLedger,
    [isBillingScoped, rawSalesRepRemittanceLedger, mappedPartyIdsForBE]
  );
  const returnableAssetLedger = useMemo(
    () =>
      isBillingScoped && mappedPartyIdsForBE
        ? rawReturnableAssetLedger.filter(
            (e) =>
              (e.holder_id && mappedPartyIdsForBE.has(e.holder_id)) ||
              (e.linked_order_id && orders.some((o) => o.id === e.linked_order_id))
          )
        : rawReturnableAssetLedger,
    [isBillingScoped, rawReturnableAssetLedger, mappedPartyIdsForBE, orders]
  );

  const [activeReportTab, setActiveReportTab] = useState<ReportTabId>(() => {
    if (initialTab && VALID_REPORT_TABS.has(initialTab as ReportTabId)) {
      const requested = initialTab as ReportTabId;
      if (!isBillingScoped || BE_REPORT_TABS.has(requested)) return requested;
    }
    return isBillingScoped ? 'BE_BILLING_REGISTER' : 'SALES_VS_COLLECTION';
  });

  const consumedInitialTabRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (initialTab && initialTab !== consumedInitialTabRef.current && VALID_REPORT_TABS.has(initialTab as ReportTabId)) {
      consumedInitialTabRef.current = initialTab;
      const requested = initialTab as ReportTabId;
      if (!isBillingScoped || BE_REPORT_TABS.has(requested)) {
        setActiveReportTab(requested);
        onConsumeInitialTab?.();
      }
    }
  }, [initialTab, isBillingScoped, onConsumeInitialTab]);

  useEffect(() => {
    if (isBillingScoped && !BE_REPORT_TABS.has(activeReportTab)) {
      setActiveReportTab('BE_BILLING_REGISTER');
    }
  }, [isBillingScoped, activeReportTab]);

  // Global Business Owner Filters
  const [dateRangePreset, setDateRangePreset] = useState<DateRangePreset>('ALL');
  const [globalCompanyFilter, setGlobalCompanyFilter] = useState<string>('ALL');
  const [globalDepotFilter, setGlobalDepotFilter] = useState<string>('ALL');

  // Tab 1: Trend Granularity
  const [trendGranularity, setTrendGranularity] = useState<'DAILY' | 'WEEKLY'>('DAILY');
  const [hoveredTrendIdx, setHoveredTrendIdx] = useState<number | null>(null);

  // Tab 2: Inventory Valuation Filters
  const [invSearch, setInvSearch] = useState('');
  const [valuationBasis, setValuationBasis] = useState<ValuationBasis>('LANDING');

  // Tab 4: Channel Performance
  const [showEmptyChannels, setShowEmptyChannels] = useState(false);

  // Tab 5: Credit & Outstanding Filters
  const [creditPartyFilter, setCreditPartyFilter] = useState<'ALL' | 'CFS' | 'DISTRIBUTOR' | 'RETAILER'>('ALL');
  const [creditOverLimitOnly, setCreditOverLimitOnly] = useState(false);
  const [creditSearch, setCreditSearch] = useState('');

  // Tab 8: Dispatch Batch History Local Filters
  const [batchFromDate, setBatchFromDate] = useState<string>('');
  const [batchToDate, setBatchToDate] = useState<string>('');
  const [batchStatusFilter, setBatchStatusFilter] = useState<'ALL' | 'QUEUED' | 'PARTIAL' | 'FINALIZED'>('ALL');
  const [expandedBatchKey, setExpandedBatchKey] = useState<string | null>(null);

  const todayIST = useMemo(() => getISTDateString(new Date()), []);

  // All non-cancelled orders (baseline)
  const allNonCancelledOrders = useMemo(
    () => (orders || []).filter((o) => o.status !== 'CANCELLED'),
    [orders]
  );

  // Globally filtered orders (Date Range + Company + Depot)
  const filteredOrders = useMemo(() => {
    return allNonCancelledOrders.filter((ord) => {
      if (!isDateInPreset(getOrderBookDateInput(ord), dateRangePreset, todayIST)) return false;
      if (
        globalDepotFilter !== 'ALL' &&
        !doesOrderBelongToDispatchPoint(ord, globalDepotFilter, companies, skus, dispatchPoints)
      ) {
        return false;
      }
      if (globalCompanyFilter !== 'ALL') {
        const hasLine = (ord.lines || []).some(
          (l) => getEffectiveLineCompanyId(l, ord, skus) === globalCompanyFilter
        );
        const matchesHeader =
          ord.company_id === globalCompanyFilter ||
          (ord.company_ids || []).includes(globalCompanyFilter);
        if (!hasLine && !matchesHeader) return false;
      }
      return true;
    });
  }, [allNonCancelledOrders, dateRangePreset, todayIST, globalDepotFilter, globalCompanyFilter, companies, skus, dispatchPoints]);

  // Verified B2B payments filtered by Date Range + Company + Depot
  const invoiceById = useMemo(
    () => new Map((invoices || []).map((inv) => [inv.id, inv])),
    [invoices]
  );
  const orderById = useMemo(
    () => new Map((orders || []).map((ord) => [ord.id, ord])),
    [orders]
  );
  const verifiedB2BPaymentsAll = useMemo(
    () =>
      (payments || []).filter(
        (p) => p.status === 'VERIFIED' && p.payment_purpose !== 'SALES_REP_REMITTANCE'
      ),
    [payments]
  );
  const filteredVerifiedPayments = useMemo(
    () =>
      verifiedB2BPaymentsAll.filter((p) => {
        if (!isDateInPreset(p.verified_at || p.payment_date || p.created_at, dateRangePreset, todayIST)) {
          return false;
        }
        if (globalCompanyFilter === 'ALL' && globalDepotFilter === 'ALL') {
          return true;
        }

        const linkedInvoiceIds = [
          p.matched_invoice_id,
          ...(p.allocations || []).map((a) => a.invoice_id),
          (p as { invoice_id?: string | null }).invoice_id,
        ].filter((id): id is string => Boolean(id));

        const linkedInvoices = linkedInvoiceIds
          .map((id) => invoiceById.get(id))
          .filter((inv): inv is NonNullable<typeof inv> => Boolean(inv));

        const linkedOrderIds = [
          ...(p.linked_order_ids || []),
          (p as { order_id?: string | null }).order_id,
          ...linkedInvoices.map((inv) => inv.order_id),
        ].filter((id): id is string => Boolean(id));

        const linkedOrders = linkedOrderIds
          .map((id) => orderById.get(id))
          .filter((ord): ord is NonNullable<typeof ord> => Boolean(ord));

        if (linkedInvoices.length === 0 && linkedOrders.length === 0) {
          return false;
        }

        const matchesCompany =
          globalCompanyFilter === 'ALL' ||
          linkedInvoices.some((inv) => inv.company_id === globalCompanyFilter) ||
          linkedOrders.some(
            (ord) =>
              ord.company_id === globalCompanyFilter ||
              (ord.company_ids || []).includes(globalCompanyFilter) ||
              (ord.lines || []).some(
                (l) => getEffectiveLineCompanyId(l, ord, skus) === globalCompanyFilter
              )
          );

        const matchesDepot =
          globalDepotFilter === 'ALL' ||
          linkedInvoices.some((inv) => inv.dispatch_point_id === globalDepotFilter) ||
          linkedOrders.some((ord) =>
            doesOrderBelongToDispatchPoint(ord, globalDepotFilter, companies, skus, dispatchPoints)
          );

        return matchesCompany && matchesDepot;
      }),
    [
      verifiedB2BPaymentsAll,
      dateRangePreset,
      todayIST,
      globalCompanyFilter,
      globalDepotFilter,
      invoiceById,
      orderById,
      skus,
      companies,
      dispatchPoints,
    ]
  );

  // 100% Reconciled Company-Wise Sales & Total Sales Value (exact same line basis!)
  const { companyWiseSales, totalSalesValue, totalUnitsSold } = useMemo(() => {
    const compMap = new Map<
      string,
      { company: (typeof companies)[number]; salesValue: number; units: number; orderIds: Set<string> }
    >();
    companies.forEach((comp) => {
      if (globalCompanyFilter !== 'ALL' && comp.id !== globalCompanyFilter) return;
      compMap.set(comp.id, { company: comp, salesValue: 0, units: 0, orderIds: new Set() });
    });

    let grandSales = 0;
    let grandUnits = 0;

    filteredOrders.forEach((ord) => {
      const lines = ord.lines || [];
      if (lines.length > 0) {
        lines.forEach((l) => {
          const compId = getEffectiveLineCompanyId(l, ord, skus);
          if (globalCompanyFilter !== 'ALL' && compId !== globalCompanyFilter) return;
          const qty = getOrderEffectiveLineQty(l);
          const val = getOrderReconciledLineValue(l);
          grandSales += val;
          grandUnits += qty;
          const rec = compMap.get(compId);
          if (rec) {
            rec.salesValue += val;
            rec.units += qty;
            rec.orderIds.add(ord.id);
          }
        });
      } else {
        const compId = ord.company_id;
        if (globalCompanyFilter !== 'ALL' && compId !== globalCompanyFilter) return;
        const val = getOrderReconciledAmount(ord);
        grandSales += val;
        const rec = compMap.get(compId);
        if (rec) {
          rec.salesValue += val;
          rec.orderIds.add(ord.id);
        }
      }
    });

    return {
      companyWiseSales: Array.from(compMap.values()).map((r) => ({
        company: r.company,
        salesValue: Math.round(r.salesValue * 100) / 100,
        units: Math.round(r.units),
        orderCount: r.orderIds.size,
      })),
      totalSalesValue: Math.round(grandSales * 100) / 100,
      totalUnitsSold: Math.round(grandUnits),
    };
  }, [filteredOrders, companies, skus, globalCompanyFilter]);

  const totalCollectedValue = useMemo(
    () =>
      Math.round(
        filteredVerifiedPayments.reduce(
          (sum, p) => sum + Math.max(0, Number(p.verified_amount ?? p.amount) || 0),
          0
        ) * 100
      ) / 100,
    [filteredVerifiedPayments]
  );

  const collectionEfficiencyPct =
    totalSalesValue > 0 ? `${((totalCollectedValue / totalSalesValue) * 100).toFixed(1)}%` : '0.0%';

  // Unified Party Credit Records across CFS Partners, Distributors & Retailers
  const defaultCreditLimit = activeTenantSettings?.credit_limit_default ?? 50000;
  const partyCreditRecords = useMemo(
    () =>
      buildPartyCreditRecords({
        retailers,
        distributors,
        users,
        orders,
        invoices,
        payments,
        defaultCreditLimit,
      }),
    [retailers, distributors, users, orders, invoices, payments, defaultCreditLimit]
  );
  const totalOutstandingValue =
    Math.round(partyCreditRecords.reduce((sum, p) => sum + (p.total_liability || 0), 0) * 100) / 100;
  const overLimitParties = partyCreditRecords.filter(isPartyOverLimit);

  // Scoped Claims Summary (for Admin/Sub-Admin KPI strip)
  const scopedClaimsSummary = useMemo(() => {
    const list = claims.filter((c) => globalCompanyFilter === 'ALL' || c.company_id === globalCompanyFilter);
    const settled = list.filter((c) => c.status === 'SETTLED');
    const open = list.filter((c) => c.status !== 'SETTLED' && c.status !== 'REJECTED');
    return {
      totalVal: Math.round(list.reduce((s, c) => s + (Number(c.claim_amount) || 0), 0) * 100) / 100,
      openCount: open.length,
      settledCount: settled.length,
    };
  }, [claims, globalCompanyFilter]);

  // BE-Scoped Delivered, Not Yet Billed Summary (for Billing KPI strip)
  const deliveredNotBilledSummary = useMemo(() => {
    const invoicedOrderIds = new Set((invoices || []).map((inv) => inv.order_id).filter(Boolean));
    const list = allNonCancelledOrders.filter((ord) => {
      if (ord.status !== 'DELIVERED' || invoicedOrderIds.has(ord.id)) return false;
      if (
        globalDepotFilter !== 'ALL' &&
        !doesOrderBelongToDispatchPoint(ord, globalDepotFilter, companies, skus, dispatchPoints)
      ) {
        return false;
      }
      if (globalCompanyFilter !== 'ALL') {
        const hasLine = (ord.lines || []).some(
          (l) => getEffectiveLineCompanyId(l, ord, skus) === globalCompanyFilter
        );
        const matchesHeader =
          ord.company_id === globalCompanyFilter ||
          (ord.company_ids || []).includes(globalCompanyFilter);
        if (!hasLine && !matchesHeader) return false;
      }
      return true;
    });
    const totalValue = list.reduce(
      (sum, ord) => sum + (getOrderFinancialSummary(ord, skus).totalAmountWithGst || 0),
      0
    );
    return {
      count: list.length,
      totalValue: Math.round(totalValue * 100) / 100,
    };
  }, [
    allNonCancelledOrders,
    invoices,
    globalDepotFilter,
    globalCompanyFilter,
    companies,
    skus,
    dispatchPoints,
  ]);

  // Tab 1: Sales vs Collection Trend Graph Data (Daily / Weekly)
  const trendData = useMemo(() => {
    const { from, to } = getDateRangeBounds(dateRangePreset, todayIST);
    const endDay = to || todayIST;
    let startDay = from || addDaysToYYYYMMDD(endDay, -13);

    if (dateRangePreset === 'ALL') {
      const candidateDates: string[] = [];
      filteredOrders.forEach((o) => {
        const d = getOrderBookDateInput(o);
        if (d) candidateDates.push(getISTDateString(d));
      });
      filteredVerifiedPayments.forEach((p) => {
        const d = p.verified_at || p.payment_date || p.created_at;
        if (d) candidateDates.push(getISTDateString(d));
      });
      if (candidateDates.length > 0) {
        candidateDates.sort();
        const earliest = candidateDates[0];
        const minWindow = addDaysToYYYYMMDD(endDay, -29);
        startDay = earliest > minWindow ? earliest : minWindow;
      }
    }

    const bucketMap = new Map<string, { key: string; label: string; sales: number; collected: number }>();

    const getWeekKey = (ymd: string): string => {
      const [y, m, d] = ymd.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      const dow = dt.getUTCDay();
      const diffToMonday = dow === 0 ? -6 : 1 - dow;
      const monday = new Date(Date.UTC(y, m - 1, d + diffToMonday));
      return monday.toISOString().slice(0, 10);
    };

    // Pre-populate buckets
    let cursor = startDay;
    let safety = 0;
    while (cursor <= endDay && safety < 180) {
      const bKey = trendGranularity === 'WEEKLY' ? getWeekKey(cursor) : cursor;
      if (!bucketMap.has(bKey)) {
        const shortLabel = formatISTDateOnly(bKey).replace(/\s+\d{4}$/, '');
        bucketMap.set(bKey, {
          key: bKey,
          label: trendGranularity === 'WEEKLY' ? `Wk ${shortLabel}` : shortLabel,
          sales: 0,
          collected: 0,
        });
      }
      cursor = addDaysToYYYYMMDD(cursor, 1);
      safety += 1;
    }

    filteredOrders.forEach((ord) => {
      const d = getOrderBookDateInput(ord);
      if (!d) return;
      const ymd = getISTDateString(d);
      const bKey = trendGranularity === 'WEEKLY' ? getWeekKey(ymd) : ymd;
      const bucket = bucketMap.get(bKey);
      if (!bucket) return;

      let amt = 0;
      if (globalCompanyFilter === 'ALL') {
        amt = getOrderReconciledAmount(ord);
      } else {
        const lines = (ord.lines || []).filter((l) => getEffectiveLineCompanyId(l, ord, skus) === globalCompanyFilter);
        amt = lines.length > 0 ? lines.reduce((s, l) => s + getOrderReconciledLineValue(l), 0) : getOrderReconciledAmount(ord);
      }
      bucket.sales += amt;
    });

    filteredVerifiedPayments.forEach((p) => {
      const d = p.verified_at || p.payment_date || p.created_at;
      if (!d) return;
      const ymd = getISTDateString(d);
      const bKey = trendGranularity === 'WEEKLY' ? getWeekKey(ymd) : ymd;
      const bucket = bucketMap.get(bKey);
      if (!bucket) return;
      bucket.collected += Math.max(0, Number(p.verified_amount ?? p.amount) || 0);
    });

    const rows = Array.from(bucketMap.values())
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((r) => ({
        ...r,
        sales: Math.round(r.sales * 100) / 100,
        collected: Math.round(r.collected * 100) / 100,
      }));

    const maxVal = Math.max(1000, ...rows.map((r) => Math.max(r.sales, r.collected)));
    const mag = Math.pow(10, Math.floor(Math.log10(maxVal)));
    const norm = maxVal / mag;
    const niceMax = (norm <= 1.2 ? 1.2 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;

    return { rows, niceMax };
  }, [dateRangePreset, todayIST, trendGranularity, filteredOrders, filteredVerifiedPayments, globalCompanyFilter, skus]);

  // Tab 2: Closing Stock & Inventory Valuation Rows (separating transfers!)
  const inventoryRows = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    const companyById = new Map(companies.map((c) => [c.id, c]));

    return skus
      .filter((sku) => {
        if (!isSellableSku(sku)) return false;
        if (globalCompanyFilter !== 'ALL' && sku.company_id !== globalCompanyFilter) return false;
        if (q) {
          const hay = `${sku.name} ${sku.code} ${companyById.get(sku.company_id)?.name || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((sku) => {
        const entries = stockLedger.filter((st) => {
          if (st.sku_id !== sku.id) return false;
          if (globalDepotFilter !== 'ALL' && st.dispatch_point_id !== globalDepotFilter) return false;
          return true;
        });

        let purchaseInward = 0;
        let salesDispatch = 0;
        let transferIn = 0;
        let transferOut = 0;
        let rawSignedTotal = 0;

        entries.forEach((st) => {
          const signed = getStockLedgerEntrySignedDelta(st);
          rawSignedTotal += signed;
          if (st.entry_type === 'CLOSING_TRANSFER_IN') {
            transferIn += Math.max(0, signed);
          } else if (st.entry_type === 'CLOSING_TRANSFER_OUT') {
            transferOut += Math.abs(Math.min(0, signed));
          } else if (signed >= 0) {
            purchaseInward += signed;
          } else {
            salesDispatch += Math.abs(signed);
          }
        });

        const closingBalance = Math.max(0, rawSignedTotal);
        const unitPrice = Number(getSkuUnitValuationPrice(sku, valuationBasis)) || 0;
        const stockValue = Math.round(closingBalance * unitPrice * 100) / 100;

        return {
          sku,
          companyName: companyById.get(sku.company_id)?.name || 'Principal',
          unitPrice,
          purchaseInward,
          salesDispatch,
          transferIn,
          transferOut,
          closingBalance,
          stockValue,
        };
      });
  }, [skus, companies, stockLedger, globalCompanyFilter, globalDepotFilter, invSearch, valuationBasis]);

  // Tab 4: Channel & Party-Type Performance (includes SALES_EXECUTIVE + credit utilization)
  const channelBreakdown = useMemo(() => {
    const channelMeta: Array<{ key: string; label: string; colorClass: string }> = [
      { key: 'COMMISSION_AGENT', label: 'CFS (Commission Agent)', colorClass: 'bg-brand-solid' },
      { key: 'DISTRIBUTOR', label: 'Distributor', colorClass: 'bg-info-solid' },
      { key: 'SALES_EXECUTIVE', label: 'Sales Executive', colorClass: 'bg-warning-solid' },
      { key: 'GT', label: 'GT (General Trade)', colorClass: 'bg-success-solid' },
      { key: 'MT', label: 'MT (Modern Trade)', colorClass: 'bg-brand-emph' },
      { key: 'INSTITUTIONAL', label: 'Institutional', colorClass: 'bg-neutral-solid' },
      { key: 'ECOMMERCE', label: 'E-Commerce', colorClass: 'bg-info-emph' },
      { key: 'DIRECT', label: 'Direct', colorClass: 'bg-success-emph' },
    ];

    const buckets = new Map<
      string,
      { channel: string; label: string; colorClass: string; value: number; count: number; creditLimit: number; liability: number }
    >();
    channelMeta.forEach((m) => {
      buckets.set(m.key, { channel: m.key, label: m.label, colorClass: m.colorClass, value: 0, count: 0, creditLimit: 0, liability: 0 });
    });

    filteredOrders.forEach((ord) => {
      const sourceRole = resolveEffectiveOrderSourceRole(ord, rawUsers, rawDistributors);
      let key: string;
      if (sourceRole === 'COMMISSION_AGENT') key = 'COMMISSION_AGENT';
      else if (sourceRole === 'SALES_EXECUTIVE') key = 'SALES_EXECUTIVE';
      else if (sourceRole === 'DISTRIBUTOR' || ord.channel === 'DISTRIBUTOR') key = 'DISTRIBUTOR';
      else {
        const rawChannel = String(ord.channel || 'DIRECT').trim().toUpperCase();
        key = rawChannel || 'DIRECT';
      }
      if (!buckets.has(key)) {
        buckets.set(key, { channel: key, label: key, colorClass: 'bg-neutral-solid', value: 0, count: 0, creditLimit: 0, liability: 0 });
      }
      const bucket = buckets.get(key)!;
      const amt =
        globalCompanyFilter === 'ALL'
          ? getOrderReconciledAmount(ord)
          : (ord.lines || [])
              .filter((l) => getEffectiveLineCompanyId(l, ord, skus) === globalCompanyFilter)
              .reduce((s, l) => s + getOrderReconciledLineValue(l), 0);
      bucket.value = Math.round((bucket.value + amt) * 100) / 100;
      bucket.count += 1;
    });

    // Attach credit limit & liability by matching channel bucket
    partyCreditRecords.forEach((p) => {
      let key = 'GT';
      if (p.category === 'CFS') key = 'COMMISSION_AGENT';
      else if (p.category === 'DISTRIBUTOR') key = 'DISTRIBUTOR';
      else {
        const ret = retailers.find((r) => r.id === p.id);
        const ch = String(ret?.channel || 'GT').trim().toUpperCase();
        key = buckets.has(ch) ? ch : 'GT';
      }
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.creditLimit += Number(p.credit_limit) || 0;
        bucket.liability += Number(p.total_liability) || 0;
      }
    });

    return Array.from(buckets.values()).map((b) => ({
      ...b,
      sharePct: totalSalesValue > 0 ? (b.value / totalSalesValue) * 100 : 0,
      creditUtilPct: b.creditLimit > 0 ? Math.max(0, (b.liability / b.creditLimit) * 100) : 0,
    }));
  }, [filteredOrders, rawUsers, rawDistributors, globalCompanyFilter, skus, partyCreditRecords, retailers, totalSalesValue]);

  // Tab 5: Filtered Credit Records
  const filteredCreditRecords = useMemo(() => {
    const q = creditSearch.trim().toLowerCase();
    return [...partyCreditRecords]
      .filter((p) => {
        if (creditPartyFilter !== 'ALL' && p.category !== creditPartyFilter) return false;
        if (creditOverLimitOnly && !isPartyOverLimit(p)) return false;
        if (q) {
          const hay = `${p.name} ${p.code} ${p.routeOrLocation} ${p.mobileOrPhone || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.total_liability - a.total_liability);
  }, [partyCreditRecords, creditPartyFilter, creditOverLimitOnly, creditSearch]);

  const reportTabs: Array<{ id: ReportTabId; label: string; icon?: React.ElementType }> = isBillingScoped
    ? [
        { id: 'BE_BILLING_REGISTER', label: '1. Billing Register', icon: FileSpreadsheet },
        { id: 'DELIVERED_NOT_BILLED_AGEING', label: '2. Delivered Not Billed', icon: Clock },
        { id: 'BILL_WISE_AGEING', label: '3. Bill-Wise Ageing', icon: Receipt },
        { id: 'COLLECTIONS_WITH_LEDGER', label: '4. Daily Collections & Due', icon: DollarSign },
        { id: 'OUTSTANDING_CREDIT', label: '5. Credit Health' },
        { id: 'DAILY_USER_ACTIVITY', label: '6. Active / Inactive Users', icon: Users },
        { id: 'DISCOUNT_CN_AUDIT', label: '7. Discount/CN & Audit', icon: ShieldAlert },
        { id: 'DISPATCH_BATCH_HISTORY', label: '8. Dispatch Batches', icon: Truck },
      ]
    : [
        { id: 'SALES_VS_COLLECTION', label: '1. Sales vs Collection' },
        { id: 'INVENTORY_VALUATION', label: '2. Closing Stock' },
        { id: 'SKU_PERFORMANCE', label: '3. SKUs & Dead Stock', icon: PackageX },
        { id: 'CHANNEL_PERFORMANCE', label: '4. Channels' },
        { id: 'OUTSTANDING_CREDIT', label: '5. Credit Health' },
        { id: 'CLAIMS_AGING', label: '6. Claims Aging' },
        { id: 'CRATE_REGISTER', label: '7. Crate Register', icon: Boxes },
        { id: 'DISPATCH_BATCH_HISTORY', label: '8. Dispatch Batches', icon: Truck },
        ...((currentUser?.role || activeRole) === 'ADMIN' || (currentUser?.role || activeRole) === 'SUB_ADMIN'
          ? [{ id: 'VARIANCE_AUDIT' as ReportTabId, label: '9. Variance Audit', icon: AlertTriangle }]
          : []),
        { id: 'COLLECTIONS_WITH_LEDGER', label: '10. Daily Collections & Due', icon: DollarSign },
        { id: 'DAILY_USER_ACTIVITY', label: '11. Daily Active / Inactive Users', icon: Users },
        { id: 'BILL_WISE_AGEING', label: '12. Bill-Wise Ageing', icon: Receipt },
        { id: 'DELIVERED_NOT_BILLED_AGEING', label: '13. Delivered Not Billed', icon: Clock },
        { id: 'BE_BILLING_REGISTER', label: '14. Billing Register', icon: FileSpreadsheet },
        { id: 'DISCOUNT_CN_AUDIT', label: '15. Discount/CN & Verification Audit', icon: ShieldAlert },
      ];

  // Global CSV Export Handlers for inline tabs
  const handleExportSalesCsv = () => {
    downloadCsvFile(
      `Sales_vs_Collection_${getISTDateString()}.csv`,
      ['Principal Company', 'Code', 'Orders', 'Sold Units', 'Reconciled Sales (INR)', 'Revenue Share %'],
      companyWiseSales.map((row) => [
        row.company.name,
        row.company.code,
        row.orderCount,
        row.units,
        row.salesValue,
        totalSalesValue > 0 ? ((row.salesValue / totalSalesValue) * 100).toFixed(1) : '0.0',
      ])
    );
  };

  const handleExportInventoryCsv = () => {
    downloadCsvFile(
      `Closing_Stock_Valuation_${valuationBasis}_${getISTDateString()}.csv`,
      [
        'SKU Code',
        'SKU Name',
        'Company',
        `Unit Rate - ${VALUATION_BASIS_LABELS[valuationBasis]} (INR)`,
        'Purchase Inward',
        'Sales Dispatch',
        'Transfer In',
        'Transfer Out',
        'Closing Balance',
        'Stock Value (INR)',
      ],
      inventoryRows.map((r) => [
        r.sku.code,
        r.sku.name,
        r.companyName,
        r.unitPrice,
        r.purchaseInward,
        r.salesDispatch,
        r.transferIn,
        r.transferOut,
        r.closingBalance,
        r.stockValue,
      ])
    );
  };

  const handleExportChannelCsv = () => {
    const visible = showEmptyChannels ? channelBreakdown : channelBreakdown.filter((c) => c.count > 0 || c.liability !== 0);
    downloadCsvFile(
      `Channel_Performance_${getISTDateString()}.csv`,
      ['Channel', 'Orders', 'Sales (INR)', 'Revenue Share %', 'Credit Limit (INR)', 'Net Receivable (INR)', 'Credit Utilization %'],
      visible.map((c) => [
        c.label,
        c.count,
        c.value,
        c.sharePct.toFixed(1),
        Math.round(c.creditLimit),
        Math.round(c.liability),
        c.creditUtilPct.toFixed(1),
      ])
    );
  };

  const handleExportCreditCsv = () => {
    downloadCsvFile(
      `Party_Credit_Health_${getISTDateString()}.csv`,
      ['Party Name', 'Code', 'Type', 'Territory', 'Phone', 'Credit Limit (INR)', 'Verified Payments (INR)', 'Net Liability (INR)', 'Health Status'],
      filteredCreditRecords.map((p) => {
        const status = getPartyHealthStatus(p);
        return [
          p.name,
          p.code,
          p.category === 'CFS' ? 'CFS' : p.categoryLabel,
          p.routeOrLocation,
          p.mobileOrPhone || '',
          p.credit_limit,
          p.verified_payments_total,
          p.total_liability,
          status === 'OVER_LIMIT' ? 'Over-Limit' : status === 'NEAR_LIMIT' ? 'Near Limit (>80%)' : 'Healthy',
        ];
      })
    );
  };

  // SVG Trend Geometry (Tab 1)
  const chartW = 780;
  const chartH = 220;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 34;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const slotW = plotW / Math.max(1, trendData.rows.length);
  const barW = Math.max(6, Math.min(28, slotW * 0.56));
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => ({ val: trendData.niceMax * r, y: padT + plotH - plotH * r }));
  const xStep = trendData.rows.length <= 10 ? 1 : trendData.rows.length <= 18 ? 2 : Math.ceil(trendData.rows.length / 8);
  const trendPoints = trendData.rows
    .map((r, i) => `${(padL + slotW * i + slotW / 2).toFixed(1)},${(padT + plotH - (r.collected / trendData.niceMax) * plotH).toFixed(1)}`)
    .join(' ');
  const hoveredPoint = hoveredTrendIdx !== null ? trendData.rows[hoveredTrendIdx] : null;

  return (
    <div className="space-y-5">
      {/* Unified Module Header */}
      <PageHeader
        icon={BarChart3}
        title={`${activeTenant.name} — Business Reports & Financial Audits`}
      />

      {/* Report Tabs & Global Filters */}
      <div className={`${THEME_CLASSES.card} p-4 space-y-4`}>
        {/* 8 Tabs */}
        <div className="flex items-center gap-1 bg-muted p-1 rounded-xl border border-border flex-wrap">
          {reportTabs.map((tab) => {
            const IconComp = tab.icon;
            const isActive = activeReportTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveReportTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer ${
                  isActive
                    ? 'bg-brand-solid text-white'
                    : 'text-fg-muted hover:text-fg hover:bg-surface'
                }`}
              >
                {IconComp && <IconComp size={12} />}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Global Filters Bar */}
        <div className="pt-2 border-t border-border flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar size={13} className="text-brand-fg mr-1" />
            {DATE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setDateRangePreset(p.id);
                  setHoveredTrendIdx(null);
                }}
                className={`px-2.5 py-1 rounded-lg font-semibold border cursor-pointer transition-colors ${
                  dateRangePreset === p.id
                    ? 'bg-brand-solid text-white border-brand-solid'
                    : 'bg-surface text-fg-muted border-border hover:text-fg'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <Building size={13} className="text-info-fg" />
              <select
                value={globalCompanyFilter}
                onChange={(e) => setGlobalCompanyFilter(e.target.value)}
                className={THEME_CLASSES.select}
              >
                <option value="ALL">All Principal Companies</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <Warehouse size={13} className="text-success-fg" />
              <select
                value={globalDepotFilter}
                onChange={(e) => setGlobalDepotFilter(e.target.value)}
                className={THEME_CLASSES.select}
              >
                <option value="ALL">All Dispatch Points ({dispatchPoints.length})</option>
                {dispatchPoints.map((dp) => (
                  <option key={dp.id} value={dp.id}>
                    {dp.name} ({dp.code})
                  </option>
                ))}
              </select>
            </div>
            {(dateRangePreset !== 'ALL' || globalCompanyFilter !== 'ALL' || globalDepotFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setDateRangePreset('ALL');
                  setGlobalCompanyFilter('ALL');
                  setGlobalDepotFilter('ALL');
                }}
                className={THEME_CLASSES.buttonSecondary}
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Live Reconciled KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Reconciled Net Sales"
          value={`₹${Math.round(totalSalesValue).toLocaleString('en-IN')}`}
          delta={{ value: `${filteredOrders.length} orders`, isPositive: true, label: `${totalUnitsSold.toLocaleString('en-IN')} units` }}
          icon={TrendingUp}
          subtext="Excl. cancelled"
          accentColor="#3b82f6"
        />
        <KPICard
          title="Cash & Bank Collection"
          value={`₹${Math.round(totalCollectedValue).toLocaleString('en-IN')}`}
          delta={{ value: collectionEfficiencyPct, isPositive: true, label: 'efficiency' }}
          icon={DollarSign}
          subtext={`${filteredVerifiedPayments.length} verified receipts`}
          accentColor="#059669"
        />
        {isBillingScoped ? (
          <KPICard
            title="Delivered, Not Yet Billed"
            value={`₹${Math.round(deliveredNotBilledSummary.totalValue).toLocaleString('en-IN')}`}
            delta={{
              value: `${deliveredNotBilledSummary.count} orders`,
              isPositive: deliveredNotBilledSummary.count === 0,
              label: 'unbilled',
            }}
            icon={Clock}
            subtext={deliveredNotBilledSummary.count > 0 ? 'Awaiting invoice generation' : 'All delivered orders billed'}
            accentColor="#f59e0b"
          />
        ) : (
          <KPICard
            title="Claims Portfolio"
            value={`₹${Math.round(scopedClaimsSummary.totalVal).toLocaleString('en-IN')}`}
            delta={{ value: `${scopedClaimsSummary.openCount} open`, isPositive: scopedClaimsSummary.openCount === 0, label: 'claims' }}
            icon={ShieldAlert}
            subtext={`${scopedClaimsSummary.settledCount} settled`}
            accentColor="#f59e0b"
          />
        )}
        <KPICard
          title="Net Party Outstanding"
          value={`₹${Math.round(totalOutstandingValue).toLocaleString('en-IN')}`}
          delta={{
            value: `${overLimitParties.length} over-limit`,
            isPositive: overLimitParties.length === 0,
            label: 'parties',
          }}
          icon={AlertTriangle}
          subtext={`${partyCreditRecords.length} active parties`}
          accentColor="#e11d48"
        />
      </div>

      {/* REPORT 1: SALES VS. COLLECTION TREND */}
      {activeReportTab === 'SALES_VS_COLLECTION' && (
        <div className="space-y-4">
          <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                  <TrendingUp size={16} className="text-brand-fg" />
                  Sales vs. Collection Trend ({trendGranularity === 'DAILY' ? 'Daily' : 'Weekly'})
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-border overflow-hidden bg-muted">
                  {(['DAILY', 'WEEKLY'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => {
                        setTrendGranularity(g);
                        setHoveredTrendIdx(null);
                      }}
                      className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        trendGranularity === g ? 'bg-brand-solid text-white' : 'text-fg-muted hover:text-fg'
                      }`}
                    >
                      {g === 'DAILY' ? 'Daily' : 'Weekly'}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={handleExportSalesCsv} className={THEME_CLASSES.buttonSecondary}>
                  <Download size={14} /> Export CSV
                </button>
              </div>
            </div>

            {/* Interactive SVG Chart */}
            <div className="relative w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="w-full min-w-[560px] h-[220px] select-none"
                onMouseLeave={() => setHoveredTrendIdx(null)}
              >
                {yTicks.map((t, i) => (
                  <g key={i}>
                    <line
                      x1={padL}
                      y1={t.y}
                      x2={chartW - padR}
                      y2={t.y}
                      stroke="var(--color-border)"
                      strokeWidth={i === 0 ? 1 : 0.75}
                      strokeDasharray={i === 0 ? undefined : '3 3'}
                    />
                    <text x={padL - 8} y={t.y + 3.5} textAnchor="end" fill="var(--color-fg-subtle)" fontSize={10} className="font-mono">
                      {formatCompactINR(t.val)}
                    </text>
                  </g>
                ))}
                {trendData.rows.map((r, i) => {
                  const cx = padL + slotW * i + slotW / 2;
                  const bh = Math.max(0, (r.sales / trendData.niceMax) * plotH);
                  const by = padT + plotH - bh;
                  const active = hoveredTrendIdx === i;
                  return (
                    <g key={r.key}>
                      {active && <rect x={padL + slotW * i} y={padT} width={slotW} height={plotH} fill="var(--color-muted)" opacity={0.75} />}
                      <rect
                        x={cx - barW / 2}
                        y={by}
                        width={barW}
                        height={bh}
                        rx={3}
                        fill="var(--color-brand-solid)"
                        opacity={hoveredTrendIdx === null || active ? 0.88 : 0.4}
                      />
                      {(i % xStep === 0 || i === trendData.rows.length - 1) && (
                        <text x={cx} y={chartH - 12} textAnchor="middle" fill="var(--color-fg-subtle)" fontSize={10}>
                          {r.label}
                        </text>
                      )}
                    </g>
                  );
                })}
                <polyline fill="none" stroke="var(--color-success-solid)" strokeWidth={2.5} strokeLinejoin="round" points={trendPoints} />
                {trendData.rows.map((r, i) => {
                  const cx = padL + slotW * i + slotW / 2;
                  const cy = padT + plotH - (r.collected / trendData.niceMax) * plotH;
                  const active = hoveredTrendIdx === i;
                  return (
                    <g key={`h_${r.key}`} onMouseEnter={() => setHoveredTrendIdx(i)} className="cursor-pointer">
                      <circle cx={cx} cy={cy} r={active ? 5 : r.collected > 0 ? 3 : 2} fill="var(--color-surface)" stroke="var(--color-success-solid)" strokeWidth={2} />
                      <rect x={padL + slotW * i} y={padT} width={slotW} height={plotH + 16} fill="transparent" />
                    </g>
                  );
                })}
              </svg>

              {hoveredPoint && hoveredTrendIdx !== null && (
                <div
                  className="pointer-events-none absolute top-2 bg-elevated border border-border-strong rounded-lg px-3 py-2 shadow-[var(--shadow-modal)] text-[11px] space-y-1 z-10 min-w-[175px]"
                  style={{
                    left: hoveredTrendIdx > trendData.rows.length * 0.65 ? 'auto' : `calc(${Math.min(72, (hoveredTrendIdx / Math.max(1, trendData.rows.length)) * 100)}% + 16px)`,
                    right: hoveredTrendIdx > trendData.rows.length * 0.65 ? '16px' : 'auto',
                  }}
                >
                  <div className="font-bold text-fg-emphasized border-b border-border pb-1">{hoveredPoint.label}</div>
                  <div className="flex justify-between gap-4 font-mono tabular-nums">
                    <span className="text-fg-muted">Sales</span>
                    <span className="font-semibold text-brand-fg">₹{Math.round(hoveredPoint.sales).toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between gap-4 font-mono tabular-nums">
                    <span className="text-fg-muted">Collected</span>
                    <span className="font-semibold text-success-fg">₹{Math.round(hoveredPoint.collected).toLocaleString('en-IN')}</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Company-Wise Sales Cards */}
          <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <Building size={16} className="text-brand-fg" />
                Company-Wise Sales Breakdown ({companyWiseSales.length} Principals)
              </h2>
              <span className="text-[11px] font-mono tabular-nums text-fg-muted">
                Reconciled Total: ₹{totalSalesValue.toLocaleString('en-IN')} ({totalUnitsSold.toLocaleString('en-IN')} units)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              {companyWiseSales.map(({ company, salesValue, units, orderCount }) => {
                const sharePct = totalSalesValue > 0 ? ((salesValue / totalSalesValue) * 100).toFixed(1) : '0.0';
                return (
                  <div key={company.id} className="p-4 bg-muted border border-border rounded-xl space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <CompanyLogo logoUrl={company.logo_url} name={company.name} code={company.code} size="md" />
                        <div className="min-w-0">
                          <div className="font-bold text-fg-emphasized truncate">{company.name}</div>
                          <div className="text-[10px] text-fg-muted font-mono">{company.code}</div>
                        </div>
                      </div>
                      <span className={THEME_CLASSES.badgeInfo}>{orderCount} Orders</span>
                    </div>
                    <div className="pt-2 border-t border-border flex items-baseline justify-between">
                      <div>
                        <div className="text-[10px] text-fg-muted">Reconciled Sales</div>
                        <div className="text-lg font-bold text-fg-emphasized font-mono tabular-nums">
                          ₹{salesValue.toLocaleString('en-IN')}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] text-fg-muted">{units.toLocaleString('en-IN')} units</div>
                        <div className="text-[11px] text-success-fg font-semibold tabular-nums">{sharePct}% share</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* REPORT 2: CLOSING STOCK & INVENTORY VALUATION (DEPOT-WISE) */}
      {activeReportTab === 'INVENTORY_VALUATION' && (
        <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <FileSpreadsheet size={16} className="text-success-fg" />
                Closing Stock &amp; Inventory Valuation ({globalDepotFilter === 'ALL' ? 'All Depots' : dispatchPoints.find((d) => d.id === globalDepotFilter)?.name || 'Selected Depot'})
              </h2>
            </div>
            <button type="button" onClick={handleExportInventoryCsv} className={THEME_CLASSES.buttonSecondary}>
              <Download size={14} /> Export CSV
            </button>
          </div>

          <div className="p-3 bg-muted border border-border rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-fg-muted font-medium">Valuation Basis:</span>
              <select
                value={valuationBasis}
                onChange={(e) => setValuationBasis(e.target.value as ValuationBasis)}
                className={THEME_CLASSES.select}
              >
                {Object.entries(VALUATION_BASIS_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
            </div>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
              <input
                type="text"
                value={invSearch}
                onChange={(e) => setInvSearch(e.target.value)}
                placeholder="Search SKU or company..."
                className={`${THEME_CLASSES.input} pl-8 w-56`}
              />
            </div>
          </div>

          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-2.5 px-4">SKU Code &amp; Name</th>
                    <th className="py-2.5 px-3">Company</th>
                    <th className="py-2.5 px-3 text-right">{VALUATION_BASIS_LABELS[valuationBasis]}</th>
                    <th className="py-2.5 px-3 text-right">Purchase Inward</th>
                    <th className="py-2.5 px-3 text-right">Sales Dispatch</th>
                    <th className="py-2.5 px-3 text-right">Transfer In / Out</th>
                    <th className="py-2.5 px-3 text-right">Closing Qty</th>
                    <th className="py-2.5 px-4 text-right">Stock Value (₹)</th>
                  </tr>
                </thead>
                <tbody className="text-fg">
                  {inventoryRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-fg-muted">No sellable SKUs match your current filters.</td>
                    </tr>
                  ) : (
                    inventoryRows.map((row) => (
                      <tr key={row.sku.id} className={THEME_CLASSES.tableRow}>
                        <td className="py-2.5 px-4 font-semibold text-fg-emphasized">
                          {row.sku.name}
                          <div className="text-[10px] text-fg-subtle font-mono font-normal">{row.sku.code}</div>
                        </td>
                        <td className="py-2.5 px-3 text-fg-muted">{row.companyName}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-muted">
                          ₹{(Number(row.unitPrice) || 0).toLocaleString('en-IN')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-success-fg">
                          +{row.purchaseInward.toLocaleString('en-IN')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-destructive-fg">
                          -{row.salesDispatch.toLocaleString('en-IN')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-info-fg">
                          +{row.transferIn.toLocaleString('en-IN')} / -{row.transferOut.toLocaleString('en-IN')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-fg-emphasized">
                          {row.closingBalance.toLocaleString('en-IN')}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-success-fg font-bold">
                          ₹{Math.round(row.stockValue).toLocaleString('en-IN')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {inventoryRows.length > 0 && (
                  <tfoot>
                    <tr className="bg-muted border-t-2 border-border font-bold text-xs">
                      <td colSpan={3} className="py-3 px-4 text-fg-emphasized">
                        Total ({inventoryRows.length} Sellable SKUs)
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-success-fg">
                        +{inventoryRows.reduce((s, r) => s + r.purchaseInward, 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-destructive-fg">
                        -{inventoryRows.reduce((s, r) => s + r.salesDispatch, 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-info-fg">
                        +{inventoryRows.reduce((s, r) => s + r.transferIn, 0).toLocaleString('en-IN')} / -{inventoryRows.reduce((s, r) => s + r.transferOut, 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-fg-emphasized">
                        {inventoryRows.reduce((s, r) => s + r.closingBalance, 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-success-fg text-sm">
                        ₹{Math.round(inventoryRows.reduce((s, r) => s + r.stockValue, 0)).toLocaleString('en-IN')}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}

      {/* REPORT 3: TOP 10 / ALL SKUs & SLOW / NON-MOVING INVENTORY */}
      {activeReportTab === 'SKU_PERFORMANCE' && (
        <SkuPerformanceTab
          filteredOrders={filteredOrders}
          allActiveOrders={allNonCancelledOrders}
          skus={skus}
          companies={companies}
          dispatchPoints={dispatchPoints}
          stockLedger={stockLedger}
          companyFilter={globalCompanyFilter}
          depotFilter={globalDepotFilter}
        />
      )}

      {/* REPORT 4: CHANNEL & PARTY-TYPE PERFORMANCE */}
      {activeReportTab === 'CHANNEL_PERFORMANCE' && (() => {
        const visibleChannels = showEmptyChannels
          ? channelBreakdown
          : channelBreakdown.filter((c) => c.count > 0 || c.liability !== 0);
        return (
          <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                  <PieChart size={16} className="text-brand-fg" />
                  Channel &amp; Party-Type Performance
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs text-fg-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showEmptyChannels}
                    onChange={(e) => setShowEmptyChannels(e.target.checked)}
                    className="rounded border-border"
                  />
                  Show 0-order channels
                </label>
                <button type="button" onClick={handleExportChannelCsv} className={THEME_CLASSES.buttonSecondary}>
                  <Download size={14} /> Export CSV
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {visibleChannels.length === 0 ? (
                <div className="col-span-full py-8 text-center text-fg-muted">
                  No active channel orders match the current filters.
                </div>
              ) : (
                visibleChannels.map((ch) => (
                  <div key={ch.channel} className="p-4 bg-muted border border-border rounded-xl space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-fg-emphasized flex items-center gap-2">
                        <span className={`w-2.5 h-2.5 rounded-sm ${ch.colorClass}`} />
                        {ch.label}
                      </span>
                      <span className={THEME_CLASSES.badgeInfo}>{ch.count} Orders</span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <div className="text-lg font-bold text-fg-emphasized font-mono tabular-nums">
                        ₹{ch.value.toLocaleString('en-IN')}
                      </div>
                      <div className="text-xs font-mono font-semibold text-success-fg tabular-nums">
                        {ch.sharePct.toFixed(1)}% share
                      </div>
                    </div>
                    <div className="w-full h-2 bg-surface rounded-full overflow-hidden border border-border">
                      <div
                        className={`h-full rounded-full ${ch.colorClass}`}
                        style={{ width: `${Math.min(100, ch.value > 0 ? Math.max(2, ch.sharePct) : 0)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between pt-1 border-t border-border text-[11px] font-mono tabular-nums text-fg-muted">
                      <span>Credit Used: ₹{Math.round(ch.liability).toLocaleString('en-IN')} / ₹{Math.round(ch.creditLimit).toLocaleString('en-IN')}</span>
                      <span className={ch.creditUtilPct > 100 ? 'text-destructive-fg font-bold' : ch.creditUtilPct > 80 ? 'text-warning-fg font-semibold' : 'text-success-fg'}>
                        {ch.creditUtilPct.toFixed(0)}% used
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        );
      })()}

      {/* REPORT 5: PARTY-WISE CREDIT HEALTH & OUTSTANDING LEDGER */}
      {activeReportTab === 'OUTSTANDING_CREDIT' && (
        <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <AlertTriangle size={16} className="text-destructive-fg" />
                Party-Wise Credit Health &amp; Outstanding Ledger
              </h2>
            </div>
            <button type="button" onClick={handleExportCreditCsv} className={THEME_CLASSES.buttonSecondary}>
              <Download size={14} /> Export CSV
            </button>
          </div>

          {/* Filters */}
          <div className="p-3 bg-muted border border-border rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {([
                { id: 'ALL', label: 'All Parties' },
                { id: 'CFS', label: 'CFS Partners' },
                { id: 'DISTRIBUTOR', label: 'Distributors' },
                { id: 'RETAILER', label: 'Retailers' },
              ] as const).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setCreditPartyFilter(t.id)}
                  className={`px-2.5 py-1 rounded-lg font-semibold border cursor-pointer ${
                    creditPartyFilter === t.id
                      ? 'bg-brand-solid text-white border-brand-solid'
                      : 'bg-surface text-fg-muted border-border hover:text-fg'
                  }`}
                >
                  {t.label}
                </button>
              ))}
              <label className="inline-flex items-center gap-1.5 ml-2 text-fg-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={creditOverLimitOnly}
                  onChange={(e) => setCreditOverLimitOnly(e.target.checked)}
                  className="rounded border-border"
                />
                Over-Limit Only ({overLimitParties.length})
              </label>
            </div>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
              <input
                type="text"
                value={creditSearch}
                onChange={(e) => setCreditSearch(e.target.value)}
                placeholder="Search party, code, area..."
                className={`${THEME_CLASSES.input} pl-8 w-56`}
              />
            </div>
          </div>

          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-2.5 px-4">Party Name &amp; Code</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Territory / Contact</th>
                    <th className="py-2.5 px-4 text-right">Credit Limit (₹)</th>
                    <th className="py-2.5 px-4 text-right">Verified Payments (₹)</th>
                    <th className="py-2.5 px-4 text-right">Net Liability / Advance (₹)</th>
                    <th className="py-2.5 px-4 text-center">Credit Health</th>
                  </tr>
                </thead>
                <tbody className="text-fg">
                  {filteredCreditRecords.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-fg-muted">
                        No credit parties match your current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredCreditRecords.map((party) => {
                      const isAdvance = party.total_liability < 0;
                      const health = getPartyHealthStatus(party);

                      return (
                        <tr key={`${party.partyKind}_${party.id}`} className={THEME_CLASSES.tableRow}>
                          <td className="py-2.5 px-4 font-semibold text-fg-emphasized">
                            {party.name}
                            <div className="text-[10px] text-fg-subtle font-mono font-normal">{party.code}</div>
                          </td>
                          <td className="py-2.5 px-4">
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
                          <td className="py-2.5 px-4 text-fg-muted">
                            {party.routeOrLocation}
                            {party.mobileOrPhone && (
                              <div className="text-[10px] font-mono text-fg-subtle">{party.mobileOrPhone}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-fg-muted">
                            ₹{party.credit_limit.toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-success-fg">
                            ₹{party.verified_payments_total.toLocaleString('en-IN')}
                          </td>
                          <td
                            className={`py-2.5 px-4 text-right font-mono tabular-nums font-bold ${
                              isAdvance
                                ? 'text-success-fg'
                                : health === 'OVER_LIMIT'
                                  ? 'text-destructive-fg'
                                  : health === 'NEAR_LIMIT'
                                    ? 'text-warning-fg'
                                    : 'text-fg-emphasized'
                            }`}
                          >
                            {isAdvance
                              ? `₹${Math.abs(party.total_liability).toLocaleString('en-IN')} Adv Cr`
                              : `₹${party.total_liability.toLocaleString('en-IN')}`}
                          </td>
                          <td className="py-2.5 px-4 text-center">
                            {health === 'OVER_LIMIT' ? (
                              <span className={THEME_CLASSES.badgeAlert}>
                                <AlertTriangle size={10} /> Over-Limit
                              </span>
                            ) : health === 'NEAR_LIMIT' ? (
                              <span className={THEME_CLASSES.badgePending}>Near Limit</span>
                            ) : (
                              <span className={THEME_CLASSES.badgeSuccess}>Healthy</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {filteredCreditRecords.length > 0 && (
                  <tfoot>
                    <tr className="bg-muted border-t-2 border-border font-bold text-xs">
                      <td colSpan={3} className="py-3 px-4 text-fg-emphasized">
                        Filtered Total ({filteredCreditRecords.length} Parties)
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-fg">
                        ₹{filteredCreditRecords.reduce((s, p) => s + (p.credit_limit || 0), 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-success-fg">
                        ₹{filteredCreditRecords.reduce((s, p) => s + (p.verified_payments_total || 0), 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-destructive-fg text-sm">
                        ₹{Math.round(filteredCreditRecords.reduce((s, p) => s + (p.total_liability || 0), 0)).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-4 text-center text-fg-muted font-normal">
                        {filteredCreditRecords.filter(isPartyOverLimit).length} over-limit
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}

      {/* REPORT 6: CLAIMS & SCHEME RECOVERY AGING */}
      {activeReportTab === 'CLAIMS_AGING' && (
        <ClaimsAgingTab claims={claims} companies={companies} companyFilter={globalCompanyFilter} />
      )}

      {/* REPORT 7: RETURNABLE CRATE REGISTER (5 DEPOTS & MARKET CUSTODY) */}
      {activeReportTab === 'CRATE_REGISTER' && (
        <ReturnableCrateRegisterTab
          dispatchPoints={dispatchPoints}
          returnableAssetLedger={returnableAssetLedger}
          retailers={retailers}
          users={users}
          distributors={distributors}
          depotFilter={globalDepotFilter}
        />
      )}

      {/* REPORT 8: DISPATCH BATCH HISTORY */}
      {activeReportTab === 'DISPATCH_BATCH_HISTORY' && (() => {
        const companyScopedOrders = orders.filter((ord) => {
          if (
            globalDepotFilter !== 'ALL' &&
            !doesOrderBelongToDispatchPoint(ord, globalDepotFilter, companies, skus, dispatchPoints)
          ) {
            return false;
          }
          if (globalCompanyFilter !== 'ALL') {
            const matchesComp =
              ord.company_id === globalCompanyFilter ||
              (ord.company_ids || []).includes(globalCompanyFilter) ||
              (ord.lines || []).some((l) => getEffectiveLineCompanyId(l, ord, skus) === globalCompanyFilter);
            if (!matchesComp) return false;
          }
          return true;
        });

        const allBatches = buildDispatchBatchHistorySummaries(companyScopedOrders, dispatchPoints, companies, skus);
        const globalBounds = getDateRangeBounds(dateRangePreset, todayIST);
        const effectiveFrom = batchFromDate || globalBounds.from || '';
        const effectiveTo = batchToDate || globalBounds.to || '';

        const filteredBatches = allBatches.filter((b) => {
          if (effectiveFrom && b.dispatchDate < effectiveFrom) return false;
          if (effectiveTo && b.dispatchDate > effectiveTo) return false;
          if (batchStatusFilter !== 'ALL' && b.status !== batchStatusFilter) return false;
          return true;
        });

        const totalBatchOrders = filteredBatches.reduce((s, b) => s + b.totalOrders, 0);
        const totalDispatched = filteredBatches.reduce((s, b) => s + b.dispatchedCount, 0);
        const totalPending = filteredBatches.reduce((s, b) => s + b.pendingCount, 0);
        const totalBatchUnits = filteredBatches.reduce((s, b) => s + b.totalUnits, 0);
        const totalBatchValue = Math.round(filteredBatches.reduce((s, b) => s + b.totalValue, 0) * 100) / 100;

        const handleExportBatchHistoryCsv = () => {
          const rows: Array<Array<string | number>> = filteredBatches.map((b) => [
            formatISTDateOnly(b.dispatchDate),
            b.batchId,
            `${b.dispatchPointName} (${b.dispatchPointCode})`,
            b.companyNames.join('; '),
            b.partyNames.join('; '),
            b.totalOrders,
            b.dispatchedCount,
            b.pendingCount,
            b.invoicedCount,
            b.totalUnits,
            b.totalValue,
            b.status,
          ]);
          rows.push([
            'TOTAL',
            `${filteredBatches.length} batches`,
            '',
            '',
            '',
            totalBatchOrders,
            totalDispatched,
            totalPending,
            filteredBatches.reduce((s, b) => s + b.invoicedCount, 0),
            totalBatchUnits,
            totalBatchValue,
            '',
          ]);
          downloadCsvFile(
            `Dispatch_Batch_History_${getISTDateString()}.csv`,
            [
              'Dispatch Date (IST)',
              'Batch ID',
              'Dispatch Point',
              'Principal Companies',
              'Parties',
              'Total Orders',
              'Dispatched Orders',
              'Pending Orders',
              'Invoiced Orders',
              'Total Units',
              'Total Value (INR)',
              'Batch Status',
            ],
            rows
          );
        };

        return (
          <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                  <Truck size={16} className="text-info-fg" />
                  Daily Dispatch Batch History &amp; Fulfillment Audit
                </h2>
              </div>
              <button
                type="button"
                onClick={handleExportBatchHistoryCsv}
                disabled={filteredBatches.length === 0}
                className={THEME_CLASSES.buttonSecondary}
              >
                <Download size={14} /> Export CSV
              </button>
            </div>

            {/* Batch Local Filters */}
            <div className="p-3 bg-muted border border-border rounded-xl flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-1.5">
                <Calendar size={13} className="text-info-fg" />
                <span className="text-fg-muted">From:</span>
                <input
                  type="date"
                  value={batchFromDate}
                  onChange={(e) => setBatchFromDate(e.target.value)}
                  className={`${THEME_CLASSES.input} font-mono`}
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-fg-muted">To:</span>
                <input
                  type="date"
                  value={batchToDate}
                  onChange={(e) => setBatchToDate(e.target.value)}
                  className={`${THEME_CLASSES.input} font-mono`}
                />
              </div>
              <select
                value={batchStatusFilter}
                onChange={(e) => setBatchStatusFilter(e.target.value as any)}
                className={THEME_CLASSES.select}
              >
                <option value="ALL">All Batch Statuses</option>
                <option value="QUEUED">Queued (Un-dispatched)</option>
                <option value="PARTIAL">Partially Dispatched</option>
                <option value="FINALIZED">Finalized (100% Dispatched)</option>
              </select>
              {(batchFromDate || batchToDate || batchStatusFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setBatchFromDate('');
                    setBatchToDate('');
                    setBatchStatusFilter('ALL');
                  }}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Clear Local Filters
                </button>
              )}
            </div>

            {/* Summary Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
              <div className="p-3 bg-muted border border-border rounded-xl">
                <div className="text-[10px] text-fg-muted font-sans">Filtered Batches</div>
                <div className="text-lg font-bold text-fg-emphasized tabular-nums mt-0.5">{filteredBatches.length}</div>
              </div>
              <div className="p-3 bg-muted border border-border rounded-xl">
                <div className="text-[10px] text-fg-muted font-sans">Dispatched / Total Orders</div>
                <div className="text-lg font-bold text-success-fg tabular-nums mt-0.5">
                  {totalDispatched} / {totalBatchOrders}
                </div>
              </div>
              <div className="p-3 bg-muted border border-border rounded-xl">
                <div className="text-[10px] text-fg-muted font-sans">Pending Un-dispatched</div>
                <div className="text-lg font-bold text-warning-fg tabular-nums mt-0.5">{totalPending}</div>
              </div>
              <div className="p-3 bg-muted border border-border rounded-xl">
                <div className="text-[10px] text-fg-muted font-sans">Total Batch Value</div>
                <div className="text-lg font-bold text-info-fg tabular-nums mt-0.5">
                  ₹{totalBatchValue.toLocaleString('en-IN')}
                </div>
              </div>
            </div>

            {/* Batch Table */}
            <div className={THEME_CLASSES.tableWrapper}>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className={THEME_CLASSES.tableHeadRow}>
                      <th className="py-2.5 px-3">Dispatch Date (IST)</th>
                      <th className="py-2.5 px-3">Dispatch Point</th>
                      <th className="py-2.5 px-3">Companies</th>
                      <th className="py-2.5 px-3 text-right">Orders</th>
                      <th className="py-2.5 px-3 text-right">Dispatched</th>
                      <th className="py-2.5 px-3 text-right">Units</th>
                      <th className="py-2.5 px-3 text-right">Value (₹)</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                      <th className="py-2.5 px-3 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="text-fg">
                    {filteredBatches.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-fg-subtle">
                          No dispatch batches match the current filters.
                        </td>
                      </tr>
                    ) : (
                      filteredBatches.map((batch) => {
                        const rowKey = `${batch.dispatchDate}__${batch.dispatchPointId}`;
                        const isExpanded = expandedBatchKey === rowKey;
                        return (
                          <React.Fragment key={rowKey}>
                            <tr className={THEME_CLASSES.tableRow}>
                              <td className="py-2.5 px-3 font-mono font-bold text-info-fg whitespace-nowrap">
                                {formatISTDateOnly(batch.dispatchDate)}
                                <div className="text-[10px] text-fg-subtle font-normal">{batch.batchId}</div>
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-fg-emphasized">
                                {batch.dispatchPointId === UNMAPPED_DISPATCH_POINT_ID ? (
                                  <span className={THEME_CLASSES.badgePending}>{batch.dispatchPointName}</span>
                                ) : (
                                  <>
                                    {batch.dispatchPointName}{' '}
                                    <span className="font-mono text-[10px] text-brand-fg">({batch.dispatchPointCode})</span>
                                  </>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-fg-muted max-w-xs truncate">
                                {batch.companyNames.length > 0 ? batch.companyNames.join(', ') : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">{batch.totalOrders}</td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                <span className="text-success-fg font-bold">{batch.dispatchedCount}</span>
                                {batch.pendingCount > 0 && (
                                  <span className="text-warning-fg"> ({batch.pendingCount} pend)</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums">{batch.totalUnits.toLocaleString('en-IN')}</td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-success-fg">
                                ₹{batch.totalValue.toLocaleString('en-IN')}
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <span className={getStatusBadgeClasses(batch.status)}>
                                  {batch.status === 'FINALIZED' && <CheckCircle2 size={10} />}
                                  {batch.status === 'QUEUED' && <Clock size={10} />}
                                  {batch.status}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => setExpandedBatchKey(isExpanded ? null : rowKey)}
                                  className={THEME_CLASSES.buttonSecondary}
                                >
                                  {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                  {isExpanded ? 'Hide' : 'Orders'}
                                </button>
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr className="bg-muted/70">
                                <td colSpan={9} className="p-3">
                                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                                    {batch.orders.map((ord) => (
                                      <div
                                        key={ord.id}
                                        className="p-2.5 rounded-lg bg-surface border border-border flex items-center justify-between gap-2 text-[11px]"
                                      >
                                        <div className="min-w-0">
                                          <div className="font-mono font-bold text-info-fg flex items-center gap-1.5">
                                            {ord.order_number}
                                            <span className={THEME_CLASSES.badgeNeutral}>
                                              {ord.fulfillment_source === 'DEPOT_STOCK' ? 'DEPOT' : 'PO'}
                                            </span>
                                          </div>
                                          <div className="text-fg-emphasized font-semibold truncate">{ord.retailer_name_raw}</div>
                                          <div className="text-[10px] text-fg-muted font-mono">
                                            Batch: {formatISTDateOnly(getOrderEffectiveDispatchDate(ord))}
                                            {ord.dispatched_at ? ` · Dispatched: ${formatISTDateTime(ord.dispatched_at)}` : ''}
                                          </div>
                                        </div>
                                        <div className="text-right font-mono tabular-nums shrink-0">
                                          <div className="font-bold text-success-fg">
                                            ₹{(ord.total_amount || 0).toLocaleString('en-IN')}
                                          </div>
                                          <span
                                            className={`text-[10px] font-bold ${
                                              isOrderAlreadyDispatched(ord) ? 'text-success-fg' : 'text-warning-fg'
                                            }`}
                                          >
                                            {ord.status}
                                          </span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                  {filteredBatches.length > 0 && (
                    <tfoot>
                      <tr className="bg-muted border-t-2 border-border font-bold text-xs">
                        <td colSpan={3} className="py-3 px-3 text-fg-emphasized">
                          Total ({filteredBatches.length} Batches)
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{totalBatchOrders}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-success-fg">
                          {totalDispatched} <span className="text-warning-fg font-normal">({totalPending} pend)</span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{totalBatchUnits.toLocaleString('en-IN')}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-success-fg text-sm">
                          ₹{totalBatchValue.toLocaleString('en-IN')}
                        </td>
                        <td colSpan={2} />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {activeReportTab === 'VARIANCE_AUDIT' && (
        <StockDeliveryVarianceAudit />
      )}

      {activeReportTab === 'COLLECTIONS_WITH_LEDGER' && (
        <DailyCollectionsWithDueTab
          payments={payments}
          users={users}
          distributors={distributors}
          retailers={retailers}
          orders={orders}
          invoices={invoices}
          salesRepRemittanceLedger={salesRepRemittanceLedger}
          partyCreditRecords={partyCreditRecords}
          defaultCreditLimit={activeTenantSettings?.credit_limit_default}
        />
      )}

      {activeReportTab === 'DAILY_USER_ACTIVITY' && (
        <DailyUserActivityTab
          users={users}
          distributors={distributors}
          retailers={retailers}
          orders={orders}
          invoices={invoices}
          payments={payments}
          salesRepRemittanceLedger={salesRepRemittanceLedger}
          partyCreditRecords={partyCreditRecords}
          defaultCreditLimit={activeTenantSettings?.credit_limit_default}
          isBillingScoped={isBillingScoped}
        />
      )}

      {activeReportTab === 'BILL_WISE_AGEING' && (
        <BillWiseOutstandingAgeingTab
          invoices={invoices.filter((inv) => {
            if (globalCompanyFilter !== 'ALL' && inv.company_id !== globalCompanyFilter) return false;
            if (globalDepotFilter !== 'ALL' && inv.dispatch_point_id !== globalDepotFilter) return false;
            return true;
          })}
          retailers={retailers}
          distributors={distributors}
          users={users}
          dispatchPoints={dispatchPoints}
          defaultCreditDays={activeTenantSettings?.credit_days_threshold ?? 15}
        />
      )}

      {activeReportTab === 'DELIVERED_NOT_BILLED_AGEING' && (
        <DeliveredNotBilledAgeingTab
          orders={allNonCancelledOrders.filter((ord) => {
            if (
              globalDepotFilter !== 'ALL' &&
              !doesOrderBelongToDispatchPoint(ord, globalDepotFilter, companies, skus, dispatchPoints)
            ) {
              return false;
            }
            if (globalCompanyFilter !== 'ALL') {
              const hasLine = (ord.lines || []).some(
                (l) => getEffectiveLineCompanyId(l, ord, skus) === globalCompanyFilter
              );
              const matchesHeader =
                ord.company_id === globalCompanyFilter ||
                (ord.company_ids || []).includes(globalCompanyFilter);
              if (!hasLine && !matchesHeader) return false;
            }
            return true;
          })}
          invoices={invoices}
          dispatchPoints={dispatchPoints}
          companies={companies}
          skus={skus}
        />
      )}

      {activeReportTab === 'BE_BILLING_REGISTER' && (
        <BEBillingRegisterTab
          invoices={invoices.filter((inv) => {
            if (!isDateInPreset(inv.created_at || inv.invoice_date, dateRangePreset, todayIST)) return false;
            if (globalCompanyFilter !== 'ALL' && inv.company_id !== globalCompanyFilter) return false;
            if (globalDepotFilter !== 'ALL' && inv.dispatch_point_id !== globalDepotFilter) return false;
            return true;
          })}
          dispatchPoints={dispatchPoints}
        />
      )}

      {activeReportTab === 'DISCOUNT_CN_AUDIT' && (
        <DiscountCreditNoteVerificationAuditTab
          creditNoteRequests={creditNoteRequests.filter((req) =>
            isDateInPreset(req.requested_at || req.created_at, dateRangePreset, todayIST)
          )}
          orders={orders.filter((ord) => {
            if (!isDateInPreset(getOrderBookDateInput(ord), dateRangePreset, todayIST)) return false;
            if (
              globalDepotFilter !== 'ALL' &&
              !doesOrderBelongToDispatchPoint(ord, globalDepotFilter, companies, skus, dispatchPoints)
            ) {
              return false;
            }
            if (globalCompanyFilter !== 'ALL') {
              const hasLine = (ord.lines || []).some(
                (l) => getEffectiveLineCompanyId(l, ord, skus) === globalCompanyFilter
              );
              const matchesHeader =
                ord.company_id === globalCompanyFilter ||
                (ord.company_ids || []).includes(globalCompanyFilter);
              if (!hasLine && !matchesHeader) return false;
            }
            return true;
          })}
          users={rawUsers}
          currentUser={currentUser}
        />
      )}
    </div>
  );
};
