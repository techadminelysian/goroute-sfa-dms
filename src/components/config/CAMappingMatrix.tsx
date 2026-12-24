import React, { useState, useMemo } from 'react';
import { useAppStore } from '../../data/store';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import { resolveDisplayUserCode } from '../../utils/userCode';
import {
  Users,
  CheckCircle2,
  AlertTriangle,
  Search,
  Sparkles,
  Layers,
  UserCheck,
  Check,
  Briefcase,
  Building2,
} from 'lucide-react';

interface UnifiedRaiserItem {
  id: string;
  user_code: string;
  name: string;
  mobile_number?: string;
  email?: string;
  role: 'COMMISSION_AGENT' | 'SALES_EXECUTIVE' | 'DISTRIBUTOR';
  role_display: string;
  billing_executive_id?: string | null;
  detail_badge?: string;
  is_distributor_client?: boolean;
}

export const CAMappingMatrix: React.FC = () => {
  const {
    users,
    distributors = [],
    beats = [],
    updateDistributor,
    updateCAAssignments,
    currentUser,
    activeRole
  } = useAppStore();

  const isAdmin = currentUser
    ? currentUser.role === 'ADMIN' || currentUser.role === 'SUB_ADMIN'
    : activeRole === 'ADMIN' || activeRole === 'SUB_ADMIN';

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

  const allRaisers = useMemo<UnifiedRaiserItem[]>(() => {
    const list: UnifiedRaiserItem[] = [];

    users
      .filter((u) => u.role === 'COMMISSION_AGENT')
      .forEach((u) => {
        const agentBeats = beats.filter(
          (b) =>
            b.assigned_agent_id === u.id ||
            (u.assigned_beat_ids && u.assigned_beat_ids.includes(b.id)) ||
            u.beat_id === b.id
        );
        const beatDesc =
          agentBeats.length > 0
            ? `${agentBeats.length} Beat${agentBeats.length > 1 ? 's' : ''} (${agentBeats.map((b) => b.code).slice(0, 2).join(', ')})`
            : 'Unassigned Beats';

        list.push({
          id: u.id,
          user_code: resolveDisplayUserCode(u),
          name: u.name,
          mobile_number: u.mobile_number,
          email: u.email,
          role: 'COMMISSION_AGENT',
          role_display: 'CFS (Commission Agent)',
          billing_executive_id: u.billing_executive_id,
          detail_badge: beatDesc,
          is_distributor_client: false,
        });
      });

    users
      .filter((u) => u.role === 'SALES_EXECUTIVE')
      .forEach((u) => {
        list.push({
          id: u.id,
          user_code: resolveDisplayUserCode(u),
          name: u.name,
          mobile_number: u.mobile_number,
          email: u.email,
          role: 'SALES_EXECUTIVE',
          role_display: 'Sales Executive',
          billing_executive_id: u.billing_executive_id,
          detail_badge: 'Field Sales',
          is_distributor_client: false,
        });
      });

    const seenDistributorIds = new Set<string>();
    users
      .filter((u) => u.role === 'DISTRIBUTOR')
      .forEach((u) => {
        seenDistributorIds.add(u.id);
        list.push({
          id: u.id,
          user_code: resolveDisplayUserCode(u),
          name: u.name,
          mobile_number: u.mobile_number,
          email: u.email,
          role: 'DISTRIBUTOR',
          role_display: 'Distributor (User)',
          billing_executive_id: u.billing_executive_id,
          detail_badge: 'Direct Distributor Portal',
          is_distributor_client: false,
        });
      });

    (distributors || []).forEach((d) => {
      if (!seenDistributorIds.has(d.id)) {
        list.push({
          id: d.id,
          user_code: d.code || 'DIST',
          name: d.name,
          mobile_number: d.phone,
          email: d.email || undefined,
          role: 'DISTRIBUTOR',
          role_display: 'Distributor (Account)',
          billing_executive_id: d.billing_executive_id,
          detail_badge: `${d.code} • ${d.channel}`,
          is_distributor_client: true,
        });
      }
    });

    return list;
  }, [users, distributors, beats]);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterRole, setFilterRole] = useState<'ALL' | 'COMMISSION_AGENT' | 'SALES_EXECUTIVE' | 'DISTRIBUTOR'>('ALL');
  const [filterBE, setFilterBE] = useState<string>('ALL');

  const [selectedRaiserIds, setSelectedRaiserIds] = useState<string[]>([]);
  const [bulkBE, setBulkBE] = useState<string>('');
  const [bulkFeedback, setBulkFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [savedRowId, setSavedRowId] = useState<string | null>(null);
  const [isBulkSaving, setIsBulkSaving] = useState(false);

  const filteredRaisers = useMemo(() => {
    return allRaisers.filter((item) => {
      if (filterRole !== 'ALL' && item.role !== filterRole) return false;

      const q = searchQuery.toLowerCase();
      const matchesSearch =
        item.name.toLowerCase().includes(q) ||
        item.user_code.toLowerCase().includes(q) ||
        (item.mobile_number && item.mobile_number.includes(q)) ||
        (item.email && item.email.toLowerCase().includes(q)) ||
        (item.detail_badge && item.detail_badge.toLowerCase().includes(q));

      let matchesBE = true;
      if (filterBE === 'UNASSIGNED') {
        matchesBE = !item.billing_executive_id;
      } else if (filterBE !== 'ALL') {
        matchesBE = item.billing_executive_id === filterBE;
      }

      return matchesSearch && matchesBE;
    });
  }, [allRaisers, filterRole, searchQuery, filterBE]);

  const stats = useMemo(() => {
    const total = allRaisers.length;
    const fullyMapped = allRaisers.filter((a) => a.billing_executive_id).length;
    const unmappedBE = allRaisers.filter((a) => !a.billing_executive_id).length;

    const caCount = allRaisers.filter((a) => a.role === 'COMMISSION_AGENT').length;
    const seCount = allRaisers.filter((a) => a.role === 'SALES_EXECUTIVE').length;
    const distCount = allRaisers.filter((a) => a.role === 'DISTRIBUTOR').length;

    return { total, fullyMapped, unmappedBE, caCount, seCount, distCount };
  }, [allRaisers]);

  const handleSingleBEChange = async (item: UnifiedRaiserItem, beId: string) => {
    setBulkFeedback(null);
    const res = item.is_distributor_client
      ? await updateDistributor(item.id, { billing_executive_id: beId || null })
      : await updateCAAssignments([item.id], beId || null, null);

    if (!res.success) {
      setBulkFeedback({
        type: 'error',
        text: res.error || `Failed to update Billing Executive for ${item.name}.`,
      });
      return;
    }

    setSavedRowId(item.id);
    setTimeout(() => setSavedRowId(null), 1800);
  };

  const handleApplyBulkMapping = async () => {
    if (selectedRaiserIds.length === 0) {
      setBulkFeedback({ type: 'error', text: 'Please select at least one Order Raiser (CFS / SE / Distributor).' });
      return;
    }

    if (!bulkBE) {
      setBulkFeedback({ type: 'error', text: 'Please select a Billing Executive to apply.' });
      return;
    }

    setIsBulkSaving(true);
    setBulkFeedback(null);
    const count = selectedRaiserIds.length;
    const res = await updateCAAssignments(selectedRaiserIds, bulkBE, null);
    setIsBulkSaving(false);

    if (!res.success) {
      setBulkFeedback({
        type: 'error',
        text: res.error || 'Failed to update Order Raiser assignments. Changes were rolled back.',
      });
      return;
    }

    setBulkFeedback({
      type: 'success',
      text: `Successfully updated ${count} Order Raiser(s) to designated Billing Executive!`
    });
    setSelectedRaiserIds([]);
    setBulkBE('');

    setTimeout(() => setBulkFeedback(null), 4000);
  };

  const handleToggleSelectAll = () => {
    if (selectedRaiserIds.length === filteredRaisers.length && filteredRaisers.length > 0) {
      setSelectedRaiserIds([]);
    } else {
      setSelectedRaiserIds(filteredRaisers.map((a) => a.id));
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="card-surface p-4 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-brand-subtle text-brand-fg rounded-lg border border-brand-border">
            <Layers size={18} />
          </div>
          <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2 flex-wrap">
            Order Raiser &amp; Billing Executive Mapping Matrix
            <span className={THEME_CLASSES.badgeInfo}>
              Many-to-One Architecture
            </span>
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="bg-muted border border-border px-3 py-1.5 rounded-xl flex items-center gap-2">
            <Users size={14} className="text-brand-fg" />
            <span className="text-fg-muted">Total Raisers:</span>
            <strong className="text-fg-emphasized font-mono tabular-nums">{stats.total}</strong>
            <span className="text-fg-subtle text-[10px]">({stats.caCount} CFS, {stats.seCount} SE, {stats.distCount} Dist)</span>
          </div>
          <div className="bg-success-subtle border border-success-border px-3 py-1.5 rounded-xl flex items-center gap-2 text-success-fg">
            <UserCheck size={14} />
            <span>BE Mapped:</span>
            <strong className="font-mono tabular-nums">{stats.fullyMapped}</strong>
          </div>
          {stats.unmappedBE > 0 && (
            <div className="bg-warning-subtle border border-warning-border px-3 py-1.5 rounded-xl flex items-center gap-2 text-warning-fg">
              <AlertTriangle size={14} />
              <span>Pending Mapping:</span>
              <strong className="font-mono tabular-nums">{stats.unmappedBE}</strong>
            </div>
          )}
        </div>
      </div>

      {/* Role Segment Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-muted border border-border rounded-xl">
        {[
          { id: 'ALL' as const, label: `All Order Raisers (${stats.total})` },
          { id: 'COMMISSION_AGENT' as const, label: `CFS / Agents (${stats.caCount})` },
          { id: 'SALES_EXECUTIVE' as const, label: `Sales Executives (${stats.seCount})` },
          { id: 'DISTRIBUTOR' as const, label: `Distributors (${stats.distCount})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilterRole(tab.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              filterRole === tab.id
                ? 'bg-brand-solid text-white'
                : 'text-fg-muted hover:text-fg hover:bg-surface'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Bulk Mapping Action Bar */}
      {isAdmin && (
        <div className="bg-brand-muted border border-brand-border rounded-2xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-border pb-2.5">
            <span className="text-xs font-bold text-brand-fg flex items-center gap-1.5">
              <Sparkles size={14} />
              Bulk Matrix Assignment
              <span className="text-[11px] text-fg-muted font-normal">
                ({selectedRaiserIds.length} of {filteredRaisers.length} Raisers selected)
              </span>
            </span>

            {bulkFeedback && (
              <span
                className={`text-xs flex items-center gap-1 font-semibold ${
                  bulkFeedback.type === 'success' ? 'text-success-fg' : 'text-destructive-fg'
                }`}
              >
                {bulkFeedback.type === 'success' ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                {bulkFeedback.text}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="sm:col-span-2">
              <label className="block text-[10px] font-semibold text-fg-muted mb-1">
                Assign Selected Order Raisers (CFS / SE / Distributor) to Billing Executive:
              </label>
              <select
                value={bulkBE}
                onChange={(e) => setBulkBE(e.target.value)}
                className={`${THEME_CLASSES.select} w-full py-1.5`}
              >
                <option value="">-- Select Billing Executive --</option>
                {activeAvailableBEs.map((be) => (
                  <option key={be.id} value={be.id}>
                    {be.name} ({resolveDisplayUserCode(be)})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={handleApplyBulkMapping}
                disabled={selectedRaiserIds.length === 0 || !bulkBE || isBulkSaving}
                className={`${THEME_CLASSES.buttonPrimary} w-full py-2`}
              >
                <Check size={14} />
                <span>{isBulkSaving ? 'Saving...' : `Apply to ${selectedRaiserIds.length} Selected`}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="card-surface rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[280px]">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
            <input
              type="text"
              placeholder="Search raiser name, mobile, beat, code..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={`${THEME_CLASSES.input} w-full pl-8 pr-2.5 py-1.5`}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-fg-muted text-[11px] font-semibold">Filter BE:</span>
            <select
              value={filterBE}
              onChange={(e) => setFilterBE(e.target.value)}
              className={`${THEME_CLASSES.select} py-1.5`}
            >
              <option value="ALL">All BEs ({allRaisers.length})</option>
              <option value="UNASSIGNED">Unassigned BE ({stats.unmappedBE})</option>
              {billingExecutives.map((be) => {
                const count = allRaisers.filter((a) => a.billing_executive_id === be.id).length;
                return (
                  <option key={be.id} value={be.id}>
                    {be.name} ({resolveDisplayUserCode(be)} • {count})
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        <div className="text-[11px] text-fg-muted font-medium">
          Showing <span className="text-fg-emphasized font-bold tabular-nums">{filteredRaisers.length}</span> of{' '}
          <span className="text-fg-emphasized font-bold tabular-nums">{allRaisers.length}</span> Order Raisers
        </div>
      </div>

      {/* Interactive Matrix Table */}
      <div className={THEME_CLASSES.tableWrapper}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className={THEME_CLASSES.tableHeadRow}>
                <th className="p-3 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={
                      selectedRaiserIds.length === filteredRaisers.length && filteredRaisers.length > 0
                    }
                    onChange={handleToggleSelectAll}
                    className="rounded border-border-strong accent-brand-solid cursor-pointer"
                  />
                </th>
                <th className="p-3">Order Raiser &amp; Entity</th>
                <th className="p-3">Role Tier</th>
                <th className="p-3">Contact &amp; Login</th>
                <th className="p-3">Coverage / Territory</th>
                <th className="p-3">Assigned Billing Executive (BE)</th>
                <th className="p-3 text-center">Routing Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-fg">
              {filteredRaisers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-fg-muted">
                    <Users size={28} className="mx-auto mb-2 opacity-40" />
                    <p className="font-semibold text-fg-emphasized">No Order Raisers found matching the criteria</p>
                  </td>
                </tr>
              ) : (
                filteredRaisers.map((raiser) => {
                  const isSelected = selectedRaiserIds.includes(raiser.id);
                  const isRowSaved = savedRowId === raiser.id;
                  const isFullyConfigured = Boolean(raiser.billing_executive_id);

                  return (
                    <tr
                      key={raiser.id}
                      className={`hover:bg-muted/60 transition-colors ${
                        isSelected ? 'bg-brand-muted' : ''
                      } ${isRowSaved ? 'bg-success-muted' : ''}`}
                    >
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {
                            setSelectedRaiserIds((prev) =>
                              isSelected ? prev.filter((id) => id !== raiser.id) : [...prev, raiser.id]
                            );
                          }}
                          className="rounded border-border-strong accent-brand-solid cursor-pointer"
                        />
                      </td>

                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          <div
                            className={`w-7 h-7 rounded-lg border flex items-center justify-center font-bold text-xs shrink-0 ${
                              raiser.role === 'COMMISSION_AGENT'
                                ? 'bg-brand-subtle text-brand-fg border-brand-border'
                                : raiser.role === 'SALES_EXECUTIVE'
                                ? 'bg-info-subtle text-info-fg border-info-border'
                                : 'bg-warning-subtle text-warning-fg border-warning-border'
                            }`}
                          >
                            {raiser.name.charAt(0)}
                          </div>
                          <div>
                            <div className="font-bold text-fg-emphasized flex items-center gap-1.5">
                              <span>{raiser.name}</span>
                              {isRowSaved && (
                                <span className="text-[10px] text-success-fg font-semibold flex items-center gap-0.5">
                                  <Check size={12} /> Saved
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-brand-fg font-mono font-bold">{raiser.user_code}</div>
                          </div>
                        </div>
                      </td>

                      <td className="p-3">
                        {raiser.role === 'COMMISSION_AGENT' ? (
                          <span className={THEME_CLASSES.badgeBrand}>
                            CFS (CA)
                          </span>
                        ) : raiser.role === 'SALES_EXECUTIVE' ? (
                          <span className={THEME_CLASSES.badgeInfo}>
                            <Briefcase size={10} />
                            Sales Exec
                          </span>
                        ) : (
                          <span className={THEME_CLASSES.badgePending}>
                            <Building2 size={10} />
                            Distributor
                          </span>
                        )}
                      </td>

                      <td className="p-3">
                        <div className="font-mono tabular-nums text-success-fg font-medium">
                          {raiser.mobile_number ? `+91 ${raiser.mobile_number}` : '—'}
                        </div>
                        <div className="text-[10px] text-fg-muted truncate max-w-[140px]">
                          {raiser.email || <span className="text-fg-subtle italic">No email</span>}
                        </div>
                      </td>

                      <td className="p-3">
                        <span className="text-[11px] text-fg font-medium">
                          {raiser.detail_badge || 'Standard Territory'}
                        </span>
                      </td>

                      <td className="p-3">
                        <select
                          value={raiser.billing_executive_id || ''}
                          onChange={(e) => handleSingleBEChange(raiser, e.target.value)}
                          disabled={!isAdmin}
                          className={`${THEME_CLASSES.select} w-full py-1.5 font-medium ${
                            isFullyConfigured
                              ? 'border-brand-border text-fg'
                              : 'border-warning-border text-warning-fg bg-warning-muted'
                          }`}
                        >
                          <option value="">-- Unassigned (Select BE) --</option>
                          {raiser.billing_executive_id &&
                            !activeAvailableBEs.some((b) => b.id === raiser.billing_executive_id) && (() => {
                              const currentBe = billingExecutives.find((b) => b.id === raiser.billing_executive_id);
                              if (!currentBe) return null;
                              const tag = currentBe.is_active === false ? 'Inactive' : 'On Leave';
                              return (
                                <option value={currentBe.id}>
                                  {currentBe.name} ({resolveDisplayUserCode(currentBe)} • {tag})
                                </option>
                              );
                            })()}
                          {activeAvailableBEs.map((be) => (
                            <option key={be.id} value={be.id}>
                              {be.name} ({resolveDisplayUserCode(be)})
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="p-3 text-center">
                        {isFullyConfigured ? (
                          <span className={getStatusBadgeClasses('ACTIVE')}>
                            <CheckCircle2 size={11} />
                            Active Route
                          </span>
                        ) : (
                          <span className={getStatusBadgeClasses('PENDING')}>
                            <AlertTriangle size={11} />
                            Unmapped BE
                          </span>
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
  );
};
