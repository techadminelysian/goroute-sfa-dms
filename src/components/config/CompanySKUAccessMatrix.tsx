import React, { useState, useMemo } from 'react';
import { useAppStore } from '../../data/store';
import { User } from '../../types';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import { CompanyLogo } from '../common/CompanyLogo';
import { resolveDisplayUserCode } from '../../utils/userCode';
import {
  Shield,
  Users,
  Search,
  CheckCircle2,
  XCircle,
  Lock,
  Unlock,
  Info
} from 'lucide-react';

interface CompanySKUAccessMatrixProps {
  currentUser?: User;
}

export const CompanySKUAccessMatrix: React.FC<CompanySKUAccessMatrixProps> = ({ currentUser }) => {
  const { users, companies, skus, updateUserCompanyScope, bulkUpdateUserCompanyScopes } = useAppStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'COMMISSION_AGENT' | 'SALES_EXECUTIVE' | 'DISTRIBUTOR'>('ALL');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [showNotification, setShowNotification] = useState<string | null>(null);
  const [quickGrantCompanyId, setQuickGrantCompanyId] = useState<string>('');
  const [isConfirmRevokeModalOpen, setIsConfirmRevokeModalOpen] = useState(false);

  const isAuthorized = currentUser?.role === 'ADMIN' || (currentUser?.role as string) === 'SUB_ADMIN';

  const fieldUsers = useMemo(() => {
    return users.filter((u) => {
      const isFieldRole = u.role === 'COMMISSION_AGENT' || u.role === 'SALES_EXECUTIVE' || u.role === 'DISTRIBUTOR';
      if (!isFieldRole) return false;
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (!searchQuery.trim()) return true;

      const q = searchQuery.toLowerCase();
      const nameMatch = u.name.toLowerCase().includes(q);
      const codeMatch = resolveDisplayUserCode(u, '').toLowerCase().includes(q);
      const phoneMatch = (u.mobile_number || '').includes(q);
      const beatMatch = (u.beat_name || '').toLowerCase().includes(q);
      return nameMatch || codeMatch || phoneMatch || beatMatch;
    });
  }, [users, roleFilter, searchQuery]);

  const skuCountsByCompany = useMemo(() => {
    const map: Record<string, number> = {};
    companies.forEach((c) => {
      map[c.id] = skus.filter((s) => s.company_id === c.id).length;
    });
    return map;
  }, [companies, skus]);

  const stats = useMemo(() => {
    const allField = users.filter((u) => u.role === 'COMMISSION_AGENT' || u.role === 'SALES_EXECUTIVE' || u.role === 'DISTRIBUTOR');
    const zeroAccessCount = allField.filter((u) => !u.company_scope || u.company_scope.length === 0).length;
    const fullyGrantedCount = allField.filter((u) => (u.company_scope || []).length === companies.length).length;
    const partialCount = allField.length - zeroAccessCount - fullyGrantedCount;
    return {
      total: allField.length,
      zeroAccess: zeroAccessCount,
      fullyGranted: fullyGrantedCount,
      partial: partialCount,
      companiesCount: companies.length
    };
  }, [users, companies]);

  const triggerToast = (msg: string) => {
    setShowNotification(msg);
    setTimeout(() => setShowNotification(null), 3500);
  };

  const handleToggleAccess = (userId: string, companyId: string) => {
    if (!isAuthorized) return;
    const targetUser = users.find((u) => u.id === userId);
    if (!targetUser) return;

    const currentScope = targetUser.company_scope || [];
    const hasAccess = currentScope.includes(companyId);
    const newScope = hasAccess
      ? currentScope.filter((id) => id !== companyId)
      : [...currentScope, companyId];

    updateUserCompanyScope(userId, newScope);
    const comp = companies.find((c) => c.id === companyId);
    triggerToast(
      hasAccess
        ? `Revoked access to ${comp?.name || 'Company'} for ${targetUser.name}`
        : `Granted access to ${comp?.name || 'Company'} for ${targetUser.name}`
    );
  };

  const handleGrantAllForUser = (userId: string) => {
    if (!isAuthorized) return;
    const targetUser = users.find((u) => u.id === userId);
    if (!targetUser) return;

    const allCompIds = companies.map((c) => c.id);
    updateUserCompanyScope(userId, allCompIds);
    triggerToast(`Granted all Principal Companies to ${targetUser.name}`);
  };

  const handleRevokeAllForUser = (userId: string) => {
    if (!isAuthorized) return;
    const targetUser = users.find((u) => u.id === userId);
    if (!targetUser) return;

    updateUserCompanyScope(userId, []);
    triggerToast(`Applied Zero-Trust Lock (0 Companies) to ${targetUser.name}`);
  };

  const handleColumnGrantAll = (companyId: string) => {
    if (!isAuthorized) return;
    const comp = companies.find((c) => c.id === companyId);
    const updates = fieldUsers.map((u) => {
      const current = u.company_scope || [];
      const updated = current.includes(companyId) ? current : [...current, companyId];
      return { userId: u.id, companyIds: updated };
    });
    bulkUpdateUserCompanyScopes(updates);
    triggerToast(`Granted ${comp?.name || 'Company'} to all ${fieldUsers.length} filtered agents.`);
  };

  const handleColumnRevokeAll = (companyId: string) => {
    if (!isAuthorized) return;
    const comp = companies.find((c) => c.id === companyId);
    const updates = fieldUsers.map((u) => {
      const current = u.company_scope || [];
      const updated = current.filter((id) => id !== companyId);
      return { userId: u.id, companyIds: updated };
    });
    bulkUpdateUserCompanyScopes(updates);
    triggerToast(`Revoked ${comp?.name || 'Company'} from all ${fieldUsers.length} filtered agents.`);
  };

  const handleSelectAllRows = () => {
    if (selectedUserIds.length === fieldUsers.length) {
      setSelectedUserIds([]);
    } else {
      setSelectedUserIds(fieldUsers.map((u) => u.id));
    }
  };

  const handleToggleSelectRow = (userId: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const handleBulkGrantCompany = () => {
    if (!quickGrantCompanyId || selectedUserIds.length === 0) return;
    const comp = companies.find((c) => c.id === quickGrantCompanyId);
    const updates = selectedUserIds.map((uid) => {
      const u = users.find((usr) => usr.id === uid);
      const current = u?.company_scope || [];
      const updated = current.includes(quickGrantCompanyId) ? current : [...current, quickGrantCompanyId];
      return { userId: uid, companyIds: updated };
    });
    bulkUpdateUserCompanyScopes(updates);
    triggerToast(`Granted ${comp?.name} to ${selectedUserIds.length} selected agents.`);
    setQuickGrantCompanyId('');
  };

  const handleBulkRevokeAll = () => {
    if (selectedUserIds.length === 0) return;
    setIsConfirmRevokeModalOpen(true);
  };

  const handleConfirmBulkRevokeAll = () => {
    if (selectedUserIds.length === 0) {
      setIsConfirmRevokeModalOpen(false);
      return;
    }
    const updates = selectedUserIds.map((uid) => ({ userId: uid, companyIds: [] }));
    bulkUpdateUserCompanyScopes(updates);
    triggerToast(`Zero-Trust Lock applied to ${selectedUserIds.length} agents.`);
    setIsConfirmRevokeModalOpen(false);
  };

  const handleBulkGrantAllCompanies = () => {
    if (selectedUserIds.length === 0) return;
    const allCompIds = companies.map((c) => c.id);
    const updates = selectedUserIds.map((uid) => ({ userId: uid, companyIds: allCompIds }));
    bulkUpdateUserCompanyScopes(updates);
    triggerToast(`Granted all Principal Companies to ${selectedUserIds.length} agents.`);
  };

  const getRoleBadge = (role: User['role']) => {
    switch (role) {
      case 'COMMISSION_AGENT':
        return <span className={THEME_CLASSES.badgeSuccess}>CFS / Agent</span>;
      case 'SALES_EXECUTIVE':
        return <span className={THEME_CLASSES.badgeInfo}>Sales Exec</span>;
      case 'DISTRIBUTOR':
        return <span className={THEME_CLASSES.badgePending}>Distributor</span>;
      default:
        return <span className={THEME_CLASSES.badgeNeutral}>{role}</span>;
    }
  };

  return (
    <div className="space-y-6">
      {showNotification && (
        <div className="fixed top-5 right-5 z-50 flex items-center gap-2 bg-success-subtle border border-success-border text-success-fg px-4 py-3 rounded-lg shadow-[var(--shadow-modal)] text-xs font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{showNotification}</span>
        </div>
      )}

      {/* Header & Strategic Context */}
      <div className="card-surface rounded-xl p-5 space-y-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-brand-subtle border border-brand-border text-brand-fg">
              <Shield className="w-5 h-5" />
            </div>
            <h2 className="text-lg font-bold text-fg-emphasized tracking-tight">
              Field User Principal Company &amp; SKU Access Matrix
            </h2>
          </div>
          <p className="text-xs text-fg-muted max-w-3xl">
            Configure and enforce which Principal Company SKUs field agents (Commission Agents / CFS, Sales Executives, and Distributors) can browse and order. Permissions synchronize directly to field agents’ mobile apps in real time.
          </p>
        </div>

        {/* Metric Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-border">
          <div className="bg-muted p-3 rounded-lg border border-border">
            <div className="text-xs text-fg-muted">Field Raisers</div>
            <div className="text-xl font-bold text-fg-emphasized font-mono tabular-nums mt-0.5">{stats.total}</div>
            <div className="text-[11px] text-fg-subtle">CFS, SE &amp; Distributors</div>
          </div>

          <div className="bg-muted p-3 rounded-lg border border-border">
            <div className="text-xs text-success-fg flex items-center gap-1 font-medium">
              <Unlock className="w-3 h-3" /> All Brands Granted
            </div>
            <div className="text-xl font-bold text-success-fg font-mono tabular-nums mt-0.5">{stats.fullyGranted}</div>
            <div className="text-[11px] text-fg-subtle">Full catalog access</div>
          </div>

          <div className="bg-muted p-3 rounded-lg border border-border">
            <div className="text-xs text-info-fg font-medium">Custom Scoped</div>
            <div className="text-xl font-bold text-info-fg font-mono tabular-nums mt-0.5">{stats.partial}</div>
            <div className="text-[11px] text-fg-subtle">Specific company subset</div>
          </div>

          <div className="bg-muted p-3 rounded-lg border border-border">
            <div className="text-xs text-destructive-fg flex items-center gap-1 font-medium">
              <Lock className="w-3 h-3" /> Zero-Trust Locked
            </div>
            <div className="text-xl font-bold text-destructive-fg font-mono tabular-nums mt-0.5">{stats.zeroAccess}</div>
            <div className="text-[11px] text-fg-subtle">0 SKUs until assigned</div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-fg-muted bg-muted px-3.5 py-2 rounded-lg border border-border">
          <Info className="w-4 h-4 text-warning-fg shrink-0" />
          <span>
            <strong className="text-fg-emphasized">Zero-Trust Policy Active:</strong> Field agents with 0 assigned companies cannot view or punch orders. Any new company added in the master catalog remains hidden until explicitly toggled on here.
          </span>
        </div>
      </div>

      {/* Filter Bar & Controls */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between card-surface p-4 rounded-xl">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-fg-subtle absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search field agent by code, name, mobile, beat..."
            className={`${THEME_CLASSES.input} w-full pl-9 pr-3 py-2 text-xs`}
          />
        </div>

        <div className="flex items-center gap-1 bg-muted p-1 rounded-lg border border-border overflow-x-auto text-xs">
          {[
            {
              id: 'ALL' as const,
              label: `All Roles (${users.filter((u) => u.role === 'COMMISSION_AGENT' || u.role === 'SALES_EXECUTIVE' || u.role === 'DISTRIBUTOR').length})`
            },
            {
              id: 'COMMISSION_AGENT' as const,
              label: `CFS / Agents (${users.filter((u) => u.role === 'COMMISSION_AGENT').length})`
            },
            {
              id: 'SALES_EXECUTIVE' as const,
              label: `Sales Execs (${users.filter((u) => u.role === 'SALES_EXECUTIVE').length})`
            },
            {
              id: 'DISTRIBUTOR' as const,
              label: `Distributors (${users.filter((u) => u.role === 'DISTRIBUTOR').length})`
            },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setRoleFilter(tab.id)}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                roleFilter === tab.id
                  ? 'bg-brand-solid text-white'
                  : 'text-fg-muted hover:text-fg'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Bulk Action Toolbar */}
      {selectedUserIds.length > 0 && isAuthorized && (
        <div className="bg-brand-muted border border-brand-border p-3.5 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs text-fg">
          <div className="flex items-center gap-2">
            <span className={THEME_CLASSES.badgeBrand}>
              {selectedUserIds.length} Selected
            </span>
            <span className="font-medium">Batch actions on selected field agents:</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={quickGrantCompanyId}
              onChange={(e) => setQuickGrantCompanyId(e.target.value)}
              className={`${THEME_CLASSES.select} py-1.5`}
            >
              <option value="">-- Grant Specific Company --</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleBulkGrantCompany}
              disabled={!quickGrantCompanyId}
              className={THEME_CLASSES.buttonPrimary}
            >
              Apply Grant
            </button>

            <button
              type="button"
              onClick={handleBulkGrantAllCompanies}
              className={THEME_CLASSES.buttonSecondary}
            >
              Grant All Brands
            </button>

            <button
              type="button"
              onClick={handleBulkRevokeAll}
              className={THEME_CLASSES.buttonDestructiveSubtle}
            >
              <Lock className="w-3.5 h-3.5" />
              Apply Zero-Trust Lock
            </button>

            <button
              type="button"
              onClick={() => setSelectedUserIds([])}
              className="px-2.5 py-1.5 text-fg-muted hover:text-fg text-xs cursor-pointer"
            >
              Clear Selection
            </button>
          </div>
        </div>
      )}

      {/* Main Matrix Table */}
      <div className={THEME_CLASSES.tableWrapper}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse min-w-[850px]">
            <thead>
              <tr className={THEME_CLASSES.tableHeadRow}>
                <th className="py-3.5 px-4 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={fieldUsers.length > 0 && selectedUserIds.length === fieldUsers.length}
                    onChange={handleSelectAllRows}
                    disabled={!isAuthorized || fieldUsers.length === 0}
                    className="rounded border-border-strong accent-brand-solid cursor-pointer"
                  />
                </th>

                <th className="py-3.5 px-4 min-w-[240px]">
                  Field Agent &amp; Contact
                </th>

                <th className="py-3.5 px-4 min-w-[150px]">
                  Role &amp; Beat / Territory
                </th>

                {companies.map((company) => {
                  const skuCount = skuCountsByCompany[company.id] || 0;
                  return (
                    <th key={company.id} className="py-3.5 px-4 text-center min-w-[140px] border-l border-border">
                      <div className="flex flex-col items-center gap-1">
                        <CompanyLogo logoUrl={company.logo_url} name={company.name} code={company.code} size="sm" />
                        <span className="text-fg-emphasized font-semibold truncate max-w-[130px] normal-case">
                          {company.name}
                        </span>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="text-[10px] text-fg-subtle font-mono">
                            {company.code}
                          </span>
                          <span className="text-[10px] bg-surface border border-border text-fg-muted px-1 rounded normal-case">
                            {skuCount} SKUs
                          </span>
                        </div>

                        {isAuthorized && (
                          <div className="flex items-center gap-1 mt-1.5 text-[10px] normal-case">
                            <button
                              type="button"
                              onClick={() => handleColumnGrantAll(company.id)}
                              title={`Grant ${company.name} to all filtered agents`}
                              className="text-success-fg hover:underline font-semibold cursor-pointer"
                            >
                              All
                            </button>
                            <span className="text-fg-subtle">/</span>
                            <button
                              type="button"
                              onClick={() => handleColumnRevokeAll(company.id)}
                              title={`Revoke ${company.name} from all filtered agents`}
                              className="text-fg-muted hover:text-destructive-fg hover:underline font-semibold cursor-pointer"
                            >
                              None
                            </button>
                          </div>
                        )}
                      </div>
                    </th>
                  );
                })}

                <th className="py-3.5 px-4 text-center w-28 border-l border-border">
                  Quick Actions
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-border text-fg">
              {fieldUsers.length === 0 ? (
                <tr>
                  <td colSpan={3 + companies.length + 1} className="py-12 text-center text-fg-muted">
                    <Users className="w-8 h-8 mx-auto mb-2 text-fg-subtle" />
                    <p className="text-xs font-medium">No field agents found matching current filters.</p>
                  </td>
                </tr>
              ) : (
                fieldUsers.map((user) => {
                  const userScope = user.company_scope || [];
                  const isZeroTrustLocked = userScope.length === 0;
                  const isSelected = selectedUserIds.includes(user.id);

                  return (
                    <tr
                      key={user.id}
                      className={`hover:bg-muted/60 transition-colors ${
                        isSelected ? 'bg-brand-muted' : ''
                      }`}
                    >
                      <td className="py-3.5 px-4 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleSelectRow(user.id)}
                          disabled={!isAuthorized}
                          className="rounded border-border-strong accent-brand-solid cursor-pointer"
                        />
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-8 h-8 rounded-lg border flex items-center justify-center font-bold text-xs shrink-0 ${
                              isZeroTrustLocked
                                ? 'bg-destructive-subtle text-destructive-fg border-destructive-border'
                                : 'bg-success-subtle text-success-fg border-success-border'
                            }`}
                          >
                            {user.name.charAt(0)}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-fg-emphasized text-xs truncate flex items-center gap-1.5 flex-wrap">
                              <span>{user.name}</span>
                              <span className="text-[10px] font-mono font-bold text-brand-fg">
                                {resolveDisplayUserCode(user)}
                              </span>
                              {isZeroTrustLocked && (
                                <span title="Zero-Trust Locked (0 SKUs Accessible)">
                                  <Lock className="w-3.5 h-3.5 text-destructive-fg shrink-0" />
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-fg-muted font-mono tabular-nums">
                              +91-{user.mobile_number || 'N/A'}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="space-y-1">
                          {getRoleBadge(user.role)}
                          <div className="text-[11px] text-fg-muted truncate max-w-[150px]">
                            {user.beat_name || 'Standard Territory'}
                          </div>
                        </div>
                      </td>

                      {companies.map((company) => {
                        const hasAccess = userScope.includes(company.id);

                        return (
                          <td
                            key={company.id}
                            className="py-3.5 px-4 text-center border-l border-border"
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleAccess(user.id, company.id)}
                              disabled={!isAuthorized}
                              title={
                                !isAuthorized
                                  ? 'Only Admin/Sub-Admin can modify access matrix'
                                  : hasAccess
                                  ? `Click to revoke ${company.name}`
                                  : `Click to grant ${company.name}`
                              }
                              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                                hasAccess
                                  ? 'bg-success-solid'
                                  : 'bg-border-strong'
                              } ${!isAuthorized ? 'opacity-60 cursor-not-allowed' : ''}`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                                  hasAccess ? 'translate-x-5' : 'translate-x-0'
                                }`}
                              />
                            </button>
                            <div className="text-[10px] mt-1 font-mono">
                              {hasAccess ? (
                                <span className="text-success-fg font-semibold">GRANTED</span>
                              ) : (
                                <span className="text-fg-subtle">LOCKED</span>
                              )}
                            </div>
                          </td>
                        );
                      })}

                      <td className="py-3.5 px-4 text-center border-l border-border">
                        {isAuthorized ? (
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleGrantAllForUser(user.id)}
                              title="Grant all Principal Companies"
                              className="p-1 rounded text-fg-muted hover:text-success-fg hover:bg-success-subtle transition-colors cursor-pointer"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRevokeAllForUser(user.id)}
                              title="Revoke all (Apply Zero-Trust Lock)"
                              className="p-1 rounded text-fg-muted hover:text-destructive-fg hover:bg-destructive-subtle transition-colors cursor-pointer"
                            >
                              <XCircle className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-fg-subtle">View Only</span>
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

      {/* Audit Legend */}
      <div className="card-surface p-4 rounded-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-xs text-fg-muted">
        <div className="flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-success-solid"></span>
            <span className="text-fg">Active Access (SKUs visible in Mobile/Web catalog)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-border-strong"></span>
            <span>Restricted (Filtered out of Order Booking)</span>
          </div>
        </div>

        <div className="text-fg-subtle">
          Showing {fieldUsers.length} of {users.length} total users across {companies.length} Principal Companies.
        </div>
      </div>

      {/* Confirm Bulk Zero-Trust Lock Modal */}
      {isConfirmRevokeModalOpen && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className="modal-panel rounded-2xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center gap-2.5 text-destructive-fg border-b border-border pb-3">
              <Lock className="w-5 h-5 shrink-0" />
              <h3 className="font-bold text-sm text-fg-emphasized">Confirm Zero-Trust Access Lock</h3>
            </div>
            <p className="text-xs text-fg leading-relaxed">
              Apply Zero-Trust Lock (0 Principal Companies) to all{' '}
              <strong className="text-fg-emphasized">{selectedUserIds.length}</strong> selected field user(s)? They will not be able to view or book orders in the mobile app until re-assigned.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                onClick={() => setIsConfirmRevokeModalOpen(false)}
                className={THEME_CLASSES.buttonSecondary}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmBulkRevokeAll}
                className={THEME_CLASSES.buttonDestructiveSolid}
              >
                <Lock className="w-3.5 h-3.5" />
                Apply Zero-Trust Lock
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
