import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '../../data/store';
import { buildUnifiedCrateCustodyRows, CrateCustodyPartyRow } from '../../utils/crateCustody';
import { formatINR } from '../../utils/currency';
import {
  formatCleanCrateNote,
  formatHumanRole,
  formatISTDateTime,
  sortNewestFirst,
} from '../../utils/dateFormat';
import {
  AssetMovementType,
  DEFAULT_CRATE_DEPOSIT_VALUE,
  CRATE_AGING_WARNING_DAYS,
  CRATE_AGING_CRITICAL_DAYS,
  CRATE_HIGH_DEFICIT_THRESHOLD,
} from '../../types';
import { THEME_CLASSES } from '../../theme/tokens';
import {
  Package,
  Warehouse,
  Truck,
  Store,
  RotateCcw,
  AlertTriangle,
  AlertOctagon,
  ArrowUpRight,
  ArrowDownRight,
  CheckCircle2,
  Search,
  FileSpreadsheet,
  Clock,
  Info,
  Scale,
  X,
} from 'lucide-react';

interface CrateTrackingSectionProps {
  selectedDpId: string;
}

export const CrateTrackingSection: React.FC<CrateTrackingSectionProps> = ({ selectedDpId }) => {
  const {
    dispatchPoints,
    retailers,
    distributors,
    users,
    currentUser,
    activeRole,
    returnableAssetLedger,
    recordCrateMovement,
    getCrateAgingInfo,
  } = useAppStore();

  const consoleRef = useRef<HTMLDivElement | null>(null);
  const currentDepot = dispatchPoints.find((d) => d.id === selectedDpId) || dispatchPoints[0];
  const commissionAgents = users.filter((u) => u.role === 'COMMISSION_AGENT');

  const effectiveRole = activeRole || currentUser?.role || '';
  const canManageCrates = ['ADMIN', 'SUB_ADMIN', 'BILLING', 'DISPATCHER'].includes(effectiveRole);

  const custodyRows = useMemo(
    () =>
      buildUnifiedCrateCustodyRows({
        retailers,
        users,
        distributors,
      }),
    [retailers, users, distributors]
  );

  // Console state (supports all 5 Dispatch Points + all 3 party types + ISSUED / RETURNED / AUDIT_ADJUSTMENT)
  const [consoleDpId, setConsoleDpId] = useState<string>(selectedDpId || dispatchPoints[0]?.id || '');
  const [consoleMovementType, setConsoleMovementType] = useState<AssetMovementType>('RETURNED');
  const [consolePartyType, setConsolePartyType] = useState<
    'ALL' | 'COMMISSION_AGENT' | 'DISTRIBUTOR' | 'RETAILER'
  >('ALL');
  const [consolePartyKey, setConsolePartyKey] = useState<string>(custodyRows[0]?.key || '');
  const [crateQty, setCrateQty] = useState<number>(10);
  const [adjustedTargetBalance, setAdjustedTargetBalance] = useState<number>(0);
  const [auditReturnToDepotCrates, setAuditReturnToDepotCrates] = useState<number>(0);
  const [crateRefDoc, setCrateRefDoc] = useState<string>('SHEET-CR-2026-01');
  const [crateVehicleNo, setCrateVehicleNo] = useState<string>('');
  const [crateNotes, setCrateNotes] = useState<string>('');
  const [crateFeedback, setCrateFeedback] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Matrix & Ledger filter states
  const [crateCustodyFilter, setCrateCustodyFilter] = useState<
    'ALL' | 'ACTIVE' | 'WARNING' | 'CRITICAL' | 'DEFICIT'
  >('ALL');
  const [cratePartyTypeFilter, setCratePartyTypeFilter] = useState<
    'ALL' | 'RETAILER' | 'COMMISSION_AGENT' | 'DISTRIBUTOR'
  >('ALL');
  const [crateSearchQuery, setCrateSearchQuery] = useState<string>('');
  const [ledgerDpScope, setLedgerDpScope] = useState<'ALL' | 'SELECTED'>('ALL');

  // Inline "Close Balance (0)" settlement modal state
  const [settlingParty, setSettlingParty] = useState<CrateCustodyPartyRow | null>(null);
  const [settleDpId, setSettleDpId] = useState<string>(selectedDpId || dispatchPoints[0]?.id || '');
  const [settleTargetBalance, setSettleTargetBalance] = useState<number>(0);
  const [settleEmptiesReturned, setSettleEmptiesReturned] = useState<number>(0);
  const [settleRefDoc, setSettleRefDoc] = useState<string>('');
  const [settleReason, setSettleReason] = useState<string>('');

  useEffect(() => {
    if (selectedDpId && dispatchPoints.some((dp) => dp.id === selectedDpId)) {
      setConsoleDpId(selectedDpId);
      setSettleDpId(selectedDpId);
    } else if (dispatchPoints.length > 0 && !dispatchPoints.some((dp) => dp.id === consoleDpId)) {
      setConsoleDpId(dispatchPoints[0].id);
      setSettleDpId(dispatchPoints[0].id);
    }
  }, [selectedDpId, dispatchPoints, consoleDpId]);

  const consolePartyOptions = useMemo(() => {
    if (consolePartyType === 'ALL') return custodyRows;
    return custodyRows.filter((row) => row.partyType === consolePartyType);
  }, [custodyRows, consolePartyType]);

  useEffect(() => {
    if (consolePartyOptions.length > 0 && !consolePartyOptions.some((p) => p.key === consolePartyKey)) {
      setConsolePartyKey(consolePartyOptions[0].key);
    }
  }, [consolePartyOptions, consolePartyKey]);

  const selectedConsoleParty =
    custodyRows.find((r) => r.key === consolePartyKey) || consolePartyOptions[0] || null;
  const selectedConsoleDepot =
    dispatchPoints.find((d) => d.id === consoleDpId) || currentDepot || dispatchPoints[0];

  // Live Firestore Dispatch Point Crate Pool balances (zero hardcoded 250 pool)
  const depotCrateBalance = Math.max(
    0,
    Number(currentDepot?.available_crates ?? currentDepot?.total_crates ?? 0)
  );
  const depotTotalCrates = Math.max(
    0,
    Number(currentDepot?.total_crates ?? currentDepot?.available_crates ?? 0)
  );
  const consoleDepotAvailable = Math.max(
    0,
    Number(selectedConsoleDepot?.available_crates ?? selectedConsoleDepot?.total_crates ?? 0)
  );
  const totalDepotAvailableCrates = dispatchPoints.reduce(
    (sum, dp) => sum + Math.max(0, Number(dp.available_crates ?? dp.total_crates ?? 0)),
    0
  );
  const totalConfiguredPoolCrates = dispatchPoints.reduce(
    (sum, dp) => sum + Math.max(0, Number(dp.total_crates ?? dp.available_crates ?? 0)),
    0
  );

  const totalAgentCrates = custodyRows
    .filter((r) => r.partyType === 'COMMISSION_AGENT')
    .reduce((sum, r) => sum + r.crate_custody_balance, 0);

  const distributorCount = custodyRows.filter((r) => r.partyType === 'DISTRIBUTOR').length;
  const totalOutletAndDistributorCrates = custodyRows
    .filter((r) => r.partyType !== 'COMMISSION_AGENT')
    .reduce((sum, r) => sum + r.crate_custody_balance, 0);

  const totalSystemCrates =
    totalDepotAvailableCrates + totalAgentCrates + totalOutletAndDistributorCrates;

  // Unified Alerts and Risks across Retailers, CFS (COMMISSION_AGENT), and Distributors
  const partyAlerts = custodyRows.map((party) => {
    const aging = getCrateAgingInfo(party.last_crate_return_date, party.last_crate_issue_date);
    const depositExposure = party.crate_custody_balance * DEFAULT_CRATE_DEPOSIT_VALUE;
    return {
      party,
      aging,
      depositExposure,
    };
  });

  const activeCustodyCount = partyAlerts.filter((a) => a.party.crate_custody_balance > 0).length;
  const warningCount = partyAlerts.filter(
    (a) => a.party.crate_custody_balance > 0 && a.aging.status === 'WARNING'
  ).length;
  const criticalCount = partyAlerts.filter(
    (a) => a.party.crate_custody_balance > 0 && a.aging.status === 'CRITICAL'
  ).length;
  const highDeficitCount = partyAlerts.filter(
    (a) => a.party.crate_custody_balance >= CRATE_HIGH_DEFICIT_THRESHOLD
  ).length;

  const totalLeakageExposure = partyAlerts
    .filter(
      (a) =>
        a.party.crate_custody_balance > 0 &&
        (a.aging.status === 'WARNING' || a.aging.status === 'CRITICAL')
    )
    .reduce((sum, a) => sum + a.depositExposure, 0);

  const handleCrateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageCrates) {
      setCrateFeedback({
        message: 'Read-only access: Only Billing, Dispatcher, or Admin can record crate movements.',
        type: 'error',
      });
      return;
    }

    if (!selectedConsoleParty) {
      setCrateFeedback({ message: 'Please select a party (CFS, Distributor, or Retailer).', type: 'error' });
      return;
    }

    if (!consoleDpId) {
      setCrateFeedback({ message: 'Please select a Dispatch Point.', type: 'error' });
      return;
    }

    if ((consoleMovementType === 'ISSUED' || consoleMovementType === 'RETURNED') && crateQty <= 0) {
      setCrateFeedback({ message: 'Transfer quantity must be at least 1 crate.', type: 'error' });
      return;
    }

    if (
      consoleMovementType === 'AUDIT_ADJUSTMENT' &&
      !crateRefDoc.trim() &&
      !crateNotes.trim()
    ) {
      setCrateFeedback({
        message: 'Please provide a Sheet Reference or Settlement Reason for Audit Adjustment.',
        type: 'error',
      });
      return;
    }

    const actorId = currentUser?.id || 'usr_billing_1';
    const actorName = currentUser?.name || effectiveRole || 'Billing / Dispatcher';

    const res = recordCrateMovement({
      partyType: selectedConsoleParty.partyType,
      partyId: selectedConsoleParty.partyId,
      dispatchPointId: consoleDpId,
      movementType: consoleMovementType,
      quantity: crateQty,
      adjustedBalance: adjustedTargetBalance,
      returnToDepotCrates: auditReturnToDepotCrates,
      referenceDoc: crateRefDoc.trim() || undefined,
      vehicleNumber: crateVehicleNo.trim() || undefined,
      notes: crateNotes.trim() || undefined,
      actorUserId: actorId,
      actorName,
    });

    setCrateFeedback({
      message: res.message,
      type: res.success ? 'success' : 'error',
    });

    if (res.success) {
      setCrateRefDoc(`SHEET-CR-${Date.now().toString().slice(-4)}`);
      setCrateNotes('');
      if (consoleMovementType === 'AUDIT_ADJUSTMENT') {
        setAuditReturnToDepotCrates(0);
      }
    }
  };

  const handleOpenGateInReturn = (party: CrateCustodyPartyRow) => {
    setConsolePartyType('ALL');
    setConsolePartyKey(party.key);
    setConsoleMovementType('RETURNED');
    setConsoleDpId(selectedDpId || dispatchPoints[0]?.id || '');
    setCrateQty(Math.max(1, party.crate_custody_balance));
    setCrateNotes(`Direct empty crate gate-in from ${party.name}`);
    consoleRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleOpenSettleModal = (party: CrateCustodyPartyRow) => {
    setSettlingParty(party);
    setSettleDpId(selectedDpId || dispatchPoints[0]?.id || '');
    setSettleTargetBalance(0);
    setSettleEmptiesReturned(0);
    setSettleRefDoc(`SETTLE-${Date.now().toString().slice(-4)}`);
    setSettleReason(`Direct balance closure for ${party.name}`);
  };

  const handleConfirmSettlement = (e: React.FormEvent) => {
    e.preventDefault();
    if (!settlingParty) return;
    const res = recordCrateMovement({
      partyType: settlingParty.partyType,
      partyId: settlingParty.partyId,
      dispatchPointId: settleDpId,
      movementType: 'AUDIT_ADJUSTMENT',
      adjustedBalance: settleTargetBalance,
      returnToDepotCrates: settleEmptiesReturned,
      referenceDoc: settleRefDoc.trim(),
      notes: settleReason.trim(),
      actorUserId: currentUser?.id || 'usr_billing_1',
      actorName: currentUser?.name || effectiveRole || 'Billing Executive',
    });
    setCrateFeedback({
      message: res.message,
      type: res.success ? 'success' : 'error',
    });
    if (res.success) {
      setSettlingParty(null);
    }
  };

  // Filtered Custody Rows
  const filteredPartyRows = partyAlerts.filter(({ party, aging }) => {
    if (cratePartyTypeFilter !== 'ALL' && party.partyType !== cratePartyTypeFilter) return false;
    if (crateCustodyFilter === 'ACTIVE' && party.crate_custody_balance <= 0) return false;
    if (crateCustodyFilter === 'WARNING' && (party.crate_custody_balance <= 0 || aging.status !== 'WARNING'))
      return false;
    if (crateCustodyFilter === 'CRITICAL' && (party.crate_custody_balance <= 0 || aging.status !== 'CRITICAL'))
      return false;
    if (crateCustodyFilter === 'DEFICIT' && party.crate_custody_balance < CRATE_HIGH_DEFICIT_THRESHOLD)
      return false;

    if (crateSearchQuery.trim()) {
      const q = crateSearchQuery.toLowerCase();
      return (
        party.name.toLowerCase().includes(q) ||
        party.code.toLowerCase().includes(q) ||
        party.phone.toLowerCase().includes(q) ||
        party.sublabel.toLowerCase().includes(q) ||
        party.partyType.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const displayedLedgerEntries = useMemo(() => {
    const base =
      ledgerDpScope === 'SELECTED'
        ? returnableAssetLedger.filter((e) => e.dispatch_point_id === selectedDpId)
        : returnableAssetLedger;
    return sortNewestFirst(base).slice(0, 40);
  }, [returnableAssetLedger, ledgerDpScope, selectedDpId]);

  // Simulated after-balances for preview
  const simPartyBefore = selectedConsoleParty?.crate_custody_balance || 0;
  const simPartyAfter =
    consoleMovementType === 'ISSUED'
      ? simPartyBefore + Math.max(0, crateQty)
      : consoleMovementType === 'RETURNED'
      ? Math.max(0, simPartyBefore - Math.max(0, crateQty))
      : Math.max(0, adjustedTargetBalance);
  const simDepotAfter =
    consoleMovementType === 'ISSUED'
      ? Math.max(0, consoleDepotAvailable - Math.max(0, crateQty))
      : consoleMovementType === 'RETURNED'
      ? consoleDepotAvailable + Math.max(0, crateQty)
      : consoleDepotAvailable + Math.max(0, auditReturnToDepotCrates);

  return (
    <div className="space-y-6">
      {/* Top Crate KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className={`${THEME_CLASSES.card} p-4 space-y-1`}>
          <div className="text-[11px] font-semibold text-fg-muted flex items-center gap-1.5">
            <Package size={14} className="text-warning-fg" /> Total Active Crates
          </div>
          <div className="text-2xl font-bold text-fg-emphasized font-mono tabular-nums">
            {totalSystemCrates}
          </div>
          <div className="text-[10px] text-fg-subtle">
            Depots ({totalDepotAvailableCrates}) + Field ({totalAgentCrates + totalOutletAndDistributorCrates}) • Pool {totalConfiguredPoolCrates}
          </div>
        </div>

        <div className={`${THEME_CLASSES.card} p-4 space-y-1`}>
          <div className="text-[11px] font-semibold text-fg-muted flex items-center gap-1.5">
            <Warehouse size={14} className="text-brand-fg" /> {currentDepot?.code || 'Depot'} Dock Available
          </div>
          <div className="text-2xl font-bold text-brand-fg font-mono tabular-nums">
            {depotCrateBalance}{' '}
            <span className="text-xs font-normal text-fg-subtle">/ {depotTotalCrates}</span>
          </div>
          <div className="text-[10px] text-fg-subtle">
            Live physical stock at {currentDepot?.name || 'Selected Depot'}
          </div>
        </div>

        <div className={`${THEME_CLASSES.card} p-4 space-y-1`}>
          <div className="text-[11px] font-semibold text-fg-muted flex items-center gap-1.5">
            <Truck size={14} className="text-info-fg" /> In Field / CFS Custody
          </div>
          <div className="text-2xl font-bold text-info-fg font-mono tabular-nums">{totalAgentCrates}</div>
          <div className="text-[10px] text-fg-subtle">Across {commissionAgents.length} Commission Agents</div>
        </div>

        <div className={`${THEME_CLASSES.card} p-4 space-y-1`}>
          <div className="text-[11px] font-semibold text-fg-muted flex items-center gap-1.5">
            <Store size={14} className="text-success-fg" /> Outlets &amp; Distributors
          </div>
          <div className="text-2xl font-bold text-success-fg font-mono tabular-nums">
            {totalOutletAndDistributorCrates}
          </div>
          <div className="text-[10px] text-fg-subtle">
            Across {retailers.length} outlets &amp; {distributorCount} distributors
          </div>
        </div>

        <div className="p-4 bg-destructive-subtle border border-destructive-border rounded-xl space-y-1">
          <div className="text-[11px] font-semibold text-destructive-fg flex items-center gap-1.5">
            <AlertOctagon size={14} className="text-destructive-fg" /> Leakage Risk Exposure
          </div>
          <div className="text-2xl font-bold text-destructive-fg font-mono tabular-nums">
            {formatINR(totalLeakageExposure)}
          </div>
          <div className="text-[10px] text-destructive-fg/80">
            {criticalCount} Critical (15d+) | {warningCount} Warning (10d+)
          </div>
        </div>
      </div>

      {/* Live Multi-Dispatch-Point Crate Pool Strip */}
      {dispatchPoints.length > 0 && (
        <div className={`${THEME_CLASSES.card} p-3.5 space-y-2`}>
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-fg-emphasized flex items-center gap-1.5">
              <Warehouse size={14} className="text-brand-fg" /> Live Crate Pools Across Dispatch Points ({dispatchPoints.length})
            </span>
            <span className="text-[10px] text-fg-muted">
              Click any depot to target it in Dock Gate Operations
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {dispatchPoints.map((dp) => {
              const avail = Math.max(0, Number(dp.available_crates ?? dp.total_crates ?? 0));
              const total = Math.max(0, Number(dp.total_crates ?? dp.available_crates ?? 0));
              const isSelectedConsole = consoleDpId === dp.id;
              return (
                <button
                  key={dp.id}
                  type="button"
                  onClick={() => setConsoleDpId(dp.id)}
                  className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                    isSelectedConsole
                      ? 'bg-brand-subtle border-brand-border'
                      : 'bg-muted border-border hover:border-brand-border'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-mono">
                    <span className="font-bold text-fg-emphasized">{dp.code}</span>
                    {dp.is_central_warehouse && (
                      <span className="text-[9px] text-success-fg font-bold">HUB</span>
                    )}
                  </div>
                  <div className="text-[11px] font-semibold text-fg truncate mt-0.5">{dp.name}</div>
                  <div className="font-mono tabular-nums text-xs font-bold mt-1 text-brand-fg">
                    {avail} <span className="text-[10px] font-normal text-fg-subtle">/ {total} pool</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Notification Banner if Leakage Alert */}
      {(criticalCount > 0 || warningCount > 0) && (
        <div className="p-3.5 bg-warning-subtle border border-warning-border rounded-xl flex items-start gap-3 text-xs">
          <AlertTriangle size={18} className="text-warning-fg shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-bold text-warning-fg">
              Crate Leakage &amp; Aging Threshold Alert Active ({CRATE_AGING_WARNING_DAYS} Days Warning /{' '}
              {CRATE_AGING_CRITICAL_DAYS} Days Critical Alert)
            </div>
            <div className="text-fg text-[11px] leading-relaxed">
              {criticalCount > 0 && (
                <span className="font-bold text-destructive-fg">
                  {criticalCount} party/outlet(s) hold crates past the 15-day critical leakage deadline.{' '}
                </span>
              )}
              {warningCount > 0 && (
                <span>{warningCount} party/outlet(s) have crossed the 10-day soft warning threshold. </span>
              )}
              Billing Executives &amp; Dispatchers can log direct sheet returns or close balances below.
            </div>
          </div>
        </div>
      )}

      {/* Two-Column Grid: Left = Direct Dock Gate & BE Sheet Entry Console, Right = CFS Van Balances */}
      <div ref={consoleRef} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className={`lg:col-span-2 ${THEME_CLASSES.card} p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div>
              <span className="text-[10px] font-mono text-warning-fg font-bold uppercase">
                Dock Gate &amp; Offline BE Sheet Operations
              </span>
              <h3 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <RotateCcw size={16} className="text-warning-fg" />
                Record Cross-Depot Crate Movement &amp; Settlement
              </h3>
            </div>
            <span className="text-[10px] font-mono text-fg-muted">
              Active Depot:{' '}
              <strong className="text-fg-emphasized">
                {selectedConsoleDepot?.name} ({selectedConsoleDepot?.code})
              </strong>
            </span>
          </div>

          {crateFeedback && (
            <div
              className={`p-3 rounded-xl text-xs flex items-center justify-between border ${
                crateFeedback.type === 'success'
                  ? 'bg-success-subtle border-success-border text-success-fg'
                  : 'bg-destructive-subtle border-destructive-border text-destructive-fg'
              }`}
            >
              <span className="font-medium">{crateFeedback.message}</span>
              <button
                type="button"
                onClick={() => setCrateFeedback(null)}
                className="text-fg-muted hover:text-fg p-1 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          )}

          <form onSubmit={handleCrateSubmit} className="space-y-4 text-xs">
            {/* Operation Type (ISSUED, RETURNED, AUDIT_ADJUSTMENT) */}
            <div>
              <label className="block text-[11px] font-semibold text-fg mb-1.5">
                Operation Type
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setConsoleMovementType('ISSUED')}
                  className={`p-3 rounded-xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                    consoleMovementType === 'ISSUED'
                      ? 'bg-brand-subtle border-brand-border text-brand-fg'
                      : 'bg-muted border-border text-fg-muted hover:text-fg'
                  }`}
                >
                  <span className="font-bold text-fg-emphasized flex items-center gap-1.5">
                    <ArrowUpRight size={14} className="text-brand-fg" /> Crate Issue
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setConsoleMovementType('RETURNED')}
                  className={`p-3 rounded-xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                    consoleMovementType === 'RETURNED'
                      ? 'bg-success-subtle border-success-border text-success-fg'
                      : 'bg-muted border-border text-fg-muted hover:text-fg'
                  }`}
                >
                  <span className="font-bold text-fg-emphasized flex items-center gap-1.5">
                    <ArrowDownRight size={14} className="text-success-fg" /> Crate Return
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setConsoleMovementType('AUDIT_ADJUSTMENT');
                    setAdjustedTargetBalance(0);
                  }}
                  className={`p-3 rounded-xl border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                    consoleMovementType === 'AUDIT_ADJUSTMENT'
                      ? 'bg-warning-subtle border-warning-border text-warning-fg'
                      : 'bg-muted border-border text-fg-muted hover:text-fg'
                  }`}
                >
                  <span className="font-bold text-fg-emphasized flex items-center gap-1.5">
                    <Scale size={14} className="text-warning-fg" /> Close / Audit Adjust
                  </span>
                </button>
              </div>
            </div>

            {/* Dispatch Point + Party Role + Party Select */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-fg mb-1">
                  {consoleMovementType === 'RETURNED' ? 'Receiving Dispatch Point *' : 'Dispatch Point *'}
                </label>
                <select
                  required
                  value={consoleDpId}
                  onChange={(e) => setConsoleDpId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full font-semibold`}
                >
                  {dispatchPoints.map((dp) => (
                    <option key={dp.id} value={dp.id}>
                      {dp.name} ({dp.code}) — Avail: {Math.max(0, Number(dp.available_crates ?? dp.total_crates ?? 0))}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-fg mb-1">
                  Party Type Filter
                </label>
                <select
                  value={consolePartyType}
                  onChange={(e) =>
                    setConsolePartyType(
                      e.target.value as 'ALL' | 'COMMISSION_AGENT' | 'DISTRIBUTOR' | 'RETAILER'
                    )
                  }
                  className={`${THEME_CLASSES.select} w-full font-semibold`}
                >
                  <option value="ALL">All Parties ({custodyRows.length})</option>
                  <option value="COMMISSION_AGENT">CFS / Commission Agents</option>
                  <option value="DISTRIBUTOR">Distributors</option>
                  <option value="RETAILER">Retail Outlets</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-fg mb-1">
                  Target Party *
                </label>
                <select
                  required
                  value={consolePartyKey}
                  onChange={(e) => setConsolePartyKey(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full font-semibold`}
                >
                  {consolePartyOptions.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name} [{p.partyType === 'COMMISSION_AGENT' ? 'CFS' : p.partyType}] (Bal: {p.crate_custody_balance})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Quantity / Settlement Inputs & Sheet Ref */}
            {consoleMovementType === 'AUDIT_ADJUSTMENT' ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-fg mb-1">
                    New Target Custody Balance *
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={adjustedTargetBalance}
                    onChange={(e) => setAdjustedTargetBalance(Math.max(0, parseInt(e.target.value) || 0))}
                    className={`${THEME_CLASSES.input} w-full font-mono font-bold tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-fg mb-1">
                    Empties Returned to Depot
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={auditReturnToDepotCrates}
                    onChange={(e) =>
                      setAuditReturnToDepotCrates(Math.max(0, parseInt(e.target.value) || 0))
                    }
                    className={`${THEME_CLASSES.input} w-full font-mono font-bold tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-fg mb-1">
                    Sheet / Audit Ref # *
                  </label>
                  <input
                    type="text"
                    required
                    value={crateRefDoc}
                    onChange={(e) => setCrateRefDoc(e.target.value)}
                    placeholder="e.g. AUDIT-2026-01"
                    className={`${THEME_CLASSES.input} w-full font-mono`}
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold text-fg">
                      Quantity (Crates) *
                    </label>
                    <span className="text-[10px] font-mono tabular-nums text-fg-muted">
                      Depot Avail: <strong className="text-brand-fg">{consoleDepotAvailable}</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      value={crateQty}
                      onChange={(e) => setCrateQty(Math.max(1, parseInt(e.target.value) || 0))}
                      className={`${THEME_CLASSES.input} w-full font-mono font-bold tabular-nums`}
                    />
                    {[10, 25].map((step) => (
                      <button
                        key={step}
                        type="button"
                        onClick={() => setCrateQty((q) => q + step)}
                        className={`${THEME_CLASSES.buttonSecondary} font-mono font-bold shrink-0`}
                      >
                        +{step}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-fg mb-1">
                    Sheet / Gate Pass Ref # (Optional)
                  </label>
                  <input
                    type="text"
                    value={crateRefDoc}
                    onChange={(e) => setCrateRefDoc(e.target.value)}
                    placeholder="e.g. SHEET-CR-2026-01"
                    className={`${THEME_CLASSES.input} w-full font-mono`}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-fg mb-1">
                    Vehicle / Van Number (Optional)
                  </label>
                  <input
                    type="text"
                    value={crateVehicleNo}
                    onChange={(e) => setCrateVehicleNo(e.target.value)}
                    placeholder="e.g. DL-01-V-8841"
                    className={`${THEME_CLASSES.input} w-full font-mono`}
                  />
                </div>
              </div>
            )}

            {/* Notes / Reason */}
            <div>
              <label className="block text-[11px] font-semibold text-fg mb-1">
                {consoleMovementType === 'AUDIT_ADJUSTMENT'
                  ? 'Settlement / Audit Adjustment Reason *'
                  : 'Operation Notes & Offline Dispatch Sheet Remarks'}
              </label>
              <input
                type="text"
                required={consoleMovementType === 'AUDIT_ADJUSTMENT'}
                value={crateNotes}
                onChange={(e) => setCrateNotes(e.target.value)}
                placeholder={
                  consoleMovementType === 'AUDIT_ADJUSTMENT'
                    ? 'e.g. Physical audit verified, balance settled via cash deposit / write-off'
                    : 'e.g. Offline dispatcher sheet return verified at dock'
                }
                className={`${THEME_CLASSES.input} w-full`}
              />
            </div>

            {/* Live Simulation Preview */}
            <div className="p-3 bg-muted border border-border rounded-xl text-xs space-y-1 text-fg">
              <div className="font-bold text-fg-muted flex items-center justify-between text-[11px]">
                <span>Custody &amp; Cross-Depot Pool Impact Preview:</span>
                <span className="text-warning-fg font-mono tabular-nums">
                  Deposit Impact: ₹
                  {(
                    Math.abs(simPartyAfter - simPartyBefore) * DEFAULT_CRATE_DEPOSIT_VALUE
                  ).toLocaleString('en-IN')}
                </span>
              </div>
              <div className="flex justify-between">
                <span>
                  Depot ({selectedConsoleDepot?.code || 'Selected'}) Available Stock:
                </span>
                <span className="font-mono tabular-nums">
                  {consoleDepotAvailable} →{' '}
                  <strong
                    className={
                      simDepotAfter < consoleDepotAvailable
                        ? 'text-destructive-fg'
                        : simDepotAfter > consoleDepotAvailable
                        ? 'text-success-fg'
                        : 'text-fg-emphasized'
                    }
                  >
                    {simDepotAfter}
                  </strong>
                </span>
              </div>
              {selectedConsoleParty && (
                <div className="flex justify-between">
                  <span>
                    Party ({selectedConsoleParty.name}) Custody Balance:
                  </span>
                  <span className="font-mono tabular-nums">
                    {simPartyBefore} →{' '}
                    <strong
                      className={
                        simPartyAfter > simPartyBefore
                          ? 'text-warning-fg'
                          : simPartyAfter === 0
                          ? 'text-success-fg'
                          : 'text-brand-fg'
                      }
                    >
                      {simPartyAfter}
                    </strong>
                  </span>
                </div>
              )}
            </div>

            {/* Submit Button */}
            <div className="flex justify-end pt-2 border-t border-border">
              <button
                type="submit"
                disabled={!canManageCrates}
                className={THEME_CLASSES.buttonPrimary}
              >
                <CheckCircle2 size={15} />{' '}
                {consoleMovementType === 'AUDIT_ADJUSTMENT'
                  ? 'Settle Balance & Write Audit Ledger'
                  : 'Execute Crate Movement & Sync Firestore'}
              </button>
            </div>
          </form>
        </div>

        {/* Commission Agent Van Balances Panel */}
        <div className={`${THEME_CLASSES.card} p-5 space-y-3 flex flex-col justify-between`}>
            <div className="flex items-center justify-between border-b border-border pb-2.5">
              <div className="font-bold text-fg-emphasized text-xs flex items-center gap-1.5">
                <Truck size={15} className="text-info-fg" />
                Commission Agent (CFS) Custody
              </div>
              <span className={THEME_CLASSES.badgeInfo}>{commissionAgents.length} Agents</span>
            </div>
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {commissionAgents.map((ag) => {
                const row = custodyRows.find((r) => r.partyType === 'COMMISSION_AGENT' && r.partyId === ag.id);
                return (
                  <div
                    key={ag.id}
                    className="p-3 bg-muted border border-border rounded-xl flex items-center justify-between"
                  >
                    <div>
                      <div className="font-bold text-fg-emphasized text-xs">{ag.name}</div>
                      <div className="text-[10px] text-fg-muted font-mono">
                        {ag.mobile_number || 'Mobile Agent'}
                      </div>
                      <div className="text-[10px] text-info-fg mt-0.5">
                        {ag.beat_name || 'Assigned FMCG Beat'}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono tabular-nums text-sm font-bold text-warning-fg">
                        {ag.crate_custody_balance || 0}
                      </div>
                      <div className="text-[10px] text-fg-subtle">crates in custody</div>
                      {row && canManageCrates && (
                        <button
                          type="button"
                          onClick={() => handleOpenGateInReturn(row)}
                          className="mt-1 text-[10px] px-2 py-0.5 rounded-md bg-surface hover:bg-elevated text-brand-fg border border-border font-semibold cursor-pointer"
                        >
                          Gate-In Empties →
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
        </div>
      </div>

      {/* Crate Custody & Leakage Risk Matrix */}
      <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-border pb-3">
          <div>
            <span className="text-[10px] font-mono text-warning-fg font-bold uppercase">
              Audit &amp; Enforcement Matrix
            </span>
            <h3 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
              <Store size={16} className="text-warning-fg" />
              Party &amp; Outlet Crate Custody, Aging &amp; Settlement
            </h3>
          </div>

          {/* Filter Tabs */}
          <div className="flex items-center gap-1.5 flex-wrap text-xs">
            <button
              type="button"
              onClick={() => setCrateCustodyFilter('ALL')}
              className={`px-3 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                crateCustodyFilter === 'ALL'
                  ? 'bg-brand-solid text-white'
                  : 'bg-surface text-fg-muted hover:text-fg border border-border'
              }`}
            >
              All Parties ({custodyRows.length})
            </button>

            <button
              type="button"
              onClick={() => setCrateCustodyFilter('ACTIVE')}
              className={`px-3 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                crateCustodyFilter === 'ACTIVE'
                  ? 'bg-success-solid text-white'
                  : 'bg-surface text-success-fg hover:bg-muted border border-border'
              }`}
            >
              Active Custody ({activeCustodyCount})
            </button>

            <button
              type="button"
              onClick={() => setCrateCustodyFilter('WARNING')}
              className={`px-3 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                crateCustodyFilter === 'WARNING'
                  ? 'bg-warning-solid text-white'
                  : 'bg-surface text-warning-fg hover:bg-muted border border-border'
              }`}
            >
              10-14d Warning ({warningCount})
            </button>

            <button
              type="button"
              onClick={() => setCrateCustodyFilter('CRITICAL')}
              className={`px-3 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                crateCustodyFilter === 'CRITICAL'
                  ? 'bg-destructive-solid text-white'
                  : 'bg-surface text-destructive-fg hover:bg-muted border border-border'
              }`}
            >
              15d+ Critical ({criticalCount})
            </button>

            <button
              type="button"
              onClick={() => setCrateCustodyFilter('DEFICIT')}
              className={`px-3 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                crateCustodyFilter === 'DEFICIT'
                  ? 'bg-info-solid text-white'
                  : 'bg-surface text-info-fg hover:bg-muted border border-border'
              }`}
            >
              High Deficit 30+ ({highDeficitCount})
            </button>
          </div>
        </div>

        {/* Search & Party Role Filter */}
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-2.5 text-fg-subtle" />
            <input
              type="text"
              placeholder="Search party by name, phone, user/store code, or beat route..."
              value={crateSearchQuery}
              onChange={(e) => setCrateSearchQuery(e.target.value)}
              className={`${THEME_CLASSES.input} w-full pl-9`}
            />
          </div>
          <select
            value={cratePartyTypeFilter}
            onChange={(e) => setCratePartyTypeFilter(e.target.value as typeof cratePartyTypeFilter)}
            className={`${THEME_CLASSES.select} sm:w-52 font-semibold`}
            aria-label="Filter by party role"
          >
            <option value="ALL">All Party Types ({custodyRows.length})</option>
            <option value="COMMISSION_AGENT">CFS / Commission Agents ({commissionAgents.length})</option>
            <option value="DISTRIBUTOR">Distributors ({distributorCount})</option>
            <option value="RETAILER">Retail Outlets ({retailers.length})</option>
          </select>
        </div>

        {/* Custody Matrix Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className={THEME_CLASSES.tableHeadRow}>
                <th className="py-2.5 px-3">Party / Outlet / Beat</th>
                <th className="py-2.5 px-3">Contact</th>
                <th className="py-2.5 px-3 text-right">Crates in Custody</th>
                <th className="py-2.5 px-3">Aging Status</th>
                <th className="py-2.5 px-3">Days Held</th>
                <th className="py-2.5 px-3">Last Return</th>
                <th className="py-2.5 px-3 text-right">Deposit Exposure</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="text-fg">
              {filteredPartyRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-fg-subtle">
                    No parties or outlets match the selected filter criteria.
                  </td>
                </tr>
              ) : (
                filteredPartyRows.map(({ party, aging, depositExposure }) => (
                  <tr key={party.key} className={THEME_CLASSES.tableRow}>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-fg-emphasized">{party.name}</span>
                        <span
                          className={
                            party.partyType === 'COMMISSION_AGENT'
                              ? THEME_CLASSES.badgeInfo
                              : party.partyType === 'DISTRIBUTOR'
                              ? THEME_CLASSES.badgePending
                              : THEME_CLASSES.badgeNeutral
                          }
                        >
                          {party.partyType === 'COMMISSION_AGENT' ? 'CFS' : party.partyType}
                        </span>
                      </div>
                      <div className="text-[10px] text-fg-muted">
                        {party.sublabel} • Code: {party.code}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-fg-muted">
                      {party.phone || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                      <span
                        className={`text-sm ${
                          party.crate_custody_balance >= CRATE_HIGH_DEFICIT_THRESHOLD
                            ? 'text-destructive-fg'
                            : party.crate_custody_balance > 0
                            ? 'text-warning-fg'
                            : 'text-fg-subtle'
                        }`}
                      >
                        {party.crate_custody_balance}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      {party.crate_custody_balance === 0 ? (
                        <span className={THEME_CLASSES.badgeNeutral}>CLEAR</span>
                      ) : aging.status === 'CRITICAL' ? (
                        <span className={THEME_CLASSES.badgeAlert}>
                          <AlertTriangle size={11} /> 15d+ CRITICAL
                        </span>
                      ) : aging.status === 'WARNING' ? (
                        <span className={THEME_CLASSES.badgePending}>
                          <Clock size={11} /> 10-14d WARNING
                        </span>
                      ) : (
                        <span className={THEME_CLASSES.badgeSuccess}>HEALTHY</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[11px] text-fg-muted">
                      {party.crate_custody_balance > 0 ? `${aging.daysHeld} days` : '0 days'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[10px] text-fg-subtle whitespace-nowrap tabular-nums">
                      {formatISTDateTime(party.last_crate_return_date, 'No return logged')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-fg">
                      {formatINR(depositExposure)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      {canManageCrates ? (
                        party.crate_custody_balance > 0 ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenGateInReturn(party)}
                              className={`${THEME_CLASSES.buttonSecondary} !px-2 !py-1 !text-[10px] text-success-fg`}
                            >
                              Gate-In Return
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenSettleModal(party)}
                              className={`${THEME_CLASSES.buttonDestructiveSubtle} !px-2 !py-1 !text-[10px]`}
                            >
                              Close Balance (0)
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setConsolePartyType('ALL');
                              setConsolePartyKey(party.key);
                              setConsoleMovementType('ISSUED');
                              setConsoleDpId(selectedDpId || dispatchPoints[0]?.id || '');
                              consoleRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }}
                            className={`${THEME_CLASSES.buttonSecondary} !px-2 !py-1 !text-[10px]`}
                          >
                            Issue Crates
                          </button>
                        )
                      ) : (
                        <span className="text-[10px] text-fg-subtle italic">View Only</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Returnable Asset Ledger Audit Trail */}
      <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <span className="text-[10px] font-mono text-brand-fg font-bold uppercase">
              Chronological Ledger
            </span>
            <h3 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
              <FileSpreadsheet size={16} className="text-brand-fg" />
              Returnable Asset Movement Trail ({returnableAssetLedger.length} Movements)
            </h3>
          </div>
          <div className="flex items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setLedgerDpScope('ALL')}
              className={`px-2.5 py-1 rounded-lg font-semibold border cursor-pointer ${
                ledgerDpScope === 'ALL'
                  ? 'bg-brand-solid text-white border-brand-solid'
                  : 'bg-surface text-fg-muted border-border'
              }`}
            >
              All Dispatch Points
            </button>
            <button
              type="button"
              onClick={() => setLedgerDpScope('SELECTED')}
              className={`px-2.5 py-1 rounded-lg font-semibold border cursor-pointer ${
                ledgerDpScope === 'SELECTED'
                  ? 'bg-brand-solid text-white border-brand-solid'
                  : 'bg-surface text-fg-muted border-border'
              }`}
            >
              {currentDepot?.code || 'Selected'} Only
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className={THEME_CLASSES.tableHeadRow}>
                <th className="py-2.5 px-3">Date / Time</th>
                <th className="py-2.5 px-3">Dispatch Point</th>
                <th className="py-2.5 px-3">Holder Name</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Movement</th>
                <th className="py-2.5 px-3">Linked Order</th>
                <th className="py-2.5 px-3 text-right">Quantity</th>
                <th className="py-2.5 px-3 text-right">Running Balance</th>
                <th className="py-2.5 px-3">Recorded By &amp; Notes</th>
              </tr>
            </thead>
            <tbody className="text-fg">
              {displayedLedgerEntries.map((log) => {
                const dpObj = dispatchPoints.find((d) => d.id === log.dispatch_point_id);
                return (
                  <tr key={log.id} className={THEME_CLASSES.tableRow}>
                    <td className="py-2.5 px-3 font-mono text-[10px] text-fg-subtle whitespace-nowrap tabular-nums">
                      {formatISTDateTime(log.timestamp)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[10px] text-fg-emphasized whitespace-nowrap">
                      {dpObj ? `${dpObj.code}` : log.dispatch_point_id || '—'}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-fg-emphasized">
                      {log.holder_name}
                    </td>
                    <td className="py-2.5 px-3 text-[10px] text-fg-muted whitespace-nowrap">
                      {formatHumanRole(log.holder_type)}
                    </td>
                    <td className="py-2.5 px-3">
                      {log.movement_type === 'ISSUED' ? (
                        <span className={THEME_CLASSES.badgeInfo}>Issued</span>
                      ) : log.movement_type === 'AUDIT_ADJUSTMENT' ? (
                        <span className={THEME_CLASSES.badgePending}>Audit Adj</span>
                      ) : (
                        <span className={THEME_CLASSES.badgeSuccess}>Returned</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-warning-fg text-[11px]">
                      {log.linked_order_number || 'Direct Gate'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-fg-emphasized">
                      {log.quantity}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-warning-fg">
                      {log.running_balance}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-fg-muted max-w-xs truncate">
                      <span className="font-semibold text-fg">
                        {log.recorded_by_user_name || 'Staff'}:
                      </span>{' '}
                      {formatCleanCrateNote({
                        depotLabel: dpObj?.name,
                        orderNumber: log.linked_order_number,
                        rawNotes: log.notes,
                      })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Close / Settle Party Crate Balance */}
      {settlingParty && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-md p-6 space-y-4 border-warning-border`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <h3 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
                  <Scale size={16} className="text-warning-fg" />
                  Close / Settle Crate Balance — {settlingParty.name}
                </h3>
                <p className="text-[11px] text-fg-muted mt-0.5 tabular-nums">
                  Current Custody: <strong className="text-warning-fg">{settlingParty.crate_custody_balance} crates</strong> •{' '}
                  {settlingParty.partyType === 'COMMISSION_AGENT' ? 'CFS' : settlingParty.partyType}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettlingParty(null)}
                className={THEME_CLASSES.buttonSecondary}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleConfirmSettlement} className="space-y-3 text-xs">
              <div>
                <label className="block text-fg-muted mb-1 font-semibold">
                  Dispatch Point (Receiving Depot if empties returned) *
                </label>
                <select
                  required
                  value={settleDpId}
                  onChange={(e) => setSettleDpId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full font-semibold`}
                >
                  {dispatchPoints.map((dp) => (
                    <option key={dp.id} value={dp.id}>
                      {dp.name} ({dp.code}) — Avail: {Math.max(0, Number(dp.available_crates ?? dp.total_crates ?? 0))}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-fg-muted mb-1 font-semibold">
                    Final Custody Balance
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={settleTargetBalance}
                    onChange={(e) => setSettleTargetBalance(Math.max(0, parseInt(e.target.value) || 0))}
                    className={`${THEME_CLASSES.input} w-full font-mono font-bold tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-fg-muted mb-1 font-semibold">
                    Physical Empties Returned
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={settleEmptiesReturned}
                    onChange={(e) => setSettleEmptiesReturned(Math.max(0, parseInt(e.target.value) || 0))}
                    className={`${THEME_CLASSES.input} w-full font-mono font-bold tabular-nums`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-fg-muted mb-1 font-semibold">
                  Sheet / Audit Reference # *
                </label>
                <input
                  type="text"
                  required
                  value={settleRefDoc}
                  onChange={(e) => setSettleRefDoc(e.target.value)}
                  placeholder="e.g. SETTLE-SHEET-104"
                  className={`${THEME_CLASSES.input} w-full font-mono`}
                />
              </div>

              <div>
                <label className="block text-fg-muted mb-1 font-semibold">
                  Settlement Reason / Remarks *
                </label>
                <textarea
                  rows={2}
                  required
                  value={settleReason}
                  onChange={(e) => setSettleReason(e.target.value)}
                  placeholder="e.g. Closed account / deposit settled / physical recount adjustment"
                  className={`${THEME_CLASSES.input} w-full`}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setSettlingParty(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button type="submit" className={THEME_CLASSES.buttonPrimary}>
                  <CheckCircle2 size={14} /> Confirm Settlement
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
