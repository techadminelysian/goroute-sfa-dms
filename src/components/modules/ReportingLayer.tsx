import React, { useState } from 'react';
import { useAppStore } from '../../data/store';
import { KPICard } from '../common/KPICard';
import { CompanyLogo } from '../common/CompanyLogo';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import {
  buildDispatchBatchHistorySummaries,
  getOrderEffectiveDispatchDate,
  isOrderAlreadyDispatched,
} from '../../utils/dispatchBatching';
import {
  doesOrderBelongToDispatchPoint,
  getEffectiveLineCompanyId,
  UNMAPPED_DISPATCH_POINT_ID,
} from '../../utils/dispatchRouting';
import {
  BarChart3,
  TrendingUp,
  PieChart,
  ShieldAlert,
  FileSpreadsheet,
  Building,
  DollarSign,
  AlertTriangle,
  Calendar,
  Truck,
  Download,
  ChevronDown,
  ChevronUp,
  Warehouse,
  CheckCircle2,
  Clock
} from 'lucide-react';

export const ReportingLayer: React.FC = () => {
  const {
    activeTenant,
    companies,
    dispatchPoints = [],
    skus,
    orders,
    invoices,
    claims,
    retailers,
    stockLedger
  } = useAppStore();

  const [activeReportTab, setActiveReportTab] = useState<
    | 'SALES_VS_COLLECTION'
    | 'INVENTORY_VARIANCE'
    | 'CLAIMS_AGING'
    | 'CHANNEL_PERFORMANCE'
    | 'OUTSTANDING_CREDIT'
    | 'DISPATCH_BATCH_HISTORY'
  >('SALES_VS_COLLECTION');

  // Dispatch Batch History Filters
  const [batchFromDate, setBatchFromDate] = useState<string>('');
  const [batchToDate, setBatchToDate] = useState<string>('');
  const [batchDpFilter, setBatchDpFilter] = useState<string>('ALL');
  const [batchCompanyFilter, setBatchCompanyFilter] = useState<string>('ALL');
  const [batchStatusFilter, setBatchStatusFilter] = useState<'ALL' | 'QUEUED' | 'PARTIAL' | 'FINALIZED'>('ALL');
  const [expandedBatchKey, setExpandedBatchKey] = useState<string | null>(null);

  // Sales vs Collection Stats
  const totalSalesValue = orders.reduce((sum, o) => sum + o.total_amount, 0);
  const totalCollectedValue = invoices.reduce((sum, i) => sum + i.paid_amount, 0);
  const totalOutstandingValue = retailers.reduce((sum, r) => sum + (r.current_outstanding || 0), 0);

  // Channel breakdown
  const channelBreakdown = ['GT', 'MT', 'INSTITUTIONAL', 'ECOMMERCE', 'DIRECT'].map((ch) => {
    const channelOrders = orders.filter((o) => o.channel === ch);
    const value = channelOrders.reduce((sum, o) => sum + o.total_amount, 0);
    const count = channelOrders.length;
    return { channel: ch, value, count };
  });

  // Company-Wise Sales breakdown (aggregating line totals per Principal Company)
  const companyWiseSales = companies.map((comp) => {
    let salesValue = 0;
    let units = 0;
    let orderCount = 0;
    orders.forEach((ord) => {
      if (ord.status === 'CANCELLED') return;
      const lines = (ord.lines || []).filter(
        (l) => getEffectiveLineCompanyId(l, ord, skus) === comp.id
      );
      if (lines.length > 0) {
        orderCount += 1;
        lines.forEach((l) => {
          const qty = l.verified_quantity ?? l.quantity ?? 0;
          units += qty;
          salesValue += Number(l.total) || qty * (Number(l.unit_price) || 0);
        });
      } else if (ord.company_id === comp.id && (!ord.lines || ord.lines.length === 0)) {
        orderCount += 1;
        salesValue += Number(ord.total_amount) || 0;
      }
    });
    return {
      company: comp,
      salesValue: Math.round(salesValue * 100) / 100,
      units,
      orderCount,
    };
  });

  // Claims aging stats
  const totalClaimsVal = claims.reduce((s, c) => s + c.claim_amount, 0);
  const settledClaimsVal = claims.filter((c) => c.status === 'SETTLED').reduce((s, c) => s + c.claim_amount, 0);
  const pendingClaimsVal = totalClaimsVal - settledClaimsVal;

  return (
    <div className="space-y-6">
      {/* Module Header */}
      <div className={`flex flex-wrap items-center justify-between gap-4 ${THEME_CLASSES.card} p-4`}>
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-brand-fg uppercase tracking-wider mb-1">
            <BarChart3 size={16} /> Module 5 — Executive Reporting Layer & Audit Analytics
          </div>
          <h1 className={THEME_CLASSES.heading1}>
            Tenant-Scoped Performance & Financial Audits
          </h1>
          <p className={`${THEME_CLASSES.bodyMuted} mt-0.5`}>
            Real-time analytics strictly isolated to tenant "{activeTenant.name}".
          </p>
        </div>

        {/* Report Selector Tabs */}
        <div className="flex items-center gap-1 bg-muted p-1 rounded-xl border border-border flex-wrap">
          {[
            { id: 'SALES_VS_COLLECTION', label: '1. Sales vs Collection' },
            { id: 'INVENTORY_VARIANCE', label: '2. Inventory Variance' },
            { id: 'CLAIMS_AGING', label: '3. Claims Aging' },
            { id: 'CHANNEL_PERFORMANCE', label: '4. Channel Performance' },
            { id: 'OUTSTANDING_CREDIT', label: '5. Outstanding & Credit' },
            { id: 'DISPATCH_BATCH_HISTORY', label: '6. Dispatch Batch History', icon: Truck },
          ].map((tab) => {
            const IconComp = tab.icon;
            const isActive = activeReportTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveReportTab(tab.id as any)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer ${
                  isActive
                    ? 'bg-brand-solid text-white'
                    : 'text-fg-muted hover:text-fg hover:bg-surface'
                }`}
              >
                {IconComp && <IconComp size={12} />}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* KPI Section */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Gross Booked Sales"
          value={`₹${totalSalesValue.toLocaleString('en-IN')}`}
          delta={{ value: '+14.8%', isPositive: true, label: 'vs prior 30d' }}
          icon={TrendingUp}
          subtext="Total orders captured"
          accentColor="#3b82f6"
        />
        <KPICard
          title="Cash & Bank Collection"
          value={`₹${totalCollectedValue.toLocaleString('en-IN')}`}
          delta={{ value: '+22.1%', isPositive: true, label: 'matched receipts' }}
          icon={DollarSign}
          subtext="Net liquidity in"
          accentColor="#059669"
        />
        <KPICard
          title="Total Claims Portfolio"
          value={`₹${totalClaimsVal.toLocaleString('en-IN')}`}
          delta={{ value: '+8.3%', isPositive: true, label: 'scheme recovery' }}
          icon={ShieldAlert}
          subtext="Principal receivable"
          accentColor="#f59e0b"
        />
        <KPICard
          title="Current Net Outstanding"
          value={`₹${totalOutstandingValue.toLocaleString('en-IN')}`}
          delta={{ value: '-2.4%', isPositive: true, label: 'ageing controlled' }}
          icon={AlertTriangle}
          subtext="Retailer receivables"
          accentColor="#e11d48"
        />
      </div>

      {/* Report 1: Sales vs Collection */}
      {activeReportTab === 'SALES_VS_COLLECTION' && (
        <div className="space-y-4">
          <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
            <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
              <TrendingUp size={16} className="text-brand-fg" />
              Sales Bookings vs Cash Collections Summary
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs font-mono">
              <div className="p-4 bg-muted border border-border rounded-xl">
                <div className="text-fg-muted text-[11px] font-sans">Total Gross Sales</div>
                <div className="text-xl font-bold text-fg-emphasized tabular-nums mt-1">₹{totalSalesValue.toLocaleString('en-IN')}</div>
                <div className="text-[10px] text-success-fg font-sans mt-2">+14.8% vs last month</div>
              </div>

              <div className="p-4 bg-muted border border-border rounded-xl">
                <div className="text-fg-muted text-[11px] font-sans">Total Collected Funds</div>
                <div className="text-xl font-bold text-success-fg tabular-nums mt-1">₹{totalCollectedValue.toLocaleString('en-IN')}</div>
                <div className="text-[10px] text-success-fg font-sans mt-2">82.4% collection efficiency</div>
              </div>

              <div className="p-4 bg-muted border border-border rounded-xl">
                <div className="text-fg-muted text-[11px] font-sans">Current Uncollected Receivables</div>
                <div className="text-xl font-bold text-destructive-fg tabular-nums mt-1">₹{totalOutstandingValue.toLocaleString('en-IN')}</div>
                <div className="text-[10px] text-warning-fg font-sans mt-2">Within tenant credit terms</div>
              </div>
            </div>
          </div>

          {/* Company-Wise Sales Cards */}
          <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <Building size={16} className="text-brand-fg" />
                Company-Wise Sales Breakdown ({companyWiseSales.length} Principals)
              </h2>
              <span className="text-[11px] text-fg-muted">
                Aggregated non-cancelled order value per Principal Company
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              {companyWiseSales.map(({ company, salesValue, units, orderCount }) => {
                const sharePct = totalSalesValue > 0 ? ((salesValue / totalSalesValue) * 100).toFixed(1) : '0.0';
                return (
                  <div key={company.id} className="p-4 bg-muted border border-border rounded-xl space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <CompanyLogo
                          logoUrl={company.logo_url}
                          name={company.name}
                          code={company.code}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-fg-emphasized truncate">{company.name}</div>
                          <div className="text-[10px] text-fg-muted font-mono">{company.code}</div>
                        </div>
                      </div>
                      <span className={THEME_CLASSES.badgeInfo}>
                        {orderCount} Orders
                      </span>
                    </div>

                    <div className="pt-2 border-t border-border flex items-baseline justify-between">
                      <div>
                        <div className="text-[10px] text-fg-muted">Booked Sales Value</div>
                        <div className="text-lg font-bold text-fg-emphasized font-mono tabular-nums">
                          ₹{salesValue.toLocaleString('en-IN')}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] text-fg-muted">{units.toLocaleString()} units</div>
                        <div className="text-[11px] text-success-fg font-semibold tabular-nums">
                          {sharePct}% share
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Report 2: Inventory Variance */}
      {activeReportTab === 'INVENTORY_VARIANCE' && (
        <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
          <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
            <FileSpreadsheet size={16} className="text-success-fg" />
            Stock Ledger Movements & Physical Tally Reconciliation
          </h2>

          <div className="overflow-x-auto border border-border rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="py-2.5 px-4">SKU Code & Name</th>
                  <th className="py-2.5 px-4">Landing Cost</th>
                  <th className="py-2.5 px-4 text-right">Inward Inflow</th>
                  <th className="py-2.5 px-4 text-right">Dispatch Outflow</th>
                  <th className="py-2.5 px-4 text-right">System Balance</th>
                  <th className="py-2.5 px-4 text-right">Stock Valuation (₹)</th>
                </tr>
              </thead>
              <tbody className="text-fg">
                {skus.map((sku) => {
                  const skuLedger = stockLedger.filter((st) => st.sku_id === sku.id);
                  const inward = skuLedger
                    .filter((st) => st.entry_type === 'INWARD' || st.entry_type === 'RETURN')
                    .reduce((sum, st) => sum + st.quantity, 0);
                  const outward = skuLedger
                    .filter((st) => st.entry_type === 'DISPATCH_OUT' || st.entry_type === 'ADJUSTMENT_DAMAGE')
                    .reduce((sum, st) => sum + st.quantity, 0);
                  const balance = Math.max(0, inward - outward);
                  const val = balance * sku.landing_price;

                  return (
                    <tr key={sku.id} className={THEME_CLASSES.tableRow}>
                      <td className="py-2.5 px-4 font-semibold text-fg-emphasized">
                        {sku.name}
                        <div className="text-[10px] text-fg-subtle font-mono font-normal">{sku.code}</div>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-fg-muted">₹{sku.landing_price}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-success-fg">+{inward}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-destructive-fg">-{outward}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-fg-emphasized">{balance} units</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-success-fg font-bold">₹{val.toLocaleString('en-IN')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Report 3: Claims Aging */}
      {activeReportTab === 'CLAIMS_AGING' && (
        <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
          <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
            <ShieldAlert size={16} className="text-warning-fg" />
            Claims Portfolio Aging & Principal Settlement Breakdown
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs font-mono">
            <div className="p-4 bg-muted border border-border rounded-xl">
              <div className="text-fg-muted font-sans">Settled Claims</div>
              <div className="text-xl font-bold text-success-fg tabular-nums mt-1">₹{settledClaimsVal.toLocaleString('en-IN')}</div>
              <div className="text-[10px] text-fg-subtle font-sans mt-2">Credit notes received</div>
            </div>

            <div className="p-4 bg-muted border border-border rounded-xl">
              <div className="text-fg-muted font-sans">Pending Submission / Review</div>
              <div className="text-xl font-bold text-warning-fg tabular-nums mt-1">₹{pendingClaimsVal.toLocaleString('en-IN')}</div>
              <div className="text-[10px] text-fg-subtle font-sans mt-2">Under principal verification</div>
            </div>

            <div className="p-4 bg-muted border border-border rounded-xl">
              <div className="text-fg-muted font-sans">Auto-Leakage Audit Flags</div>
              <div className="text-xl font-bold text-destructive-fg tabular-nums mt-1">{claims.filter((c) => c.is_leakage_flagged).length} Items</div>
              <div className="text-[10px] text-destructive-fg font-sans mt-2">Below-cost unmatched</div>
            </div>
          </div>
        </div>
      )}

      {/* Report 4: Channel Performance */}
      {activeReportTab === 'CHANNEL_PERFORMANCE' && (
        <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
          <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
            <PieChart size={16} className="text-brand-fg" />
            Omnichannel Volume & Order Contribution Breakdown
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            {channelBreakdown.map((ch) => (
              <div key={ch.channel} className="p-4 bg-muted border border-border rounded-xl">
                <div className="flex items-center justify-between text-fg-muted font-semibold mb-2">
                  <span>{ch.channel} Channel</span>
                  <span className={THEME_CLASSES.badgeInfo}>
                    {ch.count} Orders
                  </span>
                </div>
                <div className="text-lg font-bold text-fg-emphasized font-mono tabular-nums">
                  ₹{ch.value.toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-success-fg font-sans mt-2">
                  {totalSalesValue > 0 ? ((ch.value / totalSalesValue) * 100).toFixed(1) : 0}% of total volume
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Report 5: Outstanding & Credit */}
      {activeReportTab === 'OUTSTANDING_CREDIT' && (
        <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <AlertTriangle size={16} className="text-destructive-fg" />
                Retailer Credit Limit & Outstanding Audit
              </h2>
              <p className={`${THEME_CLASSES.bodyMuted} mt-0.5`}>
                Real-time synchronized trade receivables across delivered orders, tax invoices, and verified receipts.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className={THEME_CLASSES.badgeNeutral}>
                Total Outlets: <strong className="text-fg-emphasized font-mono">{retailers.length}</strong>
              </span>
              <span className={THEME_CLASSES.badgeAlert}>
                Over-Limit: <strong className="font-mono">{retailers.filter((r) => r.current_outstanding > r.credit_limit).length}</strong>
              </span>
            </div>
          </div>

          <div className="overflow-x-auto border border-border rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="py-2.5 px-4">Retailer / GT Store</th>
                  <th className="py-2.5 px-4">Beat Route</th>
                  <th className="py-2.5 px-4 text-right">Tenant Credit Limit (₹)</th>
                  <th className="py-2.5 px-4 text-right">Current Outstanding (₹)</th>
                  <th className="py-2.5 px-4 text-center">Credit Status</th>
                </tr>
              </thead>
              <tbody className="text-fg">
                {retailers.map((r) => {
                  const isExceeded = r.current_outstanding > r.credit_limit;

                  return (
                    <tr key={r.id} className={THEME_CLASSES.tableRow}>
                      <td className="py-2.5 px-4 font-semibold text-fg-emphasized">
                        {r.name}
                        <div className="text-[10px] text-fg-subtle font-mono font-normal">{r.code}</div>
                      </td>
                      <td className="py-2.5 px-4 text-fg-muted">{r.beat_name}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-fg-muted">
                        ₹{r.credit_limit.toLocaleString('en-IN')}
                      </td>
                      <td className={`py-2.5 px-4 text-right font-mono tabular-nums font-bold ${isExceeded ? 'text-destructive-fg' : 'text-success-fg'}`}>
                        ₹{r.current_outstanding.toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 px-4 text-center">
                        {isExceeded ? (
                          <span className={THEME_CLASSES.badgeAlert}>
                            <AlertTriangle size={10} /> Credit Limit Exceeded
                          </span>
                        ) : (
                          <span className={THEME_CLASSES.badgeSuccess}>
                            Normal Credit
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-muted border-t-2 border-border font-bold text-xs">
                  <td colSpan={2} className="py-3 px-4 text-fg-emphasized">
                    Total Enterprise Retail Receivables ({retailers.length} Outlets)
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-fg">
                    ₹{retailers.reduce((s, r) => s + (r.credit_limit || 0), 0).toLocaleString('en-IN')}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-destructive-fg text-sm">
                    ₹{totalOutstandingValue.toLocaleString('en-IN')}
                  </td>
                  <td className="py-3 px-4 text-center text-fg-muted font-normal">
                    Synced with Ledger
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Report 6: Dispatch Batch History */}
      {activeReportTab === 'DISPATCH_BATCH_HISTORY' && (() => {
        const companyScopedOrders = orders.filter((ord) => {
          if (batchDpFilter !== 'ALL' && !doesOrderBelongToDispatchPoint(ord, batchDpFilter, companies, skus, dispatchPoints)) {
            return false;
          }
          if (batchCompanyFilter !== 'ALL') {
            const matchesComp =
              ord.company_id === batchCompanyFilter ||
              (ord.company_ids || []).includes(batchCompanyFilter) ||
              (ord.lines || []).some((l) => getEffectiveLineCompanyId(l, ord, skus) === batchCompanyFilter);
            if (!matchesComp) return false;
          }
          return true;
        });

        const allBatches = buildDispatchBatchHistorySummaries(
          companyScopedOrders,
          dispatchPoints,
          companies,
          skus
        );

        const filteredBatches = allBatches.filter((b) => {
          if (batchFromDate && b.dispatchDate < batchFromDate) return false;
          if (batchToDate && b.dispatchDate > batchToDate) return false;
          if (batchStatusFilter !== 'ALL' && b.status !== batchStatusFilter) return false;
          return true;
        });

        const totalBatchOrders = filteredBatches.reduce((s, b) => s + b.totalOrders, 0);
        const totalDispatched = filteredBatches.reduce((s, b) => s + b.dispatchedCount, 0);
        const totalPending = filteredBatches.reduce((s, b) => s + b.pendingCount, 0);
        const totalBatchValue = filteredBatches.reduce((s, b) => s + b.totalValue, 0);

        const handleExportBatchHistoryCsv = () => {
          const headers = [
            'Dispatch Date',
            'Batch ID',
            'Dispatch Point',
            'Principal Companies',
            'Parties',
            'Total Orders',
            'Dispatched Orders',
            'Pending Orders',
            'Invoiced Orders',
            'Total Units',
            'Total Value (INR)',
            'Batch Status',
          ];
          const rows = filteredBatches.map((b) =>
            [
              `"${b.dispatchDate}"`,
              `"${b.batchId}"`,
              `"${b.dispatchPointName} (${b.dispatchPointCode})"`,
              `"${b.companyNames.join('; ').replace(/"/g, '""')}"`,
              `"${b.partyNames.join('; ').replace(/"/g, '""')}"`,
              b.totalOrders,
              b.dispatchedCount,
              b.pendingCount,
              b.invoicedCount,
              b.totalUnits,
              b.totalValue,
              `"${b.status}"`,
            ].join(',')
          );
          const csv = [headers.join(','), ...rows].join('\n');
          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.setAttribute('href', url);
          link.setAttribute('download', `Dispatch_Batch_History_${new Date().toISOString().split('T')[0]}.csv`);
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
        };

        return (
          <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                  <Truck size={16} className="text-info-fg" />
                  Daily Dispatch Batch History &amp; Fulfillment Audit
                </h2>
                <p className={`${THEME_CLASSES.bodyMuted} mt-0.5`}>
                  Chronological audit of D+1 daily dispatch batches across Dispatch Points, Principal Companies, and Dispatched vs Queued states.
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportBatchHistoryCsv}
                disabled={filteredBatches.length === 0}
                className={THEME_CLASSES.buttonSecondary}
              >
                <Download size={14} /> Export Batch History CSV
              </button>
            </div>

            {/* Filters Bar */}
            <div className="p-3 bg-muted border border-border rounded-xl flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-1.5">
                <Calendar size={13} className="text-info-fg" />
                <span className="text-fg-muted">From:</span>
                <input
                  type="date"
                  value={batchFromDate}
                  onChange={(e) => setBatchFromDate(e.target.value)}
                  className={`${THEME_CLASSES.input} font-mono`}
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-fg-muted">To:</span>
                <input
                  type="date"
                  value={batchToDate}
                  onChange={(e) => setBatchToDate(e.target.value)}
                  className={`${THEME_CLASSES.input} font-mono`}
                />
              </div>
              <div className="flex items-center gap-1.5">
                <Warehouse size={13} className="text-brand-fg" />
                <select
                  value={batchDpFilter}
                  onChange={(e) => setBatchDpFilter(e.target.value)}
                  className={THEME_CLASSES.select}
                >
                  <option value="ALL">All Dispatch Points</option>
                  {dispatchPoints.map((dp) => (
                    <option key={dp.id} value={dp.id}>
                      {dp.name} ({dp.code})
                    </option>
                  ))}
                  <option value={UNMAPPED_DISPATCH_POINT_ID}>Unmapped Dispatch Point</option>
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <Building size={13} className="text-info-fg" />
                <select
                  value={batchCompanyFilter}
                  onChange={(e) => setBatchCompanyFilter(e.target.value)}
                  className={THEME_CLASSES.select}
                >
                  <option value="ALL">All Principal Companies</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>
              <select
                value={batchStatusFilter}
                onChange={(e) => setBatchStatusFilter(e.target.value as any)}
                className={THEME_CLASSES.select}
              >
                <option value="ALL">All Batch Statuses</option>
                <option value="QUEUED">Queued (Un-dispatched)</option>
                <option value="PARTIAL">Partially Dispatched</option>
                <option value="FINALIZED">Finalized (100% Dispatched)</option>
              </select>
              {(batchFromDate || batchToDate || batchDpFilter !== 'ALL' || batchCompanyFilter !== 'ALL' || batchStatusFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setBatchFromDate('');
                    setBatchToDate('');
                    setBatchDpFilter('ALL');
                    setBatchCompanyFilter('ALL');
                    setBatchStatusFilter('ALL');
                  }}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Reset Filters
                </button>
              )}
            </div>

            {/* Summary Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
              <div className="p-3 bg-muted border border-border rounded-xl">
                <div className="text-[10px] text-fg-muted font-sans">Filtered Batches</div>
                <div className="text-lg font-bold text-fg-emphasized tabular-nums mt-0.5">{filteredBatches.length}</div>
              </div>
              <div className="p-3 bg-muted border border-border rounded-xl">
                <div className="text-[10px] text-fg-muted font-sans">Dispatched / Total Orders</div>
                <div className="text-lg font-bold text-success-fg tabular-nums mt-0.5">
                  {totalDispatched} / {totalBatchOrders}
                </div>
              </div>
              <div className="p-3 bg-muted border border-border rounded-xl">
                <div className="text-[10px] text-fg-muted font-sans">Pending Un-dispatched</div>
                <div className="text-lg font-bold text-warning-fg tabular-nums mt-0.5">{totalPending}</div>
              </div>
              <div className="p-3 bg-muted border border-border rounded-xl">
                <div className="text-[10px] text-fg-muted font-sans">Total Batch Value</div>
                <div className="text-lg font-bold text-info-fg tabular-nums mt-0.5">
                  ₹{totalBatchValue.toLocaleString('en-IN')}
                </div>
              </div>
            </div>

            {/* Batch Table */}
            <div className={THEME_CLASSES.tableWrapper}>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className={THEME_CLASSES.tableHeadRow}>
                      <th className="py-2.5 px-3">Dispatch Date</th>
                      <th className="py-2.5 px-3">Dispatch Point</th>
                      <th className="py-2.5 px-3">Companies</th>
                      <th className="py-2.5 px-3 text-right">Orders</th>
                      <th className="py-2.5 px-3 text-right">Dispatched</th>
                      <th className="py-2.5 px-3 text-right">Units</th>
                      <th className="py-2.5 px-3 text-right">Value (₹)</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                      <th className="py-2.5 px-3 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="text-fg">
                    {filteredBatches.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-fg-subtle">
                          No dispatch batches match the current filters.
                        </td>
                      </tr>
                    ) : (
                      filteredBatches.map((batch) => {
                        const rowKey = `${batch.dispatchDate}__${batch.dispatchPointId}`;
                        const isExpanded = expandedBatchKey === rowKey;
                        return (
                          <React.Fragment key={rowKey}>
                            <tr className={THEME_CLASSES.tableRow}>
                              <td className="py-2.5 px-3 font-mono font-bold text-info-fg">
                                {batch.dispatchDate}
                                <div className="text-[10px] text-fg-subtle font-normal">{batch.batchId}</div>
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-fg-emphasized">
                                {batch.dispatchPointId === UNMAPPED_DISPATCH_POINT_ID ? (
                                  <span className={THEME_CLASSES.badgePending}>
                                    {batch.dispatchPointName}
                                  </span>
                                ) : (
                                  <>
                                    {batch.dispatchPointName}{' '}
                                    <span className="font-mono text-[10px] text-brand-fg">({batch.dispatchPointCode})</span>
                                  </>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-fg-muted max-w-xs truncate">
                                {batch.companyNames.length > 0 ? batch.companyNames.join(', ') : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">{batch.totalOrders}</td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                <span className="text-success-fg font-bold">{batch.dispatchedCount}</span>
                                {batch.pendingCount > 0 && (
                                  <span className="text-warning-fg"> ({batch.pendingCount} pend)</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums">{batch.totalUnits.toLocaleString()}</td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-success-fg">
                                ₹{batch.totalValue.toLocaleString('en-IN')}
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <span className={getStatusBadgeClasses(batch.status)}>
                                  {batch.status === 'FINALIZED' && <CheckCircle2 size={10} />}
                                  {batch.status === 'QUEUED' && <Clock size={10} />}
                                  {batch.status}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => setExpandedBatchKey(isExpanded ? null : rowKey)}
                                  className={THEME_CLASSES.buttonSecondary}
                                >
                                  {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                  {isExpanded ? 'Hide' : 'Orders'}
                                </button>
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr className="bg-muted/70">
                                <td colSpan={9} className="p-3">
                                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                                    {batch.orders.map((ord) => (
                                      <div
                                        key={ord.id}
                                        className="p-2.5 rounded-lg bg-surface border border-border flex items-center justify-between gap-2 text-[11px]"
                                      >
                                        <div>
                                          <div className="font-mono font-bold text-info-fg flex items-center gap-1.5">
                                            {ord.order_number}
                                            <span className={THEME_CLASSES.badgeNeutral}>
                                              {ord.fulfillment_source === 'DEPOT_STOCK' ? 'DEPOT' : 'PO'}
                                            </span>
                                          </div>
                                          <div className="text-fg-emphasized font-semibold">{ord.retailer_name_raw}</div>
                                          <div className="text-[10px] text-fg-muted font-mono">
                                            Batch Date: {getOrderEffectiveDispatchDate(ord)}
                                            {ord.dispatched_at ? ` • Dispatched: ${ord.dispatched_at.split('T')[0]}` : ''}
                                          </div>
                                        </div>
                                        <div className="text-right font-mono tabular-nums">
                                          <div className="font-bold text-success-fg">
                                            ₹{(ord.total_amount || 0).toLocaleString('en-IN')}
                                          </div>
                                          <span
                                            className={`text-[10px] font-bold ${
                                              isOrderAlreadyDispatched(ord) ? 'text-success-fg' : 'text-warning-fg'
                                            }`}
                                          >
                                            {ord.status}
                                          </span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
