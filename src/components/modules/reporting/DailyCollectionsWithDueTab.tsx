import React, { useMemo, useState } from 'react';
import {
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  IndianRupee,
  Search,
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
import { formatISTDateTime } from '../../../utils/dateFormat';
import { getISTDateStringSafe } from '../../../utils/salesRepMetrics';
import {
  buildDailyCollectionRows,
  getISTMonthStart,
  shiftISTDate,
  TrackedReportRole,
} from '../../../utils/dailyBusinessReports';
import { THEME_CLASSES } from '../../../theme/tokens';
import { downloadCsvFile } from './reportUtils';

type CollectionDatePreset = 'TODAY' | 'YESTERDAY' | 'LAST_7D' | 'THIS_MONTH' | 'CUSTOM';
type CollectionStatusFilter = 'ALL' | 'VERIFIED' | 'PENDING';
type CollectionRoleFilter = 'ALL' | TrackedReportRole;

interface DailyCollectionsWithDueTabProps {
  payments: Payment[];
  users: User[];
  distributors: DistributorInstitution[];
  retailers: Retailer[];
  orders: Order[];
  invoices: Invoice[];
  salesRepRemittanceLedger: SalesRepRemittanceEntry[];
  partyCreditRecords: PartyCreditRecord[];
  defaultCreditLimit?: number;
}

const ROLE_BADGE_CLASSES: Record<TrackedReportRole, string> = {
  COMMISSION_AGENT:
    'bg-sky-50 text-sky-800 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:border-sky-800',
  DISTRIBUTOR:
    'bg-slate-100 text-slate-800 border border-slate-200 dark:bg-slate-800/70 dark:text-slate-200 dark:border-slate-700',
  SALES_EXECUTIVE:
    'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800',
};

export const DailyCollectionsWithDueTab: React.FC<DailyCollectionsWithDueTabProps> = ({
  payments,
  users,
  distributors,
  retailers,
  orders,
  invoices,
  salesRepRemittanceLedger,
  partyCreditRecords,
  defaultCreditLimit,
}) => {
  const todayIST = useMemo(() => getISTDateStringSafe(), []);
  const [datePreset, setDatePreset] = useState<CollectionDatePreset>('TODAY');
  const [fromDate, setFromDate] = useState<string>(todayIST);
  const [toDate, setToDate] = useState<string>(todayIST);
  const [roleFilter, setRoleFilter] = useState<CollectionRoleFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<CollectionStatusFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const applyPreset = (preset: CollectionDatePreset) => {
    setDatePreset(preset);
    if (preset === 'TODAY') {
      setFromDate(todayIST);
      setToDate(todayIST);
    } else if (preset === 'YESTERDAY') {
      const y = shiftISTDate(todayIST, -1);
      setFromDate(y);
      setToDate(y);
    } else if (preset === 'LAST_7D') {
      setFromDate(shiftISTDate(todayIST, -6));
      setToDate(todayIST);
    } else if (preset === 'THIS_MONTH') {
      setFromDate(getISTMonthStart(todayIST));
      setToDate(todayIST);
    }
  };

  const allRows = useMemo(
    () =>
      buildDailyCollectionRows({
        payments,
        users,
        distributors,
        retailers,
        orders,
        invoices,
        salesRepRemittanceLedger,
        defaultCreditLimit,
        precomputedPartyCreditRecords: partyCreditRecords,
      }),
    [
      payments,
      users,
      distributors,
      retailers,
      orders,
      invoices,
      salesRepRemittanceLedger,
      defaultCreditLimit,
      partyCreditRecords,
    ]
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRows.filter((row) => {
      if (fromDate && row.dateIST < fromDate) return false;
      if (toDate && row.dateIST > toDate) return false;
      if (roleFilter !== 'ALL' && row.role !== roleFilter) return false;
      if (statusFilter === 'VERIFIED' && row.normalizedStatus !== 'VERIFIED') return false;
      if (statusFilter === 'PENDING' && row.normalizedStatus !== 'PENDING') return false;
      if (q) {
        const hit =
          row.partyName.toLowerCase().includes(q) ||
          row.partyCode.toLowerCase().includes(q) ||
          row.referenceNumber.toLowerCase().includes(q) ||
          (row.payment.payment_number || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [allRows, fromDate, toDate, roleFilter, statusFilter, searchQuery]);

  const summary = useMemo(() => {
    let verifiedTotal = 0;
    let verifiedCount = 0;
    let pendingTotal = 0;
    let pendingCount = 0;
    let cashTotal = 0;
    let upiTotal = 0;
    let neftRtgsTotal = 0;
    let chequeTotal = 0;

    const uniquePartyDueMap = new Map<string, number>();

    for (const row of filteredRows) {
      if (row.normalizedStatus === 'VERIFIED') {
        verifiedTotal += row.receivedAmount;
        verifiedCount += 1;
        if (row.normalizedModeBucket === 'CASH') cashTotal += row.receivedAmount;
        else if (row.normalizedModeBucket === 'UPI') upiTotal += row.receivedAmount;
        else if (row.normalizedModeBucket === 'NEFT_RTGS') neftRtgsTotal += row.receivedAmount;
        else if (row.normalizedModeBucket === 'CHEQUE') chequeTotal += row.receivedAmount;
      } else {
        pendingTotal += row.receivedAmount;
        pendingCount += 1;
      }

      if (!uniquePartyDueMap.has(row.partyKey)) {
        uniquePartyDueMap.set(row.partyKey, row.currentLedgerDue);
      }
    }

    const combinedLedgerDue = Array.from(uniquePartyDueMap.values()).reduce(
      (sum, due) => sum + due,
      0
    );

    return {
      verifiedTotal,
      verifiedCount,
      pendingTotal,
      pendingCount,
      cashTotal,
      upiTotal,
      neftRtgsTotal,
      chequeTotal,
      combinedLedgerDue,
      uniquePartiesCount: uniquePartyDueMap.size,
    };
  }, [filteredRows]);

  const handleExportCsv = () => {
    downloadCsvFile(
      `Collections_With_Ledger_Due_${fromDate || 'all'}_to_${toDate || 'all'}.csv`,
      [
        'Date & Time (IST)',
        'User / Party Name',
        'Code',
        'Role',
        'Payment Ref #',
        'Mode',
        'Status',
        'Received Amount (INR)',
        'Current Ledger Due (INR)',
      ],
      filteredRows.map((row) => [
        formatISTDateTime(row.timestamp),
        row.partyName,
        row.partyCode,
        row.roleLabel,
        row.referenceNumber,
        row.modeLabel,
        row.statusLabel,
        row.receivedAmount.toFixed(2),
        row.currentLedgerDue.toFixed(2),
      ])
    );
  };

  return (
    <div className="space-y-4">
      {/* Header & Filter Bar */}
      <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2">
              <IndianRupee size={16} className="text-emerald-700 dark:text-emerald-300" />
              Daily &amp; Date-Range Collections With Current Ledger Due
            </h2>
            <p className="text-xs text-fg-muted mt-0.5">
              Verified and pending receipts in IST alongside each party&apos;s live ledger due balance.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRows.length === 0}
            className={`${THEME_CLASSES.buttonSecondary} !text-xs inline-flex items-center gap-1.5 disabled:opacity-50`}
          >
            <Download size={14} />
            Export CSV
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'TODAY', label: 'Today' },
              { id: 'YESTERDAY', label: 'Yesterday' },
              { id: 'LAST_7D', label: 'Last 7 Days' },
              { id: 'THIS_MONTH', label: 'This Month' },
            ] as const
          ).map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyPreset(preset.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                datePreset === preset.id
                  ? 'bg-slate-800 text-white border-slate-800 dark:bg-slate-200 dark:text-slate-900 dark:border-slate-200'
                  : 'bg-surface text-fg-muted border-border hover:bg-muted hover:text-fg-emphasized'
              }`}
            >
              {preset.label}
            </button>
          ))}

          <div className="flex flex-wrap items-center gap-2 ml-0 sm:ml-2">
            <label className="flex items-center gap-1.5 text-xs text-fg-muted font-medium">
              <Calendar size={13} />
              <span>From</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setDatePreset('CUSTOM');
                  setFromDate(e.target.value);
                }}
                className={`${THEME_CLASSES.input} !py-1 !text-xs`}
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-fg-muted font-medium">
              <span>To</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setDatePreset('CUSTOM');
                  setToDate(e.target.value);
                }}
                className={`${THEME_CLASSES.input} !py-1 !text-xs`}
              />
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as CollectionRoleFilter)}
              className={`${THEME_CLASSES.select} font-semibold`}
            >
              <option value="ALL">All Roles</option>
              <option value="COMMISSION_AGENT">CFS</option>
              <option value="DISTRIBUTOR">Distributor</option>
              <option value="SALES_EXECUTIVE">Sales Rep</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as CollectionStatusFilter)}
              className={`${THEME_CLASSES.select} font-semibold`}
            >
              <option value="ALL">All Statuses</option>
              <option value="VERIFIED">Verified</option>
              <option value="PENDING">Pending Verification</option>
            </select>
          </div>

          <div className="relative w-full sm:w-64">
            <Search size={14} className="absolute left-2.5 top-2.5 text-fg-subtle" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, code, ref #..."
              className={`${THEME_CLASSES.input} w-full pl-8`}
            />
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className={`${THEME_CLASSES.card} p-4 space-y-1`}>
          <div className="flex items-center justify-between text-xs font-medium text-fg-muted">
            <span>Total Verified Received</span>
            <CheckCircle2 size={15} className="text-emerald-700 dark:text-emerald-300" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-emerald-800 dark:text-emerald-200">
            {formatINR(summary.verifiedTotal)}
          </div>
          <div className="text-[11px] text-fg-subtle tabular-nums">
            {summary.verifiedCount} {summary.verifiedCount === 1 ? 'verified receipt' : 'verified receipts'}
          </div>
        </div>

        <div className={`${THEME_CLASSES.card} p-4 space-y-1`}>
          <div className="flex items-center justify-between text-xs font-medium text-fg-muted">
            <span>Pending Verification</span>
            <Clock size={15} className="text-amber-700 dark:text-amber-300" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-800 dark:text-amber-200">
            {formatINR(summary.pendingTotal)}
          </div>
          <div className="text-[11px] text-fg-subtle tabular-nums">
            {summary.pendingCount} {summary.pendingCount === 1 ? 'pending receipt' : 'pending receipts'}
          </div>
        </div>

        <div className={`${THEME_CLASSES.card} p-4 space-y-1.5`}>
          <div className="flex items-center justify-between text-xs font-medium text-fg-muted">
            <span>Collection by Mode (Verified)</span>
            <Banknote size={15} className="text-fg-muted" />
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums">
            <div className="flex justify-between gap-1">
              <span className="font-sans text-fg-muted">Cash</span>
              <span className="font-semibold text-fg-emphasized">{formatINR(summary.cashTotal)}</span>
            </div>
            <div className="flex justify-between gap-1">
              <span className="font-sans text-fg-muted">UPI</span>
              <span className="font-semibold text-fg-emphasized">{formatINR(summary.upiTotal)}</span>
            </div>
            <div className="flex justify-between gap-1">
              <span className="font-sans text-fg-muted">NEFT / RTGS</span>
              <span className="font-semibold text-fg-emphasized">{formatINR(summary.neftRtgsTotal)}</span>
            </div>
            <div className="flex justify-between gap-1">
              <span className="font-sans text-fg-muted">Cheque</span>
              <span className="font-semibold text-fg-emphasized">{formatINR(summary.chequeTotal)}</span>
            </div>
          </div>
        </div>

        <div className={`${THEME_CLASSES.card} p-4 space-y-1`}>
          <div className="flex items-center justify-between text-xs font-medium text-fg-muted">
            <span>Combined Current Ledger Due</span>
            <IndianRupee size={15} className="text-slate-600 dark:text-slate-300" />
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-fg-emphasized">
            {formatINR(summary.combinedLedgerDue)}
          </div>
          <div className="text-[11px] text-fg-subtle tabular-nums">
            Across {summary.uniquePartiesCount} {summary.uniquePartiesCount === 1 ? 'listed party' : 'listed parties'}
          </div>
        </div>
      </div>

      {/* Collections + Ledger Due Table (No Route / Beat / Rep Mapping Columns) */}
      <div className={THEME_CLASSES.tableWrapper}>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className={`${THEME_CLASSES.tableHeadRow} text-[10px]`}>
                <th className="py-3 px-4">Date &amp; Time (IST)</th>
                <th className="py-3 px-4">User / Party Name &amp; Code</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Payment Ref #</th>
                <th className="py-3 px-4">Mode</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Received Amount</th>
                <th className="py-3 px-4 text-right">Current Ledger Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-fg">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-fg-subtle">
                    No collections found for the selected date range and filters.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr key={row.payment.id} className={THEME_CLASSES.tableRow}>
                    <td className="py-3 px-4 font-mono text-[11px] text-fg-muted tabular-nums whitespace-nowrap">
                      {formatISTDateTime(row.timestamp)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-fg-emphasized">{row.partyName}</div>
                      <div className="text-[10px] font-mono text-fg-subtle">{row.partyCode}</div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold ${ROLE_BADGE_CLASSES[row.role]}`}
                      >
                        {row.roleLabel}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-fg-muted">
                      {row.referenceNumber}
                    </td>
                    <td className="py-3 px-4 font-medium text-fg whitespace-nowrap">
                      {row.modeLabel}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {row.normalizedStatus === 'VERIFIED' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800">
                          <CheckCircle2 size={11} />
                          {row.statusLabel}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800">
                          <Clock size={11} />
                          {row.statusLabel}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-emerald-800 dark:text-emerald-200 whitespace-nowrap">
                      {formatINR(row.receivedAmount)}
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
                        {row.currentLedgerDue < 0
                          ? `${formatINR(Math.abs(row.currentLedgerDue))} Cr`
                          : formatINR(row.currentLedgerDue)}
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
  );
};
