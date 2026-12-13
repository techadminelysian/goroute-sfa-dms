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
    updateCAAssignments,
  } = useAppStore();

  const billingExecutives = useMemo(
    () => users.filter((u) => u.role === 'BILLING'),
    [users]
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

  const [absentBEId, setAbsentBEId] = useState<string>('');
  const [targetBEId, setTargetBEId] = useState<string>('');
  const [selectedRaiserIds, setSelectedRaiserIds] = useState<string[]>([]);
  const [hasManuallyToggled, setHasManuallyToggled] = useState(false);
  const [absenceReason, setAbsenceReason] = useState<string>('Leave / Temporary Absence');
  const [isExecuting, setIsExecuting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<{
    count: number;
    absentName: string;
    targetName: string;
  } | null>(null);

  const activeAbsentBEId = absentBEId || (billingExecutives.length > 0 ? billingExecutives[0].id : '');

  const affectedRaisers = useMemo(() => {
    if (!activeAbsentBEId) return [];
    return allOrderRaisers.filter((a) => a.billing_executive_id === activeAbsentBEId);
  }, [allOrderRaisers, activeAbsentBEId]);

  const currentSelectedRaiserIds = hasManuallyToggled
    ? selectedRaiserIds
    : affectedRaisers.map((a) => a.id);

  const replacementCandidates = useMemo(() => {
    return billingExecutives.filter((b) => b.id !== activeAbsentBEId);
  }, [billingExecutives, activeAbsentBEId]);

  const activeTargetBEId =
    targetBEId && targetBEId !== activeAbsentBEId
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
    const remaining = billingExecutives.filter((b) => b.id !== newAbsentId);
    setTargetBEId(remaining.length > 0 ? remaining[0].id : '');
  };

  const handleExecuteReroute = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    if (!activeAbsentBEId) {
      setErrorMessage('Please select the absent Billing Executive.');
      return;
    }
    if (!activeTargetBEId) {
      setErrorMessage('Please select a Stand-in / Replacement Billing Executive.');
      return;
    }
    if (currentSelectedRaiserIds.length === 0) {
      setErrorMessage('Please select at least one Order Raiser (CFS / SE / Distributor) to re-route.');
      return;
    }

    setIsExecuting(true);

    const absentObj = billingExecutives.find((b) => b.id === activeAbsentBEId);
    const targetObj = billingExecutives.find((b) => b.id === activeTargetBEId);

    updateCAAssignments(
      currentSelectedRaiserIds,
      activeTargetBEId,
      null
    );

    setSuccessMessage({
      count: currentSelectedRaiserIds.length,
      absentName: absentObj?.name || 'Absent BE',
      targetName: targetObj?.name || 'Replacement BE',
    });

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
                BE Absence Quick Re-mapping &amp; Failover Tool
              </h2>
              <span className={getStatusBadgeClasses('PENDING')}>
                High Availability
              </span>
            </div>
            <p className="text-xs text-fg-muted mt-0.5">
              Instantly re-route verification queues from an absent Billing Executive (BE) to a substitute BE for all assigned CFS, Sales Executives, and Distributors.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <div className="bg-muted border border-border px-3 py-1.5 rounded-xl flex items-center gap-2">
            <Users size={14} className="text-brand-fg" />
            <span className="text-fg-muted">Total BEs:</span>
            <strong className="text-fg-emphasized font-mono tabular-nums">{billingExecutives.length}</strong>
          </div>
        </div>
      </div>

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
                Queue Re-routed Successfully!
              </div>
              <div className="mt-0.5">
                Re-routed <strong>{successMessage.count}</strong> order raiser(s) from{' '}
                <strong>{successMessage.absentName}</strong> to stand-in BE{' '}
                <strong>{successMessage.targetName}</strong>.
              </div>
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
          <div className="border-b border-border pb-3 flex items-center justify-between">
            <h3 className="font-bold text-fg-emphasized text-xs uppercase tracking-wider flex items-center gap-2">
              <RefreshCw size={15} className="text-warning-fg" />
              Configure Failover Routing
            </h3>
            <span className="text-[11px] text-fg-muted">Admin Action</span>
          </div>

          <form onSubmit={handleExecuteReroute} className="space-y-4 text-xs">
            <div className="space-y-2">
              <label className="block font-bold text-fg-emphasized text-xs flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-warning-subtle text-warning-fg border border-warning-border flex items-center justify-center text-[10px] font-mono">
                  1
                </span>
                <span>Select Absent Billing Executive (BE on Leave):</span>
              </label>

              <select
                value={activeAbsentBEId}
                onChange={(e) => handleAbsentBEChange(e.target.value)}
                className={`${THEME_CLASSES.select} w-full font-medium`}
                required
              >
                {billingExecutives.map((be) => {
                  const count = allOrderRaisers.filter((a) => a.billing_executive_id === be.id).length;
                  return (
                    <option key={be.id} value={be.id}>
                      {be.name} ({resolveDisplayUserCode(be)} • {count} Raisers Mapped)
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Affected Raisers Selection Box */}
            <div className="bg-muted border border-border rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-fg">
                  Select Order Raisers to Re-route ({currentSelectedRaiserIds.length} of {affectedRaisers.length} Selected):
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

            <div className="space-y-3 pt-1">
              <label className="block font-bold text-fg-emphasized text-xs flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-success-subtle text-success-fg border border-success-border flex items-center justify-center text-[10px] font-mono">
                  2
                </span>
                <span>Assign Stand-in Replacement Billing Executive:</span>
              </label>

              <div>
                <label className="block text-[10px] font-semibold text-fg-muted mb-1">
                  Stand-in Billing Executive *
                </label>
                <select
                  value={activeTargetBEId}
                  onChange={(e) => setTargetBEId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full font-medium`}
                  required
                >
                  {replacementCandidates.length === 0 ? (
                    <option value="">No other Billing Executives available</option>
                  ) : (
                    replacementCandidates.map((be) => (
                      <option key={be.id} value={be.id}>
                        {be.name} ({resolveDisplayUserCode(be)})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-semibold text-fg-muted mb-1">
                  Reason / Handover Note
                </label>
                <input
                  type="text"
                  placeholder="e.g. Priya Verma on 3-day leave, rerouting queue to Rohan Deshmukh"
                  value={absenceReason}
                  onChange={(e) => setAbsenceReason(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full`}
                />
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={
                  isExecuting ||
                  affectedRaisers.length === 0 ||
                  currentSelectedRaiserIds.length === 0 ||
                  !activeTargetBEId
                }
                className={`${THEME_CLASSES.buttonPrimary} w-full py-2.5`}
              >
                <Zap size={15} />
                <span>
                  Execute Re-routing for {currentSelectedRaiserIds.length} Order Raiser(s)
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
              Live snapshot of CFS, Sales Executive, and Distributor allocations per Billing Executive.
            </p>

            <div className="space-y-2.5 pt-1">
              {billingExecutives.map((be) => {
                const assigned = allOrderRaisers.filter((a) => a.billing_executive_id === be.id);
                const isSelectedAbsent = be.id === activeAbsentBEId;
                const isSelectedTarget = be.id === activeTargetBEId;

                const caCount = assigned.filter((a) => a.role === 'COMMISSION_AGENT').length;
                const seCount = assigned.filter((a) => a.role === 'SALES_EXECUTIVE').length;
                const distCount = assigned.filter((a) => a.role === 'DISTRIBUTOR').length;

                return (
                  <div
                    key={be.id}
                    onClick={() => handleAbsentBEChange(be.id)}
                    className={`p-3 rounded-xl border transition-colors cursor-pointer ${
                      isSelectedAbsent
                        ? 'bg-warning-subtle border-warning-border'
                        : isSelectedTarget
                        ? 'bg-success-subtle border-success-border'
                        : 'bg-muted border-border hover:border-border-strong'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-lg bg-brand-subtle text-brand-fg border border-brand-border flex items-center justify-center text-xs font-bold">
                          {be.name.charAt(0)}
                        </div>
                        <div>
                          <div className="font-bold text-fg-emphasized text-xs flex items-center gap-1.5 flex-wrap">
                            <span>{be.name}</span>
                            {isSelectedAbsent && (
                              <span className={getStatusBadgeClasses('PENDING')}>
                                Absent
                              </span>
                            )}
                            {isSelectedTarget && (
                              <span className={getStatusBadgeClasses('ACTIVE')}>
                                Stand-in
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-brand-fg font-mono font-bold tabular-nums">
                            {resolveDisplayUserCode(be)}
                          </div>
                        </div>
                      </div>

                      <div className="text-right">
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
