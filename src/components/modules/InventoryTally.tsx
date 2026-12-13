import React, { useState, useEffect, useRef } from 'react';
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
import { CompanyLogo } from '../common/CompanyLogo';
import { TablePagination, AllowedPageSize } from '../common/TablePagination';
import {
  Boxes,
  Warehouse,
  Plus,
  ShieldCheck,
  ArrowUpRight,
  ArrowDownRight,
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
} from 'lucide-react';
import { CrateTrackingSection } from './CrateTrackingSection';
import {
  resolveDispatchPointSupervisor,
  resolveOrderPrimaryDispatchPointId,
} from '../../utils/dispatchRouting';
import {
  getOrderEffectiveDispatchDate,
  getTodayISTDateString,
  getTomorrowISTDateString,
} from '../../utils/dispatchBatching';
import {
  getStockLedgerEntrySignedDelta,
  isStockAdditionEntry,
  isStockSubtractionEntry,
} from '../../utils/dispatcherSync';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';

export const InventoryTally: React.FC = () => {
  const {
    activeTenant,
    activeTenantSettings,
    activeRole,
    currentUser,
    dispatchPoints,
    companies,
    skus,
    stockLedger,
    orders,
    retailers,
    users,
    purchaseOrders,
    workflowNotifications,
    addStockLedgerEntry,
    updateStockLedgerAck,
    updateOrderStatus,
    markOrdersDelivered,
    inwardPOStock,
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

  // Module Sub-Tab View: 'DELIVERY_ENTRY' | 'INWARD' | 'SNAPSHOT' | 'OUTWARD' | 'HISTORY' | 'CRATES'
  const [activeSubTab, setActiveSubTab] = useState<
    'DELIVERY_ENTRY' | 'INWARD' | 'SNAPSHOT' | 'OUTWARD' | 'HISTORY' | 'CRATES'
  >(activeRole === 'BILLING' || activeRole === 'ORDER_PUNCHER' ? 'DELIVERY_ENTRY' : 'SNAPSHOT');

  // Offline Sheet & Delivery Entry State
  const [deliveryBatchFilter, setDeliveryBatchFilter] = useState<'ALL' | 'TOMORROW' | 'TODAY'>('ALL');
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
  const [deliveryBanner, setDeliveryBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pendingOutwardConfirm, setPendingOutwardConfirm] = useState<{
    qty: number;
    available: number;
    effectiveSkuId: string;
    recipientName: string;
  } | null>(null);

  // Principle PO Inward Docking Modal State
  const [inwardingPO, setInwardingPO] = useState<any | null>(null);
  const [poDockChallan, setPoDockChallan] = useState('');
  const [poDockVehicle, setPoDockVehicle] = useState('');
  const [poDockNotes, setPoDockNotes] = useState('');

  // Search & Filters for History
  const [searchQuery, setSearchQuery] = useState('');
  const [historyFilterType, setHistoryFilterType] = useState<string>('ALL');
  const [historyFilterCompany, setHistoryFilterCompany] = useState<string>('ALL');
  const [historyFilterAck, setHistoryFilterAck] = useState<string>('ALL');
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

  // --- FORM STATE: INWARD CAPTURE ---
  const [inwardCompanyId, setInwardCompanyId] = useState<string>(companies[0]?.id || 'comp_brit');
  const [inwardSkuId, setInwardSkuId] = useState<string>(skus[0]?.id || 'sku_brit_1');
  const [inwardActualQty, setInwardActualQty] = useState<number>(1000);
  const [inwardExpectedQty, setInwardExpectedQty] = useState<number>(1000);
  const [inwardChallanRef, setInwardChallanRef] = useState<string>('CH-BRIT-2025-102');
  const [inwardVehicleNo, setInwardVehicleNo] = useState<string>('HR-38-X-9012');
  const [inwardNotes, setInwardNotes] = useState<string>('Physical consignment count verified at dock.');

  // --- FORM STATE: OUTWARD CAPTURE ---
  const [outwardRecipientType, setOutwardRecipientType] = useState<RecipientType>('COMMISSION_AGENT');
  const [outwardRecipientId, setOutwardRecipientId] = useState<string>(retailers[0]?.id || '');
  const [outwardRecipientCustomName, setOutwardRecipientCustomName] = useState<string>('Agent Amit Kumar (Route 01)');
  const [outwardCompanyId, setOutwardCompanyId] = useState<string>(companies[0]?.id || 'comp_brit');
  const [outwardSkuId, setOutwardSkuId] = useState<string>(skus[0]?.id || 'sku_brit_1');
  const [outwardQty, setOutwardQty] = useState<number>(200);
  const [outwardVehicleNo, setOutwardVehicleNo] = useState<string>('DL-1L-AA-4411');
  const [outwardLinkedOrderId, setOutwardLinkedOrderId] = useState<string>('');
  const [outwardRefDocId, setOutwardRefDocId] = useState<string>('DISP-GATE-2025-881');
  const [outwardNotes, setOutwardNotes] = useState<string>('Stock handed over for GT route distribution.');

  // Current effective SKU selections
  const effectiveInwardSkuId =
    (skus.find((s) => s.id === inwardSkuId && s.company_id === inwardCompanyId)?.id) ||
    (skus.find((s) => s.company_id === inwardCompanyId)?.id) ||
    skus[0]?.id ||
    '';

  const effectiveOutwardSkuId =
    (skus.find((s) => s.id === outwardSkuId && s.company_id === outwardCompanyId)?.id) ||
    (skus.find((s) => s.company_id === outwardCompanyId)?.id) ||
    skus[0]?.id ||
    '';

  // Current Active Depot Object
  const currentDepot = dispatchPoints.find((d) => d.id === selectedDpId) || dispatchPoints[0];

  // Current Stock Ledger for this Depot
  const depotLedger = stockLedger.filter((s) => s.dispatch_point_id === selectedDpId);

  // Today's Date String (YYYY-MM-DD)
  const todayStr = new Date().toISOString().split('T')[0];

  // Stock Balance Calculations per SKU at Selected Depot
  const stockBalanceMap: Record<string, number> = {};
  const inwardTodayMap: Record<string, number> = {};
  const outwardTodayMap: Record<string, number> = {};

  depotLedger.forEach((st) => {
    const isToday = st.timestamp.startsWith(todayStr);
    const curr = stockBalanceMap[st.sku_id] || 0;
    const signedDelta = getStockLedgerEntrySignedDelta(st);

    stockBalanceMap[st.sku_id] = Math.max(0, curr + signedDelta);
    if (isToday) {
      if (signedDelta > 0) {
        inwardTodayMap[st.sku_id] = (inwardTodayMap[st.sku_id] || 0) + signedDelta;
      } else if (signedDelta < 0) {
        outwardTodayMap[st.sku_id] = (outwardTodayMap[st.sku_id] || 0) + Math.abs(signedDelta);
      }
    }
  });

  // KPI Summaries
  const totalInwardTodayQty = Object.values(inwardTodayMap).reduce((a, b) => a + b, 0);
  const totalOutwardTodayQty = Object.values(outwardTodayMap).reduce((a, b) => a + b, 0);
  const totalClosingStockUnits = Object.values(stockBalanceMap).reduce((a, b) => a + b, 0);

  const totalStockValuation = skus.reduce((sum, s) => {
    const qty = stockBalanceMap[s.id] || 0;
    return sum + qty * s.landing_price;
  }, 0);

  const pendingAcksCount = depotLedger.filter(
    (st) => st.entry_type === 'DISPATCH_OUT' && st.ack_status === 'PENDING'
  ).length;

  const totalVariancesCount = depotLedger.filter((st) => (st.variance_quantity || 0) !== 0).length;

  // Orders awaiting Delivery confirmation (Confirmed / Dispatched via Offline Sheet or Mobile Dispatcher)
  const pendingDeliveryOrders = orders.filter((o) => {
    const eligible =
      o.status === 'CONFIRMED' ||
      o.status === 'DISPATCHED' ||
      o.status === 'PUNCHED_TO_PRINCIPAL' ||
      o.status === 'PRINCIPAL_DISPATCHED' ||
      o.status === 'APPROVED';
    if (!eligible) return false;
    if (deliveryDpScope === 'SELECTED' && selectedDpId) {
      const resolvedDp = resolveOrderPrimaryDispatchPointId(o, companies, skus, dispatchPoints);
      if (resolvedDp !== selectedDpId) return false;
    }
    const effDate = getOrderEffectiveDispatchDate(o);
    if (deliveryBatchFilter === 'TOMORROW' && effDate !== getTomorrowISTDateString()) return false;
    if (deliveryBatchFilter === 'TODAY' && effDate !== getTodayISTDateString()) return false;
    if (deliverySearch.trim()) {
      const q = deliverySearch.toLowerCase();
      return (
        o.order_number.toLowerCase().includes(q) ||
        o.retailer_name_raw.toLowerCase().includes(q) ||
        (o.commission_agent_name || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const totalDeliveryPages = Math.max(1, Math.ceil(pendingDeliveryOrders.length / deliveryOrdersPageSize));
  const safeDeliveryPage = Math.min(deliveryOrdersPage, totalDeliveryPages);
  const paginatedDeliveryOrders = pendingDeliveryOrders.slice(
    (safeDeliveryPage - 1) * deliveryOrdersPageSize,
    safeDeliveryPage * deliveryOrdersPageSize
  );

  useEffect(() => {
    if (deliveryOrdersPage > totalDeliveryPages) {
      setDeliveryOrdersPage(1);
    }
  }, [deliveryOrdersPage, totalDeliveryPages]);

  const recentlyDeliveredOrders = orders
    .filter((o) => o.status === 'DELIVERED')
    .slice(0, 8);

  // Filtered History Entries
  const filteredHistory = depotLedger.filter((st) => {
    if (historyFilterType !== 'ALL' && st.entry_type !== historyFilterType) return false;
    if (historyFilterCompany !== 'ALL' && st.company_id !== historyFilterCompany) return false;
    if (historyFilterAck !== 'ALL' && st.ack_status !== historyFilterAck) return false;

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const sku = skus.find((s) => s.id === st.sku_id);
      return (
        st.reference_doc_id.toLowerCase().includes(q) ||
        (st.vehicle_number || '').toLowerCase().includes(q) ||
        (st.recipient_name || '').toLowerCase().includes(q) ||
        (sku?.name || '').toLowerCase().includes(q) ||
        st.notes.toLowerCase().includes(q)
      );
    }
    return true;
  });

  // --- HANDLER: SUBMIT INWARD ---
  const handleInwardSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isOrderPuncher) {
      setDeliveryBanner({
        type: 'error',
        text: 'Stage 3 Lock: Order Puncher cannot post physical depot inward stock entries.',
      });
      return;
    }

    let effectiveSkuId = inwardSkuId;
    let targetSku = skus.find((s) => s.id === inwardSkuId);

    if (!targetSku || targetSku.company_id !== inwardCompanyId) {
      const compSkus = skus.filter((s) => s.company_id === inwardCompanyId);
      if (compSkus.length > 0) {
        effectiveSkuId = compSkus[0].id;
        targetSku = compSkus[0];
      } else {
        setDeliveryBanner({ type: 'error', text: 'No SKUs registered for the selected Principal Company.' });
        return;
      }
    }

    const variance = Number(inwardActualQty) - Number(inwardExpectedQty);

    const newEntry: StockLedgerEntry = {
      id: `stk_in_${Date.now()}`,
      tenant_id: activeTenant.id,
      dispatch_point_id: selectedDpId,
      company_id: inwardCompanyId,
      sku_id: effectiveSkuId,
      entry_type: 'INWARD',
      quantity: Number(inwardActualQty) || 0,
      expected_quantity: Number(inwardExpectedQty) || Number(inwardActualQty),
      variance_quantity: variance,
      reference_doc_type: 'INWARD_CHALLAN',
      reference_doc_id: inwardChallanRef || `CH-${Math.floor(1000 + Math.random() * 9000)}`,
      vehicle_number: inwardVehicleNo || 'TRUCK-01',
      timestamp: new Date().toISOString(),
      performed_by_user_id: 'usr_dispatcher',
      dispatcher_name: resolveDispatchPointSupervisor(currentDepot, users).supervisorName,
      notes: inwardNotes || 'Inward consignment logged at depot dock',
      ack_status: 'RECEIVED',
      ack_type: 'PAPER_PHOTO',
      ack_by_user_name: resolveDispatchPointSupervisor(currentDepot, users).supervisorName,
      ack_timestamp: new Date().toISOString(),
    };

    addStockLedgerEntry(newEntry);
    setDeliveryBanner({
      type: 'success',
      text: `Inward consignment logged: ${targetSku?.name} (+${newEntry.quantity} units) added to ${currentDepot.name} ledger.`,
    });

    // Reset Form
    setInwardActualQty(1000);
    setInwardExpectedQty(1000);
    setInwardNotes('');
    setActiveSubTab('SNAPSHOT');
  };

  const commitOutwardEntry = (effectiveSkuId: string, recipientName: string) => {
    const newEntry: StockLedgerEntry = {
      id: `stk_out_${Date.now()}`,
      tenant_id: activeTenant.id,
      dispatch_point_id: selectedDpId,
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
      performed_by_user_id: 'usr_dispatcher',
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
    (order.lines || []).forEach((line) => {
      const sku = skus.find((s) => s.id === line.sku_id);

      addStockLedgerEntry({
        id: `stk_out_ord_${order.id}_${line.sku_id}`,
        tenant_id: activeTenant.id,
        dispatch_point_id: selectedDpId,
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
        performed_by_user_id: 'usr_dispatcher',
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
      proofUrl = paperPhotoInput || 'PAPER_SLIP_PHOTO_REF_88192.jpg';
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

  const dispatcherAlerts = workflowNotifications.filter(
    (n) => !n.is_read && ((n.target_roles as string[]).includes('DISPATCHER') || (n.target_roles as string[]).includes('ALL'))
  );

  return (
    <div className="space-y-6">
      {/* Header & Role Scope Callout */}
      <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-4`}>
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-success-fg uppercase tracking-wider mb-1">
            <Warehouse size={16} /> Dispatcher Depot Control Hub — Location: {currentDepot.name}
            {currentDepot?.is_central_warehouse && (
              <span className={THEME_CLASSES.badgeSuccess}>Central Warehouse Hub</span>
            )}
          </div>
          <h1 className={THEME_CLASSES.heading2}>
            Physical Carton Movements, Depot Inventory Ledger & Hard Gate Dispatches
          </h1>
          <p className={`${THEME_CLASSES.bodyMuted} mt-0.5 max-w-3xl`}>
            Dispatcher owns physical stock truth at this depot location. Logs every Inward factory shipment and Outward stock allocation with proof of receiver acknowledgment.
          </p>
        </div>

        {/* Depot / Dispatch Point Selector */}
        <div className="flex items-center gap-2 bg-muted p-2 rounded-xl border border-border">
          <MapPin size={16} className="text-brand-fg" />
          <span className="text-xs text-fg-muted font-medium">Select Location:</span>
          <select
            value={selectedDpId}
            onChange={(e) => setSelectedDpId(e.target.value)}
            className={`${THEME_CLASSES.select} font-bold`}
          >
            {dispatchPoints.map((dp) => (
              <option key={dp.id} value={dp.id}>
                {dp.name} ({dp.code})
              </option>
            ))}
          </select>
        </div>
      </div>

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

      {/* DISPATCHER PARALLEL WORKFLOW NOTIFICATIONS BANNER */}
      {dispatcherAlerts.length > 0 && (
        <div className="bg-surface border border-success-border rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-success-fg uppercase tracking-wider">
              <span className="inline-flex rounded-full h-2 w-2 bg-success-solid"></span>
              Dispatcher Parallel Inward & Outward Alerts ({dispatcherAlerts.length} Active)
            </div>
            <button
              onClick={() => {
                dispatcherAlerts.forEach((n) => markNotificationAsRead(n.id));
              }}
              className="text-[11px] text-fg-muted hover:text-fg-emphasized underline font-semibold cursor-pointer"
            >
              Acknowledge All Alerts
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
            {dispatcherAlerts.map((notif) => (
              <div
                key={notif.id}
                className="bg-muted border border-border p-3 rounded-xl flex items-start justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-fg-emphasized">{notif.title}</span>
                    <span className="text-[10px] text-fg-subtle font-mono tabular-nums">
                      {new Date(notif.created_at || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-fg-muted text-[11px] leading-snug">{notif.message}</p>
                  {notif.related_entity_id && (
                    <span className={`${THEME_CLASSES.badgeBrand} mt-1`}>
                      Ref #{notif.related_entity_id}
                    </span>
                  )}
                </div>
                <div className="flex flex-col gap-1 shrink-0">
                  {(notif.type === 'PRINCIPLE_DISPATCH' || (notif.type as string) === 'PRINCIPLE_DISPATCHED') && (
                    <button
                      onClick={() => {
                        setActiveSubTab('INWARD');
                        markNotificationAsRead(notif.id);
                      }}
                      className={`${THEME_CLASSES.buttonSuccess} !px-2.5 !py-1 !text-[10px]`}
                    >
                      Dock Inward
                    </button>
                  )}
                  {(notif.type === 'VERIFIED_PARALLEL_ALERT' || (notif.type as string) === 'BILLING_ORDER_VERIFIED') && (
                    <button
                      onClick={() => {
                        setActiveSubTab('OUTWARD');
                        markNotificationAsRead(notif.id);
                      }}
                      className={`${THEME_CLASSES.buttonPrimary} !px-2.5 !py-1 !text-[10px]`}
                    >
                      Prepare Outward
                    </button>
                  )}
                  <button
                    onClick={() => markNotificationAsRead(notif.id)}
                    className={`${THEME_CLASSES.buttonSecondary} !p-1 !text-[10px]`}
                    title="Dismiss"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Dispatcher Boundary Notice Box */}
      <div className={`${THEME_CLASSES.card} p-4 text-xs space-y-2`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-success-fg">
            <ShieldCheck size={16} />
            Depot Boundary: Physical Cartons → Trusted Ledger Entries
          </div>
          <span className="text-[10px] font-mono text-fg-muted">
            Supervisor: <span className="text-fg-emphasized font-bold">{resolveDispatchPointSupervisor(currentDepot, users).supervisorName}</span> ({resolveDispatchPointSupervisor(currentDepot, users).phone || currentDepot.phone})
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[11px] text-fg-muted">
          <div className="bg-muted p-2.5 rounded-xl border border-border">
            <span className="font-bold text-success-fg block mb-0.5">1. Inward Verification</span>
            Match factory truck challan with physical cartons. Log variance & LR reference.
          </div>
          <div className="bg-muted p-2.5 rounded-xl border border-border">
            <span className="font-bold text-brand-fg block mb-0.5">2. Outward Allocation</span>
            Allocate to Sub-distributors, Commission Agents, or Reps. Reduce depot stock.
          </div>
          <div className="bg-muted p-2.5 rounded-xl border border-border">
            <span className="font-bold text-info-fg block mb-0.5">3. Receiver Proof</span>
            Capture digital signature or paper slip photo before route loading (OTP-free).
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Stock Inventory Valuation"
          value={`₹${totalStockValuation.toLocaleString('en-IN')}`}
          delta={{ value: `${totalClosingStockUnits.toLocaleString('en-IN')} units`, isPositive: true, label: 'at landing cost' }}
          icon={Boxes}
          subtext={`Depot ${currentDepot.code} stock asset`}
          accentColor="#059669"
        />
        <KPICard
          title="Inward Consignments Today"
          value={`+${totalInwardTodayQty.toLocaleString('en-IN')} units`}
          delta={{ value: 'Fresh Stock', isPositive: true, label: 'received at dock' }}
          icon={ArrowDownRight}
          subtext="From principal companies"
          accentColor="#10b981"
        />
        <KPICard
          title="Outward Distributed Today"
          value={`-${totalOutwardTodayQty.toLocaleString('en-IN')} units`}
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
                  Offline Dispatch Sheet & Delivery Entry Queue
                </h3>
                <p className="text-xs text-fg-muted mt-0.5">
                  Use this queue when the Dispatcher submits a completed paper Dispatch Sheet offline, or to verify deliveries before invoicing. Marking an order <strong className="text-success-fg">DELIVERED</strong> unlocks it in <strong className="text-fg-emphasized">Billing &rarr; Ready to Invoice</strong>.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs tabular-nums">
                <span className={THEME_CLASSES.badgePending}>
                  Pending Delivery: <strong>{pendingDeliveryOrders.length}</strong>
                </span>
                <span className={THEME_CLASSES.badgeSuccess}>
                  Delivered &amp; Invoice-Ready: <strong>{orders.filter((o) => o.status === 'DELIVERED').length}</strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 bg-muted border border-border rounded-lg p-1">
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
                        proofRef: deliveryProofInput || `SHEET-${new Date().toISOString().slice(0, 10)}`,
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
                            checked={
                              pendingDeliveryOrders.length > 0 &&
                              pendingDeliveryOrders.every((o) => selectedDeliveryIds.includes(o.id))
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedDeliveryIds(pendingDeliveryOrders.map((o) => o.id));
                              } else {
                                setSelectedDeliveryIds([]);
                              }
                            }}
                            className="rounded border-border bg-surface cursor-pointer"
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
                        const dpId = resolveOrderPrimaryDispatchPointId(ord, companies, skus, dispatchPoints);
                        const dpObj = dispatchPoints.find((d) => d.id === dpId);
                        const effDate = getOrderEffectiveDispatchDate(ord);
                        const checked = selectedDeliveryIds.includes(ord.id);

                        return (
                          <tr key={ord.id} className={`${THEME_CLASSES.tableRow} ${checked ? 'bg-brand-subtle/40' : ''}`}>
                            <td className="py-2.5 px-3">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedDeliveryIds((prev) => [...prev, ord.id]);
                                  } else {
                                    setSelectedDeliveryIds((prev) => prev.filter((id) => id !== ord.id));
                                  }
                                }}
                                className="rounded border-border bg-surface cursor-pointer"
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-mono font-bold text-brand-fg">{ord.order_number}</div>
                              <div className="text-[10px] text-fg-muted tabular-nums">
                                Dispatch Batch: <strong className="text-fg">{effDate}</strong> • {(ord.lines || []).length} SKUs
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-fg-emphasized">{ord.retailer_name_raw}</div>
                              <div className="text-[10px] text-fg-muted">
                                {ord.channel} • {ord.commission_agent_name || ord.order_raiser_name || 'Direct'}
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
                              ₹{(ord.total_amount || 0).toLocaleString('en-IN')}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span className={getStatusBadgeClasses(ord.status)}>
                                {ord.status}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  setDeliveryModalOrder(ord);
                                  setModalProofRef(`SHEET-${ord.order_number.replace('#', '')}`);
                                  setModalDeliveredBy(currentUser?.name || 'Billing Executive');
                                  setModalCratesIssued(ord.crates_issued || 0);
                                  setModalCratesReturned(ord.crates_returned || 0);
                                  setModalNotes('');
                                }}
                                className={`${THEME_CLASSES.buttonSuccess} !py-1.5 !text-[11px]`}
                              >
                                <CheckCircle2 size={12} /> Record Delivery
                              </button>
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
                {recentlyDeliveredOrders.map((ord) => (
                  <div
                    key={ord.id}
                    className="p-2.5 rounded-xl bg-muted border border-border flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-fg-emphasized truncate">{ord.order_number}</div>
                      <div className="text-[11px] text-fg-muted truncate">{ord.retailer_name_raw}</div>
                      <div className="text-[10px] text-success-fg truncate">
                        {ord.delivered_by ? `By ${ord.delivered_by}` : 'Delivered'}
                        {ord.delivery_proof_ref ? ` • ${ord.delivery_proof_ref}` : ''}
                      </div>
                    </div>
                    <div className="text-right font-mono font-bold text-success-fg shrink-0 tabular-nums">
                      ₹{(ord.total_amount || 0).toLocaleString('en-IN')}
                    </div>
                  </div>
                ))}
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
                <span className="text-xs text-fg-muted font-mono hidden sm:inline">
                  Formula: Closing Stock = Opening + Inward - Outward
                </span>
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
                          <td className="py-2.5 px-3 text-right font-mono text-fg tabular-nums">₹{s.landing_price}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-success-fg tabular-nums">
                            {inToday > 0 ? `+${inToday}` : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-brand-fg tabular-nums">
                            {outToday > 0 ? `-${outToday}` : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-sm text-fg-emphasized tabular-nums">
                            {currStock.toLocaleString('en-IN')} units
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-success-fg tabular-nums">
                            ₹{valuation.toLocaleString('en-IN')}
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
                    Incoming Principle Factory Shipments (POs)
                  </h3>
                  <p className="text-xs text-fg-muted">
                    Purchase Orders submitted to Principal Companies (Britannia, Marico, Parle, etc.). Verify truck arrival at dock and 1-click Inward into depot stock.
                  </p>
                </div>
              </div>
            </div>

            {purchaseOrders.filter((po) => po.status !== 'INWARDED_AT_DEPOT').length === 0 ? (
              <div className="p-6 text-center bg-muted rounded-xl border border-dashed border-border text-fg-subtle text-xs">
                No pending factory truck shipments awaiting docking. All submitted POs have been inwarded into depot stock.
              </div>
            ) : (
              <div className="space-y-3">
                {purchaseOrders
                  .filter((po) => po.status !== 'INWARDED_AT_DEPOT')
                  .map((po) => {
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
                              {po.status === 'DISPATCHED_BY_PRINCIPLE' ? 'Factory Dispatched — Truck In-Transit' : 'Submitted to Principle'}
                            </span>
                          </div>
                          <p className="text-xs text-fg-muted tabular-nums">
                            {po.items.length} SKUs | Total Demanded: <strong className="text-warning-fg font-mono">{po.total_quantity.toLocaleString()} pcs</strong> | Landing Value: <strong className="text-success-fg font-mono">₹{po.total_amount.toLocaleString('en-IN')}</strong>
                          </p>
                        </div>
                      </div>

                      <button
                        onClick={() => {
                          setInwardingPO(po);
                          setPoDockChallan(`CH-${po.company_code}-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`);
                          setPoDockVehicle('HR-38-T-4912');
                          setPoDockNotes(`Dock inwarded at ${currentDepot.name} with seal intact.`);
                        }}
                        className={THEME_CLASSES.buttonSuccess}
                      >
                        <ArrowDownRight size={15} /> Receive & Dock Factory PO
                      </button>
                    </div>
                    );
                  })}
              </div>
            )}
          </div>

          {/* SECTION 2: MANUAL SINGLE-SKU INWARD LOG */}
          <div className={`${THEME_CLASSES.card} p-6 space-y-6`}>
            <div className="flex items-center gap-3 pb-4 border-b border-border">
              <div className="p-3 rounded-2xl bg-success-subtle text-success-fg border border-success-border">
                <ArrowDownRight size={22} />
              </div>
              <div>
                <h3 className="text-base font-bold text-fg-emphasized">
                  Manual Ad-Hoc Inward Entry (Single SKU)
                </h3>
                <p className="text-xs text-fg-muted">
                  Log direct manual inward receipts or returns from manufacturers into {currentDepot.name}.
                </p>
              </div>
            </div>

            <form onSubmit={handleInwardSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                    Principal Company Supplier
                  </label>
                  <select
                    value={inwardCompanyId}
                    onChange={(e) => {
                      const newCompId = e.target.value;
                      setInwardCompanyId(newCompId);
                      const compSkus = skus.filter((s) => s.company_id === newCompId);
                      if (compSkus.length > 0) {
                        setInwardSkuId(compSkus[0].id);
                      }
                    }}
                    className={`${THEME_CLASSES.select} w-full p-2.5 font-medium`}
                  >
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code}) - GST: {c.gstin}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                    SKU Product Received
                  </label>
                  <select
                    value={inwardSkuId}
                    onChange={(e) => setInwardSkuId(e.target.value)}
                    className={`${THEME_CLASSES.select} w-full p-2.5 font-medium`}
                  >
                    {skus
                      .filter((s) => !inwardCompanyId || s.company_id === inwardCompanyId)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code}) [Pack: {s.pack_size}]
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                    Expected Qty (as per Challan)
                  </label>
                  <input
                    type="number"
                    value={inwardExpectedQty}
                    onChange={(e) => setInwardExpectedQty(Number(e.target.value))}
                    className={`${THEME_CLASSES.input} w-full p-2.5 font-mono font-bold tabular-nums`}
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-success-fg mb-1 font-semibold">
                    Actual Physical Counted Qty
                  </label>
                  <input
                    type="number"
                    value={inwardActualQty}
                    onChange={(e) => setInwardActualQty(Number(e.target.value))}
                    className={`${THEME_CLASSES.input} w-full p-2.5 !border-success-border font-mono font-bold text-sm tabular-nums`}
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                    Transit Variance (Actual - Expected)
                  </label>
                  <div
                    className={`w-full p-2.5 rounded-xl font-mono font-bold text-sm border flex items-center justify-between tabular-nums ${
                      inwardActualQty - inwardExpectedQty < 0
                        ? 'bg-destructive-subtle text-destructive-fg border-destructive-border'
                        : 'bg-success-subtle text-success-fg border-success-border'
                    }`}
                  >
                    <span>{inwardActualQty - inwardExpectedQty} units</span>
                    {inwardActualQty - inwardExpectedQty < 0 && (
                      <span className="text-[10px] uppercase font-sans">Shortage</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                    Factory Delivery Challan / LR #
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. CH-BRIT-2025-102"
                    value={inwardChallanRef}
                    onChange={(e) => setInwardChallanRef(e.target.value)}
                    className={`${THEME_CLASSES.input} w-full p-2.5 font-mono`}
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                    Transporter Vehicle #
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. HR-38-X-9012"
                    value={inwardVehicleNo}
                    onChange={(e) => setInwardVehicleNo(e.target.value)}
                    className={`${THEME_CLASSES.input} w-full p-2.5 font-mono`}
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-semibold">
                  Inward Audit Notes & Dock Inspection Comments
                </label>
                <textarea
                  rows={2}
                  value={inwardNotes}
                  onChange={(e) => setInwardNotes(e.target.value)}
                  placeholder="Note any damaged outer cartons or seal verification..."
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
                    className={THEME_CLASSES.buttonSuccess}
                  >
                    <CheckCircle2 size={16} /> Log Inward & Update Depot Ledger
                  </button>
                )}
              </div>
            </form>
          </div>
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
            <div>
              <h3 className="text-base font-bold text-fg-emphasized">
                Log Outward Stock Allocation to Recipients
              </h3>
              <p className="text-xs text-fg-muted">
                Allocate stock from {currentDepot.name} pool to Sub-distributors, Commission Agents, Field Reps, or Delivery Vans with explicit proof of receipt.
              </p>
            </div>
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
                  <option value="">-- Custom / Walk-in Recipient --</option>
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
                  placeholder="e.g. Agent Amit Kumar (GT Route 01)"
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
                  value={outwardQty}
                  onChange={(e) => setOutwardQty(Number(e.target.value))}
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
                  {orders.map((o) => (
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
                  <Send size={16} /> Save Outward & Capture Receiver Proof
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

          {/* Movement History Table */}
          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={`${THEME_CLASSES.tableHeadRow} text-[10px]`}>
                    <th className="py-3 px-4">Date & Ref #</th>
                    <th className="py-3 px-4">Movement Type</th>
                    <th className="py-3 px-4">Company & SKU</th>
                    <th className="py-3 px-4 text-right">Quantity</th>
                    <th className="py-3 px-4">Transporter / Vehicle #</th>
                    <th className="py-3 px-4">Recipient / Source</th>
                    <th className="py-3 px-4">Receiver Proof / Ack</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-fg">
                  {filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-fg-subtle">
                        No stock ledger entries found for this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map((st) => {
                      const sku = skus.find((s) => s.id === st.sku_id);
                      const comp = companies.find((c) => c.id === (st.company_id || sku?.company_id));
                      const signedDelta = getStockLedgerEntrySignedDelta(st);
                      const isInward = signedDelta >= 0;

                      return (
                        <tr
                          key={st.id}
                          className={`${THEME_CLASSES.tableRow} ${
                            st.ack_status === 'DISPUTED' ? 'bg-destructive-subtle/40' : ''
                          }`}
                        >
                          <td className="py-3 px-4 font-mono font-bold text-fg-emphasized">
                            {st.reference_doc_id}
                            <div className="text-[10px] text-fg-subtle font-sans tabular-nums">
                              {new Date(st.timestamp).toLocaleDateString('en-IN')}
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
                              {st.entry_type}
                            </span>
                          </td>

                          <td className="py-3 px-4 font-semibold text-fg-emphasized">
                            {sku?.name || 'FMCG Product'}
                            <div className="text-[10px] text-fg-subtle">{comp?.name || 'Principal'}</div>
                          </td>

                          <td
                            className={`py-3 px-4 text-right font-mono font-bold text-sm tabular-nums ${
                              isInward ? 'text-success-fg' : 'text-brand-fg'
                            }`}
                          >
                            {signedDelta >= 0 ? `+${signedDelta}` : signedDelta}
                            {st.variance_quantity ? (
                              <div className="text-[10px] text-destructive-fg font-normal">
                                Var: {st.variance_quantity}
                              </div>
                            ) : null}
                          </td>

                          <td className="py-3 px-4 font-mono text-fg-muted">
                            {st.vehicle_number || 'Depot Dock'}
                          </td>

                          <td className="py-3 px-4 font-medium text-fg">
                            {st.recipient_name || 'Principal Factory'}
                            {st.recipient_type && (
                              <div className="text-[10px] text-fg-subtle uppercase">{st.recipient_type}</div>
                            )}
                          </td>

                          <td className="py-3 px-4">
                            <div className="flex flex-col gap-0.5">
                              <span
                                className={`${
                                  st.ack_status === 'RECEIVED'
                                    ? THEME_CLASSES.badgeSuccess
                                    : st.ack_status === 'DISPUTED'
                                    ? THEME_CLASSES.badgeAlert
                                    : THEME_CLASSES.badgePending
                                } w-max`}
                              >
                                {st.ack_status || 'RECEIVED'}
                              </span>

                              {st.ack_type && (
                                <span className="text-[10px] text-fg-subtle font-mono">
                                  Via: {st.ack_type}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="py-3 px-4 text-right space-x-1">
                            {st.entry_type === 'DISPATCH_OUT' && st.ack_status === 'PENDING' && (
                              <button
                                onClick={() => {
                                  setSelectedEntryForAckModal(st);
                                  setReceiverNameInput(st.recipient_name || '');
                                }}
                                className={`${THEME_CLASSES.buttonPrimary} !px-2.5 !py-1 !text-[10px]`}
                              >
                                Capture Proof
                              </button>
                            )}

                            {st.ack_status !== 'DISPUTED' && (
                              <button
                                onClick={() => {
                                  setDisputingEntry(st);
                                  setDisputeReasonText('');
                                }}
                                className={`${THEME_CLASSES.buttonDestructiveSubtle} !px-2 !py-1 !text-[10px]`}
                              >
                                Flag Dispute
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
                  placeholder="e.g. Commission Agent Amit Kumar / Authorized Rep"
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
      {inwardingPO && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} border-success-border max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-5`}>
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
                    Principal Supplier: <strong className="text-fg-emphasized">{inwardingPO.company_name}</strong> | Location: <strong className="text-success-fg">{currentDepot.name}</strong>
                  </p>
                </div>
              </div>
              <button
                onClick={() => setInwardingPO(null)}
                className={THEME_CLASSES.buttonSecondary}
              >
                ✕
              </button>
            </div>

            {/* SKU Breakdown Table */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-fg">
                Factory Consignment Line Items ({inwardingPO.items.length} SKUs):
              </div>
              <div className={THEME_CLASSES.tableWrapper}>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className={THEME_CLASSES.tableHeadRow}>
                        <th className="py-2.5 px-3">SKU Code</th>
                        <th className="py-2.5 px-3">Product Name</th>
                        <th className="py-2.5 px-3 text-right">Inward Qty</th>
                        <th className="py-2.5 px-3 text-right">Landing Rate</th>
                        <th className="py-2.5 px-3 text-right">Line Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border text-fg">
                      {inwardingPO.items.map((it: any, idx: number) => (
                        <tr key={idx} className={`${THEME_CLASSES.tableRow} text-[11px] font-mono`}>
                          <td className="py-2 px-3 font-bold text-brand-fg">{it.sku_code}</td>
                          <td className="py-2 px-3 font-sans font-semibold text-fg-emphasized">{it.sku_name}</td>
                          <td className="py-2 px-3 text-right font-bold text-warning-fg tabular-nums">{it.demanded_quantity.toLocaleString()} pcs</td>
                          <td className="py-2 px-3 text-right text-fg-muted tabular-nums">₹{it.master_landing_price}</td>
                          <td className="py-2 px-3 text-right font-bold text-success-fg tabular-nums">₹{it.total_amount.toLocaleString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Dock Receipt Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block text-fg-muted mb-1 font-semibold">Factory Delivery Challan / LR #</label>
                <input
                  type="text"
                  value={poDockChallan}
                  onChange={(e) => setPoDockChallan(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full p-2.5 font-mono`}
                  required
                />
              </div>
              <div>
                <label className="block text-fg-muted mb-1 font-semibold">Transporter Truck / Vehicle #</label>
                <input
                  type="text"
                  value={poDockVehicle}
                  onChange={(e) => setPoDockVehicle(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full p-2.5 font-mono`}
                  required
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="block text-fg-muted mb-1 font-semibold">Dock Inspection & Seal Verification Notes</label>
              <textarea
                rows={2}
                value={poDockNotes}
                onChange={(e) => setPoDockNotes(e.target.value)}
                className={`${THEME_CLASSES.input} w-full p-2.5`}
              />
            </div>

            <div className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between text-xs tabular-nums">
              <div>
                <span className="text-fg-muted">Total Inward Units: </span>
                <strong className="text-warning-fg font-mono text-sm">{inwardingPO.total_quantity.toLocaleString()} pcs</strong>
              </div>
              <div>
                <span className="text-fg-muted">Total Depot Stock Asset Value: </span>
                <strong className="text-success-fg font-mono text-sm">₹{inwardingPO.total_amount.toLocaleString('en-IN')}</strong>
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
                    inwardPOStock(
                      inwardingPO.id,
                      selectedDpId,
                      poDockChallan || `CH-${inwardingPO.company_code}-DOCK`,
                      poDockVehicle || 'TRUCK-INWARD',
                      poDockNotes || 'Dock inward verified and inspected.'
                    );
                    setDeliveryBanner({
                      type: 'success',
                      text: `Purchase Order ${inwardingPO.po_number} inwarded: ${inwardingPO.items.length} SKUs (${inwardingPO.total_quantity.toLocaleString()} units) credited to Depot ${currentDepot.name}.`,
                    });
                    setInwardingPO(null);
                    setActiveSubTab('SNAPSHOT');
                  }}
                  className={THEME_CLASSES.buttonSuccess}
                >
                  <CheckCircle2 size={15} /> Confirm Physical Inward & Update Depot Ledger
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================= */}
      {/* MODAL 4: RECORD SINGLE ORDER DELIVERY (OFFLINE SHEET / PROOF) */}
      {/* ============================================================= */}
      {deliveryModalOrder && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} border-success-border max-w-md p-6 space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <h3 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                  <Truck size={18} className="text-success-fg" />
                  Confirm Delivery — {deliveryModalOrder.order_number}
                </h3>
                <p className="text-xs text-fg-muted mt-0.5 tabular-nums">
                  {deliveryModalOrder.retailer_name_raw} • ₹{(deliveryModalOrder.total_amount || 0).toLocaleString('en-IN')}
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

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const res = markOrdersDelivered({
                  orderIds: [deliveryModalOrder.id],
                  deliveredByName: modalDeliveredBy || currentUser?.name || 'Billing Executive',
                  proofRef: modalProofRef,
                  notes: modalNotes,
                  cratesIssued: modalCratesIssued,
                  cratesReturned: modalCratesReturned,
                  onRemoteConflict: (msg) => setDeliveryBanner({ type: 'error', text: msg }),
                });
                setDeliveryBanner({
                  type: res.success ? 'success' : 'error',
                  text: res.message,
                });
                setDeliveryModalOrder(null);
              }}
              className="space-y-3 text-xs"
            >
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
                    placeholder="e.g. SHEET-102 / POD"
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

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setDeliveryModalOrder(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={THEME_CLASSES.buttonSuccess}
                >
                  <CheckCircle2 size={14} /> Mark Delivered &amp; Unlock Invoice
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
