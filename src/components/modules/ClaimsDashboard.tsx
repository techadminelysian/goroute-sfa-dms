import React, { useState } from 'react';
import { useAppStore } from '../../data/store';
import { KPICard } from '../common/KPICard';
import { PageHeader } from '../common/PageHeader';
import { formatINR } from '../../utils/currency';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import {
  FileCheck2,
  AlertTriangle,
  Building,
  CheckCircle2,
  Search,
  Filter,
  ShieldAlert
} from 'lucide-react';

export const ClaimsDashboard: React.FC = () => {
  const {
    activeTenantSettings,
    companies,
    claims,
    updateClaimStatus,
  } = useAppStore();

  const [filterCompany, setFilterCompany] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Filter claims
  const filteredClaims = claims.filter((c) => {
    if (filterCompany !== 'ALL' && c.company_id !== filterCompany) return false;
    if (filterStatus !== 'ALL' && c.status !== filterStatus) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        c.claim_number.toLowerCase().includes(q) ||
        c.sku_name.toLowerCase().includes(q) ||
        c.company_name.toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Calculate Metrics
  const totalClaimAmount = filteredClaims.reduce((sum, c) => sum + c.claim_amount, 0);
  const settledClaimAmount = filteredClaims
    .filter((c) => c.status === 'SETTLED')
    .reduce((sum, c) => sum + c.claim_amount, 0);
  const settledClaimsCount = filteredClaims.filter((c) => c.status === 'SETTLED').length;
  const openClaimsCount = filteredClaims.filter((c) => c.status !== 'SETTLED' && c.status !== 'REJECTED').length;
  const leakageFlaggedCount = filteredClaims.filter((c) => c.is_leakage_flagged).length;

  return (
    <div className="space-y-6">
      {/* Unified Module Header */}
      <PageHeader
        icon={FileCheck2}
        title="Principal Company Claims & Scheme Margin Recovery"
        subtitle={`Auto-leakage flag active: below-cost SKUs invoiced without a matching claim or outside the ${activeTenantSettings.claim_recoverable_days}-day window are flagged automatically.`}
        actions={
          <span className={THEME_CLASSES.badgePending}>
            <ShieldAlert size={13} /> Recoverable Window: {activeTenantSettings.claim_recoverable_days} Days
          </span>
        }
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Total Claims Receivable"
          value={formatINR(totalClaimAmount)}
          delta={{ value: `${openClaimsCount} open`, isPositive: openClaimsCount === 0, label: 'pending settlement' }}
          icon={FileCheck2}
          subtext="From principal companies"
          accentColor="#f59e0b"
        />
        <KPICard
          title="Settled & Recovered"
          value={formatINR(settledClaimAmount)}
          delta={{ value: `${settledClaimsCount} settled`, isPositive: true, label: 'credit notes received' }}
          icon={CheckCircle2}
          subtext="Bank/credit settled"
          accentColor="#059669"
        />
        <KPICard
          title="Auto-Leakage Risk Flags"
          value={leakageFlaggedCount}
          delta={{ value: `${leakageFlaggedCount} flagged`, isPositive: leakageFlaggedCount === 0, label: 'unmatched margins' }}
          icon={AlertTriangle}
          subtext="Selling price < Landing"
          badge="Audit Flag"
          accentColor="#e11d48"
        />
        <KPICard
          title="Principal Companies Tracked"
          value={companies.length}
          delta={{ value: `${companies.length} active`, isPositive: true, label: 'configured in tenant' }}
          icon={Building}
          subtext="C&F / SS / TCD principals"
        />
      </div>

      {/* Leakage Safeguard Banner */}
      {leakageFlaggedCount > 0 && (
        <div className="p-4 bg-destructive-subtle border border-destructive-border rounded-xl flex items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-destructive-emph text-destructive-fg border border-destructive-border flex items-center justify-center shrink-0">
              <AlertTriangle size={20} />
            </div>
            <div>
              <div className="font-bold text-fg-emphasized text-sm">
                Auto-Leakage Safeguard Triggered ({leakageFlaggedCount} Items)
              </div>
              <p className="text-fg mt-0.5">
                The system detected below-cost SKU invoices where scheme claims have not been submitted to the principal company within the configured {activeTenantSettings.claim_recoverable_days}-day window.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className={`${THEME_CLASSES.card} p-3 flex flex-wrap items-center justify-between gap-3 text-xs`}>
        <div className="flex items-center gap-3 flex-wrap">
          {/* Company Filter */}
          <div className="flex items-center gap-1.5">
            <Filter size={14} className="text-fg-muted" />
            <span className="text-fg-muted font-medium">Principal Company:</span>
            <select
              value={filterCompany}
              onChange={(e) => setFilterCompany(e.target.value)}
              className={THEME_CLASSES.select}
            >
              <option value="ALL">All Principal Companies ({companies.length})</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          {/* Status Filter */}
          <div className="flex items-center gap-1.5">
            <span className="text-fg-muted font-medium">Status:</span>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className={THEME_CLASSES.select}
            >
              <option value="ALL">All Claim Statuses</option>
              <option value="RAISED">RAISED</option>
              <option value="SUBMITTED">SUBMITTED</option>
              <option value="SETTLED">SETTLED</option>
              <option value="REJECTED">REJECTED</option>
            </select>
          </div>
        </div>

        {/* Search */}
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-2.5 top-2.5 text-fg-subtle" />
          <input
            type="text"
            placeholder="Search claim #, SKU, company..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className={`${THEME_CLASSES.input} w-full pl-8`}
          />
        </div>
      </div>

      {/* Claims Table */}
      <div className={THEME_CLASSES.tableWrapper}>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className={THEME_CLASSES.tableHeadRow}>
                <th className="py-3 px-4">Claim # & Dates</th>
                <th className="py-3 px-4">Principal Company</th>
                <th className="py-3 px-4">SKU Product</th>
                <th className="py-3 px-4">Claim Type</th>
                <th className="py-3 px-4 text-right">Qty × Rate</th>
                <th className="py-3 px-4 text-right">Claim Value (₹)</th>
                <th className="py-3 px-4 text-center">Leakage Risk</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="text-fg">
              {filteredClaims.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-fg-subtle">
                    No claims entries match selected filters.
                  </td>
                </tr>
              ) : (
                filteredClaims.map((c) => (
                  <tr key={c.id} className={THEME_CLASSES.tableRow}>
                    <td className="py-3 px-4 font-mono font-semibold text-fg-emphasized">
                      {c.claim_number}
                      <div className="text-[10px] text-fg-subtle font-sans font-normal">
                        Raised: {c.raised_date}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-medium text-fg">
                      {c.company_name}
                    </td>
                    <td className="py-3 px-4 font-semibold text-fg-emphasized">
                      {c.sku_name}
                    </td>
                    <td className="py-3 px-4">
                      <span className={THEME_CLASSES.badgeNeutral}>
                        {c.claim_type}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-fg-muted">
                      {c.quantity} × ₹{c.rate_per_unit}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-success-fg text-sm">
                      ₹{c.claim_amount.toLocaleString('en-IN')}
                    </td>
                    <td className="py-3 px-4 text-center">
                      {c.is_leakage_flagged ? (
                        <span className={THEME_CLASSES.badgeAlert}>
                          <AlertTriangle size={10} /> Leakage Flag
                        </span>
                      ) : (
                        <span className="text-[10px] text-fg-subtle font-mono">Normal</span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <span className={getStatusBadgeClasses(c.status)}>
                        {c.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-1">
                      {c.status === 'RAISED' && (
                        <button
                          type="button"
                          onClick={() => updateClaimStatus(c.id, 'SUBMITTED')}
                          className={THEME_CLASSES.buttonPrimary}
                        >
                          Submit
                        </button>
                      )}
                      {c.status === 'SUBMITTED' && (
                        <button
                          type="button"
                          onClick={() => updateClaimStatus(c.id, 'SETTLED')}
                          className={THEME_CLASSES.buttonSuccess}
                        >
                          Settle
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
