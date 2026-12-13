import React, { useState } from 'react';
import { useAppStore } from '../../data/store';
import { Beat } from '../../types';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import {
  MapPin,
  Plus,
  Edit3,
  Trash2,
  Store,
  UserCheck,
  CheckCircle2,
  X,
  Search,
  AlertTriangle,
  Layers,
  ArrowRightLeft,
  Check
} from 'lucide-react';

export const BeatManagement: React.FC = () => {
  const {
    activeTenant,
    activeRole,
    currentUser,
    beats,
    retailers,
    users,
    addBeat,
    updateBeat,
    deleteBeat,
    assignRetailerToBeat
  } = useAppStore();

  const isAdmin = currentUser?.role === 'ADMIN' || activeRole === 'ADMIN';

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAgentFilter, setSelectedAgentFilter] = useState('ALL');
  const [selectedBeatForDetail, setSelectedBeatForDetail] = useState<Beat | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingBeat, setEditingBeat] = useState<Beat | null>(null);
  const [formName, setFormName] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formAgentId, setFormAgentId] = useState('');
  const [formIsActive, setFormIsActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const [deleteTargetBeat, setDeleteTargetBeat] = useState<Beat | null>(null);

  const [reassignModalStore, setReassignModalStore] = useState<{
    id: string;
    name: string;
    currentBeatId?: string;
    currentBeatName?: string;
  } | null>(null);
  const [targetBeatId, setTargetBeatId] = useState('');

  const commissionAgents = users.filter((u) => u.role === 'COMMISSION_AGENT');

  const notify = (type: 'success' | 'error', text: string) => {
    setBanner({ type, text });
    setTimeout(() => setBanner((prev) => (prev?.text === text ? null : prev)), 4500);
  };

  const openCreateModal = () => {
    setEditingBeat(null);
    setFormName('');
    setFormCode(`BEAT-${String.fromCharCode(65 + Math.floor(Math.random() * 26))}${Math.floor(10 + Math.random() * 90)}`);
    setFormDescription('');
    setFormAgentId(commissionAgents[0]?.id || '');
    setFormIsActive(true);
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditModal = (beat: Beat) => {
    setEditingBeat(beat);
    setFormName(beat.name);
    setFormCode(beat.code);
    setFormDescription(beat.description || '');
    setFormAgentId(beat.assigned_agent_id || '');
    setFormIsActive(beat.is_active);
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleSaveBeat = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!formName.trim()) {
      setFormError('Beat Name is required.');
      return;
    }
    if (!formCode.trim()) {
      setFormError('Beat Code is required.');
      return;
    }

    const assignedAgent = users.find((u) => u.id === formAgentId);

    if (editingBeat) {
      updateBeat(editingBeat.id, {
        name: formName.trim(),
        code: formCode.trim().toUpperCase(),
        description: formDescription.trim(),
        assigned_agent_id: formAgentId || undefined,
        assigned_agent_name: assignedAgent ? assignedAgent.name : undefined,
        is_active: formIsActive,
        updated_at: new Date().toISOString()
      });
      notify('success', `Beat "${formName.trim()}" updated successfully.`);
    } else {
      if (beats.some((b) => b.code.toUpperCase() === formCode.trim().toUpperCase())) {
        setFormError(`Beat Code "${formCode.trim().toUpperCase()}" already exists. Please use a unique beat code.`);
        return;
      }

      const newBeat: Beat = {
        id: `beat_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        tenant_id: activeTenant.id,
        name: formName.trim(),
        code: formCode.trim().toUpperCase(),
        description: formDescription.trim(),
        assigned_agent_id: formAgentId || undefined,
        assigned_agent_name: assignedAgent ? assignedAgent.name : undefined,
        retailer_ids: [],
        is_active: formIsActive,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };

      addBeat(newBeat);
      notify('success', `Beat "${newBeat.name}" (${newBeat.code}) created successfully.`);
    }

    setIsFormOpen(false);
  };

  const handleConfirmDeleteBeat = () => {
    if (!deleteTargetBeat) return;
    deleteBeat(deleteTargetBeat.id);
    if (selectedBeatForDetail?.id === deleteTargetBeat.id) {
      setSelectedBeatForDetail(null);
    }
    notify('success', `Beat "${deleteTargetBeat.name}" removed.`);
    setDeleteTargetBeat(null);
  };

  const handleConfirmReassign = () => {
    if (!reassignModalStore || !targetBeatId) return;
    assignRetailerToBeat(reassignModalStore.id, targetBeatId);
    const destBeat = beats.find((b) => b.id === targetBeatId);
    notify('success', `Store "${reassignModalStore.name}" reassigned to Beat "${destBeat?.name || 'Selected Beat'}".`);
    setReassignModalStore(null);
    setTargetBeatId('');
  };

  const filteredBeats = beats.filter((b) => {
    const matchesSearch =
      b.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (b.assigned_agent_name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (b.description || '').toLowerCase().includes(searchQuery.toLowerCase());

    const matchesAgent =
      selectedAgentFilter === 'ALL' || b.assigned_agent_id === selectedAgentFilter;

    return matchesSearch && matchesAgent;
  });

  const totalStoresInBeats = retailers.filter((r) => r.beat_id).length;
  const unassignedStores = retailers.filter(
    (r) => !r.beat_id || !beats.some((b) => b.id === r.beat_id)
  );

  return (
    <div className="space-y-4">
      {banner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            banner.type === 'success'
              ? 'bg-success-subtle border-success-border text-success-fg'
              : 'bg-destructive-subtle border-destructive-border text-destructive-fg'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="cursor-pointer opacity-80 hover:opacity-100">
            Dismiss
          </button>
        </div>
      )}

      {/* Header Banner */}
      <div className="card-surface p-4 rounded-2xl flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-brand-fg uppercase tracking-wider mb-1">
            <MapPin size={16} /> Standard FMCG Beat Management
          </div>
          <h2 className="text-base font-bold text-fg-emphasized flex items-center gap-2">
            Field Beats &amp; Retailer Clusters ({beats.length} Beats)
          </h2>
          <p className="text-xs text-fg-muted mt-0.5">
            Organize retail outlets into dedicated FMCG territory beats with 1:1 outlet-to-beat mapping and dedicated Commission Agents.
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={openCreateModal}
            className={THEME_CLASSES.buttonPrimary}
          >
            <Plus size={15} /> Create New Beat
          </button>
        )}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 card-surface rounded-xl">
          <span className="text-[11px] text-fg-muted font-medium">Total Beats</span>
          <div className="text-xl font-bold text-fg-emphasized font-mono tabular-nums mt-1">{beats.length}</div>
          <span className="text-[10px] text-success-fg font-medium">
            {beats.filter((b) => b.is_active).length} Active Routes
          </span>
        </div>

        <div className="p-3.5 card-surface rounded-xl">
          <span className="text-[11px] text-fg-muted font-medium">Mapped Outlets</span>
          <div className="text-xl font-bold text-info-fg font-mono tabular-nums mt-1">{totalStoresInBeats}</div>
          <span className="text-[10px] text-fg-muted">
            Across {beats.length} territory beats
          </span>
        </div>

        <div className="p-3.5 card-surface rounded-xl">
          <span className="text-[11px] text-fg-muted font-medium">Assigned Field Agents</span>
          <div className="text-xl font-bold text-brand-fg font-mono tabular-nums mt-1">
            {new Set(beats.map((b) => b.assigned_agent_id).filter(Boolean)).size}
          </div>
          <span className="text-[10px] text-fg-muted">Dedicated Commission Agents</span>
        </div>

        <div className="p-3.5 card-surface rounded-xl">
          <span className="text-[11px] text-fg-muted font-medium">Unassigned Stores</span>
          <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${unassignedStores.length > 0 ? 'text-warning-fg' : 'text-success-fg'}`}>
            {unassignedStores.length}
          </div>
          <span className="text-[10px] text-fg-muted">
            {unassignedStores.length > 0 ? 'Require Beat assignment' : 'All stores linked'}
          </span>
        </div>
      </div>

      {/* Unassigned Stores Notice Banner */}
      {unassignedStores.length > 0 && (
        <div className="p-3 rounded-xl bg-warning-subtle border border-warning-border text-warning-fg text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle size={16} className="shrink-0" />
            <div>
              <span className="font-bold">{unassignedStores.length} Retailer Outlet(s) currently unassigned to any Beat.</span>
              <p className="text-[11px] opacity-90">
                In FMCG operations, each outlet should belong to a designated beat for field ordering and delivery schedules.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 card-surface p-2.5 rounded-xl text-xs">
        <div className="flex items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
            <input
              type="text"
              placeholder="Search beat by name, code, agent, description..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={`${THEME_CLASSES.input} w-full pl-8 pr-3 py-1.5`}
            />
          </div>

          <select
            value={selectedAgentFilter}
            onChange={(e) => setSelectedAgentFilter(e.target.value)}
            className={`${THEME_CLASSES.select} py-1.5`}
          >
            <option value="ALL">All Field Agents ({commissionAgents.length})</option>
            {commissionAgents.map((ag) => (
              <option key={ag.id} value={ag.id}>
                {ag.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Beats List Table & Outlets Expansion */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 card-surface rounded-xl overflow-hidden text-xs">
          <div className="p-3 bg-muted border-b border-border flex items-center justify-between">
            <span className="font-bold text-fg-emphasized flex items-center gap-2">
              <Layers size={14} className="text-brand-fg" /> Active Beats Master
            </span>
            <span className="text-[11px] text-fg-muted font-mono tabular-nums">
              Showing {filteredBeats.length} of {beats.length} beats
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="p-3">Beat Code</th>
                  <th className="p-3">Beat Name</th>
                  <th className="p-3">Assigned Commission Agent</th>
                  <th className="p-3 text-center">Retailers (1:1)</th>
                  <th className="p-3 text-center">Status</th>
                  {isAdmin && <th className="p-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-fg">
                {filteredBeats.map((beat) => {
                  const beatStores = retailers.filter(
                    (r) => r.beat_id === beat.id || r.beat_name === beat.name
                  );
                  const isSelected = selectedBeatForDetail?.id === beat.id;

                  return (
                    <tr
                      key={beat.id}
                      onClick={() => setSelectedBeatForDetail(beat)}
                      className={`hover:bg-muted/60 cursor-pointer transition-colors ${
                        isSelected ? 'bg-brand-muted' : ''
                      }`}
                    >
                      <td className="p-3 font-mono font-bold text-brand-fg">{beat.code}</td>
                      <td className="p-3">
                        <div className="font-semibold text-fg-emphasized">{beat.name}</div>
                        {beat.description && (
                          <div className="text-[11px] text-fg-muted truncate max-w-[200px]">
                            {beat.description}
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        {beat.assigned_agent_name ? (
                          <div className="flex items-center gap-1.5 text-info-fg font-medium">
                            <UserCheck size={13} className="shrink-0" />
                            <span>{beat.assigned_agent_name}</span>
                          </div>
                        ) : (
                          <span className="text-fg-subtle italic">Unassigned Agent</span>
                        )}
                      </td>
                      <td className="p-3 text-center">
                        <span className={`${THEME_CLASSES.badgeNeutral} font-mono tabular-nums`}>
                          {beatStores.length} stores
                        </span>
                      </td>
                      <td className="p-3 text-center">
                        <span className={getStatusBadgeClasses(beat.is_active ? 'ACTIVE' : 'DRAFT')}>
                          {beat.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      {isAdmin && (
                        <td className="p-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(beat)}
                              className="p-1.5 rounded-lg bg-surface border border-border hover:bg-muted text-fg cursor-pointer"
                              title="Edit Beat"
                            >
                              <Edit3 size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTargetBeat(beat)}
                              className="p-1.5 rounded-lg bg-destructive-subtle border border-destructive-border hover:bg-destructive-emph text-destructive-fg cursor-pointer"
                              title="Delete Beat"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}

                {filteredBeats.length === 0 && (
                  <tr>
                    <td colSpan={isAdmin ? 6 : 5} className="p-8 text-center text-fg-muted">
                      No beats match the selected filters. Click &quot;Create New Beat&quot; to add one.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Beat Outlets Detail Drawer */}
        <div className="card-surface rounded-xl p-4 text-xs space-y-3.5">
          {selectedBeatForDetail ? (
            <>
              <div className="border-b border-border pb-3 flex items-start justify-between">
                <div>
                  <div className="text-[10px] font-mono text-brand-fg uppercase font-bold">
                    {selectedBeatForDetail.code}
                  </div>
                  <h3 className="text-sm font-bold text-fg-emphasized">{selectedBeatForDetail.name}</h3>
                  <p className="text-[11px] text-fg-muted mt-0.5">
                    {selectedBeatForDetail.description || 'No description provided.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedBeatForDetail(null)}
                  className="text-fg-muted hover:text-fg p-1 cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="space-y-2 bg-muted p-2.5 rounded-lg border border-border">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-fg-muted">Assigned Agent:</span>
                  <span className="font-semibold text-info-fg">
                    {selectedBeatForDetail.assigned_agent_name || 'None'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-fg-muted">Enforced 1:1 Mapping:</span>
                  <span className="text-success-fg font-medium flex items-center gap-1">
                    <Check size={12} /> FMCG Primary Beat
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-fg-muted">Total Outlets:</span>
                  <span className="font-mono tabular-nums font-bold text-fg-emphasized">
                    {retailers.filter((r) => r.beat_id === selectedBeatForDetail.id || r.beat_name === selectedBeatForDetail.name).length} stores
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="font-bold text-fg-emphasized text-xs flex items-center gap-1.5">
                    <Store size={13} className="text-warning-fg" /> Mapped Outlets
                  </h4>
                  <span className="text-[10px] text-fg-muted">Click Move to reassign</span>
                </div>

                <div className="space-y-1.5 max-h-[360px] overflow-y-auto pr-1">
                  {retailers
                    .filter(
                      (r) =>
                        r.beat_id === selectedBeatForDetail.id ||
                        r.beat_name === selectedBeatForDetail.name
                    )
                    .map((ret) => (
                      <div
                        key={ret.id}
                        className="p-2 bg-muted border border-border rounded-lg flex items-center justify-between"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="font-semibold text-fg-emphasized truncate text-[11px]">{ret.name}</div>
                          <div className="text-[10px] text-fg-muted font-mono tabular-nums flex items-center gap-2">
                            <span>{ret.code}</span>
                            <span>•</span>
                            <span className="text-success-fg">{ret.phone}</span>
                            <span>•</span>
                            <span>{ret.channel}</span>
                          </div>
                        </div>

                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setReassignModalStore({
                                id: ret.id,
                                name: ret.name,
                                currentBeatId: selectedBeatForDetail.id,
                                currentBeatName: selectedBeatForDetail.name
                              });
                              setTargetBeatId(beats.find((b) => b.id !== selectedBeatForDetail.id)?.id || '');
                            }}
                            className={`${THEME_CLASSES.buttonSecondary} px-2 py-1 text-[10px] shrink-0`}
                            title="Move store to another beat"
                          >
                            <ArrowRightLeft size={11} /> Move
                          </button>
                        )}
                      </div>
                    ))}

                  {retailers.filter(
                    (r) =>
                      r.beat_id === selectedBeatForDetail.id ||
                      r.beat_name === selectedBeatForDetail.name
                  ).length === 0 && (
                    <div className="p-4 text-center text-fg-muted border border-dashed border-border rounded-lg">
                      No retailers currently mapped to this beat. When onboarding stores, select &quot;{selectedBeatForDetail.name}&quot;.
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="p-8 text-center text-fg-muted space-y-2">
              <MapPin size={28} className="mx-auto text-fg-subtle" />
              <div className="font-semibold text-fg-emphasized">Select a Beat</div>
              <p className="text-[11px] text-fg-subtle">
                Click on any beat row in the master table to inspect mapped retailers, dedicated agents, and manage store assignments.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Beat Modal */}
      {isFormOpen && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className="modal-panel rounded-2xl max-w-md w-full p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <MapPin size={16} className="text-brand-fg" />
                <h3 className="font-bold text-fg-emphasized text-sm">
                  {editingBeat ? `Edit Beat: ${editingBeat.name}` : 'Create New FMCG Beat'}
                </h3>
              </div>
              <button type="button" onClick={() => setIsFormOpen(false)} className="text-fg-muted hover:text-fg cursor-pointer">
                <X size={16} />
              </button>
            </div>

            {formError && (
              <div className="p-2.5 bg-destructive-subtle border border-destructive-border rounded-lg text-destructive-fg font-semibold">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveBeat} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-bold text-fg mb-1">
                  Beat Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Beat A - Chandni Chowk"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full`}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-fg mb-1">
                  Beat Code * (Unique Identifier)
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. BEAT-A1"
                  value={formCode}
                  onChange={(e) => setFormCode(e.target.value.toUpperCase())}
                  className={`${THEME_CLASSES.input} w-full font-mono`}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-fg mb-1">
                  Assigned Commission Agent (Dedicated Field Agent)
                </label>
                <select
                  value={formAgentId}
                  onChange={(e) => setFormAgentId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full`}
                >
                  <option value="">-- No Dedicated Agent Assigned --</option>
                  {commissionAgents.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.name} ({ag.role}) - {ag.mobile_number || 'No phone'}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-fg-subtle mt-1">
                  Field orders and store visits for this beat will be assigned to this representative.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-fg mb-1">
                  Description / Territory Scope
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. Covers Chandni Chowk wholesale spice market and adjoining Katra lanes."
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full`}
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="beatActiveCheckbox"
                  checked={formIsActive}
                  onChange={(e) => setFormIsActive(e.target.checked)}
                  className="rounded border-border-strong accent-brand-solid cursor-pointer"
                />
                <label htmlFor="beatActiveCheckbox" className="text-fg font-medium text-xs cursor-pointer">
                  Active Beat (Available for Store Onboarding and Route Scheduling)
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={THEME_CLASSES.buttonPrimary}
                >
                  <CheckCircle2 size={15} /> {editingBeat ? 'Save Beat Changes' : 'Create Beat'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Delete Beat Modal */}
      {deleteTargetBeat && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className="modal-panel rounded-2xl max-w-sm w-full p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2 text-destructive-fg">
                <Trash2 size={16} />
                <h3 className="font-bold text-fg-emphasized text-sm">Delete Beat</h3>
              </div>
              <button type="button" onClick={() => setDeleteTargetBeat(null)} className="text-fg-muted hover:text-fg cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <p className="text-fg leading-relaxed">
              Delete Beat <strong>{deleteTargetBeat.name}</strong> ({deleteTargetBeat.code})?{' '}
              {retailers.filter((r) => r.beat_id === deleteTargetBeat.id || r.beat_name === deleteTargetBeat.name).length > 0 && (
                <span className="text-warning-fg font-semibold">
                  Any mapped stores will become Unassigned.
                </span>
              )}
            </p>
            <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
              <button
                type="button"
                onClick={() => setDeleteTargetBeat(null)}
                className={THEME_CLASSES.buttonSecondary}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteBeat}
                className={THEME_CLASSES.buttonDestructiveSolid}
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reassign Store Modal */}
      {reassignModalStore && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className="modal-panel rounded-2xl max-w-sm w-full p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <ArrowRightLeft size={16} className="text-brand-fg" />
                <h3 className="font-bold text-fg-emphasized text-sm">Reassign Store Beat</h3>
              </div>
              <button type="button" onClick={() => setReassignModalStore(null)} className="text-fg-muted hover:text-fg cursor-pointer">
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3">
              <div className="bg-muted p-2.5 rounded-lg border border-border space-y-1">
                <span className="text-[10px] text-fg-muted uppercase font-bold">Outlet to Reassign</span>
                <div className="font-bold text-fg-emphasized text-xs">{reassignModalStore.name}</div>
                <div className="text-[11px] text-fg-muted">
                  Current Beat: <span className="text-warning-fg font-semibold">{reassignModalStore.currentBeatName || 'Unassigned'}</span>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-fg mb-1">
                  Destination Beat (Enforces 1:1 FMCG Primary Beat) *
                </label>
                <select
                  value={targetBeatId}
                  onChange={(e) => setTargetBeatId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full`}
                >
                  <option value="">-- Select Destination Beat --</option>
                  {beats
                    .filter((b) => b.id !== reassignModalStore.currentBeatId)
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code}) — {b.assigned_agent_name || 'No agent'}
                      </option>
                    ))}
                </select>
                <p className="text-[10px] text-fg-subtle mt-1">
                  The outlet will be moved from its current beat to the destination beat.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => setReassignModalStore(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!targetBeatId}
                  onClick={handleConfirmReassign}
                  className={THEME_CLASSES.buttonPrimary}
                >
                  <CheckCircle2 size={15} /> Confirm Reassignment
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
