import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Download,
  Search,
  UserCheck,
  UserX,
  Users,
  Percent,
} from 'lucide-react';
import {
  DistributorInstitution,
  Invoice,
  Order,
  Payment,
  Retailer,
  SalesRepRemittanceEntry,
  User,
} from '../../../types';
import { PartyCreditRecord } from '../../../utils/creditLedger';
import { formatINR } from '../../../utils/currency';
import { formatISTDateOnly } from '../../../utils/dateFormat';
import { getISTDateStringSafe } from '../../../utils/salesRepMetrics';
import {
  computeDailyUserActivity,
  TrackedReportRole,
} from '../../../utils/dailyBusinessReports';
import { THEME_CLASSES } from '../../../theme/tokens';
import { downloadCsvFile } from './reportUtils';

type ActivityRoleFilter = 'ALL' | TrackedReportRole;
type ActivitySectionView = 'BOTH' | 'ACTIVE' | 'INACTIVE';

interface DailyUserActivityTabProps {
  users: User[];
  distributors: DistributorInstitution[];
  retailers: Retailer[];
  orders: Order[];
  invoices: Invoice[];
  payments: Payment[];
  salesRepRemittanceLedger: SalesRepRemittanceEntry[];
  partyCreditRecords: PartyCreditRecord[];
  defaultCreditLimit?: number;
  isBillingScoped?: boolean;
}

const ROLE_BADGE_CLASSES: Record<TrackedReportRole, string> = {
  COMMISSION_AGENT:
    'bg-sky-50 text-sky-800 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:border-sky-800',
  DISTRIBUTOR:
    'bg-slate-100 text-slate-800 border border-slate-200 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700',
  SALES_EXECUTIVE:
    'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800',
};

export const DailyUserActivityTab: React.FC<DailyUserActivityTabProps> = ({
  users,
  distributors,
  retailers,
  orders,
  invoices,
  payments,
  salesRepRemittanceLedger,
  partyCreditRecords,
  defaultCreditLimit,
  isBillingScoped = false,
}) => {
  const todayIST = useMemo(() => getISTDateStringSafe(), []);
  const [targetDate, setTargetDate] = useState<string>(todayIST);
  const [roleFilter, setRoleFilter] = useState<ActivityRoleFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sectionView, setSectionView] = useState<ActivitySectionView>('BOTH');

  const effectiveUsers = useMemo(
    () =>
      isBillingScoped
        ? users.filter((u) => u.role === 'COMMISSION_AGENT' || u.role === 'DISTRIBUTOR')
        : users,
    [isBillingScoped, users]
  );

  const effectiveRoleFilter: ActivityRoleFilter =
    isBillingScoped && roleFilter === 'SALES_EXECUTIVE' ? 'ALL' : roleFilter;

  const activity = useMemo(
    () =>
      computeDailyUserActivity({
        targetDateIST: targetDate || todayIST,
        users: effectiveUsers,
        distributors,
        retailers,
        orders,
        invoices,
        payments,
        salesRepRemittanceLedger,
        defaultCreditLimit,
        precomputedPartyCreditRecords: partyCreditRecords,
      }),
    [
      targetDate,
      todayIST,
      effectiveUsers,
      distributors,
      retailers,
      orders,
      invoices,
      payments,
      salesRepRemittanceLedger,
      defaultCreditLimit,
      partyCreditRecords,
    ]
  );

  const filterRow = (row: (typeof activity.activeRows)[number]) => {
    if (isBillingScoped && row.role === 'SALES_EXECUTIVE') return false;
    if (effectiveRoleFilter !== 'ALL' && row.role !== effectiveRoleFilter) return false;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      if (!row.name.toLowerCase().includes(q) && !row.code.toLowerCase().includes(q)) {
        return false;
      }
    }
    return true;
  };

  const filteredActive = useMemo(
    () => activity.activeRows.filter(filterRow),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activity.activeRows, isBillingScoped, effectiveRoleFilter, searchQuery]
  );

  const filteredInactive = useMemo(
    () => activity.inactiveRows.filter(filterRow),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activity.inactiveRows, isBillingScoped, effectiveRoleFilter, searchQuery]
  );

  const filteredTotal = filteredActive.length + filteredInactive.length;
  const filteredParticipation =
    filteredTotal > 0 ? Math.round((filteredActive.length / filteredTotal) * 1000) / 10 : 0;

  const handleExportCsv = () => {
    const csvRows = [
      ...filteredActive.map((row) => [
        'Active (Ordered)',
        row.name,
        row.code,
        row.roleLabel,
        row.ordersOnDateCount,
        row.ordersOnDateValue.toFixed(2),
        row.lastOrderDateIST ? formatISTDateOnly(row.lastOrderDateIST) : 'Never Ordered',
        row.daysSinceLastOrder !== null ? String(row.daysSinceLastOrder) : 'Never',
        row.currentLedgerDue.toFixed(2),
      ]),
      ...filteredInactive.map((row) => [
        'Inactive ',
        row.name,
        row.code,
        row.roleLabel,
        0,
        '0.00',
        row.lastOrderDateIST ? formatISTDateOnly(row.lastOrderDateIST) : 'Never Ordered',
        row.daysSinceLastOrder !== null ? String(row.daysSinceLastOrder) : 'Never',
        row.currentLedgerDue.toFixed(2),
      ]),
    ];

    downloadCsvFile(
      `Daily_Active_Inactive_Users_${targetDate || todayIST}.csv`,
      [
        'Activity Status',
        'Name',
        'User Code',
        'Role',
        'Orders Count',
        'Order Value (INR)',
        'Last Order Date (IST)',
        'Days Since Last Order',
        'Current Ledger Due (INR)',
      ],
      csvRows
    );
  };

  const formatLedgerDue = (due: number) =>
    due < 0 ? `${formatINR(Math.abs(due))} Cr` : formatINR(due);

  return (
    <div className="space-y-4">
      {/* Header & Filter Bar */}
      <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
              <Users size={16} className="text-sky-700 dark:text-sky-300" />
              Daily Active vs. Inactive Ordering Users
            </h2>
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredTotal === 0}
            className={`${THEME_CLASSES.buttonSecondary} !text-xs inline-flex items-center gap-1.5 disabled:opacity-50`}
          >
            <Download size={14} />
            Export CSV
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5 text-fg-muted font-medium">
              <Calendar size={13} />
              <span>Target Date (IST)</span>
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value || todayIST)}
                className={`${THEME_CLASSES.input} !py-1 !text-xs`}
              />
            </label>

            <select
              value={effectiveRoleFilter}
              onChange={(e) => setRoleFilter(e.target.value as ActivityRoleFilter)}
              className={`${THEME_CLASSES.select} font-semibold`}
            >
              <option value="ALL">All Roles</option>
              {!isBillingScoped && <option value="SALES_EXECUTIVE">Sales Rep</option>}
              <option value="COMMISSION_AGENT">CFS</option>
              <option value="DISTRIBUTOR">Distributor</option>
            </select>

            <div className="inline-flex rounded-lg border border-border overflow-hidden bg-surface">
              {(
                [
                  { id: 'BOTH', label: 'Both Sections' },
                  { id: 'ACTIVE', label: `Active (${filteredActive.length})` },
                  { id: 'INACTIVE', label: `Inactive (${filteredInactive.length})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSectionView(opt.id)}
                  className={`px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                    sectionView === opt.id
                      ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
                      : 'text-fg-muted hover:text-fg-emphasized hover:bg-muted'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search size={14} className="absolute left-2.5 top-2.5 text-fg-subtle" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name or code..."
              className={`${THEME_CLASSES.input} w-full pl-8`}
            />
          </div>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className={`${THEME_CLASSES.card} p-4 space-y-1`}>
          <div className="flex items-center justify-between text-xs font-medium text-fg-muted">
            <span>Total Active Users</span>
            <Users size={15} className="text-slate-600 dark:text-slate-300" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-fg-emphasized">
            {filteredTotal}
          </div>
          <div className="text-[11px] text-fg-subtle">
            {isBillingScoped ? 'Mapped CFS & Distributor universe' : 'Sales Rep, CFS & Distributor universe'}
          </div>
        </div>

        <div className={`${THEME_CLASSES.card} p-4 space-y-1`}>
          <div className="flex items-center justify-between text-xs font-medium text-fg-muted">
            <span>Ordered on Selected Date</span>
            <UserCheck size={15} className="text-emerald-700 dark:text-emerald-300" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-800 dark:text-emerald-200">
            {filteredActive.length}
          </div>
          <div className="text-[11px] text-fg-subtle tabular-nums">
            {formatISTDateOnly(targetDate || todayIST)}
          </div>
        </div>

        <div className={`${THEME_CLASSES.card} p-4 space-y-1`}>
          <div className="flex items-center justify-between text-xs font-medium text-fg-muted">
            <span>Did Not Order on Date</span>
            <UserX size={15} className="text-amber-700 dark:text-amber-300" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-800 dark:text-amber-200">
            {filteredInactive.length}
          </div>
          <div className="text-[11px] text-fg-subtle">
            Follow-up list for {formatISTDateOnly(targetDate || todayIST)}
          </div>
        </div>

        <div className={`${THEME_CLASSES.card} p-4 space-y-1`}>
          <div className="flex items-center justify-between text-xs font-medium text-fg-muted">
            <span>Participation Rate</span>
            <Percent size={15} className="text-sky-700 dark:text-sky-300" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-sky-800 dark:text-sky-200">
            {filteredParticipation.toFixed(1)}%
          </div>
          <div className="text-[11px] text-fg-subtle tabular-nums">
            {filteredActive.length} of {filteredTotal} placed an order
          </div>
        </div>
      </div>

      {/* Section A — Active (Ordered on Selected Date) */}
      {(sectionView === 'BOTH' || sectionView === 'ACTIVE') && (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-1.5">
              <CheckCircle2 size={14} className="text-emerald-700 dark:text-emerald-300" />
              Active (Ordered on {formatISTDateOnly(targetDate || todayIST)}) ({filteredActive.length})
            </h3>
          </div>
          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={`${THEME_CLASSES.tableHeadRow} text-[10px]`}>
                    <th className="py-3 px-4">Name</th>
                    <th className="py-3 px-4">User Code</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4 text-right">Orders Count</th>
                    <th className="py-3 px-4 text-right">Order Value</th>
                    <th className="py-3 px-4 text-right">Current Ledger Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-fg">
                  {filteredActive.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-fg-subtle">
                        No users placed an order on this date for the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredActive.map((row) => (
                      <tr key={row.entityKey} className={THEME_CLASSES.tableRow}>
                        <td className="py-3 px-4 font-semibold text-fg-emphasized">{row.name}</td>
                        <td className="py-3 px-4 font-mono text-[11px] text-fg-muted">{row.code}</td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold ${ROLE_BADGE_CLASSES[row.role]}`}
                          >
                            {row.roleLabel}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-fg-emphasized">
                          {row.ordersOnDateCount}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-emerald-800 dark:text-emerald-200 whitespace-nowrap">
                          {formatINR(row.ordersOnDateValue)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                          <span
                            className={
                              row.currentLedgerDue > 0
                                ? 'text-fg-emphasized'
                                : row.currentLedgerDue < 0
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-fg-muted'
                            }
                          >
                            {formatLedgerDue(row.currentLedgerDue)}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Section B — Did Not Order on Selected Date */}
      {(sectionView === 'BOTH' || sectionView === 'INACTIVE') && (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-1.5">
              <UserX size={14} className="text-amber-700 dark:text-amber-300" />
              Did Not Order on {formatISTDateOnly(targetDate || todayIST)} ({filteredInactive.length})
            </h3>
          </div>
          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={`${THEME_CLASSES.tableHeadRow} text-[10px]`}>
                    <th className="py-3 px-4">Name</th>
                    <th className="py-3 px-4">User Code</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Last Order Date (IST)</th>
                    <th className="py-3 px-4 text-right">Days Since Last Order</th>
                    <th className="py-3 px-4 text-right">Current Ledger Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-fg">
                  {filteredInactive.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-fg-subtle">
                        Every active user in this filter placed at least one order on this date.
                      </td>
                    </tr>
                  ) : (
                    filteredInactive.map((row) => (
                      <tr key={row.entityKey} className={THEME_CLASSES.tableRow}>
                        <td className="py-3 px-4 font-semibold text-fg-emphasized">{row.name}</td>
                        <td className="py-3 px-4 font-mono text-[11px] text-fg-muted">{row.code}</td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold ${ROLE_BADGE_CLASSES[row.role]}`}
                          >
                            {row.roleLabel}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-fg-muted whitespace-nowrap">
                          {row.lastOrderDateIST
                            ? formatISTDateOnly(row.lastOrderDateIST)
                            : 'Never Ordered'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                          {row.daysSinceLastOrder !== null ? (
                            <span
                              className={
                                row.daysSinceLastOrder >= 7
                                  ? 'font-bold text-amber-800 dark:text-amber-200'
                                  : 'font-semibold text-fg-muted'
                              }
                            >
                              {row.daysSinceLastOrder}{' '}
                              {row.daysSinceLastOrder === 1 ? 'day' : 'days'}
                            </span>
                          ) : (
                            <span className="text-amber-800 dark:text-amber-200 font-semibold">
                              Never Ordered
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                          <span
                            className={
                              row.currentLedgerDue > 0
                                ? 'text-fg-emphasized'
                                : row.currentLedgerDue < 0
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-fg-muted'
                            }
                          >
                            {formatLedgerDue(row.currentLedgerDue)}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
