import React, { useState, useMemo, useCallback } from 'react';
import { useAppStore } from '../../data/store';
import { Order, OrderChannel, OrderLine, Retailer } from '../../types';
import { KPICard } from '../common/KPICard';
import { PageHeader } from '../common/PageHeader';
import { CompanyLogo } from '../common/CompanyLogo';
import { StoreOnboardSuccessModal } from '../common/StoreOnboardSuccessModal';
import { BEDistributorOrdersView } from './BEDistributorOrdersView';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import {
  formatBestISTDateTime,
  formatHumanStatus,
  formatISTDateTime,
  sortNewestFirst,
} from '../../utils/dateFormat';
import {
  getMappedOrdersForBE,
  getMappedPartyIdsForBE,
  getOrderFinancialSummary,
  recalculateOrderInclusiveTax,
  resolveLineTaxRate,
  resolveOrderPrePoEditable,
} from '../../utils/caRoutingLogic';
import {
  evaluateOrdersAgainstDepotStock,
  computeNetPrincipalPoSkuPlan,
  isOrderUnpunchedForCompany,
  NetPrincipalPoSkuPlanItem,
} from '../../utils/stockAvailability';
import {
  resolveDispatchPointIdForCompany,
  resolveOrderPrimaryDispatchPointId,
  UNMAPPED_DISPATCH_POINT_ID,
} from '../../utils/dispatchRouting';
import { getTodayISTDateString } from '../../utils/dispatchBatching';
import {
  validateGSTIN,
  validatePhoneNumber,
  validateStoreName,
} from '../../utils/validators';
import {
  ShoppingCart,
  Plus,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Building,
  Building2,
  UserCheck,
  Download,
  FileSpreadsheet,
  Edit3,
  Eye,
  Copy,
  ChevronDown,
  ChevronUp,
  FileCheck,
  AlertCircle,
  Truck,
  Lock,
  Warehouse,
} from 'lucide-react';

export const OrderCapture: React.FC = () => {
  const {
    activeTenant,
    activeTenantSettings,
    companies,
    dispatchPoints,
    skus,
    retailers: rawRetailers,
    distributors = [],
    beats,
    orders: rawOrders,
    purchaseOrders,
    stockLedger,
    users,
    currentUser,
    updateOrder,
    addPurchaseOrder,
    confirmOrdersFromDepotStock,
    markOrdersCompanyPoCovered,
    addRetailer,
    activeRole,
  } = useAppStore();

  const isOrderPuncher = activeRole === 'ORDER_PUNCHER';
  const isBillingScoped = activeRole === 'BILLING';
  const orders = useMemo(
    () =>
      isBillingScoped
        ? getMappedOrdersForBE(currentUser?.id, rawOrders, users, distributors)
        : rawOrders,
    [isBillingScoped, currentUser?.id, rawOrders, users, distributors]
  );
  const mappedPartyIdsForBE = useMemo(
    () =>
      isBillingScoped
        ? getMappedPartyIdsForBE(currentUser?.id, orders, users, distributors)
        : null,
    [isBillingScoped, currentUser?.id, orders, users, distributors]
  );
  const retailers = useMemo(
    () =>
      isBillingScoped
        ? rawRetailers.filter((r) => Boolean(mappedPartyIdsForBE?.has(r.id)))
        : rawRetailers,
    [isBillingScoped, rawRetailers, mappedPartyIdsForBE]
  );

  // Pre-indexed O(1) lookup maps
  const skuById = useMemo(() => new Map(skus.map((s) => [s.id, s])), [skus]);
  const companyById = useMemo(() => new Map(companies.map((c) => [c.id, c])), [companies]);
  const dispatchPointById = useMemo(() => new Map(dispatchPoints.map((d) => [d.id, d])), [dispatchPoints]);

  // Active Sub-Tab
  const [activeTab, setActiveTab] = useState<'COMPANY_COMPILATION' | 'PRINCIPLE_POS' | 'DISTRIBUTORS_INSTITUTIONS'>(
    activeRole === 'BILLING' ? 'DISTRIBUTORS_INSTITUTIONS' : 'COMPANY_COMPILATION'
  );

  const [poStatusFilter, setPoStatusFilter] = useState<string>('ALL');

  // Expanded Company-DP Accordion State
  const [expandedGroupKey, setExpandedGroupKey] = useState<string | null>(null);
  const [poActionBanner, setPoActionBanner] = useState<{
    type: 'success' | 'error';
    text: string;
    showPoTabLink?: boolean;
  } | null>(null);
  const [modalFormError, setModalFormError] = useState<string | null>(null);

  const [compilationDate, setCompilationDate] = useState<string>(() => getTodayISTDateString());

  // Modal States
  const [isAddRetailerOpen, setIsAddRetailerOpen] = useState(false);

  // Selected Order for Detail / Edit
  const [selectedOrderForDetail, setSelectedOrderForDetail] = useState<Order | null>(null);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editLines, setEditLines] = useState<{ sku_id: string; quantity: number; unit_price: number }[]>([]);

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

  // Helper to find company for an SKU (O(1) Map lookup)
  const getCompanyForSku = useCallback(
    (skuId: string) => {
      const targetSku = skuById.get(skuId);
      if (!targetSku) return null;
      return companyById.get(targetSku.company_id) || null;
    },
    [skuById, companyById]
  );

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

  // Section 1: VERIFIED / VERIFIED_BY_BILLING orders with 100% unreserved warehouse stock ready
  const warehouseCandidateOrders = useMemo(
    () =>
      sortNewestFirst(
        orders.filter(
          (o) =>
            (o.status === 'VERIFIED' || o.status === 'VERIFIED_BY_BILLING') &&
            !(o.po_punched_company_ids && o.po_punched_company_ids.length > 0)
        )
      ),
    [orders]
  );
  const depotEvals = useMemo(
    () =>
      evaluateOrdersAgainstDepotStock(
        warehouseCandidateOrders,
        'ALL',
        stockLedger,
        rawOrders,
        skus,
        companies
      ),
    [warehouseCandidateOrders, stockLedger, rawOrders, skus, companies]
  );
  const warehouseReadyOrders = useMemo(
    () => warehouseCandidateOrders.filter((o) => depotEvals[o.id]?.status === 'FULL_STOCK'),
    [warehouseCandidateOrders, depotEvals]
  );

  // Section 2: Unconfirmed VERIFIED / VERIFIED_BY_BILLING / unpunched PO_GENERATED orders ONLY
  const unconfirmedPoEligibleOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status === 'VERIFIED' ||
          o.status === 'VERIFIED_BY_BILLING' ||
          o.status === 'PO_GENERATED'
      ),
    [orders]
  );

  const getOrderBrandLabel = (ord: Order): string => {
    const compCodes = Array.from(
      new Set(
        (ord.lines || [])
          .map((l) => {
            const cId = l.company_id || getCompanyForSku(l.sku_id)?.id;
            return (cId ? companyById.get(cId)?.code : '') || '';
          })
          .filter(Boolean)
      )
    );
    if (compCodes.length === 0) {
      return companyById.get(ord.company_id)?.code || ord.company_id || 'MULTI';
    }
    return compCodes.join(', ');
  };

  interface CompanyDispatchGroup {
    groupKey: string;
    company: typeof companies[0];
    dispatchPointId: string;
    dispatchPointName: string;
    orders: Order[];
    planItems: NetPrincipalPoSkuPlanItem[];
    totalDemandQty: number;
    totalNetPoQty: number;
    totalNetPoValue: number;
  }

  const companyDpGroups = useMemo<CompanyDispatchGroup[]>(() => {
    const groups: CompanyDispatchGroup[] = [];
    const visibleOrderIds = new Set(unconfirmedPoEligibleOrders.map((o) => o.id));

    companies.forEach((comp) => {
      const compEligibleOrders = unconfirmedPoEligibleOrders.filter((o) => {
        const matchesComp =
          o.company_id === comp.id ||
          (o.company_ids && o.company_ids.includes(comp.id)) ||
          (o.lines && o.lines.some((l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id));
        return matchesComp && isOrderUnpunchedForCompany(o, comp.id);
      });
      if (compEligibleOrders.length === 0) return;

      const compDpId = resolveDispatchPointIdForCompany(comp.id, companies, dispatchPoints);
      const ordersByDp = new Map<string, Order[]>();
      compEligibleOrders.forEach((ord) => {
        const dpId =
          compDpId !== UNMAPPED_DISPATCH_POINT_ID
            ? compDpId
            : ord.dispatch_point_id || resolveOrderPrimaryDispatchPointId(ord, companies, skus, dispatchPoints);
        const list = ordersByDp.get(dpId) || [];
        list.push(ord);
        ordersByDp.set(dpId, list);
      });

      ordersByDp.forEach((grpOrders, dpId) => {
        const grpOrderSet = new Set(grpOrders.map((o) => o.id));
        const planItems = computeNetPrincipalPoSkuPlan({
          orders: rawOrders,
          companies,
          skus,
          dispatchPoints,
          stockLedger,
          companyId: comp.id,
          dispatchPointId: dpId,
        }).filter((p) => p.linkedOrderIds.some((id) => visibleOrderIds.has(id) && grpOrderSet.has(id)));

        if (planItems.length === 0) return;
        const dpObj = dispatchPointById.get(dpId);
        const dpName =
          dpObj?.name ||
          (dpId === UNMAPPED_DISPATCH_POINT_ID ? 'Unmapped Dispatch Point' : dpId);

        groups.push({
          groupKey: `${comp.id}::${dpId}`,
          company: comp,
          dispatchPointId: dpId,
          dispatchPointName: dpName,
          orders: grpOrders,
          planItems,
          totalDemandQty: planItems.reduce((s, p) => s + p.totalVerifiedDemand, 0),
          totalNetPoQty: planItems.reduce((s, p) => s + p.netPoQuantity, 0),
          totalNetPoValue: planItems.reduce((s, p) => s + p.netPoLandingValue, 0),
        });
      });
    });

    return groups;
  }, [unconfirmedPoEligibleOrders, companies, dispatchPoints, dispatchPointById, rawOrders, skus, stockLedger, getCompanyForSku]);

  // KPI Calculations (accurate post-warehouse-split counts)
  const warehouseReadyCount = warehouseReadyOrders.length;
  const verifiedPendingPoCount = useMemo(
    () =>
      unconfirmedPoEligibleOrders.filter((o) =>
        companies.some((c) => isOrderUnpunchedForCompany(o, c.id))
      ).length,
    [unconfirmedPoEligibleOrders, companies]
  );
  const totalNetPoUnitsAll = useMemo(
    () => companyDpGroups.reduce((s, g) => s + g.totalNetPoQty, 0),
    [companyDpGroups]
  );
  const distributorOrdersCount = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.is_direct_be_order ||
          o.channel === 'DISTRIBUTOR' ||
          o.channel === 'INSTITUTIONAL' ||
          !o.commission_agent_id
      ).length,
    [orders]
  );

  // 1. DOWNLOAD NET PO CSV FOR A (COMPANY x DISPATCH POINT) GROUP
  const handleExportCompanyGroupCsv = (grp: CompanyDispatchGroup) => {
    if (grp.planItems.length === 0) {
      setPoActionBanner({ type: 'error', text: `No verified Net PO items for ${grp.company.name}.` });
      return;
    }

    const headers = [
      'Company Code',
      'Company Name',
      'Dispatch Point',
      'SKU Code',
      'Product Description',
      'Pack Size',
      'Verified Order Qty (Pcs)',
      'Leftover Warehouse Stock (Pcs)',
      'Net PO Qty (Pcs)',
      'Rate (INR)',
      'Net PO Value (INR)',
      'Batch Date',
    ];

    const csvLines = [
      headers.join(','),
      ...grp.planItems.map((item) =>
        [
          `"${grp.company.code}"`,
          `"${grp.company.name.replace(/"/g, '""')}"`,
          `"${grp.dispatchPointName.replace(/"/g, '""')}"`,
          `"${item.skuCode}"`,
          `"${item.skuName.replace(/"/g, '""')}"`,
          `"${item.packSize}"`,
          item.totalVerifiedDemand,
          item.leftoverAvailable,
          item.netPoQuantity,
          item.landingPrice,
          item.netPoLandingValue,
          `"${compilationDate}"`,
        ].join(',')
      ),
    ];

    const csvContent = csvLines.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeDp = grp.dispatchPointName.replace(/[^A-Za-z0-9_-]/g, '_');
    const filename = `${grp.company.code}_${safeDp}_Net_PO_${compilationDate}.csv`;

    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setPoActionBanner({
      type: 'success',
      text: `Downloaded ${filename} (${grp.orders.length} store order(s), Net PO: ${grp.totalNetPoQty.toLocaleString()} pcs).`,
    });
  };

  // 2. EXPORT ALL-COMPANY NET PO CSV (Strictly unconfirmed VERIFIED / VERIFIED_BY_BILLING / unpunched PO_GENERATED)
  const handleExportAllCompaniesMasterCsv = () => {
    if (companyDpGroups.length === 0) {
      setPoActionBanner({ type: 'error', text: 'No unconfirmed verified orders require a Principal PO.' });
      return;
    }

    const headers = [
      'Principal Company Code',
      'Principal Company Name',
      'Dispatch Point',
      'SKU Code',
      'Product Description',
      'Pack Size',
      'Verified Order Qty (Pcs)',
      'Leftover Warehouse Stock (Pcs)',
      'Net PO Qty (Pcs)',
      'Rate (INR)',
      'Net PO Value (INR)',
      'Verified Store Orders Count',
    ];

    const masterRows: string[] = [];
    companyDpGroups.forEach((grp) => {
      grp.planItems.forEach((item) => {
        masterRows.push(
          [
            `"${grp.company.code}"`,
            `"${grp.company.name.replace(/"/g, '""')}"`,
            `"${grp.dispatchPointName.replace(/"/g, '""')}"`,
            `"${item.skuCode}"`,
            `"${item.skuName.replace(/"/g, '""')}"`,
            `"${item.packSize}"`,
            item.totalVerifiedDemand,
            item.leftoverAvailable,
            item.netPoQuantity,
            item.landingPrice,
            item.netPoLandingValue,
            grp.orders.length,
          ].join(',')
        );
      });
    });

    const csvContent = [headers.join(','), ...masterRows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const filename = `ALL_COMPANY_NET_PO_${compilationDate}.csv`;

    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setPoActionBanner({ type: 'success', text: `Exported ${filename} across ${companyDpGroups.length} company group(s).` });
  };

  // 3. EXPORT STORE-WISE BREAKDOWN CSV (Strictly unconfirmed VERIFIED / VERIFIED_BY_BILLING / unpunched PO_GENERATED)
  const handleExportAllCompaniesDetailedCsv = () => {
    const eligibleLines: string[] = [];
    const headers = [
      'Company Code',
      'Company Name',
      'Dispatch Point',
      'Order Number',
      'Order Date',
      'Status',
      'Channel',
      'Beat Name',
      'Party / Store Name',
      'GSTIN',
      'SKU Code',
      'SKU Description',
      'Verified Qty',
      'Unit Price (INR)',
      'Total (INR)',
    ];

    companyDpGroups.forEach((grp) => {
      grp.orders.forEach((o) => {
        const ret = retailers.find((r) => r.id === o.retailer_id);
        const gstin = ret?.gstin || 'URP';
        (o.lines || []).forEach((l) => {
          const lineCompId = l.company_id || getCompanyForSku(l.sku_id)?.id || (o.company_id !== 'MULTI' ? o.company_id : '');
          if (lineCompId !== grp.company.id) return;
          const skuObj = skus.find((s) => s.id === l.sku_id);
          const qty = Number(l.verified_quantity ?? l.quantity) || 0;
          eligibleLines.push(
            [
              `"${grp.company.code}"`,
              `"${grp.company.name.replace(/"/g, '""')}"`,
              `"${grp.dispatchPointName.replace(/"/g, '""')}"`,
              `"${o.order_number}"`,
              `"${o.order_date}"`,
              `"${o.status}"`,
              `"${o.channel}"`,
              `"${(o.beat_name || '').replace(/"/g, '""')}"`,
              `"${(o.retailer_name_raw || '').replace(/"/g, '""')}"`,
              `"${gstin}"`,
              `"${skuObj?.code || 'SKU-00'}"`,
              `"${(l.sku_name || '').replace(/"/g, '""')}"`,
              qty,
              l.unit_price,
              l.total,
            ].join(',')
          );
        });
      });
    });

    if (eligibleLines.length === 0) {
      setPoActionBanner({ type: 'error', text: 'No unconfirmed verified store order lines available for PO breakdown export.' });
      return;
    }

    const csvContent = [headers.join(','), ...eligibleLines].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const filename = `NET_PO_STORE_WISE_BREAKDOWN_${compilationDate}.csv`;

    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setPoActionBanner({ type: 'success', text: `Exported Store-Wise Breakdown (${filename}) with ${eligibleLines.length} line(s).` });
  };

  // 4. SUBMIT PRINCIPAL PO FOR A (COMPANY x DISPATCH POINT) GROUP
  const submitNetPrincipalPoForGroup = (grp: CompanyDispatchGroup) => {
    const { company: comp, dispatchPointId: dpId, dispatchPointName: dpName, orders: grpOrders, planItems } = grp;
    const eligibleOrders = grpOrders.filter((o) => isOrderUnpunchedForCompany(o, comp.id));
    if (eligibleOrders.length === 0) {
      setPoActionBanner({
        type: 'error',
        text: `No unpunched VERIFIED orders ready to submit Principal PO for ${comp.name}.`,
      });
      return;
    }

    const items = planItems
      .filter((p) => p.netPoQuantity > 0)
      .map((p) => ({
        sku_id: p.skuId,
        sku_code: p.skuCode,
        sku_name: p.skuName,
        pack_size: p.packSize,
        total_quantity: p.netPoQuantity,
        demanded_quantity: p.totalVerifiedDemand,
        purchase_price: p.landingPrice,
        master_landing_price: p.landingPrice,
        total_amount: p.netPoLandingValue,
        verified_rate: true,
        is_rate_verified: true,
      }));

    if (items.length === 0) {
      markOrdersCompanyPoCovered(comp.id, eligibleOrders.map((o) => o.id));
      setPoActionBanner({
        type: 'success',
        text: `All ${comp.name} (${dpName}) demand (${grp.totalDemandQty.toLocaleString()} pcs across ${eligibleOrders.length} order(s)) is already covered by leftover warehouse stock.`,
      });
      return;
    }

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
      depot_id: dpId,
      status: 'SUBMITTED_TO_PRINCIPLE',
      gate_verified_by: currentUser?.name || 'Order Puncher',
      items,
      total_quantity: totalQty,
      total_amount: totalVal,
      created_at: new Date().toISOString(),
      submitted_at: new Date().toISOString(),
      linked_order_ids: eligibleOrders.map((o) => o.id),
      notes: `Net Principal PO (${totalQty} / ${grp.totalDemandQty} demanded pcs after leftover warehouse stock) at ${dpName} for ${eligibleOrders.length} store order(s).`,
    });

    setPoActionBanner({
      type: 'success',
      showPoTabLink: true,
      text: `Principal PO ${poNumber} submitted for ${comp.name} (${dpName}) — ${items.length} SKUs, Net PO: ${totalQty.toLocaleString()} pcs (₹${totalVal.toLocaleString('en-IN')}). ${eligibleOrders.length} order(s) moved to PO_GENERATED awaiting inward.`,
    });
  };

  // 5. COPY NET PO SUMMARY TEXT TO CLIPBOARD
  const handleCopyGroupSummaryText = (grp: CompanyDispatchGroup) => {
    if (grp.planItems.length === 0) {
      setPoActionBanner({ type: 'error', text: `No verified Net PO summary to copy for ${grp.company.name}.` });
      return;
    }

    const linesText = grp.planItems
      .map(
        (r) =>
          `${r.skuCode} | ${r.skuName} | Verified Demand: ${r.totalVerifiedDemand} | Leftover: ${r.leftoverAvailable} | Net PO: ${r.netPoQuantity} pcs | Rate: ₹${r.landingPrice} | Net Value: ₹${r.netPoLandingValue.toLocaleString('en-IN')}`
      )
      .join('\n');

    const fullText = `=== NET PRINCIPAL PURCHASE ORDER: ${grp.company.name.toUpperCase()} (${grp.company.code}) ===\nDispatch Point: ${grp.dispatchPointName}\nDate: ${compilationDate}\nGSTIN: ${grp.company.gstin}\nStore Orders Included: ${grp.orders.length}\n------------------------------------------------\n${linesText}\n------------------------------------------------\nTOTAL NET PO QUANTITY: ${grp.totalNetPoQty} pcs\nTOTAL NET PO VALUE: ₹${grp.totalNetPoValue.toLocaleString('en-IN')}\n================================================`;

    navigator.clipboard.writeText(fullText);
    setPoActionBanner({
      type: 'success',
      text: `Copied Net PO Summary for ${grp.company.name} (${grp.dispatchPointName}).`,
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
      {/* Module Header */}
      <PageHeader
        icon={ShoppingCart}
        title="Principal Procurement & Warehouse Fulfillment"
      />

      {/* KPI Section */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Warehouse Stock Ready"
          value={warehouseReadyCount}
          delta={{ value: '100% In Stock', isPositive: true, label: '' }}
          icon={Warehouse}
          accentColor="#10b981"
        />
        <KPICard
          title="Verified Orders Pending PO"
          value={verifiedPendingPoCount}
          delta={{ value: `${companyDpGroups.length} batches`, isPositive: false, label: '' }}
          icon={Clock}
          accentColor="#f59e0b"
        />
        <KPICard
          title="Net PO Units Needed"
          value={totalNetPoUnitsAll.toLocaleString()}
          delta={{ value: 'Shortage Only', isPositive: true, label: '' }}
          icon={ShoppingCart}
        />
        <KPICard
          title="Submitted Principal POs"
          value={purchaseOrders.length}
          delta={{ value: `${purchaseOrders.filter((p) => p.status !== 'INWARDED_AT_DEPOT').length} in pipeline`, isPositive: true, label: '' }}
          icon={Building}
        />
      </div>

      {/* Primary Sub-Navigation Tabs (3-Tab Operational Desk) */}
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
          1. Stock Allocation & Net PO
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

      {/* TAB 1: WAREHOUSE FULFILLMENT & CONSOLIDATED NET PO SHEET */}
      {activeTab === 'COMPANY_COMPILATION' && (
        <div className="space-y-6">
          {/* SECTION 1 — WAREHOUSE STOCK READY (CONFIRM FROM WAREHOUSE) */}
          <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-success-subtle text-success-fg rounded-xl border border-success-border">
                  <Warehouse size={18} />
                </div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-fg-emphasized">
                    Warehouse Stock Ready
                  </h2>
                  <span className={warehouseReadyCount > 0 ? THEME_CLASSES.badgeSuccess : THEME_CLASSES.badgeNeutral}>
                    {warehouseReadyCount} Orders
                  </span>
                </div>
              </div>

              {warehouseReadyCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const res = confirmOrdersFromDepotStock(
                      warehouseReadyOrders.map((o) => o.id),
                      currentUser?.name || 'Order Puncher'
                    );
                    setPoActionBanner({
                      type: res.success ? 'success' : 'error',
                      text: res.message,
                    });
                  }}
                  className={THEME_CLASSES.buttonSuccess}
                >
                  <CheckCircle2 size={14} /> Confirm All Ready Orders ({warehouseReadyCount})
                </button>
              )}
            </div>

            {warehouseReadyOrders.length === 0 ? (
              <div className="p-5 text-center text-fg-subtle text-xs bg-muted rounded-xl border border-dashed border-border">
                No VERIFIED orders currently have 100% of items available in unreserved warehouse stock.
              </div>
            ) : (
              <div className={THEME_CLASSES.tableWrapper}>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className={THEME_CLASSES.tableHeadRow}>
                        <th className="py-2.5 px-3">Order #</th>
                        <th className="py-2.5 px-3">Party</th>
                        <th className="py-2.5 px-3">Brand(s)</th>
                        <th className="py-2.5 px-3 text-right">Total Qty</th>
                        <th className="py-2.5 px-3">Dispatch Point</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border text-fg">
                      {warehouseReadyOrders.map((ord) => {
                        const ev = depotEvals[ord.id];
                        const dp = dispatchPoints.find((d) => d.id === ev?.dispatchPointId);
                        const dpLabel =
                          dp?.name ||
                          (ev?.dispatchPointId === UNMAPPED_DISPATCH_POINT_ID
                            ? 'Unmapped DP'
                            : ord.dispatch_point_name || ev?.dispatchPointId || '—');

                        return (
                          <tr key={ord.id} className={THEME_CLASSES.tableRow}>
                            <td className="py-2.5 px-3 font-mono font-bold text-brand-fg">
                              {ord.order_number}
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-fg-emphasized">
                              {ord.retailer_name_raw}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-fg-muted">
                              {getOrderBrandLabel(ord)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-fg-emphasized tabular-nums">
                              {(ev?.totalOrderedQty ?? 0).toLocaleString()} pcs
                            </td>
                            <td className="py-2.5 px-3">
                              <span className={THEME_CLASSES.badgeNeutral}>{dpLabel}</span>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const res = confirmOrdersFromDepotStock(
                                      [ord.id],
                                      currentUser?.name || 'Order Puncher'
                                    );
                                    setPoActionBanner({
                                      type: res.success ? 'success' : 'error',
                                      text: res.message,
                                    });
                                  }}
                                  className={`${THEME_CLASSES.buttonSuccess} !px-3 !py-1.5 !text-xs`}
                                >
                                  <Warehouse size={13} /> Confirm from Warehouse
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenOrderDetail(ord)}
                                  className={`${THEME_CLASSES.buttonSecondary} !p-1.5`}
                                  title="View order details"
                                >
                                  <Eye size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* SECTION 2 — CONSOLIDATED PRINCIPAL PO SHEET (SHORTAGE ONLY) */}
          <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-4`}>
            <div className="flex items-center gap-3">
              <div className="p-2 bg-brand-subtle text-brand-fg rounded-xl border border-brand-border">
                <FileCheck size={18} />
              </div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-fg-emphasized">
                  Consolidated Principal PO Sheet (Shortage Only)
                </h2>
                <span className={THEME_CLASSES.badgeNeutral}>
                  {companyDpGroups.length} Batches
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="flex items-center gap-1.5 mr-1">
                <span className="text-fg-muted font-medium">Batch Date:</span>
                <input
                  type="date"
                  value={compilationDate}
                  onChange={(e) => setCompilationDate(e.target.value)}
                  className={THEME_CLASSES.input}
                />
              </div>
              <button
                type="button"
                onClick={handleExportAllCompaniesMasterCsv}
                className={THEME_CLASSES.buttonPrimary}
              >
                <Download size={14} /> Export All-Company Net PO (CSV)
              </button>
              <button
                type="button"
                onClick={handleExportAllCompaniesDetailedCsv}
                className={THEME_CLASSES.buttonSecondary}
              >
                <FileSpreadsheet size={14} /> Export Store-Wise Breakdown (CSV)
              </button>
            </div>
          </div>

          {/* Principal Company x Dispatch Point Net PO Groups */}
          <div className="space-y-5">
            {companyDpGroups.length === 0 ? (
              <div className={`${THEME_CLASSES.card} p-10 text-center text-fg-subtle text-xs`}>
                No unconfirmed verified orders currently require a Principal PO.
              </div>
            ) : (
              companyDpGroups.map((grp) => {
                const { company: comp, dispatchPointName: dpName, orders: grpOrders, planItems } = grp;
                const isExpanded = expandedGroupKey === grp.groupKey;

                return (
                  <div key={grp.groupKey} className={`${THEME_CLASSES.card} p-5 space-y-4`}>
                    {/* Group Header */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
                      <div className="flex items-center gap-3">
                        <CompanyLogo logoUrl={comp.logo_url} name={comp.name} code={comp.code} size="md" />
                        <div>
                          <h3 className="text-base font-bold text-fg-emphasized flex items-center gap-2 flex-wrap">
                            {comp.name}
                            <span className={`${THEME_CLASSES.badgeBrand} font-mono`}>
                              {comp.code}
                            </span>
                            <span className={THEME_CLASSES.badgeInfo}>
                              {dpName}
                            </span>
                            <span className={THEME_CLASSES.badgeNeutral}>
                              GST: {comp.gstin}
                            </span>
                          </h3>
                          <p className="text-xs text-fg-muted mt-0.5 tabular-nums">
                            <span className="text-success-fg font-bold">{grpOrders.length} Store Orders</span> | {planItems.length} Unique SKUs | Verified Demand: <span className="font-semibold text-fg-emphasized">{grp.totalDemandQty.toLocaleString()} pcs</span>
                            <span className="ml-2 text-brand-fg font-semibold">
                              • Net PO: {grp.totalNetPoQty.toLocaleString()} pcs (₹{grp.totalNetPoValue.toLocaleString('en-IN')})
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => submitNetPrincipalPoForGroup(grp)}
                          className={THEME_CLASSES.buttonPrimary}
                        >
                          <Building size={14} /> Submit Principal PO
                          <span className="px-1.5 py-0.5 rounded bg-surface/20 text-[10px] font-bold tabular-nums">
                            {grpOrders.length}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportCompanyGroupCsv(grp)}
                          className={THEME_CLASSES.buttonSecondary}
                        >
                          <Download size={14} /> Download Net PO (CSV)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyGroupSummaryText(grp)}
                          className={THEME_CLASSES.buttonSecondary}
                        >
                          <Copy size={13} /> Copy Net PO Summary
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpandedGroupKey(isExpanded ? null : grp.groupKey)}
                          className={THEME_CLASSES.buttonSecondary}
                        >
                          {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          {isExpanded ? 'Hide Stores' : `Store Orders (${grpOrders.length})`}
                        </button>
                      </div>
                    </div>

                    {/* SKU Net PO Table */}
                    <div className={THEME_CLASSES.tableWrapper}>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className={THEME_CLASSES.tableHeadRow}>
                              <th className="py-2.5 px-3">SKU Code</th>
                              <th className="py-2.5 px-3">Product Description</th>
                              <th className="py-2.5 px-3">Pack Size</th>
                              <th className="py-2.5 px-3 text-right">Verified Order Qty</th>
                              <th className="py-2.5 px-3 text-right">Leftover Warehouse Stock</th>
                              <th className="py-2.5 px-3 text-right">Net PO Qty</th>
                              <th className="py-2.5 px-3 text-right">Rate (₹)</th>
                              <th className="py-2.5 px-3 text-right">Net PO Value (₹)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border text-fg">
                            {planItems.map((item) => (
                              <tr key={item.skuId} className={`${THEME_CLASSES.tableRow} font-mono text-[11px]`}>
                                <td className="py-2 px-3 font-bold text-brand-fg">{item.skuCode}</td>
                                <td className="py-2 px-3 font-sans font-semibold text-fg-emphasized">{item.skuName}</td>
                                <td className="py-2 px-3 font-sans text-fg-muted">{item.packSize}</td>
                                <td className="py-2 px-3 text-right font-bold text-fg-emphasized tabular-nums">
                                  {item.totalVerifiedDemand.toLocaleString()}
                                </td>
                                <td className="py-2 px-3 text-right font-bold tabular-nums">
                                  <span
                                    className={
                                      item.leftoverAvailable >= item.totalVerifiedDemand
                                        ? THEME_CLASSES.badgeSuccess
                                        : item.leftoverAvailable > 0
                                        ? THEME_CLASSES.badgePending
                                        : THEME_CLASSES.badgeAlert
                                    }
                                  >
                                    {item.leftoverAvailable.toLocaleString()} pcs
                                  </span>
                                </td>
                                <td className="py-2 px-3 text-right font-bold text-warning-fg tabular-nums">
                                  {item.netPoQuantity.toLocaleString()} pcs
                                </td>
                                <td className="py-2 px-3 text-right text-fg-muted tabular-nums">
                                  ₹{item.landingPrice}
                                </td>
                                <td className="py-2 px-3 text-right font-bold text-success-fg tabular-nums">
                                  ₹{item.netPoLandingValue.toLocaleString('en-IN')}
                                </td>
                              </tr>
                            ))}
                            <tr className="bg-muted font-bold border-t border-border-strong text-xs">
                              <td colSpan={3} className="py-3 px-3 text-fg uppercase font-sans">
                                Total Net PO for {comp.name} ({dpName}):
                              </td>
                              <td className="py-3 px-3 text-right font-mono text-fg-emphasized text-sm tabular-nums">
                                {grp.totalDemandQty.toLocaleString()} pcs
                              </td>
                              <td className="py-3 px-3"></td>
                              <td className="py-3 px-3 text-right font-mono text-warning-fg text-sm tabular-nums">
                                {grp.totalNetPoQty.toLocaleString()} pcs
                              </td>
                              <td className="py-3 px-3"></td>
                              <td className="py-3 px-3 text-right font-mono text-success-fg text-sm tabular-nums">
                                ₹{grp.totalNetPoValue.toLocaleString('en-IN')}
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
                            Store Orders Included ({grpOrders.length})
                          </span>
                        </div>

                        <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                          {grpOrders.map((ord) => {
                            const compLines = (ord.lines || []).filter(
                              (l) => l.company_id === comp.id || getCompanyForSku(l.sku_id)?.id === comp.id
                            );
                            const compQty = compLines.reduce((s, l) => s + (l.verified_quantity ?? l.quantity), 0);
                            const compVal = compLines.reduce((s, l) => s + l.total, 0);

                            return (
                              <div
                                key={ord.id}
                                className="bg-surface border border-border p-3 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs"
                              >
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-mono font-bold text-brand-fg">{ord.order_number}</span>
                                    <span className="text-fg-subtle tabular-nums">
                                      {formatBestISTDateTime([ord.created_at, ord.order_date])}
                                    </span>
                                    <span className={getStatusBadgeClasses(ord.status)}>
                                      {formatHumanStatus(ord.status)}
                                    </span>
                                    {ord.commission_agent_name && (
                                      <span className="text-[10px] text-fg-subtle">
                                        Agent: {ord.commission_agent_name}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-fg font-semibold mt-0.5">
                                    {ord.retailer_name_raw}{' '}
                                    <span className="text-fg-muted font-normal">| {ord.beat_name}</span>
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
                                  <button
                                    type="button"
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
                );
              })
            )}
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
                  Principal Company Fulfillment Pipeline
                </div>
                <h3 className="text-sm font-bold text-fg-emphasized mt-0.5">
                  Consolidated Principal Purchase Orders & In-Transit Stock
                </h3>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveTab('COMPANY_COMPILATION')}
                className={THEME_CLASSES.buttonPrimary}
              >
                <Plus size={15} /> Consolidate New Principal PO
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
                <p className="text-fg-muted font-medium text-sm">No Principal Purchase Orders match this filter.</p>
                <p className="text-fg-subtle text-xs">Go to "SKU-Wise Principal PO Consolidation" to aggregate verified orders into a new PO.</p>
              </div>
            ) : (
              sortNewestFirst(
                purchaseOrders.filter((po) => poStatusFilter === 'ALL' || po.status === poStatusFilter)
              ).map((po) => {
                  const statusMeta: Record<string, { badgeClass: string; label: string }> = {
                    SUBMITTED_TO_PRINCIPLE: {
                      badgeClass: THEME_CLASSES.badgePending,
                      label: 'Submitted to Principal (Awaiting Factory Truck)',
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
                              Principal: <strong className="text-fg-emphasized">{po.company_name}</strong> | Rate Gate Verified By: <strong className="text-brand-fg">{po.gate_verified_by}</strong> | Created: {formatISTDateTime(po.created_at)}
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
                              <CheckCircle2 size={13} /> Stock Docked at Depot ({formatISTDateTime(po.inwarded_at)})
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

      {/* TAB: DISTRIBUTORS & INSTITUTIONS */}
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
                <span className="text-fg tabular-nums">{formatBestISTDateTime([selectedOrderForDetail.created_at, selectedOrderForDetail.order_date])}</span>
              </div>
              <div>
                <span className="text-fg-subtle block text-[10px]">Sanity Status</span>
                <span className={getStatusBadgeClasses(selectedOrderForDetail.status)}>{formatHumanStatus(selectedOrderForDetail.status)}</span>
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
                    'READY_FOR_DISPATCH',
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
                    'READY_FOR_DISPATCH',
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
