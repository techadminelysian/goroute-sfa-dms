import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useAppStore } from '../../data/store';
import {
  StockLedgerEntry,
  StockEntryType,
  RecipientType,
  AckStatus,
  AckType,
  Order,
  ReturnableAssetLedgerEntry,
  DEFAULT_CRATE_DEPOSIT_VALUE,
  CRATE_AGING_WARNING_DAYS,
  CRATE_AGING_CRITICAL_DAYS,
  CRATE_HIGH_DEFICIT_THRESHOLD,
} from '../../types';
import { KPICard } from '../common/KPICard';
import { PageHeader } from '../common/PageHeader';
import { CompanyLogo } from '../common/CompanyLogo';
import { TablePagination, AllowedPageSize } from '../common/TablePagination';
import { formatINR, formatSignedUnits } from '../../utils/currency';
import { InterDepotTransferPanel } from './InterDepotTransferPanel';
import {
  Boxes,
  Warehouse,
  Plus,
  ShieldCheck,
  ArrowUpRight,
  ArrowDownRight,
  ArrowRightLeft,
  Upload,
  AlertCircle,
  Search,
  CheckCircle2,
  FileSpreadsheet,
  Truck,
  FileText,
  PenTool,
  Camera,
  CheckSquare,
  XCircle,
  AlertTriangle,
  UserCheck,
  MapPin,
  Building2,
  Users,
  QrCode,
  RefreshCw,
  Layers,
  Filter,
  Eye,
  Info,
  Clock,
  Shield,
  Send,
  FileCheck,
  Package,
  Store,
  RotateCcw,
  AlertOctagon,
  Lock,
  ChevronDown,
  ChevronRight,
  Trash2,
} from 'lucide-react';
import { CrateTrackingSection } from './CrateTrackingSection';
import {
  resolveDispatchPointSupervisor,
  resolveOrderPrimaryDispatchPointId,
  UNMAPPED_DISPATCH_POINT_ID,
} from '../../utils/dispatchRouting';
import {
  addDaysToYYYYMMDD,
  getConsolidatedDispatchOrdersForDate,
  getISTDateString,
  getOrderEffectiveDispatchDate,
  getTodayISTDateString,
  getTomorrowISTDateString,
} from '../../utils/dispatchBatching';
import {
  formatBestISTDateTime,
  formatHumanRole,
  formatHumanStatus,
  formatISTDateOnly,
  formatISTDateTime,
  sortNewestFirst,
} from '../../utils/dateFormat';
import {
  getStockLedgerEntrySignedDelta,
  isStockAdditionEntry,
  isStockSubtractionEntry,
} from '../../utils/dispatcherSync';
import { getDepotAvailableStockMap } from '../../utils/stockAvailability';
import { getMappedOrdersForBE, getMappedPartyIdsForBE } from '../../utils/caRoutingLogic';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';

export const InventoryTally: React.FC = () => {
  const {
    activeTenant,
    activeTenantSettings,
    activeRole,
    currentUser,
    dispatchPoints,
    dispatchAllocations = [],
    companies,
    skus,
    stockLedger,
    orders,
    retailers: rawRetailers,
    distributors = [],
    users,
    purchaseOrders,
    workflowNotifications,
    addStockLedgerEntry,
    updateStockLedgerAck,
    updateOrderStatus,
    markOrdersDelivered,
    inwardPOStock,
    recordManualInwardBatch,
    markNotificationAsRead,
    returnableAssetLedger,
    recordHubCrateTransfer,
    getCrateAgingInfo,
    checkRetailerCrateAlert,
  } = useAppStore();

  const isOrderPuncher = activeRole === 'ORDER_PUNCHER';

  // Active Dispatch Point / Location Filter (Defaults strictly to first configured Firestore DP)
  const [selectedDpId, setSelectedDpId] = useState<string>(dispatchPoints[0]?.id || '');

  useEffect(() => {
    if (dispatchPoints.length > 0 && !dispatchPoints.some((dp) => dp.id === selectedDpId)) {
      setSelectedDpId(dispatchPoints[0].id);
    }
  }, [dispatchPoints, selectedDpId]);

  // Module Sub-Tab View: 'DELIVERY_ENTRY' | 'INWARD' | 'TRANSFERS' | 'SNAPSHOT' | 'OUTWARD' | 'HISTORY' | 'CRATES'
  const [activeSubTab, setActiveSubTab] = useState<
    'DELIVERY_ENTRY' | 'INWARD' | 'TRANSFERS' | 'SNAPSHOT' | 'OUTWARD' | 'HISTORY' | 'CRATES'
  >(activeRole === 'BILLING' || activeRole === 'ORDER_PUNCHER' ? 'DELIVERY_ENTRY' : 'SNAPSHOT');

  // Offline Sheet & Delivery Entry State
  const [deliveryBatchFilter, setDeliveryBatchFilter] = useState<'ALL' | 'TOMORROW' | 'TODAY' | 'DATE'>('ALL');
  const [deliveryDateFilter, setDeliveryDateFilter] = useState<string>(() => getTodayISTDateString());
  const [deliveryDpScope, setDeliveryDpScope] = useState<'SELECTED' | 'ALL'>('ALL');
  const [deliverySearch, setDeliverySearch] = useState('');
  const [deliveryOrdersPage, setDeliveryOrdersPage] = useState<number>(1);
  const [deliveryOrdersPageSize, setDeliveryOrdersPageSize] = useState<AllowedPageSize>(20);
  const [selectedDeliveryIds, setSelectedDeliveryIds] = useState<string[]>([]);
  const [deliveryProofInput, setDeliveryProofInput] = useState('');
  const [deliveryNotesInput, setDeliveryNotesInput] = useState('');
  const [deliveryModalOrder, setDeliveryModalOrder] = useState<Order | null>(null);
  const [modalProofRef, setModalProofRef] = useState('');
  const [modalDeliveredBy, setModalDeliveredBy] = useState(currentUser?.name || 'Billing Executive');
  const [modalCratesIssued, setModalCratesIssued] = useState<number>(0);
  const [modalCratesReturned, setModalCratesReturned] = useState<number>(0);
  const [modalNotes, setModalNotes] = useState('');
  const [modalLineDeliveredQty, setModalLineDeliveredQty] = useState<Record<string, number>>({});
  const [modalShortDeliveryReason, setModalShortDeliveryReason] = useState('');
  const [modalProofPhotoUrl, setModalProofPhotoUrl] = useState('');
  const [modalDeliveryError, setModalDeliveryError] = useState<string | null>(null);
  const [deliveryBanner, setDeliveryBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pendingOutwardConfirm, setPendingOutwardConfirm] = useState<{
    qty: number;
    available: number;
    effectiveSkuId: string;
    recipientName: string;
  } | null>(null);

  // Principal PO Inward Docking Modal State
  const [inwardingPO, setInwardingPO] = useState<any | null>(null);
  const [poDockDpId, setPoDockDpId] = useState('');
  const [poDockChallan, setPoDockChallan] = useState('');
  const [poDockVehicle, setPoDockVehicle] = useState('');
  const [poDockNotes, setPoDockNotes] = useState('');
  const [poDockVarianceReason, setPoDockVarianceReason] = useState('');
  const [poSkuActuals, setPoSkuActuals] = useState<Record<string, number>>({});
  const [poSkuReasons, setPoSkuReasons] = useState<Record<string, string>>({});
  const [poDockChallanPhoto, setPoDockChallanPhoto] = useState('');
  const [poDockError, setPoDockError] = useState<string | null>(null);

  // Search & Filters for History
  const [searchQuery, setSearchQuery] = useState('');
  const [historyFilterType, setHistoryFilterType] = useState<string>('ALL');
  const [historyFilterCompany, setHistoryFilterCompany] = useState<string>('ALL');
  const [historyFilterAck, setHistoryFilterAck] = useState<string>('ALL');
  const [historyVariancesOnly, setHistoryVariancesOnly] = useState<boolean>(false);
  const [expandedDocKeys, setExpandedDocKeys] = useState<Record<string, boolean>>({});
  const [snapshotCompanyFilter, setSnapshotCompanyFilter] = useState<string>('ALL');

  // Modals & Active Selections
  const [selectedEntryForAckModal, setSelectedEntryForAckModal] = useState<StockLedgerEntry | null>(null);
  const [ackModalMode, setAckModalMode] = useState<'SIGNATURE' | 'PHOTO'>('SIGNATURE');

  // Signature canvas ref & state
  const [isDrawing, setIsDrawing] = useState(false);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string>('');
  const [receiverNameInput, setReceiverNameInput] = useState('');
  const [paperPhotoInput, setPaperPhotoInput] = useState('');

  // Dispute Modal State
  const [disputingEntry, setDisputingEntry] = useState<StockLedgerEntry | null>(null);
  const [disputeReasonText, setDisputeReasonText] = useState('');

  // --- FORM STATE: MULTI-SKU MANUAL INWARD CAPTURE ---
  interface ManualInwardRow {
    rowId: string;
    skuId: string;
    expectedQty: string;
    actualQty: string;
    varianceReason: string;
  }
  const createManualInwardRow = (skuId = ''): ManualInwardRow => ({
    rowId: `inw_row_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    skuId,
    expectedQty: '',
    actualQty: '',
    varianceReason: '',
  });
  const [inwardLinkedPoId, setInwardLinkedPoId] = useState<string>('');
  const [inwardCompanyId, setInwardCompanyId] = useState<string>(companies[0]?.id || '');
  const [inwardRows, setInwardRows] = useState<ManualInwardRow[]>([]);
  const [inwardChallanRef, setInwardChallanRef] = useState<string>('');
  const [inwardVehicleNo, setInwardVehicleNo] = useState<string>('');
  const [inwardNotes, setInwardNotes] = useState<string>('');
  const [inwardChallanPhoto, setInwardChallanPhoto] = useState<string>('');
  const [inwardError, setInwardError] = useState<string | null>(null);
  const hasSeededManualInwardRowRef = useRef<boolean>(false);

  // Async hydration sync: initialize inwardCompanyId once companies load from Firestore
  useEffect(() => {
    if (companies.length > 0 && (!inwardCompanyId || !companies.some((c) => c.id === inwardCompanyId))) {
      setInwardCompanyId(companies[0].id);
    }
  }, [companies, inwardCompanyId]);

  // Seed one initial blank row once company & SKUs hydrate (without forcibly re-adding if user deletes all rows)
  useEffect(() => {
    if (hasSeededManualInwardRowRef.current || inwardLinkedPoId || !inwardCompanyId) return;
    const compSkus = skus.filter((s) => s.company_id === inwardCompanyId);
    if (compSkus.length > 0) {
      hasSeededManualInwardRowRef.current = true;
      setInwardRows((prev) => (prev.length === 0 ? [createManualInwardRow(compSkus[0].id)] : prev));
    }
  }, [inwardCompanyId, skus, inwardLinkedPoId]);

  // --- FORM STATE: OUTWARD CAPTURE ---
  const [outwardRecipientType, setOutwardRecipientType] = useState<RecipientType>('COMMISSION_AGENT');
  const [outwardRecipientId, setOutwardRecipientId] = useState<string>(
    activeRole === 'BILLING' ? '' : rawRetailers[0]?.id || ''
  );
  const [outwardRecipientCustomName, setOutwardRecipientCustomName] = useState<string>('');
  const [outwardCompanyId, setOutwardCompanyId] = useState<string>(companies[0]?.id || '');
  const [outwardSkuId, setOutwardSkuId] = useState<string>(skus[0]?.id || '');
  const [outwardQty, setOutwardQty] = useState<number>(0);
  const [outwardVehicleNo, setOutwardVehicleNo] = useState<string>('');
  const [outwardLinkedOrderId, setOutwardLinkedOrderId] = useState<string>('');
  const [outwardRefDocId, setOutwardRefDocId] = useState<string>('');
  const [outwardNotes, setOutwardNotes] = useState<string>('');

  // Current effective outward SKU selection

  const effectiveOutwardSkuId =
    (skus.find((s) => s.id === outwardSkuId && s.company_id === outwardCompanyId)?.id) ||
    (skus.find((s) => s.company_id === outwardCompanyId)?.id) ||
    skus[0]?.id ||
    '';

  // Pre-indexed O(1) lookup maps
  const skuById = useMemo(() => new Map(skus.map((s) => [s.id, s])), [skus]);
  const companyById = useMemo(() => new Map(companies.map((c) => [c.id, c])), [companies]);
  const dispatchPointById = useMemo(() => new Map(dispatchPoints.map((d) => [d.id, d])), [dispatchPoints]);
  const orderById = useMemo(() => new Map(orders.map((o) => [o.id, o])), [orders]);

  // Current Active Depot Object
  const currentDepot = dispatchPointById.get(selectedDpId) || dispatchPoints[0];

  // Current Stock Ledger for this Depot
  const depotLedger = useMemo(
    () => stockLedger.filter((s) => s.dispatch_point_id === selectedDpId),
    [stockLedger, selectedDpId]
  );

  // Today's Date String (YYYY-MM-DD in IST)
  const todayStr = getTodayISTDateString();

  // Stock Balance Calculations per SKU at Selected Depot
  // Sum all signed deltas first and clamp once at the end so unsorted Firestore snapshots never erase DISPATCH_OUT / CLOSING_TRANSFER_OUT
  const {
    stockBalanceMap,
    inwardTodayMap,
    outwardTodayMap,
    totalInwardTodayQty,
    totalOutwardTodayQty,
    totalClosingStockUnits,
    totalStockValuation,
  } = useMemo(() => {
    const balance: Record<string, number> = {};
    const inwardToday: Record<string, number> = {};
    const outwardToday: Record<string, number> = {};

    depotLedger.forEach((st) => {
      const isToday = getISTDateString(st.timestamp) === todayStr;
      const signedDelta = getStockLedgerEntrySignedDelta(st);

      balance[st.sku_id] = (balance[st.sku_id] || 0) + signedDelta;
      if (isToday) {
        if (signedDelta > 0) {
          inwardToday[st.sku_id] = (inwardToday[st.sku_id] || 0) + signedDelta;
        } else if (signedDelta < 0) {
          outwardToday[st.sku_id] = (outwardToday[st.sku_id] || 0) + Math.abs(signedDelta);
        }
      }
    });

    Object.keys(balance).forEach((skuId) => {
      balance[skuId] = Math.max(0, balance[skuId]);
    });

    const inwardSum = Object.values(inwardToday).reduce((a, b) => a + b, 0);
    const outwardSum = Object.values(outwardToday).reduce((a, b) => a + b, 0);
    const closingSum = Object.values(balance).reduce((a, b) => a + b, 0);
    const valuation = skus.reduce((sum, s) => sum + (balance[s.id] || 0) * s.landing_price, 0);

    return {
      stockBalanceMap: balance,
      inwardTodayMap: inwardToday,
      outwardTodayMap: outwardToday,
      totalInwardTodayQty: inwardSum,
      totalOutwardTodayQty: outwardSum,
      totalClosingStockUnits: closingSum,
      totalStockValuation: valuation,
    };
  }, [depotLedger, todayStr, skus]);

  const resolveEffectiveOrderDpId = useCallback(
    (ord: Order): string =>
      ord.dispatch_point_id && ord.dispatch_point_id !== UNMAPPED_DISPATCH_POINT_ID
        ? ord.dispatch_point_id
        : resolveOrderPrimaryDispatchPointId(ord, companies, skus, dispatchPoints),
    [companies, skus, dispatchPoints]
  );

  const isBillingScoped = activeRole === 'BILLING';
  const deliveryBaseOrders = useMemo(
    () =>
      isBillingScoped
        ? getMappedOrdersForBE(currentUser?.id, orders, users, distributors)
        : orders,
    [isBillingScoped, currentUser?.id, orders, users, distributors]
  );
  const mappedOrderIdsForBE = useMemo(
    () => new Set(deliveryBaseOrders.map((o) => o.id).filter(Boolean)),
    [deliveryBaseOrders]
  );
  const mappedOrderNumbersForBE = useMemo(
    () => new Set(deliveryBaseOrders.map((o) => o.order_number).filter(Boolean)),
    [deliveryBaseOrders]
  );
  const mappedPartyIdsForBE = useMemo(
    () =>
      isBillingScoped
        ? getMappedPartyIdsForBE(currentUser?.id, deliveryBaseOrders, users, distributors)
        : new Set<string>(),
    [isBillingScoped, currentUser?.id, deliveryBaseOrders, users, distributors]
  );
  const retailers = useMemo(
    () =>
      isBillingScoped
        ? rawRetailers.filter(
            (r) =>
              mappedPartyIdsForBE.has(r.id) ||
              Boolean(r.onboarded_by_user_id && mappedPartyIdsForBE.has(r.onboarded_by_user_id))
          )
        : rawRetailers,
    [isBillingScoped, rawRetailers, mappedPartyIdsForBE]
  );

  const doesLedgerEntryBelongToBE = useCallback(
    (st: StockLedgerEntry): boolean => {
      if (!isBillingScoped) return true;
      if (st.linked_order_id && mappedOrderIdsForBE.has(st.linked_order_id)) return true;
      if (
        st.reference_doc_type === 'ORDER' &&
        st.reference_doc_id &&
        mappedOrderNumbersForBE.has(st.reference_doc_id)
      ) {
        return true;
      }
      if (st.recipient_id && mappedPartyIdsForBE.has(st.recipient_id)) return true;
      return false;
    },
    [isBillingScoped, mappedOrderIdsForBE, mappedOrderNumbersForBE, mappedPartyIdsForBE]
  );

  const proofScopedDepotLedger = useMemo(
    () => (isBillingScoped ? depotLedger.filter(doesLedgerEntryBelongToBE) : depotLedger),
    [isBillingScoped, depotLedger, doesLedgerEntryBelongToBE]
  );

  const pendingAcksCount = useMemo(
    () =>
      proofScopedDepotLedger.filter(
        (st) => st.entry_type === 'DISPATCH_OUT' && st.ack_status === 'PENDING'
      ).length,
    [proofScopedDepotLedger]
  );

  const totalVariancesCount = useMemo(
    () => proofScopedDepotLedger.filter((st) => (st.variance_quantity || 0) !== 0).length,
    [proofScopedDepotLedger]
  );

  const yesterdayStr = addDaysToYYYYMMDD(todayStr, -1);
  const tomorrowStr = getTomorrowISTDateString();

  // Orders matching Dispatch Sheet & Delivery Queue (supports active queue & historical IST dates)
  const dpScopedDeliveryOrders = useMemo(
    () =>
      deliveryDpScope === 'SELECTED' && selectedDpId
        ? deliveryBaseOrders.filter((o) => resolveEffectiveOrderDpId(o) === selectedDpId)
        : deliveryBaseOrders,
    [deliveryDpScope, selectedDpId, deliveryBaseOrders, resolveEffectiveOrderDpId]
  );

  const dpScopedConsolidatedOrders = useMemo(
    () =>
      deliveryDpScope === 'SELECTED' && selectedDpId
        ? orders.filter((o) => resolveEffectiveOrderDpId(o) === selectedDpId)
        : orders,
    [deliveryDpScope, selectedDpId, orders, resolveEffectiveOrderDpId]
  );

  const mappedOrderIdsSetForDeliveryGuard = mappedOrderIdsForBE;
  const isDeliveryAllowedForUser = useCallback(
    (o: Order): boolean => !isBillingScoped || mappedOrderIdsSetForDeliveryGuard.has(o.id),
    [isBillingScoped, mappedOrderIdsSetForDeliveryGuard]
  );

  const isActionableDeliveryStage = (o: Order): boolean => {
    const s = String(o.status || '').trim().toUpperCase();
    return (
      s === 'CONFIRMED' ||
      s === 'READY_FOR_DISPATCH' ||
      s === 'DISPATCHED' ||
      s === 'PUNCHED_TO_PRINCIPAL' ||
      s === 'PRINCIPAL_DISPATCHED' ||
      s === 'APPROVED'
    );
  };

  const pendingDeliveryOrders = useMemo(
    () =>
      sortNewestFirst(
        (deliveryBatchFilter === 'DATE'
          ? getConsolidatedDispatchOrdersForDate({
              orders: dpScopedConsolidatedOrders,
              targetDate: deliveryDateFilter,
              includeAlreadyDispatched: true,
              dispatchAllocations,
              stockLedger,
              todayIST: todayStr,
            }).manifestOrders
          : dpScopedDeliveryOrders.filter((o) => {
              if (!isActionableDeliveryStage(o)) return false;
              const effDate = getOrderEffectiveDispatchDate(o);
              if (deliveryBatchFilter === 'TOMORROW' && effDate !== tomorrowStr) return false;
              if (deliveryBatchFilter === 'TODAY') {
                const dispatchedToday = Boolean(o.dispatched_at && getISTDateString(o.dispatched_at) === todayStr);
                if (effDate !== todayStr && !dispatchedToday) return false;
              }
              return true;
            })
        ).filter((o) => {
          if (deliverySearch.trim()) {
            const q = deliverySearch.toLowerCase();
            return (
              o.order_number.toLowerCase().includes(q) ||
              o.retailer_name_raw.toLowerCase().includes(q) ||
              (o.commission_agent_name || '').toLowerCase().includes(q)
            );
          }
          return true;
        })
      ),
    [
      deliveryBatchFilter,
      dpScopedConsolidatedOrders,
      deliveryDateFilter,
      dispatchAllocations,
      stockLedger,
      todayStr,
      dpScopedDeliveryOrders,
      tomorrowStr,
      deliverySearch,
    ]
  );

  const actionableDeliveryOrders = useMemo(
    () => pendingDeliveryOrders.filter((o) => isActionableDeliveryStage(o) && isDeliveryAllowedForUser(o)),
    [pendingDeliveryOrders, isDeliveryAllowedForUser]
  );

  const totalDeliveryPages = Math.max(1, Math.ceil(pendingDeliveryOrders.length / deliveryOrdersPageSize));
  const safeDeliveryPage = Math.min(deliveryOrdersPage, totalDeliveryPages);
  const paginatedDeliveryOrders = useMemo(
    () =>
      pendingDeliveryOrders.slice(
        (safeDeliveryPage - 1) * deliveryOrdersPageSize,
        safeDeliveryPage * deliveryOrdersPageSize
      ),
    [pendingDeliveryOrders, safeDeliveryPage, deliveryOrdersPageSize]
  );

  useEffect(() => {
    if (deliveryOrdersPage > totalDeliveryPages) {
      setDeliveryOrdersPage(1);
    }
  }, [deliveryOrdersPage, totalDeliveryPages]);

  const recentlyDeliveredOrders = useMemo(
    () => sortNewestFirst(deliveryBaseOrders.filter((o) => o.status === 'DELIVERED')).slice(0, 8),
    [deliveryBaseOrders]
  );

  // Filtered History Entries (Consolidated across tenant; proof queue & delivery actions stay BE-scoped)
  const filteredHistory = useMemo(
    () =>
      sortNewestFirst(
        depotLedger.filter((st) => {
          if (historyFilterType !== 'ALL' && st.entry_type !== historyFilterType) return false;
          if (historyFilterCompany !== 'ALL' && st.company_id !== historyFilterCompany) return false;
          if (historyFilterAck !== 'ALL' && st.ack_status !== historyFilterAck) return false;

          if (historyVariancesOnly) {
            const linkedOrder = st.linked_order_id ? orderById.get(st.linked_order_id) : undefined;
            const hasLineVariance = Number(st.variance_quantity || 0) !== 0;
            const isCorrectionEntry =
              st.entry_type === 'INWARD_CORRECTION' || st.entry_type === 'DISPATCH_CORRECTION';
            const isModifiedOrder = Boolean(linkedOrder?.delivery_modified);
            if (!hasLineVariance && !isCorrectionEntry && !isModifiedOrder) {
              return false;
            }
          }

          if (searchQuery) {
            const q = searchQuery.toLowerCase();
            const sku = skuById.get(st.sku_id);
            return (
              st.reference_doc_id.toLowerCase().includes(q) ||
              (st.vehicle_number || '').toLowerCase().includes(q) ||
              (st.recipient_name || '').toLowerCase().includes(q) ||
              (sku?.name || '').toLowerCase().includes(q) ||
              (st.variance_reason || '').toLowerCase().includes(q) ||
              st.notes.toLowerCase().includes(q)
            );
          }
          return true;
        })
      ),
    [depotLedger, historyFilterType, historyFilterCompany, historyFilterAck, historyVariancesOnly, orderById, searchQuery, skuById]
  );

  // Document-Level Grouping for Movement History
  const groupedHistory = useMemo(() => {
    const groupMap = new Map<
      string,
      {
        key: string;
        refId: string;
        timestamp: string;
        entryType: StockEntryType;
        entries: StockLedgerEntry[];
        linkedOrder?: Order;
        totalSignedDelta: number;
        totalShort: number;
        totalExcess: number;
        hasCorrection: boolean;
        skuIds: Set<string>;
        companyNames: Set<string>;
      }
    >();

    for (const st of filteredHistory) {
      const docKey = st.po_id
        ? `po_${st.po_id}`
        : st.linked_order_id
        ? `ord_${st.linked_order_id}`
        : st.transfer_id
        ? `trf_${st.transfer_id}`
        : `doc_${st.reference_doc_id || st.id}_${st.entry_type}`;

      const linkedOrder = st.linked_order_id ? orderById.get(st.linked_order_id) : undefined;
      const sku = skuById.get(st.sku_id);
      const compId = st.company_id || sku?.company_id;
      const comp = compId ? companyById.get(compId) : undefined;
      const signedDelta = getStockLedgerEntrySignedDelta(st);
      const variance = Number(st.variance_quantity || 0);

      const existing = groupMap.get(docKey);
      if (!existing) {
        groupMap.set(docKey, {
          key: docKey,
          refId: linkedOrder?.order_number || st.reference_doc_id || st.id,
          timestamp: st.timestamp,
          entryType: st.entry_type,
          entries: [st],
          linkedOrder,
          totalSignedDelta: signedDelta,
          totalShort: variance < 0 ? Math.abs(variance) : 0,
          totalExcess: variance > 0 ? variance : 0,
          hasCorrection:
            st.entry_type === 'INWARD_CORRECTION' || st.entry_type === 'DISPATCH_CORRECTION',
          skuIds: new Set([st.sku_id]),
          companyNames: new Set(comp?.name ? [comp.name] : []),
        });
      } else {
        existing.entries.push(st);
        existing.totalSignedDelta += signedDelta;
        if (variance < 0) existing.totalShort += Math.abs(variance);
        if (variance > 0) existing.totalExcess += variance;
        if (st.entry_type === 'INWARD_CORRECTION' || st.entry_type === 'DISPATCH_CORRECTION') {
          existing.hasCorrection = true;
        }
        existing.skuIds.add(st.sku_id);
        if (comp?.name) existing.companyNames.add(comp.name);
        if (new Date(st.timestamp).getTime() > new Date(existing.timestamp).getTime()) {
          existing.timestamp = st.timestamp;
        }
      }
    }

    return Array.from(groupMap.values()).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }, [filteredHistory, orderById, skuById, companyById]);

  const toggleDocExpanded = (key: string) => {
    setExpandedDocKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // --- HANDLER: SUBMIT MULTI-SKU INWARD BATCH (OR LINKED PO) ---
  const handleInwardSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setInwardError(null);

    if (isOrderPuncher) {
      const msg = 'Stage 3 Lock: Order Puncher cannot post physical depot inward stock entries.';
      setInwardError(msg);
      setDeliveryBanner({ type: 'error', text: msg });
      return;
    }

    // Rule 1: Target Dispatch Point required
    if (!selectedDpId) {
      const msg = 'Select a target Dispatch Point before logging inward stock.';
      setInwardError(msg);
      setDeliveryBanner({ type: 'error', text: msg });
      return;
    }

    // Rule 2: Principal Company required & must have SKUs
    const selectedCompany = companies.find((c) => c.id === inwardCompanyId);
    const companySkus = skus.filter((s) => s.company_id === inwardCompanyId);
    if (!inwardCompanyId || !selectedCompany || companySkus.length === 0) {
      const msg = !inwardCompanyId
        ? 'Select a Principal Company Supplier before submitting inward stock.'
        : 'No SKUs registered for the selected Principal Company.';
      setInwardError(msg);
      setDeliveryBanner({ type: 'error', text: msg });
      return;
    }

    // Rule 5: Challan / Reference ID required for unlinked manual receipts
    if (!inwardLinkedPoId && !inwardChallanRef.trim()) {
      const msg = 'Enter a Challan / Invoice Ref # for unlinked manual inward receipts.';
      setInwardError(msg);
      setDeliveryBanner({ type: 'error', text: msg });
      return;
    }

    // Rule 3: Line-item presence & non-zero quantities
    if (inwardRows.length === 0) {
      const msg = 'Add at least one SKU line item before submitting.';
      setInwardError(msg);
      setDeliveryBanner({ type: 'error', text: msg });
      return;
    }

    const seenSkuIds = new Set<string>();
    const parsedItems: Array<{
      skuId: string;
      expectedQty: number;
      actualQty: number;
      varianceReason: string;
    }> = [];

    for (let i = 0; i < inwardRows.length; i += 1) {
      const row = inwardRows[i];
      if (!row.skuId) {
        const msg = `Row ${i + 1}: Select a SKU product.`;
        setInwardError(msg);
        setDeliveryBanner({ type: 'error', text: msg });
        return;
      }
      if (seenSkuIds.has(row.skuId)) {
        const msg = `Row ${i + 1}: Duplicate SKU selected. Each SKU can appear only once per inward batch.`;
        setInwardError(msg);
        setDeliveryBanner({ type: 'error', text: msg });
        return;
      }
      seenSkuIds.add(row.skuId);

      const expVal = row.expectedQty.trim() === '' ? 0 : Math.max(0, Math.round(Number(row.expectedQty) || 0));
      const actVal = row.actualQty.trim() === '' ? 0 : Math.max(0, Math.round(Number(row.actualQty) || 0));

      // Rule 4: Inline variance reason mandatory whenever actual !== expected
      if (actVal !== expVal && !row.varianceReason.trim()) {
        const skuObj = skus.find((s) => s.id === row.skuId);
        const msg = `Enter a Variance Reason for ${skuObj?.name || `Row ${i + 1}`} (actual ${actVal} vs expected ${expVal}).`;
        setInwardError(msg);
        setDeliveryBanner({ type: 'error', text: msg });
        return;
      }

      parsedItems.push({
        skuId: row.skuId,
        expectedQty: expVal,
        actualQty: actVal,
        varianceReason: row.varianceReason.trim(),
      });
    }

    const activeItems = parsedItems.filter((it) => it.actualQty > 0 || it.expectedQty > 0);
    if (activeItems.length === 0) {
      const msg = 'Enter an Expected or Actual quantity greater than 0 for at least one SKU.';
      setInwardError(msg);
      setDeliveryBanner({ type: 'error', text: msg });
      return;
    }

    const supervisorInfo = resolveDispatchPointSupervisor(currentDepot, users);
    const receivedByName = currentUser?.name || supervisorInfo.supervisorName || 'Depot Staff';
    const resetFormForCompany = (compId: string) => {
      const nextCompSkus = skus.filter((s) => s.company_id === compId);
      setInwardLinkedPoId('');
      setInwardRows(nextCompSkus.length > 0 ? [createManualInwardRow(nextCompSkus[0].id)] : []);
      setInwardChallanRef('');
      setInwardVehicleNo('');
      setInwardNotes('');
      setInwardChallanPhoto('');
      setInwardError(null);
    };

    // Route PO-linked entries directly through inwardPOStock so purchase_orders transitions to INWARDED_AT_DEPOT
    if (inwardLinkedPoId) {
      const linkedPo = purchaseOrders.find((p) => p.id === inwardLinkedPoId);
      if (!linkedPo) {
        const msg = 'Selected Purchase Order could not be found. Please re-select or clear PO link.';
        setInwardError(msg);
        setDeliveryBanner({ type: 'error', text: msg });
        return;
      }

      const skuActualQtyMap: Record<string, number> = {};
      const skuVarianceReasonMap: Record<string, string> = {};
      const combinedReasons = new Set<string>();
      let totalExpected = 0;
      let totalActual = 0;

      parsedItems.forEach((it) => {
        skuActualQtyMap[it.skuId] = it.actualQty;
        totalExpected += it.expectedQty;
        totalActual += it.actualQty;
        if (it.actualQty !== it.expectedQty && it.varianceReason) {
          skuVarianceReasonMap[it.skuId] = it.varianceReason;
          combinedReasons.add(it.varianceReason);
        }
      });

      const summaryReason = Array.from(combinedReasons).join(', ') || inwardNotes.trim() || undefined;
      const inwardResult = inwardPOStock(
        linkedPo.id,
        selectedDpId,
        inwardChallanRef.trim(),
        inwardVehicleNo.trim(),
        receivedByName,
        totalActual,
        summaryReason,
        skuActualQtyMap,
        skuVarianceReasonMap,
        inwardChallanPhoto || undefined
      );

      const unlockSuffix =
        inwardResult && inwardResult.unlockedCount > 0
          ? ` Unlocked ${inwardResult.unlockedCount} order(s) for dispatch (${inwardResult.unlockedOrderNumbers.join(', ')})${inwardResult.shortSupplied ? ' with short-supply warning' : ''}.`
          : '';

      setDeliveryBanner({
        type: 'success',
        text: `PO ${linkedPo.po_number} inwarded (${totalActual.toLocaleString('en-IN')} / ${totalExpected.toLocaleString('en-IN')} units) to ${currentDepot?.name || 'selected depot'}.${unlockSuffix}`,
      });
      resetFormForCompany(inwardCompanyId);
      setActiveSubTab('SNAPSHOT');
      return;
    }

    // Unlinked manual multi-SKU challan / return batch
    const result = recordManualInwardBatch({
      tenantId: activeTenant.id,
      dispatchPointId: selectedDpId,
      dispatchPointName: currentDepot?.name || null,
      companyId: inwardCompanyId,
      companyName: selectedCompany.name,
      companyCode: selectedCompany.code || 'MAN',
      challanRef: inwardChallanRef.trim(),
      vehicleNo: inwardVehicleNo.trim(),
      notes: inwardNotes.trim(),
      proofImageUrl: inwardChallanPhoto || undefined,
      performedByUserId: currentUser?.id || 'system',
      dispatcherName: receivedByName,
      items: activeItems,
    });

    if (!result.success) {
      const msg = result.error || 'Failed to log manual inward batch.';
      setInwardError(msg);
      setDeliveryBanner({ type: 'error', text: msg });
      return;
    }

    setDeliveryBanner({
      type: 'success',
      text: `Manual inward challan #${result.referenceDocId} logged: ${result.entriesCreated} SKU(s) (${result.totalActual.toLocaleString('en-IN')} / ${result.totalExpected.toLocaleString('en-IN')} units) added to ${currentDepot?.name || 'depot'} ledger.`,
    });

    resetFormForCompany(inwardCompanyId);
    setActiveSubTab('SNAPSHOT');
  };

  const commitOutwardEntry = (effectiveSkuId: string, recipientName: string) => {
    if (!currentUser?.id) {
      setDeliveryBanner({
        type: 'error',
        text: 'Authentication required: Please sign in before recording outward stock movements.',
      });
      return;
    }
    const linkedOrder = outwardLinkedOrderId
      ? orders.find((o) => o.id === outwardLinkedOrderId)
      : undefined;
    const targetDpId = linkedOrder
      ? (linkedOrder.dispatch_point_id && linkedOrder.dispatch_point_id !== UNMAPPED_DISPATCH_POINT_ID
          ? linkedOrder.dispatch_point_id
          : resolveOrderPrimaryDispatchPointId(linkedOrder, companies, skus, dispatchPoints) || selectedDpId)
      : selectedDpId;

    const newEntry: StockLedgerEntry = {
      id: `stk_out_${Date.now()}`,
      tenant_id: activeTenant.id,
      dispatch_point_id: targetDpId,
      company_id: outwardCompanyId,
      sku_id: effectiveSkuId,
      entry_type: 'DISPATCH_OUT',
      quantity: Number(outwardQty) || 0,
      reference_doc_type: outwardLinkedOrderId ? 'ORDER' : 'TRANSFER_NOTE',
      reference_doc_id: outwardRefDocId || `DISP-${Math.floor(1000 + Math.random() * 9000)}`,
      vehicle_number: outwardVehicleNo || 'VAN-01',
      recipient_type: outwardRecipientType,
      recipient_id: (outwardRecipientId || null) as any,
      recipient_name: recipientName || 'Recipient',
      linked_order_id: outwardLinkedOrderId || undefined,
      timestamp: new Date().toISOString(),
      performed_by_user_id: currentUser.id,
      dispatcher_name: resolveDispatchPointSupervisor(currentDepot, users).supervisorName,
      notes: outwardNotes || 'Outward stock allocated and handed over.',
      ack_status: 'PENDING',
      ack_type: 'DIGITAL_SIGNATURE',
    };

    addStockLedgerEntry(newEntry);

    if (outwardLinkedOrderId) {
      updateOrderStatus(outwardLinkedOrderId, 'DISPATCHED', {
        skipAutoStockDeduction: true,
        preserveInvoicedStatus: true,
      });
    }

    setSelectedEntryForAckModal(newEntry);
    setReceiverNameInput(recipientName);
    setDeliveryBanner({
      type: 'success',
      text: 'Outward entry created. Capture receiver digital signature or paper slip photo.',
    });
  };

  // --- HANDLER: SUBMIT OUTWARD ---
  const handleOutwardSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isOrderPuncher) {
      setDeliveryBanner({
        type: 'error',
        text: 'Stage 3 Lock: Order Puncher cannot post physical depot outward stock movements.',
      });
      return;
    }

    let effectiveSkuId = outwardSkuId;
    let targetSku = skus.find((s) => s.id === outwardSkuId);

    if (!targetSku || targetSku.company_id !== outwardCompanyId) {
      const compSkus = skus.filter((s) => s.company_id === outwardCompanyId);
      if (compSkus.length > 0) {
        effectiveSkuId = compSkus[0].id;
        targetSku = compSkus[0];
      } else {
        setDeliveryBanner({ type: 'error', text: 'No SKUs registered for the selected Principal Company.' });
        return;
      }
    }

    let rName = outwardRecipientCustomName;
    if (outwardRecipientId) {
      const ret = retailers.find((r) => r.id === outwardRecipientId);
      if (ret) rName = ret.name;
    }

    if (!Number.isFinite(Number(outwardQty)) || Number(outwardQty) <= 0) {
      setDeliveryBanner({ type: 'error', text: 'Enter an outward quantity greater than 0.' });
      return;
    }

    const availableStock = stockBalanceMap[effectiveSkuId] || 0;
    if (outwardQty > availableStock) {
      setPendingOutwardConfirm({
        qty: outwardQty,
        available: availableStock,
        effectiveSkuId,
        recipientName: rName || 'Recipient',
      });
      return;
    }

    commitOutwardEntry(effectiveSkuId, rName || 'Recipient');
  };

  // --- HANDLER: HARD GATE DISPATCH FOR ORDER ---
  const handleGateOrderDispatch = (order: Order) => {
    if (isOrderPuncher) {
      setDeliveryBanner({
        type: 'error',
        text: 'Stage 3 Lock: Order Puncher cannot dispatch physical depot stock.',
      });
      return;
    }
    if (!currentUser?.id) {
      setDeliveryBanner({
        type: 'error',
        text: 'Authentication required: Please sign in before dispatching depot stock.',
      });
      return;
    }
    (order.lines || []).forEach((line) => {
      const sku = skus.find((s) => s.id === line.sku_id);

      addStockLedgerEntry({
        id: `stk_out_ord_${order.id}_${line.sku_id}`,
        tenant_id: activeTenant.id,
        dispatch_point_id: resolveEffectiveOrderDpId(order) || selectedDpId,
        company_id: sku?.company_id || order.company_id,
        sku_id: line.sku_id,
        entry_type: 'DISPATCH_OUT',
        quantity: line.quantity,
        reference_doc_type: 'ORDER',
        reference_doc_id: order.order_number,
        vehicle_number: 'VAN-DELIVERY',
        recipient_type: 'COMMISSION_AGENT',
        recipient_name: order.retailer_name_raw,
        linked_order_id: order.id,
        timestamp: new Date().toISOString(),
        performed_by_user_id: currentUser.id,
        dispatcher_name: resolveDispatchPointSupervisor(currentDepot, users).supervisorName,
        notes: `Hard Gate Verified: Order ${order.order_number} loaded & dispatched from ${currentDepot.name}`,
        ack_status: 'PENDING',
        ack_type: 'DIGITAL_SIGNATURE',
      });
    });

    const statusRes = updateOrderStatus(order.id, 'DISPATCHED', {
      skipAutoStockDeduction: true,
      preserveInvoicedStatus: true,
      onConflict: (msg) => setDeliveryBanner({ type: 'error', text: msg }),
    });
    setDeliveryBanner({
      type: statusRes?.conflict ? 'error' : 'success',
      text:
        statusRes?.conflict && statusRes.message
          ? statusRes.message
          : `Hard Gate Passed: Order #${order.order_number} converted to stock ledger entry & marked DISPATCHED.`,
    });
  };

  // --- HANDLER: SAVE ACKNOWLEDGMENT ---
  const handleSaveAck = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEntryForAckModal) return;

    let proofUrl = '';
    let sigSvg = '';

    if (ackModalMode === 'SIGNATURE') {
      sigSvg = signatureDataUrl || 'SVG_SIGNATURE_CAPTURED';
    } else if (ackModalMode === 'PHOTO') {
      proofUrl = paperPhotoInput.trim();
    }

    updateStockLedgerAck(
      selectedEntryForAckModal.id,
      'RECEIVED',
      ackModalMode === 'SIGNATURE' ? 'DIGITAL_SIGNATURE' : 'PAPER_PHOTO',
      receiverNameInput || 'Receiver Staff',
      proofUrl,
      sigSvg
    );

    setSelectedEntryForAckModal(null);
    setSignatureDataUrl('');
    setPaperPhotoInput('');
    setDeliveryBanner({
      type: 'success',
      text: `Receiver acknowledgment captured. Ledger entry ${selectedEntryForAckModal.reference_doc_id} marked RECEIVED.`,
    });
  };

  // --- HANDLER: DISPUTE ENTRY ---
  const handleConfirmDispute = (e: React.FormEvent) => {
    e.preventDefault();
    if (!disputingEntry) return;

    updateStockLedgerAck(
      disputingEntry.id,
      'DISPUTED',
      undefined,
      undefined,
      undefined,
      undefined,
      disputeReasonText || 'Quantity discrepancy reported by receiver.'
    );

    setDisputingEntry(null);
    setDisputeReasonText('');
    setDeliveryBanner({
      type: 'success',
      text: 'Stock movement marked DISPUTED and flagged in audit history.',
    });
  };

  return (
    <div className="space-y-6">
      {/* Unified Module Header */}
      <PageHeader
        icon={Warehouse}
        title="Depot Inventory Ledger & Stock Movements"
        subtitle={`Location: ${currentDepot.name} · Supervisor: ${resolveDispatchPointSupervisor(currentDepot, users).supervisorName} (${resolveDispatchPointSupervisor(currentDepot, users).phone || currentDepot.phone || 'Not set'})`}
        badge={
          currentDepot?.is_central_warehouse ? (
            <span className={THEME_CLASSES.badgeSuccess}>Central Warehouse Hub</span>
          ) : undefined
        }
        actions={
          <div className="flex items-center gap-2 bg-muted px-2.5 py-1.5 rounded-lg border border-border">
            <MapPin size={14} className="text-brand-fg shrink-0" />
            <span className="text-xs text-fg-muted font-medium whitespace-nowrap">Location:</span>
            <select
              value={selectedDpId}
              onChange={(e) => setSelectedDpId(e.target.value)}
              className={`${THEME_CLASSES.select} font-semibold`}
            >
              {dispatchPoints.map((dp) => (
                <option key={dp.id} value={dp.id}>
                  {dp.name} ({dp.code})
                </option>
              ))}
            </select>
          </div>
        }
      />

      {/* Global Action Feedback Banner */}
      {deliveryBanner && (
        <div
          className={`p-3 rounded-xl border flex items-center justify-between gap-3 text-xs ${
            deliveryBanner.type === 'success'
              ? 'bg-success-subtle border-success-border text-success-fg'
              : 'bg-destructive-subtle border-destructive-border text-destructive-fg'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {deliveryBanner.type === 'success' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
            <span>{deliveryBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setDeliveryBanner(null)}
            className="text-[11px] font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Stock Inventory Valuation"
          value={formatINR(totalStockValuation)}
          delta={{ value: `${totalClosingStockUnits.toLocaleString('en-IN')} units`, isPositive: true, label: 'at landing cost' }}
          icon={Boxes}
          subtext={`Depot ${currentDepot.code} stock asset`}
          accentColor="#059669"
        />
        <KPICard
          title="Inward Consignments Today"
          value={formatSignedUnits(totalInwardTodayQty, '+')}
          delta={{ value: 'Fresh Stock', isPositive: true, label: 'received at dock' }}
          icon={ArrowDownRight}
          subtext="From principal companies"
          accentColor="#10b981"
        />
        <KPICard
          title="Outward Distributed Today"
          value={formatSignedUnits(totalOutwardTodayQty, '-')}
          delta={{ value: 'Route Allocation', isPositive: true, label: 'issued to recipients' }}
          icon={ArrowUpRight}
          subtext="To agents, reps & institutions"
          accentColor="#3b82f6"
        />
        <KPICard
          title="Pending Receiver Proofs"
          value={pendingAcksCount}
          delta={{ value: totalVariancesCount > 0 ? `${totalVariancesCount} Variances` : '0 Variances', isPositive: false, label: 'proof required' }}
          icon={Clock}
          subtext="Signature / Photo proof queue"
          badge={pendingAcksCount > 0 ? 'Pending Proof' : 'All Clear'}
          accentColor="#f59e0b"
        />
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-border pb-2 overflow-x-auto text-xs font-semibold">
        <button
          onClick={() => setActiveSubTab('DELIVERY_ENTRY')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer border ${
            activeSubTab === 'DELIVERY_ENTRY'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <Truck size={15} />
          Offline Sheet & Delivery Entry ({pendingDeliveryOrders.length})
        </button>

        <button
          onClick={() => setActiveSubTab('INWARD')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer border ${
            activeSubTab === 'INWARD'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <ArrowDownRight size={15} />
          Inward Stock (PO Arrival & Challans)
        </button>

        <button
          onClick={() => setActiveSubTab('SNAPSHOT')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer border ${
            activeSubTab === 'SNAPSHOT'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <Layers size={15} />
          Depot Stock Snapshot
        </button>

        <button
          onClick={() => setActiveSubTab('OUTWARD')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer border ${
            activeSubTab === 'OUTWARD'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <ArrowUpRight size={15} />
          Outward Allocation & Proof
        </button>

        <button
          onClick={() => setActiveSubTab('HISTORY')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer border ${
            activeSubTab === 'HISTORY'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <FileText size={15} />
          Movement History ({depotLedger.length})
        </button>

        <button
          onClick={() => setActiveSubTab('TRANSFERS')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer border ${
            activeSubTab === 'TRANSFERS'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <ArrowRightLeft size={15} />
          Inter-Depot Transfers
        </button>

        <button
          onClick={() => setActiveSubTab('CRATES')}
          className={`px-4 py-2 rounded-lg flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer border ${
            activeSubTab === 'CRATES'
              ? 'bg-brand-solid text-white border-brand-solid font-bold'
              : 'bg-surface text-fg-muted hover:text-fg border-border'
          }`}
        >
          <Package size={15} />
          Returnable Assets (Crates)
        </button>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* SUB-TAB: INTER-DEPOT CLOSING STOCK TRANSFER (SPOKE -> OFC-01) */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'TRANSFERS' && (
        <InterDepotTransferPanel
          defaultSourceDpId={selectedDpId}
          onNotify={(banner) => setDeliveryBanner(banner)}
        />
      )}

      {/* ------------------------------------------------------------- */}
      {/* SUB-TAB: OFFLINE SHEET & DELIVERY ENTRY (BE / OFFICE STAFF) */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'DELIVERY_ENTRY' && (
        <div className="space-y-5">
          {/* Explainer + Filter Bar */}
          <div className={`${THEME_CLASSES.card} p-4 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                  <Truck size={17} className="text-brand-fg" />
                  Dispatch Sheet & Delivery Queue
                </h3>
              </div>
              <div className="flex items-center gap-2 text-xs tabular-nums">
                <span className={THEME_CLASSES.badgePending}>
                  Pending Delivery: <strong>{pendingDeliveryOrders.length}</strong>
                </span>
                <span className={THEME_CLASSES.badgeSuccess}>
                  Delivered &amp; Invoice-Ready: <strong>{deliveryBaseOrders.filter((o) => o.status === 'DELIVERED').length}</strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap items-center gap-1 bg-muted border border-border rounded-lg p-1">
                  {(['ALL', 'TOMORROW', 'TODAY'] as const).map((scope) => (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => {
                        setDeliveryBatchFilter(scope);
                        setDeliveryOrdersPage(1);
                      }}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                        deliveryBatchFilter === scope
                          ? 'bg-brand-solid text-white'
                          : 'text-fg-muted hover:text-fg'
                      }`}
                    >
                      {scope === 'ALL' ? 'All Queued Batches' : scope === 'TOMORROW' ? 'Tomorrow (D+1)' : 'Today Dispatch'}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setDeliveryDateFilter(yesterdayStr);
                      setDeliveryBatchFilter('DATE');
                      setSelectedDeliveryIds([]);
                      setDeliveryOrdersPage(1);
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      deliveryBatchFilter === 'DATE' && deliveryDateFilter === yesterdayStr
                        ? 'bg-brand-solid text-white'
                        : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    Yesterday
                  </button>
                  <input
                    type="date"
                    value={deliveryBatchFilter === 'DATE' ? deliveryDateFilter : ''}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      if (!nextDate) {
                        setDeliveryBatchFilter('ALL');
                        setDeliveryOrdersPage(1);
                        return;
                      }
                      setDeliveryDateFilter(nextDate);
                      setDeliveryBatchFilter('DATE');
                      setSelectedDeliveryIds([]);
                      setDeliveryOrdersPage(1);
                    }}
                    aria-label="Filter dispatch sheet by date"
                    className={`bg-surface border rounded px-2 py-0.5 text-[11px] font-mono text-fg-emphasized cursor-pointer ${
                      deliveryBatchFilter === 'DATE' ? 'border-brand-solid ring-1 ring-brand-solid/30' : 'border-border-strong'
                    }`}
                  />
                </div>

                <div className="flex items-center gap-1 bg-muted border border-border rounded-lg p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setDeliveryDpScope('ALL');
                      setDeliveryOrdersPage(1);
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      deliveryDpScope === 'ALL' ? 'bg-brand-solid text-white' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    All Dispatch Points
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeliveryDpScope('SELECTED');
                      setDeliveryOrdersPage(1);
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      deliveryDpScope === 'SELECTED' ? 'bg-brand-solid text-white' : 'text-fg-muted hover:text-fg'
                    }`}
                  >
                    {currentDepot?.code || 'Selected DP'} Only
                  </button>
                </div>

                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-2.5 text-fg-subtle" />
                  <input
                    type="text"
                    placeholder="Order # or Party..."
                    value={deliverySearch}
                    onChange={(e) => {
                      setDeliverySearch(e.target.value);
                      setDeliveryOrdersPage(1);
                    }}
                    className={`${THEME_CLASSES.input} pl-8 w-48`}
                  />
                </div>
              </div>

              {/* Bulk Paper-Sheet Delivery Action */}
              {selectedDeliveryIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 bg-success-subtle border border-success-border px-3 py-1.5 rounded-xl">
                  <span className="text-success-fg font-bold tabular-nums">
                    {selectedDeliveryIds.length} selected
                  </span>
                  <input
                    type="text"
                    placeholder="Sheet / Challan Ref #"
                    value={deliveryProofInput}
                    onChange={(e) => setDeliveryProofInput(e.target.value)}
                    className={`${THEME_CLASSES.input} !py-1 !text-[11px] w-36`}
                  />
                  <input
                    type="text"
                    placeholder="Notes (optional)"
                    value={deliveryNotesInput}
                    onChange={(e) => setDeliveryNotesInput(e.target.value)}
                    className={`${THEME_CLASSES.input} !py-1 !text-[11px] w-36`}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const res = markOrdersDelivered({
                        orderIds: selectedDeliveryIds,
                        deliveredByName: currentUser?.name || 'Billing Executive',
                        proofRef: deliveryProofInput.trim() || null,
                        notes: deliveryNotesInput || 'Confirmed via Offline Dispatch Sheet entry',
                        onRemoteConflict: (msg) => setDeliveryBanner({ type: 'error', text: msg }),
                      });
                      setDeliveryBanner({
                        type: res.success ? 'success' : 'error',
                        text: res.message,
                      });
                      if (res.success) {
                        setSelectedDeliveryIds([]);
                        setDeliveryProofInput('');
                        setDeliveryNotesInput('');
                      }
                    }}
                    className={`${THEME_CLASSES.buttonSuccess} !py-1 !text-[11px]`}
                  >
                    <CheckCircle2 size={13} /> Mark Selected Delivered
                  </button>
                </div>
              )}
            </div>

            {pendingDeliveryOrders.length === 0 ? (
              <div className="p-8 text-center bg-muted border border-dashed border-border rounded-xl text-fg-subtle text-xs">
                No Confirmed or Dispatched orders currently awaiting Delivery confirmation under the selected filters.
              </div>
            ) : (
              <div className={THEME_CLASSES.tableWrapper}>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className={`${THEME_CLASSES.tableHeadRow} text-[10px]`}>
                        <th className="py-2.5 px-3 w-8">
                          <input
                            type="checkbox"
                            disabled={actionableDeliveryOrders.length === 0}
                            checked={
                              actionableDeliveryOrders.length > 0 &&
                              actionableDeliveryOrders.every((o) => selectedDeliveryIds.includes(o.id))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedDeliveryIds(actionableDeliveryOrders.map((o) => o.id));
                              } else {
                                setSelectedDeliveryIds([]);
                              }
                            }}
                            className="rounded border-border bg-surface cursor-pointer disabled:opacity-40"
                          />
                        </th>
                        <th className="py-2.5 px-3">Order &amp; Batch Date</th>
                        <th className="py-2.5 px-3">Party / Channel</th>
                        <th className="py-2.5 px-3">Dispatch Point &amp; Source</th>
                        <th className="py-2.5 px-3 text-right">Order Value (₹)</th>
                        <th className="py-2.5 px-3 text-center">Current Stage</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border text-fg">
                      {paginatedDeliveryOrders.map((ord) => {
                        const dpId = resolveEffectiveOrderDpId(ord);
                        const dpObj = dispatchPoints.find((d) => d.id === dpId);
                        const effDate = getOrderEffectiveDispatchDate(ord);
                        const isActionable = isActionableDeliveryStage(ord) && isDeliveryAllowedForUser(ord);
                        const checked = isActionable && selectedDeliveryIds.includes(ord.id);

                        return (
                          <tr key={ord.id} className={`${THEME_CLASSES.tableRow} ${checked ? 'bg-brand-subtle/40' : ''}`}>
                            <td className="py-2.5 px-3">
                              <input
                                type="checkbox"
                                disabled={!isActionable}
                                checked={checked}
                                onChange={(e) => {
                                  if (!isActionable) return;
                                  if (e.target.checked) {
                                    setSelectedDeliveryIds((prev) => [...prev, ord.id]);
                                  } else {
                                    setSelectedDeliveryIds((prev) => prev.filter((id) => id !== ord.id));
                                  }
                                }}
                                className="rounded border-border bg-surface cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-mono font-bold text-brand-fg">{ord.order_number}</div>
                              <div className="text-[10px] text-fg-muted tabular-nums">
                                Dispatch Batch: <strong className="text-fg">{formatISTDateOnly(effDate)}</strong> • {(ord.lines || []).length} SKUs
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-fg-emphasized">{ord.retailer_name_raw}</div>
                              <div className="text-[10px] text-fg-muted">
                                {formatHumanRole(ord.channel)} • {ord.commission_agent_name || ord.order_raiser_name || 'Direct'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-fg">{dpObj?.name || 'Dispatch Point'}</div>
                              <span
                                className={`mt-0.5 ${
                                  ord.fulfillment_source === 'DEPOT_STOCK'
                                    ? THEME_CLASSES.badgeSuccess
                                    : THEME_CLASSES.badgeInfo
                                }`}
                              >
                                {ord.fulfillment_source === 'DEPOT_STOCK' ? 'Depot Stock' : 'Principal PO'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-success-fg tabular-nums">
                              {formatINR(ord.total_amount)}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <div className="flex flex-col items-center gap-1">
                                <span className={getStatusBadgeClasses(ord.status)}>
                                  {formatHumanStatus(ord.status)}
                                </span>
                                {ord.partial_inward_warning && (
                                  <span
                                    title={ord.inward_short_supply_notes || 'Principal PO arrived with short supply; review issued qty during invoicing'}
                                    className={`${THEME_CLASSES.badgePending} !text-[10px]`}
                                  >
                                    Short Inward Warning
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {isActionable ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const initialLineQty: Record<string, number> = {};
                                    (ord.lines || []).forEach((l) => {
                                      initialLineQty[l.id] = Math.max(
                                        0,
                                        Number(l.verified_quantity ?? l.quantity) || 0
                                      );
                                    });
                                    setDeliveryModalOrder(ord);
                                    setModalLineDeliveredQty(initialLineQty);
                                    setModalShortDeliveryReason('');
                                    setModalProofPhotoUrl('');
                                    setModalDeliveryError(null);
                                    setModalProofRef('');
                                    setModalDeliveredBy(currentUser?.name || 'Billing Executive');
                                    setModalCratesIssued(ord.crates_issued || 0);
                                    setModalCratesReturned(ord.crates_returned || 0);
                                    setModalNotes('');
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-700 hover:bg-emerald-800 text-white transition-colors cursor-pointer"
                                >
                                  <CheckCircle2 size={12} /> Record Delivery
                                </button>
                              ) : (
                                <span className={THEME_CLASSES.badgeSuccess}>
                                  <CheckCircle2 size={11} /> {formatHumanStatus(ord.status)}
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
                  totalItems={pendingDeliveryOrders.length}
                  currentPage={safeDeliveryPage}
                  pageSize={deliveryOrdersPageSize}
                  onPageChange={setDeliveryOrdersPage}
                  onPageSizeChange={(nextSize) => {
                    setDeliveryOrdersPageSize(nextSize);
                    setDeliveryOrdersPage(1);
                  }}
                  itemLabel="orders"
                />
              </div>
            )}
          </div>

          {/* Recently Delivered Orders (Unlocked for Invoicing) */}
          {recentlyDeliveredOrders.length > 0 && (
            <div className={`${THEME_CLASSES.card} border-success-border p-4 space-y-3`}>
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-success-fg uppercase tracking-wider flex items-center gap-2">
                  <CheckCircle2 size={14} /> Recently Marked Delivered (Ready in Billing &rarr; Ready to Invoice)
                </h4>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                {recentlyDeliveredOrders.map((ord) => {
                  const expSum = (ord.lines || []).reduce(
                    (s, l) => s + Number(l.expected_qty ?? l.verified_quantity ?? l.quantity ?? 0),
                    0
                  );
                  const delSum = (ord.lines || []).reduce(
                    (s, l) => s + Number(l.delivered_qty ?? l.issued_qty ?? l.verified_quantity ?? l.quantity ?? 0),
                    0
                  );
                  const undelQty = ord.undelivered_total_qty ?? Math.max(0, expSum - delSum);
                  const isPartial = Boolean(ord.delivery_modified) || undelQty > 0;
                  return (
                    <div
                      key={ord.id}
                      className={`p-2.5 rounded-xl border flex flex-col gap-1.5 ${
                        isPartial
                          ? 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800'
                          : 'bg-muted border-border'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-fg-emphasized truncate">{ord.order_number}</div>
                          <div className="text-[11px] text-fg-muted truncate">{ord.retailer_name_raw}</div>
                          <div className="text-[10px] text-success-fg truncate tabular-nums">
                            {formatBestISTDateTime([ord.delivered_at, ord.dispatched_at, ord.created_at, ord.order_date])}
                            {ord.delivery_proof_ref ? ` · ${ord.delivery_proof_ref}` : ''}
                          </div>
                        </div>
                        <div className="text-right font-mono font-bold text-success-fg shrink-0 tabular-nums">
                          {formatINR(ord.final_billable_amount ?? ord.total_amount)}
                        </div>
                      </div>
                      {isPartial && (
                        <div className="px-2 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800 text-[10px] space-y-0.5">
                          <div className="font-semibold">
                            Modified at Delivery (-{undelQty} units)
                          </div>
                          <div>
                            Expected {expSum} → Delivered {delSum} · By {ord.delivery_modified_by || ord.delivered_by || 'Staff'} at{' '}
                            {formatBestISTDateTime([ord.delivery_modified_at, ord.delivered_at])}
                          </div>
                          {ord.short_delivery_reason && (
                            <div>Reason: {ord.short_delivery_reason}</div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* SUB-TAB: DEPOT INVENTORY SNAPSHOT */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'SNAPSHOT' && (
        <div className="space-y-6">
          {/* DEPOT LIVE STOCK TABLE PER SKU & COMPANY */}
          <div className={`${THEME_CLASSES.card} p-4 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
              <div className="flex items-center gap-2">
                <Warehouse size={18} className="text-success-fg" />
                <h3 className="text-sm font-bold text-fg-emphasized">
                  Live Stock Breakdown at {currentDepot.name} ({currentDepot.code})
                </h3>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2 bg-muted px-2.5 py-1 rounded-xl border border-border">
                  <span className="text-[11px] text-fg-muted font-medium">Filter Company:</span>
                  <select
                    value={snapshotCompanyFilter}
                    onChange={(e) => setSnapshotCompanyFilter(e.target.value)}
                    className={`${THEME_CLASSES.select} !py-0.5 font-bold`}
                  >
                    <option value="ALL">-- All Companies --</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className={THEME_CLASSES.tableWrapper}>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className={`${THEME_CLASSES.tableHeadRow} text-[10px]`}>
                      <th className="py-2.5 px-3">Company & SKU Product</th>
                      <th className="py-2.5 px-3">SKU Code</th>
                      <th className="py-2.5 px-3 text-right">Landing Cost (₹)</th>
                      <th className="py-2.5 px-3 text-right text-success-fg">Inward Today</th>
                      <th className="py-2.5 px-3 text-right text-brand-fg">Outward Today</th>
                      <th className="py-2.5 px-3 text-right font-bold text-fg-emphasized">Available Closing Stock</th>
                      <th className="py-2.5 px-3 text-right">Valuation (₹)</th>
                      <th className="py-2.5 px-3 text-center">Status Alert</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border text-fg">
                    {(snapshotCompanyFilter === 'ALL'
                      ? skus
                      : skus.filter((s) => s.company_id === snapshotCompanyFilter)
                    ).map((s) => {
                      const comp = companies.find((c) => c.id === s.company_id);
                      const currStock = stockBalanceMap[s.id] || 0;
                      const inToday = inwardTodayMap[s.id] || 0;
                      const outToday = outwardTodayMap[s.id] || 0;
                      const valuation = currStock * s.landing_price;
                      const isLow = currStock < 50;

                      return (
                        <tr key={s.id} className={THEME_CLASSES.tableRow}>
                          <td className="py-2.5 px-3 font-semibold text-fg-emphasized">
                            {s.name}
                            <div className="text-[10px] text-fg-subtle">{comp?.name || 'Principal'}</div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-fg-muted text-[11px]">{s.code}</td>
                          <td className="py-2.5 px-3 text-right font-mono text-fg tabular-nums">{formatINR(s.landing_price)}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-success-fg tabular-nums">
                            {inToday > 0 ? `+${inToday}` : '0'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-brand-fg tabular-nums">
                            {outToday > 0 ? `-${outToday}` : '0'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-sm text-fg-emphasized tabular-nums">
                            {currStock.toLocaleString('en-IN')} units
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-success-fg tabular-nums">
                            {formatINR(valuation)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {isLow ? (
                              <span className={THEME_CLASSES.badgePending}>
                                <AlertTriangle size={10} /> Low Stock
                              </span>
                            ) : (
                              <span className={THEME_CLASSES.badgeSuccess}>
                                <CheckCircle2 size={10} /> Reconciled
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* SUB-TAB 5.2 (A): LOG INWARD STOCK (PRINCIPAL ARRIVAL) */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'INWARD' && (
        <div className="space-y-6 max-w-5xl mx-auto">
          {/* SECTION 1: INCOMING PRINCIPLE PURCHASE ORDERS (FACTORY SHIPMENTS) */}
          <div className={`${THEME_CLASSES.card} p-6 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-info-subtle text-info-fg border border-info-border">
                  <Truck size={22} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-fg-emphasized flex items-center gap-2">
                    Incoming Principal Company Shipments (POs)
                  </h3>
                </div>
              </div>
            </div>

            {purchaseOrders.filter((po) => po.status !== 'INWARDED_AT_DEPOT').length === 0 ? (
              <div className="p-6 text-center bg-muted rounded-xl border border-dashed border-border text-fg-subtle text-xs">
                No pending factory truck shipments awaiting docking. All submitted POs have been inwarded into depot stock.
              </div>
            ) : (
              <div className="space-y-3">
                {sortNewestFirst(
                  purchaseOrders.filter((po) => po.status !== 'INWARDED_AT_DEPOT')
                ).map((po) => {
                    const poComp = companies.find((c) => c.id === po.company_id);
                    return (
                    <div
                      key={po.id}
                      className="bg-muted border border-border rounded-xl p-4 flex flex-wrap items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3">
                        <CompanyLogo
                          logoUrl={poComp?.logo_url}
                          name={po.company_name}
                          code={po.company_code}
                          size="md"
                        />
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-brand-fg text-sm">{po.po_number}</span>
                            <span className="font-bold text-fg-emphasized">({po.company_name})</span>
                            <span
                              className={
                                po.status === 'DISPATCHED_BY_PRINCIPLE'
                                  ? THEME_CLASSES.badgeInfo
                                  : THEME_CLASSES.badgePending
                              }
                            >
                              {po.status === 'DISPATCHED_BY_PRINCIPLE' ? 'Factory Dispatched — Truck In-Transit' : 'Submitted to Principal'}
                            </span>
                          </div>
                          <p className="text-xs text-fg-muted tabular-nums">
                            {po.items.length} SKUs | Total Demanded: <strong className="text-warning-fg font-mono">{po.total_quantity.toLocaleString('en-IN')} pcs</strong> | Landing Value: <strong className="text-success-fg font-mono">{formatINR(po.total_amount)}</strong>
                          </p>
                        </div>
                      </div>

                      <button
                        onClick={() => {
                          const initialActuals: Record<string, number> = {};
                          (po.items || []).forEach((it: any) => {
                            initialActuals[it.sku_id] = Number(it.total_quantity ?? it.demanded_quantity) || 0;
                          });
                          setInwardingPO(po);
                          setPoDockDpId(po.depot_id || selectedDpId || dispatchPoints[0]?.id || '');
                          setPoDockChallan('');
                          setPoDockVehicle('');
                          setPoDockNotes('');
                          setPoDockVarianceReason('');
                          setPoSkuActuals(initialActuals);
                          setPoSkuReasons({});
                          setPoDockChallanPhoto('');
                          setPoDockError(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white transition-colors cursor-pointer"
                      >
                        <ArrowDownRight size={15} /> Receive &amp; Dock Factory PO
                      </button>
                    </div>
                    );
                  })}
              </div>
            )}
          </div>

          {/* SECTION 2: MANUAL MULTI-SKU INWARD ENTRY (DIRECT CHALLANS & RETURNS) */}
          {(() => {
            const companySkus = skus.filter((s) => s.company_id === inwardCompanyId);
            const selectedSkuIdSet = new Set(inwardRows.map((r) => r.skuId).filter(Boolean));
            const remainingUnselectedSkus = companySkus.filter((s) => !selectedSkuIdSet.has(s.id));
            const isPoLinked = Boolean(inwardLinkedPoId);

            const totalExpectedPcs = inwardRows.reduce((sum, r) => {
              const v = r.expectedQty.trim() === '' ? 0 : Math.max(0, Math.round(Number(r.expectedQty) || 0));
              return sum + v;
            }, 0);
            const totalActualPcs = inwardRows.reduce((sum, r) => {
              const v = r.actualQty.trim() === '' ? 0 : Math.max(0, Math.round(Number(r.actualQty) || 0));
              return sum + v;
            }, 0);
            const netVariancePcs = totalActualPcs - totalExpectedPcs;

            return (
              <div className={`${THEME_CLASSES.card} p-6 space-y-5`}>
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-border">
                  <div className="flex items-center gap-3">
                    <div className="p-3 rounded-2xl bg-success-subtle text-success-fg border border-success-border">
                      <ArrowDownRight size={22} />
                    </div>
                    <h3 className="text-base font-bold text-fg-emphasized">
                      Manual Multi-SKU Inward Entry (Direct Challans &amp; Returns)
                    </h3>
                  </div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-info-subtle border border-info-border text-info-fg text-[11px] font-semibold">
                    <MapPin size={13} className="shrink-0" />
                    <span>Target Depot: {currentDepot ? `${currentDepot.name} (${currentDepot.code})` : 'None Selected'}</span>
                  </div>
                </div>

                {inwardError && (
                  <div className="p-3 rounded-lg bg-destructive-subtle border border-destructive-border text-destructive-fg text-xs flex items-center gap-2">
                    <AlertTriangle size={14} className="shrink-0" />
                    <span>{inwardError}</span>
                  </div>
                )}

                <form onSubmit={handleInwardSubmit} className="space-y-5 text-xs">
                  {/* PO Link & Principal Company Supplier */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                        Link Submitted Principal PO (optional — auto-fills all SKUs)
                      </label>
                      <select
                        value={inwardLinkedPoId}
                        onChange={(e) => {
                          const poId = e.target.value;
                          setInwardError(null);
                          setInwardLinkedPoId(poId);
                          const matchedPo = (purchaseOrders || []).find((p) => p.id === poId);
                          if (matchedPo) {
                            setInwardCompanyId(matchedPo.company_id);
                            setInwardVehicleNo(matchedPo.vehicle_no || '');
                            setInwardChallanRef(matchedPo.transporter_lr_no || '');
                            const prefilledRows: ManualInwardRow[] = (matchedPo.items || []).map((it: any, i: number) => {
                              const submittedQty = Math.max(
                                0,
                                Math.round(Number(it.total_quantity ?? it.demanded_quantity ?? 0) || 0)
                              );
                              return {
                                rowId: `inw_po_${matchedPo.id}_${it.sku_id}_${i}`,
                                skuId: it.sku_id,
                                expectedQty: String(submittedQty),
                                actualQty: String(submittedQty),
                                varianceReason: '',
                              };
                            });
                            setInwardRows(prefilledRows);
                          } else {
                            const currCompSkus = skus.filter((s) => s.company_id === inwardCompanyId);
                            setInwardRows(
                              currCompSkus.length > 0 ? [createManualInwardRow(currCompSkus[0].id)] : []
                            );
                          }
                        }}
                        className={`${THEME_CLASSES.select} w-full p-2.5 font-medium`}
                      >
                        <option value="">No PO linked (manual ad-hoc entry)</option>
                        {sortNewestFirst(purchaseOrders.filter((po) => po.status !== 'INWARDED_AT_DEPOT')).map((po) => (
                          <option key={po.id} value={po.id}>
                            {po.po_number} · {po.company_name} ({po.items.length} SKUs · {po.total_quantity.toLocaleString('en-IN')} pcs)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                        Principal Company Supplier *
                      </label>
                      <select
                        value={inwardCompanyId}
                        onChange={(e) => {
                          const newCompId = e.target.value;
                          setInwardError(null);
                          setInwardCompanyId(newCompId);
                          setInwardLinkedPoId('');
                          const nextCompSkus = skus.filter((s) => s.company_id === newCompId);
                          setInwardRows(
                            nextCompSkus.length > 0 ? [createManualInwardRow(nextCompSkus[0].id)] : []
                          );
                        }}
                        className={`${THEME_CLASSES.select} w-full p-2.5 font-medium`}
                      >
                        {companies.length === 0 && (
                          <option value="">No companies loaded</option>
                        )}
                        {companies.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.code}){c.gstin ? ` - GST: ${c.gstin}` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {isPoLinked && (
                    <div className="p-2.5 rounded-lg bg-info-subtle border border-info-border text-info-fg text-[11px] flex items-center gap-2">
                      <AlertCircle size={14} className="shrink-0" />
                      <span>
                        Linked to a submitted Principal PO. Submitting will dock this PO through the official workflow and mark it <strong>INWARDED_AT_DEPOT</strong>.
                      </span>
                    </div>
                  )}

                  {/* Multi-SKU Line-Item Table */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-fg-muted">
                        SKU Line Items ({inwardRows.length})
                      </span>
                      <span className="text-[11px] text-fg-subtle">
                        {companySkus.length} catalog SKU{companySkus.length === 1 ? '' : 's'} available for selected company
                      </span>
                    </div>

                    {companySkus.length === 0 ? (
                      <div className="p-6 text-center rounded-xl border border-dashed border-border bg-muted text-fg-subtle text-xs">
                        No SKUs are registered for the selected Principal Company.
                      </div>
                    ) : inwardRows.length === 0 ? (
                      <div className="p-6 text-center rounded-xl border border-dashed border-border bg-muted text-fg-subtle text-xs space-y-2">
                        <div>No SKU rows added yet.</div>
                        {!isPoLinked && (
                          <button
                            type="button"
                            onClick={() => {
                              if (remainingUnselectedSkus.length > 0) {
                                setInwardRows([createManualInwardRow(remainingUnselectedSkus[0].id)]);
                              }
                            }}
                            className={THEME_CLASSES.buttonSecondary}
                          >
                            <Plus size={13} /> Add First SKU
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className={THEME_CLASSES.tableWrapper}>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className={THEME_CLASSES.tableHeadRow}>
                                <th className="py-2.5 px-3 min-w-[230px]">SKU Product</th>
                                <th className="py-2.5 px-3 text-right w-32">Expected Qty</th>
                                <th className="py-2.5 px-3 text-right w-32">Actual Counted</th>
                                <th className="py-2.5 px-3 text-center w-32">Transit Variance</th>
                                <th className="py-2.5 px-3 min-w-[190px]">Variance Reason</th>
                                <th className="py-2.5 px-2 text-center w-10"></th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border text-fg">
                              {inwardRows.map((row) => {
                                const expNum = row.expectedQty.trim() === '' ? 0 : Math.max(0, Math.round(Number(row.expectedQty) || 0));
                                const actNum = row.actualQty.trim() === '' ? 0 : Math.max(0, Math.round(Number(row.actualQty) || 0));
                                const variance = actNum - expNum;
                                const hasVariance = variance !== 0;

                                return (
                                  <tr key={row.rowId} className={THEME_CLASSES.tableRow}>
                                    <td className="py-2 px-3">
                                      <select
                                        value={row.skuId}
                                        disabled={isPoLinked}
                                        onChange={(e) => {
                                          const nextSkuId = e.target.value;
                                          setInwardError(null);
                                          setInwardRows((prev) =>
                                            prev.map((r) => (r.rowId === row.rowId ? { ...r, skuId: nextSkuId } : r))
                                          );
                                        }}
                                        className={`${THEME_CLASSES.select} w-full !py-1.5 font-medium ${
                                          isPoLinked ? 'bg-muted text-fg-muted cursor-not-allowed' : ''
                                        }`}
                                      >
                                        {companySkus.map((s) => {
                                          const takenElsewhere =
                                            s.id !== row.skuId && selectedSkuIdSet.has(s.id);
                                          return (
                                            <option key={s.id} value={s.id} disabled={takenElsewhere}>
                                              {s.name} ({s.code}){s.pack_size ? ` [${s.pack_size}]` : ''}
                                              {takenElsewhere ? ' (Already added)' : ''}
                                            </option>
                                          );
                                        })}
                                      </select>
                                    </td>
                                    <td className="py-2 px-3 text-right">
                                      <input
                                        type="number"
                                        min={0}
                                        value={row.expectedQty}
                                        placeholder="0"
                                        readOnly={isPoLinked}
                                        onChange={(e) => {
                                          if (isPoLinked) return;
                                          const val = e.target.value;
                                          if (val !== '' && Number(val) < 0) return;
                                          setInwardError(null);
                                          setInwardRows((prev) =>
                                            prev.map((r) => (r.rowId === row.rowId ? { ...r, expectedQty: val } : r))
                                          );
                                        }}
                                        className={`${THEME_CLASSES.input} w-24 text-right font-mono font-semibold tabular-nums !py-1.5 ${
                                          isPoLinked ? 'bg-muted text-fg-muted cursor-not-allowed' : ''
                                        }`}
                                      />
                                    </td>
                                    <td className="py-2 px-3 text-right">
                                      <input
                                        type="number"
                                        min={0}
                                        value={row.actualQty}
                                        placeholder="0"
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          if (val !== '' && Number(val) < 0) return;
                                          setInwardError(null);
                                          setInwardRows((prev) =>
                                            prev.map((r) => (r.rowId === row.rowId ? { ...r, actualQty: val } : r))
                                          );
                                        }}
                                        className={`${THEME_CLASSES.input} w-24 text-right font-mono font-bold tabular-nums !py-1.5 !border-success-border`}
                                      />
                                    </td>
                                    <td className="py-2 px-3 text-center whitespace-nowrap">
                                      {variance === 0 ? (
                                        <span className={`${THEME_CLASSES.badgeSuccess} tabular-nums`}>Matched</span>
                                      ) : variance < 0 ? (
                                        <span className={`${THEME_CLASSES.badgeAlert} font-mono tabular-nums`}>
                                          {variance} Short
                                        </span>
                                      ) : (
                                        <span className={`${THEME_CLASSES.badgePending} font-mono tabular-nums`}>
                                          +{variance} Excess
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2 px-3">
                                      {hasVariance ? (
                                        <input
                                          type="text"
                                          value={row.varianceReason}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            setInwardError(null);
                                            setInwardRows((prev) =>
                                              prev.map((r) => (r.rowId === row.rowId ? { ...r, varianceReason: val } : r))
                                            );
                                          }}
                                          placeholder="Required: short/damage/excess reason"
                                          className={`${THEME_CLASSES.input} w-full !py-1.5 ${
                                            !row.varianceReason.trim() ? '!border-warning-border' : ''
                                          }`}
                                          required
                                        />
                                      ) : (
                                        <span className="text-[11px] text-fg-subtle">No variance</span>
                                      )}
                                    </td>
                                    <td className="py-2 px-2 text-center">
                                      {!isPoLinked && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setInwardError(null);
                                            setInwardRows((prev) => prev.filter((r) => r.rowId !== row.rowId));
                                          }}
                                          className="p-1.5 rounded-md text-fg-subtle hover:text-destructive-fg hover:bg-destructive-subtle transition-colors cursor-pointer"
                                          title="Remove SKU row"
                                          aria-label="Remove SKU row"
                                        >
                                          <Trash2 size={14} />
                                        </button>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {!isPoLinked && companySkus.length > 0 && (
                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          disabled={remainingUnselectedSkus.length === 0}
                          onClick={() => {
                            if (remainingUnselectedSkus.length === 0) return;
                            setInwardError(null);
                            setInwardRows((prev) => [
                              ...prev,
                              createManualInwardRow(remainingUnselectedSkus[0].id),
                            ]);
                          }}
                          className={`${THEME_CLASSES.buttonSecondary} gap-1.5`}
                        >
                          <Plus size={14} /> Add Another SKU
                        </button>
                        {remainingUnselectedSkus.length === 0 && (
                          <span className="text-[11px] text-fg-subtle">
                            All catalog SKUs for this company are already added.
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Document & Proof Metadata Bar */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2 border-t border-border">
                    <div>
                      <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                        Challan / Invoice Ref No. {!isPoLinked && '*'}
                      </label>
                      <input
                        type="text"
                        placeholder="e.g., CH-2026-0412"
                        value={inwardChallanRef}
                        onChange={(e) => {
                          setInwardError(null);
                          setInwardChallanRef(e.target.value);
                        }}
                        className={`${THEME_CLASSES.input} w-full p-2.5 font-mono`}
                        required={!isPoLinked}
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                        Vehicle Number
                      </label>
                      <input
                        type="text"
                        placeholder="e.g., DL-01-AB-1234"
                        value={inwardVehicleNo}
                        onChange={(e) => setInwardVehicleNo(e.target.value)}
                        className={`${THEME_CLASSES.input} w-full p-2.5 font-mono`}
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                        Challan / Seal Photo (Optional)
                      </label>
                      <label className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-muted border border-border-strong text-fg-muted hover:text-fg-emphasized cursor-pointer transition-colors">
                        <Upload size={14} className="shrink-0" />
                        <span className="truncate">
                          {inwardChallanPhoto
                            ? 'Challan photo attached (click to replace)'
                            : 'Upload challan / seal photo'}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = () => {
                              if (typeof reader.result === 'string') setInwardChallanPhoto(reader.result);
                            };
                            reader.readAsDataURL(file);
                          }}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                      Notes / Dock Inspection Remarks (Optional)
                    </label>
                    <textarea
                      rows={2}
                      value={inwardNotes}
                      onChange={(e) => setInwardNotes(e.target.value)}
                      placeholder="Note any damaged outer cartons, seal verification, or return references..."
                      className={`${THEME_CLASSES.input} w-full p-2.5`}
                    />
                  </div>

                  {/* Live Batch Summary Footer & Submit CTA */}
                  <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                      <div>
                        <span className="text-fg-subtle">SKUs: </span>
                        <strong className="font-mono text-fg-emphasized">{inwardRows.length}</strong>
                      </div>
                      <div>
                        <span className="text-fg-subtle">Expected: </span>
                        <strong className="font-mono text-fg-emphasized">
                          {totalExpectedPcs.toLocaleString('en-IN')} pcs
                        </strong>
                      </div>
                      <div>
                        <span className="text-fg-subtle">Actual: </span>
                        <strong className="font-mono text-success-fg">
                          {totalActualPcs.toLocaleString('en-IN')} pcs
                        </strong>
                      </div>
                      <div>
                        <span className="text-fg-subtle">Net Variance: </span>
                        <strong
                          className={`font-mono ${
                            netVariancePcs < 0
                              ? 'text-destructive-fg'
                              : netVariancePcs > 0
                              ? 'text-warning-fg'
                              : 'text-success-fg'
                          }`}
                        >
                          {netVariancePcs > 0 ? `+${netVariancePcs}` : netVariancePcs} pcs
                        </strong>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setActiveSubTab('SNAPSHOT')}
                        className={THEME_CLASSES.buttonSecondary}
                      >
                        Cancel
                      </button>
                      {isOrderPuncher ? (
                        <span className={THEME_CLASSES.badgeInfo}>
                          <Lock size={12} /> Stage 3 PO-Only — Depot Stock Read-Only
                        </span>
                      ) : (
                        <button
                          type="submit"
                          className={THEME_CLASSES.buttonSuccess}
                        >
                          <CheckCircle2 size={16} /> Submit &amp; Inward All SKUs
                        </button>
                      )}
                    </div>
                  </div>
                </form>
              </div>
            );
          })()}
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* SUB-TAB 5.2 (B): LOG OUTWARD ALLOCATION & PROOF */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'OUTWARD' && (
        <div className={`${THEME_CLASSES.card} p-6 space-y-6 max-w-4xl mx-auto`}>
          <div className="flex items-center gap-3 pb-4 border-b border-border">
            <div className="p-3 rounded-2xl bg-brand-subtle text-brand-fg border border-brand-border">
              <ArrowUpRight size={22} />
            </div>
            <h3 className="text-base font-bold text-fg-emphasized">
              Log Outward Stock Allocation to Recipients
            </h3>
          </div>

          <form onSubmit={handleOutwardSubmit} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                  Recipient Category / Type
                </label>
                <select
                  value={outwardRecipientType}
                  onChange={(e) => setOutwardRecipientType(e.target.value as RecipientType)}
                  className={`${THEME_CLASSES.select} w-full p-2.5 font-bold`}
                >
                  <option value="COMMISSION_AGENT">Commission Agent (GT Route Loading)</option>
                  <option value="SUB_DISTRIBUTOR">Sub-distributor / Wholesale Hub</option>
                  <option value="INSTITUTION">Institutional Direct Buyer</option>
                  <option value="FIELD_SALES_REP">Field Sales Executive (Spot / Sampling)</option>
                  <option value="DELIVERY_VAN">Delivery Van Team</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                  Select Specific Recipient
                </label>
                <select
                  value={outwardRecipientId}
                  onChange={(e) => {
                    setOutwardRecipientId(e.target.value);
                    const ret = retailers.find((r) => r.id === e.target.value);
                    if (ret) setOutwardRecipientCustomName(ret.name);
                  }}
                  className={`${THEME_CLASSES.select} w-full p-2.5 font-medium`}
                >
                  <option value="">Custom / Walk-in Recipient</option>
                  {retailers.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.beat_name})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!outwardRecipientId && (
              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                  Recipient Name / Agent Name
                </label>
                <input
                  type="text"
                  value={outwardRecipientCustomName}
                  onChange={(e) => setOutwardRecipientCustomName(e.target.value)}
                  placeholder="Enter recipient or agent name"
                  className={`${THEME_CLASSES.input} w-full p-2.5 font-medium`}
                  required
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                  Principal Company
                </label>
                <select
                  value={outwardCompanyId}
                  onChange={(e) => {
                    const newCompId = e.target.value;
                    setOutwardCompanyId(newCompId);
                    const compSkus = skus.filter((s) => s.company_id === newCompId);
                    if (compSkus.length > 0) {
                      setOutwardSkuId(compSkus[0].id);
                    }
                  }}
                  className={`${THEME_CLASSES.select} w-full p-2.5`}
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                  SKU Product to Issue
                </label>
                <select
                  value={outwardSkuId}
                  onChange={(e) => setOutwardSkuId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full p-2.5`}
                >
                  {skus
                    .filter((s) => !outwardCompanyId || s.company_id === outwardCompanyId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} [Depot Bal: {stockBalanceMap[s.id] || 0} units]
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-brand-fg mb-1 font-semibold">
                  Outward Quantity (Cartons / Units)
                </label>
                <input
                  type="number"
                  min={1}
                  value={outwardQty === 0 ? '' : outwardQty}
                  placeholder="Enter outward qty"
                  onChange={(e) => setOutwardQty(Math.max(0, Number(e.target.value) || 0))}
                  className={`${THEME_CLASSES.input} w-full p-2.5 !border-brand-border font-mono font-bold text-sm tabular-nums`}
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                  Gate Pass / Transfer Note #
                </label>
                <input
                  type="text"
                  value={outwardRefDocId}
                  placeholder="Enter gate pass or note #"
                  onChange={(e) => setOutwardRefDocId(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full p-2.5 font-mono`}
                  required
                />
              </div>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                  Delivery Van / Route Vehicle #
                </label>
                <input
                  type="text"
                  value={outwardVehicleNo}
                  placeholder="Enter vehicle registration #"
                  onChange={(e) => setOutwardVehicleNo(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full p-2.5 font-mono`}
                />
              </div>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                  Link Originating Order # (Optional)
                </label>
                <select
                  value={outwardLinkedOrderId}
                  onChange={(e) => setOutwardLinkedOrderId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full p-2.5 font-mono`}
                >
                  <option value="">-- Direct Stock Issue (No Order) --</option>
                  {deliveryBaseOrders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.order_number} ({o.retailer_name_raw})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                Allocation Notes
              </label>
              <textarea
                rows={2}
                value={outwardNotes}
                onChange={(e) => setOutwardNotes(e.target.value)}
                placeholder="Mention route name, agent instructions..."
                className={`${THEME_CLASSES.input} w-full p-2.5`}
              />
            </div>

            <div className="pt-3 border-t border-border flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setActiveSubTab('SNAPSHOT')}
                className={THEME_CLASSES.buttonSecondary}
              >
                Cancel
              </button>
              {isOrderPuncher ? (
                <span className={THEME_CLASSES.badgeInfo}>
                  <Lock size={12} /> Stage 3 PO-Only — Depot Stock Read-Only
                </span>
              ) : (
                <button
                  type="submit"
                  className={THEME_CLASSES.buttonPrimary}
                >
                  <Send size={16} /> Confirm Outward
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* SUB-TAB 5.3: MOVEMENT HISTORY & AUDIT TRAIL */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'HISTORY' && (
        <div className="space-y-4">
          {/* History Controls Bar */}
          <div className={`${THEME_CLASSES.card} p-3 flex flex-wrap items-center justify-between gap-3 text-xs`}>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-1.5">
                <Filter size={14} className="text-fg-muted" />
                <span className="text-fg-muted font-medium">Type:</span>
                <select
                  value={historyFilterType}
                  onChange={(e) => setHistoryFilterType(e.target.value)}
                  className={THEME_CLASSES.select}
                >
                  <option value="ALL">All Movements (Inward & Outward)</option>
                  <option value="INWARD">INWARD (From Principal)</option>
                  <option value="INWARD_CORRECTION">INWARD CORRECTION (Approved Typo Fix)</option>
                  <option value="DISPATCH_OUT">DISPATCH OUT (Allocations)</option>
                  <option value="DISPATCH_CORRECTION">DISPATCH CORRECTION (Approved Typo Fix)</option>
                  <option value="CLOSING_TRANSFER_IN">CLOSING TRANSFER IN (+ Hub Receipt)</option>
                  <option value="CLOSING_TRANSFER_OUT">CLOSING TRANSFER OUT (- Spoke Transfer)</option>
                  <option value="RETURN">RETURN (+ Store Return)</option>
                  <option value="ADJUSTMENT_DAMAGE">ADJUSTMENT DAMAGE (- Shrinkage)</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-fg-muted font-medium">Company:</span>
                <select
                  value={historyFilterCompany}
                  onChange={(e) => setHistoryFilterCompany(e.target.value)}
                  className={THEME_CLASSES.select}
                >
                  <option value="ALL">All Companies</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-fg-muted font-medium">Proof Status:</span>
                <select
                  value={historyFilterAck}
                  onChange={(e) => setHistoryFilterAck(e.target.value)}
                  className={`${THEME_CLASSES.select} font-semibold`}
                >
                  <option value="ALL">All Proof Statuses</option>
                  <option value="RECEIVED">RECEIVED (Acknowledged)</option>
                  <option value="PENDING">PENDING (Proof Required)</option>
                  <option value="DISPUTED">DISPUTED (Flagged)</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => setHistoryVariancesOnly((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  historyVariancesOnly
                    ? 'bg-amber-50 border-amber-300 text-amber-900 dark:bg-amber-950/40 dark:border-amber-700 dark:text-amber-100'
                    : 'bg-surface border-border text-fg-muted hover:text-fg-emphasized hover:bg-muted'
                }`}
              >
                <AlertTriangle size={12} />
                Variances &amp; Adjustments Only
              </button>
            </div>

            <div className="relative w-full sm:w-64">
              <Search size={14} className="absolute left-2.5 top-2.5 text-fg-subtle" />
              <input
                type="text"
                placeholder="Search ref #, vehicle, recipient..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`${THEME_CLASSES.input} w-full pl-8`}
              />
            </div>
          </div>

          {/* Movement History Table (Grouped by Document / Reference) */}
          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={`${THEME_CLASSES.tableHeadRow} text-[10px]`}>
                    <th className="py-3 px-4">Ref # &amp; Timestamp (IST)</th>
                    <th className="py-3 px-4">Movement Type</th>
                    <th className="py-3 px-4">Party / Source &amp; Role</th>
                    <th className="py-3 px-4 text-right">SKUs &amp; Units</th>
                    <th className="py-3 px-4">Variance</th>
                    <th className="py-3 px-4">Ack Status</th>
                    <th className="py-3 px-4 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-fg">
                  {groupedHistory.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-fg-subtle">
                        No stock ledger documents found for this filter.
                      </td>
                    </tr>
                  ) : (
                    groupedHistory.map((grp) => {
                      const isExpanded = Boolean(expandedDocKeys[grp.key]);
                      const primary = grp.entries[0];
                      const isInward = grp.totalSignedDelta >= 0;
                      const skuCount = grp.skuIds.size;
                      const hasDispute = grp.entries.some((e) => e.ack_status === 'DISPUTED');
                      const hasPendingAck = grp.entries.some((e) => e.ack_status === 'PENDING');
                      const groupAckStatus: AckStatus = hasDispute
                        ? 'DISPUTED'
                        : hasPendingAck
                        ? 'PENDING'
                        : 'RECEIVED';
                      const hasVariance =
                        grp.totalShort > 0 ||
                        grp.totalExcess > 0 ||
                        grp.hasCorrection ||
                        Boolean(grp.linkedOrder?.delivery_modified);
                      const companyLabel =
                        grp.companyNames.size === 0
                          ? 'Depot Inventory'
                          : grp.companyNames.size === 1
                          ? Array.from(grp.companyNames)[0]
                          : `${grp.companyNames.size} Companies`;
                      const adjustedLabel = (() => {
                        const parts: string[] = [];
                        if (grp.totalShort > 0) parts.push(`-${grp.totalShort}`);
                        if (grp.totalExcess > 0) parts.push(`+${grp.totalExcess}`);
                        return parts.length > 0
                          ? `Adjusted (${parts.join(' / ')})`
                          : 'Adjusted';
                      })();

                      return (
                        <React.Fragment key={grp.key}>
                          <tr
                            onClick={() => toggleDocExpanded(grp.key)}
                            className={`${THEME_CLASSES.tableRow} cursor-pointer ${
                              hasDispute
                                ? 'bg-destructive-subtle/40'
                                : hasVariance
                                ? 'bg-amber-50/35 dark:bg-amber-950/10'
                                : ''
                            }`}
                          >
                            <td className="py-3 px-4 font-mono font-bold text-fg-emphasized">
                              <div className="flex items-center gap-1.5">
                                {isExpanded ? (
                                  <ChevronDown size={14} className="text-fg-muted shrink-0" />
                                ) : (
                                  <ChevronRight size={14} className="text-fg-muted shrink-0" />
                                )}
                                <span>{grp.refId}</span>
                              </div>
                              <div className="text-[10px] text-fg-subtle font-sans tabular-nums pl-5">
                                {formatISTDateTime(grp.timestamp)}
                              </div>
                            </td>

                            <td className="py-3 px-4">
                              <span
                                className={
                                  isInward
                                    ? THEME_CLASSES.badgeSuccess
                                    : THEME_CLASSES.badgeBrand
                                }
                              >
                                {isInward ? <ArrowDownRight size={12} /> : <ArrowUpRight size={12} />}
                                {formatHumanStatus(grp.entryType)}
                              </span>
                            </td>

                            <td className="py-3 px-4 font-medium text-fg">
                              <div className="font-semibold text-fg-emphasized">
                                {primary?.recipient_name ||
                                  grp.linkedOrder?.retailer_name_raw ||
                                  'Principal Factory'}
                              </div>
                              <div className="text-[10px] text-fg-subtle uppercase">
                                {primary?.recipient_type
                                  ? formatHumanRole(primary.recipient_type)
                                  : companyLabel}
                                {primary?.vehicle_number ? ` · ${primary.vehicle_number}` : ''}
                              </div>
                            </td>

                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              <div
                                className={`font-bold text-xs ${
                                  isInward ? 'text-success-fg' : 'text-brand-fg'
                                }`}
                              >
                                {skuCount} {skuCount === 1 ? 'SKU' : 'SKUs'} &middot;{' '}
                                {grp.totalSignedDelta >= 0
                                  ? `+${grp.totalSignedDelta}`
                                  : grp.totalSignedDelta}{' '}
                                units
                              </div>
                              <div className="text-[10px] text-fg-subtle font-sans">
                                {companyLabel}
                              </div>
                            </td>

                            <td className="py-3 px-4">
                              {hasVariance ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800 whitespace-nowrap">
                                  <AlertTriangle size={11} />
                                  {adjustedLabel}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800 whitespace-nowrap">
                                  <CheckCircle2 size={11} />
                                  Matched
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-4">
                              <span
                                className={`${
                                  groupAckStatus === 'RECEIVED'
                                    ? THEME_CLASSES.badgeSuccess
                                    : groupAckStatus === 'DISPUTED'
                                    ? THEME_CLASSES.badgeAlert
                                    : THEME_CLASSES.badgePending
                                } w-max`}
                              >
                                {groupAckStatus}
                              </span>
                            </td>

                            <td className="py-3 px-4 text-right">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleDocExpanded(grp.key);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-surface text-fg-muted hover:text-fg-emphasized hover:bg-muted text-[10px] font-bold cursor-pointer"
                              >
                                {isExpanded ? 'Collapse' : 'Expand'}
                                {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                              </button>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-muted/35">
                              <td colSpan={7} className="p-3 sm:px-6 sm:py-3">
                                <div className="border border-border rounded-xl overflow-hidden bg-surface">
                                  <table className="w-full text-left border-collapse text-[11px]">
                                    <thead>
                                      <tr className="bg-muted border-b border-border text-[10px] uppercase tracking-wider text-fg-subtle font-bold">
                                        <th className="py-2 px-3">SKU</th>
                                        <th className="py-2 px-3 text-right">Expected / Ordered</th>
                                        <th className="py-2 px-3 text-right">Actual / Delivered</th>
                                        <th className="py-2 px-3 text-right">Variance</th>
                                        <th className="py-2 px-3">Modified By</th>
                                        <th className="py-2 px-3">Reason</th>
                                        <th className="py-2 px-3 text-right">Actions</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-border text-fg">
                                      {grp.entries.map((st) => {
                                        const sku = skus.find((s) => s.id === st.sku_id);
                                        const comp = companies.find(
                                          (c) => c.id === (st.company_id || sku?.company_id)
                                        );
                                        const actualQty = Number(st.quantity) || 0;
                                        const expectedQty =
                                          st.expected_quantity !== undefined &&
                                          st.expected_quantity !== null
                                            ? Number(st.expected_quantity)
                                            : actualQty;
                                        const varianceQty =
                                          st.variance_quantity !== undefined &&
                                          st.variance_quantity !== null
                                            ? Number(st.variance_quantity)
                                            : actualQty - expectedQty;
                                        const modifiedBy =
                                          st.dispatcher_name ||
                                          grp.linkedOrder?.delivery_modified_by ||
                                          'Depot Staff';
                                        const reasonText =
                                          st.dispute_reason ||
                                          st.variance_reason ||
                                          (varianceQty !== 0
                                            ? st.notes || 'Quantity variance logged'
                                            : 'Matched document');

                                        return (
                                          <tr
                                            key={st.id}
                                            className={
                                              st.ack_status === 'DISPUTED'
                                                ? 'bg-destructive-subtle/30'
                                                : varianceQty !== 0
                                                ? 'bg-amber-50/30 dark:bg-amber-950/10'
                                                : ''
                                            }
                                          >
                                            <td className="py-2 px-3">
                                              <div className="font-semibold text-fg-emphasized">
                                                {sku?.name || 'FMCG Product'}
                                              </div>
                                              <div className="text-[10px] text-fg-subtle font-mono">
                                                {sku?.code || st.sku_id}
                                                {comp?.name ? ` · ${comp.name}` : ''}
                                              </div>
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums text-fg-muted">
                                              {expectedQty}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-fg-emphasized">
                                              {actualQty}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums font-bold">
                                              {varianceQty === 0 ? (
                                                <span className="text-emerald-700 dark:text-emerald-300">
                                                  0
                                                </span>
                                              ) : varianceQty > 0 ? (
                                                <span className="text-sky-700 dark:text-sky-300">
                                                  +{varianceQty}
                                                </span>
                                              ) : (
                                                <span className="text-amber-700 dark:text-amber-300">
                                                  {varianceQty}
                                                </span>
                                              )}
                                            </td>
                                            <td className="py-2 px-3 text-fg-muted">
                                              {modifiedBy}
                                            </td>
                                            <td className="py-2 px-3 text-fg-muted max-w-[220px]">
                                              <div className="truncate" title={reasonText}>
                                                {reasonText}
                                              </div>
                                            </td>
                                            <td className="py-2 px-3 text-right space-x-1 whitespace-nowrap">
                                              {(!isBillingScoped || doesLedgerEntryBelongToBE(st)) ? (
                                                <>
                                                  {st.entry_type === 'DISPATCH_OUT' &&
                                                    st.ack_status === 'PENDING' && (
                                                      <button
                                                        type="button"
                                                        onClick={() => {
                                                          setSelectedEntryForAckModal(st);
                                                          setReceiverNameInput(st.recipient_name || '');
                                                        }}
                                                        className={`${THEME_CLASSES.buttonPrimary} !px-2 !py-1 !text-[10px]`}
                                                      >
                                                        Capture Proof
                                                      </button>
                                                    )}
                                                  {st.ack_status !== 'DISPUTED' && (
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        setDisputingEntry(st);
                                                        setDisputeReasonText('');
                                                      }}
                                                      className={`${THEME_CLASSES.buttonDestructiveSubtle} !px-2 !py-1 !text-[10px]`}
                                                    >
                                                      Flag Dispute
                                                    </button>
                                                  )}
                                                </>
                                              ) : (
                                                <span className={THEME_CLASSES.badgeNeutral}>Other Desk</span>
                                              )}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* SUB-TAB 5.4: RETURNABLE ASSETS (CRATE TRACKING & LEAKAGE)     */}
      {/* ------------------------------------------------------------- */}
      {activeSubTab === 'CRATES' && (
        <CrateTrackingSection selectedDpId={selectedDpId} />
      )}

      {/* ============================================================= */}
      {/* MODAL: OUTWARD OVER-STOCK CONFIRMATION */}
      {/* ============================================================= */}
      {pendingOutwardConfirm && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-md p-6 space-y-4`}>
            <div className="flex items-center justify-between pb-2 border-b border-border">
              <h3 className="text-sm font-bold text-warning-fg flex items-center gap-2">
                <AlertTriangle size={16} /> Outward Quantity Exceeds Depot Stock
              </h3>
              <button
                type="button"
                onClick={() => setPendingOutwardConfirm(null)}
                className="text-fg-muted hover:text-fg-emphasized font-bold text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>
            <p className="text-xs text-fg-muted tabular-nums">
              Outward quantity (<strong className="text-fg-emphasized">{pendingOutwardConfirm.qty}</strong>) exceeds available depot stock (<strong className="text-fg-emphasized">{pendingOutwardConfirm.available}</strong>). Proceed with stock allocation?
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                onClick={() => setPendingOutwardConfirm(null)}
                className={THEME_CLASSES.buttonSecondary}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const pending = pendingOutwardConfirm;
                  setPendingOutwardConfirm(null);
                  commitOutwardEntry(pending.effectiveSkuId, pending.recipientName);
                }}
                className={THEME_CLASSES.buttonPrimary}
              >
                Proceed Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* MODAL 1: CAPTURE RECEIVER ACKNOWLEDGMENT PROOF */}
      {/* ============================================================= */}
      {selectedEntryForAckModal && (
        <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-lg p-6 space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <span className="text-[10px] font-mono text-success-fg uppercase font-bold">
                  Stock Handoff Proof
                </span>
                <h3 className="text-base font-bold text-fg-emphasized flex items-center gap-2">
                  <UserCheck size={18} className="text-success-fg" /> Receiver Proof of Stock Acceptance
                </h3>
              </div>
              <button
                onClick={() => setSelectedEntryForAckModal(null)}
                className="text-fg-muted hover:text-fg-emphasized font-bold text-xs cursor-pointer"
              >
                ✕ Close
              </button>
            </div>

            <div className="bg-muted p-3 rounded-xl border border-border text-xs space-y-1 tabular-nums">
              <div className="flex justify-between text-fg-muted">
                <span>Ref / Gate Pass #:</span>
                <span className="font-mono font-bold text-fg-emphasized">{selectedEntryForAckModal.reference_doc_id}</span>
              </div>
              <div className="flex justify-between text-fg-muted">
                <span>Recipient:</span>
                <span className="font-bold text-success-fg">{selectedEntryForAckModal.recipient_name}</span>
              </div>
              <div className="flex justify-between text-fg-muted">
                <span>Allocated Quantity:</span>
                <span className="font-mono font-bold text-brand-fg">{selectedEntryForAckModal.quantity} units</span>
              </div>
            </div>

            {/* Select Ack Mode */}
            <div className="flex items-center gap-2 bg-muted p-1.5 rounded-xl border border-border text-xs">
              <button
                type="button"
                onClick={() => setAckModalMode('SIGNATURE')}
                className={`flex-1 py-1.5 rounded-lg font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                  ackModalMode === 'SIGNATURE' ? 'bg-brand-solid text-white' : 'text-fg-muted hover:text-fg'
                }`}
              >
                <PenTool size={14} /> Screen Signature
              </button>
              <button
                type="button"
                onClick={() => setAckModalMode('PHOTO')}
                className={`flex-1 py-1.5 rounded-lg font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                  ackModalMode === 'PHOTO' ? 'bg-brand-solid text-white' : 'text-fg-muted hover:text-fg'
                }`}
              >
                <Camera size={14} /> Paper Slip Photo
              </button>
            </div>

            <form onSubmit={handleSaveAck} className="space-y-4 text-xs">
              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-medium">Name of Person Accepting Stock</label>
                <input
                  type="text"
                  value={receiverNameInput}
                  onChange={(e) => setReceiverNameInput(e.target.value)}
                  placeholder="Enter receiver name or authorized rep"
                  className={`${THEME_CLASSES.input} w-full`}
                  required
                />
              </div>

              {/* MODE A: DIGITAL SIGNATURE */}
              {ackModalMode === 'SIGNATURE' && (
                <div className="space-y-2">
                  <label className="block text-[11px] text-fg-muted font-medium">
                    Sign on Screen below (Receiver Signature)
                  </label>
                  <div className="bg-muted border border-border rounded-xl p-4 text-center">
                    <div
                      onClick={() => setSignatureDataUrl('SIG_SVG_ACCEPTED_BY_RECEIVER')}
                      className={`h-24 border-2 border-dashed rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                        signatureDataUrl ? 'border-success-border bg-success-subtle' : 'border-border hover:border-brand-border'
                      }`}
                    >
                      {signatureDataUrl ? (
                        <div className="text-success-fg font-mono font-bold flex items-center gap-2">
                          <CheckCircle2 size={18} /> Digital Signature Captured & Timestamped
                        </div>
                      ) : (
                        <div className="text-fg-subtle flex flex-col items-center gap-1">
                          <PenTool size={20} />
                          <span>Click or touch here to record receiver signature</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* MODE C: PAPER SLIP PHOTO */}
              {ackModalMode === 'PHOTO' && (
                <div className="space-y-2">
                  <label className="block text-[11px] text-fg-muted font-medium">
                    Signed Paper Slip Reference / Photo Attachment
                  </label>
                  <input
                    type="text"
                    value={paperPhotoInput}
                    onChange={(e) => setPaperPhotoInput(e.target.value)}
                    placeholder="e.g. Signed_Challan_Slip_8819.jpg"
                    className={`${THEME_CLASSES.input} w-full font-mono`}
                  />
                  <div className="p-3 bg-muted rounded-xl border border-border text-center text-fg-muted flex flex-col items-center gap-1">
                    <Camera size={18} className="text-brand-fg" />
                    <span>Camera capture active on mobile device.</span>
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-border flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedEntryForAckModal(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={THEME_CLASSES.buttonSuccess}
                >
                  <CheckCircle2 size={16} /> Confirm Receiver Acknowledgment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* MODAL 2: FLAG DISPUTE */}
      {/* ============================================================= */}
      {disputingEntry && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-md p-6 space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h3 className="text-base font-bold text-destructive-fg flex items-center gap-2">
                <AlertTriangle size={18} /> Flag Movement Dispute
              </h3>
              <button onClick={() => setDisputingEntry(null)} className="text-fg-muted hover:text-fg-emphasized font-bold text-xs cursor-pointer">
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmDispute} className="space-y-4 text-xs">
              <div>
                <label className="block text-fg-muted mb-1">Reason for Dispute / Shortage Complaint</label>
                <textarea
                  rows={3}
                  value={disputeReasonText}
                  onChange={(e) => setDisputeReasonText(e.target.value)}
                  placeholder="Describe quantity mismatch, damaged carton, or receiver refusal..."
                  className={`${THEME_CLASSES.input} w-full p-2.5`}
                  required
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setDisputingEntry(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={THEME_CLASSES.buttonDestructiveSolid}
                >
                  Confirm Dispute
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* MODAL 3: INWARD PRINCIPLE PURCHASE ORDER AT DOCK */}
      {/* ============================================================= */}
      {inwardingPO && (() => {
        const receivingDp = dispatchPoints.find((dp) => dp.id === poDockDpId) || currentDepot;
        const poItems = inwardingPO.items || [];
        const totalExpected = poItems.reduce((s: number, it: any) => s + (Number(it.total_quantity ?? it.demanded_quantity) || 0), 0);
        const totalActual = poItems.reduce((s: number, it: any) => {
          const exp = Number(it.total_quantity ?? it.demanded_quantity) || 0;
          const act = poSkuActuals[it.sku_id] !== undefined ? poSkuActuals[it.sku_id] : exp;
          return s + Math.max(0, Number(act) || 0);
        }, 0);
        const hasAnyVariance = poItems.some((it: any) => {
          const exp = Number(it.total_quantity ?? it.demanded_quantity) || 0;
          const act = poSkuActuals[it.sku_id] !== undefined ? poSkuActuals[it.sku_id] : exp;
          return Math.round(Number(act) || 0) !== exp;
        });

        return (
          <div className={THEME_CLASSES.modalBackdrop}>
            <div className={`${THEME_CLASSES.modalPanel} border-border-strong max-w-3xl max-h-[90vh] overflow-y-auto p-6 space-y-5`}>
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <div className="flex items-center gap-3">
                  <CompanyLogo
                    logoUrl={companies.find((c) => c.id === inwardingPO.company_id)?.logo_url}
                    name={inwardingPO.company_name}
                    code={inwardingPO.company_code}
                    size="md"
                  />
                  <div>
                    <h3 className="text-base font-bold text-fg-emphasized flex items-center gap-2">
                      Dock Inward Factory Shipment — {inwardingPO.po_number}
                    </h3>
                    <p className="text-xs text-fg-muted mt-0.5">
                      Principal Supplier: <strong className="text-fg-emphasized">{inwardingPO.company_name}</strong> · Receiving Location:{' '}
                      <strong className="text-fg-emphasized">{receivingDp?.name || 'Select Dispatch Point'}</strong>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInwardingPO(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  ✕
                </button>
              </div>

              {poDockError && (
                <div className="p-3 rounded-lg bg-destructive-subtle border border-destructive-border text-destructive-fg text-xs flex items-center gap-2">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>{poDockError}</span>
                </div>
              )}

              {/* Receiving Dispatch Point Selector */}
              <div className="p-3 rounded-xl bg-muted border border-border flex flex-wrap items-center justify-between gap-3 text-xs">
                <label className="font-semibold text-fg-emphasized flex items-center gap-1.5">
                  <MapPin size={14} className="text-brand-fg" /> Receiving Dispatch Point
                </label>
                <select
                  value={poDockDpId}
                  onChange={(e) => setPoDockDpId(e.target.value)}
                  className={`${THEME_CLASSES.select} font-semibold min-w-[220px]`}
                >
                  {dispatchPoints.map((dp) => (
                    <option key={dp.id} value={dp.id}>
                      {dp.name} ({dp.code})
                    </option>
                  ))}
                </select>
              </div>

              {/* SKU Breakdown Table with Editable Actual Received Qty & Live Variance */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-fg">
                  Factory Consignment Line Items ({poItems.length} SKUs) — Verify Actual Received Qty:
                </div>
                <div className={THEME_CLASSES.tableWrapper}>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className={THEME_CLASSES.tableHeadRow}>
                          <th className="py-2.5 px-3">SKU</th>
                          <th className="py-2.5 px-3 text-right">Expected</th>
                          <th className="py-2.5 px-3 text-right w-28">Actual Recv</th>
                          <th className="py-2.5 px-3 text-center">Variance</th>
                          <th className="py-2.5 px-3 text-right">Landing Rate</th>
                          <th className="py-2.5 px-3 text-right">Line Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border text-fg">
                        {poItems.map((it: any, idx: number) => {
                          const expected = Number(it.total_quantity ?? it.demanded_quantity) || 0;
                          const actual =
                            poSkuActuals[it.sku_id] !== undefined
                              ? Math.max(0, Math.round(Number(poSkuActuals[it.sku_id]) || 0))
                              : expected;
                          const variance = actual - expected;
                          const rate = Number(it.master_landing_price ?? it.purchase_price) || 0;
                          return (
                            <tr key={idx} className={`${THEME_CLASSES.tableRow} text-[11px]`}>
                              <td className="py-2 px-3">
                                <div className="font-semibold text-fg-emphasized">{it.sku_name}</div>
                                <div className="font-mono text-[10px] text-brand-fg">{it.sku_code}</div>
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-semibold text-fg-muted tabular-nums">
                                {expected.toLocaleString('en-IN')} pcs
                              </td>
                              <td className="py-2 px-3 text-right">
                                <input
                                  type="number"
                                  min={0}
                                  value={actual}
                                  onChange={(e) => {
                                    const nextVal = Math.max(0, Math.round(Number(e.target.value) || 0));
                                    setPoSkuActuals((prev) => ({ ...prev, [it.sku_id]: nextVal }));
                                  }}
                                  className={`${THEME_CLASSES.input} w-24 text-right font-mono font-bold tabular-nums !py-1`}
                                />
                              </td>
                              <td className="py-2 px-3 text-center whitespace-nowrap">
                                {variance === 0 ? (
                                  <span className={THEME_CLASSES.badgeSuccess}>Matched</span>
                                ) : variance < 0 ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800 tabular-nums">
                                    {variance} Short
                                  </span>
                                ) : (
                                  <span className={THEME_CLASSES.badgeInfo}>+{variance} Excess</span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right font-mono text-fg-muted tabular-nums">
                                {formatINR(rate)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-bold text-fg-emphasized tabular-nums">
                                {formatINR(actual * rate)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {hasAnyVariance && (
                <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 text-xs space-y-1.5">
                  <label className="block font-semibold text-amber-800 dark:text-amber-200">
                    Variance Reason (Required because received qty differs from PO)
                  </label>
                  <input
                    type="text"
                    value={poDockVarianceReason}
                    onChange={(e) => setPoDockVarianceReason(e.target.value)}
                    placeholder="e.g., 2 cases damaged in transit, supplier short-loaded"
                    className={`${THEME_CLASSES.input} w-full`}
                  />
                </div>
              )}

              {/* Dock Receipt Details — EMPTY defaults with clean placeholders */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block text-fg-muted mb-1 font-semibold">Factory Delivery Challan / LR #</label>
                  <input
                    type="text"
                    value={poDockChallan}
                    onChange={(e) => setPoDockChallan(e.target.value)}
                    placeholder="e.g., CH-2026-XXXX"
                    className={`${THEME_CLASSES.input} w-full p-2.5 font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-fg-muted mb-1 font-semibold">Transporter Truck / Vehicle #</label>
                  <input
                    type="text"
                    value={poDockVehicle}
                    onChange={(e) => setPoDockVehicle(e.target.value)}
                    placeholder="e.g., DL-01-AB-1234"
                    className={`${THEME_CLASSES.input} w-full p-2.5 font-mono`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block text-fg-muted mb-1 font-semibold">Delivery Challan / Seal Photo (Optional)</label>
                  <label className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-muted border border-border-strong text-fg-muted hover:text-fg-emphasized cursor-pointer transition-colors">
                    <Upload size={14} className="shrink-0" />
                    <span className="truncate">
                      {poDockChallanPhoto ? 'Challan photo attached (click to replace)' : 'Upload challan / seal photo'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          if (typeof reader.result === 'string') setPoDockChallanPhoto(reader.result);
                        };
                        reader.readAsDataURL(file);
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
                <div>
                  <label className="block text-fg-muted mb-1 font-semibold">Dock Inspection Notes (Optional)</label>
                  <input
                    type="text"
                    value={poDockNotes}
                    onChange={(e) => setPoDockNotes(e.target.value)}
                    placeholder="Seal intact / carton condition remarks..."
                    className={`${THEME_CLASSES.input} w-full p-2.5`}
                  />
                </div>
              </div>

              <div className="p-3 bg-muted border border-border rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                <div>
                  <span className="text-fg-muted">Expected / Actual Units: </span>
                  <strong className="text-fg-emphasized font-mono text-sm">
                    {totalExpected.toLocaleString('en-IN')} / {totalActual.toLocaleString('en-IN')} pcs
                  </strong>
                </div>
                <div>
                  <span className="text-fg-muted">Total PO Landing Value: </span>
                  <strong className="text-emerald-700 dark:text-emerald-400 font-mono text-sm">
                    {formatINR(inwardingPO.total_amount)}
                  </strong>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setInwardingPO(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                {isOrderPuncher ? (
                  <span className={THEME_CLASSES.badgeInfo}>
                    <Lock size={12} /> Stage 3 PO-Only — Depot Inward Locked
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setPoDockError(null);
                      if (!poDockDpId) {
                        setPoDockError('Select a Receiving Dispatch Point before confirming inward.');
                        return;
                      }
                      if (hasAnyVariance && !poDockVarianceReason.trim()) {
                        setPoDockError('Enter a Variance Reason because actual received qty differs from PO expected qty.');
                        return;
                      }
                      const receivedByName = currentUser?.name || 'Depot Staff';
                      const inwardResult = inwardPOStock(
                        inwardingPO.id,
                        poDockDpId,
                        poDockChallan.trim(),
                        poDockVehicle.trim(),
                        receivedByName,
                        totalActual,
                        poDockVarianceReason.trim() || poDockNotes.trim() || undefined,
                        poSkuActuals,
                        poSkuReasons,
                        poDockChallanPhoto || undefined
                      );
                      const unlockSuffix =
                        inwardResult && inwardResult.unlockedCount > 0
                          ? ` Unlocked ${inwardResult.unlockedCount} order(s) for dispatch (${inwardResult.unlockedOrderNumbers.join(', ')})${inwardResult.shortSupplied ? ' with short-supply warning' : ''}.`
                          : '';
                      setDeliveryBanner({
                        type: 'success',
                        text: `PO ${inwardingPO.po_number} inwarded (${totalActual.toLocaleString('en-IN')} / ${totalExpected.toLocaleString('en-IN')} units) to ${receivingDp?.name || 'selected depot'}.${unlockSuffix}`,
                      });
                      setInwardingPO(null);
                      setActiveSubTab('SNAPSHOT');
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white transition-colors cursor-pointer"
                  >
                    <CheckCircle2 size={15} /> Confirm Physical Inward &amp; Update Depot Ledger
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ============================================================= */}
      {/* MODAL 4: RECORD SINGLE ORDER DELIVERY (FRAUD-PROOF PARTIAL)   */}
      {/* ============================================================= */}
      {deliveryModalOrder && (() => {
        const orderLines = deliveryModalOrder.lines || [];
        const modalDpId = resolveEffectiveOrderDpId(deliveryModalOrder);
        const modalAvailableStockMap = getDepotAvailableStockMap(
          modalDpId,
          stockLedger,
          orders,
          [deliveryModalOrder.id]
        );
        const totalExpected = orderLines.reduce(
          (s, l) => s + Math.max(0, Number(l.verified_quantity ?? l.quantity) || 0),
          0
        );
        const totalDelivered = orderLines.reduce((s, l) => {
          const exp = Math.max(0, Number(l.verified_quantity ?? l.quantity) || 0);
          const val = modalLineDeliveredQty[l.id] !== undefined ? modalLineDeliveredQty[l.id] : exp;
          return s + Math.max(0, Math.round(Number(val) || 0));
        }, 0);
        const totalUndelivered = orderLines.reduce((s, l) => {
          const exp = Math.max(0, Number(l.verified_quantity ?? l.quantity) || 0);
          const val = modalLineDeliveredQty[l.id] !== undefined ? modalLineDeliveredQty[l.id] : exp;
          const del = Math.max(0, Math.round(Number(val) || 0));
          return s + Math.max(0, exp - del);
        }, 0);
        const totalExcess = orderLines.reduce((s, l) => {
          const exp = Math.max(0, Number(l.verified_quantity ?? l.quantity) || 0);
          const val = modalLineDeliveredQty[l.id] !== undefined ? modalLineDeliveredQty[l.id] : exp;
          const del = Math.max(0, Math.round(Number(val) || 0));
          return s + Math.max(0, del - exp);
        }, 0);
        const hasQuantityChange = totalUndelivered > 0 || totalExcess > 0;
        const netDelta = totalDelivered - totalExpected;
        const netDeltaLabel =
          netDelta > 0
            ? `+${netDelta}`
            : netDelta < 0
            ? `${netDelta}`
            : `+${totalExcess} / -${totalUndelivered}`;

        return (
          <div className={THEME_CLASSES.modalBackdrop}>
            <div className={`${THEME_CLASSES.modalPanel} border-border-strong max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-4`}>
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <div>
                  <h3 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                    <Truck size={18} className="text-emerald-700 dark:text-emerald-400" />
                    Confirm Delivery — {deliveryModalOrder.order_number}
                  </h3>
                  <p className="text-xs text-fg-muted mt-0.5 tabular-nums">
                    {deliveryModalOrder.retailer_name_raw || deliveryModalOrder.order_raiser_name || 'Party Order'} •{' '}
                    {formatINR(deliveryModalOrder.total_amount)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDeliveryModalOrder(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  ✕
                </button>
              </div>

              {modalDeliveryError && (
                <div className="p-3 rounded-lg bg-destructive-subtle border border-destructive-border text-destructive-fg text-xs flex items-center gap-2">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>{modalDeliveryError}</span>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setModalDeliveryError(null);
                  if (hasQuantityChange && !modalShortDeliveryReason.trim()) {
                    setModalDeliveryError(
                      'Select a Delivery Modification Reason because Delivered Qty differs from Expected Qty.'
                    );
                    return;
                  }
                  const lineDeliveries: Record<string, { deliveredQty: number; reason?: string }> = {};
                  for (const l of orderLines) {
                    const exp = Math.max(0, Number(l.verified_quantity ?? l.quantity) || 0);
                    const del =
                      modalLineDeliveredQty[l.id] !== undefined
                        ? Math.max(0, Math.round(Number(modalLineDeliveredQty[l.id]) || 0))
                        : exp;
                    if (del > exp) {
                      const avail = modalAvailableStockMap[l.sku_id]?.availableForConfirmation ?? 0;
                      if (del > avail) {
                        setModalDeliveryError(
                          `Insufficient depot stock for ${l.sku_name}: requested ${del} units (excess +${del - exp}), but only ${avail} units are available at this depot.`
                        );
                        return;
                      }
                    }
                    lineDeliveries[l.id] = {
                      deliveredQty: del,
                      reason: del !== exp ? modalShortDeliveryReason.trim() : undefined,
                    };
                  }

                  const res = markOrdersDelivered({
                    orderIds: [deliveryModalOrder.id],
                    deliveredByName: modalDeliveredBy || currentUser?.name || 'Billing Executive',
                    deliveredByCode: currentUser?.user_code,
                    deliveredByRole: currentUser?.role || activeRole,
                    proofRef: modalProofRef,
                    proofPhotoUrl: modalProofPhotoUrl || undefined,
                    shortDeliveryReason: hasQuantityChange ? modalShortDeliveryReason.trim() : undefined,
                    notes: modalNotes,
                    cratesIssued: modalCratesIssued,
                    cratesReturned: modalCratesReturned,
                    lineDeliveries,
                    onRemoteConflict: (msg) => setDeliveryBanner({ type: 'error', text: msg }),
                  });
                  setDeliveryBanner({
                    type: res.success ? 'success' : 'error',
                    text: res.message,
                  });
                  setDeliveryModalOrder(null);
                }}
                className="space-y-4 text-xs"
              >
                {/* Line-by-line Expected vs Delivered vs Variance */}
                <div className={THEME_CLASSES.tableWrapper}>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className={THEME_CLASSES.tableHeadRow}>
                          <th className="py-2 px-3">SKU Product</th>
                          <th className="py-2 px-3 text-right">Expected Qty</th>
                          <th className="py-2 px-3 text-right w-32">Delivered Qty</th>
                          <th className="py-2 px-3 text-right">Variance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border text-fg">
                        {orderLines.map((line) => {
                          const expected = Math.max(0, Number(line.verified_quantity ?? line.quantity) || 0);
                          const delivered =
                            modalLineDeliveredQty[line.id] !== undefined
                              ? Math.max(0, Math.round(Number(modalLineDeliveredQty[line.id]) || 0))
                              : expected;
                          const diff = delivered - expected;
                          const availAtDepot = modalAvailableStockMap[line.sku_id]?.availableForConfirmation ?? 0;
                          return (
                            <tr key={line.id} className={THEME_CLASSES.tableRow}>
                              <td className="py-2 px-3">
                                <div className="font-semibold text-fg-emphasized">{line.sku_name}</div>
                                <div className="text-[10px] font-mono text-fg-subtle">
                                  {skus.find((s) => s.id === line.sku_id)?.code || line.sku_id} • Avail: {availAtDepot}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-semibold text-fg-muted tabular-nums">
                                {expected}
                              </td>
                              <td className="py-2 px-3 text-right">
                                <input
                                  type="number"
                                  min={0}
                                  value={delivered}
                                  onChange={(e) => {
                                    const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                                    setModalDeliveryError(null);
                                    setModalLineDeliveredQty((prev) => ({
                                      ...prev,
                                      [line.id]: val,
                                    }));
                                  }}
                                  className={`${THEME_CLASSES.input} w-24 text-right font-mono font-bold tabular-nums !py-1`}
                                />
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">
                                {diff < 0 ? (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800 text-[10px]">
                                    {diff}
                                  </span>
                                ) : diff > 0 ? (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:border-sky-800 text-[10px]">
                                    +{diff}
                                  </span>
                                ) : (
                                  <span className="text-fg-subtle">0</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Mandatory Reason & Proof Photo when reduced OR increased */}
                {hasQuantityChange && (
                  <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 space-y-3">
                    <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-200 flex items-center gap-1.5">
                      <AlertTriangle size={14} />
                      Modified at Delivery ({netDeltaLabel} units) — Original order qty stays preserved &amp; Admin/Sub-Admin/Accountant will be notified.
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-amber-900 dark:text-amber-200 mb-1 font-semibold">
                          Delivery Modification Reason *
                        </label>
                        <select
                          value={modalShortDeliveryReason}
                          onChange={(e) => setModalShortDeliveryReason(e.target.value)}
                          className={`${THEME_CLASSES.select} w-full`}
                          required
                        >
                          <option value="">Select reason...</option>
                          <option value="Store Closed">Store Closed</option>
                          <option value="Customer Refused">Customer Refused</option>
                          <option value="Damaged in Transit">Damaged in Transit</option>
                          <option value="Short Loaded at Depot">Short Loaded at Depot</option>
                          <option value="Additional Customer Demand">Additional Customer Demand</option>
                          <option value="Bonus / Scheme Units">Bonus / Scheme Units</option>
                          <option value="Truck Load Variance">Truck Load Variance</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-amber-900 dark:text-amber-200 mb-1 font-semibold">
                          Signed Delivery Challan Photo (Optional)
                        </label>
                        <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface border border-amber-300 dark:border-amber-700 text-fg-muted hover:text-fg-emphasized cursor-pointer transition-colors">
                          <Upload size={14} className="shrink-0" />
                          <span className="truncate">
                            {modalProofPhotoUrl ? 'Photo attached (click to replace)' : 'Attach signed challan photo'}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              const reader = new FileReader();
                              reader.onload = () => {
                                if (typeof reader.result === 'string') setModalProofPhotoUrl(reader.result);
                              };
                              reader.readAsDataURL(file);
                            }}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-fg-muted mb-1 font-semibold">Delivered / Verified By</label>
                    <input
                      type="text"
                      value={modalDeliveredBy}
                      onChange={(e) => setModalDeliveredBy(e.target.value)}
                      className={`${THEME_CLASSES.input} w-full`}
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-fg-muted mb-1 font-semibold">Sheet / Gate Pass Ref #</label>
                    <input
                      type="text"
                      value={modalProofRef}
                      onChange={(e) => setModalProofRef(e.target.value)}
                      placeholder="e.g., SHEET-102 / POD"
                      className={`${THEME_CLASSES.input} w-full font-mono`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-fg-muted mb-1 font-semibold">Crates Issued</label>
                    <input
                      type="number"
                      min={0}
                      value={modalCratesIssued}
                      onChange={(e) => setModalCratesIssued(Number(e.target.value) || 0)}
                      className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className="block text-fg-muted mb-1 font-semibold">Empty Crates Returned</label>
                    <input
                      type="number"
                      min={0}
                      value={modalCratesReturned}
                      onChange={(e) => setModalCratesReturned(Number(e.target.value) || 0)}
                      className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-fg-muted mb-1 font-semibold">Delivery Notes / Receiver Name</label>
                  <textarea
                    rows={2}
                    value={modalNotes}
                    onChange={(e) => setModalNotes(e.target.value)}
                    placeholder="Optional delivery remarks or party receiver name..."
                    className={`${THEME_CLASSES.input} w-full`}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                  <div className="text-[11px] text-fg-muted font-mono tabular-nums">
                    Expected {totalExpected} → Delivered {totalDelivered}
                    {totalUndelivered > 0 ? ` (${totalUndelivered} stay in depot)` : ''}
                    {totalExcess > 0 ? ` (+${totalExcess} excess from depot)` : ''}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDeliveryModalOrder(null)}
                      className={THEME_CLASSES.buttonSecondary}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white transition-colors cursor-pointer"
                    >
                      <CheckCircle2 size={14} /> Mark Delivered &amp; Unlock Invoice
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
