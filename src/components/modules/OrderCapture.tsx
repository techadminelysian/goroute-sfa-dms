import React, { useState, useEffect } from 'react';
import { useAppStore } from '../../data/store';
import { Order, OrderChannel, OrderLine, OrderStatus, Retailer } from '../../types';
import { KPICard } from '../common/KPICard';
import { CompanyLogo } from '../common/CompanyLogo';
import { StoreOnboardSuccessModal } from '../common/StoreOnboardSuccessModal';
import { BEDistributorOrdersView } from './BEDistributorOrdersView';
import { TablePagination, AllowedPageSize } from '../common/TablePagination';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import { resolveDisplayUserCode } from '../../utils/userCode';
import {
  getOrderFinancialSummary,
  recalculateOrderInclusiveTax,
  resolveEffectiveOrderSourceRole,
  resolveLineTaxRate,
  resolveOrderPrePoEditable,
} from '../../utils/caRoutingLogic';
import {
  getDepotAvailableStockMap,
  evaluateOrdersAgainstDepotStock,
  OrderDepotEvaluation,
} from '../../utils/stockAvailability';
import {
  resolveOrderPrimaryDispatchPointId,
  UNMAPPED_DISPATCH_POINT_ID,
} from '../../utils/dispatchRouting';
import {
  validateGSTIN,
  validatePhoneNumber,
  validateStoreName,
  validateBeatRoute
} from '../../utils/validators';
import {
  ShoppingCart,
  Plus,
  Search,
  Filter,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Send,
  Building,
  Building2,
  UserCheck,
  Tag,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Edit3,
  Eye,
  CheckSquare,
  AlertOctagon,
  Copy,
  ChevronDown,
  ChevronUp,
  FileCheck,
  Share2,
  AlertCircle,
  ShieldCheck,
  Truck,
  Lock,
  Warehouse,
  GitBranch,
  X
} from 'lucide-react';

interface AuditBatchLog {
  id: string;
  timestamp: string;
  company_name: string;
  company_code: string;
  order_count: number;
  sku_count: number;
  total_quantity: number;
  total_value: number;
  exported_by: string;
  file_name: string;
}

export const OrderCapture: React.FC = () => {
  const {
    activeTenant,
    activeTenantSettings,
    companies,
    dispatchPoints,
    skus,
    retailers,
    distributors = [],
    beats,
    orders,
    purchaseOrders,
    stockLedger,
    workflowNotifications,
    users,
    currentUser,
    addOrder,
    updateOrder,
    updateOrderStatus,
    addPurchaseOrder,
    confirmOrdersFromDepotStock,
    splitAndConfirmOrderFromDepotStock,
    updatePurchaseOrderStatus,
    verifyPORates,
    markNotificationAsRead,
    addRetailer,
    activeRole
  } = useAppStore();

  const isOrderPuncher = activeRole === 'ORDER_PUNCHER';

  // Active Sub-Tab
  const [activeTab, setActiveTab] = useState<'REVIEW_QUEUE' | 'COMPANY_COMPILATION' | 'PRINCIPLE_POS' | 'AUDIT_LOGS' | 'MANUAL_ENTRY' | 'DISTRIBUTORS_INSTITUTIONS'>(
    activeRole === 'BILLING' ? 'DISTRIBUTORS_INSTITUTIONS' : 'COMPANY_COMPILATION'
  );

  // Rate & Quantity Verification Gate Modal State
  const [rateVerifyModal, setRateVerifyModal] = useState<{
    company: any;
    orders: Order[];
    items: {
      sku_id: string;
      sku_code: string;
      sku_name: string;
      pack_size: string;
      total_quantity: number;
      master_landing_price: number;
      store_avg_price: number;
      total_landing_amount: number;
      verified: boolean;
    }[];
  } | null>(null);

  // Depot Stock Fast-Track & Partial Split Modal State
  const [depotStockModal, setDepotStockModal] = useState<{
    company: typeof companies[0];
    eligibleOrders: Order[];
    evaluations: Record<string, OrderDepotEvaluation>;
  } | null>(null);

  const [poStatusFilter, setPoStatusFilter] = useState<string>('ALL');

  // Compilation Scope Filter for Order Punchers (Verified by Billing / Cleared / All)
  const [compilationStatusScope, setCompilationStatusScope] = useState<'VERIFIED_ONLY' | 'ALL_CLEARED' | 'ALL_INCL_PUNCHED'>('VERIFIED_ONLY');

  // Expanded Company Accordion State
  const [expandedCompanyId, setExpandedCompanyId] = useState<string | null>(null);
  const [poActionBanner, setPoActionBanner] = useState<{
    type: 'success' | 'error';
    text: string;
    showPoTabLink?: boolean;
  } | null>(null);
  const [modalFormError, setModalFormError] = useState<string | null>(null);

  // Filters
  const [filterChannel, setFilterChannel] = useState<string>('ALL');
  const [filterCompany, setFilterCompany] = useState<string>('ALL');
  const [filterAgent, setFilterAgent] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [compilationDate, setCompilationDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [reviewQueuePage, setReviewQueuePage] = useState<number>(1);
  const [reviewQueuePageSize, setReviewQueuePageSize] = useState<AllowedPageSize>(20);

  // Modal States
  const [isAddRetailerOpen, setIsAddRetailerOpen] = useState(false);
  const [flaggingOrder, setFlaggingOrder] = useState<Order | null>(null);
  const [flagReason, setFlagReason] = useState('');

  // Selected Order for Detail / Edit
  const [selectedOrderForDetail, setSelectedOrderForDetail] = useState<Order | null>(null);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editLines, setEditLines] = useState<{ sku_id: string; quantity: number; unit_price: number }[]>([]);

  // Audit Logs State (session exports only)
  const [auditLogs, setAuditLogs] = useState<AuditBatchLog[]>([]);

  // New Retailer Form State
  const [onboardedStoreSuccess, setOnboardedStoreSuccess] = useState<Retailer | null>(null);
  const [duplicateAlertInfo, setDuplicateAlertInfo] = useState<{
    cleanPhone: string;
    existingStore: Retailer;
  } | null>(null);
  const [newRetName, setNewRetName] = useState('');
  const [newRetBeatId, setNewRetBeatId] = useState<string>(beats[0]?.id || '');
  const [newRetPhone, setNewRetPhone] = useState('');
  const [newRetGstin, setNewRetGstin] = useState('');
  const [newRetOwner, setNewRetOwner] = useState('');
  const [newRetChannel, setNewRetChannel] = useState<OrderChannel>('GT');

  // Helper to find company for an SKU
  const getCompanyForSku = (skuId: string) => {
    const targetSku = skus.find((s) => s.id === skuId);
    if (!targetSku) return null;
    return companies.find((c) => c.id === targetSku.company_id);
  };

  const handleOpenOrderDetail = (ord: Order) => {
    setSelectedOrderForDetail(ord);
    setIsEditMode(false);
    setEditLines(
      (ord.lines || []).map((l) => ({
        sku_id: l.sku_id,
        quantity: l.quantity,
        unit_price: l.unit_price,
      }))
    );
  };

  // Helper to filter orders for Company Compilation
  const getCompanyCompilationOrders = (comp: typeof companies[0]) => {
    return orders.filter((o) => {
      const matchesCompany =
        o.company_id === comp.id ||
        (o.company_ids && o.company_ids.includes(comp.id)) ||
        (o.lines && o.lines.some((l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id));

      if (!matchesCompany) return false;

      if (compilationStatusScope === 'VERIFIED_ONLY') {
        return o.status === 'VERIFIED' || o.status === 'VERIFIED_BY_BILLING';
      } else if (compilationStatusScope === 'ALL_CLEARED') {
        return (
          o.status === 'VERIFIED' ||
          o.status === 'VERIFIED_BY_BILLING' ||
          o.status === 'CONFIRMED' ||
          o.status === 'APPROVED' ||
          o.status === 'INVOICED' ||
          o.status === 'PUNCHED_TO_PRINCIPAL'
        );
      } else {
        return o.status !== 'FLAGGED' && o.status !== 'CANCELLED';
      }
    });
  };

  // Filtered Orders Queue for Tab 1
  const filteredOrders = orders.filter((o) => {
    if (filterChannel !== 'ALL' && o.channel !== filterChannel) return false;
    if (filterCompany !== 'ALL') {
      const matchesComp =
        o.company_id === filterCompany ||
        (o.company_ids && o.company_ids.includes(filterCompany)) ||
        (o.lines && o.lines.some((l) => l.company_id === filterCompany || getCompanyForSku(l.sku_id)?.id === filterCompany));
      if (!matchesComp) return false;
    }
    if (filterAgent !== 'ALL') {
      const matchesAgent =
        o.commission_agent_id === filterAgent ||
        o.created_by_user_id === filterAgent ||
        (o.commission_agent_name && o.commission_agent_name.toLowerCase().includes(filterAgent.toLowerCase()));
      if (!matchesAgent) return false;
    }
    if (filterStatus !== 'ALL' && o.status !== filterStatus) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        o.order_number.toLowerCase().includes(q) ||
        o.retailer_name_raw.toLowerCase().includes(q) ||
        o.beat_name.toLowerCase().includes(q) ||
        (o.commission_agent_name && o.commission_agent_name.toLowerCase().includes(q)) ||
        (o.exception_comment && o.exception_comment.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const totalReviewQueuePages = Math.max(1, Math.ceil(filteredOrders.length / reviewQueuePageSize));
  const safeReviewQueuePage = Math.min(reviewQueuePage, totalReviewQueuePages);
  const paginatedReviewOrders = filteredOrders.slice(
    (safeReviewQueuePage - 1) * reviewQueuePageSize,
    safeReviewQueuePage * reviewQueuePageSize
  );

  useEffect(() => {
    if (reviewQueuePage > totalReviewQueuePages) {
      setReviewQueuePage(1);
    }
  }, [reviewQueuePage, totalReviewQueuePages]);

  // KPI Calculations
  const totalCapturedCount = orders.length;
  const pendingReviewCount = orders.filter((o) => o.status === 'PUNCHED' || o.status === 'PENDING_VERIFICATION').length;
  const verifiedByBillingCount = orders.filter(
    (o) => o.status === 'VERIFIED' || o.status === 'VERIFIED_BY_BILLING'
  ).length;
  const clearedCount = orders.filter((o) =>
    ['VERIFIED', 'VERIFIED_BY_BILLING', 'CONFIRMED', 'APPROVED', 'INVOICED', 'PUNCHED_TO_PRINCIPAL'].includes(o.status)
  ).length;
  const flaggedCount = orders.filter((o) => o.status === 'FLAGGED' || o.has_below_cost_lines).length;
  const distributorOrdersCount = orders.filter(
    (o) =>
      o.is_direct_be_order ||
      o.channel === 'DISTRIBUTOR' ||
      o.channel === 'INSTITUTIONAL' ||
      !o.commission_agent_id
  ).length;
  const totalValueSum = orders.reduce((sum, o) => sum + o.total_amount, 0);

  // Filtered Value (calculating filtered company portion if specific company filter is applied)
  const filteredValueSum = filteredOrders.reduce((sum, o) => {
    if (filterCompany !== 'ALL') {
      const compLines = (o.lines || []).filter(
        (l) => l.company_id === filterCompany || getCompanyForSku(l.sku_id)?.id === filterCompany
      );
      return sum + compLines.reduce((s, l) => s + l.total, 0);
    }
    return sum + o.total_amount;
  }, 0);

  // Quick Action Handlers
  const handleMarkCleared = (orderId: string) => {
    updateOrderStatus(orderId, 'CLEARED');
  };

  const handleSaveFlag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!flaggingOrder) return;
    updateOrder(flaggingOrder.id, {
      status: 'FLAGGED',
      exception_flag: 'SANITY_EXCEPTION',
      exception_comment: flagReason || 'Order flagged during sanity check by Order Puncher.',
    });
    setFlaggingOrder(null);
    setFlagReason('');
  };

  // 1. EXPORT CONSOLIDATED SKU PRIMARY PO CSV FOR A COMPANY
  const handleExportCompanyCsv = (comp: typeof companies[0], companyOrders: Order[]) => {
    if (companyOrders.length === 0) {
      setPoActionBanner({ type: 'error', text: `No verified orders available to export for ${comp.name}.` });
      return;
    }

    // Aggregate SKU wise
    const skuMap: Record<
      string,
      { code: string; name: string; pack: string; quantity: number; unit_price: number; total: number }
    > = {};

    companyOrders.forEach((o) => {
      const compLines = (o.lines || []).filter(
        (l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id
      );
      compLines.forEach((l) => {
        const skuObj = skus.find((s) => s.id === l.sku_id);
        if (!skuMap[l.sku_id]) {
          skuMap[l.sku_id] = {
            code: skuObj?.code || 'SKU-00',
            name: l.sku_name,
            pack: skuObj?.pack_size || '1x12',
            quantity: 0,
            unit_price: l.unit_price,
            total: 0,
          };
        }
        skuMap[l.sku_id].quantity += l.quantity;
        skuMap[l.sku_id].total += l.total;
      });
    });

    const rows = Object.values(skuMap);
    const totalQtySum = rows.reduce((s, r) => s + r.quantity, 0);
    const totalValSum = rows.reduce((s, r) => s + r.total, 0);

    const headers = [
      'Company Code',
      'Company Name',
      'SKU Code',
      'Product Description',
      'Pack Size',
      'Consolidated Qty (Pcs)',
      'Unit Rate (INR)',
      'Total Gross Value (INR)',
      'Batch Date',
      'Billing Status'
    ];

    const csvLines = [
      headers.join(','),
      ...rows.map((r) =>
        [
          `"${comp.code}"`,
          `"${comp.name.replace(/"/g, '""')}"`,
          `"${r.code}"`,
          `"${r.name.replace(/"/g, '""')}"`,
          `"${r.pack}"`,
          r.quantity,
          r.unit_price,
          r.total,
          `"${compilationDate}"`,
          '"VERIFIED_BY_BILLING"'
        ].join(',')
      ),
    ];

    const csvContent = csvLines.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const filename = `${comp.code}_Verified_Primary_PO_${compilationDate}.csv`;

    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    // Record Audit Log (PO CSV export does not bypass Principal PO submission)
    const newLog: AuditBatchLog = {
      id: `log_${Date.now()}`,
      timestamp: new Date().toLocaleString(),
      company_name: comp.name,
      company_code: comp.code,
      order_count: companyOrders.length,
      sku_count: rows.length,
      total_quantity: totalQtySum,
      total_value: totalValSum,
      exported_by: 'Order Puncher (Verified PO Export)',
      file_name: filename,
    };
    setAuditLogs([newLog, ...auditLogs]);

    setPoActionBanner({
      type: 'success',
      text: `Generated and downloaded ${filename} (${companyOrders.length} store orders) for ${comp.name}. Click "Submit Principal PO" to transition orders to CONFIRMED.`,
    });
  };

  // 2. EXPORT STORE-WISE ITEMIZED LINES CSV FOR A COMPANY
  const handleExportStoreWiseCsv = (comp: typeof companies[0], companyOrders: Order[]) => {
    if (companyOrders.length === 0) {
      setPoActionBanner({ type: 'error', text: `No verified store orders available to export for ${comp.name}.` });
      return;
    }

    const headers = [
      'Company Code',
      'Company Name',
      'Order Number',
      'Order Date',
      'Order Status',
      'Channel',
      'Beat Name',
      'Retailer Outlet Name',
      'Retailer GSTIN',
      'SKU Code',
      'SKU Description',
      'Quantity',
      'Unit Price (INR)',
      'Line Total (INR)',
      'Below Cost Scheme'
    ];

    const rows: string[] = [];

    companyOrders.forEach((o) => {
      const ret = retailers.find((r) => r.id === o.retailer_id);
      const gstin = ret?.gstin || 'URP';
      const compLines = (o.lines || []).filter(
        (l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id
      );
      compLines.forEach((l) => {
        const skuObj = skus.find((s) => s.id === l.sku_id);
        rows.push(
          [
            `"${comp.code}"`,
            `"${comp.name.replace(/"/g, '""')}"`,
            `"${o.order_number}"`,
            `"${o.order_date}"`,
            `"${o.status}"`,
            `"${o.channel}"`,
            `"${o.beat_name.replace(/"/g, '""')}"`,
            `"${o.retailer_name_raw.replace(/"/g, '""')}"`,
            `"${gstin}"`,
            `"${skuObj?.code || 'SKU-00'}"`,
            `"${l.sku_name.replace(/"/g, '""')}"`,
            l.quantity,
            l.unit_price,
            l.total,
            `"${l.is_below_cost ? 'YES' : 'NO'}"`
          ].join(',')
        );
      });
    });

    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const filename = `${comp.code}_Detailed_Store_Orders_${compilationDate}.csv`;

    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setPoActionBanner({ type: 'success', text: `Exported itemized store orders file ${filename} for ${comp.name}.` });
  };

  // 3. EXPORT ALL COMPANIES MASTER CONSOLIDATED SUMMARY PO CSV
  const handleExportAllCompaniesMasterCsv = () => {
    const allVerifiedOrders = orders.filter((o) =>
      o.status === 'VERIFIED_BY_BILLING' || o.status === 'APPROVED' || o.status === 'CLEARED' || o.status === 'INVOICED'
    );

    if (allVerifiedOrders.length === 0) {
      setPoActionBanner({ type: 'error', text: 'No verified orders found across any principal company.' });
      return;
    }

    const headers = [
      'Principal Company Code',
      'Principal Company Name',
      'SKU Code',
      'Product Description',
      'Pack Size',
      'Consolidated Qty (Pcs)',
      'Unit Rate (INR)',
      'Total Value (INR)',
      'Verified Store Orders Count'
    ];

    const masterRows: string[] = [];

    companies.forEach((comp) => {
      const compOrders = allVerifiedOrders.filter((o) =>
        o.company_id === comp.id ||
        (o.company_ids && o.company_ids.includes(comp.id)) ||
        (o.lines && o.lines.some((l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id))
      );
      if (compOrders.length === 0) return;

      const skuMap: Record<
        string,
        { code: string; name: string; pack: string; quantity: number; unit_price: number; total: number }
      > = {};

      compOrders.forEach((o) => {
        const compLines = (o.lines || []).filter(
          (l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id
        );
        compLines.forEach((l) => {
          const skuObj = skus.find((s) => s.id === l.sku_id);
          if (!skuMap[l.sku_id]) {
            skuMap[l.sku_id] = {
              code: skuObj?.code || 'SKU-00',
              name: l.sku_name,
              pack: skuObj?.pack_size || '1x12',
              quantity: 0,
              unit_price: l.unit_price,
              total: 0,
            };
          }
          skuMap[l.sku_id].quantity += l.quantity;
          skuMap[l.sku_id].total += l.total;
        });
      });

      Object.values(skuMap).forEach((r) => {
        masterRows.push(
          [
            `"${comp.code}"`,
            `"${comp.name.replace(/"/g, '""')}"`,
            `"${r.code}"`,
            `"${r.name.replace(/"/g, '""')}"`,
            `"${r.pack}"`,
            r.quantity,
            r.unit_price,
            r.total,
            compOrders.length
          ].join(',')
        );
      });
    });

    const csvContent = [headers.join(','), ...masterRows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const filename = `ALL_PRINCIPAL_COMPANIES_VERIFIED_PRIMARY_PO_${compilationDate}.csv`;

    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setPoActionBanner({ type: 'success', text: `Master All-Companies Verified Orders PO (${filename}) generated successfully.` });
  };

  // 4. EXPORT ALL COMPANIES MASTER DETAILED STORE LINES CSV
  const handleExportAllCompaniesDetailedCsv = () => {
    const allVerifiedOrders = orders.filter((o) =>
      o.status === 'VERIFIED_BY_BILLING' || o.status === 'APPROVED' || o.status === 'CLEARED' || o.status === 'INVOICED'
    );

    if (allVerifiedOrders.length === 0) {
      setPoActionBanner({ type: 'error', text: 'No verified store orders found across any principal company.' });
      return;
    }

    const headers = [
      'Company Code',
      'Company Name',
      'Order Number',
      'Order Date',
      'Status',
      'Channel',
      'Beat Name',
      'Retailer Outlet Name',
      'Retailer GSTIN',
      'SKU Code',
      'SKU Description',
      'Quantity',
      'Unit Price (INR)',
      'Total (INR)'
    ];

    const masterRows: string[] = [];

    allVerifiedOrders.forEach((o) => {
      const ret = retailers.find((r) => r.id === o.retailer_id);
      const gstin = ret?.gstin || 'URP';

      (o.lines || []).forEach((l) => {
        const skuObj = skus.find((s) => s.id === l.sku_id);
        const comp = companies.find((c) => c.id === l.company_id) || getCompanyForSku(l.sku_id) || companies.find((c) => c.id === o.company_id);
        const compCode = comp?.code || 'COMP';
        const compName = comp?.name || 'Company';

        masterRows.push(
          [
            `"${compCode}"`,
            `"${compName.replace(/"/g, '""')}"`,
            `"${o.order_number}"`,
            `"${o.order_date}"`,
            `"${o.status}"`,
            `"${o.channel}"`,
            `"${o.beat_name.replace(/"/g, '""')}"`,
            `"${o.retailer_name_raw.replace(/"/g, '""')}"`,
            `"${gstin}"`,
            `"${skuObj?.code || 'SKU-00'}"`,
            `"${l.sku_name.replace(/"/g, '""')}"`,
            l.quantity,
            l.unit_price,
            l.total
          ].join(',')
        );
      });
    });

    const csvContent = [headers.join(','), ...masterRows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const filename = `ALL_COMPANIES_STORE_WISE_VERIFIED_LINES_${compilationDate}.csv`;

    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setPoActionBanner({ type: 'success', text: `Exported Master Store-Wise Verified Lines CSV (${filename}) successfully.` });
  };

  // 6. SUBMIT CONSOLIDATED BATCH AS PRINCIPLE PO -> TRANSITION TO CONFIRMED
  const handleMarkAsPunchedToPrincipal = (comp: typeof companies[0], companyOrders: Order[]) => {
    const eligibleOrders = companyOrders.filter(
      (o) => o.status === 'VERIFIED' || o.status === 'VERIFIED_BY_BILLING'
    );
    if (eligibleOrders.length === 0) {
      setPoActionBanner({ type: 'error', text: `No VERIFIED orders available to submit Principal PO for ${comp.name}.` });
      return;
    }

    const skuQtyMap: Record<string, { sku_id: string; code: string; name: string; pack: string; qty: number; landing: number }> = {};
    eligibleOrders.forEach((o) => {
      (o.lines || [])
        .filter((l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id)
        .forEach((l) => {
          const skuObj = skus.find((s) => s.id === l.sku_id);
          if (!skuQtyMap[l.sku_id]) {
            skuQtyMap[l.sku_id] = {
              sku_id: l.sku_id,
              code: skuObj?.code || 'SKU-00',
              name: l.sku_name,
              pack: skuObj?.pack_size || '1x12',
              qty: 0,
              landing: skuObj?.landing_price || l.unit_price * 0.85,
            };
          }
          skuQtyMap[l.sku_id].qty += l.verified_quantity ?? l.quantity;
        });
    });

    const items = Object.values(skuQtyMap).map((it) => ({
      sku_id: it.sku_id,
      sku_code: it.code,
      sku_name: it.name,
      pack_size: it.pack,
      total_quantity: it.qty,
      demanded_quantity: it.qty,
      purchase_price: it.landing,
      master_landing_price: it.landing,
      total_amount: it.qty * it.landing,
      verified_rate: true,
      is_rate_verified: true,
    }));
    const poNumber = `PO-${comp.code}-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`;
    const totalQty = items.reduce((s, i) => s + i.total_quantity, 0);
    const totalVal = items.reduce((s, i) => s + i.total_amount, 0);

    addPurchaseOrder({
      id: `po_${Date.now()}_${comp.code.toLowerCase()}`,
      tenant_id: activeTenant?.id || 't1',
      po_number: poNumber,
      company_id: comp.id,
      company_name: comp.name,
      company_code: comp.code,
      status: 'SUBMITTED_TO_PRINCIPLE',
      gate_verified_by: currentUser?.name || 'Order Puncher',
      items,
      total_quantity: totalQty,
      total_amount: totalVal,
      created_at: new Date().toISOString(),
      submitted_at: new Date().toISOString(),
      linked_order_ids: eligibleOrders.map((o) => o.id),
      notes: `Batch PO submitted for ${eligibleOrders.length} verified store order(s).`,
    });

    const newLog: AuditBatchLog = {
      id: `log_${Date.now()}`,
      timestamp: new Date().toLocaleString(),
      company_name: comp.name,
      company_code: comp.code,
      order_count: eligibleOrders.length,
      sku_count: items.length,
      total_quantity: totalQty,
      total_value: totalVal,
      exported_by: currentUser?.name || 'Order Puncher (Company Batch PO)',
      file_name: `PO ${poNumber} -> Status: CONFIRMED`,
    };
    setAuditLogs([newLog, ...auditLogs]);

    setPoActionBanner({
      type: 'success',
      showPoTabLink: true,
      text: `Submitted Principal PO ${poNumber} for ${comp.name}. All ${eligibleOrders.length} store order(s) transitioned to CONFIRMED.`,
    });
  };

  // 7. BATCH SUBMIT PRINCIPLE POs ACROSS ALL COMPANIES FOR VERIFIED ORDERS
  const handlePunchAllCompaniesBatch = () => {
    let totalConfirmed = 0;
    companies.forEach((comp) => {
      const eligibleOrders = getCompanyCompilationOrders(comp).filter(
        (o) => o.status === 'VERIFIED' || o.status === 'VERIFIED_BY_BILLING'
      );
      if (eligibleOrders.length > 0) {
        const skuQtyMap: Record<string, { sku_id: string; code: string; name: string; pack: string; qty: number; landing: number }> = {};
        eligibleOrders.forEach((o) => {
          (o.lines || [])
            .filter((l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id)
            .forEach((l) => {
              const skuObj = skus.find((s) => s.id === l.sku_id);
              if (!skuQtyMap[l.sku_id]) {
                skuQtyMap[l.sku_id] = {
                  sku_id: l.sku_id,
                  code: skuObj?.code || 'SKU-00',
                  name: l.sku_name,
                  pack: skuObj?.pack_size || '1x12',
                  qty: 0,
                  landing: skuObj?.landing_price || l.unit_price * 0.85,
                };
              }
              skuQtyMap[l.sku_id].qty += l.verified_quantity ?? l.quantity;
            });
        });

        const items = Object.values(skuQtyMap).map((it) => ({
          sku_id: it.sku_id,
          sku_code: it.code,
          sku_name: it.name,
          pack_size: it.pack,
          total_quantity: it.qty,
          demanded_quantity: it.qty,
          purchase_price: it.landing,
          master_landing_price: it.landing,
          total_amount: it.qty * it.landing,
          verified_rate: true,
          is_rate_verified: true,
        }));
        const poNumber = `PO-${comp.code}-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`;
        const totalQty = items.reduce((s, i) => s + i.total_quantity, 0);
        const totalVal = items.reduce((s, i) => s + i.total_amount, 0);

        addPurchaseOrder({
          id: `po_${Date.now()}_${comp.code.toLowerCase()}`,
          tenant_id: activeTenant?.id || 't1',
          po_number: poNumber,
          company_id: comp.id,
          company_name: comp.name,
          company_code: comp.code,
          status: 'SUBMITTED_TO_PRINCIPLE',
          gate_verified_by: currentUser?.name || 'Order Puncher',
          items,
          total_quantity: totalQty,
          total_amount: totalVal,
          created_at: new Date().toISOString(),
          submitted_at: new Date().toISOString(),
          linked_order_ids: eligibleOrders.map((o) => o.id),
          notes: `Batch PO across all companies (${eligibleOrders.length} store orders).`,
        });
        totalConfirmed += eligibleOrders.length;

        const newLog: AuditBatchLog = {
          id: `log_${Date.now()}_${comp.code}`,
          timestamp: new Date().toLocaleString(),
          company_name: comp.name,
          company_code: comp.code,
          order_count: eligibleOrders.length,
          sku_count: items.length,
          total_quantity: totalQty,
          total_value: totalVal,
          exported_by: currentUser?.name || 'Order Puncher (All-Company Batch PO)',
          file_name: `PO ${poNumber} -> Status: CONFIRMED`,
        };
        setAuditLogs((prev) => [newLog, ...prev]);
      }
    });

    if (totalConfirmed === 0) {
      setPoActionBanner({ type: 'error', text: 'No pending VERIFIED orders found to submit PO across any principal company.' });
    } else {
      setPoActionBanner({
        type: 'success',
        showPoTabLink: true,
        text: `Submitted Principal POs for ${totalConfirmed} VERIFIED order(s). All linked orders transitioned to CONFIRMED.`,
      });
    }
  };

  // 5. COPY SUMMARY TEXT TO CLIPBOARD FOR QUICK PORTAL PASTE
  const handleCopyCompanySummaryText = (comp: typeof companies[0], companyOrders: Order[]) => {
    if (companyOrders.length === 0) {
      setPoActionBanner({ type: 'error', text: `No verified orders to copy for ${comp.name}.` });
      return;
    }

    const skuMap: Record<string, { code: string; name: string; quantity: number; unit_price: number; total: number }> = {};
    companyOrders.forEach((o) => {
      const compLines = (o.lines || []).filter(
        (l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id
      );
      compLines.forEach((l) => {
        const skuObj = skus.find((s) => s.id === l.sku_id);
        if (!skuMap[l.sku_id]) {
          skuMap[l.sku_id] = {
            code: skuObj?.code || 'SKU-00',
            name: l.sku_name,
            quantity: 0,
            unit_price: l.unit_price,
            total: 0,
          };
        }
        skuMap[l.sku_id].quantity += l.quantity;
        skuMap[l.sku_id].total += l.total;
      });
    });

    const linesText = Object.values(skuMap)
      .map((r) => `${r.code} | ${r.name} | Qty: ${r.quantity} pcs | Rate: ₹${r.unit_price} | Total: ₹${r.total}`)
      .join('\n');

    const totalQty = Object.values(skuMap).reduce((s, r) => s + r.quantity, 0);
    const totalVal = Object.values(skuMap).reduce((s, r) => s + r.total, 0);

    const fullText = `=== PRINCIPAL PURCHASE ORDER FOR ${comp.name.toUpperCase()} (${comp.code}) ===\nDate: ${compilationDate}\nGSTIN: ${comp.gstin}\nVerified Store Orders Included: ${companyOrders.length}\n------------------------------------------------\n${linesText}\n------------------------------------------------\nTOTAL CONSOLIDATED QUANTITY: ${totalQty} pcs\nTOTAL PRIMARY PO GROSS VALUE: ₹${totalVal.toLocaleString('en-IN')}\n================================================`;

    navigator.clipboard.writeText(fullText);
    setPoActionBanner({
      type: 'success',
      text: `Copied ${comp.name} primary purchase order summary text to clipboard.`,
    });
  };

  const handleCreateRetailer = (e: React.FormEvent) => {
    e.preventDefault();
    setModalFormError(null);

    const nameVal = validateStoreName(newRetName);
    if (!nameVal.isValid) {
      setModalFormError(`Outlet Name Error: ${nameVal.error}`);
      return;
    }

    const phoneVal = validatePhoneNumber(newRetPhone);
    if (!phoneVal.isValid) {
      setModalFormError(`Contact Number Error: ${phoneVal.error}`);
      return;
    }

    const cleanPhone = phoneVal.formatted!;
    // Check unique identifier (Phone number)
    const existing = retailers.find((r) => r.phone.trim().replace(/\D/g, '') === cleanPhone);
    if (existing) {
      setDuplicateAlertInfo({ cleanPhone, existingStore: existing });
      return;
    }

    const selectedBeatObj = beats.find((b) => b.id === newRetBeatId) || beats[0];
    const cleanBeat = selectedBeatObj ? selectedBeatObj.name : 'Central GT Beat';

    const gstinVal = validateGSTIN(newRetGstin, false);
    if (!gstinVal.isValid) {
      setModalFormError(
        `GSTIN Validation Error: ${gstinVal.error} (Leave empty if unregistered / composition dealer.)`
      );
      return;
    }

    const cleanName = nameVal.formatted!;
    const cleanGstin = gstinVal.formatted || null;

    const newRet = {
      id: `ret_${Date.now()}`,
      tenant_id: activeTenant.id,
      name: cleanName,
      code: `RET-${Math.floor(100 + Math.random() * 900)}`,
      channel: newRetChannel,
      beat_name: cleanBeat,
      beat_id: selectedBeatObj?.id,
      gstin: cleanGstin,
      address: `${cleanBeat} Market Route`,
      contact_person: newRetOwner.trim() || 'Store Owner',
      phone: cleanPhone,
      phase_status: 'ACTIVE' as const,
      credit_limit: activeTenantSettings.credit_limit_default || 50000,
      current_outstanding: 0,
    };

    addRetailer(newRet);

    // Reset Form
    setNewRetName('');
    setNewRetPhone('');
    setNewRetGstin('');
    setNewRetOwner('');
    setIsAddRetailerOpen(false);

    // Display rich store onboarding success modal
    setOnboardedStoreSuccess(newRet);
  };

  return (
    <div className="space-y-6">
      {/* Role Banner Callout */}
      <div className={`flex flex-wrap items-center justify-between gap-4 ${THEME_CLASSES.card} p-4`}>
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-brand-fg uppercase tracking-wider mb-1">
            <ShoppingCart size={16} /> Order Puncher Control Hub — Sanity Check & Principal Portal Compilation
          </div>
          <h1 className={`${THEME_CLASSES.heading1} flex items-center gap-2`}>
            Order Review, Sanity-Check & Company-Wise Portal Compilation
          </h1>
          <p className={`${THEME_CLASSES.bodyMuted} mt-0.5 max-w-3xl`}>
            Order Puncher owns review and exception-handling for all system-captured orders across General Trade (Agents), MT/HoReCa, Institutional, and 5 PM App Direct Imports. Export clean, company-wise SKU files for principal portal upload without re-typing.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setModalFormError(null);
              setIsAddRetailerOpen(true);
            }}
            className={THEME_CLASSES.buttonSuccess}
            title="Onboard new retailer / sub-distributor outlet"
          >
            <UserCheck size={15} /> Onboard New Store
          </button>
        </div>
      </div>

      {/* KPI Section */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Consolidated Queue"
          value={totalCapturedCount}
          delta={{ value: '100% Captured', isPositive: true, label: 'omnichannel' }}
          icon={ShoppingCart}
          subtext="Total orders in queue"
        />
        <KPICard
          title="Pending Sanity Check"
          value={pendingReviewCount}
          delta={{ value: `${pendingReviewCount} orders`, isPositive: false, label: 'needs review' }}
          icon={Clock}
          subtext="Punched status"
          accentColor="#f59e0b"
        />
        <KPICard
          title="Cleared for Compilation"
          value={clearedCount}
          delta={{ value: 'Sanity Passed', isPositive: true, label: 'ready for export' }}
          icon={CheckCircle2}
          subtext="Cleared / Approved"
          accentColor="#10b981"
        />
        <KPICard
          title="Exception / Flagged"
          value={flaggedCount}
          delta={{ value: 'Sanity Exceptions', isPositive: false, label: 'requires action' }}
          icon={AlertOctagon}
          subtext="Flagged or below cost"
          accentColor="#f43f5e"
        />
      </div>

      {/* Parallel Notifications Banner for Order Puncher */}
      {workflowNotifications && workflowNotifications.filter((n) => !n.is_read && n.target_roles.includes('ORDER_PUNCHER')).length > 0 && (
        <div className="bg-info-subtle border border-info-border p-3.5 rounded-xl space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-info-fg">
            <span className="flex items-center gap-2">
              <AlertCircle size={15} />
              Parallel Alerts Feed: Verified Orders & Principal Shipments
            </span>
            <span className="text-[11px] font-mono tabular-nums">
              {workflowNotifications.filter((n) => !n.is_read && n.target_roles.includes('ORDER_PUNCHER')).length} Active Alert(s)
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
            {workflowNotifications
              .filter((n) => !n.is_read && n.target_roles.includes('ORDER_PUNCHER'))
              .slice(0, 4)
              .map((notif) => (
                <div key={notif.id} className="bg-surface border border-border p-2.5 rounded-xl flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-fg-emphasized text-[11px] flex items-center gap-1.5">
                      <span className={THEME_CLASSES.badgeInfo}>
                        {notif.type}
                      </span>
                      {notif.title}
                    </div>
                    <p className="text-fg-muted text-[11px] mt-0.5">{notif.message}</p>
                    <div className="text-[10px] text-fg-subtle mt-1 font-mono tabular-nums">{new Date(notif.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                  </div>
                  <button
                    onClick={() => markNotificationAsRead(notif.id)}
                    className={THEME_CLASSES.buttonSecondary}
                  >
                    Acknowledge
                  </button>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Primary Sub-Navigation Tabs (Streamlined 3-Tab PO & B2B Desk) */}
      <div className="flex items-center gap-2 border-b border-border pb-2 overflow-x-auto text-xs font-semibold">
        <button
          onClick={() => setActiveTab('COMPANY_COMPILATION')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer border ${
            activeTab === 'COMPANY_COMPILATION'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <FileSpreadsheet size={15} />
          1. Depot Stock & Principal PO Compilation
        </button>

        <button
          onClick={() => setActiveTab('PRINCIPLE_POS')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer border ${
            activeTab === 'PRINCIPLE_POS'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <Building size={15} />
          2. Submitted Principal POs ({purchaseOrders.length})
        </button>

        <button
          onClick={() => setActiveTab('DISTRIBUTORS_INSTITUTIONS')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer border ${
            activeTab === 'DISTRIBUTORS_INSTITUTIONS'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <Building2 size={15} />
          {activeRole === 'BILLING' ? '★ ' : ''}3. Distributors & Institutions ({distributorOrdersCount})
        </button>
      </div>

      {poActionBanner && (
        <div
          className={`p-3.5 rounded-xl border flex flex-wrap items-center justify-between gap-3 text-xs ${
            poActionBanner.type === 'success'
              ? 'bg-success-subtle border-success-border text-success-fg'
              : 'bg-warning-subtle border-warning-border text-warning-fg'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {poActionBanner.type === 'success' ? (
              <CheckCircle2 size={16} className="shrink-0" />
            ) : (
              <AlertTriangle size={16} className="shrink-0" />
            )}
            <span>{poActionBanner.text}</span>
          </div>
          <div className="flex items-center gap-2">
            {poActionBanner.showPoTabLink && activeTab !== 'PRINCIPLE_POS' && (
              <button
                type="button"
                onClick={() => setActiveTab('PRINCIPLE_POS')}
                className={THEME_CLASSES.buttonSuccess}
              >
                View Submitted POs →
              </button>
            )}
            <button
              type="button"
              onClick={() => setPoActionBanner(null)}
              className={THEME_CLASSES.buttonSecondary}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* TAB 1 LEGACY REVIEW QUEUE REMOVED (BE Verifies in Billing Desk; Delivery managed in Dispatch & Depot) */}
      {false && activeTab === 'REVIEW_QUEUE' && (
        <div className="space-y-4">
          {/* Filters & Search Bar */}
          <div className={`${THEME_CLASSES.card} p-3 flex flex-wrap items-center justify-between gap-3 text-xs`}>
            <div className="flex items-center gap-3 flex-wrap">
              {/* Channel Filter */}
              <div className="flex items-center gap-1.5">
                <Filter size={14} className="text-fg-muted" />
                <span className="text-fg-muted font-medium">Channel:</span>
                <select
                  value={filterChannel}
                  onChange={(e) => {
                    setFilterChannel(e.target.value);
                    setReviewQueuePage(1);
                  }}
                  className={THEME_CLASSES.select}
                >
                  <option value="ALL">All Channels (GT, MT, Inst, Dist, App)</option>
                  <option value="DISTRIBUTOR">Distributor / Super Stockist</option>
                  <option value="INSTITUTIONAL">Institutional</option>
                  <option value="GT">GT (Agent Field Orders)</option>
                  <option value="MT">MT / HoReCa Direct</option>
                  <option value="DIRECT">Direct Office</option>
                </select>
              </div>

              {/* Company Filter */}
              <div className="flex items-center gap-1.5">
                <span className="text-fg-muted font-medium">Principal Company:</span>
                <select
                  value={filterCompany}
                  onChange={(e) => {
                    setFilterCompany(e.target.value);
                    setReviewQueuePage(1);
                  }}
                  className={THEME_CLASSES.select}
                >
                  <option value="ALL">All Companies</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>

              {/* Commission Agent / Puncher Filter */}
              <div className="flex items-center gap-1.5">
                <span className="text-fg-muted font-medium">Agent / Creator:</span>
                <select
                  value={filterAgent}
                  onChange={(e) => {
                    setFilterAgent(e.target.value);
                    setReviewQueuePage(1);
                  }}
                  className={THEME_CLASSES.select}
                >
                  <option value="ALL">All Agents / Punchers</option>
                  {users
                    .filter((u) => u.tenant_id === activeTenant?.id)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({resolveDisplayUserCode(u)} • {u.role})
                      </option>
                    ))}
                </select>
              </div>

              {/* Status Filter */}
              <div className="flex items-center gap-1.5">
                <span className="text-fg-muted font-medium">Sanity Status:</span>
                <select
                  value={filterStatus}
                  onChange={(e) => {
                    setFilterStatus(e.target.value);
                    setReviewQueuePage(1);
                  }}
                  className={`${THEME_CLASSES.select} font-semibold`}
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PENDING_VERIFICATION">PENDING_VERIFICATION (Awaiting BE)</option>
                  <option value="VERIFIED">VERIFIED (Awaiting PO / Depot Stock)</option>
                  <option value="CONFIRMED">CONFIRMED (PO / Depot Stock Ready)</option>
                  <option value="INVOICED">INVOICED</option>
                  <option value="DISPATCHED">DISPATCHED</option>
                  <option value="DELIVERED">DELIVERED</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
              </div>
            </div>

            {/* Search Bar */}
            <div className="relative w-full sm:w-64">
              <Search size={14} className="absolute left-2.5 top-2.5 text-fg-subtle" />
              <input
                type="text"
                placeholder="Search order #, retailer, beat, agent..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setReviewQueuePage(1);
                }}
                className={`${THEME_CLASSES.input} w-full pl-8`}
              />
            </div>
          </div>

          {/* Active Filter Criteria Summary Bar */}
          {(filterCompany !== 'ALL' || filterAgent !== 'ALL' || filterChannel !== 'ALL' || filterStatus !== 'ALL') && (
            <div className="bg-brand-subtle border border-brand-border px-4 py-2 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-fg">
                <span className="text-brand-fg font-bold">Filtered View:</span>
                <span>
                  Showing <strong className="text-fg-emphasized tabular-nums">{filteredOrders.length}</strong> of {orders.length} orders
                </span>
                {filterCompany !== 'ALL' && (
                  <span className={THEME_CLASSES.badgeBrand}>
                    Company: {companies.find((c) => c.id === filterCompany)?.name || filterCompany} (Portion: ₹{filteredValueSum.toLocaleString('en-IN')})
                  </span>
                )}
                {filterAgent !== 'ALL' && (
                  <span className={THEME_CLASSES.badgeInfo}>
                    Agent: {(() => {
                      const fu = users.find((u) => u.id === filterAgent);
                      return fu ? `${fu.name} (${resolveDisplayUserCode(fu)})` : 'Selected Agent';
                    })()}
                  </span>
                )}
              </div>
              <button
                onClick={() => {
                  setFilterCompany('ALL');
                  setFilterAgent('ALL');
                  setFilterChannel('ALL');
                  setFilterStatus('ALL');
                  setSearchQuery('');
                }}
                className="text-xs text-brand-fg hover:underline font-semibold"
              >
                Reset Filters
              </button>
            </div>
          )}

          {/* Review Queue Table */}
          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-3 px-4">Order # & Source</th>
                    <th className="py-3 px-4">Agent / Creator</th>
                    <th className="py-3 px-4">Channel & Beat</th>
                    <th className="py-3 px-4">Retailer / Buyer</th>
                    <th className="py-3 px-4">Principal Companies</th>
                    <th className="py-3 px-4 text-right">Order Value (₹)</th>
                    <th className="py-3 px-4 text-center">Below Cost</th>
                    <th className="py-3 px-4">Sanity Status</th>
                    <th className="py-3 px-4 text-right">Sanity Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-fg">
                  {filteredOrders.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-fg-subtle">
                        No orders match the selected filters in tenant "{activeTenant?.name || 'Active Tenant'}".
                      </td>
                    </tr>
                  ) : (
                    paginatedReviewOrders.map((o) => {
                      const isFlagged = o.status === 'FLAGGED' || Boolean(o.exception_comment);

                      const distinctCompIds = Array.from(
                        new Set([
                          ...(o.company_ids || []),
                          ...(o.company_id ? [o.company_id] : []),
                          ...(o.lines || []).map((l) => l.company_id || getCompanyForSku(l.sku_id)?.id).filter(Boolean),
                        ])
                      ) as string[];
                      const distinctComps = distinctCompIds.map((cid) => companies.find((c) => c.id === cid)).filter(Boolean);

                      const compShare =
                        filterCompany !== 'ALL'
                          ? (o.lines || [])
                              .filter((l) => l.company_id === filterCompany || getCompanyForSku(l.sku_id)?.id === filterCompany)
                              .reduce((s, l) => s + l.total, 0)
                          : null;

                      const raiserRole = resolveEffectiveOrderSourceRole(o, users, distributors);
                      const creatorUser = users.find(
                        (u) => u.id === o.created_by_user_id || u.id === o.commission_agent_id
                      );
                      const agentName =
                        o.order_raiser_name ||
                        (raiserRole === 'COMMISSION_AGENT' ? o.commission_agent_name : undefined) ||
                        creatorUser?.name ||
                        'Direct Office';
                      const raiserRoleLabel =
                        raiserRole === 'SALES_EXECUTIVE'
                          ? 'Sales Executive'
                          : raiserRole === 'DISTRIBUTOR'
                            ? 'Distributor'
                            : raiserRole === 'BE_DIRECT'
                              ? 'Direct / BE'
                              : o.source_type || 'Commission Agent (CFS)';

                      return (
                        <tr
                          key={o.id}
                          className={`${THEME_CLASSES.tableRow} ${
                            isFlagged ? 'bg-destructive-subtle/40' : ''
                          }`}
                        >
                          <td className="py-3 px-4 font-mono font-semibold text-fg-emphasized">
                            <div className="flex items-center gap-1.5">
                              {o.order_number}
                              {o.source_type === 'APP_DIRECT_IMPORT' && (
                                <span className={THEME_CLASSES.badgeInfo}>
                                  APP 5PM
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-fg-subtle font-sans">{o.order_date}</div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-fg flex items-center gap-1.5 flex-wrap">
                              <span>{agentName}</span>
                              {creatorUser && (
                                <span className="text-[10px] font-mono font-bold text-brand-fg">
                                  {resolveDisplayUserCode(creatorUser)}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-fg-subtle">{raiserRoleLabel}</div>
                          </td>
                          <td className="py-3 px-4">
                            <span className="font-semibold text-fg">{o.channel}</span>
                            <div className="text-[10px] text-fg-subtle">{o.beat_name}</div>
                          </td>
                          <td className="py-3 px-4 font-medium text-fg">
                            {o.retailer_name_raw}
                            {o.retailer_id ? (
                              <span className="ml-1 text-[9px] text-success-fg font-mono">(Verified)</span>
                            ) : (
                              <span className="ml-1 text-[9px] text-warning-fg font-mono">(Unverified)</span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            {distinctComps.length > 1 ? (
                              <div className="flex flex-col gap-1">
                                <div className="flex items-center gap-1">
                                  <span className={THEME_CLASSES.badgeInfo}>
                                    Multi ({distinctComps.length})
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  {distinctComps.map((c) => (
                                    <span
                                      key={c.id}
                                      className={`text-[9px] px-1.5 py-0.5 rounded-md font-mono font-bold border ${
                                        filterCompany === c.id
                                          ? 'bg-brand-solid text-white border-brand-solid'
                                          : 'bg-muted text-fg border-border'
                                      }`}
                                    >
                                      {c.code}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            ) : (
                              <span className={THEME_CLASSES.badgeNeutral}>
                                {distinctComps[0]?.code || 'N/A'}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-success-fg tabular-nums">
                            ₹{o.total_amount.toLocaleString('en-IN')}
                            {compShare !== null && compShare !== o.total_amount && (
                              <div className="text-[10px] text-warning-fg font-sans font-medium tabular-nums">
                                Filtered: ₹{compShare.toLocaleString('en-IN')}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-center">
                            {o.has_below_cost_lines ? (
                              <span className={THEME_CLASSES.badgePending}>
                                YES
                              </span>
                            ) : (
                              <span className="text-fg-subtle text-[10px]">NO</span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex flex-col gap-0.5">
                              <span className={`${getStatusBadgeClasses(o.status)} w-max`}>
                                {o.status === 'CONFIRMED'
                                  ? o.fulfillment_source === 'DEPOT_STOCK'
                                    ? 'CONFIRMED (DEPOT STOCK)'
                                    : 'CONFIRMED (PO)'
                                  : o.status === 'PUNCHED_TO_PRINCIPAL'
                                  ? 'CONFIRMED (PO)'
                                  : o.status === 'PUNCHED'
                                  ? 'Awaiting BE Verification'
                                  : o.status}
                              </span>
                              {o.exception_comment && (
                                <span className="text-[10px] text-destructive-fg italic max-w-xs truncate">
                                  {o.exception_comment}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right space-x-1">
                            <button
                              onClick={() => handleOpenOrderDetail(o)}
                              className={`${THEME_CLASSES.buttonSecondary} !px-2 !py-1 !text-[10px]`}
                            >
                              View/Edit
                            </button>

                            {o.status === 'DELIVERED' || o.status === 'INVOICED' || o.status === 'VERIFIED_AND_INVOICED' ? (
                              <span className={THEME_CLASSES.badgeSuccess}>
                                <CheckCircle2 size={11} /> {o.status === 'DELIVERED' ? 'Delivered' : 'Invoiced'}
                              </span>
                            ) : o.status === 'DISPATCHED' ? (
                              <span className={THEME_CLASSES.badgeInfo}>
                                <Truck size={11} /> Dispatched
                              </span>
                            ) : o.status === 'PENDING_VERIFICATION' || o.status === 'PUNCHED' || o.status === 'CLEARED' || o.status === 'FLAGGED' ? (
                              <span
                                title="Delivery Locked: Billing Executive must verify this order before downstream processing"
                                className={`${THEME_CLASSES.badgeNeutral} cursor-not-allowed`}
                              >
                                <Lock size={10} /> Pending Verification
                              </span>
                            ) : (
                              <span
                                title="Delivery confirmation is handled by Depot Dispatcher or Billing Office Dispatch Sheet"
                                className={THEME_CLASSES.badgeInfo}
                              >
                                <Truck size={10} /> Depot Dispatch
                              </span>
                            )}

                            {o.status === 'CONFIRMED' || o.status === 'PUNCHED_TO_PRINCIPAL' ? (
                              <span className={THEME_CLASSES.badgeInfo}>
                                <CheckCircle2 size={11} /> Confirmed
                              </span>
                            ) : (
                              <button
                                onClick={() => {
                                  setActiveTab('COMPANY_COMPILATION');
                                  setExpandedCompanyId(distinctCompIds[0] || o.company_id);
                                }}
                                className={`${THEME_CLASSES.buttonSecondary} !px-2 !py-1 !text-[10px]`}
                                title="Consolidate for Principal PO or confirm from Depot Stock."
                              >
                                Compile / Confirm →
                              </button>
                            )}

                            {(o.status === 'PUNCHED' || o.status === 'PENDING_VERIFICATION') && (
                              <button
                                onClick={() => setFlaggingOrder(o)}
                                className={`${THEME_CLASSES.buttonDestructiveSubtle} !px-2 !py-1 !text-[10px]`}
                              >
                                Flag
                              </button>
                            )}

                            {o.status === 'FLAGGED' && (
                              <button
                                onClick={() => updateOrderStatus(o.id, 'PENDING_VERIFICATION')}
                                className={`${THEME_CLASSES.buttonPrimary} !px-2 !py-1 !text-[10px]`}
                              >
                                Return to Pending
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <TablePagination
              totalItems={filteredOrders.length}
              currentPage={safeReviewQueuePage}
              pageSize={reviewQueuePageSize}
              onPageChange={setReviewQueuePage}
              onPageSizeChange={(nextSize) => {
                setReviewQueuePageSize(nextSize);
                setReviewQueuePage(1);
              }}
              itemLabel="orders"
            />
          </div>
        </div>
      )}

      {/* TAB 2: COMPANY-WISE ORDER COMPILATION & PORTAL EXPORT */}
      {activeTab === 'COMPANY_COMPILATION' && (
        <div className="space-y-6">
          {/* Top Operational Workflow Callout Banner */}
          <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-4`}>
            <div className="flex items-start gap-3 max-w-3xl">
              <div className="p-2.5 bg-brand-subtle text-brand-fg rounded-xl border border-brand-border mt-0.5">
                <FileCheck size={20} />
              </div>
              <div>
                <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-brand-fg">
                  Principal Company Portal Export Engine
                </div>
                <h3 className="text-sm font-bold text-fg-emphasized mt-0.5">
                  Company-Wise Order Compilation for Manual Principal Portal Upload
                </h3>
                <p className="text-xs text-fg-muted mt-1 leading-relaxed">
                  Orders verified by billing executives or cleared by sanity checks are aggregated SKU-wise for each principal company (e.g., Britannia, Marico, Parle, ITC, Dabur). Export consolidated primary PO CSVs or copy formatted order text to manually place orders on principal portals without re-keying data.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleExportAllCompaniesMasterCsv}
                className={THEME_CLASSES.buttonPrimary}
                title="Export single CSV containing primary POs for all companies & update statuses"
              >
                <Download size={14} /> Export All Companies Master PO (CSV)
              </button>
              <button
                onClick={handleExportAllCompaniesDetailedCsv}
                className={THEME_CLASSES.buttonSecondary}
                title="Export itemized store-level line items for all companies"
              >
                <FileSpreadsheet size={14} /> Export Master Store Lines (CSV)
              </button>
            </div>
          </div>

          {/* Compilation Scope Controls & Date Picker Bar */}
          <div className={`${THEME_CLASSES.card} p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs`}>
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-fg-muted font-semibold flex items-center gap-1">
                <Filter size={13} className="text-brand-fg" /> Filter Scope:
              </span>
              <div className="flex flex-wrap items-center gap-1.5 bg-muted p-1 rounded-lg border border-border">
                <button
                  onClick={() => setCompilationStatusScope('VERIFIED_ONLY')}
                  className={`px-3 py-1.5 rounded-md font-semibold text-xs transition-colors flex items-center gap-1 cursor-pointer ${
                    compilationStatusScope === 'VERIFIED_ONLY'
                      ? 'bg-brand-solid text-white font-bold'
                      : 'text-fg-muted hover:text-fg'
                  }`}
                >
                  <CheckCircle2 size={12} />
                  Verified by Billing Executives ({verifiedByBillingCount})
                </button>
                <button
                  onClick={() => setCompilationStatusScope('ALL_CLEARED')}
                  className={`px-3 py-1.5 rounded-md font-semibold text-xs transition-colors cursor-pointer ${
                    compilationStatusScope === 'ALL_CLEARED'
                      ? 'bg-brand-solid text-white font-bold'
                      : 'text-fg-muted hover:text-fg'
                  }`}
                >
                  All Cleared & Invoiced Orders ({clearedCount})
                </button>
                <button
                  onClick={() => setCompilationStatusScope('ALL_INCL_PUNCHED')}
                  className={`px-3 py-1.5 rounded-md font-semibold text-xs transition-colors cursor-pointer ${
                    compilationStatusScope === 'ALL_INCL_PUNCHED'
                      ? 'bg-brand-solid text-white font-bold'
                      : 'text-fg-muted hover:text-fg'
                  }`}
                >
                  All Non-Flagged System Orders ({orders.filter((o) => o.status !== 'FLAGGED').length})
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-fg-muted font-medium">Batch Date:</span>
              <input
                type="date"
                value={compilationDate}
                onChange={(e) => setCompilationDate(e.target.value)}
                className={THEME_CLASSES.input}
              />
            </div>
          </div>

          {/* Principal Companies Aggregated Sections */}
          <div className="space-y-6">
            {companies.map((comp) => {
              const companyOrders = getCompanyCompilationOrders(comp);
              const verifiedCompanyOrders = companyOrders.filter(
                (o) => o.status === 'VERIFIED' || o.status === 'VERIFIED_BY_BILLING'
              );
              const depotEvals = evaluateOrdersAgainstDepotStock(
                verifiedCompanyOrders,
                comp.id,
                stockLedger,
                orders,
                skus,
                companies
              );
              const fullStockOrderCount = Object.values(depotEvals).filter((e) => e.status === 'FULL_STOCK').length;
              const partialStockOrderCount = Object.values(depotEvals).filter((e) => e.status === 'PARTIAL_STOCK').length;
              const hasAnyDepotStock = fullStockOrderCount > 0 || partialStockOrderCount > 0;

              const skuAggMap: Record<
                string,
                { skuId: string; code: string; name: string; pack: string; quantity: number; unit_price: number; total: number; depotAvail: number }
              > = {};

              const representedDepots = Array.from(
                new Set(
                  [
                    comp.dispatch_point_id || '',
                    ...companyOrders.map((o) =>
                      resolveOrderPrimaryDispatchPointId(o, companies, skus, dispatchPoints)
                    ),
                  ].filter((dpId) => dpId && dpId !== UNMAPPED_DISPATCH_POINT_ID)
                )
              );
              const skuDepotAvailSum: Record<string, number> = {};
              representedDepots.forEach((dpId) => {
                const dpMap = getDepotAvailableStockMap(dpId, stockLedger, orders);
                Object.entries(dpMap).forEach(([skuId, info]) => {
                  skuDepotAvailSum[skuId] = (skuDepotAvailSum[skuId] || 0) + info.availableForConfirmation;
                });
              });

              companyOrders.forEach((o) => {
                const compLines = (o.lines || []).filter(
                  (l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id
                );
                compLines.forEach((l) => {
                  const skuObj = skus.find((s) => s.id === l.sku_id);
                  if (!skuAggMap[l.sku_id]) {
                    skuAggMap[l.sku_id] = {
                      skuId: l.sku_id,
                      code: skuObj?.code || 'SKU-00',
                      name: l.sku_name,
                      pack: skuObj?.pack_size || '1x12',
                      quantity: 0,
                      unit_price: l.unit_price,
                      total: 0,
                      depotAvail: skuDepotAvailSum[l.sku_id] || 0,
                    };
                  }
                  const qty = l.verified_quantity ?? l.quantity;
                  skuAggMap[l.sku_id].quantity += qty;
                  skuAggMap[l.sku_id].total += l.total;
                });
              });

              const skuList = Object.values(skuAggMap);
              const totalCompanyQty = skuList.reduce((sum, r) => sum + r.quantity, 0);
              const totalCompanyVal = skuList.reduce((sum, r) => sum + r.total, 0);
              const isExpanded = expandedCompanyId === comp.id;

              return (
                <div key={comp.id} className={`${THEME_CLASSES.card} p-5 space-y-4`}>
                  {/* Company Header */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
                    <div className="flex items-center gap-3">
                      <CompanyLogo logoUrl={comp.logo_url} name={comp.name} code={comp.code} size="md" />
                      <div>
                        <h3 className="text-base font-bold text-fg-emphasized flex items-center gap-2 flex-wrap">
                          {comp.name}
                          <span className={`${THEME_CLASSES.badgeBrand} font-mono`}>
                            {comp.code}
                          </span>
                          <span className={THEME_CLASSES.badgeNeutral}>
                            GST: {comp.gstin}
                          </span>
                        </h3>
                        <p className="text-xs text-fg-muted mt-0.5 tabular-nums">
                          <span className="text-success-fg font-bold">{companyOrders.length} Store Orders</span> ({verifiedCompanyOrders.length} Ready for Confirmation) | {skuList.length} Unique SKUs | Total Value: <span className="text-fg-emphasized font-semibold">₹{totalCompanyVal.toLocaleString('en-IN')}</span>
                          {hasAnyDepotStock && (
                            <span className="ml-2 text-success-fg font-semibold">
                              • Depot Stock Ready: {fullStockOrderCount} Full{partialStockOrderCount > 0 ? `, ${partialStockOrderCount} Partial` : ''}
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* Fast-Track Confirmation from Existing Depot Stock */}
                      <button
                        onClick={() => {
                          if (verifiedCompanyOrders.length === 0) {
                            setPoActionBanner({
                              type: 'error',
                              text: `No VERIFIED orders available to confirm from Depot Stock for ${comp.name}.`,
                            });
                            return;
                          }
                          setDepotStockModal({
                            company: comp,
                            eligibleOrders: verifiedCompanyOrders,
                            evaluations: depotEvals,
                          });
                        }}
                        disabled={!hasAnyDepotStock || verifiedCompanyOrders.length === 0}
                        className={
                          hasAnyDepotStock && verifiedCompanyOrders.length > 0
                            ? THEME_CLASSES.buttonSuccess
                            : `${THEME_CLASSES.buttonSecondary} opacity-50 cursor-not-allowed`
                        }
                        title={
                          hasAnyDepotStock
                            ? 'Fast-track VERIFIED orders to CONFIRMED directly from available depot stock (supports partial split)'
                            : 'Insufficient live depot stock for verified orders'
                        }
                      >
                        <Warehouse size={14} /> Confirm from Depot Stock
                        {hasAnyDepotStock && (
                          <span className="px-1.5 py-0.5 rounded bg-surface/20 text-[10px] font-bold tabular-nums">
                            {fullStockOrderCount + partialStockOrderCount}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (verifiedCompanyOrders.length === 0) {
                            setPoActionBanner({
                              type: 'error',
                              text: `No VERIFIED orders ready to submit Principal PO for ${comp.name}. Billing Executive must verify pending orders in Billing → Verify Orders first.`,
                            });
                            return;
                          }
                          const poSkuMap: Record<
                            string,
                            { sku_id: string; code: string; name: string; pack: string; qty: number; landing: number }
                          > = {};
                          verifiedCompanyOrders.forEach((o) => {
                            (o.lines || [])
                              .filter((l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id)
                              .forEach((l) => {
                                const skuObj = skus.find((s) => s.id === l.sku_id);
                                if (!poSkuMap[l.sku_id]) {
                                  poSkuMap[l.sku_id] = {
                                    sku_id: l.sku_id,
                                    code: skuObj?.code || 'SKU-00',
                                    name: l.sku_name,
                                    pack: skuObj?.pack_size || '1x12',
                                    qty: 0,
                                    landing: skuObj?.landing_price || l.unit_price * 0.85,
                                  };
                                }
                                poSkuMap[l.sku_id].qty += l.verified_quantity ?? l.quantity;
                              });
                          });
                          const items = Object.values(poSkuMap).map((it) => ({
                            sku_id: it.sku_id,
                            sku_code: it.code,
                            sku_name: it.name,
                            pack_size: it.pack,
                            total_quantity: it.qty,
                            demanded_quantity: it.qty,
                            purchase_price: it.landing,
                            master_landing_price: it.landing,
                            total_amount: it.qty * it.landing,
                            verified_rate: true,
                            is_rate_verified: true,
                          }));
                          if (items.length === 0) {
                            setPoActionBanner({
                              type: 'error',
                              text: `Verified orders for ${comp.name} have no matching SKU lines to build a Principal PO.`,
                            });
                            return;
                          }
                          const poNumber = `PO-${comp.code}-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`;
                          const totalPOVal = items.reduce((s, i) => s + i.total_amount, 0);
                          const totalPOUnits = items.reduce((s, i) => s + i.total_quantity, 0);

                          addPurchaseOrder({
                            id: `po_${Date.now()}_${comp.code.toLowerCase()}`,
                            tenant_id: activeTenant?.id || 'tenant_ms_enterprises',
                            po_number: poNumber,
                            company_id: comp.id,
                            company_name: comp.name,
                            company_code: comp.code,
                            status: 'SUBMITTED_TO_PRINCIPLE',
                            gate_verified_by: currentUser?.name || 'Order Puncher',
                            items,
                            total_quantity: totalPOUnits,
                            total_amount: totalPOVal,
                            created_at: new Date().toISOString(),
                            submitted_at: new Date().toISOString(),
                            linked_order_ids: verifiedCompanyOrders.map((o) => o.id),
                            notes: `Generated from ${verifiedCompanyOrders.length} verified store orders. Sent to ${comp.name} ERP portal.`,
                          });

                          setPoActionBanner({
                            type: 'success',
                            showPoTabLink: true,
                            text: `Principal PO ${poNumber} submitted for ${comp.name} (${items.length} SKUs, ${totalPOUnits.toLocaleString()} units, ₹${totalPOVal.toLocaleString('en-IN')}). ${verifiedCompanyOrders.length} order(s) transitioned to CONFIRMED and queued on Tomorrow's Dispatch Sheet.`,
                          });
                        }}
                        className={
                          verifiedCompanyOrders.length > 0
                            ? THEME_CLASSES.buttonPrimary
                            : THEME_CLASSES.buttonSecondary
                        }
                        title={
                          verifiedCompanyOrders.length > 0
                            ? `Generate and submit PO for ${verifiedCompanyOrders.length} verified order(s)`
                            : 'No VERIFIED orders ready for this company yet'
                        }
                      >
                        <Building size={14} /> Submit Principal PO
                        {verifiedCompanyOrders.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-surface/20 text-[10px] font-bold tabular-nums">
                            {verifiedCompanyOrders.length}
                          </span>
                        )}
                      </button>
                      <button
                        onClick={() => handleExportCompanyCsv(comp, companyOrders)}
                        className={THEME_CLASSES.buttonSecondary}
                        title="Download primary purchase order CSV aggregated SKU-wise"
                      >
                        <Download size={14} /> Export PO (CSV)
                      </button>
                      <button
                        onClick={() => handleCopyCompanySummaryText(comp, companyOrders)}
                        className={THEME_CLASSES.buttonSecondary}
                        title="Copy text summary to paste in manufacturer portal"
                      >
                        <Copy size={13} /> Copy Text
                      </button>
                      <button
                        onClick={() => setExpandedCompanyId(isExpanded ? null : comp.id)}
                        className={THEME_CLASSES.buttonSecondary}
                      >
                        {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        {isExpanded ? 'Hide Stores' : `Store Orders (${companyOrders.length})`}
                      </button>
                    </div>
                  </div>

                  {/* SKU Aggregation Table */}
                  {skuList.length === 0 ? (
                    <div className="p-6 text-center text-fg-subtle text-xs italic bg-muted rounded-xl border border-dashed border-border">
                      No verified store orders captured for {comp.name} under current filter scope.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className={THEME_CLASSES.tableWrapper}>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className={THEME_CLASSES.tableHeadRow}>
                                <th className="py-2.5 px-3">SKU Code</th>
                                <th className="py-2.5 px-3">Product Description</th>
                                <th className="py-2.5 px-3">Pack Size</th>
                                <th className="py-2.5 px-3 text-right">Consolidated Qty (pcs)</th>
                                <th className="py-2.5 px-3 text-right">Depot Avail (Live)</th>
                                <th className="py-2.5 px-3 text-right">Rate (₹)</th>
                                <th className="py-2.5 px-3 text-right">Total Gross Value (₹)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border text-fg">
                              {skuList.map((item, idx) => (
                                <tr key={idx} className={`${THEME_CLASSES.tableRow} font-mono text-[11px]`}>
                                  <td className="py-2 px-3 font-bold text-brand-fg">{item.code}</td>
                                  <td className="py-2 px-3 font-sans font-semibold text-fg-emphasized">{item.name}</td>
                                  <td className="py-2 px-3 font-sans text-fg-muted">{item.pack}</td>
                                  <td className="py-2 px-3 text-right font-bold text-warning-fg tabular-nums">{item.quantity.toLocaleString()}</td>
                                  <td className="py-2 px-3 text-right font-bold tabular-nums">
                                    <span
                                      className={
                                        item.depotAvail >= item.quantity
                                          ? THEME_CLASSES.badgeSuccess
                                          : item.depotAvail > 0
                                          ? THEME_CLASSES.badgePending
                                          : THEME_CLASSES.badgeAlert
                                      }
                                    >
                                      {item.depotAvail.toLocaleString()} pcs
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 text-right text-fg-muted tabular-nums">₹{item.unit_price}</td>
                                  <td className="py-2 px-3 text-right font-bold text-success-fg tabular-nums">₹{item.total.toLocaleString('en-IN')}</td>
                                </tr>
                              ))}
                              <tr className="bg-muted font-bold border-t border-border-strong text-xs">
                                <td colSpan={3} className="py-3 px-3 text-fg uppercase font-sans">
                                  Total Consolidated Primary Order for {comp.name}:
                                </td>
                                <td className="py-3 px-3 text-right font-mono text-warning-fg text-sm tabular-nums">
                                  {totalCompanyQty.toLocaleString()} pcs
                                </td>
                                <td className="py-3 px-3"></td>
                                <td className="py-3 px-3"></td>
                                <td className="py-3 px-3 text-right font-mono text-success-fg text-sm tabular-nums">
                                  ₹{totalCompanyVal.toLocaleString('en-IN')}
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Expandable Store Orders Breakdown Drawer */}
                      {isExpanded && (
                        <div className="bg-muted border border-border p-4 rounded-xl space-y-3">
                          <div className="flex items-center justify-between text-xs font-semibold border-b border-border pb-2">
                            <span className="text-fg flex items-center gap-1.5 font-bold">
                              <Building size={14} className="text-brand-fg" />
                              Underlying Store Orders with {comp.code} SKUs ({companyOrders.length})
                            </span>
                            <span className="text-[11px] text-fg-muted tabular-nums">
                              {comp.code} Order Portion Total: <strong className="text-success-fg font-mono">₹{totalCompanyVal.toLocaleString('en-IN')}</strong>
                            </span>
                          </div>

                          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                            {companyOrders.map((ord) => {
                              const compLines = (ord.lines || []).filter(
                                (l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id
                              );
                              const compQty = compLines.reduce((s, l) => s + l.quantity, 0);
                              const compVal = compLines.reduce((s, l) => s + l.total, 0);
                              const stockEval = depotEvals[ord.id];
                              const isVerStatus = ord.status === 'VERIFIED' || ord.status === 'VERIFIED_BY_BILLING';

                              return (
                                <div
                                  key={ord.id}
                                  className="bg-surface border border-border p-3 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs"
                                >
                                  <div>
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="font-mono font-bold text-brand-fg">{ord.order_number}</span>
                                      <span className="text-fg-subtle">({ord.order_date})</span>
                                      <span className={getStatusBadgeClasses(ord.status)}>
                                        {ord.status}
                                      </span>
                                      {isVerStatus && stockEval && (
                                        <span
                                          className={
                                            stockEval.status === 'FULL_STOCK'
                                              ? THEME_CLASSES.badgeSuccess
                                              : stockEval.status === 'PARTIAL_STOCK'
                                              ? THEME_CLASSES.badgePending
                                              : THEME_CLASSES.badgeAlert
                                          }
                                        >
                                          {stockEval.status === 'FULL_STOCK'
                                            ? 'Depot: Full Stock'
                                            : stockEval.status === 'PARTIAL_STOCK'
                                            ? `Depot: Partial (${stockEval.totalFulfillableQty}/${stockEval.totalOrderedQty})`
                                            : 'Depot: No Stock (PO Needed)'}
                                        </span>
                                      )}
                                      {ord.commission_agent_name && (
                                        <span className="text-[10px] text-fg-subtle">
                                          Agent: {ord.commission_agent_name}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-fg font-semibold mt-0.5">
                                      {ord.retailer_name_raw} <span className="text-fg-muted font-normal">| {ord.beat_name}</span>
                                    </p>
                                  </div>

                                  <div className="flex items-center gap-2">
                                    <div className="text-right tabular-nums">
                                      <div className="text-fg-subtle text-[11px]">
                                        {compLines.length} {comp.code} SKUs | {compQty} Pcs
                                      </div>
                                      <div className="font-bold text-success-fg font-mono">
                                        ₹{compVal.toLocaleString('en-IN')}
                                      </div>
                                    </div>
                                    {isVerStatus && stockEval?.status === 'FULL_STOCK' && !stockEval.isMultiCompanyOrder && (
                                      <button
                                        onClick={() => {
                                          const res = confirmOrdersFromDepotStock([ord.id], currentUser?.name || 'Order Puncher');
                                          setPoActionBanner({
                                            type: res.success ? 'success' : 'error',
                                            text: res.message,
                                          });
                                        }}
                                        className={`${THEME_CLASSES.buttonSuccess} !px-2.5 !py-1 !text-[10px]`}
                                        title="Confirm directly from Depot Stock without Principal PO"
                                      >
                                        <Warehouse size={11} /> Confirm Stock
                                      </button>
                                    )}
                                    {isVerStatus && stockEval?.status === 'PARTIAL_STOCK' && (
                                      <button
                                        onClick={() => {
                                          setDepotStockModal({
                                            company: comp,
                                            eligibleOrders: [ord],
                                            evaluations: { [ord.id]: stockEval },
                                          });
                                        }}
                                        className="px-2.5 py-1 rounded-lg bg-warning-subtle hover:bg-warning-muted text-warning-fg border border-warning-border text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                                        title="Split available depot stock & route shortage to Principal PO"
                                      >
                                        <GitBranch size={11} /> Split Stock / PO
                                      </button>
                                    )}
                                    <button
                                      onClick={() => handleOpenOrderDetail(ord)}
                                      className={`${THEME_CLASSES.buttonSecondary} !p-1.5`}
                                      title="View full order line details"
                                    >
                                      <Eye size={14} />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: PRINCIPLE PURCHASE ORDERS (POs) & FACTORY SHIPMENTS */}
      {activeTab === 'PRINCIPLE_POS' && (
        <div className="space-y-6">
          {/* Top Banner */}
          <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-4`}>
            <div className="flex items-start gap-3 max-w-3xl">
              <div className="p-2.5 bg-info-subtle text-info-fg rounded-xl border border-info-border mt-0.5">
                <Building size={20} />
              </div>
              <div>
                <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-info-fg">
                  Principle Company Fulfillment Pipeline
                </div>
                <h3 className="text-sm font-bold text-fg-emphasized mt-0.5">
                  Consolidated Principle Purchase Orders & In-Transit Factory Shipments
                </h3>
                <p className="text-xs text-fg-muted mt-1 leading-relaxed">
                  Track all aggregated Purchase Orders submitted to Principal Companies (Britannia, Marico, Parle, etc.). Once the manufacturer confirms dispatch, mark as "Dispatched by Principle" to alert the Dispatcher for Inward Docking.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveTab('COMPANY_COMPILATION')}
                className={THEME_CLASSES.buttonPrimary}
              >
                <Plus size={15} /> Consolidate New Principle PO
              </button>
            </div>
          </div>

          {/* Filter Bar */}
          <div className={`${THEME_CLASSES.card} p-3 flex items-center justify-between gap-3 text-xs`}>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-fg-muted font-semibold">Status Filter:</span>
              <div className="flex flex-wrap items-center gap-1.5 bg-muted p-1 rounded-lg border border-border">
                {(['ALL', 'SUBMITTED_TO_PRINCIPLE', 'DISPATCHED_BY_PRINCIPLE', 'INWARDED_AT_DEPOT'] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => setPoStatusFilter(st)}
                    className={`px-3 py-1 rounded-md font-semibold text-xs transition-colors cursor-pointer ${
                      poStatusFilter === st ? 'bg-brand-solid text-white font-bold' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    {st === 'ALL'
                      ? `All (${purchaseOrders.length})`
                      : st === 'SUBMITTED_TO_PRINCIPLE'
                      ? `Submitted (${purchaseOrders.filter((p) => p.status === 'SUBMITTED_TO_PRINCIPLE').length})`
                      : st === 'DISPATCHED_BY_PRINCIPLE'
                      ? `In-Transit (${purchaseOrders.filter((p) => p.status === 'DISPATCHED_BY_PRINCIPLE').length})`
                      : `Inwarded (${purchaseOrders.filter((p) => p.status === 'INWARDED_AT_DEPOT').length})`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* PO List */}
          <div className="space-y-4">
            {purchaseOrders.filter((po) => poStatusFilter === 'ALL' || po.status === poStatusFilter).length === 0 ? (
              <div className={`${THEME_CLASSES.card} p-12 text-center space-y-2`}>
                <Building size={32} className="mx-auto text-fg-subtle" />
                <p className="text-fg-muted font-medium text-sm">No Principle Purchase Orders match this filter.</p>
                <p className="text-fg-subtle text-xs">Go to "SKU-Wise Principle PO Consolidation" to aggregate verified orders into a new PO.</p>
              </div>
            ) : (
              purchaseOrders
                .filter((po) => poStatusFilter === 'ALL' || po.status === poStatusFilter)
                .map((po) => {
                  const statusMeta: Record<string, { badgeClass: string; label: string }> = {
                    SUBMITTED_TO_PRINCIPLE: {
                      badgeClass: THEME_CLASSES.badgePending,
                      label: 'Submitted to Principle (Awaiting Factory Truck)',
                    },
                    DISPATCHED_BY_PRINCIPLE: {
                      badgeClass: THEME_CLASSES.badgeInfo,
                      label: 'Factory Dispatched — In-Transit to Depot',
                    },
                    INWARDED_AT_DEPOT: {
                      badgeClass: THEME_CLASSES.badgeSuccess,
                      label: 'Stock Inwarded & Docked at Depot',
                    },
                  };

                  const currentSt = statusMeta[po.status] || statusMeta.SUBMITTED_TO_PRINCIPLE;
                  const poComp = companies.find((c) => c.id === po.company_id);

                  return (
                    <div key={po.id} className={`${THEME_CLASSES.card} p-5 space-y-4`}>
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
                        <div className="flex items-center gap-3">
                          <CompanyLogo
                            logoUrl={poComp?.logo_url}
                            name={po.company_name}
                            code={po.company_code}
                            size="md"
                          />
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="text-base font-bold text-fg-emphasized">{po.po_number}</h3>
                              <span className={`${THEME_CLASSES.badgeBrand} font-mono`}>
                                {po.company_code}
                              </span>
                              <span className={currentSt.badgeClass}>
                                {currentSt.label}
                              </span>
                            </div>
                            <p className="text-xs text-fg-muted mt-0.5">
                              Principal: <strong className="text-fg-emphasized">{po.company_name}</strong> | Rate Gate Verified By: <strong className="text-brand-fg">{po.gate_verified_by}</strong> | Created: {new Date(po.created_at).toLocaleDateString()}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {po.status === 'SUBMITTED_TO_PRINCIPLE' && (
                            <span className={THEME_CLASSES.badgeInfo}>
                              <CheckCircle2 size={13} /> Queued on Dispatch Sheet (D+1) • Ready for Depot Inward
                            </span>
                          )}
                          {po.status === 'DISPATCHED_BY_PRINCIPLE' && (
                            <span className={THEME_CLASSES.badgeInfo}>
                              <Clock size={13} /> In-Transit (Ready for Depot Inward)
                            </span>
                          )}
                          {po.status === 'INWARDED_AT_DEPOT' && (
                            <span className={THEME_CLASSES.badgeSuccess}>
                              <CheckCircle2 size={13} /> Stock Docked at Depot ({new Date(po.inwarded_at || '').toLocaleDateString()})
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Items table */}
                      <div className={THEME_CLASSES.tableWrapper}>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className={THEME_CLASSES.tableHeadRow}>
                                <th className="py-2.5 px-3">SKU Code</th>
                                <th className="py-2.5 px-3">Description</th>
                                <th className="py-2.5 px-3">Pack</th>
                                <th className="py-2.5 px-3 text-right">Demanded Units</th>
                                <th className="py-2.5 px-3 text-right">Master Landing Price (₹)</th>
                                <th className="py-2.5 px-3 text-right">Total Amount (₹)</th>
                                <th className="py-2.5 px-3 text-center">Rate Verified</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border text-fg">
                              {po.items.map((item, idx) => (
                                <tr key={idx} className={`${THEME_CLASSES.tableRow} font-mono text-[11px]`}>
                                  <td className="py-2 px-3 font-bold text-brand-fg">{item.sku_code}</td>
                                  <td className="py-2 px-3 font-sans font-semibold text-fg-emphasized">{item.sku_name}</td>
                                  <td className="py-2 px-3 font-sans text-fg-muted">{item.pack_size}</td>
                                  <td className="py-2 px-3 text-right font-bold text-warning-fg tabular-nums">{(item.demanded_quantity ?? item.total_quantity ?? 0).toLocaleString()}</td>
                                  <td className="py-2 px-3 text-right text-fg-muted tabular-nums">₹{item.master_landing_price ?? item.purchase_price ?? 0}</td>
                                  <td className="py-2 px-3 text-right font-bold text-success-fg tabular-nums">₹{item.total_amount.toLocaleString('en-IN')}</td>
                                  <td className="py-2 px-3 text-center text-success-fg font-bold">✓ Verified</td>
                                </tr>
                              ))}
                              <tr className="bg-muted font-bold border-t border-border-strong text-xs">
                                <td colSpan={3} className="py-3 px-3 text-fg uppercase font-sans">
                                  Total Purchase Order Value:
                                </td>
                                <td className="py-3 px-3 text-right font-mono text-warning-fg text-sm tabular-nums">
                                  {po.total_quantity.toLocaleString()} pcs
                                </td>
                                <td className="py-3 px-3"></td>
                                <td className="py-3 px-3 text-right font-mono text-success-fg text-sm tabular-nums">
                                  ₹{po.total_amount.toLocaleString('en-IN')}
                                </td>
                                <td className="py-3 px-3"></td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  );
                })
            )}
          </div>
        </div>
      )}

      {/* TAB 4: PORTAL SUBMISSION HISTORY */}
      {activeTab === 'AUDIT_LOGS' && (
        <div className="space-y-4">
          <div className={`${THEME_CLASSES.card} p-4 flex items-center justify-between`}>
            <div>
              <h3 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                <FileText size={16} className="text-brand-fg" /> Principal Portal Compilation Audit Trail
              </h3>
              <p className="text-xs text-fg-muted mt-0.5">
                Log of compiled order CSV exports generated for principal portals (Britannia, Marico, Parle, ITC, etc.).
              </p>
            </div>
          </div>

          <div className={THEME_CLASSES.tableWrapper}>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="py-3 px-4">Export Timestamp</th>
                  <th className="py-3 px-4">Principal Company</th>
                  <th className="py-3 px-4 text-center">Orders Included</th>
                  <th className="py-3 px-4 text-center">SKU Count</th>
                  <th className="py-3 px-4 text-right">Total Quantity</th>
                  <th className="py-3 px-4 text-right">Total Value (₹)</th>
                  <th className="py-3 px-4">Exported File</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-fg">
                {auditLogs.map((log) => (
                  <tr key={log.id} className={THEME_CLASSES.tableRow}>
                    <td className="py-3 px-4 font-mono text-fg-muted tabular-nums">{log.timestamp}</td>
                    <td className="py-3 px-4 font-bold text-fg-emphasized">
                      {log.company_name} ({log.company_code})
                    </td>
                    <td className="py-3 px-4 text-center font-mono font-bold text-brand-fg tabular-nums">{log.order_count}</td>
                    <td className="py-3 px-4 text-center font-mono tabular-nums">{log.sku_count}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-warning-fg tabular-nums">
                      {log.total_quantity.toLocaleString()} pcs
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-success-fg tabular-nums">
                      ₹{log.total_value.toLocaleString('en-IN')}
                    </td>
                    <td className="py-3 px-4">
                      <span className="text-[11px] font-mono text-fg-muted flex items-center gap-1">
                        <Download size={12} className="text-brand-fg" />
                        {log.file_name}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: DISTRIBUTORS & INSTITUTIONS (BE DIRECT SCOPE) */}
      {activeTab === 'DISTRIBUTORS_INSTITUTIONS' && (
        <BEDistributorOrdersView />
      )}

      {/* MODAL: REGISTER NEW GT RETAILER */}
      {isAddRetailerOpen && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-md p-6 space-y-4`}>
            <div className="flex items-center justify-between pb-2 border-b border-border">
              <div>
                <span className="text-[10px] font-bold text-success-fg uppercase tracking-wider">Commission Agent Store Onboarding</span>
                <h3 className="text-base font-bold text-fg-emphasized flex items-center gap-2 mt-0.5">
                  <UserCheck size={18} className="text-success-fg" /> Onboard Retailer Outlet
                </h3>
              </div>
              <button
                onClick={() => {
                  setIsAddRetailerOpen(false);
                  setModalFormError(null);
                }}
                className="text-fg-muted hover:text-fg-emphasized font-bold text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            {modalFormError && (
              <div className="p-2.5 rounded-xl bg-destructive-subtle border border-destructive-border text-destructive-fg text-xs font-medium flex items-center justify-between gap-2">
                <span>{modalFormError}</span>
                <button type="button" onClick={() => setModalFormError(null)} className="font-bold cursor-pointer">✕</button>
              </div>
            )}

            {/* Validation helper variables */}
            {(() => {
              const phoneStatus = validatePhoneNumber(newRetPhone, false);
              const gstinStatus = validateGSTIN(newRetGstin, false);
              const cleanPhoneDigits = newRetPhone.replace(/\D/g, '');
              const existingStoreWithPhone =
                cleanPhoneDigits.length === 10
                  ? retailers.find((r) => r.phone.trim().replace(/\D/g, '') === cleanPhoneDigits)
                  : undefined;

              return (
                <form onSubmit={handleCreateRetailer} className="space-y-3.5 text-xs">
                  <div>
                    <label className="block text-[11px] font-bold text-fg mb-1 flex items-center justify-between">
                      <span>Outlet / Store Name *</span>
                      {newRetName.trim().length >= 2 ? (
                        <span className="text-[9px] text-success-fg font-medium flex items-center gap-0.5">
                          <CheckCircle2 size={10} /> Valid Name
                        </span>
                      ) : newRetName.length > 0 ? (
                        <span className="text-[9px] text-warning-fg font-medium flex items-center gap-0.5">
                          <AlertCircle size={10} /> Min 2 characters
                        </span>
                      ) : null}
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Laxmi General Store & Provision"
                      value={newRetName}
                      onChange={(e) => setNewRetName(e.target.value)}
                      className={`${THEME_CLASSES.input} w-full p-2.5 ${
                        newRetName.length > 0 && newRetName.trim().length < 2
                          ? '!border-warning-border'
                          : ''
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-fg mb-1 flex items-center justify-between">
                      <span>Contact Number (10 Digits) *</span>
                      <span className="text-[10px] font-mono tabular-nums">
                        {existingStoreWithPhone ? (
                          <span className="text-destructive-fg font-bold flex items-center gap-0.5">
                            <AlertTriangle size={10} /> Duplicate Contact
                          </span>
                        ) : newRetPhone.length === 10 && phoneStatus.isValid ? (
                          <span className="text-success-fg flex items-center gap-0.5">
                            <CheckCircle2 size={10} /> 10/10 Digits Valid
                          </span>
                        ) : newRetPhone.length > 0 ? (
                          <span className="text-warning-fg flex items-center gap-0.5">
                            <AlertCircle size={10} /> {newRetPhone.length}/10 digits
                          </span>
                        ) : (
                          <span className="text-success-fg">Unique Store Key</span>
                        )}
                      </span>
                    </label>
                    <input
                      type="tel"
                      required
                      placeholder="e.g. 9876543210"
                      maxLength={10}
                      value={newRetPhone}
                      onChange={(e) => setNewRetPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      className={`${THEME_CLASSES.input} w-full p-2.5 font-mono tabular-nums ${
                        existingStoreWithPhone
                          ? '!border-destructive-border'
                          : newRetPhone.length > 0 && !phoneStatus.isValid
                          ? '!border-warning-border'
                          : ''
                      }`}
                    />

                    {/* Prominent Duplicate Contact Number Alert Banner */}
                    {existingStoreWithPhone && (
                      <div className="mt-2 p-2.5 rounded-xl bg-destructive-subtle border border-destructive-border text-destructive-fg text-xs space-y-1.5">
                        <div className="flex items-center gap-1.5 font-bold">
                          <AlertTriangle size={14} className="shrink-0" />
                          <span>Store Onboarding Blocked (Duplicate Contact Number):</span>
                        </div>
                        <p className="text-[11px] leading-snug opacity-90">
                          Each retailer must have a unique 10-digit contact number.
                        </p>
                        <div className="bg-surface p-2 rounded-lg text-[10px] space-y-0.5 border border-destructive-border">
                          <div className="text-fg-emphasized font-semibold">• Store: {existingStoreWithPhone.name} ({existingStoreWithPhone.code})</div>
                          <div className="text-fg-muted">• Beat Route: {existingStoreWithPhone.beat_name}</div>
                          <div className="text-fg-muted">• Registered Phone: <span className="font-mono text-success-fg tabular-nums">{existingStoreWithPhone.phone}</span></div>
                        </div>
                      </div>
                    )}

                    {!existingStoreWithPhone && newRetPhone.length > 0 && !phoneStatus.isValid && (
                      <p className="text-[10px] text-warning-fg mt-1 flex items-center gap-1">
                        <AlertCircle size={11} /> {phoneStatus.error}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-fg mb-1">
                        Select Beat * (1:1 FMCG Primary Beat)
                      </label>
                      <select
                        required
                        value={newRetBeatId}
                        onChange={(e) => setNewRetBeatId(e.target.value)}
                        className={`${THEME_CLASSES.select} w-full p-2.5`}
                      >
                        {beats.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({b.code}) {b.assigned_agent_name ? `— ${b.assigned_agent_name}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-fg mb-1">Trade Channel</label>
                      <select
                        value={newRetChannel}
                        onChange={(e) => setNewRetChannel(e.target.value as any)}
                        className={`${THEME_CLASSES.select} w-full p-2.5`}
                      >
                        <option value="GT">GT (General Trade)</option>
                        <option value="MT">MT (Modern Trade)</option>
                        <option value="INSTITUTIONAL">Institutional / HoReCa</option>
                        <option value="ECOMMERCE">E-Commerce</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-fg-muted mb-1">Owner / Contact Person</label>
                      <input
                        type="text"
                        placeholder="e.g. Rajesh Sharma"
                        value={newRetOwner}
                        onChange={(e) => setNewRetOwner(e.target.value)}
                        className={`${THEME_CLASSES.input} w-full`}
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-fg mb-1 flex items-center justify-between">
                        <span>GSTIN Number</span>
                        <span className="text-[9px] text-fg-subtle">Optional</span>
                      </label>
                      <input
                        type="text"
                        maxLength={15}
                        placeholder="e.g. 27AAAAA0000A1Z5"
                        value={newRetGstin}
                        onChange={(e) => setNewRetGstin(e.target.value.toUpperCase().replace(/[\s-]/g, ''))}
                        className={`${THEME_CLASSES.input} w-full uppercase font-mono ${
                          newRetGstin.length > 0
                            ? gstinStatus.isValid
                              ? '!border-success-border'
                              : '!border-destructive-border'
                            : ''
                        }`}
                      />
                    </div>
                  </div>

                  {/* Real-time GSTIN validation feedback */}
                  {newRetGstin.length > 0 && (
                    <div
                      className={`p-2 rounded-xl text-[10px] flex items-start gap-1.5 border ${
                        gstinStatus.isValid
                          ? 'bg-success-subtle border-success-border text-success-fg'
                          : 'bg-destructive-subtle border-destructive-border text-destructive-fg'
                      }`}
                    >
                      {gstinStatus.isValid ? (
                        <>
                          <CheckCircle2 size={13} className="shrink-0 mt-0.5" />
                          <div>
                            <strong>Valid 15-character GSTIN:</strong> State {newRetGstin.slice(0, 2)} | PAN {newRetGstin.slice(2, 12)} | Checksum {newRetGstin.slice(12)}
                          </div>
                        </>
                      ) : (
                        <>
                          <AlertCircle size={13} className="shrink-0 mt-0.5" />
                          <div>
                            <strong>GSTIN Validation Notice:</strong> {gstinStatus.error}
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {newRetGstin.length === 0 && (
                    <p className="text-[10px] text-fg-subtle italic">
                      Tip: For unregistered / composition stores, leave the GSTIN field empty.
                    </p>
                  )}

                  <div className="flex justify-end gap-2 pt-3 border-t border-border">
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddRetailerOpen(false);
                        setModalFormError(null);
                      }}
                      className={THEME_CLASSES.buttonSecondary}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className={THEME_CLASSES.buttonSuccess}
                    >
                      <UserCheck size={14} /> Complete Store Onboarding
                    </button>
                  </div>
                </form>
              );
            })()}
          </div>
        </div>
      )}

      {/* MODAL: SANITY EXCEPTION FLAGGING */}
      {flaggingOrder && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-md p-6 space-y-4`}>
            <div className="flex items-center justify-between pb-2 border-b border-border">
              <h3 className="text-sm font-bold text-destructive-fg flex items-center gap-2">
                <AlertOctagon size={16} /> Flag Order Sanity Exception
              </h3>
              <button onClick={() => setFlaggingOrder(null)} className="text-fg-muted hover:text-fg-emphasized font-bold text-xs cursor-pointer">
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveFlag} className="space-y-3 text-xs">
              <p className="text-fg-muted">
                Flagging order <strong className="text-fg-emphasized">{flaggingOrder.order_number}</strong> ({flaggingOrder.retailer_name_raw}).
                This notifies the field agent / office admin for clarification.
              </p>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1">Exception / Flag Reason *</label>
                <textarea
                  required
                  rows={3}
                  placeholder="e.g. SKU rate variance, missing GSTIN or suspicious order quantity..."
                  value={flagReason}
                  onChange={(e) => setFlagReason(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full p-2.5`}
                ></textarea>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFlaggingOrder(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button type="submit" className={THEME_CLASSES.buttonDestructiveSolid}>
                  Flag & Request Clarification
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ORDER DETAIL & LINE EDITING */}
      {selectedOrderForDetail && (
        <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-xl p-6 space-y-4 my-8`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <span className="text-[10px] font-mono text-brand-fg uppercase font-semibold">
                  Order Detailed Audit & Line Verification
                </span>
                <h3 className="text-base font-bold text-fg-emphasized flex items-center gap-2">
                  <ShoppingCart size={18} className="text-brand-fg" />
                  {selectedOrderForDetail.order_number}
                </h3>
              </div>

              <button
                onClick={() => {
                  setSelectedOrderForDetail(null);
                  setModalFormError(null);
                }}
                className="text-fg-muted hover:text-fg-emphasized font-bold text-xs cursor-pointer"
              >
                ✕ Close
              </button>
            </div>

            {modalFormError && (
              <div className="p-2.5 rounded-xl bg-destructive-subtle border border-destructive-border text-destructive-fg text-xs font-medium flex items-center justify-between gap-2">
                <span>{modalFormError}</span>
                <button type="button" onClick={() => setModalFormError(null)} className="font-bold cursor-pointer">✕</button>
              </div>
            )}

            {/* Order Meta Info */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 bg-muted border border-border rounded-xl text-xs">
              <div>
                <span className="text-fg-subtle block text-[10px]">Store / Buyer</span>
                <strong className="text-fg-emphasized">{selectedOrderForDetail.retailer_name_raw}</strong>
              </div>
              <div>
                <span className="text-fg-subtle block text-[10px]">Channel & Beat</span>
                <span className="text-fg">{selectedOrderForDetail.channel} | {selectedOrderForDetail.beat_name}</span>
              </div>
              <div>
                <span className="text-fg-subtle block text-[10px]">Order Date</span>
                <span className="text-fg tabular-nums">{selectedOrderForDetail.order_date}</span>
              </div>
              <div>
                <span className="text-fg-subtle block text-[10px]">Sanity Status</span>
                <span className={getStatusBadgeClasses(selectedOrderForDetail.status)}>{selectedOrderForDetail.status}</span>
              </div>
            </div>

            {!isEditMode || isOrderPuncher ? (
              /* VIEW MODE */
              <div className="space-y-4 text-xs">
                {(() => {
                  const isVerifiedByBilling = [
                    'VERIFIED',
                    'VERIFIED_BY_BILLING',
                    'CONFIRMED',
                    'INVOICED',
                    'DELIVERED',
                    'PO_GENERATED',
                    'PUNCHED_TO_PRINCIPAL',
                    'PRINCIPAL_DISPATCHED',
                    'APPROVED',
                  ].includes(selectedOrderForDetail.status);
                  const isPrePoEditable = resolveOrderPrePoEditable(selectedOrderForDetail.status);
                  const isDelivered = selectedOrderForDetail.status === 'DELIVERED';
                  const isAgentRole = activeRole === 'COMMISSION_AGENT';

                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-fg-emphasized text-xs">Order Line Items Breakdown</span>

                      {isOrderPuncher ? (
                        <span className={THEME_CLASSES.badgeInfo}>
                          <Lock size={12} /> Stage 3 PO-Only — Lines &amp; Rates Locked
                        </span>
                      ) : isDelivered ? (
                        <span className={THEME_CLASSES.badgeNeutral}>
                          <Lock size={12} /> Delivered — Order Lines Locked
                        </span>
                      ) : !isPrePoEditable || (isAgentRole && isVerifiedByBilling) ? (
                        <span className={THEME_CLASSES.badgeSuccess}>
                          <Lock size={12} /> Verified by Billing Exec — Lines Locked
                        </span>
                      ) : (
                        <button
                          onClick={() => {
                            setIsEditMode(true);
                            setModalFormError(null);
                          }}
                          className={THEME_CLASSES.buttonSecondary}
                        >
                          <Edit3 size={13} /> Edit Order Lines
                        </button>
                      )}
                    </div>
                  );
                })()}

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {(selectedOrderForDetail.lines || []).map((l, idx) => {
                    const comp = getCompanyForSku(l.sku_id);
                    const matchedSku = skus.find((s) => s.id === l.sku_id);
                    const taxRate = resolveLineTaxRate(l, matchedSku) ?? 0;

                    return (
                      <div
                        key={idx}
                        className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between"
                      >
                        <div>
                          <div className="font-bold text-fg-emphasized flex items-center gap-2 flex-wrap">
                            <span>{l.sku_name}</span>
                            <span className={THEME_CLASSES.badgeInfo}>
                              GST {taxRate}%
                            </span>
                            {comp && (
                              <span className={THEME_CLASSES.badgeBrand}>
                                {comp.code}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-fg-muted mt-0.5 tabular-nums">
                            Quantity: <strong className="text-fg-emphasized">{l.quantity} pcs</strong> × Rate: <strong className="text-fg-emphasized">₹{l.unit_price}</strong>
                          </div>
                        </div>

                        <div className="text-right font-mono font-bold text-success-fg text-sm tabular-nums">
                          ₹{l.total.toLocaleString('en-IN')}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {Array.isArray(selectedOrderForDetail.be_amended_items) &&
                  selectedOrderForDetail.be_amended_items.length > 0 && (
                    <div className="p-3 bg-warning-subtle/50 border border-warning-border rounded-xl space-y-1.5 text-[11px]">
                      <div className="font-bold text-warning-fg flex items-center gap-1.5">
                        <Edit3 size={12} /> BE Pre-PO Amendment History
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedOrderForDetail.be_amended_items.map((am, idx) => (
                          <span
                            key={`${am.sku_id}_${idx}`}
                            className="px-2 py-0.5 rounded bg-surface border border-border font-mono text-[10px] text-fg-emphasized tabular-nums"
                          >
                            <strong className="text-warning-fg">{am.action}</strong> {am.sku_name}: {am.original_qty} &rarr; {am.verified_qty}
                            {am.amendment_reason ? ` (${am.amendment_reason})` : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                {(() => {
                  const fin = getOrderFinancialSummary(selectedOrderForDetail, skus);
                  return (
                    <div className="p-3.5 bg-muted border border-border rounded-xl space-y-2 text-xs tabular-nums">
                      <div className="flex justify-between text-fg-muted">
                        <span>Product Value (Taxable Amount):</span>
                        <span className="font-mono text-fg">
                          ₹{fin.productValue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="flex justify-between text-fg-muted">
                        <span>Included GST (SKU Itemized):</span>
                        <span className="font-mono text-warning-fg font-semibold">
                          Incl. ₹{fin.gstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="flex justify-between text-fg-emphasized font-bold text-sm pt-2 border-t border-border">
                        <span className="flex items-center gap-1.5">
                          <span>Total Order Amount:</span>
                          <span className={THEME_CLASSES.badgeSuccess}>
                            GST Included
                          </span>
                        </span>
                        <span className="text-success-fg font-mono text-base font-bold">
                          ₹{fin.totalAmountWithGst.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Delivery Action Control Card */}
                {(() => {
                  const isVerifiedByBilling = [
                    'VERIFIED',
                    'VERIFIED_BY_BILLING',
                    'CONFIRMED',
                    'INVOICED',
                    'VERIFIED_AND_INVOICED',
                    'DELIVERED',
                    'PO_GENERATED',
                    'PUNCHED_TO_PRINCIPAL',
                    'PRINCIPAL_DISPATCHED',
                    'APPROVED',
                  ].includes(selectedOrderForDetail.status);
                  const isPendingVerification =
                    selectedOrderForDetail.status === 'PENDING_VERIFICATION' ||
                    selectedOrderForDetail.status === 'PUNCHED' ||
                    selectedOrderForDetail.status === 'CLEARED' ||
                    selectedOrderForDetail.status === 'FLAGGED';
                  const isCompleted =
                    selectedOrderForDetail.status === 'DELIVERED' ||
                    selectedOrderForDetail.status === 'INVOICED' ||
                    selectedOrderForDetail.status === 'VERIFIED_AND_INVOICED';

                  if (isCompleted) {
                    return (
                      <div className="p-3 bg-success-subtle border border-success-border rounded-xl flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 size={16} className="text-success-fg" />
                          <div>
                            <div className="font-bold text-success-fg text-xs">
                              {selectedOrderForDetail.status === 'DELIVERED'
                                ? 'Order Delivered Successfully'
                                : 'Order Delivered & Invoiced'}
                            </div>
                            <div className="text-[10px] text-fg-muted">
                              Reflected in Party Ledger &amp; Invoicing pipeline.
                            </div>
                          </div>
                        </div>
                        <span className={THEME_CLASSES.badgeSuccess}>
                          {selectedOrderForDetail.status === 'DELIVERED' ? 'DELIVERED' : 'INVOICED'}
                        </span>
                      </div>
                    );
                  }

                  if (isPendingVerification) {
                    return (
                      <div className="p-3 bg-warning-subtle border border-warning-border rounded-xl flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-warning-fg text-xs flex items-center gap-1.5">
                            <Clock size={14} /> Delivery Locked: Awaiting Billing Verification
                          </div>
                          <div className="text-[10px] text-fg-muted mt-0.5">
                            Order cannot move to PO / Dispatch / Delivery until Billing Executive verifies it.
                          </div>
                        </div>
                        <span className={`${THEME_CLASSES.badgeNeutral} cursor-not-allowed`}>
                          <Lock size={12} /> Pending Verification
                        </span>
                      </div>
                    );
                  }

                  if (isVerifiedByBilling) {
                    return (
                      <div className="p-3 bg-brand-subtle border border-brand-border rounded-xl flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-brand-fg text-xs flex items-center gap-1.5">
                            <CheckCircle2 size={14} /> Verified — Stage 3/4 Depot Dispatch Flow
                          </div>
                          <div className="text-[10px] text-fg-muted mt-0.5">
                            Compile Principal PO or allocate Depot Stock. Delivery is confirmed strictly by Depot Dispatcher or Billing Office Dispatch Sheet.
                          </div>
                        </div>
                        <span className={THEME_CLASSES.badgeInfo}>
                          <Truck size={12} /> {selectedOrderForDetail.status}
                        </span>
                      </div>
                    );
                  }

                  return null;
                })()}
              </div>
            ) : (
              /* EDIT MODE */
              <div className="space-y-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-warning-fg">Edit Order Items Before Principal Compilation</span>
                  <button
                    type="button"
                    onClick={() => {
                      const usedSkuIds = new Set(editLines.map((l) => l.sku_id).filter(Boolean));
                      const availableSkus = skus.filter((s) => !usedSkuIds.has(s.id));
                      if (availableSkus.length === 0) {
                        setModalFormError('All catalog products have already been added to this order.');
                        return;
                      }
                      setModalFormError(null);
                      const nextSku = availableSkus[0];
                      setEditLines([
                        ...editLines,
                        { sku_id: nextSku.id, quantity: 10, unit_price: nextSku.selling_price || 10 },
                      ]);
                    }}
                    className="text-xs font-bold text-brand-fg hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    + Add Product Item
                  </button>
                </div>

                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {editLines.map((el, idx) => {
                    const comp = getCompanyForSku(el.sku_id);

                    return (
                      <div
                        key={idx}
                        className="p-3 bg-muted border border-border rounded-xl grid grid-cols-12 gap-2 items-center"
                      >
                        <div className="col-span-5">
                          <label className="text-[10px] text-fg-muted block mb-0.5">
                            Product {comp && `(${comp.code})`}
                          </label>
                          <select
                            value={el.sku_id}
                            onChange={(e) => {
                              const newSkuId = e.target.value;
                              const isDuplicate = editLines.some((l, i) => i !== idx && l.sku_id === newSkuId);
                              if (isDuplicate) {
                                const found = skus.find((s) => s.id === newSkuId);
                                setModalFormError(
                                  `Cannot select "${found?.name || 'this product'}": duplicate products cannot be selected in the same order.`
                                );
                                return;
                              }
                              setModalFormError(null);
                              const copy = [...editLines];
                              copy[idx].sku_id = newSkuId;
                              const found = skus.find((s) => s.id === newSkuId);
                              if (found) copy[idx].unit_price = found.selling_price;
                              setEditLines(copy);
                            }}
                            className={`${THEME_CLASSES.select} w-full`}
                          >
                            {skus.map((s) => {
                              const isUsed = editLines.some((l, i) => i !== idx && l.sku_id === s.id);
                              return (
                                <option key={s.id} value={s.id} disabled={isUsed}>
                                  {s.name}{isUsed ? ' — [Already Added]' : ''}
                                </option>
                              );
                            })}
                          </select>
                        </div>

                        <div className="col-span-3">
                          <label className="text-[10px] text-fg-muted block mb-0.5">Qty</label>
                          <input
                            type="number"
                            min="1"
                            value={el.quantity}
                            onKeyDown={(e) => (e.key === '-' || e.key === 'e') && e.preventDefault()}
                            onChange={(e) => {
                              const copy = [...editLines];
                              copy[idx].quantity = Math.max(1, Math.abs(Number(e.target.value)) || 1);
                              setEditLines(copy);
                            }}
                            className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                          />
                        </div>

                        <div className="col-span-3">
                          <label className="text-[10px] text-fg-muted block mb-0.5">Rate (₹)</label>
                          <input
                            type="number"
                            min="0"
                            value={el.unit_price}
                            onKeyDown={(e) => (e.key === '-' || e.key === 'e') && e.preventDefault()}
                            onChange={(e) => {
                              const copy = [...editLines];
                              copy[idx].unit_price = Math.max(0, Math.abs(Number(e.target.value)) || 0);
                              setEditLines(copy);
                            }}
                            className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                          />
                        </div>

                        <div className="col-span-1 text-right pt-4">
                          {editLines.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setEditLines(editLines.filter((_, i) => i !== idx))}
                              className="text-destructive-fg hover:underline font-bold cursor-pointer"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-border">
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditMode(false);
                      setModalFormError(null);
                    }}
                    className={THEME_CLASSES.buttonSecondary}
                  >
                    Cancel Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!selectedOrderForDetail) return;

                      const seenEditSkus = new Set<string>();
                      for (const l of editLines) {
                        if (!l.sku_id) continue;
                        if (seenEditSkus.has(l.sku_id)) {
                          const targetSku = skus.find((s) => s.id === l.sku_id);
                          setModalFormError(
                            `Duplicate product detected: "${targetSku?.name || l.sku_id}". Duplicate products cannot be selected in the same order.`
                          );
                          return;
                        }
                        seenEditSkus.add(l.sku_id);
                      }

                      const draftLines: OrderLine[] = editLines.map((l, idx) => {
                        const targetSku = skus.find((s) => s.id === l.sku_id) || skus[0];
                        const qty = Math.max(1, Math.abs(Number(l.quantity)) || 1);
                        const rate = Math.max(0, Math.abs(Number(l.unit_price)) || 0);
                        const landing = targetSku.landing_price;
                        const isBelow = rate < landing;

                        return {
                          id: `ol_edit_${Date.now()}_${idx}`,
                          tenant_id: activeTenant.id,
                          order_id: selectedOrderForDetail.id,
                          sku_id: targetSku.id,
                          sku_name: targetSku.name,
                          quantity: qty,
                          verified_quantity: qty,
                          unit_price: rate,
                          landing_price: landing,
                          total: qty * rate,
                          is_below_cost: isBelow,
                          expected_claim_total: isBelow ? (landing - rate) * qty : 0,
                        };
                      });

                      const inclusive = recalculateOrderInclusiveTax(draftLines, skus, { useVerifiedQty: false });
                      const hasBelow = inclusive.lines.some((l) => l.is_below_cost);

                      updateOrder(selectedOrderForDetail.id, {
                        lines: inclusive.lines,
                        total_amount: inclusive.totalAmount,
                        total_payable: inclusive.totalAmount,
                        tax_amount: inclusive.taxAmount,
                        gst_amount: inclusive.taxAmount,
                        taxable_subtotal: inclusive.taxableSubtotal,
                        gross_subtotal: inclusive.taxableSubtotal,
                        is_tax_inclusive: true,
                        has_below_cost_lines: hasBelow,
                      });

                      setPoActionBanner({
                        type: 'success',
                        text: `Order ${selectedOrderForDetail.order_number} updated successfully.`,
                      });
                      setModalFormError(null);
                      setSelectedOrderForDetail(null);
                      setIsEditMode(false);
                    }}
                    className={THEME_CLASSES.buttonPrimary}
                  >
                    Save & Update System Order
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* RATE & QUANTITY VERIFICATION GATE MODAL */}
      {rateVerifyModal && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-5`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-3">
                <CompanyLogo
                  logoUrl={rateVerifyModal.company.logo_url}
                  name={rateVerifyModal.company.name}
                  code={rateVerifyModal.company.code}
                  size="md"
                />
                <div>
                  <h3 className="text-base font-bold text-fg-emphasized flex items-center gap-2">
                    Verify Rates &amp; Quantities Gate — {rateVerifyModal.company.name}
                  </h3>
                  <p className="text-xs text-fg-muted mt-0.5">
                    Stage 3 PO-Only Gate: Read-only Admin SKU Master Landing Rates &amp; BE-Verified Quantities ({rateVerifyModal.orders.length} underlying store orders)
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setRateVerifyModal(null);
                  setModalFormError(null);
                }}
                className={THEME_CLASSES.buttonSecondary}
              >
                ✕
              </button>
            </div>

            {modalFormError && (
              <div className="p-2.5 rounded-xl bg-destructive-subtle border border-destructive-border text-destructive-fg text-xs font-medium flex items-center justify-between gap-2">
                <span>{modalFormError}</span>
                <button type="button" onClick={() => setModalFormError(null)} className="font-bold cursor-pointer">✕</button>
              </div>
            )}

            {/* SKU Line Item Audit Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-fg-muted font-semibold">SKU Line Items ({rateVerifyModal.items.length})</span>
                <button
                  type="button"
                  onClick={() => {
                    const allTrue = rateVerifyModal.items.every((i) => i.verified);
                    setRateVerifyModal({
                      ...rateVerifyModal,
                      items: rateVerifyModal.items.map((i) => ({ ...i, verified: !allTrue })),
                    });
                  }}
                  className="text-brand-fg hover:underline font-semibold text-xs flex items-center gap-1 cursor-pointer"
                >
                  <CheckSquare size={13} /> {rateVerifyModal.items.every((i) => i.verified) ? 'Uncheck All' : 'Verify All SKU Lines'}
                </button>
              </div>

              <div className={THEME_CLASSES.tableWrapper}>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className={THEME_CLASSES.tableHeadRow}>
                        <th className="py-2.5 px-3">SKU Code</th>
                        <th className="py-2.5 px-3">Product Description</th>
                        <th className="py-2.5 px-3">Pack</th>
                        <th className="py-2.5 px-3 text-right">Demanded Qty</th>
                        <th className="py-2.5 px-3 text-right">Store Selling Rate</th>
                        <th className="py-2.5 px-3 text-right">Master Landing Price</th>
                        <th className="py-2.5 px-3 text-right">Gross PO Value</th>
                        <th className="py-2.5 px-3 text-center">Verify Gate</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border text-fg">
                      {rateVerifyModal.items.map((it, idx) => (
                        <tr key={idx} className={`${THEME_CLASSES.tableRow} text-[11px] font-mono`}>
                          <td className="py-2.5 px-3 font-bold text-brand-fg">{it.sku_code}</td>
                          <td className="py-2.5 px-3 font-sans font-semibold text-fg-emphasized">{it.sku_name}</td>
                          <td className="py-2.5 px-3 font-sans text-fg-muted">{it.pack_size}</td>
                          <td className="py-2.5 px-3 text-right font-bold text-warning-fg tabular-nums">{it.total_quantity.toLocaleString()} pcs</td>
                          <td className="py-2.5 px-3 text-right text-fg-muted tabular-nums">₹{it.store_avg_price}</td>
                          <td className="py-2.5 px-3 text-right font-bold text-info-fg tabular-nums">₹{it.master_landing_price}</td>
                          <td className="py-2.5 px-3 text-right font-bold text-success-fg tabular-nums">₹{it.total_landing_amount.toLocaleString('en-IN')}</td>
                          <td className="py-2.5 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={it.verified}
                              onChange={(e) => {
                                const copy = [...rateVerifyModal.items];
                                copy[idx].verified = e.target.checked;
                                setRateVerifyModal({ ...rateVerifyModal, items: copy });
                              }}
                              className="w-4 h-4 rounded text-brand-solid bg-surface border-border cursor-pointer"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Summary & Confirmation */}
            <div className="bg-muted border border-border p-4 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
              <div>
                <div className="text-fg-muted">Total Primary PO Landing Value:</div>
                <div className="text-base font-bold text-success-fg font-mono">
                  ₹{rateVerifyModal.items.reduce((s, i) => s + i.total_landing_amount, 0).toLocaleString('en-IN')}
                </div>
              </div>
              <div className="text-right">
                <div className="text-fg-muted">Verification Status:</div>
                <div className="text-xs font-bold text-info-fg font-mono">
                  {rateVerifyModal.items.filter((i) => i.verified).length} of {rateVerifyModal.items.length} SKUs Verified
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setRateVerifyModal(null);
                  setModalFormError(null);
                }}
                className={THEME_CLASSES.buttonSecondary}
              >
                Close Without Saving
              </button>
              <button
                type="button"
                onClick={() => {
                  const allVerified = rateVerifyModal.items.every((i) => i.verified);
                  if (!allVerified) {
                    setModalFormError('Please check and verify all SKU lines before generating the Principle PO.');
                    return;
                  }

                  const poNumber = `PO-${rateVerifyModal.company.code}-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`;
                  const items = rateVerifyModal.items.map((i) => ({
                    sku_id: i.sku_id,
                    sku_code: i.sku_code,
                    sku_name: i.sku_name,
                    pack_size: i.pack_size,
                    total_quantity: i.total_quantity,
                    demanded_quantity: i.total_quantity,
                    purchase_price: i.master_landing_price,
                    master_landing_price: i.master_landing_price,
                    total_amount: i.total_landing_amount,
                    verified_rate: true,
                    is_rate_verified: true,
                  }));

                  const totalUnits = items.reduce((s, i) => s + i.total_quantity, 0);
                  const totalVal = items.reduce((s, i) => s + i.total_amount, 0);

                  addPurchaseOrder({
                    id: `po_${Date.now()}_${rateVerifyModal.company.code.toLowerCase()}`,
                    tenant_id: activeTenant?.id || 't1',
                    po_number: poNumber,
                    company_id: rateVerifyModal.company.id,
                    company_name: rateVerifyModal.company.name,
                    company_code: rateVerifyModal.company.code,
                    status: 'SUBMITTED_TO_PRINCIPLE',
                    gate_verified_by: currentUser?.name || 'Order Puncher',
                    items,
                    total_quantity: totalUnits,
                    total_amount: totalVal,
                    created_at: new Date().toISOString(),
                    submitted_at: new Date().toISOString(),
                    linked_order_ids: rateVerifyModal.orders.map((o) => o.id),
                    notes: `Verified by Order Puncher Rate Gate. Submitted to ${rateVerifyModal.company.name}.`,
                  });

                  setPoActionBanner({
                    type: 'success',
                    showPoTabLink: true,
                    text: `Rates & Quantities verified. Principle PO ${poNumber} submitted and ${rateVerifyModal.orders.length} store order(s) updated to CONFIRMED.`,
                  });
                  setModalFormError(null);
                  setRateVerifyModal(null);
                  setActiveTab('PRINCIPLE_POS');
                }}
                className={THEME_CLASSES.buttonPrimary}
              >
                <CheckCircle2 size={15} /> Lock Gate & Submit Principle PO
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FAST-TRACK CONFIRMATION FROM EXISTING DEPOT STOCK & PARTIAL SPLIT MODAL */}
      {depotStockModal && (
        <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-3xl p-6 space-y-4 my-8`}>
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-border">
              <div className="flex items-center gap-3">
                <CompanyLogo
                  logoUrl={depotStockModal.company.logo_url}
                  name={depotStockModal.company.name}
                  code={depotStockModal.company.code}
                  size="md"
                />
                <div>
                  <h3 className="text-base font-bold text-fg-emphasized">
                    Fast-Track Confirmation from Existing Depot Stock ({depotStockModal.company.code})
                  </h3>
                  <p className="text-xs text-fg-muted">
                    Live Stock Check deducts un-dispatched CONFIRMED/INVOICED reservations. Confirm full orders directly or split partial stock & route shortages to Principal PO.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDepotStockModal(null)}
                className={THEME_CLASSES.buttonSecondary}
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1 text-xs">
              {depotStockModal.eligibleOrders.map((ord) => {
                const ev = depotStockModal.evaluations[ord.id];
                if (!ev) return null;
                const dp = dispatchPoints.find((d) => d.id === ev.dispatchPointId);

                return (
                  <div
                    key={ord.id}
                    className={`p-3.5 rounded-xl border space-y-2.5 bg-muted ${
                      ev.status === 'FULL_STOCK'
                        ? 'border-success-border'
                        : ev.status === 'PARTIAL_STOCK'
                        ? 'border-warning-border'
                        : 'border-border opacity-75'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-fg-emphasized">{ord.order_number}</span>
                          <span className="text-fg-muted">| {ord.retailer_name_raw}</span>
                          <span className={THEME_CLASSES.badgeNeutral}>
                            {dp?.name || ev.dispatchPointId}
                          </span>
                        </div>
                        <div className="text-[11px] text-fg-muted mt-0.5 tabular-nums">
                          Total Value: <strong className="text-success-fg">₹{(ord.total_amount || 0).toLocaleString('en-IN')}</strong>
                          {' • '}Fulfillable: <strong className="text-fg-emphasized">{ev.totalFulfillableQty} / {ev.totalOrderedQty} pcs</strong>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {ev.status === 'FULL_STOCK' && !ev.isMultiCompanyOrder && (
                          <button
                            type="button"
                            onClick={() => {
                              const res = confirmOrdersFromDepotStock([ord.id], currentUser?.name || 'Order Puncher');
                              setPoActionBanner({
                                type: res.success ? 'success' : 'error',
                                text: res.message,
                              });
                              setDepotStockModal(null);
                            }}
                            className={THEME_CLASSES.buttonSuccess}
                          >
                            <CheckCircle2 size={13} /> Confirm Full from Depot Stock
                          </button>
                        )}
                        {(ev.status === 'PARTIAL_STOCK' || (ev.status === 'FULL_STOCK' && ev.isMultiCompanyOrder && ev.totalFulfillableQty > 0)) && (
                          <button
                            type="button"
                            onClick={() => {
                              const allocMap: Record<string, number> = {};
                              ev.lines.forEach((l) => {
                                allocMap[l.lineId] = l.fulfillableQty;
                              });
                              const res = splitAndConfirmOrderFromDepotStock(
                                ord.id,
                                allocMap,
                                currentUser?.name || 'Order Puncher'
                              );
                              setPoActionBanner({
                                type: res.success ? 'success' : 'error',
                                text: res.message,
                              });
                              setDepotStockModal(null);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-warning-solid hover:bg-warning-emph text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                          >
                            <GitBranch size={13} /> Split Available ({ev.totalFulfillableQty} pcs) & Route Shortage ({ev.totalShortageQty} pcs) to PO
                          </button>
                        )}
                        {ev.status === 'NO_STOCK' && (
                          <span className={THEME_CLASSES.badgeAlert}>
                            No Depot Stock — Use Principal PO
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-border">
                      {ev.lines.map((l) => (
                        <div
                          key={l.lineId}
                          className="p-2 rounded-lg bg-surface border border-border flex items-center justify-between text-[11px]"
                        >
                          <span className="text-fg font-medium truncate pr-2">{l.skuName}</span>
                          <span className="font-mono shrink-0 tabular-nums">
                            <span className="text-success-fg font-bold">{l.fulfillableQty}</span>
                            <span className="text-fg-subtle"> / {l.orderedQty} pcs</span>
                            {l.shortageQty > 0 && (
                              <span className="ml-1.5 text-warning-fg">(-{l.shortageQty} PO)</span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
              <button
                type="button"
                onClick={() => setDepotStockModal(null)}
                className={THEME_CLASSES.buttonSecondary}
              >
                Close
              </button>
              {(() => {
                const fullIds = depotStockModal.eligibleOrders
                  .filter((o) => {
                    const ev = depotStockModal.evaluations[o.id];
                    return ev && ev.status === 'FULL_STOCK' && !ev.isMultiCompanyOrder;
                  })
                  .map((o) => o.id);
                if (fullIds.length === 0) return null;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      const res = confirmOrdersFromDepotStock(fullIds, currentUser?.name || 'Order Puncher');
                      setPoActionBanner({
                        type: res.success ? 'success' : 'error',
                        text: res.message,
                      });
                      setDepotStockModal(null);
                    }}
                    className={THEME_CLASSES.buttonSuccess}
                  >
                    <Warehouse size={14} /> Confirm All Full-Stock Orders ({fullIds.length})
                  </button>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* DUPLICATE STORE CONTACT NUMBER ALERT MODAL */}
      {duplicateAlertInfo && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} border-destructive-border max-w-md p-6 space-y-4`}>
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-destructive-subtle border border-destructive-border flex items-center justify-center text-destructive-fg shrink-0">
                <AlertTriangle size={24} />
              </div>
              <div className="space-y-1">
                <span className={THEME_CLASSES.badgeAlert}>
                  Alert
                </span>
                <h3 className="text-base font-bold text-fg-emphasized leading-snug">
                  Store Onboarding Blocked (Duplicate Contact Number):
                </h3>
                <p className="text-xs text-destructive-fg font-medium">
                  Each retailer must have a unique 10-digit contact number.
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-muted border border-destructive-border rounded-xl space-y-2 text-xs">
              <div className="text-[12px] font-semibold text-fg">
                A store with contact number <span className="font-mono text-success-fg font-bold tabular-nums">{duplicateAlertInfo.cleanPhone}</span> already exists:
              </div>
              <div className="space-y-1 text-[11px] text-fg-muted pt-1.5 border-t border-border">
                <div>• Store Name: <strong className="text-fg-emphasized font-semibold">{duplicateAlertInfo.existingStore.name}</strong></div>
                <div>• Beat Route: <span className="text-fg">{duplicateAlertInfo.existingStore.beat_name}</span></div>
                <div>• Store Code: <span className="font-mono text-fg">{duplicateAlertInfo.existingStore.code}</span></div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={() => setDuplicateAlertInfo(null)}
                className={`${THEME_CLASSES.buttonSecondary} justify-center py-2.5`}
              >
                Change Number
              </button>
              <button
                type="button"
                onClick={() => {
                  setDuplicateAlertInfo(null);
                  setIsAddRetailerOpen(false);
                }}
                className={`${THEME_CLASSES.buttonPrimary} justify-center py-2.5`}
              >
                Close & View Registry
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Store Onboard Success Modal */}
      <StoreOnboardSuccessModal
        retailer={onboardedStoreSuccess}
        onClose={() => setOnboardedStoreSuccess(null)}
        actionLabel="Done"
        onAction={() => setOnboardedStoreSuccess(null)}
      />
    </div>
  );
};
