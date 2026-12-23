import React, { useState, useMemo } from 'react';
import { useAppStore } from '../../data/store';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import { resolveDisplayUserCode } from '../../utils/userCode';
import {
  Users,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Zap,
  Calendar,
  RotateCcw,
} from 'lucide-react';

interface UnifiedRaiserItem {
  id: string;
  user_code: string;
  name: string;
  mobile?: string;
  role: 'COMMISSION_AGENT' | 'SALES_EXECUTIVE' | 'DISTRIBUTOR';
  roleTag: string;
  billing_executive_id?: string | null;
}

export const BEAbsenceRemappingTool: React.FC = () => {
  const {
    users,
    distributors = [],
    setBEDelegation,
    clearBEDelegation,
    updateCAAssignments,
  } = useAppStore();

  const billingExecutives = useMemo(
    () => users.filter((u) => u.role === 'BILLING'),
    [users]
  );

  const activeAvailableBEs = useMemo(
    () =>
      billingExecutives.filter(
        (u) => u.is_active !== false && u.leave_status !== 'ON_LEAVE'
      ),
    [billingExecutives]
  );

  const onLeaveBEs = useMemo(
    () => billingExecutives.filter((u) => u.leave_status === 'ON_LEAVE'),
    [billingExecutives]
  );

  const allOrderRaisers = useMemo<UnifiedRaiserItem[]>(() => {
    const list: UnifiedRaiserItem[] = [];

    users
      .filter((u) => u.role === 'COMMISSION_AGENT')
      .forEach((u) => {
        list.push({
          id: u.id,
          user_code: resolveDisplayUserCode(u),
          name: u.name,
          mobile: u.mobile_number,
          role: 'COMMISSION_AGENT',
          roleTag: 'CFS (CA)',
          billing_executive_id: u.billing_executive_id,
        });
      });

    users
      .filter((u) => u.role === 'SALES_EXECUTIVE')
      .forEach((u) => {
        list.push({
          id: u.id,
          user_code: resolveDisplayUserCode(u),
          name: u.name,
          mobile: u.mobile_number,
          role: 'SALES_EXECUTIVE',
          roleTag: 'Sales Exec',
          billing_executive_id: u.billing_executive_id,
        });
      });

    const seen = new Set<string>();
    users
      .filter((u) => u.role === 'DISTRIBUTOR')
      .forEach((u) => {
        seen.add(u.id);
        list.push({
          id: u.id,
          user_code: resolveDisplayUserCode(u),
          name: u.name,
          mobile: u.mobile_number,
          role: 'DISTRIBUTOR',
          roleTag: 'Distributor User',
          billing_executive_id: u.billing_executive_id,
        });
      });

    (distributors || []).forEach((d) => {
      if (!seen.has(d.id)) {
        list.push({
          id: d.id,
          user_code: d.code || 'DIST',
          name: d.name,
          mobile: d.phone,
          role: 'DISTRIBUTOR',
          roleTag: 'Distributor Account',
          billing_executive_id: d.billing_executive_id,
        });
      }
    });

    return list;
  }, [users, distributors]);

  const [mode, setMode] = useState<'TEMPORARY' | 'PERMANENT'>('TEMPORARY');
  const [absentBEId, setAbsentBEId] = useState<string>('');
  const [targetBEId, setTargetBEId] = useState<string>('');
  const [selectedRaiserIds, setSelectedRaiserIds] = useState<string[]>([]);
  const [hasManuallyToggled, setHasManuallyToggled] = useState(false);
  const [absenceReason, setAbsenceReason] = useState<string>('Leave / Temporary Absence');
  const [leaveUntil, setLeaveUntil] = useState<string>('');
  const [isExecuting, setIsExecuting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<{
    title: string;
    detail: string;
  } | null>(null);

  const activeAbsentBEId =
    absentBEId ||
    (activeAvailableBEs.length > 0
      ? activeAvailableBEs[0].id
      : billingExecutives.length > 0
      ? billingExecutives[0].id
      : '');

  const affectedRaisers = useMemo(() => {
    if (!activeAbsentBEId) return [];
    return allOrderRaisers.filter((a) => a.billing_executive_id === activeAbsentBEId);
  }, [allOrderRaisers, activeAbsentBEId]);

  const currentSelectedRaiserIds = hasManuallyToggled
    ? selectedRaiserIds
    : affectedRaisers.map((a) => a.id);

  // Strictly active and NOT ON_LEAVE candidates for cover / reassignment
  const replacementCandidates = useMemo(() => {
    return activeAvailableBEs.filter((b) => b.id !== activeAbsentBEId);
  }, [activeAvailableBEs, activeAbsentBEId]);

  const activeTargetBEId =
    targetBEId &&
    targetBEId !== activeAbsentBEId &&
    replacementCandidates.some((b) => b.id === targetBEId)
      ? targetBEId
      : replacementCandidates.length > 0
      ? replacementCandidates[0].id
      : '';

  const handleAbsentBEChange = (newAbsentId: string) => {
    setAbsentBEId(newAbsentId);
    setSuccessMessage(null);
    setErrorMessage(null);
    setHasManuallyToggled(false);
    setSelectedRaiserIds([]);
    const remaining = activeAvailableBEs.filter((b) => b.id !== newAbsentId);
    setTargetBEId(remaining.length > 0 ? remaining[0].id : '');
  };

  const handleEndLeave = async (beId: string, beName: string) => {
    setErrorMessage(null);
    const res = await clearBEDelegation(beId);
    if (!res.success) {
      setErrorMessage(res.error || 'Failed to restore BE desk.');
      return;
    }
    setSuccessMessage({
      title: 'Leave Ended & Desk Restored',
      detail: `${beName}'s desk is active again with all original orders and CA/Distributor mappings intact.`,
    });
  };

  const handleExecuteReroute = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    if (!activeAbsentBEId) {
      setErrorMessage('Please select the absent Billing Executive.');
      return;
    }
    if (!activeTargetBEId) {
      setErrorMessage('Please select an active, available Stand-in / Target Billing Executive.');
      return;
    }

    const absentObj = billingExecutives.find((b) => b.id === activeAbsentBEId);
    const targetObj = billingExecutives.find((b) => b.id === activeTargetBEId);

    setIsExecuting(true);

    if (mode === 'TEMPORARY') {
      const res = await setBEDelegation({
        absentBeId: activeAbsentBEId,
        delegateBeId: activeTargetBEId,
        reason: absenceReason.trim() || 'Leave / Temporary Absence',
        leaveUntil: leaveUntil.trim() || null,
      });
      if (!res.success) {
        setErrorMessage(res.error || 'Failed to set temporary BE delegation.');
        setIsExecuting(false);
        return;
      }
      setSuccessMessage({
        title: 'Temporary Leave Cover Activated',
        detail: `${absentObj?.name || 'Absent BE'}'s entire desk is now covered by ${targetObj?.name || 'Cover BE'}${leaveUntil ? ` until ${leaveUntil}` : ''}. Permanent CA/Distributor mappings remain untouched.`,
      });
      setLeaveUntil('');
    } else {
      if (currentSelectedRaiserIds.length === 0) {
        setErrorMessage('Please select at least one Order Raiser (CFS / SE / Distributor) to reassign.');
        setIsExecuting(false);
        return;
      }
      const res = updateCAAssignments(currentSelectedRaiserIds, activeTargetBEId, null);
      if (!res.success) {
        setErrorMessage(res.error || 'Failed to permanently reassign order raisers.');
        setIsExecuting(false);
        return;
      }
      setSuccessMessage({
        title: 'Permanent Roster Reassigned',
        detail: `Permanently moved ${currentSelectedRaiserIds.length} order raiser(s) from ${absentObj?.name || 'Previous BE'} to ${targetObj?.name || 'New BE'}.`,
      });
    }

    setIsExecuting(false);
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="card-surface p-4 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-warning-subtle text-warning-fg rounded-xl border border-warning-border">
            <Zap size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-fg-emphasized">
                BE Leave Cover &amp; Desk Handover Tool
              </h2>
              <span className={getStatusBadgeClasses('PENDING')}>
                Non-Destructive Delegation
              </span>
            </div>
            <p className="text-xs text-fg-muted mt-0.5">
              Delegate an absent BE&apos;s queue temporarily without overwriting permanent mappings, or permanently transfer order raisers when rosters change.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <div className="bg-muted border border-border px-3 py-1.5 rounded-xl flex items-center gap-2">
            <Users size={14} className="text-brand-fg" />
            <span className="text-fg-muted">Available BEs:</span>
            <strong className="text-fg-emphasized font-mono tabular-nums">
              {activeAvailableBEs.length} / {billingExecutives.length}
            </strong>
          </div>
        </div>
      </div>

      {/* Active BE Leave & Desk Handovers Banner */}
      {onLeaveBEs.length > 0 && (
        <div className="p-4 bg-warning-subtle/80 border border-warning-border rounded-2xl space-y-2.5 text-xs">
          <div className="font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
            <Calendar size={14} className="text-warning-fg" />
            Active BE Leave &amp; Desk Handovers ({onLeaveBEs.length})
          </div>
          <div className="space-y-2">
            {onLeaveBEs.map((be) => {
              const delegate = billingExecutives.find((u) => u.id === be.delegate_be_id);
              return (
                <div
                  key={be.id}
                  className="p-3 bg-surface border border-warning-border rounded-xl flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-0.5">
                    <div className="font-semibold text-fg-emphasized flex items-center gap-2 flex-wrap">
                      <span>{be.name} ({resolveDisplayUserCode(be)})</span>
                      <ArrowRight size={13} className="text-warning-fg" />
                      <span className="text-brand-fg">
                        Covered by: {delegate ? `${delegate.name} (${resolveDisplayUserCode(delegate)})` : 'No Active Cover'}
                      </span>
                    </div>
                    <div className="text-[11px] text-fg-muted">
                      {be.leave_reason || 'Leave / Temporary Absence'}
                      {be.leave_until ? ` • Until ${be.leave_until}` : ''}
                      {be.delegated_by ? ` • By ${be.delegated_by}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleEndLeave(be.id, be.name)}
                    className={`${THEME_CLASSES.buttonSecondary} text-xs inline-flex items-center gap-1.5 border-success-border text-success-fg hover:bg-success-subtle`}
                  >
                    <RotateCcw size={13} />
                    <span>End Leave &amp; Restore Desk</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl text-destructive-fg text-xs flex items-center justify-between gap-2 font-semibold">
          <span className="flex items-center gap-2">
            <AlertCircle size={15} /> {errorMessage}
          </span>
          <button type="button" onClick={() => setErrorMessage(null)} className="cursor-pointer opacity-80 hover:opacity-100">
            Dismiss
          </button>
        </div>
      )}

      {successMessage && (
        <div className="p-4 bg-success-subtle border border-success-border rounded-2xl text-success-fg text-xs flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-surface rounded-xl border border-success-border text-success-fg">
              <CheckCircle2 size={20} />
            </div>
            <div>
              <div className="font-bold text-fg-emphasized text-sm">
                {successMessage.title}
              </div>
              <div className="mt-0.5">{successMessage.detail}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMessage(null)}
            className={THEME_CLASSES.buttonSecondary}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 card-surface rounded-2xl p-5 space-y-4">
          <div className="border-b border-border pb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-fg-emphasized text-xs uppercase tracking-wider flex items-center gap-2">
              <RefreshCw size={15} className="text-warning-fg" />
              Configure Desk Handover
            </h3>
            <div className="flex items-center gap-1 bg-muted border border-border rounded-lg p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMode('TEMPORARY')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer transition-colors ${
                  mode === 'TEMPORARY' ? 'bg-brand-solid text-white' : 'text-fg-muted hover:text-fg-emphasized'
                }`}
              >
                Temporary Leave Cover
              </button>
              <button
                type="button"
                onClick={() => setMode('PERMANENT')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer transition-colors ${
                  mode === 'PERMANENT' ? 'bg-warning-solid text-white' : 'text-fg-muted hover:text-fg-emphasized'
                }`}
              >
                Permanent Roster Transfer
              </button>
            </div>
          </div>

          <form onSubmit={handleExecuteReroute} className="space-y-4 text-xs">
            <div className="space-y-2">
              <label className="block font-bold text-fg-emphasized text-xs flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-warning-subtle text-warning-fg border border-warning-border flex items-center justify-center text-[10px] font-mono">
                  1
                </span>
                <span>
                  {mode === 'TEMPORARY'
                    ? 'Select Absent Billing Executive (BE on Leave):'
                    : 'Select Source Billing Executive:'}
                </span>
              </label>

              <select
                value={activeAbsentBEId}
                onChange={(e) => handleAbsentBEChange(e.target.value)}
                className={`${THEME_CLASSES.select} w-full font-medium`}
                required
              >
                {billingExecutives.map((be) => {
                  const count = allOrderRaisers.filter((a) => a.billing_executive_id === be.id).length;
                  const statusTag =
                    be.is_active === false
                      ? ' • INACTIVE'
                      : be.leave_status === 'ON_LEAVE'
                      ? ' • ON LEAVE'
                      : '';
                  return (
                    <option key={be.id} value={be.id}>
                      {be.name} ({resolveDisplayUserCode(be)} • {count} Raisers{statusTag})
                    </option>
                  );
                })}
              </select>
            </div>

            {mode === 'PERMANENT' && (
              <div className="bg-muted border border-border rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-fg">
                    Select Order Raisers to Permanently Move ({currentSelectedRaiserIds.length} of {affectedRaisers.length}):
                  </span>
                  {affectedRaisers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setHasManuallyToggled(true);
                        if (currentSelectedRaiserIds.length === affectedRaisers.length) {
                          setSelectedRaiserIds([]);
                        } else {
                          setSelectedRaiserIds(affectedRaisers.map((a) => a.id));
                        }
                      }}
                      className="text-[10px] text-brand-fg hover:underline font-semibold cursor-pointer"
                    >
                      {currentSelectedRaiserIds.length === affectedRaisers.length ? 'Deselect All' : 'Select All'}
                    </button>
                  )}
                </div>

                {affectedRaisers.length === 0 ? (
                  <div className="py-3 text-center text-fg-muted text-xs italic">
                    No order raisers (CFS, SE, or Distributor) are currently assigned to this Billing Executive.
                  </div>
                ) : (
                  <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
                    {affectedRaisers.map((raiser) => {
                      const isChecked = currentSelectedRaiserIds.includes(raiser.id);
                      return (
                        <div
                          key={raiser.id}
                          onClick={() => {
                            setHasManuallyToggled(true);
                            setSelectedRaiserIds((prev) => {
                              const baseList = hasManuallyToggled ? prev : affectedRaisers.map((a) => a.id);
                              return isChecked ? baseList.filter((id) => id !== raiser.id) : [...baseList, raiser.id];
                            });
                          }}
                          className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center justify-between cursor-pointer transition-colors ${
                            isChecked
                              ? 'bg-brand-subtle border-brand-border text-fg-emphasized'
                              : 'bg-surface border-border text-fg-muted hover:text-fg'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {}}
                              className="rounded border-border-strong accent-brand-solid cursor-pointer"
                            />
                            <span className="font-semibold text-xs">{raiser.name}</span>
                            <span className="text-[10px] text-brand-fg font-mono font-bold tabular-nums">
                              {raiser.user_code}
                            </span>
                          </div>
                          <span
                            className={
                              raiser.role === 'COMMISSION_AGENT'
                                ? THEME_CLASSES.badgeBrand
                                : raiser.role === 'SALES_EXECUTIVE'
                                ? THEME_CLASSES.badgeInfo
                                : THEME_CLASSES.badgePending
                            }
                          >
                            {raiser.roleTag}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-3 pt-1">
              <label className="block font-bold text-fg-emphasized text-xs flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-success-subtle text-success-fg border border-success-border flex items-center justify-center text-[10px] font-mono">
                  2
                </span>
                <span>
                  {mode === 'TEMPORARY'
                    ? 'Assign Stand-in Cover Billing Executive:'
                    : 'Assign New Permanent Billing Executive:'}
                </span>
              </label>

              <div>
                <label className="block text-[10px] font-semibold text-fg-muted mb-1">
                  Active Available Billing Executive *
                </label>
                <select
                  value={activeTargetBEId}
                  onChange={(e) => setTargetBEId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full font-medium`}
                  required
                >
                  {replacementCandidates.length === 0 ? (
                    <option value="">No active, available Billing Executives</option>
                  ) : (
                    replacementCandidates.map((be) => (
                      <option key={be.id} value={be.id}>
                        {be.name} ({resolveDisplayUserCode(be)})
                      </option>
                    ))
                  )}
                </select>
              </div>

              {mode === 'TEMPORARY' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-semibold text-fg-muted mb-1">
                      Reason / Handover Note
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Medical leave, cover desk for 3 days"
                      value={absenceReason}
                      onChange={(e) => setAbsenceReason(e.target.value)}
                      className={`${THEME_CLASSES.input} w-full`}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-fg-muted mb-1">
                      Leave Until (Optional)
                    </label>
                    <input
                      type="date"
                      value={leaveUntil}
                      onChange={(e) => setLeaveUntil(e.target.value)}
                      className={`${THEME_CLASSES.input} w-full`}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={
                  isExecuting ||
                  !activeAbsentBEId ||
                  !activeTargetBEId ||
                  (mode === 'PERMANENT' && (affectedRaisers.length === 0 || currentSelectedRaiserIds.length === 0))
                }
                className={`${THEME_CLASSES.buttonPrimary} w-full py-2.5`}
              >
                <Zap size={15} />
                <span>
                  {mode === 'TEMPORARY'
                    ? 'Activate Temporary Leave Cover'
                    : `Permanently Reassign ${currentSelectedRaiserIds.length} Order Raiser(s)`}
                </span>
                <ArrowRight size={14} />
              </button>
            </div>
          </form>
        </div>

        {/* Right Column: Active BE Workload Distribution */}
        <div className="lg:col-span-5 space-y-4">
          <div className="card-surface rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
              <Users size={15} className="text-brand-fg" />
              Current BE Workload Distribution
            </h3>
            <p className="text-[11px] text-fg-muted">
              Live snapshot of CFS, Sales Executive, and Distributor allocations and leave status.
            </p>

            <div className="space-y-2.5 pt-1">
              {billingExecutives.map((be) => {
                const assigned = allOrderRaisers.filter((a) => a.billing_executive_id === be.id);
                const isSelectedAbsent = be.id === activeAbsentBEId;
                const isSelectedTarget = be.id === activeTargetBEId;
                const isOnLeave = be.leave_status === 'ON_LEAVE';
                const isInactive = be.is_active === false;
                const delegate = be.delegate_be_id
                  ? billingExecutives.find((u) => u.id === be.delegate_be_id)
                  : undefined;

                const caCount = assigned.filter((a) => a.role === 'COMMISSION_AGENT').length;
                const seCount = assigned.filter((a) => a.role === 'SALES_EXECUTIVE').length;
                const distCount = assigned.filter((a) => a.role === 'DISTRIBUTOR').length;

                return (
                  <div
                    key={be.id}
                    onClick={() => handleAbsentBEChange(be.id)}
                    className={`p-3 rounded-xl border transition-colors cursor-pointer ${
                      isOnLeave
                        ? 'bg-warning-subtle/60 border-warning-border'
                        : isInactive
                        ? 'bg-muted/60 border-border opacity-70'
                        : isSelectedAbsent
                        ? 'bg-warning-subtle border-warning-border'
                        : isSelectedTarget
                        ? 'bg-success-subtle border-success-border'
                        : 'bg-muted border-border hover:border-border-strong'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-7 h-7 rounded-lg bg-brand-subtle text-brand-fg border border-brand-border flex items-center justify-center text-xs font-bold shrink-0">
                          {be.name.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-fg-emphasized text-xs flex items-center gap-1.5 flex-wrap">
                            <span className="truncate">{be.name}</span>
                            {isInactive && (
                              <span className={THEME_CLASSES.badgeNeutral}>Inactive</span>
                            )}
                            {isOnLeave && (
                              <span className={getStatusBadgeClasses('PENDING')}>
                                On Leave
                              </span>
                            )}
                            {!isOnLeave && !isInactive && isSelectedTarget && (
                              <span className={getStatusBadgeClasses('ACTIVE')}>
                                Stand-in
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-brand-fg font-mono font-bold tabular-nums">
                            {resolveDisplayUserCode(be)}
                          </div>
                          {isOnLeave && delegate && (
                            <div className="text-[10px] text-warning-fg truncate">
                              Covered by {delegate.name}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-sm font-bold text-fg-emphasized font-mono tabular-nums">
                          {assigned.length}
                        </div>
                        <div className="text-[10px] text-fg-muted">
                          {caCount} CFS • {seCount} SE • {distCount} Dist
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
