import React, { useState, useEffect, useMemo } from 'react';
import { useAppStore } from '../../data/store';
import { Order, OrderInvoicingType } from '../../types';
import {
  isOrderAssignedToBE,
  isOrderUnassignedToAnyBE,
  getOrderFinancialSummary,
  resolveEffectiveOrderSourceRole,
  resolveLineTaxRate,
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
} from '../../utils/stockAvailability';
import { KPICard } from '../common/KPICard';
import { CompanyLogo } from '../common/CompanyLogo';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import { resolveDisplayUserCode } from '../../utils/userCode';
import { BEDistributorOnboardingModal } from '../common/BEDistributorOnboardingModal';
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
  Wallet
} from 'lucide-react';

interface HomeViewProps {
  onNavigate: (module: string) => void;
  onOpenOnboarding: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({ onNavigate, onOpenOnboarding }) => {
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
    users = [],
    currentUser,
    updateOrderStatus,
    updateClaimStatus,
    addOrder,
    updateOrder,
    verifyAndApproveOrderByBilling,
  } = useAppStore();

  const [selectedOrderForReview, setSelectedOrderForReview] = useState<Order | null>(null);
  const [homeReviewInvoicingType, setHomeReviewInvoicingType] = useState<OrderInvoicingType>('REGISTERED_GST');
  const [homeReviewError, setHomeReviewError] = useState<string | null>(null);
  const [isBEOnboardOpen, setIsBEOnboardOpen] = useState(false);
  const [isBEPunchOpen, setIsBEPunchOpen] = useState(false);
  const [selectedBEClientId, setSelectedBEClientId] = useState<string | undefined>(undefined);
  const [homeBanner, setHomeBanner] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [triageTab, setTriageTab] = useState<'GRN' | 'EXCESS' | 'TRANSFER' | 'TYPO'>('GRN');
  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);

  // Strict access gate: Tenant Setup is restricted to Yash Sharma
  const isYashSharma = isOnboardingAuthorized(currentUser);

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

  // Common calculations
  const totalSalesValue = safeOrders.reduce((sum, o) => sum + (o.total_amount || 0), 0);
  const pendingOrders = safeOrders.filter(
    (o) =>
      o.status === 'PENDING_VERIFICATION' ||
      o.status === 'PUNCHED' ||
      o.status === 'FLAGGED' ||
      o.status === 'APPROVED'
  );
  const flaggedOrders = safeOrders.filter((o) => o.has_below_cost_lines);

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

  const totalInvoicedValue = safeInvoices.reduce((sum, i) => sum + (i.total_amount || 0), 0);
  const totalCollectedValue = safeInvoices.reduce((sum, i) => sum + (i.paid_amount || 0), 0);
  const totalOutstandingValue = partyCreditRecords.reduce((sum, p) => sum + (p.total_liability || 0), 0);

  const totalClaimsVal = safeClaims.reduce((s, c) => s + (c.claim_amount || 0), 0);
  const leakageFlaggedCount = safeClaims.filter((c) => c.is_leakage_flagged).length;

  const overLimitRetailers = partyCreditRecords.filter(
    (p) => p.fund_shortage > 0 || p.total_liability > p.credit_limit || p.total_liability > creditThreshold
  );

  const salesRepSummaries = useMemo(
    () =>
      buildSalesRepRemittanceSummaries({
        tenantId: activeTenant?.id || 'tenant_ms_enterprises',
        users,
        orders: safeOrders,
        payments,
        remittanceLedger: salesRepRemittanceLedger,
        companies,
        dispatchPoints,
      }),
    [activeTenant?.id, users, safeOrders, payments, salesRepRemittanceLedger, companies, dispatchPoints]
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
      }),
    [inwardReceipts, safeStockLedger, safeDispatchPoints, companies]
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

  const totalOperationalVariancesCount =
    inwardGrnVariances.length +
    excessDispatchAlerts.length +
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

  // ---------------------------------------------------------------------------
  // 1. ADMIN / SUB-ADMIN HOME (Cross-Module Overview)
  // ---------------------------------------------------------------------------
  if (activeRole === 'ADMIN' || activeRole === 'SUB_ADMIN') {
    return (
      <div className="space-y-6">
        {/* Header Banner */}
        <div className={`flex flex-wrap items-center justify-between gap-4 ${THEME_CLASSES.card} p-4`}>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-brand-fg uppercase tracking-wider mb-1">
              <Home size={16} /> Home — Cross-Module Enterprise Overview
            </div>
            <h1 className={THEME_CLASSES.heading1}>
              {activeTenant?.name || 'MS Enterprises'} Multi-Module Operations
            </h1>
            <p className={`${THEME_CLASSES.bodyMuted} mt-0.5`}>
              Live snapshot across Orders, Inventory, Billing, Credit, and Principal Claims.
            </p>
          </div>

          {isYashSharma && (
            <div className="flex items-center gap-2">
              <button
                onClick={onOpenOnboarding}
                className={THEME_CLASSES.buttonSecondary}
              >
                <Plus size={14} /> Tenant Setup
              </button>
            </div>
          )}
        </div>

        {/* Overview KPIs from all 5 modules */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <KPICard
            title="Orders & Sales"
            value={`₹${(totalSalesValue || 0).toLocaleString('en-IN')}`}
            delta={{ value: `${orders.length} orders`, isPositive: true, label: 'gross booked' }}
            icon={ShoppingCart}
            subtext="Across all channels"
            accentColor="#3b82f6"
          />
          <KPICard
            title="Inventory SKUs"
            value={skus.length}
            delta={{ value: 'Hard Gate', isPositive: true, label: 'stock ledger active' }}
            icon={Boxes}
            subtext="Tracked products"
            accentColor="#10b981"
          />
          <KPICard
            title="Billing Collections"
            value={`₹${(totalCollectedValue || 0).toLocaleString('en-IN')}`}
            delta={{ value: 'Auto-match', isPositive: true, label: 'receipts matched' }}
            icon={Receipt}
            subtext={`${invoices.length} total invoices`}
            accentColor="#a855f7"
          />
          <KPICard
            title="Credit Over-Limit"
            value={overLimitRetailers.length}
            delta={{ value: `₹${(totalOutstandingValue || 0).toLocaleString('en-IN')}`, isPositive: false, label: 'outstanding' }}
            icon={AlertTriangle}
            subtext="Stores exceeding threshold"
            accentColor="#f59e0b"
          />
          <KPICard
            title="Claims & Leakage"
            value={`₹${(totalClaimsVal || 0).toLocaleString('en-IN')}`}
            delta={{ value: `${leakageFlaggedCount} flagged`, isPositive: false, label: 'below cost' }}
            icon={FileCheck2}
            subtext="Principal recovery"
            accentColor="#ef4444"
          />
        </div>

        {/* Quick Nav Shortcut Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
          {[
            { label: 'Orders', icon: ShoppingCart, module: 'orders', color: 'text-info-fg', count: orders.length, roles: ['ADMIN', 'SUB_ADMIN', 'BILLING', 'ORDER_PUNCHER', 'COMMISSION_AGENT'] },
            { label: 'Inventory', icon: Boxes, module: 'inventory', color: 'text-success-fg', count: skus.length, roles: ['ADMIN', 'SUB_ADMIN', 'DISPATCHER'] },
            { label: 'Billing', icon: Receipt, module: 'billing', color: 'text-brand-fg', count: invoices.length, roles: ['ADMIN', 'SUB_ADMIN', 'BILLING', 'ACCOUNTANT'] },
            { label: 'Credit', icon: AlertTriangle, module: 'credit', color: 'text-warning-fg', count: overLimitRetailers.length, roles: ['ADMIN', 'SUB_ADMIN', 'ACCOUNTANT'] },
            { label: 'Claims', icon: FileCheck2, module: 'claims', color: 'text-destructive-fg', count: claims.length, roles: ['ADMIN', 'SUB_ADMIN'] },
          ]
            .filter((item) => item.roles.includes(activeRole))
            .map((item) => (
              <button
                key={item.module}
                onClick={() => onNavigate(item.module)}
                className="p-3 bg-surface hover:bg-muted border border-border rounded-xl flex items-center justify-between text-left transition-colors group cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <item.icon size={18} className={item.color} />
                  <div>
                    <div className="text-xs font-bold text-fg-emphasized group-hover:text-brand-fg">
                      {item.label}
                    </div>
                    <div className="text-[11px] text-fg-muted tabular-nums">{item.count} items</div>
                  </div>
                </div>
                <ChevronRight size={14} className="text-fg-subtle group-hover:text-fg" />
              </button>
            ))}
        </div>

        {/* Pending Discount & Credit Note Approvals Banner / Card */}
        <div
          className={`${THEME_CLASSES.card} p-4 space-y-3 ${
            pendingCreditNoteRequests.length > 0 ? 'border-warning-border' : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <ShieldCheck
                  size={16}
                  className={pendingCreditNoteRequests.length > 0 ? 'text-warning-fg' : 'text-success-fg'}
                />
                Pending Discount &amp; Credit Note Approvals ({pendingCreditNoteRequests.length})
              </h2>
              <p className="text-[11px] text-fg-muted mt-0.5">
                {pendingCreditNoteRequests.length > 0
                  ? `${pendingCreditNoteRequests.length} discount / Credit Note request(s) totaling ₹${pendingCreditNoteTotal.toLocaleString('en-IN')} awaiting Admin / Sub-Admin approval before posting to Party Ledger.`
                  : 'All Billing Executive discount and Credit Note requests have been reviewed.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('billing')}
                className={
                  pendingCreditNoteRequests.length > 0
                    ? `${THEME_CLASSES.buttonPrimary} px-3 py-1.5 text-xs`
                    : `${THEME_CLASSES.buttonSecondary} px-3 py-1.5 text-xs`
                }
              >
                Review &amp; Approve in Billing →
              </button>
            </div>
          </div>

          {pendingCreditNoteRequests.length > 0 && (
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
          )}
        </div>

        {/* Pending CFS Margin Payout Releases (Admin / Sub-Admin) */}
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

        {/* Operational Discrepancy Triage & Typo Corrections (Admin / Sub-Admin) */}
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
                Operational Discrepancy Triage &amp; Typo Corrections ({totalOperationalVariancesCount})
              </h2>
              <p className="text-[11px] text-fg-muted mt-0.5">
                Live monitoring across Principal Inward GRN variances, Excess Dispatch Allocations, Spoke-to-OFC-01 Closing Transfers, and Dispatcher Typo Correction Requests.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {pendingStockCorrections.length > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate('billing')}
                  className={`${THEME_CLASSES.buttonPrimary} px-3 py-1.5 text-xs`}
                >
                  Review {pendingStockCorrections.length} Typo Correction{pendingStockCorrections.length === 1 ? '' : 's'} →
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {(
              [
                { id: 'GRN', label: `Inward GRN Variances (${inwardGrnVariances.length})` },
                { id: 'EXCESS', label: `Excess Dispatch (${excessDispatchAlerts.length})` },
                { id: 'TRANSFER', label: `Closing Transfers (${closingTransferVariances.length})` },
                { id: 'TYPO', label: `Pending Typo Corrections (${pendingStockCorrections.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTriageTab(tab.id)}
                className={`px-3 py-1.5 rounded-xl font-semibold border transition-colors cursor-pointer ${
                  triageTab === tab.id
                    ? 'bg-brand-solid text-white border-brand-solid'
                    : 'bg-muted text-fg-muted border-border hover:text-fg'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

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
                No Dispatcher typo correction requests awaiting approval.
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

        {/* Company-Wise Sales Overview Cards */}
        {companyWiseSales.length > 0 && (
          <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <Building2 size={14} className="text-brand-fg" />
                Company-Wise Sales ({companyWiseSales.length} Principals)
              </h2>
              <button
                onClick={() => onNavigate('reports')}
                className="text-xs font-semibold text-brand-fg hover:underline cursor-pointer"
              >
                Full Analytics →
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {companyWiseSales.map(({ company, salesValue, orderCount }) => (
                <div
                  key={company.id}
                  className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CompanyLogo
                      logoUrl={company.logo_url}
                      name={company.name}
                      code={company.code}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-fg-emphasized truncate">{company.name}</div>
                      <div className="text-[10px] text-fg-muted font-mono">
                        {company.code} • {orderCount} orders
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono font-bold text-success-fg tabular-nums">
                      ₹{salesValue.toLocaleString('en-IN')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Actionable Exceptions & Recent Activity */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Recent Orders Needing Verification */}
          <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
            <div className="flex items-center justify-between pb-2 border-b border-border">
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <ShoppingCart size={14} className="text-info-fg" />
                Recent Orders ({pendingOrders.length} Pending Approval)
              </h2>
              <button
                onClick={() => onNavigate('orders')}
                className="text-xs font-semibold text-brand-fg hover:underline cursor-pointer"
              >
                View All →
              </button>
            </div>

            <div className="space-y-2">
              {orders.slice(0, 4).map((ord, idx) => (
                <div
                  key={`${ord.id || ord.order_number}_${idx}`}
                  className="p-2.5 bg-muted border border-border rounded-xl flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-mono font-bold text-fg-emphasized flex items-center gap-2">
                      {ord.order_number}
                      <span className={THEME_CLASSES.badgeNeutral}>
                        {ord.channel}
                      </span>
                    </div>
                    <div className="text-[11px] text-fg-muted mt-0.5 tabular-nums">
                      {ord.retailer_name_raw} | ₹{(ord.total_amount || 0).toLocaleString('en-IN')}
                    </div>
                  </div>

                  <span className={getStatusBadgeClasses(ord.status)}>
                    {ord.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Critical Risk & Leakage Flags */}
          <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
            <div className="flex items-center justify-between pb-2 border-b border-border">
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <ShieldAlert size={14} className="text-destructive-fg" />
                Critical Operational Alerts
              </h2>
              <button
                onClick={() => onNavigate('claims')}
                className="text-xs font-semibold text-destructive-fg hover:underline cursor-pointer"
              >
                Review Claims →
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl flex items-center justify-between">
                <div>
                  <div className="font-bold text-fg-emphasized">Below-Cost Margin Flags ({flaggedOrders.length})</div>
                  <div className="text-[11px] text-fg-muted">Selling price below landing price detected</div>
                </div>
                <button
                  onClick={() => onNavigate('claims')}
                  className={THEME_CLASSES.buttonDestructiveSolid}
                >
                  Fix Claims
                </button>
              </div>

              <div className="p-3 bg-warning-subtle border border-warning-border rounded-xl flex items-center justify-between">
                <div>
                  <div className="font-bold text-fg-emphasized">Over-Limit Retailers ({overLimitRetailers.length})</div>
                  <div className="text-[11px] text-fg-muted">Stores exceeding configured credit threshold</div>
                </div>
                <button
                  onClick={() => onNavigate('credit')}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Manage Credit
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Admin Exception Queue: Unassigned / Unmapped Orders */}
        {(() => {
          const unassignedOrders = safeOrders.filter(
            (o) => o.status !== 'CANCELLED' && isOrderUnassignedToAnyBE(o, users, distributors)
          );
          const activeBEs = users.filter((u) => u.role === 'BILLING' && u.is_active !== false);
          return (
            <div className={`${THEME_CLASSES.card} border-warning-border p-4 space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
                <div>
                  <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                    <AlertTriangle size={15} className="text-warning-fg" />
                    Unassigned BE Mapping Exception Queue ({unassignedOrders.length})
                  </h2>
                  <p className="text-[11px] text-fg-muted mt-0.5">
                    Orders without a mapped Billing Executive are isolated here instead of leaking to a default BE desk.
                  </p>
                </div>
                <button
                  onClick={() => onNavigate('billing')}
                  className="text-xs font-semibold text-warning-fg hover:underline cursor-pointer"
                >
                  Open BE Verification Console →
                </button>
              </div>

              {unassignedOrders.length === 0 ? (
                <div className="p-4 text-center text-xs text-fg-muted bg-muted rounded-xl border border-border">
                  All incoming orders are cleanly mapped to an active Billing Executive.
                </div>
              ) : (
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
              )}
            </div>
          );
        })()}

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
    const billingExecutives = users.filter((u) => u.role === 'BILLING');

    // Determine effective current Billing Executive:
    // Strictly scoped to the logged-in Billing Executive's profile
    const currentBEUser =
      (currentUser?.role === 'BILLING'
        ? currentUser
        : users.find((u) => u.id === currentUser?.id && u.role === 'BILLING')) ||
      billingExecutives.find((u) => u.role === 'BILLING') ||
      billingExecutives[0];

    const effectiveCurrentBEId = currentBEUser?.id || 'usr_billing_1';
    const currentBEName = currentBEUser?.name || 'Unassigned BE';

    // Commission Agents assigned to this Billing Executive
    const assignedCAs = users.filter(
      (u) => u.role === 'COMMISSION_AGENT' && u.billing_executive_id === effectiveCurrentBEId
    );

    // Filter orders to those taken by this BE's assigned raisers (CFS, SE, Distributors) or tagged to this BE
    const beQueueOrders = safeOrders.filter((o) =>
      isOrderAssignedToBE(o, effectiveCurrentBEId, users, distributors)
    );

    const postVerifiedStatuses = ['VERIFIED', 'VERIFIED_BY_BILLING', 'CONFIRMED', 'APPROVED', 'PO_GENERATED', 'PUNCHED_TO_PRINCIPAL', 'PRINCIPAL_DISPATCHED'];
    const pendingVerificationOrders = beQueueOrders.filter((o) => {
      const isVerified = postVerifiedStatuses.includes(o.status) || Boolean(o.verified_at);
      const isTerminated = ['CANCELLED', 'INVOICED', 'DISPATCHED', 'DELIVERED'].includes(o.status);
      return !isVerified && !isTerminated;
    });
    const readyToInvoiceOrders = beQueueOrders.filter(
      (o) => o.status === 'DELIVERED'
    );

    const directBEOrders = safeOrders.filter(
      (o) =>
        o.is_direct_be_order ||
        o.channel === 'DISTRIBUTOR' ||
        o.channel === 'INSTITUTIONAL' ||
        !o.commission_agent_id
    );

    // Invoices relevant to this BE's orders
    const beInvoices = safeInvoices.filter((inv) => {
      const relatedOrder = safeOrders.find((o) => o.id === inv.order_id);
      if (relatedOrder) {
        return isOrderAssignedToBE(relatedOrder, effectiveCurrentBEId, users, distributors);
      }
      return true;
    });
    const beInvoicedValue = beInvoices.reduce((sum, inv) => sum + (inv.total_amount || 0), 0);

    return (
      <div className="space-y-6">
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
        {/* Billing Executive Desk Header */}
        <div className={`flex flex-wrap items-center justify-between gap-4 ${THEME_CLASSES.card} p-4`}>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-brand-fg uppercase tracking-wider mb-1">
              <Home size={16} /> Home — Billing Work Queue
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className={THEME_CLASSES.heading1}>
                Billing Console & Accounting Sync
              </h1>
              <span className={THEME_CLASSES.badgeBrand}>
                <UserCheck size={12} />
                <span>Desk: {currentBEName}</span>
              </span>
            </div>

            {/* Assigned CAs */}
            <div className="text-xs text-fg-muted mt-1 flex flex-wrap items-center gap-1.5">
              <span className="text-fg-subtle font-semibold">Assigned Commission Agents ({assignedCAs.length}):</span>
              {assignedCAs.length > 0 ? (
                assignedCAs.map((ca) => (
                  <span
                    key={ca.id}
                    className={THEME_CLASSES.badgeNeutral}
                  >
                    {ca.name} ({resolveDisplayUserCode(ca)})
                  </span>
                ))
              ) : (
                <span className="text-warning-fg italic text-[11px]">No Field Agents currently assigned</span>
              )}
            </div>

            <p className="text-[11px] text-fg-muted mt-1">
              Showing strictly orders from your assigned Field Agents • Accounting Sync:{' '}
              <span className="text-success-fg font-semibold">{activeTenantSettings?.accounting_integration || 'ZOHO'}</span>
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setIsBEOnboardOpen(true)}
              className={THEME_CLASSES.buttonSecondary}
            >
              <Building2 size={14} className="text-brand-fg" />
              <span>Onboard Distributor/Institution</span>
            </button>
            <button
              onClick={() => {
                setSelectedBEClientId(undefined);
                setIsBEPunchOpen(true);
              }}
              className={THEME_CLASSES.buttonPrimary}
            >
              <ShoppingCart size={14} />
              <span>+ New Direct Order</span>
            </button>
            <button
              onClick={() => onNavigate('billing')}
              className={THEME_CLASSES.buttonSecondary}
            >
              Billing Ledger →
            </button>
          </div>
        </div>

        {/* Billing Task KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <KPICard
            title="My Orders Pending Verification"
            value={pendingVerificationOrders.length}
            delta={{ value: `${assignedCAs.length} CAs`, isPositive: true, label: 'in your queue' }}
            icon={Receipt}
            subtext="Assigned commission agent orders"
            accentColor="#9333ea"
          />
          <KPICard
            title="Invoices Raised Today"
            value={beInvoices.length}
            delta={{ value: `₹${(beInvoicedValue || 0).toLocaleString('en-IN')}`, isPositive: true, label: 'total value' }}
            icon={CheckCircle2}
            subtext="GST + Cash Non-GST"
            accentColor="#10b981"
          />
          <KPICard
            title="Accounting Sync Engine"
            value={activeTenantSettings?.accounting_integration || 'ZOHO'}
            delta={{ value: 'Connected', isPositive: true, label: 'real-time sync' }}
            icon={RefreshCw}
            subtext="Swappable per tenant"
          />
        </div>

        {/* Read-Only Sales Rep Pending Remittance & Targets Card (BE Visibility Only) */}
        {salesRepSummaries.length > 0 && (
          <div className={`${THEME_CLASSES.card} p-4 space-y-2.5`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-fg-emphasized">
                <Coins size={15} className="text-info-fg" />
                <span>Sales Rep Pending Remittance (Read-Only)</span>
                <span className={THEME_CLASSES.badgeNeutral}>
                  <Lock size={10} className="text-warning-fg" /> Accountant / Admin Verifies Remittances
                </span>
              </div>
              <span className="font-mono tabular-nums font-bold text-xs text-warning-fg">
                Total Pending: ₹{totalSalesRepPendingRemittance.toLocaleString('en-IN')}
              </span>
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
                      Picked: ₹{rep.totalDispatchedStockValue.toLocaleString('en-IN')}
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

        {/* Store Orders Pending Verification Queue */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <Receipt size={16} className="text-brand-fg" />
                Store Orders Pending Verification ({pendingVerificationOrders.length} Orders in Desk Queue)
              </h2>
              <p className="text-[11px] text-fg-muted mt-0.5">
                Orders taken by your assigned Commission Agents awaiting line-rate review & credit approval
              </p>
            </div>
            <button
              onClick={() => onNavigate('billing')}
              className="text-xs text-brand-fg hover:underline font-semibold cursor-pointer"
            >
              Verify All in Billing Queue →
            </button>
          </div>

          {pendingVerificationOrders.length === 0 ? (
            <div className="p-6 text-center text-fg-muted text-xs bg-muted rounded-xl border border-border space-y-1">
              <div className="font-semibold text-fg">All Clear — No Pending Orders in {currentBEName}&apos;s Queue</div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {pendingVerificationOrders.slice(0, 6).map((ord, idx) => {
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
                const raiserLabel =
                  raiserRole === 'SALES_EXECUTIVE'
                    ? 'Sales Rep'
                    : raiserRole === 'DISTRIBUTOR'
                      ? 'Distributor'
                      : raiserRole === 'BE_DIRECT'
                        ? 'Direct'
                        : 'CFS';

                return (
                  <div
                    key={`${ord.id || ord.order_number}_${idx}`}
                    className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="font-mono font-bold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                        <span>{ord.order_number}</span>
                        <span className={getStatusBadgeClasses(ord.status)}>
                          {ord.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-fg font-medium truncate">
                        {ord.retailer_name_raw} | <strong className="text-success-fg font-mono tabular-nums">₹{getOrderFinancialSummary(ord, safeSkus).totalAmountWithGst.toLocaleString('en-IN')}</strong>
                      </div>
                      <div className="text-[11px] text-brand-fg flex items-center gap-1.5">
                        <UserCheck size={11} className="shrink-0" />
                        <span className="truncate">
                          {raiserLabel}: <strong className="text-fg-emphasized">{raiserName}</strong>
                          {raiserUser ? (
                            <span className="ml-1 font-mono font-bold text-brand-fg">
                              ({resolveDisplayUserCode(raiserUser)})
                            </span>
                          ) : null}
                        </span>
                        {ord.beat_name && <span className="text-fg-subtle truncate">• {ord.beat_name}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => setSelectedOrderForReview(ord)}
                        className={THEME_CLASSES.buttonPrimary}
                        title="Inspect order line details and verify"
                      >
                        <Eye size={13} /> View
                      </button>
                      <button
                        onClick={() => onNavigate('billing')}
                        className={THEME_CLASSES.buttonSecondary}
                        title="Open Billing Ledger"
                      >
                        Edit/Bill
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Ready to Invoice Queue (Strictly DELIVERED orders) */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
            <Receipt size={16} className="text-brand-fg" />
            Ready to Invoice Queue — Delivered Orders ({readyToInvoiceOrders.length})
          </h2>

          {readyToInvoiceOrders.length === 0 ? (
            <div className="p-6 text-center text-fg-muted text-xs bg-muted rounded-xl border border-border">
              No delivered orders awaiting invoicing currently.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {readyToInvoiceOrders.map((ord, idx) => (
                <div
                  key={`${ord.id || ord.order_number}_${idx}`}
                  className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between gap-3"
                >
                  <div className="space-y-0.5">
                    <div className="font-mono font-bold text-fg-emphasized">{ord.order_number}</div>
                    <div className="text-[11px] text-fg-muted tabular-nums">
                      {ord.retailer_name_raw} | ₹{getOrderFinancialSummary(ord, safeSkus).totalAmountWithGst.toLocaleString('en-IN')}
                    </div>
                    <div className="text-[11px] text-fg-subtle">
                      {(() => {
                        const rRole = resolveEffectiveOrderSourceRole(ord, users, distributors);
                        const rUser = users.find(
                          (u) =>
                            u.id === ord.created_by_user_id ||
                            (rRole === 'COMMISSION_AGENT' && u.id === ord.commission_agent_id)
                        );
                        const rName =
                          ord.order_raiser_name ||
                          (rRole === 'COMMISSION_AGENT' ? ord.commission_agent_name : undefined) ||
                          rUser?.name ||
                          (rRole === 'SALES_EXECUTIVE' ? 'Sales Rep' : rRole === 'DISTRIBUTOR' ? 'Distributor' : 'CFS');
                        const rLabel =
                          rRole === 'SALES_EXECUTIVE'
                            ? 'Sales Rep'
                            : rRole === 'DISTRIBUTOR'
                              ? 'Distributor'
                              : rRole === 'BE_DIRECT'
                                ? 'Direct'
                                : 'CFS';
                        const codeSuffix = rUser ? ` (${resolveDisplayUserCode(rUser)})` : '';
                        return `${rLabel}: ${rName}${codeSuffix}`;
                      })()}
                    </div>
                  </div>

                  <button
                    onClick={() => onNavigate('billing')}
                    className={THEME_CLASSES.buttonPrimary}
                  >
                    Generate Invoice
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Distributors & Institutions Direct Orders Section */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <Building2 size={16} className="text-brand-fg" />
                <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider">
                  Distributors & Institutions Direct Orders ({directBEOrders.length} Orders Placed)
                </h2>
                <span className={THEME_CLASSES.badgeBrand}>
                  Universal BE Queue • Verification Required
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsBEOnboardOpen(true)}
                className="text-xs text-brand-fg hover:underline font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Plus size={13} /> Onboard Client
              </button>
              <span className="text-border-strong">|</span>
              <button
                onClick={() => onNavigate('orders')}
                className="text-xs text-brand-fg hover:underline font-semibold cursor-pointer"
              >
                View in Orders Console →
              </button>
            </div>
          </div>

          {directBEOrders.length === 0 ? (
            <div className="p-6 text-center text-fg-muted text-xs bg-muted rounded-xl border border-border space-y-2">
              <Building2 size={24} className="mx-auto text-fg-subtle" />
              <div className="font-semibold text-fg">No Direct Client Orders Placed Yet</div>
              <button
                onClick={() => {
                  setSelectedBEClientId(undefined);
                  setIsBEPunchOpen(true);
                }}
                className={THEME_CLASSES.buttonPrimary}
              >
                <Plus size={13} /> Punch Direct Order
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {directBEOrders.slice(0, 6).map((ord, idx) => (
                <div
                  key={`${ord.id || ord.order_number}_${idx}`}
                  className="p-3 bg-muted border border-border rounded-xl flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-fg-emphasized">{ord.order_number}</span>
                      <span className={getStatusBadgeClasses(ord.status)}>
                        {ord.status}
                      </span>
                    </div>
                    <div className="font-semibold text-fg text-xs truncate">
                      {ord.retailer_name_raw}
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-fg-muted">
                      <span className={THEME_CLASSES.badgeBrand}>
                        {ord.channel}
                      </span>
                      <span>• {ord.lines?.length || 0} SKUs</span>
                      <span>• {ord.order_date}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-border text-[11px]">
                    <span className="font-mono tabular-nums font-bold text-success-fg text-sm">
                      ₹{(ord.total_amount || 0).toLocaleString('en-IN')}
                    </span>
                    {ord.status === 'DELIVERED' ? (
                      <button
                        onClick={() => onNavigate('billing')}
                        className={THEME_CLASSES.buttonPrimary}
                      >
                        Generate Invoice
                      </button>
                    ) : ord.status === 'INVOICED' || ord.status === 'VERIFIED_AND_INVOICED' ? (
                      <span className={THEME_CLASSES.badgeSuccess}>
                        <CheckCircle2 size={11} /> Invoiced
                      </span>
                    ) : ['CONFIRMED', 'APPROVED', 'DISPATCHED', 'PUNCHED_TO_PRINCIPAL', 'PRINCIPAL_DISPATCHED'].includes(ord.status) ? (
                      <span className={THEME_CLASSES.badgeInfo}>
                        Awaiting Delivery
                      </span>
                    ) : (
                      <span className={THEME_CLASSES.badgePending}>
                        {ord.status === 'VERIFIED' || ord.status === 'VERIFIED_BY_BILLING' ? 'Awaiting Principal PO / Stock' : 'Pending BE Verification'}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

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
                    <p className="text-[11px] text-fg-muted">
                      Billing Executive Order Review & Verification Audit
                    </p>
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
                    onClick={() => {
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
                      const res = verifyAndApproveOrderByBilling(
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

        {/* MODAL: ONBOARD DISTRIBUTOR / INSTITUTION */}
        {isBEOnboardOpen && (
          <BEDistributorOnboardingModal
            isOpen={isBEOnboardOpen}
            onClose={() => setIsBEOnboardOpen(false)}
            onSuccess={(client, proceedToOrder) => {
              if (proceedToOrder) {
                setSelectedBEClientId(client.id);
                setIsBEPunchOpen(true);
              }
            }}
          />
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
            onOpenOnboarding={() => {
              setIsBEPunchOpen(false);
              setIsBEOnboardOpen(true);
            }}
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
    const uncollectedInvoices = invoices.filter((i) => i.status !== 'PAID');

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
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <KPICard
            title="Total Outstanding Receivables"
            value={`₹${(totalOutstandingValue || 0).toLocaleString('en-IN')}`}
            delta={{ value: `${uncollectedInvoices.length} invoices`, isPositive: false, label: 'uncollected' }}
            icon={DollarSign}
            subtext="Retailer balance due"
            accentColor="#e11d48"
          />
          <KPICard
            title="Total Cash Collected"
            value={`₹${(totalCollectedValue || 0).toLocaleString('en-IN')}`}
            delta={{ value: 'Auto Payment Match', isPositive: true, label: 'verified' }}
            icon={CheckCircle2}
            subtext="Bank & UPI receipts"
            accentColor="#10b981"
          />
          <KPICard
            title="Credit Limit Exceeded Stores"
            value={overLimitRetailers.length}
            delta={{ value: 'Credit Gate Active', isPositive: false, label: 'flagged' }}
            icon={AlertTriangle}
            subtext="Exceeds threshold"
            accentColor="#f59e0b"
          />
          <KPICard
            title="Sales Rep Pending Remittance"
            value={`₹${totalSalesRepPendingRemittance.toLocaleString('en-IN')}`}
            delta={{ value: `${pendingSalesRepRemittancesCount} Pending`, isPositive: pendingSalesRepRemittancesCount === 0, label: 'to verify' }}
            icon={Coins}
            subtext={`${salesRepSummaries.length} Sales Reps tracked`}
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
                <p className="text-[11px] text-fg-muted mt-0.5">
                  Verify Sales Rep cash/UPI deposits in Credit Management Tab 4 to credit their running remittance balance.
                </p>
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

        {/* CFS Margin & Payout Summary Card (Accountant) */}
        {(() => {
          const eligibleMarginTotal = (cfsMarginLedger || [])
            .filter((e) => e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.status === 'ELIGIBLE_FOR_PAYOUT')
            .reduce((s, e) => s + (Number(e.credit_amount) || 0), 0);
          const approvedReadyTotal = (marginPayoutRequests || [])
            .filter((r) => r.status === 'APPROVED_FOR_PAYOUT')
            .reduce((s, r) => s + (Number(r.total_margin_amount) || 0), 0);
          const approvedReadyCount = (marginPayoutRequests || []).filter(
            (r) => r.status === 'APPROVED_FOR_PAYOUT'
          ).length;

          return (
            <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-4`}>
              <div className="space-y-1">
                <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                  <Wallet size={15} className="text-brand-fg" />
                  CFS (Commission Agent) Margin &amp; Payouts
                </h2>
                <p className="text-[11px] text-fg-muted">
                  Eligible (100% Paid Invoices):{' '}
                  <strong className="font-mono text-success-fg">
                    ₹{Math.round(eligibleMarginTotal).toLocaleString('en-IN')}
                  </strong>{' '}
                  • Approved Ready for UTR:{' '}
                  <strong className="font-mono text-info-fg">
                    ₹{Math.round(approvedReadyTotal).toLocaleString('en-IN')} ({approvedReadyCount})
                  </strong>{' '}
                  • Pending Admin Approval:{' '}
                  <strong className="font-mono text-warning-fg">
                    {pendingMarginPayoutRequests.length}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('credit')}
                className={THEME_CLASSES.buttonSecondary}
              >
                Open CFS Margin &amp; Payouts →
              </button>
            </div>
          );
        })()}

        {/* Verification Task Queue */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
            <DollarSign size={16} className="text-success-fg" />
            Uncollected Invoices Needing Verification ({uncollectedInvoices.length})
          </h2>

          <div className="space-y-2 text-xs">
            {uncollectedInvoices.map((inv) => (
              <div
                key={inv.id}
                className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between gap-3"
              >
                <div>
                  <div className="font-mono font-bold text-fg-emphasized">{inv.invoice_number}</div>
                  <div className="text-[11px] text-fg-muted tabular-nums">
                    Retailer: <strong className="text-fg-emphasized">{inv.retailer_name}</strong> | Due: ₹{((inv.total_amount || 0) - (inv.paid_amount || 0)).toLocaleString('en-IN')}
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
