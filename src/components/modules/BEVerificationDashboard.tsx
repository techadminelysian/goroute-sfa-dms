import React, { useState, useMemo, useEffect } from 'react';
import { useAppStore } from '../../data/store';
import { Order, OrderLine, Retailer, User, DispatchPoint, OrderInvoicingType } from '../../types';
import {
  isOrderAssignedToBE,
  isOrderUnassignedToAnyBE,
  recalculateOrderInclusiveTax,
  resolveEffectiveOrderSourceRole,
  resolveLineTaxRate,
  resolveMasterInclusivePtr,
  resolveOrderPrePoEditable,
} from '../../utils/caRoutingLogic';
import { resolveOrderCreditExposure } from '../../utils/creditLedger';
import {
  doesOrderBelongToDispatchPoint,
  getDispatchPointDisplayLabel,
  getEffectiveLineCompanyId,
  resolveOrderPrimaryDispatchPointId,
  UNMAPPED_DISPATCH_POINT_ID,
  UNMAPPED_DISPATCH_POINT_LABEL,
} from '../../utils/dispatchRouting';
import {
  buildSalesRepRemittanceSummaries,
} from '../../utils/salesRepMetrics';
import { resolveDisplayUserCode } from '../../utils/userCode';
import { evaluateLineExpectedClaim } from '../../utils/claimAccrual';
import { formatBestISTDateTime, sortNewestFirst } from '../../utils/dateFormat';
import { formatINR } from '../../utils/currency';
import { TestRunnerModal } from '../common/TestRunnerModal';
import { TablePagination, AllowedPageSize } from '../common/TablePagination';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Edit3,
  Building,
  UserCheck,
  Truck,
  DollarSign,
  Search,
  Filter,
  Users,
  Lock,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  FileSpreadsheet,
  Check,
  RefreshCw,
  Send,
  FileCheck,
  Coins,
  Receipt,
  Plus,
  Trash2,
  X,
  MoreVertical,
} from 'lucide-react';

interface BEVerificationDashboardProps {
  onOrderProcessed?: () => void;
}

export const BEVerificationDashboard: React.FC<BEVerificationDashboardProps> = ({ onOrderProcessed }) => {
  const {
    orders = [],
    invoices = [],
    payments = [],
    salesRepRemittanceLedger = [],
    users = [],
    retailers = [],
    distributors = [],
    dispatchPoints = [],
    companies = [],
    skus = [],
    activeTenantSettings,
    currentUser,
    activeRole,
    verifyAndApproveOrderByBilling,
    cancelOrderByBilling,
    updateCAAssignments,
    setOrderInvoicingType,
    updateOrder,
  } = useAppStore();

  // State
  const [statusFilter, setStatusFilter] = useState<'PENDING_VERIFICATION' | 'ALL' | 'VERIFIED' | 'CANCELLED'>('PENDING_VERIFICATION');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedDPFilter, setSelectedDPFilter] = useState<string>('ALL');
  const [selectedRaiserRoleFilter, setSelectedRaiserRoleFilter] = useState<'ALL' | 'COMMISSION_AGENT' | 'SALES_EXECUTIVE' | 'DISTRIBUTOR' | 'INSTITUTIONAL' | 'DIRECT'>('ALL');
  const [ordersPage, setOrdersPage] = useState<number>(1);
  const [ordersPageSize, setOrdersPageSize] = useState<AllowedPageSize>(20);
  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});
  const [openActionMenuOrderId, setOpenActionMenuOrderId] = useState<string | null>(null);

  useEffect(() => {
    if (!openActionMenuOrderId) return;
    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && target.closest('[data-verify-order-action-menu]')) return;
      setOpenActionMenuOrderId(null);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenActionMenuOrderId(null);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [openActionMenuOrderId]);

  // Full SKU Line-Item Amendment & Approval Modal
  const [activeAmendingOrder, setActiveAmendingOrder] = useState<Order | null>(null);
  const [amendedDraftLines, setAmendedDraftLines] = useState<OrderLine[]>([]);
  const [skuSearchQuery, setSkuSearchQuery] = useState<string>('');
  const [selectedAddSkuId, setSelectedAddSkuId] = useState<string>('');
  const [amendValidationError, setAmendValidationError] = useState<string | null>(null);
  const [approvalReason, setApprovalReason] = useState<string>('Approved within verified credit parameters');
  const [amendingInvoicingType, setAmendingInvoicingType] = useState<OrderInvoicingType>('REGISTERED_GST');

  // Direct Approval Modal (requires Invoicing Type selection if not already marked)
  const [activeApprovingOrder, setActiveApprovingOrder] = useState<Order | null>(null);
  const [selectedInvoicingTypeForApproval, setSelectedInvoicingTypeForApproval] = useState<OrderInvoicingType | null>(null);

  // Cancellation Modal
  const [activeCancellingOrder, setActiveCancellingOrder] = useState<Order | null>(null);
  const [cancellationReason, setCancellationReason] = useState<string>('Credit limit exposure exceeded');

  // Bulk Raiser Re-assignment Modal (BE Absence Re-route)
  const [isReassignmentModalOpen, setIsReassignmentModalOpen] = useState(false);
  const [isTestModalOpen, setIsTestModalOpen] = useState(false);
  const [selectedAgentsForReassign, setSelectedAgentsForReassign] = useState<string[]>([]);
  const [targetBEForReassign, setTargetBEForReassign] = useState<string>('');
  const [targetDPForReassign, setTargetDPForReassign] = useState<string>('');
  const [reassignmentFeedback, setReassignmentFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(null);

  // Identify Billing Executives
  const billingExecutives = useMemo(() => {
    return users.filter((u) => u.role === 'BILLING');
  }, [users]);

  const activeAvailableBEs = useMemo(() => {
    return billingExecutives.filter(
      (u) => u.is_active !== false && u.leave_status !== 'ON_LEAVE'
    );
  }, [billingExecutives]);

  // Identify Commission Agents
  const commissionAgents = useMemo(() => {
    return users.filter((u) => u.role === 'COMMISSION_AGENT');
  }, [users]);

  // Desk Selection: 'ALL' (Consolidated queue across all BEs) or specific BE user ID
  // Strictly enforce: Billing Executive user CANNOT access supervisor selector and is locked to their assigned desk
  const isBillingUser = currentUser?.role === 'BILLING' || activeRole === 'BILLING';
  const isSupervisorRole =
    !isBillingUser &&
    (currentUser?.role === 'ADMIN' ||
      currentUser?.role === 'SUB_ADMIN' ||
      (!currentUser && (activeRole === 'ADMIN' || activeRole === 'SUB_ADMIN')));
  const canMutateOrderVerification = isBillingUser || isSupervisorRole;

  const defaultBEFilter = isBillingUser
    ? (currentUser?.id || '')
    : 'ALL';

  const [selectedBEFilter, setSelectedBEFilter] = useState<string>(defaultBEFilter);

  // Effective BE Desk Filter: If logged in as BE, strictly lock to their user ID (never fall back to another BE)
  const effectiveBEDeskFilter = isBillingUser ? (currentUser?.id || '') : selectedBEFilter;

  // Current BE Profile & ID
  const selectedBEUser = useMemo(() => {
    if (!effectiveBEDeskFilter || effectiveBEDeskFilter === 'ALL') return null;
    return billingExecutives.find((u) => u.id === effectiveBEDeskFilter) || users.find((u) => u.id === effectiveBEDeskFilter);
  }, [effectiveBEDeskFilter, billingExecutives, users]);

  const effectiveCurrentBEId =
    selectedBEUser?.id ||
    (isBillingUser ? currentUser?.id || '' : activeAvailableBEs[0]?.id || '');

  const effectiveCurrentBEName =
    effectiveBEDeskFilter === 'ALL'
      ? 'All BE Desks (Consolidated)'
      : selectedBEUser?.name || currentUser?.name || 'Assigned BE Desk';

  // Order Raisers mapped to selected Billing Executive (or all if ALL selected)
  const assignedCAs = useMemo(() => {
    return users.filter(
      (u) => u.role === 'COMMISSION_AGENT' && (effectiveBEDeskFilter === 'ALL' || u.billing_executive_id === effectiveBEDeskFilter)
    );
  }, [users, effectiveBEDeskFilter]);

  const assignedSEs = useMemo(() => {
    return users.filter(
      (u) => u.role === 'SALES_EXECUTIVE' && (effectiveBEDeskFilter === 'ALL' || u.billing_executive_id === effectiveBEDeskFilter)
    );
  }, [users, effectiveBEDeskFilter]);

  const assignedDistributors = useMemo(() => {
    const distUsers = users.filter(
      (u) => u.role === 'DISTRIBUTOR' && (effectiveBEDeskFilter === 'ALL' || u.billing_executive_id === effectiveBEDeskFilter)
    );
    const distClients = distributors.filter(
      (d) => effectiveBEDeskFilter === 'ALL' || d.billing_executive_id === effectiveBEDeskFilter
    );
    return {
      users: distUsers,
      clients: distClients,
      totalCount: distUsers.length + distClients.length,
    };
  }, [users, distributors, effectiveBEDeskFilter]);

  // Filter Orders: strictly to selected Billing Executive's mapped raisers (or all BEs if ALL selected)
  const filteredOrders = useMemo(() => {
    return sortNewestFirst(orders.filter((o) => {
      // 1. BE Filter: Strictly orders from selected BE's mapped raisers, or UNASSIGNED exception queue, or ALL for supervisors
      if (effectiveBEDeskFilter === 'UNASSIGNED') {
        if (!isOrderUnassignedToAnyBE(o, users, distributors)) return false;
      } else if (effectiveBEDeskFilter !== 'ALL') {
        if (!isOrderAssignedToBE(o, effectiveBEDeskFilter, users, distributors)) return false;
      }

      // 1b. Raiser Role Filter
      if (selectedRaiserRoleFilter !== 'ALL') {
        const resolvedRole = resolveEffectiveOrderSourceRole(o, users, distributors);
        if (selectedRaiserRoleFilter === 'INSTITUTIONAL') {
          if (o.channel !== 'INSTITUTIONAL') return false;
        } else if (selectedRaiserRoleFilter === 'DIRECT') {
          if (resolvedRole !== 'BE_DIRECT') return false;
        } else if (resolvedRole !== selectedRaiserRoleFilter) {
          return false;
        }
      }

      // 2. DP Filter (Strictly resolved via Principal Company -> Dispatch Point)
      if (selectedDPFilter !== 'ALL') {
        if (!doesOrderBelongToDispatchPoint(o, selectedDPFilter, companies, skus, dispatchPoints)) return false;
      }

      // 3. Status Filter
      const postVerifiedStatuses = ['VERIFIED', 'VERIFIED_BY_BILLING', 'CONFIRMED', 'APPROVED', 'PO_GENERATED', 'PUNCHED_TO_PRINCIPAL', 'PRINCIPAL_DISPATCHED'];
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'VERIFIED') {
          if (!postVerifiedStatuses.includes(o.status) && !o.verified_at) return false;
          if (o.status === 'CANCELLED') return false;
        } else if (statusFilter === 'PENDING_VERIFICATION') {
          const isVerified = postVerifiedStatuses.includes(o.status) || Boolean(o.verified_at);
          const isTerminated = o.status === 'CANCELLED' || o.status === 'INVOICED' || o.status === 'DISPATCHED' || o.status === 'DELIVERED';
          if (isVerified || isTerminated) return false;
        } else if (o.status !== statusFilter) {
          return false;
        }
      }

      // 4. Search Query
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const retName = (o.retailer_name_raw || '').toLowerCase();
        const ordNo = (o.order_number || '').toLowerCase();
        const agentName = (o.commission_agent_name || '').toLowerCase();
        const raiserName = (o.order_raiser_name || '').toLowerCase();
        const beatName = (o.beat_name || '').toLowerCase();
        if (!retName.includes(q) && !ordNo.includes(q) && !agentName.includes(q) && !raiserName.includes(q) && !beatName.includes(q)) {
          return false;
        }
      }

      return true;
    }));
  }, [orders, effectiveBEDeskFilter, users, distributors, selectedRaiserRoleFilter, selectedDPFilter, statusFilter, searchTerm]);

  const totalOrderPages = Math.max(1, Math.ceil(filteredOrders.length / ordersPageSize));
  const safeOrdersPage = Math.min(ordersPage, totalOrderPages);
  const paginatedOrders = useMemo(() => {
    const startIdx = (safeOrdersPage - 1) * ordersPageSize;
    return filteredOrders.slice(startIdx, startIdx + ordersPageSize);
  }, [filteredOrders, safeOrdersPage, ordersPageSize]);

  useEffect(() => {
    if (ordersPage > totalOrderPages) {
      setOrdersPage(1);
    }
  }, [ordersPage, totalOrderPages]);

  const toggleOrderExpanded = (orderId: string) => {
    setExpandedOrderIds((prev) => ({
      ...prev,
      [orderId]: !prev[orderId],
    }));
  };

  // Handle Opening Full SKU Line-Item Amendment Modal (Strictly Pre-PO)
  const handleOpenAmendmentModal = (order: Order) => {
    if (!resolveOrderPrePoEditable(order.status)) {
      setReassignmentFeedback({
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
    const defaultType: OrderInvoicingType =
      order.order_invoicing_type || (ret?.gstin ? 'REGISTERED_GST' : 'UNREGISTERED_CASH');
    setAmendingInvoicingType(defaultType);
  };

  // Active Principal Company SKU catalog available to add to the currently amended order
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

  // Keep selectedAddSkuId synced with filtered catalog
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

  // Submit Full Amended Approval (Persists updated items & totals to Firestore + Server)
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

    const approverBEId = activeAmendingOrder.billing_executive_id || effectiveCurrentBEId;
    const res = await verifyAndApproveOrderByBilling(
      activeAmendingOrder.id,
      approverBEId,
      trimmedReason || 'Verified and approved after BE order review',
      amendedLinesPayload,
      amendingInvoicingType
    );

    if (res && !res.success) {
      setAmendValidationError(res.error || 'Unable to verify order.');
      return;
    }

    setActiveAmendingOrder(null);
    setAmendedDraftLines([]);
    setAmendValidationError(null);
    if (onOrderProcessed) onOrderProcessed();
  };

  // Direct Full Approval
  const handleDirectFullApproval = async (order: Order) => {
    if (!resolveOrderPrePoEditable(order.status)) {
      setReassignmentFeedback({
        type: 'error',
        message: `Order #${order.order_number} (${order.status}) has already passed Pre-PO verification and is locked.`,
      });
      return;
    }
    // If invoicing type already marked by BE on card
    if (order.order_invoicing_type) {
      const exposure = resolveOrderCreditExposure({
        order,
        retailers,
        distributors,
        users,
        orders,
        invoices,
        payments,
        defaultCreditLimit: activeTenantSettings?.credit_limit_default,
      });

      const reason =
        exposure.creditTracked !== false && exposure.isExceeded
          ? `Approved with Credit Limit Override (Fund Shortage: ₹${(exposure.fundShortage || 0).toLocaleString('en-IN')})`
          : 'Approved in Full';

      const approverBEId = order.billing_executive_id || effectiveCurrentBEId;
      const res = await verifyAndApproveOrderByBilling(
        order.id,
        approverBEId,
        reason,
        undefined,
        order.order_invoicing_type
      );
      if (res && !res.success) {
        setReassignmentFeedback({ type: 'error', message: res.error || 'Unable to approve order.' });
        return;
      }
      if (onOrderProcessed) onOrderProcessed();
    } else {
      // Must mark type before approving! Prompt BE in modal
      setActiveApprovingOrder(order);
      const retailer = retailers.find((r) => r.id === order.retailer_id);
      setSelectedInvoicingTypeForApproval(retailer?.gstin ? 'REGISTERED_GST' : 'UNREGISTERED_CASH');
    }
  };

  // Confirm Approval from Invoicing Type Modal
  const handleConfirmApprovalWithInvoicingType = async () => {
    if (!activeApprovingOrder || !selectedInvoicingTypeForApproval) return;
    if (!resolveOrderPrePoEditable(activeApprovingOrder.status)) {
      setReassignmentFeedback({
        type: 'error',
        message: `Order #${activeApprovingOrder.order_number} (${activeApprovingOrder.status}) is already locked post-PO.`,
      });
      setActiveApprovingOrder(null);
      return;
    }
    const exposure = resolveOrderCreditExposure({
      order: activeApprovingOrder,
      retailers,
      distributors,
      users,
      orders,
      invoices,
      payments,
      defaultCreditLimit: activeTenantSettings?.credit_limit_default,
    });

    const reason =
      exposure.creditTracked !== false && exposure.isExceeded
        ? `Approved with Credit Limit Override (Fund Shortage: ₹${(exposure.fundShortage || 0).toLocaleString('en-IN')})`
        : 'Approved in Full';

    const approverBEId = activeApprovingOrder.billing_executive_id || effectiveCurrentBEId;
    const res = await verifyAndApproveOrderByBilling(
      activeApprovingOrder.id,
      approverBEId,
      reason,
      undefined,
      selectedInvoicingTypeForApproval
    );
    setActiveApprovingOrder(null);
    if (res && !res.success) {
      setReassignmentFeedback({ type: 'error', message: res.error || 'Unable to approve order.' });
      return;
    }
    if (onOrderProcessed) onOrderProcessed();
  };

  // Submit Cancellation
  const handleSubmitCancellation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCancellingOrder || !cancellationReason.trim()) return;

    const cancelBEId = activeCancellingOrder.billing_executive_id || effectiveCurrentBEId;
    cancelOrderByBilling(activeCancellingOrder.id, cancelBEId, cancellationReason.trim());
    setActiveCancellingOrder(null);
    if (onOrderProcessed) onOrderProcessed();
  };

  // Bulk Re-assignment Submit
  const handleBulkReassignSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedAgentsForReassign.length === 0) {
      setReassignmentFeedback({ type: 'error', message: 'Please select at least one Commission Agent to reassign.' });
      return;
    }

    updateCAAssignments(
      selectedAgentsForReassign,
      targetBEForReassign || undefined,
      targetDPForReassign || undefined
    );

    setIsReassignmentModalOpen(false);
    setSelectedAgentsForReassign([]);
    setReassignmentFeedback({ type: 'success', message: 'Updated Commission Agent routing assignments.' });
  };

  // Calculate live preview totals & live credit exposure in amendment modal
  const amendmentStats = useMemo(() => {
    if (!activeAmendingOrder) {
      return {
        newProductValue: 0,
        newTaxAmount: 0,
        newTotal: 0,
        difference: 0,
        totalUnits: 0,
        revisedExposure: null as ReturnType<typeof resolveOrderCreditExposure> | null,
      };
    }

    const inclusive = recalculateOrderInclusiveTax(amendedDraftLines, skus, { useVerifiedQty: true });
    const newProductValue = inclusive.taxableSubtotal;
    const newTaxAmount = inclusive.taxAmount;
    const newTotal = inclusive.totalAmount;
    const totalUnits = amendedDraftLines.reduce(
      (s, l) => s + (Number(l.verified_quantity ?? l.quantity) || 0),
      0
    );
    const diff = Math.round(((activeAmendingOrder.total_amount || 0) - newTotal) * 100) / 100;
    const revisedExposure = resolveOrderCreditExposure({
      order: activeAmendingOrder,
      overrideOrderValue: newTotal,
      retailers,
      distributors,
      users,
      orders,
      invoices,
      payments,
      defaultCreditLimit: activeTenantSettings?.credit_limit_default,
    });
    return { newProductValue, newTaxAmount, newTotal, difference: diff, totalUnits, revisedExposure };
  }, [activeAmendingOrder, amendedDraftLines, skus, retailers, distributors, users, orders, invoices, payments, activeTenantSettings?.credit_limit_default]);

  return (
    <div className="space-y-6">
      {reassignmentFeedback && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between ${
            reassignmentFeedback.type === 'error'
              ? 'bg-destructive-subtle border-destructive-border text-destructive-fg'
              : 'bg-success-subtle border-success-border text-success-fg'
          }`}
        >
          <span>{reassignmentFeedback.message}</span>
          <button
            type="button"
            onClick={() => setReassignmentFeedback(null)}
            className="text-xs font-bold opacity-80 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
      {/* Top Header & Overview Banner */}
      <div className={`p-4 ${THEME_CLASSES.card} flex flex-wrap items-center justify-between gap-4`}>
        <div className="flex items-start gap-3">
          <div className="p-2.5 bg-brand-subtle text-brand-fg rounded-xl border border-brand-border">
            <UserCheck size={22} />
          </div>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-brand-fg">
              Raiser-to-BE Mapping & Verification Engine (CFS • Sales Executive • Distributor)
            </div>
            <h2 className={`${THEME_CLASSES.heading2} mt-0.5`}>
              Billing Executive Order Verification & Credit Exposure Dashboard
            </h2>
          </div>
        </div>
      </div>

      {/* Read-Only Sales Rep Pending Remittance Strip (BE gets visibility; Accountant/Admin verify) */}
      {(() => {
        const effectiveTenantId =
          currentUser?.tenant_id || companies[0]?.tenant_id || orders[0]?.tenant_id || 'tenant_ms_enterprises';
        const repSummaries = buildSalesRepRemittanceSummaries({
          tenantId: effectiveTenantId,
          users,
          orders,
          payments,
          remittanceLedger: salesRepRemittanceLedger,
          companies,
          dispatchPoints,
        });
        if (repSummaries.length === 0) return null;
        const totalPendingRemittance = repSummaries.reduce((s, r) => s + r.pendingRemittance, 0);
        return (
          <div className={`p-3.5 ${THEME_CLASSES.card} space-y-2.5 text-xs`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Coins size={15} className="text-info-fg" />
                <span className="font-bold text-fg-emphasized">
                  Sales Rep Cash Accountability (Pending Remittance)
                </span>
                <span className={THEME_CLASSES.badgeNeutral}>
                  <Lock size={10} className="text-warning-fg" /> Read-Only Visibility • Accountant / Admin Verifies
                </span>
              </div>
              <div className="font-mono tabular-nums font-bold text-warning-fg">
                Total Owed: ₹{totalPendingRemittance.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {repSummaries.map((rep) => (
                <div
                  key={rep.rep.id}
                  className="p-2.5 bg-muted border border-border rounded-xl flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-fg-emphasized truncate">{rep.rep.name}</div>
                    <div className="text-[11px] text-fg-muted font-mono tabular-nums">
                      Picked: ₹{rep.totalDispatchedStockValue.toLocaleString('en-IN')} • Remitted: ₹{rep.totalVerifiedRemitted.toLocaleString('en-IN')}
                    </div>
                    <div className="text-[11px] text-info-fg font-mono tabular-nums">
                      MTD: ₹{rep.mtdSales.toLocaleString('en-IN')} / ₹{rep.monthlyTarget.toLocaleString('en-IN')} ({rep.targetAchievementPct}%)
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[10px] text-fg-subtle">Pending</div>
                    <div
                      className={`font-mono tabular-nums font-bold text-sm ${
                        rep.pendingRemittance > 0 ? 'text-warning-fg' : 'text-success-fg'
                      }`}
                    >
                      ₹{rep.pendingRemittance.toLocaleString('en-IN')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {/* Filter and Switcher Bar */}
      <div className={`p-3 ${THEME_CLASSES.card} flex flex-wrap items-center justify-between gap-3 text-xs`}>
        {/* Search */}
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <Search size={14} className="absolute left-3 top-2.5 text-fg-subtle" />
          <input
            type="text"
            placeholder="Search by store, raiser, CA, beat, or order #..."
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setOrdersPage(1);
            }}
            className={`w-full pl-9 pr-3 py-1.5 ${THEME_CLASSES.input}`}
          />
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Active Desk Queue Selector (Supervisor) or Read-Only Desk Badge (Billing Executive) */}
          {isSupervisorRole ? (
            <div className="flex items-center gap-1.5 bg-brand-subtle border border-brand-border rounded-xl px-2.5 py-1.5 text-xs text-brand-fg">
              <UserCheck size={14} className="text-brand-fg shrink-0" />
              <span className="font-semibold text-[11px]">BE Desk:</span>
              <select
                aria-label="Select BE Desk Queue"
                value={selectedBEFilter}
                onChange={(e) => {
                  setSelectedBEFilter(e.target.value);
                  setOrdersPage(1);
                }}
                className="bg-surface border border-brand-border rounded-lg px-2 py-1 text-xs text-fg-emphasized font-bold focus:outline-none focus:border-brand-solid cursor-pointer"
              >
                <option value="ALL">All BE Desks (Consolidated • {orders.length} Orders)</option>
                <option value="UNASSIGNED">
                  Unassigned Exception Queue ({orders.filter((o) => isOrderUnassignedToAnyBE(o, users, distributors)).length})
                </option>
                {billingExecutives.map((be) => {
                  const countCA = users.filter((u) => u.role === 'COMMISSION_AGENT' && u.billing_executive_id === be.id).length;
                  const countSE = users.filter((u) => u.role === 'SALES_EXECUTIVE' && u.billing_executive_id === be.id).length;
                  const countDist = users.filter((u) => u.role === 'DISTRIBUTOR' && u.billing_executive_id === be.id).length +
                    distributors.filter((d) => d.billing_executive_id === be.id).length;
                  return (
                    <option key={be.id} value={be.id}>
                      {be.name} ({countCA} CFS • {countSE} SE • {countDist} Dist)
                    </option>
                  );
                })}
              </select>
              <span className="text-brand-fg/80 ml-1 text-[11px] hidden md:inline font-medium">
                ({assignedCAs.length} CFS • {assignedSEs.length} SE • {assignedDistributors.totalCount} Dist)
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 bg-brand-subtle border border-brand-border rounded-xl px-2.5 py-1.5 text-xs text-brand-fg">
              <Lock size={13} className="text-brand-fg shrink-0" />
              <span className="font-semibold text-[11px]">BE Desk:</span>
              <span className="bg-surface border border-brand-border rounded-lg px-2.5 py-1 text-xs text-fg-emphasized font-bold flex items-center gap-1.5">
                {currentUser?.name || effectiveCurrentBEName}
              </span>
              <span className="text-brand-fg/80 ml-1 text-[11px] hidden md:inline font-medium">
                ({assignedCAs.length} CFS • {assignedSEs.length} SE • {assignedDistributors.totalCount} Dist)
              </span>
            </div>
          )}

          {/* Raiser Role Filter */}
          <div className="flex items-center gap-1.5">
            <span className="text-fg-muted text-[11px] font-semibold">Raiser Role:</span>
            <select
              value={selectedRaiserRoleFilter}
              onChange={(e) => {
                setSelectedRaiserRoleFilter(e.target.value as any);
                setOrdersPage(1);
              }}
              className={`${THEME_CLASSES.select} py-1.5 font-medium`}
            >
              <option value="ALL">All Raisers (CFS • SE • Dist • Inst • Direct)</option>
              <option value="COMMISSION_AGENT">CFS (Commission Agents)</option>
              <option value="SALES_EXECUTIVE">Sales Executives</option>
              <option value="DISTRIBUTOR">Distributors</option>
              <option value="INSTITUTIONAL">Institutions</option>
              <option value="DIRECT">Direct BE Orders</option>
            </select>
          </div>

          {/* DP Selector */}
          <div className="flex items-center gap-1.5">
            <span className="text-fg-muted text-[11px] font-semibold">Dispatch Point:</span>
            <select
              value={selectedDPFilter}
              onChange={(e) => {
                setSelectedDPFilter(e.target.value);
                setOrdersPage(1);
              }}
              className={`${THEME_CLASSES.select} py-1.5 font-medium`}
            >
              <option value="ALL">All Dispatch Points</option>
              {dispatchPoints.map((dp) => (
                <option key={dp.id} value={dp.id}>
                  {dp.name} ({dp.code})
                </option>
              ))}
              <option value={UNMAPPED_DISPATCH_POINT_ID}>Unmapped Dispatch Point</option>
            </select>
          </div>

          {/* Status Selector */}
          <div className="flex items-center gap-1.5">
            <span className="text-fg-muted text-[11px] font-semibold">Status:</span>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as any);
                setOrdersPage(1);
              }}
              className={`${THEME_CLASSES.select} py-1.5 font-medium`}
            >
              <option value="PENDING_VERIFICATION">Pending Verification</option>
              <option value="ALL">All Statuses</option>
              <option value="VERIFIED">Verified & Approved</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>
        </div>
      </div>

      {/* Orders List — Default-Collapsed Rows (Expand on Click) */}
      {filteredOrders.length === 0 ? (
        <div className={`p-12 text-center ${THEME_CLASSES.card} space-y-2`}>
          <CheckCircle2 size={36} className="mx-auto text-brand-fg/60" />
          <div className="text-fg-emphasized font-bold text-sm">No orders matching current filter criteria.</div>
          <div className="text-xs text-fg-muted">
            No pending orders found in {effectiveCurrentBEName}&apos;s verification queue.
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className={`${THEME_CLASSES.card} divide-y divide-border`}>
            {/* Sticky Table Header Row (Identical Grid Columns to Collapsed Rows) */}
            <div
              className="sticky top-0 z-10 grid grid-cols-[32px_2.3fr_1.3fr_1.3fr_190px] items-center gap-3 px-4 py-2.5 bg-muted border-b border-border rounded-t-xl text-[10px] font-bold uppercase tracking-wider text-fg-subtle select-none"
              role="row"
            >
              <div aria-hidden="true" />
              <div className="min-w-0 truncate">Order &amp; Raiser</div>
              <div className="min-w-0 truncate">Value &amp; Volume</div>
              <div className="min-w-0 truncate">Credit Status</div>
              <div className="text-right">Actions</div>
            </div>

            {paginatedOrders.map((ord, idx) => {
              const retailer = retailers.find((r) => r.id === ord.retailer_id);
              const distributorObj = distributors.find((d) => d.id === ord.retailer_id);
              const resolvedDpId = resolveOrderPrimaryDispatchPointId(ord, companies, skus, dispatchPoints);
              const dp = resolvedDpId !== UNMAPPED_DISPATCH_POINT_ID
                ? dispatchPoints.find((d) => d.id === resolvedDpId)
                : undefined;
              const assignedBE = users.find((u) => u.id === ord.billing_executive_id);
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
              const isConfirmed = ord.status === 'CONFIRMED' || ord.status === 'PUNCHED_TO_PRINCIPAL' || ord.status === 'APPROVED';
              const isPrePoEditable = resolveOrderPrePoEditable(ord.status);
              const isVerified = ['VERIFIED', 'VERIFIED_BY_BILLING', 'CONFIRMED', 'APPROVED', 'PO_GENERATED', 'PUNCHED_TO_PRINCIPAL', 'PRINCIPAL_DISPATCHED'].includes(ord.status) || Boolean(ord.verified_at);
              const isCancelled = ord.status === 'CANCELLED';
              const isInvoiced = ord.status === 'INVOICED';
              const isNonCancellable = !isPrePoEditable || isVerified || isInvoiced || isCancelled || ['DISPATCHED', 'DELIVERED', 'PO_GENERATED'].includes(ord.status);
              const isPendingVerification = isPrePoEditable && !isVerified && !isCancelled && !isInvoiced && !['DISPATCHED', 'DELIVERED'].includes(ord.status);
              const isUnassigned = isOrderUnassignedToAnyBE(ord, users, distributors);
              const raiserRole = resolveEffectiveOrderSourceRole(ord, users, distributors);
              const raiserCreatorUser =
                (raiserRole === 'COMMISSION_AGENT' && ord.commission_agent_id
                  ? users.find((u) => u.id === ord.commission_agent_id)
                  : undefined) ||
                users.find((u) => u.id === ord.created_by_user_id);
              const partyUser =
                (raiserRole === 'COMMISSION_AGENT' && ord.commission_agent_id
                  ? users.find((u) => u.id === ord.commission_agent_id)
                  : undefined) ||
                users.find((u) => u.id === ord.retailer_id || (u.distributor_id && u.distributor_id === ord.retailer_id)) ||
                raiserCreatorUser;
              const displayUserCode = partyUser
                ? resolveDisplayUserCode(partyUser, '')
                : distributorObj?.code || retailer?.code || '';
              const resolvedRaiserName =
                ord.order_raiser_name ||
                (raiserRole === 'COMMISSION_AGENT' ? ord.commission_agent_name : undefined) ||
                raiserCreatorUser?.name ||
                (raiserRole === 'SALES_EXECUTIVE' ? 'Sales Rep' : raiserRole === 'DISTRIBUTOR' ? ord.retailer_name_raw : 'Raiser');
              const displayRaiserLabel = resolvedRaiserName || ord.retailer_name_raw || 'Order Raiser';
              const isOverCredit = exposure.creditTracked !== false && exposure.isExceeded;
              const isExpanded = Boolean(expandedOrderIds[ord.id]);
              const isActionMenuOpen = openActionMenuOrderId === ord.id;
              const isLastRow = idx === paginatedOrders.length - 1;
              const openMenuUpward = paginatedOrders.length >= 3 && idx >= paginatedOrders.length - 2;

              const totalUnits = (ord.lines || []).reduce(
                (sum, l) => sum + (Number(l.verified_quantity ?? l.quantity) || 0),
                0
              );
              const skuCount = (ord.lines || []).length;

              return (
                <div
                  key={`${ord.id || ord.order_number}_${idx}`}
                  className={`transition-colors ${
                    isCancelled ? 'opacity-65 bg-surface' : 'bg-surface'
                  } ${isLastRow ? 'rounded-b-xl' : ''}`}
                >
                  {/* Default-Collapsed Summary Row (Strict 5-Column Grid, Click Row or Chevron to Expand) */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleOrderExpanded(ord.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleOrderExpanded(ord.id);
                      }
                    }}
                    className={`group grid grid-cols-[32px_2.3fr_1.3fr_1.3fr_190px] items-center gap-3 px-4 py-2.5 min-h-[64px] cursor-pointer hover:bg-muted/50 transition-colors ${
                      isExpanded ? 'bg-muted/40 border-b border-border' : ''
                    } ${isLastRow && !isExpanded ? 'rounded-b-xl' : ''}`}
                  >
                    {/* Spacer / Expand-Collapse Chevron (32px) */}
                    <div className="flex items-center justify-center">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleOrderExpanded(ord.id);
                        }}
                        className="w-7 h-7 flex items-center justify-center rounded-lg border border-border bg-muted text-fg-muted hover:text-fg-emphasized hover:border-border-strong transition-colors shrink-0 cursor-pointer"
                        title={isExpanded ? 'Collapse items' : 'Expand / View Items'}
                        aria-expanded={isExpanded}
                      >
                        {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                    </div>

                    {/* Column 1: Order & Raiser (Strict 2-Line Layout) */}
                    <div className="min-w-0 flex flex-col justify-center">
                      <div className="flex items-center gap-1.5 flex-nowrap min-w-0 overflow-hidden">
                        <span className="font-mono font-bold text-fg-emphasized text-xs whitespace-nowrap shrink-0">
                          {ord.order_number}
                        </span>
                        <span
                          className={`${
                            ord.status === 'PENDING_VERIFICATION'
                              ? 'inline-flex items-center rounded-md border border-warning-border bg-warning-subtle text-warning-fg font-semibold'
                              : getStatusBadgeClasses(ord.status)
                          } text-[10px] px-1.5 py-0.5 leading-tight whitespace-nowrap shrink-0`}
                        >
                          {ord.status === 'PENDING_VERIFICATION' ? 'PENDING VERIFICATION' : ord.status.replace(/_/g, ' ')}
                        </span>
                        {ord.order_invoicing_type && (
                          <span
                            className={`inline-flex items-center rounded-md border text-[10px] font-semibold px-1.5 py-0.5 leading-tight whitespace-nowrap shrink-0 ${
                              ord.order_invoicing_type === 'REGISTERED_GST'
                                ? 'bg-brand-subtle text-brand-fg border-brand-border'
                                : 'bg-warning-subtle text-warning-fg border-warning-border'
                            }`}
                          >
                            {ord.order_invoicing_type === 'REGISTERED_GST' ? 'GST' : 'Cash'}
                          </span>
                        )}
                        {ord.is_locked && (
                          <Lock size={11} className="text-success-fg shrink-0" />
                        )}
                      </div>
                      <div className="text-[11px] text-fg-muted flex items-center gap-1.5 mt-0.5 min-w-0 whitespace-nowrap overflow-hidden">
                        <span className="font-semibold text-fg-emphasized truncate" title={displayRaiserLabel}>
                          {displayRaiserLabel}
                        </span>
                        {displayUserCode && (
                          <>
                            <span className="text-fg-subtle shrink-0">•</span>
                            <span className="font-mono text-fg-muted shrink-0">{displayUserCode}</span>
                          </>
                        )}
                        <span className="text-fg-subtle shrink-0">•</span>
                        <span className="text-fg-subtle whitespace-nowrap shrink-0 tabular-nums">
                          {formatBestISTDateTime([ord.created_at, ord.order_date])}
                        </span>
                      </div>
                    </div>

                    {/* Column 2: Value & Volume (2-Line, No Principal Company Name) */}
                    <div className="min-w-0 flex flex-col justify-center">
                      <div className="font-mono font-bold text-xs text-fg-emphasized tabular-nums whitespace-nowrap">
                        {formatINR(ord.total_amount)}
                      </div>
                      <div className="text-[11px] text-fg-muted group-hover:text-brand-fg transition-colors whitespace-nowrap mt-0.5 tabular-nums">
                        {skuCount} {skuCount === 1 ? 'SKU' : 'SKUs'} • {totalUnits} pcs
                      </div>
                    </div>

                    {/* Column 3: Credit Status (Single Aligned Pill) */}
                    <div className="min-w-0 flex items-center">
                      {exposure.creditTracked === false ? (
                        <span className={`${THEME_CLASSES.badgeInfo} whitespace-nowrap`}>No Credit Gate</span>
                      ) : isOverCredit ? (
                        <span className={`${THEME_CLASSES.badgeAlert} font-mono tabular-nums whitespace-nowrap`}>
                          Over Limit (-{formatINR(exposure.fundShortage)})
                        </span>
                      ) : (
                        <span className={`${THEME_CLASSES.badgeSuccess} whitespace-nowrap`}>
                          Credit Safe
                        </span>
                      )}
                    </div>

                    {/* Column 4: Actions (190px Right-Aligned Flex) */}
                    <div
                      className="flex items-center justify-end gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isPendingVerification ? (
                        canMutateOrderVerification ? (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDirectFullApproval(ord);
                              }}
                              className={`${THEME_CLASSES.buttonSuccess} gap-1 px-2 py-1.5 text-[11px] whitespace-nowrap shrink-0`}
                            >
                              <CheckCircle2 size={12} /> Approve
                            </button>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenAmendmentModal(ord);
                              }}
                              className="inline-flex items-center justify-center gap-1 bg-surface hover:bg-muted text-fg border border-border-strong font-medium rounded-lg px-2 py-1.5 text-[11px] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Edit3 size={12} /> Amend
                            </button>

                            {!isNonCancellable && (
                              <div className="relative shrink-0" data-verify-order-action-menu>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setOpenActionMenuOrderId((prev) => (prev === ord.id ? null : ord.id));
                                  }}
                                  className="w-7 h-7 flex items-center justify-center rounded-lg border border-transparent hover:border-border hover:bg-muted text-fg-muted hover:text-fg-emphasized transition-colors cursor-pointer"
                                  title="More actions"
                                  aria-label={`More actions for ${ord.order_number}`}
                                  aria-haspopup="menu"
                                  aria-expanded={isActionMenuOpen}
                                >
                                  <MoreVertical size={14} />
                                </button>

                                {isActionMenuOpen && (
                                  <div
                                    role="menu"
                                    onClick={(e) => e.stopPropagation()}
                                    className={`absolute right-0 z-30 min-w-[144px] rounded-lg border border-border bg-elevated shadow-[var(--shadow-modal)] p-1 ${
                                      openMenuUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setOpenActionMenuOrderId(null);
                                        setActiveCancellingOrder(ord);
                                        setCancellationReason(
                                          exposure.creditTracked !== false && exposure.fundShortage > 0
                                            ? `Credit limit exceeded — Fund Shortage of ${formatINR(exposure.fundShortage)}`
                                            : 'Order cancelled by Billing Executive'
                                        );
                                      }}
                                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium text-destructive-fg hover:bg-destructive-subtle transition-colors cursor-pointer whitespace-nowrap text-left"
                                    >
                                      <XCircle size={13} className="shrink-0" />
                                      <span>Cancel Order</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </>
                        ) : (
                          <span
                            className={`${THEME_CLASSES.badgeNeutral} whitespace-nowrap shrink-0`}
                            title="Read-only view: Only Billing Executives, Sub-Admin, or Admin can amend, approve, or cancel orders."
                          >
                            <Lock size={11} /> Read-Only
                          </span>
                        )
                      ) : !isCancelled ? (
                        <span
                          className={`${THEME_CLASSES.badgeInfo} whitespace-nowrap shrink-0`}
                          title="Stage 2 Pre-PO Lock: Quantities & SKU lines permanently locked after BE verification"
                        >
                          <Lock size={11} /> Pre-PO Locked
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Expanded Detail Drawer (SKU Breakdown, Routing, Credit & Invoicing Controls) */}
                  {isExpanded && (
                    <div className="p-4 bg-muted/25 space-y-3 border-t border-border/50">
                      {/* Routing & Credit Summary Strip */}
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                        <div className="grid grid-cols-3 gap-2 bg-surface p-2.5 rounded-xl border border-border text-[11px]">
                          <div>
                            <span className="text-fg-subtle block text-[10px]">Raiser / Source</span>
                            <span className="font-semibold text-fg-emphasized truncate block mt-0.5">
                              {resolvedRaiserName}
                            </span>
                          </div>
                          <div>
                            <span className="text-fg-subtle block text-[10px]">Assigned BE</span>
                            <span className="font-semibold text-brand-fg truncate block mt-0.5">
                              {assignedBE?.name || (isUnassigned ? 'Unassigned (Exception)' : 'Unassigned')}
                            </span>
                          </div>
                          <div>
                            <span className="text-fg-subtle block text-[10px]">Dispatch Point</span>
                            <span
                              className={`font-semibold truncate block mt-0.5 ${
                                dp ? 'text-info-fg' : 'text-warning-fg'
                              }`}
                            >
                              {dp ? getDispatchPointDisplayLabel(dp.id, dispatchPoints) : UNMAPPED_DISPATCH_POINT_LABEL}
                            </span>
                          </div>
                        </div>

                        {exposure.creditTracked === false ? (
                          <div className="p-2.5 rounded-xl border border-info-border bg-info-subtle text-xs flex items-center justify-between gap-2 text-info-fg">
                            <div className="flex items-center gap-2 font-semibold">
                              <UserCheck size={14} className="shrink-0" />
                              <span>Field Sales Executive Order • No Credit Limit Applied</span>
                            </div>
                            <span className="text-[11px] font-mono opacity-80">No Party Ledger</span>
                          </div>
                        ) : (
                          <div
                            className={`p-2.5 rounded-xl border text-[11px] font-mono tabular-nums grid grid-cols-3 sm:grid-cols-6 gap-2 items-center ${
                              isOverCredit
                                ? 'bg-destructive-subtle border-destructive-border text-destructive-fg'
                                : 'bg-success-subtle border-success-border text-success-fg'
                            }`}
                          >
                            <div>
                              <span className="text-fg-muted block text-[10px] font-sans">Limit</span>
                              <strong className="text-fg-emphasized">₹{exposure.creditLimit.toLocaleString('en-IN')}</strong>
                            </div>
                            <div>
                              <span className="text-fg-muted block text-[10px] font-sans">Prior Unpaid</span>
                              <strong className="text-warning-fg">₹{exposure.priorUnpaidOrders.toLocaleString('en-IN')}</strong>
                            </div>
                            <div>
                              <span className="text-fg-muted block text-[10px] font-sans">Order Value</span>
                              <strong className="text-info-fg">₹{exposure.newOrderValue.toLocaleString('en-IN')}</strong>
                            </div>
                            <div>
                              <span className="text-fg-muted block text-[10px] font-sans">Liability</span>
                              <strong className={isOverCredit ? 'text-destructive-fg' : 'text-fg-emphasized'}>
                                ₹{exposure.totalLiability.toLocaleString('en-IN')}
                              </strong>
                            </div>
                            <div>
                              <span className="text-fg-muted block text-[10px] font-sans">Remaining</span>
                              <strong className="text-success-fg">₹{exposure.remainingCredit.toLocaleString('en-IN')}</strong>
                            </div>
                            <div>
                              <span className="text-fg-muted block text-[10px] font-sans">Shortage</span>
                              <strong className={exposure.fundShortage > 0 ? 'text-destructive-fg' : 'text-fg-muted'}>
                                ₹{exposure.fundShortage.toLocaleString('en-IN')}
                              </strong>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Ordered SKU Line-Item Breakdown Table */}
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
                                <tr key={line.id} className="hover:bg-muted/30">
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

                      {/* Quick Invoicing Classification Toggle & Status Banner */}
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        {!isVerified && !isCancelled ? (
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="text-[11px] font-semibold text-fg-muted flex items-center gap-1">
                              <FileCheck size={13} className="text-brand-fg" />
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
                                <FileSpreadsheet size={12} /> Registered GST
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
                                <Coins size={12} /> Cash / Unregistered
                              </button>
                            </div>
                            {retailer?.gstin ? (
                              <span className="text-[11px] text-info-fg font-mono">GSTIN: {retailer.gstin}</span>
                            ) : (
                              <span className="text-[11px] text-fg-subtle">No GSTIN on file</span>
                            )}
                          </div>
                        ) : (
                          <div />
                        )}

                        <div className="text-[11px] text-fg-muted font-mono tabular-nums">
                          Excl. GST: ₹{(ord.taxable_subtotal ?? Math.max(0, (ord.total_amount || 0) - (ord.tax_amount || 0))).toLocaleString('en-IN')} • Incl. GST: ₹{(ord.tax_amount || 0).toLocaleString('en-IN')}
                        </div>
                      </div>

                      {/* Supervisor Inline BE Resolution for Unassigned Exception Orders */}
                      {isSupervisorRole && isUnassigned && (
                        <div className="p-2.5 bg-warning-subtle border border-warning-border rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-warning-fg font-semibold flex items-center gap-1.5">
                            <AlertTriangle size={13} className="shrink-0" />
                            Unmapped Order — Assign Billing Executive:
                          </span>
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (!e.target.value) return;
                              updateOrder(ord.id, { billing_executive_id: e.target.value });
                            }}
                            className={`${THEME_CLASSES.select} py-1 font-semibold cursor-pointer`}
                          >
                            <option value="">Select BE Desk...</option>
                            {activeAvailableBEs.map((be) => (
                              <option key={be.id} value={be.id}>
                                {be.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {/* Audit notes if already verified, confirmed, invoiced, or cancelled */}
                      {isVerified && (
                        <div className={`p-2.5 rounded-xl text-[11px] flex flex-wrap items-center justify-between gap-2 border ${
                          isConfirmed
                            ? 'bg-info-subtle border-info-border text-info-fg'
                            : 'bg-success-subtle border-success-border text-success-fg'
                        }`}>
                          <div className="flex items-center gap-1.5">
                            <CheckCircle2 size={13} className="shrink-0" />
                            <span>
                              {isConfirmed ? 'Confirmed' : 'Verified & Locked'} as{' '}
                              <strong className="text-fg-emphasized underline">
                                {ord.order_invoicing_type === 'REGISTERED_GST' ? 'Registered GST' : 'Unregistered Cash'}
                              </strong>{' '}
                              {(() => {
                                const verifierId = (ord.verified_by_user_id || '').trim();
                                const matchedVerifier = verifierId
                                  ? users.find(
                                      (u) =>
                                        u.id === verifierId ||
                                        (u.firestore_doc_id && u.firestore_doc_id === verifierId)
                                    )
                                  : undefined;
                                const displayVerifier = matchedVerifier?.name || verifierId || 'Desk';
                                const isOtherActor = Boolean(
                                  currentUser &&
                                    verifierId &&
                                    verifierId !== currentUser.id &&
                                    verifierId !== currentUser.firestore_doc_id &&
                                    (!matchedVerifier ||
                                      matchedVerifier.name.trim().toLowerCase() !==
                                        (currentUser.name || '').trim().toLowerCase())
                                );
                                return (
                                  <>
                                    by BE {displayVerifier}
                                    {isOtherActor && (
                                      <span className={`${THEME_CLASSES.badgeInfo} ml-2`}>
                                        Actioned by: {displayVerifier}
                                      </span>
                                    )}
                                  </>
                                );
                              })()}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {ord.be_approval_reason && (
                              <span className="italic text-fg-muted max-w-[240px] truncate">
                                "{ord.be_approval_reason}"
                              </span>
                            )}
                            {isConfirmed ? (
                              <span className={THEME_CLASSES.badgeInfo}>
                                {ord.fulfillment_source === 'DEPOT_STOCK' ? 'Depot Stock' : 'Principal PO'} • Dispatch Ready
                              </span>
                            ) : (
                              <span className={THEME_CLASSES.badgePending}>
                                Awaiting Principal PO / Depot Stock • Cancel Locked
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {Array.isArray(ord.be_amended_items) && ord.be_amended_items.length > 0 && (
                        <div className="p-2.5 bg-warning-subtle/50 border border-warning-border rounded-xl text-[11px] space-y-1.5">
                          <div className="font-bold text-warning-fg flex items-center gap-1.5">
                            <Edit3 size={12} /> Pre-PO BE Amendment Audit Log ({ord.be_amended_items.length} change{ord.be_amended_items.length > 1 ? 's' : ''})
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

                      {isInvoiced && (
                        <div className="p-2.5 bg-info-subtle border border-info-border rounded-xl text-[11px] text-info-fg flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <FileSpreadsheet size={13} className="shrink-0" />
                            <span>Invoiced &amp; Locked — Final Tax Invoice Generated.</span>
                          </div>
                          <span className={THEME_CLASSES.badgeInfo}>Invoiced</span>
                        </div>
                      )}

                      {isCancelled && (
                        <div className="p-2 bg-destructive-subtle border border-destructive-border rounded-xl text-[11px] text-destructive-fg flex items-center justify-between">
                          <span>✕ Cancelled by Billing Executive</span>
                          {ord.cancelled_reason && (
                            <span className="italic text-fg-muted max-w-[240px] truncate">
                              "{ord.cancelled_reason}"
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className={`${THEME_CLASSES.card} overflow-hidden`}>
            <TablePagination
              totalItems={filteredOrders.length}
              currentPage={safeOrdersPage}
              pageSize={ordersPageSize}
              onPageChange={setOrdersPage}
              onPageSizeChange={(nextSize) => {
                setOrdersPageSize(nextSize);
                setOrdersPage(1);
              }}
              itemLabel="orders"
              className="border-t-0 bg-surface"
            />
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL 1: COMPACT FIXED-HEIGHT AMEND & APPROVE ORDER MODAL     */}
      {/* ------------------------------------------------------------- */}
      {activeAmendingOrder && (() => {
        const ret = retailers.find((r) => r.id === activeAmendingOrder.retailer_id);
        const partyUser = users.find(
          (u) => u.id === activeAmendingOrder.retailer_id || u.distributor_id === activeAmendingOrder.retailer_id
        );
        const modalPartyCode = partyUser ? resolveDisplayUserCode(partyUser, '') : ret?.code || '';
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
                {/* Compact Segmented Sale-Mode Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-fg-emphasized">Sale Mode:</span>
                    {ret?.gstin && (
                      <span className="text-[10px] font-mono text-info-fg bg-info-subtle border border-info-border px-1.5 py-0.5 rounded">
                        GSTIN: {ret.gstin}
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

      {/* ------------------------------------------------------------- */}
      {/* MODAL 2: ORDER CANCELLATION WITH CA ALERT */}
      {/* ------------------------------------------------------------- */}
      {activeCancellingOrder && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} border-destructive-border max-w-md w-full p-6 text-fg space-y-4`}>
            <div className="flex items-center gap-3 text-destructive-fg pb-3 border-b border-border">
              <div className="p-2 bg-destructive-subtle rounded-xl border border-destructive-border">
                <XCircle size={20} />
              </div>
              <div>
                <h3 className={THEME_CLASSES.heading2}>Cancel Order #{activeCancellingOrder.order_number}</h3>
                <p className="text-xs text-destructive-fg">Credit Limit & Exposure Rejection</p>
              </div>
            </div>

            <form onSubmit={handleSubmitCancellation} className="space-y-4 text-xs">
              <p className="text-fg">
                Are you sure you want to cancel the order for <strong>{activeCancellingOrder.retailer_name_raw}</strong> (Gross: ₹{(activeCancellingOrder?.total_amount || 0).toLocaleString('en-IN')})?
              </p>

              <div>
                <label className="block text-fg-emphasized font-semibold mb-1">
                  Cancellation Reason (Mandatory)*
                </label>
                <textarea
                  required
                  rows={3}
                  value={cancellationReason}
                  onChange={(e) => setCancellationReason(e.target.value)}
                  placeholder="Enter the specific reason for order cancellation..."
                  className={`w-full p-2.5 ${THEME_CLASSES.input}`}
                />
                {!cancellationReason.trim() && (
                  <p className="text-[11px] text-destructive-fg mt-1 font-medium">
                    A cancellation reason must be provided before cancelling this order.
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActiveCancellingOrder(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Dismiss
                </button>
                <button
                  type="submit"
                  disabled={!cancellationReason.trim()}
                  className={THEME_CLASSES.buttonDestructiveSolid}
                >
                  <XCircle size={14} /> Cancel Order & Send Alert
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL 2.5: MARK INVOICING TYPE & FULL APPROVAL */}
      {/* ------------------------------------------------------------- */}
      {activeApprovingOrder && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} border-success-border max-w-lg w-full p-6 text-fg space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-2.5 text-success-fg font-bold text-base">
                <div className="p-2 bg-success-subtle rounded-xl border border-success-border">
                  <CheckCircle2 size={20} />
                </div>
                <div>
                  <h3 className={THEME_CLASSES.heading2}>Mark Invoicing Type & Approve</h3>
                  <p className="text-xs text-fg-muted font-normal">
                    Order #{activeApprovingOrder.order_number} • {activeApprovingOrder.retailer_name_raw}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setActiveApprovingOrder(null)}
                className="p-1 rounded-lg hover:bg-muted text-fg-muted hover:text-fg-emphasized cursor-pointer"
              >
                <XCircle size={20} />
              </button>
            </div>

            <div className="p-3 bg-muted rounded-xl border border-border space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span className="text-fg-muted">Order Amount:</span>
                <span className="font-mono tabular-nums font-bold text-fg-emphasized text-sm">
                  ₹{(activeApprovingOrder?.total_amount || 0).toLocaleString('en-IN')}
                </span>
              </div>
              <div className="flex justify-between items-center text-xs">
                <span className="text-fg-muted">Customer GSTIN:</span>
                {(() => {
                  const ret = retailers.find((r) => r.id === activeApprovingOrder.retailer_id);
                  return ret?.gstin ? (
                    <span className="font-mono text-success-fg font-semibold">{ret.gstin} (Registered)</span>
                  ) : (
                    <span className="text-warning-fg font-semibold">Not Registered / No GSTIN</span>
                  );
                })()}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-fg-emphasized">
                Select Invoicing Type <span className="text-destructive-fg">*</span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedInvoicingTypeForApproval('UNREGISTERED_CASH')}
                  className={`p-3 rounded-xl text-left border transition-colors cursor-pointer ${
                    selectedInvoicingTypeForApproval === 'UNREGISTERED_CASH'
                      ? 'bg-warning-subtle border-warning-border text-warning-fg ring-2 ring-warning-border/50'
                      : 'bg-muted border-border text-fg-muted hover:text-fg hover:border-border-strong'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-sm">
                    <Coins size={16} />
                    Unregistered Cash
                  </div>
                  <p className="text-[11px] text-fg-muted mt-1.5 leading-relaxed">
                    Commercial / Form-08 bill. For un-registered or cash retail accounts.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedInvoicingTypeForApproval('REGISTERED_GST')}
                  className={`p-3 rounded-xl text-left border transition-colors cursor-pointer ${
                    selectedInvoicingTypeForApproval === 'REGISTERED_GST'
                      ? 'bg-brand-subtle border-brand-border text-brand-fg ring-2 ring-brand-border/50'
                      : 'bg-muted border-border text-fg-muted hover:text-fg hover:border-border-strong'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-sm">
                    <FileSpreadsheet size={16} />
                    Registered GST
                  </div>
                  <p className="text-[11px] text-fg-muted mt-1.5 leading-relaxed">
                    Standard B2B Tax Invoice. Generates SKU-wise itemized GST tax breakup.
                  </p>
                </button>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-border">
              <button
                type="button"
                onClick={() => setActiveApprovingOrder(null)}
                className={THEME_CLASSES.buttonSecondary}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!selectedInvoicingTypeForApproval}
                onClick={handleConfirmApprovalWithInvoicingType}
                className={THEME_CLASSES.buttonSuccess}
              >
                <CheckCircle2 size={15} />
                Approve as {selectedInvoicingTypeForApproval === 'UNREGISTERED_CASH' ? 'Unregistered Cash' : 'Registered GST'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL 3: BULK CA RE-ASSIGNMENT (BE ABSENCE / ROSTER MAPPING) */}
      {/* ------------------------------------------------------------- */}
      {isReassignmentModalOpen && (
        <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-xl w-full p-6 text-fg space-y-4 my-8`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <h3 className={`${THEME_CLASSES.heading2} flex items-center gap-2`}>
                  <Users size={18} className="text-brand-fg" />
                  Commission Agent Mapping & BE Absence Re-routing
                </h3>
                <p className="text-xs text-fg-muted mt-0.5">
                  Many-to-one mapping: Assign Commission Agents to specific Billing Executives and Dispatch Points.
                </p>
              </div>
              <button
                onClick={() => setIsReassignmentModalOpen(false)}
                className="p-1 rounded-lg hover:bg-muted text-fg-muted hover:text-fg-emphasized cursor-pointer"
              >
                <XCircle size={20} />
              </button>
            </div>

            <form onSubmit={handleBulkReassignSubmit} className="space-y-4 text-xs">
              {/* Select CAs */}
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <label className="text-fg-emphasized font-semibold">Select Commission Agents to Re-route:</label>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedAgentsForReassign.length === commissionAgents.length) {
                        setSelectedAgentsForReassign([]);
                      } else {
                        setSelectedAgentsForReassign(commissionAgents.map((a) => a.id));
                      }
                    }}
                    className="text-[11px] text-brand-fg hover:underline cursor-pointer"
                  >
                    {selectedAgentsForReassign.length === commissionAgents.length ? 'Deselect All' : 'Select All'}
                  </button>
                </div>

                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {commissionAgents.map((agent) => {
                    const currentBE = users.find((u) => u.id === agent.billing_executive_id);
                    const currentDP = dispatchPoints.find((d) => d.id === agent.dispatch_point_id);
                    const isSelected = selectedAgentsForReassign.includes(agent.id);

                    return (
                      <div
                        key={agent.id}
                        onClick={() => {
                          setSelectedAgentsForReassign((prev) =>
                            isSelected ? prev.filter((id) => id !== agent.id) : [...prev, agent.id]
                          );
                        }}
                        className={`p-2.5 rounded-xl border cursor-pointer flex items-center justify-between transition-colors ${
                          isSelected
                            ? 'bg-brand-subtle border-brand-border text-fg-emphasized'
                            : 'bg-muted border-border text-fg hover:border-border-strong'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {}}
                            className="rounded border-border-strong text-brand-solid focus:ring-0"
                          />
                          <div>
                            <div className="font-bold">{agent.name}</div>
                            <div className="text-[11px] text-fg-muted">{agent.mobile_number || 'No mobile'}</div>
                          </div>
                        </div>

                        <div className="text-right text-[11px]">
                          <span className="text-fg-subtle block">Current Mapping:</span>
                          <span className="text-brand-fg font-semibold">{currentBE?.name || 'Default BE'}</span>
                          <span className="text-fg-muted"> | {currentDP?.name || 'Central DP'}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Target BE & DP */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border">
                <div>
                  <label className="block text-fg-emphasized font-semibold mb-1">
                    Assign to Billing Executive:
                  </label>
                  <select
                    value={targetBEForReassign}
                    onChange={(e) => setTargetBEForReassign(e.target.value)}
                    className={`w-full ${THEME_CLASSES.select}`}
                  >
                    <option value="">-- Leave Unchanged --</option>
                    {activeAvailableBEs.map((be) => (
                      <option key={be.id} value={be.id}>
                        {be.name} ({be.role})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-fg-emphasized font-semibold mb-1">
                    Assign to Dispatch Point:
                  </label>
                  <select
                    value={targetDPForReassign}
                    onChange={(e) => setTargetDPForReassign(e.target.value)}
                    className={`w-full ${THEME_CLASSES.select}`}
                  >
                    <option value="">-- Leave Unchanged --</option>
                    {dispatchPoints.map((dp) => (
                      <option key={dp.id} value={dp.id}>
                        {dp.name} ({dp.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Actions */}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsReassignmentModalOpen(false)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={selectedAgentsForReassign.length === 0}
                  className={THEME_CLASSES.buttonPrimary}
                >
                  <RefreshCw size={14} /> Update Mapping for {selectedAgentsForReassign.length} Agent(s)
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Test Runner Modal */}
      <TestRunnerModal
        isOpen={isTestModalOpen}
        onClose={() => setIsTestModalOpen(false)}
      />
    </div>
  );
};
