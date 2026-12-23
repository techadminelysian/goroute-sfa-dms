import React, { useState, useMemo, useEffect } from 'react';
import { useAppStore } from '../../data/store';
import { Order, OrderInvoicingType, OrderLine } from '../../types';
import { BEDistributorOnboardingModal } from '../common/BEDistributorOnboardingModal';
import { BEDistributorOrderPunchModal } from '../common/BEDistributorOrderPunchModal';
import { KPICard } from '../common/KPICard';
import { TablePagination, AllowedPageSize } from '../common/TablePagination';
import { DeliveryQuantityAdjustedCallout } from '../common/DeliveryQuantityAdjustedCallout';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import { resolveDisplayUserCode } from '../../utils/userCode';
import { formatBestISTDateTime, formatHumanRole, sortNewestFirst } from '../../utils/dateFormat';
import {
  getMappedOrdersForBE,
  recalculateOrderInclusiveTax,
  resolveEffectiveBEId,
  resolveLineTaxRate,
  resolveMasterInclusivePtr,
  resolveOrderPrePoEditable,
} from '../../utils/caRoutingLogic';
import { resolveOrderCreditExposure } from '../../utils/creditLedger';
import {
  getDispatchPointDisplayLabel,
  getEffectiveLineCompanyId,
  resolveOrderPrimaryDispatchPointId,
  UNMAPPED_DISPATCH_POINT_ID,
  UNMAPPED_DISPATCH_POINT_LABEL,
} from '../../utils/dispatchRouting';
import { evaluateLineExpectedClaim } from '../../utils/claimAccrual';
import {
  Building2,
  Building,
  Plus,
  Search,
  Filter,
  ShoppingCart,
  CreditCard,
  Phone,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Receipt,
  ShieldCheck,
  Edit3,
  Check,
  Trash2,
  AlertCircle,
  FileSpreadsheet,
  FileCheck,
  Coins,
  Lock,
  X,
} from 'lucide-react';

interface BEDistributorOrdersViewProps {
  onNavigateToBilling?: () => void;
}

export const BEDistributorOrdersView: React.FC<BEDistributorOrdersViewProps> = ({
  onNavigateToBilling,
}) => {
  const {
    retailers,
    distributors,
    orders,
    skus,
    companies = [],
    dispatchPoints,
    users = [],
    invoices = [],
    payments = [],
    activeTenantSettings,
    activeRole,
    currentUser,
    verifyAndApproveOrderByBilling,
    setOrderInvoicingType,
  } = useAppStore();

  const isBillingScoped = activeRole === 'BILLING';
  const scopedBeId = isBillingScoped ? currentUser?.id || null : null;

  const [subView, setSubView] = useState<'ORDERS' | 'CLIENTS'>('ORDERS');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterSegment, setFilterSegment] = useState<'ALL' | 'DISTRIBUTOR' | 'INSTITUTIONAL'>('ALL');
  const [ordersPage, setOrdersPage] = useState<number>(1);
  const [ordersPageSize, setOrdersPageSize] = useState<AllowedPageSize>(20);
  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});

  // Modal States
  const [isOnboardingModalOpen, setIsOnboardingModalOpen] = useState(false);
  const [isPunchModalOpen, setIsPunchModalOpen] = useState(false);
  const [selectedPunchClientId, setSelectedPunchClientId] = useState<string | undefined>(undefined);
  const [selectedOrderDetail, setSelectedOrderDetail] = useState<Order | null>(null);

  // Full SKU Line-Item Amendment & Approval Modal
  const [activeAmendingOrder, setActiveAmendingOrder] = useState<Order | null>(null);
  const [amendedDraftLines, setAmendedDraftLines] = useState<OrderLine[]>([]);
  const [skuSearchQuery, setSkuSearchQuery] = useState<string>('');
  const [selectedAddSkuId, setSelectedAddSkuId] = useState<string>('');
  const [amendValidationError, setAmendValidationError] = useState<string | null>(null);
  const [approvalReason, setApprovalReason] = useState<string>('');
  const [amendingInvoicingType, setAmendingInvoicingType] = useState<OrderInvoicingType>('REGISTERED_GST');
  const [actionBanner, setActionBanner] = useState<{ type: 'error' | 'success'; message: string } | null>(null);

  // All Distributors & Institutions combined (strictly BE-scoped when activeRole === 'BILLING')
  const allDirectClients = useMemo(() => {
    const mappedOrderRetailerIds = isBillingScoped
      ? new Set(
          getMappedOrdersForBE(scopedBeId, orders, users, distributors)
            .map((o) => o.retailer_id)
            .filter(Boolean)
        )
      : null;

    const list = [
      ...(distributors || []).filter((d) => {
        if (!isBillingScoped) return true;
        return resolveEffectiveBEId(d.billing_executive_id, users) === scopedBeId;
      }),
      ...(retailers || []).filter((r) => {
        const isDirectParty =
          r.channel === 'DISTRIBUTOR' ||
          r.channel === 'INSTITUTIONAL' ||
          (!r.beat_id &&
            (r.beat_name?.toLowerCase().includes('institutional') ||
              r.beat_name?.toLowerCase().includes('direct')));
        if (!isDirectParty) return false;
        if (!isBillingScoped) return true;
        return Boolean(mappedOrderRetailerIds?.has(r.id));
      }),
    ];
    const seen = new Set<string>();
    return list.filter((c) => {
      if (seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    });
  }, [distributors, retailers, isBillingScoped, scopedBeId, orders, users]);

  // Filtered Distributors & Institutions list
  const directClients = useMemo(() => {
    return allDirectClients.filter((r) => {
      if (filterSegment !== 'ALL' && r.channel !== filterSegment) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          r.name.toLowerCase().includes(q) ||
          r.code.toLowerCase().includes(q) ||
          (r.gstin && r.gstin.toLowerCase().includes(q)) ||
          (r.city && r.city.toLowerCase().includes(q)) ||
          (r.contact_person && r.contact_person.toLowerCase().includes(q))
        );
      }

      return true;
    });
  }, [allDirectClients, filterSegment, searchQuery]);

  // Direct Orders (Distributors & Institutions — strictly BE-scoped when activeRole === 'BILLING')
  const directOrders = useMemo(() => {
    const directClientIds = new Set(allDirectClients.map((c) => c.id));
    const baseOrders = isBillingScoped
      ? getMappedOrdersForBE(scopedBeId, orders, users, distributors)
      : orders;

    return sortNewestFirst(
      baseOrders.filter((o) => {
        const isDirect =
          o.is_direct_be_order ||
          o.channel === 'DISTRIBUTOR' ||
          o.channel === 'INSTITUTIONAL' ||
          o.source_type === 'BE_DIRECT' ||
          (o.retailer_id && directClientIds.has(o.retailer_id)) ||
          !o.commission_agent_id;

        if (!isDirect) return false;

        if (filterSegment !== 'ALL' && o.channel !== filterSegment) return false;

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          return (
            o.order_number.toLowerCase().includes(q) ||
            o.retailer_name_raw.toLowerCase().includes(q) ||
            (o.notes && o.notes.toLowerCase().includes(q))
          );
        }

        return true;
      })
    );
  }, [orders, allDirectClients, filterSegment, searchQuery, isBillingScoped, scopedBeId, users, distributors]);

  // Financial Metrics
  const totalDirectOrderValue = directOrders.reduce((sum, o) => sum + o.total_amount, 0);
  const totalCreditExposure = directClients.reduce((sum, c) => sum + c.current_outstanding, 0);
  const totalApprovedCreditLimit = directClients.reduce((sum, c) => sum + c.credit_limit, 0);

  const totalOrderPages = Math.max(1, Math.ceil(directOrders.length / ordersPageSize));
  const safeOrdersPage = Math.min(ordersPage, totalOrderPages);
  const paginatedDirectOrders = useMemo(() => {
    const startIdx = (safeOrdersPage - 1) * ordersPageSize;
    return directOrders.slice(startIdx, startIdx + ordersPageSize);
  }, [directOrders, safeOrdersPage, ordersPageSize]);

  useEffect(() => {
    if (ordersPage > totalOrderPages) {
      setOrdersPage(1);
    }
  }, [ordersPage, totalOrderPages]);

  const handleOpenPunchForClient = (clientId: string) => {
    setSelectedPunchClientId(clientId);
    setIsPunchModalOpen(true);
  };

  const toggleOrderExpanded = (orderId: string) => {
    setExpandedOrderIds((prev) => ({
      ...prev,
      [orderId]: !prev[orderId],
    }));
  };

  const handleOpenAmendmentModal = (order: Order) => {
    if (!resolveOrderPrePoEditable(order.status)) {
      setActionBanner({
        type: 'error',
        message: `Order #${order.order_number} (${order.status}) has passed Pre-PO verification and is permanently locked against BE edits.`,
      });
      return;
    }
    setActiveAmendingOrder(order);
    const clonedLines: OrderLine[] = (order.lines || []).map((line) => {
      const masterPtr = resolveMasterInclusivePtr(line, skus);
      const qty = Math.max(1, Number(line.verified_quantity ?? line.quantity) || 1);
      return {
        ...line,
        unit_price: masterPtr,
        verified_quantity: qty,
        total: Math.round(qty * masterPtr * 100) / 100,
      };
    });
    setAmendedDraftLines(clonedLines);
    setSkuSearchQuery('');
    setSelectedAddSkuId('');
    setAmendValidationError(null);
    setApprovalReason(order.be_approval_reason || '');

    const ret = retailers.find((r) => r.id === order.retailer_id);
    const dist = distributors.find((d) => d.id === order.retailer_id);
    const defaultType: OrderInvoicingType =
      order.order_invoicing_type || ((ret?.gstin || dist?.gstin) ? 'REGISTERED_GST' : 'UNREGISTERED_CASH');
    setAmendingInvoicingType(defaultType);
  };

  const availableCompanySkusForAmendment = useMemo(() => {
    if (!activeAmendingOrder) return [];
    const companyIdSet = new Set<string>();
    if (activeAmendingOrder.company_id) companyIdSet.add(activeAmendingOrder.company_id);
    (activeAmendingOrder.company_ids || []).forEach((cid) => {
      if (cid) companyIdSet.add(cid);
    });
    (activeAmendingOrder.lines || []).forEach((l) => {
      const cid = getEffectiveLineCompanyId(l, activeAmendingOrder, skus);
      if (cid) companyIdSet.add(cid);
    });

    const alreadyAddedSkuIds = new Set(amendedDraftLines.map((l) => l.sku_id));
    const activeCatalog = skus.filter(
      (s) => s.sku_type !== 'RETURNABLE_ASSET' && (s as { is_active?: boolean }).is_active !== false
    );
    const companyScoped =
      companyIdSet.size > 0
        ? activeCatalog.filter((s) => companyIdSet.has(s.company_id))
        : activeCatalog;
    const pool = companyScoped.length > 0 ? companyScoped : activeCatalog;

    const q = skuSearchQuery.trim().toLowerCase();
    return pool.filter((s) => {
      if (alreadyAddedSkuIds.has(s.id)) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.code || '').toLowerCase().includes(q)
      );
    });
  }, [activeAmendingOrder, amendedDraftLines, skus, skuSearchQuery]);

  useEffect(() => {
    if (availableCompanySkusForAmendment.length === 0) {
      setSelectedAddSkuId('');
    } else if (!availableCompanySkusForAmendment.some((s) => s.id === selectedAddSkuId)) {
      setSelectedAddSkuId(availableCompanySkusForAmendment[0].id);
    }
  }, [availableCompanySkusForAmendment, selectedAddSkuId]);

  const handleAddSkuToAmendment = () => {
    if (!activeAmendingOrder) return;
    const targetSku = availableCompanySkusForAmendment.find((s) => s.id === selectedAddSkuId);
    if (!targetSku) return;

    const comp = companies.find((c) => c.id === targetSku.company_id);
    const unitPrice = resolveMasterInclusivePtr(
      { sku_id: targetSku.id, unit_price: Number(targetSku.selling_price) || 0 },
      skus
    );
    const landingPrice = Number(targetSku.landing_price) || 0;
    const taxRate = Number(targetSku.tax_rate) || 0;

    const claimEval = evaluateLineExpectedClaim(targetSku, 1, unitPrice);
    const newLine: OrderLine = {
      id: `line_${activeAmendingOrder.id}_${targetSku.id}_${Date.now()}`,
      tenant_id: activeAmendingOrder.tenant_id,
      order_id: activeAmendingOrder.id,
      sku_id: targetSku.id,
      sku_name: targetSku.name,
      quantity: 1,
      ordered_qty: 0,
      verified_quantity: 1,
      is_amended: true,
      unit_price: unitPrice,
      landing_price: landingPrice,
      total: Math.round(unitPrice * 100) / 100,
      discount_percentage: 0,
      discount_amount: 0,
      is_below_cost: claimEval.isBelowCost,
      expected_claim_total: claimEval.totalClaim,
      tax_rate: taxRate,
      gst_percent: taxRate,
      is_tax_inclusive: true,
      company_id: targetSku.company_id,
      company_name: comp?.name,
    };

    setAmendedDraftLines((prev) => [...prev, newLine]);
    setAmendValidationError(null);
    setSkuSearchQuery('');
  };

  const handleUpdateAmendmentQty = (skuId: string, rawVal: string) => {
    const parsed = parseInt(rawVal, 10);
    const safeQty = Number.isNaN(parsed) ? 1 : Math.max(1, parsed);
    setAmendedDraftLines((prev) =>
      prev.map((l) => {
        if (l.sku_id !== skuId) return l;
        const lockedPtr = resolveMasterInclusivePtr(l, skus);
        const skuObj = skus.find((s) => s.id === l.sku_id);
        const claimEval = evaluateLineExpectedClaim(skuObj, safeQty, lockedPtr);
        return {
          ...l,
          unit_price: lockedPtr,
          verified_quantity: safeQty,
          total: Math.round(safeQty * lockedPtr * 100) / 100,
          is_below_cost: claimEval.isBelowCost,
          expected_claim_total: claimEval.totalClaim,
        };
      })
    );
    setAmendValidationError(null);
  };

  const handleRemoveSkuFromAmendment = (skuId: string) => {
    if (amendedDraftLines.length <= 1) {
      setAmendValidationError('Order must contain at least 1 SKU item.');
      return;
    }
    setAmendedDraftLines((prev) => prev.filter((l) => l.sku_id !== skuId));
    setAmendValidationError(null);
  };

  const hasDraftAmendments = useMemo(() => {
    if (!activeAmendingOrder) return false;
    const origLines = activeAmendingOrder.lines || [];
    if (amendedDraftLines.length !== origLines.length) return true;
    const origBySku = new Map(origLines.map((l) => [l.sku_id, Number(l.ordered_qty ?? l.quantity) || 0]));
    return amendedDraftLines.some((l) => {
      const origQty = origBySku.get(l.sku_id);
      if (origQty === undefined) return true;
      return Number(l.verified_quantity ?? l.quantity) !== origQty;
    });
  }, [activeAmendingOrder, amendedDraftLines]);

  const handleSubmitApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAmendingOrder) return;

    if (!resolveOrderPrePoEditable(activeAmendingOrder.status)) {
      setAmendValidationError(
        `Order #${activeAmendingOrder.order_number} (${activeAmendingOrder.status}) is permanently locked post-PO.`
      );
      return;
    }

    const validLines = amendedDraftLines.filter(
      (l) => Number(l.verified_quantity ?? l.quantity) > 0
    );
    if (validLines.length === 0) {
      setAmendValidationError('Cannot save an empty order. Add at least 1 SKU line item.');
      return;
    }

    const trimmedReason = approvalReason.trim();
    if (hasDraftAmendments && !trimmedReason) {
      setAmendValidationError('Amendment Reason is mandatory when adding, removing, or modifying SKU quantities.');
      return;
    }

    const amendedLinesPayload = validLines.map((line) => ({
      sku_id: line.sku_id,
      verified_quantity: Math.max(1, Number(line.verified_quantity ?? line.quantity) || 1),
      quantity: line.quantity,
      unit_price: resolveMasterInclusivePtr(line, skus),
      sku_name: line.sku_name,
      landing_price: line.landing_price,
      tax_rate: resolveLineTaxRate(line, skus.find((s) => s.id === line.sku_id)) ?? 0,
      company_id: line.company_id,
      company_name: line.company_name,
    }));

    const approverBEId =
      activeAmendingOrder.billing_executive_id ||
      currentUser?.id ||
      users.find((u) => u.role === 'BILLING')?.id ||
      'usr_billing_1';

    const res = await verifyAndApproveOrderByBilling(
      activeAmendingOrder.id,
      approverBEId,
      trimmedReason || 'Verified and approved after BE order review',
      amendedLinesPayload,
      amendingInvoicingType
    );

    if (res && !res.success) {
      setAmendValidationError(res.error || 'Unable to verify and approve order.');
      return;
    }

    setActiveAmendingOrder(null);
    setAmendedDraftLines([]);
    setAmendValidationError(null);
    setActionBanner({
      type: 'success',
      message: `Order #${activeAmendingOrder.order_number} verified and locked for Order Puncher compilation.`,
    });
  };

  const amendmentStats = useMemo(() => {
    if (!activeAmendingOrder) {
      return {
        newProductValue: 0,
        newTaxAmount: 0,
        newTotal: 0,
        totalUnits: 0,
        revisedExposure: null as ReturnType<typeof resolveOrderCreditExposure> | null,
      };
    }

    const inclusive = recalculateOrderInclusiveTax(amendedDraftLines, skus, { useVerifiedQty: true });
    const totalUnits = amendedDraftLines.reduce(
      (s, l) => s + (Number(l.verified_quantity ?? l.quantity) || 0),
      0
    );
    const revisedExposure = resolveOrderCreditExposure({
      order: activeAmendingOrder,
      overrideOrderValue: inclusive.totalAmount,
      retailers,
      distributors,
      users,
      orders,
      invoices,
      payments,
      defaultCreditLimit: activeTenantSettings?.credit_limit_default,
    });
    return {
      newProductValue: inclusive.taxableSubtotal,
      newTaxAmount: inclusive.taxAmount,
      newTotal: inclusive.totalAmount,
      totalUnits,
      revisedExposure,
    };
  }, [activeAmendingOrder, amendedDraftLines, skus, retailers, distributors, users, orders, invoices, payments, activeTenantSettings?.credit_limit_default]);

  return (
    <div className="space-y-5">
      {actionBanner && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between ${
            actionBanner.type === 'error'
              ? 'bg-destructive-subtle border-destructive-border text-destructive-fg'
              : 'bg-success-subtle border-success-border text-success-fg'
          }`}
        >
          <span>{actionBanner.message}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-xs font-bold opacity-80 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
      {/* Header Banner */}
      <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-4`}>
        <div className="space-y-1">
          <h1 className={`${THEME_CLASSES.heading1} flex items-center gap-2`}>
            <Building2 size={24}/> Distributors & Institutions Management
          </h1>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setSelectedPunchClientId(undefined);
              setIsPunchModalOpen(true);
            }}
            className={THEME_CLASSES.buttonPrimary}
          >
            <ShoppingCart size={14} />
            <span>New Direct Order</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
        <KPICard
          title="Direct Clients"
          value={directClients.length}
          delta={{ value: 'Distributors & Institutions', isPositive: true, label: 'onboarded' }}
          icon={Building2}
          subtext="No beat mapping required"
          accentColor="#3b82f6"
        />
        <KPICard
          title="Direct Orders Placed"
          value={directOrders.length}
          delta={{ value: 'Universal Queue', isPositive: true, label: 'BE verification required' }}
          icon={ShoppingCart}
          subtext="Direct client punch orders"
          accentColor="#6366f1"
        />
        <KPICard
          title="Total Order Value"
          value={`₹${totalDirectOrderValue.toLocaleString('en-IN')}`}
          delta={{ value: 'Full Governance', isPositive: true, label: 'desk verification' }}
          icon={Receipt}
          subtext="Gross commercial billing"
          accentColor="#10b981"
        />
        <KPICard
          title="Credit Exposure"
          value={`₹${totalCreditExposure.toLocaleString('en-IN')}`}
          delta={{
            value: `₹${(totalApprovedCreditLimit - totalCreditExposure).toLocaleString('en-IN')}`,
            isPositive: totalCreditExposure <= totalApprovedCreditLimit,
            label: 'credit cushion',
          }}
          icon={CreditCard}
          subtext={`Limit: ₹${totalApprovedCreditLimit.toLocaleString('en-IN')}`}
          accentColor="#f59e0b"
        />
      </div>

      {/* Sub-view Navigation & Filters */}
      <div className={`${THEME_CLASSES.card} p-3 flex flex-wrap items-center justify-between gap-3 text-xs`}>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubView('ORDERS')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition-colors flex items-center gap-1.5 cursor-pointer ${
              subView === 'ORDERS'
                ? 'bg-brand-solid text-white'
                : 'bg-muted text-fg-muted hover:text-fg'
            }`}
          >
            <ShoppingCart size={13} />
            <span>Orders Ledger ({directOrders.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubView('CLIENTS')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition-colors flex items-center gap-1.5 cursor-pointer ${
              subView === 'CLIENTS'
                ? 'bg-brand-solid text-white'
                : 'bg-muted text-fg-muted hover:text-fg'
            }`}
          >
            <Building2 size={13} />
            <span>Distributors & Institutions Directory ({directClients.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {/* Channel Filter */}
          <div className="flex items-center gap-1.5">
            <Filter size={13} className="text-fg-muted" />
            <span className="text-fg-muted">Segment:</span>
            <select
              value={filterSegment}
              onChange={(e) => {
                setFilterSegment(e.target.value as any);
                setOrdersPage(1);
              }}
              className={THEME_CLASSES.select}
            >
              <option value="ALL">All Segments</option>
              <option value="DISTRIBUTOR">Distributor Only</option>
              <option value="INSTITUTIONAL">Institutional Only</option>
            </select>
          </div>

          {/* Search */}
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
            <input
              type="text"
              placeholder={subView === 'ORDERS' ? 'Search order #, client...' : 'Search name, GSTIN, city...'}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setOrdersPage(1);
              }}
              className={`${THEME_CLASSES.input} pl-8 w-56`}
            />
          </div>
        </div>
      </div>

      {/* VIEW A: DIRECT ORDERS TABLE */}
      {subView === 'ORDERS' && (
        <div className={THEME_CLASSES.tableWrapper}>
          <div className="p-4 border-b border-border flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <ShoppingCart size={16} className="text-brand-fg" />
              <h3 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider">
                Direct Client Orders Queue ({directOrders.length})
              </h3>
            </div>
            <span className="text-[11px] text-fg-muted">
              New direct orders enter <strong className="text-warning-fg">PENDING_VERIFICATION</strong> for stock &amp; credit check
            </span>
          </div>

          {directOrders.length === 0 ? (
            <div className="p-8 text-center text-fg-muted text-xs space-y-2">
              <Building2 size={32} className="mx-auto text-fg-subtle" />
              <div className="font-semibold text-fg-emphasized">No Direct Orders Found</div>
              <p className="text-[11px] text-fg-subtle max-w-sm mx-auto">
                No orders have been punched yet for Distributors or Institutions. Use the button above to punch a direct verified order.
              </p>
              <button
                type="button"
                onClick={() => setIsPunchModalOpen(true)}
                className={`${THEME_CLASSES.buttonPrimary} mt-2`}
              >
                <Plus size={14} />
                <span>Punch First Direct Order</span>
              </button>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-fg">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="p-3 w-9" aria-label="Expand" />
                    <th className="p-3">Order # &amp; Date</th>
                    <th className="p-3">Party &amp; Code</th>
                    <th className="p-3">Principal Company</th>
                    <th className="p-3 text-right">Qty / Total (₹)</th>
                    <th className="p-3 text-center">Credit &amp; Status</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedDirectOrders.map((ord) => {
                    const clientObj = allDirectClients.find((r) => r.id === ord.retailer_id) || retailers.find((r) => r.id === ord.retailer_id);
                    const partyUser = users.find((u) => u.id === ord.retailer_id || u.distributor_id === ord.retailer_id || u.id === ord.created_by_user_id);
                    const partyCode = partyUser ? resolveDisplayUserCode(partyUser, '') : clientObj?.code || '';
                    const isExpanded = Boolean(expandedOrderIds[ord.id]);
                    const isPrePoEditable = resolveOrderPrePoEditable(ord.status);
                    const isVerified = ['VERIFIED', 'VERIFIED_BY_BILLING', 'CONFIRMED', 'APPROVED', 'PO_GENERATED', 'PUNCHED_TO_PRINCIPAL', 'PRINCIPAL_DISPATCHED'].includes(ord.status) || Boolean(ord.verified_at);
                    const isCancelled = ord.status === 'CANCELLED';
                    const isInvoiced = ord.status === 'INVOICED';
                    const isPendingVerification = isPrePoEditable && !isVerified && !isCancelled && !isInvoiced && !['DISPATCHED', 'DELIVERED'].includes(ord.status);

                    const orderCompanyIds = Array.from(
                      new Set([
                        ...(ord.lines || []).map((l) => getEffectiveLineCompanyId(l, ord, skus)).filter(Boolean),
                        ...(ord.company_id ? [ord.company_id] : []),
                      ])
                    );
                    const companyNames = orderCompanyIds
                      .map((cid) => companies.find((c) => c.id === cid)?.name || companies.find((c) => c.id === cid)?.code)
                      .filter((n): n is string => Boolean(n));
                    const companyLabel =
                      companyNames.length === 0
                        ? 'Unmapped Company'
                        : companyNames.length === 1
                          ? companyNames[0]
                          : `${companyNames[0]} +${companyNames.length - 1}`;

                    const exposure = resolveOrderCreditExposure({
                      order: ord,
                      retailers,
                      distributors,
                      users,
                      orders,
                      invoices,
                      payments,
                      defaultCreditLimit: activeTenantSettings?.credit_limit_default,
                    });
                    const isOverCredit = exposure.creditTracked !== false && exposure.isExceeded;
                    const skuCount = (ord.lines || []).length;
                    const totalUnits = (ord.lines || []).reduce(
                      (s, l) => s + (Number(l.verified_quantity ?? l.quantity) || 0),
                      0
                    );
                    const resolvedDpId = resolveOrderPrimaryDispatchPointId(ord, companies, skus, dispatchPoints);
                    const dp = resolvedDpId !== UNMAPPED_DISPATCH_POINT_ID
                      ? dispatchPoints.find((d) => d.id === resolvedDpId)
                      : undefined;

                    return (
                      <React.Fragment key={ord.id}>
                        <tr
                          onClick={() => toggleOrderExpanded(ord.id)}
                          className={`${THEME_CLASSES.tableRow} cursor-pointer ${
                            isExpanded ? 'bg-muted/40' : ''
                          }`}
                        >
                          <td className="p-3 align-middle" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => toggleOrderExpanded(ord.id)}
                              className="p-1 rounded-md border border-border bg-muted text-fg-muted hover:text-fg-emphasized cursor-pointer"
                              title={isExpanded ? 'Collapse SKU items' : 'Expand SKU items'}
                              aria-expanded={isExpanded}
                            >
                              {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                            </button>
                          </td>

                          <td className="p-3">
                            <div className="font-mono font-bold text-fg-emphasized">{ord.order_number}</div>
                            <div className="text-[10px] text-fg-muted flex items-center gap-1.5 tabular-nums">
                              <span>{formatBestISTDateTime([ord.created_at, ord.order_date])}</span>
                              {ord.order_invoicing_type && (
                                <span
                                  className={`font-semibold ${
                                    ord.order_invoicing_type === 'REGISTERED_GST' ? 'text-brand-fg' : 'text-warning-fg'
                                  }`}
                                >
                                  • {ord.order_invoicing_type === 'REGISTERED_GST' ? 'GST' : 'Cash'}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="p-3">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-fg-emphasized">{ord.retailer_name_raw}</span>
                              {partyCode && (
                                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-brand-subtle text-brand-fg border border-brand-border">
                                  {partyCode}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap text-[10px] text-fg-muted">
                              <span>{formatHumanRole(ord.order_source_role || ord.channel, 'Direct')}</span>
                              <span>• {clientObj?.city || partyUser?.beat_name || 'Direct Depot'}</span>
                            </div>
                          </td>

                          <td className="p-3 min-w-[200px]">
                            <div className="flex items-center gap-1.5 font-medium text-fg-emphasized">
                              <Building size={12} className="text-info-fg shrink-0" />
                              <span className="truncate max-w-[210px]" title={companyLabel}>{companyLabel}</span>
                            </div>
                            <div className="text-[10px] text-fg-subtle truncate max-w-[210px]">
                              {dp ? getDispatchPointDisplayLabel(dp.id, dispatchPoints) : UNMAPPED_DISPATCH_POINT_LABEL}
                            </div>
                          </td>

                          <td className="p-3 text-right whitespace-nowrap">
                            <div className="font-mono tabular-nums font-bold text-fg-emphasized text-sm">
                              ₹{ord.total_amount.toLocaleString('en-IN')}
                            </div>
                            <div className="text-[10px] text-fg-muted tabular-nums">
                              {skuCount} SKUs • {totalUnits} pcs
                            </div>
                          </td>

                          <td className="p-3 text-center whitespace-nowrap">
                            <div className="flex flex-col items-center gap-1">
                              <span className={`${getStatusBadgeClasses(ord.status)} whitespace-nowrap`}>
                                <ShieldCheck size={11} />
                                <span>{ord.status === 'PENDING_VERIFICATION' ? 'PENDING VERIFICATION' : ord.status.replace(/_/g, ' ')}</span>
                              </span>
                              {exposure.creditTracked === false ? (
                                <span className="text-[10px] text-info-fg font-semibold">No Credit Gate</span>
                              ) : isOverCredit ? (
                                <span className="text-[10px] text-destructive-fg font-semibold tabular-nums">
                                  Shortage ₹{exposure.fundShortage.toLocaleString('en-IN')}
                                </span>
                              ) : (
                                <span className="text-[10px] text-success-fg font-semibold">Credit Safe</span>
                              )}
                            </div>
                          </td>

                          <td className="p-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => toggleOrderExpanded(ord.id)}
                                className={`${THEME_CLASSES.buttonSecondary} px-2.5 py-1.5 whitespace-nowrap shrink-0`}
                              >
                                {isExpanded ? `Hide (${skuCount})` : `View (${skuCount})`}
                              </button>
                              {isPendingVerification ? (
                                <button
                                  type="button"
                                  onClick={() => handleOpenAmendmentModal(ord)}
                                  className="inline-flex items-center justify-center gap-1 bg-warning-subtle hover:bg-warning-emph text-warning-fg border border-warning-border font-semibold rounded-lg px-2.5 py-1.5 text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  <Edit3 size={12} /> Amend
                                </button>
                              ) : !isCancelled && (
                                <span
                                  className={`${THEME_CLASSES.badgeNeutral} whitespace-nowrap shrink-0`}
                                  title="Pre-PO verification completed; items & quantities are locked"
                                >
                                  <Lock size={11} /> Pre-PO Locked
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedOrderDetail(ord)}
                                className={`${THEME_CLASSES.buttonSecondary} px-2.5 py-1.5 whitespace-nowrap shrink-0`}
                              >
                                Details
                              </button>
                              {onNavigateToBilling && ord.status === 'DELIVERED' && (
                                <button
                                  type="button"
                                  onClick={onNavigateToBilling}
                                  className={`${THEME_CLASSES.buttonPrimary} px-2.5 py-1.5 whitespace-nowrap shrink-0`}
                                >
                                  <span>Invoice Ready</span>
                                  <ChevronRight size={12} />
                                </button>
                              )}
                              {onNavigateToBilling && ord.status === 'INVOICED' && (
                                <button
                                  type="button"
                                  onClick={onNavigateToBilling}
                                  className={`${THEME_CLASSES.buttonSecondary} px-2.5 py-1.5 whitespace-nowrap shrink-0`}
                                >
                                  <span>View Invoice</span>
                                  <ChevronRight size={12} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="bg-muted/25 border-b border-border">
                            <td colSpan={7} className="p-3.5">
                              <div className="space-y-2.5">
                                {/* SKU Line-Item Breakdown Table */}
                                <div className="border border-border rounded-xl overflow-hidden bg-surface">
                                  <table className="w-full text-left text-xs">
                                    <thead className="bg-muted border-b border-border text-[10px] uppercase tracking-wider text-fg-subtle font-bold">
                                      <tr>
                                        <th className="py-2 px-3">SKU Name</th>
                                        <th className="py-2 px-3 text-center">GST %</th>
                                        <th className="py-2 px-3 text-right">PTR (₹)</th>
                                        <th className="py-2 px-3 text-right">Qty</th>
                                        <th className="py-2 px-3 text-right">Line Total (₹)</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-border font-mono tabular-nums">
                                      {(ord.lines || []).map((line) => {
                                        const matchedSku = skus.find((s) => s.id === line.sku_id);
                                        const taxRate = resolveLineTaxRate(line, matchedSku) ?? 0;
                                        const effectiveQty = line.verified_quantity ?? line.quantity;

                                        return (
                                          <tr key={line.id || line.sku_id} className="hover:bg-muted/30">
                                            <td className="py-2 px-3 font-sans font-medium text-fg-emphasized">
                                              <div className="flex items-center gap-2 flex-wrap">
                                                <span>{line.sku_name}</span>
                                                {line.is_amended && (
                                                  <span className={THEME_CLASSES.badgePending}>Amended</span>
                                                )}
                                              </div>
                                            </td>
                                            <td className="py-2 px-3 text-center">
                                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-info-subtle text-info-fg border border-info-border font-semibold">
                                                {taxRate}%
                                              </span>
                                            </td>
                                            <td className="py-2 px-3 text-right text-fg-muted">
                                              ₹{(Number(line.unit_price) || 0).toLocaleString('en-IN')}
                                            </td>
                                            <td className="py-2 px-3 text-right">
                                              {line.verified_quantity !== undefined && line.verified_quantity !== line.quantity ? (
                                                <>
                                                  <span className="text-fg-subtle line-through mr-1.5">{line.quantity}</span>
                                                  <span className="text-success-fg font-bold">{line.verified_quantity}</span>
                                                </>
                                              ) : (
                                                <span className="text-fg-emphasized font-semibold">{effectiveQty}</span>
                                              )}
                                            </td>
                                            <td className="py-2 px-3 text-right font-bold text-fg-emphasized">
                                              ₹{(Number(line.total) || 0).toLocaleString('en-IN')}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>

                                {/* Compact Invoicing Mode Toggle & Tax Breakdown */}
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  {isPendingVerification ? (
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="font-semibold text-fg-muted flex items-center gap-1">
                                        <FileCheck size={12} className="text-brand-fg" />
                                        Sale Mode:
                                      </span>
                                      <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
                                        <button
                                          type="button"
                                          onClick={() => setOrderInvoicingType(ord.id, 'REGISTERED_GST')}
                                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                                            ord.order_invoicing_type === 'REGISTERED_GST'
                                              ? 'bg-brand-solid text-white'
                                              : 'text-fg-muted hover:text-fg'
                                          }`}
                                        >
                                          <FileSpreadsheet size={11} /> Registered GST
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setOrderInvoicingType(ord.id, 'UNREGISTERED_CASH')}
                                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                                            ord.order_invoicing_type === 'UNREGISTERED_CASH'
                                              ? 'bg-warning-solid text-white'
                                              : 'text-fg-muted hover:text-fg'
                                          }`}
                                        >
                                          <Coins size={11} /> Cash / Unregistered
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="text-fg-muted">
                                      {ord.notes ? `Note: ${ord.notes}` : 'Processed direct order'}
                                    </span>
                                  )}

                                  <div className="font-mono tabular-nums text-fg-muted">
                                    Excl. GST: ₹{(ord.taxable_subtotal ?? Math.max(0, (ord.total_amount || 0) - (ord.tax_amount || 0))).toLocaleString('en-IN')} • Incl. GST: ₹{(ord.tax_amount || 0).toLocaleString('en-IN')}
                                    {exposure.creditTracked !== false && (
                                      <> • Limit: ₹{exposure.creditLimit.toLocaleString('en-IN')} • Avail: ₹{exposure.remainingCredit.toLocaleString('en-IN')}</>
                                    )}
                                  </div>
                                </div>

                                {Array.isArray(ord.be_amended_items) && ord.be_amended_items.length > 0 && (
                                  <div className="p-2.5 bg-warning-subtle/50 border border-warning-border rounded-xl text-[11px] space-y-1.5">
                                    <div className="font-bold text-warning-fg flex items-center gap-1.5">
                                      <Edit3 size={12} /> Pre-PO BE Amendment Audit ({ord.be_amended_items.length})
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                      {ord.be_amended_items.map((am, amIdx) => (
                                        <span key={`${am.sku_id}_${amIdx}`} className="px-2 py-0.5 rounded bg-surface border border-border font-mono text-[10px] text-fg-emphasized tabular-nums">
                                          <strong className="text-warning-fg">{am.action}</strong> {am.sku_name}: {am.original_qty} &rarr; {am.verified_qty}
                                          {am.amendment_reason ? ` (${am.amendment_reason})` : ''}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              totalItems={directOrders.length}
              currentPage={safeOrdersPage}
              pageSize={ordersPageSize}
              onPageChange={setOrdersPage}
              onPageSizeChange={(nextSize) => {
                setOrdersPageSize(nextSize);
                setOrdersPage(1);
              }}
              itemLabel="orders"
            />
            </>
          )}
        </div>
      )}

      {/* VIEW B: DISTRIBUTORS & INSTITUTIONS DIRECTORY */}
      {subView === 'CLIENTS' && (
        <div className={THEME_CLASSES.tableWrapper}>
          <div className="p-4 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Building2 size={16} className="text-brand-fg" />
              <h3 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider">
                Distributors & Institutions Directory ({directClients.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setIsOnboardingModalOpen(true)}
              className={THEME_CLASSES.buttonSecondary}
            >
              <Plus size={13} />
              <span>Onboard New Client</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-fg">
              <thead>
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="p-3">Client / Firm Name</th>
                  <th className="p-3">Segment & Channel</th>
                  <th className="p-3">Tax & License</th>
                  <th className="p-3">Contact & City</th>
                  <th className="p-3 text-right">Credit Limit (₹)</th>
                  <th className="p-3 text-right">Outstanding (₹)</th>
                  <th className="p-3 text-center">Beat Mapping</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {directClients.map((client) => {
                  const dp = dispatchPoints.find((d) => d.id === client.dispatch_point_id);

                  return (
                    <tr key={client.id} className={THEME_CLASSES.tableRow}>
                      <td className="p-3">
                        <div className="font-bold text-fg-emphasized text-sm">{client.name}</div>
                        <div className="font-mono text-[10px] text-fg-muted">{client.code}</div>
                        <div className="text-[10px] text-fg-subtle truncate max-w-xs">
                          {client.address}
                        </div>
                      </td>

                      <td className="p-3">
                        <span className={THEME_CLASSES.badgeBrand}>
                          {client.channel}
                        </span>
                        <div className="text-[10px] text-fg-muted mt-1">
                          Terms: {client.credit_days || 0} Days Credit
                        </div>
                      </td>

                      <td className="p-3 font-mono text-[11px]">
                        <div>GST: {client.gstin || <span className="text-fg-subtle">N/A</span>}</div>
                        {client.pan_number && (
                          <div className="text-fg-muted">PAN: {client.pan_number}</div>
                        )}
                        {client.fssai_license && (
                          <div className="text-fg-muted">FSSAI: {client.fssai_license}</div>
                        )}
                      </td>

                      <td className="p-3">
                        <div className="font-semibold text-fg-emphasized">{client.contact_person}</div>
                        <div className="text-fg-muted text-[11px] flex items-center gap-1 mt-0.5">
                          <Phone size={10} />
                          <span>{client.phone}</span>
                        </div>
                        <div className="text-fg-subtle text-[10px]">{client.city || 'Delhi NCR'}</div>
                      </td>

                      <td className="p-3 text-right font-mono tabular-nums font-bold text-success-fg">
                        ₹{client.credit_limit.toLocaleString('en-IN')}
                      </td>

                      <td className="p-3 text-right font-mono tabular-nums font-semibold text-warning-fg">
                        ₹{client.current_outstanding.toLocaleString('en-IN')}
                      </td>

                      <td className="p-3 text-center">
                        <span className={THEME_CLASSES.badgeNeutral}>
                          Direct (No Beat)
                        </span>
                        <div className="text-[10px] text-fg-subtle mt-0.5">
                          Depot: {dp?.name || 'Main Depot'}
                        </div>
                      </td>

                      <td className="p-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenPunchForClient(client.id)}
                          className={`${THEME_CLASSES.buttonPrimary} ml-auto`}
                        >
                          <ShoppingCart size={13} />
                          <span>Punch Order</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Compact Fixed-Height Amend & Approve Order Modal */}
      {activeAmendingOrder && (() => {
        const ret = retailers.find((r) => r.id === activeAmendingOrder.retailer_id);
        const dist = distributors.find((d) => d.id === activeAmendingOrder.retailer_id);
        const partyUser = users.find(
          (u) => u.id === activeAmendingOrder.retailer_id || u.distributor_id === activeAmendingOrder.retailer_id
        );
        const modalPartyCode = partyUser ? resolveDisplayUserCode(partyUser, '') : (dist?.code || ret?.code || '');
        const modalGstin = dist?.gstin || ret?.gstin;
        const origTotal = Number(activeAmendingOrder.total_amount || 0);
        const totalDelta = Math.round((amendmentStats.newTotal - origTotal) * 100) / 100;

        return (
          <div className={THEME_CLASSES.modalBackdrop}>
            <form
              onSubmit={handleSubmitApproval}
              className={`${THEME_CLASSES.modalPanel} max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden text-fg`}
            >
              {/* Sticky Header */}
              <div className="shrink-0 px-5 py-3.5 border-b border-border flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Edit3 size={16} className="text-warning-fg shrink-0" />
                    <h3 className={THEME_CLASSES.heading2}>
                      Amend &amp; Approve — {activeAmendingOrder.order_number}
                    </h3>
                    {modalPartyCode && (
                      <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-brand-subtle text-brand-fg border border-brand-border">
                        {modalPartyCode}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-fg-muted truncate mt-0.5">
                    {activeAmendingOrder.retailer_name_raw} • {amendedDraftLines.length} SKU(s) • {amendmentStats.totalUnits} total pcs
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveAmendingOrder(null)}
                  className="p-1.5 rounded-lg hover:bg-muted text-fg-muted hover:text-fg-emphasized cursor-pointer shrink-0"
                  title="Close"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Compact Top Controls: Minimal Sale-Mode Toggle + Add SKU Bar */}
              <div className="shrink-0 px-5 py-3 border-b border-border bg-muted/40 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-fg-emphasized">Sale Mode:</span>
                    {modalGstin && (
                      <span className="text-[10px] font-mono text-info-fg bg-info-subtle border border-info-border px-1.5 py-0.5 rounded">
                        GSTIN: {modalGstin}
                      </span>
                    )}
                  </div>
                  <div className="inline-flex rounded-lg border border-border bg-surface p-0.5" role="radiogroup" aria-label="Sale Mode">
                    <button
                      type="button"
                      onClick={() => setAmendingInvoicingType('REGISTERED_GST')}
                      className={`px-3 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                        amendingInvoicingType === 'REGISTERED_GST'
                          ? 'bg-brand-solid text-white shadow-xs'
                          : 'text-fg-muted hover:text-fg'
                      }`}
                    >
                      <FileSpreadsheet size={13} />
                      Registered GST
                    </button>
                    <button
                      type="button"
                      onClick={() => setAmendingInvoicingType('UNREGISTERED_CASH')}
                      className={`px-3 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                        amendingInvoicingType === 'UNREGISTERED_CASH'
                          ? 'bg-warning-solid text-white shadow-xs'
                          : 'text-fg-muted hover:text-fg'
                      }`}
                    >
                      <Coins size={13} />
                      Cash / Unregistered
                    </button>
                  </div>
                </div>

                {/* Add New SKU from Principal Company Catalog */}
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                  <div className="relative w-full sm:w-44 shrink-0">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
                    <input
                      type="text"
                      value={skuSearchQuery}
                      onChange={(e) => setSkuSearchQuery(e.target.value)}
                      placeholder="Filter SKU..."
                      className={`w-full pl-8 pr-2.5 py-1.5 ${THEME_CLASSES.input}`}
                    />
                  </div>
                  <select
                    value={selectedAddSkuId}
                    onChange={(e) => setSelectedAddSkuId(e.target.value)}
                    disabled={availableCompanySkusForAmendment.length === 0}
                    className={`flex-1 min-w-0 py-1.5 ${THEME_CLASSES.select}`}
                    aria-label="Select SKU to add"
                  >
                    {availableCompanySkusForAmendment.length === 0 ? (
                      <option value="">No additional company SKUs available</option>
                    ) : (
                      availableCompanySkusForAmendment.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code}) — PTR ₹{s.selling_price} (GST {s.tax_rate}%)
                        </option>
                      ))
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={handleAddSkuToAmendment}
                    disabled={!selectedAddSkuId}
                    className={`${THEME_CLASSES.buttonSecondary} shrink-0 py-1.5`}
                  >
                    <Plus size={13} /> Add SKU
                  </button>
                </div>
              </div>

              {/* Scrollable High-Density SKU Table (Sticky Headers) */}
              <div className="flex-1 min-h-0 px-5 py-3 flex flex-col gap-2 overflow-hidden">
                <div className="max-h-60 overflow-y-auto border border-border rounded-xl bg-surface">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 z-10 bg-muted border-b border-border text-[10px] uppercase tracking-wider text-fg-subtle font-bold">
                      <tr>
                        <th className="py-2 px-3">SKU Name</th>
                        <th className="py-2 px-2.5 text-right">
                          <span className="inline-flex items-center gap-1" title="Locked to Admin SKU Master GST-Inclusive PTR">
                            <Lock size={10} /> Master PTR
                          </span>
                        </th>
                        <th className="py-2 px-2.5 text-center">Orig Qty</th>
                        <th className="py-2 px-2.5 text-center">New Qty</th>
                        <th className="py-2 px-2.5 text-right">Total</th>
                        <th className="py-2 px-2.5 text-center w-12">Del</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {amendedDraftLines.map((line) => {
                        const matchedSku = skus.find((s) => s.id === line.sku_id);
                        const taxRate = resolveLineTaxRate(line, matchedSku) ?? 0;
                        const currentQty = Number(line.verified_quantity ?? line.quantity) || 1;
                        const origLine = (activeAmendingOrder.lines || []).find((o) => o.sku_id === line.sku_id);
                        const origQty = origLine ? Number(origLine.ordered_qty ?? origLine.quantity) || 0 : 0;
                        const unitPrice = resolveMasterInclusivePtr(line, skus);
                        const lineTotal = Math.round(currentQty * unitPrice * 100) / 100;
                        const isNewLine = !origLine;

                        return (
                          <tr key={line.id || line.sku_id} className="hover:bg-muted/35">
                            <td className="py-2 px-3">
                              <div className="font-semibold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                                <span>{line.sku_name}</span>
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-info-subtle text-info-fg border border-info-border">
                                  {taxRate}%
                                </span>
                                {isNewLine && (
                                  <span className={THEME_CLASSES.badgeSuccess}>Added</span>
                                )}
                              </div>
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums text-fg-muted whitespace-nowrap">
                              ₹{unitPrice.toLocaleString('en-IN')}
                            </td>
                            <td className="py-2 px-2.5 text-center font-mono tabular-nums text-fg-muted whitespace-nowrap">
                              {isNewLine ? '0' : origQty}
                            </td>
                            <td className="py-2 px-2.5 text-center">
                              <input
                                type="number"
                                min={1}
                                step={1}
                                value={currentQty}
                                onChange={(e) => handleUpdateAmendmentQty(line.sku_id, e.target.value)}
                                className={`w-16 px-2 py-1 text-center font-mono tabular-nums font-bold ${THEME_CLASSES.input}`}
                                aria-label={`Quantity for ${line.sku_name}`}
                              />
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono tabular-nums font-bold text-fg-emphasized whitespace-nowrap">
                              ₹{lineTotal.toLocaleString('en-IN')}
                            </td>
                            <td className="py-2 px-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleRemoveSkuFromAmendment(line.sku_id)}
                                disabled={amendedDraftLines.length <= 1}
                                title={
                                  amendedDraftLines.length <= 1
                                    ? 'At least 1 SKU item is required'
                                    : `Remove ${line.sku_name}`
                                }
                                className={`p-1.5 rounded-lg transition-colors ${
                                  amendedDraftLines.length <= 1
                                    ? 'text-fg-subtle/40 cursor-not-allowed'
                                    : 'text-destructive-fg hover:bg-destructive-subtle cursor-pointer'
                                }`}
                              >
                                <Trash2 size={14} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {amendValidationError && (
                  <div className="px-3 py-1.5 rounded-lg bg-destructive-subtle border border-destructive-border text-destructive-fg text-[11px] font-semibold flex items-center gap-1.5">
                    <AlertCircle size={13} className="shrink-0" />
                    <span>{amendValidationError}</span>
                  </div>
                )}
              </div>

              {/* Compact Totals, Credit Exposure & Reason Strip */}
              <div className="shrink-0 px-5 py-2.5 border-t border-border bg-muted/30 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums text-[11px]">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-fg-muted">
                    <span>Orig: ₹{origTotal.toLocaleString('en-IN')}</span>
                    <span>Excl. GST: ₹{amendmentStats.newProductValue.toLocaleString('en-IN')}</span>
                    <span>Incl. GST: ₹{amendmentStats.newTaxAmount.toLocaleString('en-IN')}</span>
                  </div>
                  {amendmentStats.revisedExposure && amendmentStats.revisedExposure.creditTracked !== false && (
                    <div className="flex items-center gap-2.5">
                      <span>
                        Liability:{' '}
                        <strong className={amendmentStats.revisedExposure.isExceeded ? 'text-destructive-fg' : 'text-fg-emphasized'}>
                          ₹{amendmentStats.revisedExposure.totalLiability.toLocaleString('en-IN')}
                        </strong>
                      </span>
                      <span>
                        {amendmentStats.revisedExposure.fundShortage > 0 ? (
                          <strong className="text-destructive-fg">
                            Shortage: ₹{amendmentStats.revisedExposure.fundShortage.toLocaleString('en-IN')}
                          </strong>
                        ) : (
                          <strong className="text-success-fg">
                            Avail: ₹{amendmentStats.revisedExposure.remainingCredit.toLocaleString('en-IN')}
                          </strong>
                        )}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <label className="text-[11px] font-semibold text-fg-muted shrink-0">
                    {hasDraftAmendments ? (
                      <span className="text-warning-fg font-bold">Amendment Reason*:</span>
                    ) : (
                      'Note:'
                    )}
                  </label>
                  <input
                    type="text"
                    required={hasDraftAmendments}
                    value={approvalReason}
                    onChange={(e) => {
                      setApprovalReason(e.target.value);
                      if (amendValidationError) setAmendValidationError(null);
                    }}
                    placeholder={
                      hasDraftAmendments
                        ? 'Mandatory reason for adding/removing/changing SKU quantities...'
                        : 'Optional approval note (default applied if unchanged)...'
                    }
                    className={`flex-1 py-1.5 ${THEME_CLASSES.input}`}
                  />
                </div>
              </div>

              {/* Sticky Footer */}
              <div className="shrink-0 px-5 py-3 border-t border-border bg-surface flex flex-wrap items-center justify-between gap-3">
                <div className="font-mono tabular-nums">
                  <span className="text-[10px] uppercase tracking-wider text-fg-muted block font-sans">
                    Recalculated Order Total (GST-Incl.)
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-base font-bold text-fg-emphasized">
                      ₹{amendmentStats.newTotal.toLocaleString('en-IN')}
                    </span>
                    {totalDelta !== 0 && (
                      <span
                        className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                          totalDelta < 0
                            ? 'bg-success-subtle text-success-fg'
                            : 'bg-warning-subtle text-warning-fg'
                        }`}
                      >
                        {totalDelta > 0 ? `+₹${totalDelta.toLocaleString('en-IN')}` : `-₹${Math.abs(totalDelta).toLocaleString('en-IN')}`}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setActiveAmendingOrder(null)}
                    className={THEME_CLASSES.buttonSecondary}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={amendedDraftLines.length === 0}
                    className={THEME_CLASSES.buttonPrimary}
                  >
                    <Check size={14} /> Approve Amended Order
                  </button>
                </div>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Order Detail Modal */}
      {selectedOrderDetail && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden`}>
            <div className="shrink-0 px-5 py-3.5 border-b border-border flex items-start justify-between">
              <div>
                <h3 className={THEME_CLASSES.heading2}>
                  Order Details: {selectedOrderDetail.order_number}
                </h3>
                <p className={THEME_CLASSES.bodyMuted}>
                  Client: {selectedOrderDetail.retailer_name_raw} • Channel: {selectedOrderDetail.channel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrderDetail(null)}
                className="p-1 text-fg-muted hover:text-fg rounded-lg hover:bg-muted cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 min-h-0 px-5 py-3 overflow-y-auto space-y-3">
              <DeliveryQuantityAdjustedCallout order={selectedOrderDetail} skus={skus} />
              <div className="border border-border rounded-xl overflow-hidden bg-surface">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-muted border-b border-border text-[10px] uppercase tracking-wider text-fg-subtle font-bold">
                    <tr>
                      <th className="py-2 px-3">SKU Name</th>
                      <th className="py-2 px-2.5 text-center">GST %</th>
                      <th className="py-2 px-2.5 text-right">PTR</th>
                      <th className="py-2 px-2.5 text-right">Qty</th>
                      <th className="py-2 px-2.5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border font-mono tabular-nums">
                    {selectedOrderDetail.lines?.map((line, idx) => {
                      const skuObj = skus.find((s) => s.id === line.sku_id);
                      const taxRate = resolveLineTaxRate(line, skuObj) ?? 0;
                      const effectiveQty = line.verified_quantity ?? line.quantity;
                      return (
                        <tr key={line.id || idx} className="hover:bg-muted/30">
                          <td className="py-2 px-3 font-sans font-semibold text-fg-emphasized">
                            {line.sku_name}
                          </td>
                          <td className="py-2 px-2.5 text-center">
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-info-subtle text-info-fg border border-info-border font-semibold">
                              {taxRate}%
                            </span>
                          </td>
                          <td className="py-2 px-2.5 text-right text-fg-muted">
                            ₹{(Number(line.unit_price) || 0).toLocaleString('en-IN')}
                          </td>
                          <td className="py-2 px-2.5 text-right font-semibold text-fg-emphasized">
                            {effectiveQty}
                          </td>
                          <td className="py-2 px-2.5 text-right font-bold text-success-fg">
                            ₹{Math.round(line.total).toLocaleString('en-IN')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="shrink-0 px-5 py-3 border-t border-border bg-surface flex justify-between items-center text-xs font-mono">
              <span className="text-fg-muted flex items-center gap-1.5">
                Status: <span className={getStatusBadgeClasses(selectedOrderDetail.status)}>{selectedOrderDetail.status}</span>
              </span>
              <div className="flex items-center gap-3">
                <span className="text-sm font-bold text-fg-emphasized tabular-nums">
                  Grand Total: ₹{selectedOrderDetail.total_amount.toLocaleString('en-IN')}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedOrderDetail(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      {isOnboardingModalOpen && (
        <BEDistributorOnboardingModal
          isOpen={isOnboardingModalOpen}
          onClose={() => setIsOnboardingModalOpen(false)}
          onSuccess={(client, proceedToOrder) => {
            if (proceedToOrder) {
              handleOpenPunchForClient(client.id);
            }
          }}
        />
      )}

      {isPunchModalOpen && (
        <BEDistributorOrderPunchModal
          isOpen={isPunchModalOpen}
          onClose={() => {
            setIsPunchModalOpen(false);
            setSelectedPunchClientId(undefined);
          }}
          initialClientId={selectedPunchClientId}
          onOpenOnboarding={() => {
            setIsPunchModalOpen(false);
            setIsOnboardingModalOpen(true);
          }}
        />
      )}
    </div>
  );
};
