import React, { useMemo, useState } from 'react';
import {
  Claim,
  Company,
  CreditNoteRequest,
  DispatchPoint,
  DistributorInstitution,
  Invoice,
  Order,
  Retailer,
  ReturnableAssetLedgerEntry,
  SKU,
  StockLedgerEntry,
  User,
} from '../../../types';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../../theme/tokens';
import { getDepotAvailableStockMap } from '../../../utils/stockAvailability';
import { buildUnifiedCrateCustodyRows } from '../../../utils/crateCustody';
import { getOrderFinancialSummary } from '../../../utils/caRoutingLogic';
import {
  formatCleanCrateNote,
  formatHumanStatus,
  formatISTDateOnly,
  formatISTDateTime,
  parseTimestampMs,
  sortNewestFirst,
} from '../../../utils/dateFormat';
import { getEffectiveLineCompanyId, resolveOrderPrimaryDispatchPointId } from '../../../utils/dispatchRouting';
import { addDaysToYYYYMMDD, getISTDateString } from '../../../utils/dispatchBatching';
import {
  downloadCsvFile,
  getOrderEffectiveLineQty,
  getOrderReconciledLineValue,
  getOrderSaleDateInput,
  isSellableSku,
} from './reportUtils';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  PackageX,
  Receipt,
  Search,
  ShieldAlert,
  TrendingUp,
  Warehouse,
} from 'lucide-react';

// =============================================================================
// TAB 3: SKU PERFORMANCE & SLOW / NON-MOVING INVENTORY
// =============================================================================
interface SkuPerformanceTabProps {
  filteredOrders: Order[];
  allActiveOrders: Order[];
  skus: SKU[];
  companies: Company[];
  dispatchPoints: DispatchPoint[];
  stockLedger: StockLedgerEntry[];
  companyFilter: string;
  depotFilter: string;
}

export const SkuPerformanceTab: React.FC<SkuPerformanceTabProps> = ({
  filteredOrders,
  allActiveOrders,
  skus,
  companies,
  dispatchPoints,
  stockLedger,
  companyFilter,
  depotFilter,
}) => {
  const [viewMode, setViewMode] = useState<'TOP_10' | 'ALL_SOLD' | 'DEAD_STOCK'>('TOP_10');
  const [deadFilter, setDeadFilter] = useState<'ALL' | 'NON_30' | 'NON_60' | 'SLOW'>('ALL');
  const [search, setSearch] = useState('');

  const sellableSkus = useMemo(
    () =>
      skus.filter((s) => {
        if (!isSellableSku(s)) return false;
        if (companyFilter !== 'ALL' && s.company_id !== companyFilter) return false;
        return true;
      }),
    [skus, companyFilter]
  );

  const skuById = useMemo(() => new Map(skus.map((s) => [s.id, s])), [skus]);
  const companyById = useMemo(() => new Map(companies.map((c) => [c.id, c])), [companies]);

  const analytics = useMemo(() => {
    const nowMs = Date.now();
    const thirtyDaysAgoMs = nowMs - 30 * 86400000;

    // 1. Closing Stock across selected Depot(s)
    const targetDpIds = new Set<string>();
    if (depotFilter !== 'ALL') {
      targetDpIds.add(depotFilter);
    } else {
      dispatchPoints.forEach((d) => targetDpIds.add(d.id));
      stockLedger.forEach((st) => {
        if (st.dispatch_point_id) targetDpIds.add(st.dispatch_point_id);
      });
    }

    const closingBySku = new Map<string, number>();
    for (const dpId of targetDpIds) {
      const map = getDepotAvailableStockMap(dpId, stockLedger, allActiveOrders);
      for (const [skuId, info] of Object.entries(map)) {
        if (info.physicalOnHand > 0) {
          closingBySku.set(skuId, (closingBySku.get(skuId) || 0) + info.physicalOnHand);
        }
      }
    }

    // 2. Last sold date & 30d velocity across ALL non-cancelled orders (for accurate dead stock aging)
    const lastSoldBySku = new Map<string, number>();
    const sold30dBySku = new Map<string, number>();
    for (const ord of allActiveOrders) {
      const ordMs = parseTimestampMs(getOrderSaleDateInput(ord));
      for (const line of ord.lines || []) {
        const qty = getOrderEffectiveLineQty(line);
        if (qty <= 0) continue;
        const prevMs = lastSoldBySku.get(line.sku_id) || 0;
        if (ordMs > prevMs) lastSoldBySku.set(line.sku_id, ordMs);
        if (ordMs >= thirtyDaysAgoMs) {
          sold30dBySku.set(line.sku_id, (sold30dBySku.get(line.sku_id) || 0) + qty);
        }
      }
    }

    // 3. Period sales aggregated from filteredOrders (respects Date Range, Company, Depot)
    const salesMap = new Map<
      string,
      { skuId: string; name: string; code: string; companyId: string; companyName: string; soldQty: number; salesValue: number }
    >();
    let totalPeriodSales = 0;

    for (const ord of filteredOrders) {
      for (const line of ord.lines || []) {
        const compId = getEffectiveLineCompanyId(line, ord, skus);
        if (companyFilter !== 'ALL' && compId !== companyFilter) continue;
        const sku = skuById.get(line.sku_id);
        if (sku && !isSellableSku(sku)) continue;

        const qty = getOrderEffectiveLineQty(line);
        const val = getOrderReconciledLineValue(line);
        if (qty <= 0 && val <= 0) continue;

        totalPeriodSales += val;
        const existing = salesMap.get(line.sku_id) || {
          skuId: line.sku_id,
          name: sku?.name || line.sku_name || line.sku_id,
          code: sku?.code || '',
          companyId: compId,
          companyName: companyById.get(compId)?.name || line.company_name || 'Principal',
          soldQty: 0,
          salesValue: 0,
        };
        existing.soldQty += qty;
        existing.salesValue += val;
        salesMap.set(line.sku_id, existing);
      }
    }

    const soldRows = Array.from(salesMap.values())
      .sort((a, b) => b.salesValue - a.salesValue)
      .map((row) => {
        const closingStock = closingBySku.get(row.skuId) || 0;
        const sold30d = sold30dBySku.get(row.skuId) || 0;
        const dailyAvg = sold30d / 30;
        const daysCover = dailyAvg > 0 ? Math.round(closingStock / dailyAvg) : null;
        return {
          ...row,
          salesValue: Math.round(row.salesValue * 100) / 100,
          sharePct: totalPeriodSales > 0 ? (row.salesValue / totalPeriodSales) * 100 : 0,
          closingStock,
          daysCover,
        };
      });

    // 4. Dead / Slow-Moving Inventory Rows
    const deadRows: Array<{
      skuId: string;
      name: string;
      code: string;
      companyName: string;
      closingStock: number;
      blockedValue: number;
      sold30d: number;
      turnoverPct30d: number;
      daysSinceLastSale: number | null;
      status: 'NEVER_SOLD' | 'NON_60' | 'NON_30' | 'SLOW';
    }> = [];

    for (const sku of sellableSkus) {
      const closingStock = closingBySku.get(sku.id) || 0;
      if (closingStock <= 0) continue;
      const sold30d = sold30dBySku.get(sku.id) || 0;
      const lastSoldMs = lastSoldBySku.get(sku.id) || 0;
      const daysSinceLastSale = lastSoldMs > 0 ? Math.max(0, Math.floor((nowMs - lastSoldMs) / 86400000)) : null;
      const turnoverPct30d = closingStock + sold30d > 0 ? (sold30d / (closingStock + sold30d)) * 100 : 0;

      let status: 'NEVER_SOLD' | 'NON_60' | 'NON_30' | 'SLOW' | null = null;
      if (!lastSoldMs) status = 'NEVER_SOLD';
      else if (sold30d === 0 && daysSinceLastSale !== null && daysSinceLastSale >= 60) status = 'NON_60';
      else if (sold30d === 0) status = 'NON_30';
      else if (turnoverPct30d < 10) status = 'SLOW';

      if (!status) continue;

      const blockedValue = Math.round(closingStock * (Number(sku.landing_price) || 0) * 100) / 100;
      deadRows.push({
        skuId: sku.id,
        name: sku.name,
        code: sku.code,
        companyName: companyById.get(sku.company_id)?.name || 'Principal',
        closingStock,
        blockedValue,
        sold30d,
        turnoverPct30d,
        daysSinceLastSale,
        status,
      });
    }
    deadRows.sort((a, b) => b.blockedValue - a.blockedValue);

    const totalBlockedValue = Math.round(deadRows.reduce((s, r) => s + r.blockedValue, 0) * 100) / 100;
    const nonMoving30Count = deadRows.filter((r) => r.status !== 'SLOW').length;
    const nonMoving60Count = deadRows.filter((r) => r.status === 'NON_60' || r.status === 'NEVER_SOLD').length;
    const slowCount = deadRows.filter((r) => r.status === 'SLOW').length;

    return {
      soldRows,
      totalPeriodSales: Math.round(totalPeriodSales * 100) / 100,
      deadRows,
      totalBlockedValue,
      nonMoving30Count,
      nonMoving60Count,
      slowCount,
    };
  }, [filteredOrders, allActiveOrders, skus, sellableSkus, skuById, companyById, dispatchPoints, stockLedger, companyFilter, depotFilter]);

  const query = search.trim().toLowerCase();
  const visibleSoldRows = useMemo(() => {
    const base = viewMode === 'TOP_10' ? analytics.soldRows.slice(0, 10) : analytics.soldRows;
    if (!query) return base;
    return base.filter(
      (r) =>
        r.name.toLowerCase().includes(query) ||
        r.code.toLowerCase().includes(query) ||
        r.companyName.toLowerCase().includes(query)
    );
  }, [analytics.soldRows, viewMode, query]);

  const visibleDeadRows = useMemo(() => {
    let list = analytics.deadRows;
    if (deadFilter === 'NON_30') list = list.filter((r) => r.status !== 'SLOW');
    else if (deadFilter === 'NON_60') list = list.filter((r) => r.status === 'NON_60' || r.status === 'NEVER_SOLD');
    else if (deadFilter === 'SLOW') list = list.filter((r) => r.status === 'SLOW');
    if (query) {
      list = list.filter(
        (r) =>
          r.name.toLowerCase().includes(query) ||
          r.code.toLowerCase().includes(query) ||
          r.companyName.toLowerCase().includes(query)
      );
    }
    return list;
  }, [analytics.deadRows, deadFilter, query]);

  const handleExportCsv = () => {
    if (viewMode === 'DEAD_STOCK') {
      downloadCsvFile(
        `Slow_Non_Moving_Stock_${getISTDateString()}.csv`,
        ['SKU Code', 'SKU Name', 'Company', 'Closing Stock', 'Blocked Value (INR)', 'Sold Last 30d', 'Turnover % (30d)', 'Days Since Last Sale', 'Status'],
        visibleDeadRows.map((r) => [
          r.code,
          r.name,
          r.companyName,
          r.closingStock,
          r.blockedValue,
          r.sold30d,
          r.turnoverPct30d.toFixed(1),
          r.daysSinceLastSale === null ? 'Never Sold' : r.daysSinceLastSale,
          r.status === 'NEVER_SOLD' ? 'Never Sold' : r.status === 'NON_60' ? '60+ Days Idle' : r.status === 'NON_30' ? '30+ Days Idle' : 'Slow Moving',
        ])
      );
    } else {
      downloadCsvFile(
        `SKU_Sales_Performance_${getISTDateString()}.csv`,
        ['Rank', 'SKU Code', 'SKU Name', 'Company', 'Sold Units', 'Net Sales (INR)', 'Share %', 'Closing Stock', 'Est. Days Cover'],
        visibleSoldRows.map((r, idx) => [
          idx + 1,
          r.code,
          r.name,
          r.companyName,
          r.soldQty,
          r.salesValue,
          r.sharePct.toFixed(1),
          r.closingStock,
          r.daysCover === null ? 'N/A' : r.daysCover,
        ])
      );
    }
  };

  return (
    <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
            <TrendingUp size={16} className="text-brand-fg" />
            SKU Sales Performance &amp; Slow / Non-Moving Inventory
          </h2>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className={THEME_CLASSES.buttonSecondary}
        >
          <Download size={14} /> Export CSV
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted">SKUs Sold (Selected Period)</div>
          <div className="text-lg font-bold font-mono tabular-nums text-fg-emphasized mt-0.5">
            {analytics.soldRows.length}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted">Net SKU Sales Value</div>
          <div className="text-lg font-bold font-mono tabular-nums text-success-fg mt-0.5">
            ₹{Math.round(analytics.totalPeriodSales).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-warning-subtle border border-warning-border rounded-xl">
          <div className="text-[10px] text-warning-fg font-semibold">Blocked Inventory Value</div>
          <div className="text-lg font-bold font-mono tabular-nums text-warning-fg mt-0.5">
            ₹{Math.round(analytics.totalBlockedValue).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted">Idle / Slow SKUs</div>
          <div className="text-sm font-bold font-mono tabular-nums text-fg-emphasized mt-1">
            {analytics.nonMoving30Count} Idle (30d+) · {analytics.nonMoving60Count} (60d+) · {analytics.slowCount} Slow
          </div>
        </div>
      </div>

      {/* Mode Switch + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { id: 'TOP_10', label: 'Top 10 SKUs' },
            { id: 'ALL_SOLD', label: `All Sold SKUs (${analytics.soldRows.length})` },
            { id: 'DEAD_STOCK', label: `Slow & Non-Moving (${analytics.deadRows.length})` },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setViewMode(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                viewMode === tab.id
                  ? 'bg-brand-solid text-white border-brand-solid'
                  : 'bg-muted text-fg-muted border-border hover:text-fg'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewMode === 'DEAD_STOCK' && (
            <div className="flex items-center gap-1">
              {([
                { id: 'ALL', label: 'All' },
                { id: 'NON_30', label: '30d+ Idle' },
                { id: 'NON_60', label: '60d+ Idle' },
                { id: 'SLOW', label: 'Slow <10%' },
              ] as const).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setDeadFilter(f.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                    deadFilter === f.id
                      ? 'bg-warning-solid text-white border-warning-solid'
                      : 'bg-surface text-fg-muted border-border hover:text-fg'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search SKU or company..."
              className={`${THEME_CLASSES.input} pl-8 w-52`}
            />
          </div>
        </div>
      </div>

      {viewMode === 'DEAD_STOCK' ? (
        <div className={THEME_CLASSES.tableWrapper}>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="py-2.5 px-4">SKU Name &amp; Code</th>
                  <th className="py-2.5 px-4">Company</th>
                  <th className="py-2.5 px-4 text-right">Closing Stock</th>
                  <th className="py-2.5 px-4 text-right">Blocked Value (₹)</th>
                  <th className="py-2.5 px-4 text-right">Sold (30d)</th>
                  <th className="py-2.5 px-4 text-right">Days Since Sale</th>
                  <th className="py-2.5 px-4 text-center">Status</th>
                </tr>
              </thead>
              <tbody>
                {visibleDeadRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-fg-muted">
                      <PackageX size={20} className="mx-auto mb-1 text-fg-subtle" />
                      No slow or unsold inventory items match your filter.
                    </td>
                  </tr>
                ) : (
                  visibleDeadRows.map((row) => (
                    <tr key={row.skuId} className={THEME_CLASSES.tableRow}>
                      <td className="py-2.5 px-4 font-semibold text-fg-emphasized">
                        {row.name}
                        <div className="text-[10px] font-mono text-fg-subtle font-normal">{row.code}</div>
                      </td>
                      <td className="py-2.5 px-4 text-fg-muted">{row.companyName}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.closingStock.toLocaleString('en-IN')}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-warning-fg">
                        ₹{Math.round(row.blockedValue).toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-fg-muted">{row.sold30d.toLocaleString('en-IN')}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {row.daysSinceLastSale === null ? (
                          <span className="text-destructive-fg font-semibold">Never Sold</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-fg-muted">
                            <Clock size={11} /> {row.daysSinceLastSale} days
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-center">
                        {row.status === 'NEVER_SOLD' ? (
                          <span className={THEME_CLASSES.badgeAlert}>Never Sold</span>
                        ) : row.status === 'NON_60' ? (
                          <span className={THEME_CLASSES.badgeAlert}>60d+ Unsold</span>
                        ) : row.status === 'NON_30' ? (
                          <span className={THEME_CLASSES.badgePending}>30d+ Unsold</span>
                        ) : (
                          <span className={THEME_CLASSES.badgeInfo}>Slow ({row.turnoverPct30d.toFixed(1)}%)</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {visibleDeadRows.length > 0 && (
                <tfoot>
                  <tr className="bg-muted border-t-2 border-border font-bold text-xs">
                    <td colSpan={2} className="py-2.5 px-4 text-fg-emphasized">Total ({visibleDeadRows.length} SKUs)</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {visibleDeadRows.reduce((s, r) => s + r.closingStock, 0).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-warning-fg">
                      ₹{Math.round(visibleDeadRows.reduce((s, r) => s + r.blockedValue, 0)).toLocaleString('en-IN')}
                    </td>
                    <td colSpan={3} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      ) : (
        <div className={THEME_CLASSES.tableWrapper}>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="py-2.5 px-3 w-10">#</th>
                  <th className="py-2.5 px-4">SKU Name &amp; Code</th>
                  <th className="py-2.5 px-4">Company</th>
                  <th className="py-2.5 px-4 text-right">Sold Units</th>
                  <th className="py-2.5 px-4 text-right">Net Sales (₹)</th>
                  <th className="py-2.5 px-4 text-right w-28">Share %</th>
                  <th className="py-2.5 px-4 text-right">Closing Stock</th>
                  <th className="py-2.5 px-4 text-right">Est. Days Cover</th>
                </tr>
              </thead>
              <tbody>
                {visibleSoldRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-fg-muted">
                      <Boxes size={20} className="mx-auto mb-1 text-fg-subtle" />
                      No SKU sales recorded for the selected filters.
                    </td>
                  </tr>
                ) : (
                  visibleSoldRows.map((row, idx) => (
                    <tr key={row.skuId} className={THEME_CLASSES.tableRow}>
                      <td className="py-2.5 px-3 font-mono text-fg-subtle">{idx + 1}</td>
                      <td className="py-2.5 px-4 font-semibold text-fg-emphasized">
                        {row.name}
                        {row.code && <div className="text-[10px] font-mono text-fg-subtle font-normal">{row.code}</div>}
                      </td>
                      <td className="py-2.5 px-4 text-fg-muted">{row.companyName}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{row.soldQty.toLocaleString('en-IN')}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-fg-emphasized">
                        ₹{row.salesValue.toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="font-mono tabular-nums text-[11px] font-semibold text-brand-fg">{row.sharePct.toFixed(1)}%</div>
                        <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden mt-0.5">
                          <div className="h-full bg-brand-solid rounded-full" style={{ width: `${Math.min(100, row.sharePct * 2.5)}%` }} />
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-fg-muted">
                        {row.closingStock.toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {row.daysCover === null ? (
                          <span className="text-fg-subtle">—</span>
                        ) : (
                          <span className={row.daysCover <= 7 ? 'text-destructive-fg font-semibold' : row.daysCover > 60 ? 'text-warning-fg font-semibold' : 'text-success-fg'}>
                            {row.daysCover}d
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {visibleSoldRows.length > 0 && (
                <tfoot>
                  <tr className="bg-muted border-t-2 border-border font-bold text-xs">
                    <td colSpan={3} className="py-2.5 px-4 text-fg-emphasized">Total ({visibleSoldRows.length} SKUs)</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {visibleSoldRows.reduce((s, r) => s + r.soldQty, 0).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-success-fg">
                      ₹{Math.round(visibleSoldRows.reduce((s, r) => s + r.salesValue, 0)).toLocaleString('en-IN')}
                    </td>
                    <td colSpan={3} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

// =============================================================================
// TAB 6: CLAIMS & SCHEME RECOVERY AGING
// =============================================================================
interface ClaimsAgingTabProps {
  claims: Claim[];
  companies: Company[];
  companyFilter: string;
}

export const ClaimsAgingTab: React.FC<ClaimsAgingTabProps> = ({
  claims,
  companies,
  companyFilter,
}) => {
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [localCompanyFilter, setLocalCompanyFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  const effectiveCompany = companyFilter !== 'ALL' ? companyFilter : localCompanyFilter;
  const uniqueStatuses = useMemo(
    () => Array.from(new Set(claims.map((c) => c.status).filter(Boolean))).sort(),
    [claims]
  );

  const nowMs = Date.now();
  const computeAgeInfo = (raisedDate?: string | null): { ageDays: number | null; bucket: '0_30' | '31_60' | '61_90' | '90_PLUS' | 'UNCLASSIFIED' } => {
    const ms = parseTimestampMs(raisedDate);
    if (!ms || ms <= 0) {
      return { ageDays: null, bucket: 'UNCLASSIFIED' };
    }
    const ageDays = Math.max(0, Math.floor((nowMs - ms) / 86400000));
    if (ageDays <= 30) return { ageDays, bucket: '0_30' };
    if (ageDays <= 60) return { ageDays, bucket: '31_60' };
    if (ageDays <= 90) return { ageDays, bucket: '61_90' };
    return { ageDays, bucket: '90_PLUS' };
  };

  const scopedClaims = useMemo(() => {
    const q = search.trim().toLowerCase();
    return claims.filter((c) => {
      if (effectiveCompany !== 'ALL' && c.company_id !== effectiveCompany) return false;
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      if (q) {
        const hay = `${c.claim_number} ${c.company_name} ${c.sku_name} ${c.claim_type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [claims, effectiveCompany, statusFilter, search]);

  const settledClaims = scopedClaims.filter((c) => c.status === 'SETTLED');
  const openClaims = scopedClaims.filter((c) => c.status !== 'SETTLED' && c.status !== 'REJECTED');
  const leakageCount = scopedClaims.filter((c) => c.is_leakage_flagged).length;

  const agingBuckets = useMemo(() => {
    const map: Record<string, { id: string; label: string; count: number; amount: number }> = {
      '0_30': { id: '0_30', label: '0–30 Days', count: 0, amount: 0 },
      '31_60': { id: '31_60', label: '31–60 Days', count: 0, amount: 0 },
      '61_90': { id: '61_90', label: '61–90 Days', count: 0, amount: 0 },
      '90_PLUS': { id: '90_PLUS', label: '90+ Days', count: 0, amount: 0 },
      UNCLASSIFIED: { id: 'UNCLASSIFIED', label: 'Unclassified', count: 0, amount: 0 },
    };
    openClaims.forEach((c) => {
      const { bucket } = computeAgeInfo(c.raised_date);
      map[bucket].count += 1;
      map[bucket].amount += Number(c.claim_amount) || 0;
    });
    return Object.values(map);
  }, [openClaims]);

  const handleExportCsv = () => {
    downloadCsvFile(
      `Claims_Aging_Register_${getISTDateString()}.csv`,
      ['Claim #', 'Company', 'SKU', 'Type', 'Qty', 'Amount (INR)', 'Status', 'Raised Date (IST)', 'Age (Days)', 'Bucket', 'Leakage Flag'],
      scopedClaims.map((c) => {
        const info = computeAgeInfo(c.raised_date);
        return [
          c.claim_number,
          c.company_name,
          c.sku_name,
          c.claim_type,
          c.quantity,
          Number(c.claim_amount) || 0,
          c.status,
          c.raised_date ? formatISTDateOnly(c.raised_date) : '—',
          info.ageDays === null ? 'N/A' : info.ageDays,
          info.bucket === 'UNCLASSIFIED' ? 'Unclassified' : info.bucket.replace('_', '–'),
          c.is_leakage_flagged ? 'YES' : 'NO',
        ];
      })
    );
  };

  return (
    <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
            <ShieldAlert size={16} className="text-warning-fg" />
            Claims &amp; Scheme Recovery Aging
          </h2>
        </div>
        <button type="button" onClick={handleExportCsv} className={THEME_CLASSES.buttonSecondary}>
          <Download size={14} /> Export CSV
        </button>
      </div>

      {/* Filters */}
      <div className="p-3 bg-muted border border-border rounded-xl flex flex-wrap items-center gap-3 text-xs">
        {companyFilter === 'ALL' && (
          <select
            value={localCompanyFilter}
            onChange={(e) => setLocalCompanyFilter(e.target.value)}
            className={THEME_CLASSES.select}
          >
            <option value="ALL">All Principal Companies</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
            ))}
          </select>
        )}
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className={THEME_CLASSES.select}
        >
          <option value="ALL">All Claim Statuses</option>
          {uniqueStatuses.map((st) => (
            <option key={st} value={st}>{st}</option>
          ))}
        </select>
        <div className="relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search claim #, SKU..."
            className={`${THEME_CLASSES.input} pl-8 w-52`}
          />
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs font-mono">
        <div className="p-4 bg-muted border border-border rounded-xl">
          <div className="text-fg-muted font-sans">Settled Claims</div>
          <div className="text-xl font-bold text-success-fg tabular-nums mt-1">
            ₹{Math.round(settledClaims.reduce((s, c) => s + (Number(c.claim_amount) || 0), 0)).toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] text-fg-subtle font-sans mt-1">{settledClaims.length} settled claim(s)</div>
        </div>
        <div className="p-4 bg-muted border border-border rounded-xl">
          <div className="text-fg-muted font-sans">Open / Pending Recovery</div>
          <div className="text-xl font-bold text-warning-fg tabular-nums mt-1">
            ₹{Math.round(openClaims.reduce((s, c) => s + (Number(c.claim_amount) || 0), 0)).toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] text-fg-subtle font-sans mt-1">{openClaims.length} open claim(s)</div>
        </div>
        <div className="p-4 bg-muted border border-border rounded-xl">
          <div className="text-fg-muted font-sans">Leakage Flags</div>
          <div className="text-xl font-bold text-destructive-fg tabular-nums mt-1">{leakageCount} Flagged</div>
          <div className="text-[10px] text-destructive-fg font-sans mt-1">
            {leakageCount > 0 ? 'Needs principal claim follow-up' : 'No active leakage flags'}
          </div>
        </div>
      </div>

      {/* 5 Aging Buckets */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
        {agingBuckets.map((bucket) => (
          <div
            key={bucket.id}
            className={`p-3 rounded-xl border ${
              bucket.id === 'UNCLASSIFIED'
                ? 'bg-neutral-subtle border-neutral-border'
                : bucket.id === '90_PLUS' && bucket.count > 0
                  ? 'bg-destructive-subtle border-destructive-border'
                  : 'bg-surface border-border'
            }`}
          >
            <div className="text-[10px] font-bold uppercase text-fg-muted">{bucket.label}</div>
            <div className="text-base font-bold font-mono tabular-nums text-fg-emphasized mt-1">
              ₹{Math.round(bucket.amount).toLocaleString('en-IN')}
            </div>
            <div className="text-[10px] text-fg-subtle mt-0.5">{bucket.count} open claim(s)</div>
          </div>
        ))}
      </div>

      {/* Detail Table */}
      <div className={THEME_CLASSES.tableWrapper}>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className={THEME_CLASSES.tableHeadRow}>
                <th className="py-2.5 px-3">Claim #</th>
                <th className="py-2.5 px-3">Company</th>
                <th className="py-2.5 px-3">SKU</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3 text-right">Qty</th>
                <th className="py-2.5 px-3 text-right">Amount (₹)</th>
                <th className="py-2.5 px-3">Raised Date</th>
                <th className="py-2.5 px-3 text-right">Age</th>
                <th className="py-2.5 px-3 text-center">Status</th>
              </tr>
            </thead>
            <tbody>
              {scopedClaims.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-fg-muted">
                    No claims match your current filter.
                  </td>
                </tr>
              ) : (
                sortNewestFirst(scopedClaims, (c) => c.raised_date).map((c) => {
                  const info = computeAgeInfo(c.raised_date);
                  return (
                    <tr key={c.id} className={THEME_CLASSES.tableRow}>
                      <td className="py-2.5 px-3 font-mono font-bold text-fg-emphasized">
                        {c.claim_number}
                        {c.is_leakage_flagged && (
                          <span className="ml-1.5 text-[9px] text-destructive-fg font-sans font-bold">LEAKAGE</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-fg-muted">{c.company_name}</td>
                      <td className="py-2.5 px-3 text-fg">{c.sku_name}</td>
                      <td className="py-2.5 px-3 text-fg-muted">{c.claim_type}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{c.quantity}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-fg-emphasized">
                        ₹{(Number(c.claim_amount) || 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-fg-muted">
                        {c.raised_date ? formatISTDateOnly(c.raised_date) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {info.ageDays === null ? (
                          <span className="text-fg-subtle">Unclassified</span>
                        ) : (
                          `${info.ageDays}d`
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span className={getStatusBadgeClasses(c.status)}>{c.status}</span>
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

// =============================================================================
// TAB 7: RETURNABLE CRATE REGISTER (5 DEPOTS & MARKET CUSTODY)
// =============================================================================
interface ReturnableCrateRegisterTabProps {
  dispatchPoints: DispatchPoint[];
  returnableAssetLedger: ReturnableAssetLedgerEntry[];
  retailers: Retailer[];
  users: User[];
  distributors: DistributorInstitution[];
  depotFilter: string;
}

export const ReturnableCrateRegisterTab: React.FC<ReturnableCrateRegisterTabProps> = ({
  dispatchPoints,
  returnableAssetLedger,
  retailers,
  users,
  distributors,
  depotFilter,
}) => {
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'COMMISSION_AGENT' | 'DISTRIBUTOR' | 'RETAILER'>('ALL');
  const [search, setSearch] = useState('');
  const [subView, setSubView] = useState<'CUSTODY' | 'MOVEMENTS'>('CUSTODY');

  const dpById = useMemo(() => new Map(dispatchPoints.map((d) => [d.id, d])), [dispatchPoints]);

  const depotRows = useMemo(() => {
    return dispatchPoints
      .filter((dp) => depotFilter === 'ALL' || dp.id === depotFilter)
      .map((dp) => {
        const totalPool = Math.max(0, Math.round(Number(dp.total_crates ?? dp.available_crates ?? 0) || 0));
        const availablePhysical = Math.max(0, Math.round(Number(dp.available_crates ?? dp.total_crates ?? 0) || 0));
        let issued = 0;
        let returned = 0;
        returnableAssetLedger.forEach((entry) => {
          if (entry.dispatch_point_id !== dp.id) return;
          const q = Math.max(0, Number(entry.quantity) || 0);
          if (entry.movement_type === 'ISSUED') issued += q;
          else if (entry.movement_type === 'RETURNED') returned += q;
        });
        const netMarket = Math.max(0, issued - returned);
        const crossReturnedExcess = returned > issued ? returned - issued : 0;
        return { dp, totalPool, availablePhysical, issued, returned, netMarket, crossReturnedExcess };
      });
  }, [dispatchPoints, returnableAssetLedger, depotFilter]);

  const allCustodyRows = useMemo(
    () => buildUnifiedCrateCustodyRows({ retailers, users, distributors }),
    [retailers, users, distributors]
  );

  const filteredCustodyRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allCustodyRows
      .filter((r) => {
        if (roleFilter !== 'ALL' && r.partyType !== roleFilter) return false;
        if (q) {
          const hay = `${r.name} ${r.code} ${r.sublabel} ${r.phone}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.crate_custody_balance - a.crate_custody_balance);
  }, [allCustodyRows, roleFilter, search]);

  const filteredMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortNewestFirst(
      returnableAssetLedger.filter((e) => {
        if (depotFilter !== 'ALL' && e.dispatch_point_id !== depotFilter) return false;
        if (roleFilter !== 'ALL' && e.holder_type !== roleFilter) return false;
        if (q) {
          const hay = `${e.holder_name} ${e.linked_order_number || ''} ${e.notes || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }),
      (e) => e.timestamp
    );
  }, [returnableAssetLedger, depotFilter, roleFilter, search]);

  const totalPoolAll = depotRows.reduce((s, r) => s + r.totalPool, 0);
  const totalAvailAll = depotRows.reduce((s, r) => s + r.availablePhysical, 0);
  const totalMarketPartyBal = allCustodyRows.reduce((s, r) => s + r.crate_custody_balance, 0);

  const handleExportCsv = () => {
    if (subView === 'MOVEMENTS') {
      downloadCsvFile(
        `Crate_Movement_History_${getISTDateString()}.csv`,
        ['Date & Time (IST)', 'Dispatch Point', 'Party Name', 'Party Type', 'Movement', 'Quantity', 'Running Balance', 'Order #', 'Notes'],
        filteredMovements.map((e) => {
          const dp = e.dispatch_point_id ? dpById.get(e.dispatch_point_id) : undefined;
          return [
            formatISTDateTime(e.timestamp),
            dp ? `${dp.name} (${dp.code})` : e.dispatch_point_id || '—',
            e.holder_name,
            e.holder_type === 'COMMISSION_AGENT' ? 'CFS' : e.holder_type,
            e.movement_type,
            e.quantity,
            e.running_balance,
            e.linked_order_number || '—',
            formatCleanCrateNote({ depotLabel: dp?.code, orderNumber: e.linked_order_number, rawNotes: e.notes }),
          ];
        })
      );
    } else {
      downloadCsvFile(
        `Returnable_Crate_Register_${getISTDateString()}.csv`,
        ['Section', 'Name', 'Code / Type', 'Total Pool / Last Issue', 'Available / Last Return', 'Crates Out / Custody'],
        [
          ...depotRows.map((d) => [
            'DEPOT',
            d.dp.name,
            d.dp.code,
            d.totalPool,
            d.availablePhysical,
            d.netMarket,
          ]),
          ...filteredCustodyRows.map((p) => [
            'PARTY',
            p.name,
            p.partyType === 'COMMISSION_AGENT' ? 'CFS' : p.partyType,
            p.last_crate_issue_date ? formatISTDateOnly(p.last_crate_issue_date) : '—',
            p.last_crate_return_date ? formatISTDateOnly(p.last_crate_return_date) : '—',
            p.crate_custody_balance,
          ]),
        ]
      );
    }
  };

  return (
    <div className="space-y-4">
      {/* Depot-Wise Crate Pool */}
      <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
              <Warehouse size={16} className="text-brand-fg" />
              Returnable Crate Register — Depot Pools &amp; Market Custody
            </h2>
          </div>
          <button type="button" onClick={handleExportCsv} className={THEME_CLASSES.buttonSecondary}>
            <Download size={14} /> Export {subView === 'MOVEMENTS' ? 'Movements' : 'Register'} CSV
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
          <div className="p-3 bg-muted border border-border rounded-xl">
            <div className="text-[10px] font-sans text-fg-muted">Total Configured Crate Pool</div>
            <div className="text-xl font-bold text-fg-emphasized tabular-nums mt-0.5">{totalPoolAll.toLocaleString('en-IN')}</div>
          </div>
          <div className="p-3 bg-success-subtle border border-success-border rounded-xl">
            <div className="text-[10px] font-sans text-success-fg font-semibold">Physical Available at Depots</div>
            <div className="text-xl font-bold text-success-fg tabular-nums mt-0.5">{totalAvailAll.toLocaleString('en-IN')}</div>
          </div>
          <div className="p-3 bg-warning-subtle border border-warning-border rounded-xl">
            <div className="text-[10px] font-sans text-warning-fg font-semibold">Total Party Custody (Market)</div>
            <div className="text-xl font-bold text-warning-fg tabular-nums mt-0.5">{totalMarketPartyBal.toLocaleString('en-IN')}</div>
          </div>
        </div>

        <div className={THEME_CLASSES.tableWrapper}>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="py-2.5 px-4">Dispatch Point</th>
                  <th className="py-2.5 px-4 text-right">Total Pool</th>
                  <th className="py-2.5 px-4 text-right">Available Physical</th>
                  <th className="py-2.5 px-4 text-right">Issued (Out)</th>
                  <th className="py-2.5 px-4 text-right">Returned (In)</th>
                  <th className="py-2.5 px-4 text-right">Net Out by Ledger</th>
                </tr>
              </thead>
              <tbody>
                {depotRows.map((d) => (
                  <tr key={d.dp.id} className={THEME_CLASSES.tableRow}>
                    <td className="py-2.5 px-4 font-semibold text-fg-emphasized">
                      {d.dp.name} <span className="font-mono text-[10px] text-fg-muted">({d.dp.code})</span>
                      {d.dp.is_central_warehouse && <span className={`ml-2 ${THEME_CLASSES.badgeSuccess}`}>Hub</span>}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{d.totalPool.toLocaleString('en-IN')}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-success-fg">{d.availablePhysical.toLocaleString('en-IN')}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-fg">{d.issued.toLocaleString('en-IN')}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-info-fg">{d.returned.toLocaleString('en-IN')}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      <span className={d.netMarket > 0 ? 'font-bold text-warning-fg' : 'text-fg-muted'}>
                        {d.netMarket.toLocaleString('en-IN')}
                      </span>
                      {d.crossReturnedExcess > 0 && (
                        <span className="text-[10px] text-success-fg ml-1">(+{d.crossReturnedExcess} cross-ret.)</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Party Custody & Movement History */}
      <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubView('CUSTODY')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                subView === 'CUSTODY' ? 'bg-brand-solid text-white border-brand-solid' : 'bg-muted text-fg-muted border-border hover:text-fg'
              }`}
            >
              Party Custody ({filteredCustodyRows.length})
            </button>
            <button
              type="button"
              onClick={() => setSubView('MOVEMENTS')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                subView === 'MOVEMENTS' ? 'bg-brand-solid text-white border-brand-solid' : 'bg-muted text-fg-muted border-border hover:text-fg'
              }`}
            >
              Movement History ({filteredMovements.length})
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as any)}
              className={THEME_CLASSES.select}
            >
              <option value="ALL">All Party Types</option>
              <option value="COMMISSION_AGENT">CFS Partners</option>
              <option value="DISTRIBUTOR">Distributors</option>
              <option value="RETAILER">Retailers</option>
            </select>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search party, order #..."
                className={`${THEME_CLASSES.input} pl-8 w-52`}
              />
            </div>
          </div>
        </div>

        {subView === 'CUSTODY' ? (
          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-2.5 px-4">Party Name &amp; Code</th>
                    <th className="py-2.5 px-4">Party Type</th>
                    <th className="py-2.5 px-4">Territory / Contact</th>
                    <th className="py-2.5 px-4">Last Issue</th>
                    <th className="py-2.5 px-4">Last Return</th>
                    <th className="py-2.5 px-4 text-right">Crates in Custody</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCustodyRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-fg-muted">No parties match this filter.</td>
                    </tr>
                  ) : (
                    filteredCustodyRows.map((p) => (
                      <tr key={p.key} className={THEME_CLASSES.tableRow}>
                        <td className="py-2.5 px-4 font-semibold text-fg-emphasized">
                          {p.name}
                          <div className="text-[10px] font-mono text-fg-subtle font-normal">{p.code}</div>
                        </td>
                        <td className="py-2.5 px-4">
                          <span className={p.partyType === 'COMMISSION_AGENT' ? THEME_CLASSES.badgeBrand : p.partyType === 'DISTRIBUTOR' ? THEME_CLASSES.badgeInfo : THEME_CLASSES.badgeNeutral}>
                            {p.partyType === 'COMMISSION_AGENT' ? 'CFS' : p.partyType === 'DISTRIBUTOR' ? 'Distributor' : 'Retailer'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-fg-muted">
                          {p.sublabel}
                          {p.phone && <div className="text-[10px] font-mono text-fg-subtle">{p.phone}</div>}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-fg-muted">
                          {p.last_crate_issue_date ? formatISTDateOnly(p.last_crate_issue_date) : '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-fg-muted">
                          {p.last_crate_return_date ? formatISTDateOnly(p.last_crate_return_date) : '—'}
                        </td>
                        <td className={`py-2.5 px-4 text-right font-mono tabular-nums font-bold ${p.crate_custody_balance > 0 ? 'text-warning-fg' : 'text-success-fg'}`}>
                          {p.crate_custody_balance.toLocaleString('en-IN')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {filteredCustodyRows.length > 0 && (
                  <tfoot>
                    <tr className="bg-muted border-t-2 border-border font-bold text-xs">
                      <td colSpan={5} className="py-2.5 px-4 text-fg-emphasized">Total Party Custody ({filteredCustodyRows.length} Parties)</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-warning-fg">
                        {filteredCustodyRows.reduce((s, r) => s + r.crate_custody_balance, 0).toLocaleString('en-IN')}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        ) : (
          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10">
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-2.5 px-3">Date &amp; Time (IST)</th>
                    <th className="py-2.5 px-3">Depot</th>
                    <th className="py-2.5 px-3">Party</th>
                    <th className="py-2.5 px-3 text-center">Movement</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">Balance</th>
                    <th className="py-2.5 px-3">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMovements.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-fg-muted">No crate movements match this filter.</td>
                    </tr>
                  ) : (
                    filteredMovements.map((e) => {
                      const dp = e.dispatch_point_id ? dpById.get(e.dispatch_point_id) : undefined;
                      return (
                        <tr key={e.id} className={THEME_CLASSES.tableRow}>
                          <td className="py-2 px-3 font-mono text-[11px] text-fg-muted whitespace-nowrap">
                            {formatISTDateTime(e.timestamp)}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-fg-emphasized">
                            {dp?.code || e.dispatch_point_id || '—'}
                          </td>
                          <td className="py-2 px-3 font-semibold text-fg-emphasized">
                            {e.holder_name}
                          </td>
                          <td className="py-2 px-3 text-center">
                            <span className={e.movement_type === 'ISSUED' ? THEME_CLASSES.badgePending : e.movement_type === 'RETURNED' ? THEME_CLASSES.badgeSuccess : THEME_CLASSES.badgeInfo}>
                              {e.movement_type === 'ISSUED' ? 'Issued' : e.movement_type === 'RETURNED' ? 'Returned' : 'Adjusted'}
                            </span>
                          </td>
                          <td className={`py-2 px-3 text-right font-mono tabular-nums font-bold ${e.movement_type === 'ISSUED' ? 'text-warning-fg' : 'text-success-fg'}`}>
                            {e.movement_type === 'ISSUED' ? `+${e.quantity}` : e.movement_type === 'RETURNED' ? `-${e.quantity}` : e.quantity}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-fg-muted">
                            {e.running_balance}
                          </td>
                          <td className="py-2 px-3 text-fg-muted max-w-xs truncate">
                            {formatCleanCrateNote({ depotLabel: dp?.code, orderNumber: e.linked_order_number, rawNotes: e.notes })}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// Shared IST calendar day-diff helper for ageing buckets
function diffISTCalendarDays(fromYmd: string, toYmd: string): number {
  const [fy, fm, fd] = fromYmd.split('-').map(Number);
  const [ty, tm, td] = toYmd.split('-').map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) return 0;
  const fromMs = Date.UTC(fy, fm - 1, fd);
  const toMs = Date.UTC(ty, tm - 1, td);
  return Math.floor((toMs - fromMs) / 86400000);
}

function formatTurnaroundCompact(startTs?: string | null, endTs?: string | null): string {
  const sMs = parseTimestampMs(startTs);
  const eMs = parseTimestampMs(endTs);
  if (!sMs || !eMs || eMs < sMs) return '—';
  const mins = Math.floor((eMs - sMs) / 60000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 24) return remM > 0 ? `${hrs}h ${remM}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  const remH = hrs % 24;
  return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
}

// =============================================================================
// TAB 12: BILL-WISE OUTSTANDING & OVERDUE AGEING (TALLY-STYLE)
// =============================================================================
interface BillWiseOutstandingAgeingTabProps {
  invoices: Invoice[];
  retailers: Retailer[];
  distributors: DistributorInstitution[];
  users: User[];
  dispatchPoints: DispatchPoint[];
  defaultCreditDays?: number;
}

type BillAgeBucket = '0_30' | '31_60' | '61_90' | '90_PLUS';

export const BillWiseOutstandingAgeingTab: React.FC<BillWiseOutstandingAgeingTabProps> = ({
  invoices,
  retailers,
  distributors,
  dispatchPoints,
  defaultCreditDays = 15,
}) => {
  const [bucketFilter, setBucketFilter] = useState<'ALL' | BillAgeBucket>('ALL');
  const [modeFilter, setModeFilter] = useState<'ALL' | 'REGISTERED_GST' | 'CASH_NON_GST'>('ALL');
  const [search, setSearch] = useState('');

  const todayIST = useMemo(() => getISTDateString(new Date()), []);
  const dpById = useMemo(() => new Map(dispatchPoints.map((d) => [d.id, d])), [dispatchPoints]);

  const rows = useMemo(() => {
    return invoices
      .map((inv) => {
        const total = Number(inv.total_amount) || 0;
        const paid = Number(inv.paid_amount) || 0;
        const balanceDue = Math.max(0, Math.round((total - paid) * 100) / 100);
        if (balanceDue <= 0.01) return null;

        const invDateYmd = getISTDateString(inv.invoice_date || inv.created_at);
        const partyRet = retailers.find((r) => r.id === inv.retailer_id);
        const partyDist = distributors.find((d) => d.id === inv.retailer_id);
        const creditDays =
          Number(inv.credit_days ?? partyRet?.credit_days ?? partyDist?.credit_days ?? defaultCreditDays) || 15;
        const dueYmd = inv.due_date
          ? getISTDateString(inv.due_date)
          : addDaysToYYYYMMDD(invDateYmd, creditDays);
        const overdueDays = Math.max(0, diffISTCalendarDays(dueYmd, todayIST));
        const bucket: BillAgeBucket =
          overdueDays <= 30
            ? '0_30'
            : overdueDays <= 60
            ? '31_60'
            : overdueDays <= 90
            ? '61_90'
            : '90_PLUS';

        return {
          inv,
          invDateYmd,
          dueYmd,
          overdueDays,
          bucket,
          balanceDue,
          dpName: dpById.get(inv.dispatch_point_id)?.name || inv.dispatch_point_id || '—',
        };
      })
      .filter((r): r is NonNullable<typeof r> => Boolean(r))
      .sort((a, b) => b.overdueDays - a.overdueDays || b.balanceDue - a.balanceDue);
  }, [invoices, retailers, distributors, defaultCreditDays, todayIST, dpById]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (bucketFilter !== 'ALL' && r.bucket !== bucketFilter) return false;
      if (modeFilter !== 'ALL' && r.inv.invoice_type !== modeFilter) return false;
      if (q) {
        const hay = `${r.inv.invoice_number} ${r.inv.retailer_name} ${r.dpName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, bucketFilter, modeFilter, search]);

  const bucketTotals = useMemo(() => {
    const t = { total: 0, b0_30: 0, b31_60: 0, b61_90: 0, b90Plus: 0 };
    rows.forEach((r) => {
      t.total += r.balanceDue;
      if (r.bucket === '0_30') t.b0_30 += r.balanceDue;
      else if (r.bucket === '31_60') t.b31_60 += r.balanceDue;
      else if (r.bucket === '61_90') t.b61_90 += r.balanceDue;
      else t.b90Plus += r.balanceDue;
    });
    return t;
  }, [rows]);

  const bucketLabel = (b: BillAgeBucket) =>
    b === '0_30' ? '0–30 Days' : b === '31_60' ? '31–60 Days' : b === '61_90' ? '61–90 Days' : '90+ Days';

  const handleExportCsv = () => {
    downloadCsvFile(
      `Bill_Wise_Outstanding_Ageing_${todayIST}.csv`,
      ['Invoice #', 'Invoice Date', 'Due Date', 'Party Name', 'Sale Mode', 'Depot', 'Invoice Total (INR)', 'Paid (INR)', 'Balance Due (INR)', 'Days Overdue', 'Age Bucket'],
      filteredRows.map((r) => [
        r.inv.invoice_number,
        r.invDateYmd,
        r.dueYmd,
        r.inv.retailer_name,
        formatHumanStatus(r.inv.invoice_type),
        r.dpName,
        r.inv.total_amount,
        r.inv.paid_amount,
        r.balanceDue,
        r.overdueDays,
        bucketLabel(r.bucket),
      ])
    );
  };

  return (
    <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
            <Receipt size={16} className="text-brand-fg" />
            Bill-Wise Outstanding &amp; Overdue Ageing
          </h2>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={filteredRows.length === 0}
          className={THEME_CLASSES.buttonSecondary}
        >
          <Download size={14} /> Export CSV
        </button>
      </div>

      {/* Bucket Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono">
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Total Unpaid ({rows.length} bills)</div>
          <div className="text-lg font-bold text-fg-emphasized tabular-nums mt-0.5">
            ₹{Math.round(bucketTotals.total).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">0–30 Days</div>
          <div className="text-lg font-bold text-success-fg tabular-nums mt-0.5">
            ₹{Math.round(bucketTotals.b0_30).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">31–60 Days</div>
          <div className="text-lg font-bold text-info-fg tabular-nums mt-0.5">
            ₹{Math.round(bucketTotals.b31_60).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">61–90 Days</div>
          <div className="text-lg font-bold text-warning-fg tabular-nums mt-0.5">
            ₹{Math.round(bucketTotals.b61_90).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">90+ Days</div>
          <div className="text-lg font-bold text-destructive-fg tabular-nums mt-0.5">
            ₹{Math.round(bucketTotals.b90Plus).toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: 'All Buckets' },
              { id: '0_30', label: '0–30 Days' },
              { id: '31_60', label: '31–60 Days' },
              { id: '61_90', label: '61–90 Days' },
              { id: '90_PLUS', label: '90+ Days' },
            ] as const
          ).map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setBucketFilter(b.id)}
              className={`px-2.5 py-1 rounded-lg font-semibold border cursor-pointer ${
                bucketFilter === b.id
                  ? 'bg-brand-solid text-white border-brand-solid'
                  : 'bg-muted text-fg-muted border-border hover:text-fg-emphasized'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value as any)}
            className={THEME_CLASSES.select}
          >
            <option value="ALL">All Sale Modes</option>
            <option value="REGISTERED_GST">GST Tax Invoice</option>
            <option value="CASH_NON_GST">Cash Non-GST</option>
          </select>
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bill # or party..."
              className={`${THEME_CLASSES.input} pl-8 w-52`}
            />
          </div>
        </div>
      </div>

      {/* Table */}
      <div className={THEME_CLASSES.tableWrapper}>
        <div className="overflow-x-auto max-h-[440px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10">
              <tr className={THEME_CLASSES.tableHeadRow}>
                <th className="py-2.5 px-3">Invoice # &amp; Mode</th>
                <th className="py-2.5 px-3">Party &amp; Depot</th>
                <th className="py-2.5 px-3">Bill Date</th>
                <th className="py-2.5 px-3">Due Date</th>
                <th className="py-2.5 px-3 text-right">Billed (₹)</th>
                <th className="py-2.5 px-3 text-right">Paid (₹)</th>
                <th className="py-2.5 px-3 text-right">Balance Due (₹)</th>
                <th className="py-2.5 px-3 text-center">Overdue / Bucket</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-fg-muted">
                    No unpaid bills match the selected filters.
                  </td>
                </tr>
              ) : (
                filteredRows.map((r) => (
                  <tr key={r.inv.id} className={THEME_CLASSES.tableRow}>
                    <td className="py-2.5 px-3 font-mono font-bold text-fg-emphasized whitespace-nowrap">
                      {r.inv.invoice_number}
                      <div className="text-[10px] font-sans font-normal text-fg-subtle">
                        {formatHumanStatus(r.inv.invoice_type)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-fg-emphasized">{r.inv.retailer_name}</div>
                      <div className="text-[10px] text-fg-subtle">{r.dpName}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-fg-muted whitespace-nowrap">
                      {formatISTDateOnly(r.invDateYmd)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-fg-muted whitespace-nowrap">
                      {formatISTDateOnly(r.dueYmd)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      ₹{(Number(r.inv.total_amount) || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-success-fg">
                      ₹{(Number(r.inv.paid_amount) || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-warning-fg">
                      ₹{r.balanceDue.toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <span
                        className={
                          r.bucket === '90_PLUS'
                            ? THEME_CLASSES.badgeAlert
                            : r.bucket === '61_90'
                            ? THEME_CLASSES.badgePending
                            : r.bucket === '31_60'
                            ? THEME_CLASSES.badgeInfo
                            : THEME_CLASSES.badgeSuccess
                        }
                      >
                        {r.overdueDays > 0 ? `${r.overdueDays}d • ` : 'Current • '}
                        {bucketLabel(r.bucket)}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filteredRows.length > 0 && (
              <tfoot>
                <tr className="bg-muted border-t-2 border-border font-bold text-xs">
                  <td colSpan={6} className="py-2.5 px-3 text-fg-emphasized">
                    Filtered Total ({filteredRows.length} Bills)
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-warning-fg">
                    ₹{Math.round(filteredRows.reduce((s, r) => s + r.balanceDue, 0)).toLocaleString('en-IN')}
                  </td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};

// =============================================================================
// TAB 13: DELIVERED-NOT-BILLED AGEING (PENDING INVOICING BACKLOG)
// =============================================================================
interface DeliveredNotBilledAgeingTabProps {
  orders: Order[];
  invoices: Invoice[];
  dispatchPoints: DispatchPoint[];
  companies: Company[];
  skus: SKU[];
}

type DeliveredAgeBucket = 'TODAY' | '1_DAY' | '2_3_DAYS' | '4_PLUS_DAYS';

export const DeliveredNotBilledAgeingTab: React.FC<DeliveredNotBilledAgeingTabProps> = ({
  orders,
  invoices,
  dispatchPoints,
  companies,
  skus,
}) => {
  const [bucketFilter, setBucketFilter] = useState<'ALL' | DeliveredAgeBucket>('ALL');
  const [search, setSearch] = useState('');

  const todayIST = useMemo(() => getISTDateString(new Date()), []);
  const dpById = useMemo(() => new Map(dispatchPoints.map((d) => [d.id, d])), [dispatchPoints]);

  const rows = useMemo(() => {
    const invoicedOrderIds = new Set(invoices.map((i) => i.order_id));
    return orders
      .filter(
        (o) =>
          o.status === 'DELIVERED' &&
          !invoicedOrderIds.has(o.id)
      )
      .map((ord) => {
        const deliveryTs = ord.delivered_at || ord.updated_at || ord.dispatched_at || ord.order_date;
        const deliveryYmd = getISTDateString(deliveryTs);
        const daysPending = Math.max(0, diffISTCalendarDays(deliveryYmd, todayIST));
        const bucket: DeliveredAgeBucket =
          daysPending === 0
            ? 'TODAY'
            : daysPending === 1
            ? '1_DAY'
            : daysPending <= 3
            ? '2_3_DAYS'
            : '4_PLUS_DAYS';
        const fin = getOrderFinancialSummary(ord, skus);
        const dpId = resolveOrderPrimaryDispatchPointId(ord, companies, skus, dispatchPoints);
        const dpName = dpById.get(dpId)?.name || ord.dispatch_point_name || 'Unmapped Depot';
        return {
          ord,
          deliveryTs,
          deliveryYmd,
          daysPending,
          bucket,
          billableValue: Math.round((fin.totalAmountWithGst || 0) * 100) / 100,
          dpName,
        };
      })
      .sort((a, b) => b.daysPending - a.daysPending || b.billableValue - a.billableValue);
  }, [orders, invoices, skus, companies, dispatchPoints, dpById, todayIST]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (bucketFilter !== 'ALL' && r.bucket !== bucketFilter) return false;
      if (q) {
        const hay = `${r.ord.order_number} ${r.ord.retailer_name_raw} ${r.dpName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, bucketFilter, search]);

  const summary = useMemo(() => {
    const init = () => ({ count: 0, value: 0 });
    const s = { total: init(), TODAY: init(), '1_DAY': init(), '2_3_DAYS': init(), '4_PLUS_DAYS': init() };
    rows.forEach((r) => {
      s.total.count += 1;
      s.total.value += r.billableValue;
      s[r.bucket].count += 1;
      s[r.bucket].value += r.billableValue;
    });
    return s;
  }, [rows]);

  const bucketLabel = (b: DeliveredAgeBucket) =>
    b === 'TODAY' ? 'Today' : b === '1_DAY' ? '1 Day' : b === '2_3_DAYS' ? '2–3 Days' : '4+ Days';

  const handleExportCsv = () => {
    downloadCsvFile(
      `Delivered_Not_Billed_Ageing_${todayIST}.csv`,
      ['Order #', 'Delivered Date (IST)', 'Party', 'Channel / Raiser', 'Dispatch Point', 'Days Pending', 'Age Bucket', 'Billable Value (INR)'],
      filteredRows.map((r) => [
        r.ord.order_number,
        r.deliveryYmd,
        r.ord.retailer_name_raw,
        r.ord.commission_agent_name || r.ord.order_raiser_name || r.ord.channel,
        r.dpName,
        r.daysPending,
        bucketLabel(r.bucket),
        r.billableValue,
      ])
    );
  };

  return (
    <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
            <Clock size={16} className="text-warning-fg" />
            Delivered-Not-Billed Ageing
          </h2>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={filteredRows.length === 0}
          className={THEME_CLASSES.buttonSecondary}
        >
          <Download size={14} /> Export CSV
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono">
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Total Unbilled ({summary.total.count})</div>
          <div className="text-lg font-bold text-fg-emphasized tabular-nums mt-0.5">
            ₹{Math.round(summary.total.value).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Today ({summary.TODAY.count})</div>
          <div className="text-lg font-bold text-success-fg tabular-nums mt-0.5">
            ₹{Math.round(summary.TODAY.value).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">1 Day ({summary['1_DAY'].count})</div>
          <div className="text-lg font-bold text-info-fg tabular-nums mt-0.5">
            ₹{Math.round(summary['1_DAY'].value).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">2–3 Days ({summary['2_3_DAYS'].count})</div>
          <div className="text-lg font-bold text-warning-fg tabular-nums mt-0.5">
            ₹{Math.round(summary['2_3_DAYS'].value).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">4+ Days ({summary['4_PLUS_DAYS'].count})</div>
          <div className="text-lg font-bold text-destructive-fg tabular-nums mt-0.5">
            ₹{Math.round(summary['4_PLUS_DAYS'].value).toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: `All (${summary.total.count})` },
              { id: 'TODAY', label: `Today (${summary.TODAY.count})` },
              { id: '1_DAY', label: `1 Day (${summary['1_DAY'].count})` },
              { id: '2_3_DAYS', label: `2–3 Days (${summary['2_3_DAYS'].count})` },
              { id: '4_PLUS_DAYS', label: `4+ Days (${summary['4_PLUS_DAYS'].count})` },
            ] as const
          ).map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setBucketFilter(b.id)}
              className={`px-2.5 py-1 rounded-lg font-semibold border cursor-pointer ${
                bucketFilter === b.id
                  ? 'bg-brand-solid text-white border-brand-solid'
                  : 'bg-muted text-fg-muted border-border hover:text-fg-emphasized'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order #, party..."
            className={`${THEME_CLASSES.input} pl-8 w-52`}
          />
        </div>
      </div>

      <div className={THEME_CLASSES.tableWrapper}>
        <div className="overflow-x-auto max-h-[440px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10">
              <tr className={THEME_CLASSES.tableHeadRow}>
                <th className="py-2.5 px-3">Order #</th>
                <th className="py-2.5 px-3">Delivered Timestamp (IST)</th>
                <th className="py-2.5 px-3">Party &amp; Raiser</th>
                <th className="py-2.5 px-3">Dispatch Point</th>
                <th className="py-2.5 px-3 text-center">Age Bucket</th>
                <th className="py-2.5 px-3 text-right">Billable Value (₹)</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-fg-muted">
                    No unbilled delivered orders match the selected filters.
                  </td>
                </tr>
              ) : (
                filteredRows.map((r) => (
                  <tr key={r.ord.id} className={THEME_CLASSES.tableRow}>
                    <td className="py-2.5 px-3 font-mono font-bold text-fg-emphasized whitespace-nowrap">
                      {r.ord.order_number}
                      <div className="text-[10px] font-sans font-normal text-fg-subtle">
                        {(r.ord.lines || []).length} SKUs
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-fg-muted whitespace-nowrap">
                      {formatISTDateTime(r.deliveryTs)}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-fg-emphasized">{r.ord.retailer_name_raw}</div>
                      <div className="text-[10px] text-fg-subtle">
                        {r.ord.commission_agent_name || r.ord.order_raiser_name || r.ord.channel}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-fg-muted">{r.dpName}</td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <span
                        className={
                          r.bucket === '4_PLUS_DAYS'
                            ? THEME_CLASSES.badgeAlert
                            : r.bucket === '2_3_DAYS'
                            ? THEME_CLASSES.badgePending
                            : r.bucket === '1_DAY'
                            ? THEME_CLASSES.badgeInfo
                            : THEME_CLASSES.badgeSuccess
                        }
                      >
                        {r.daysPending}d • {bucketLabel(r.bucket)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-success-fg">
                      ₹{r.billableValue.toLocaleString('en-IN')}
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

// =============================================================================
// TAB 14: BE BILLING REGISTER (GST / CASH / TAX / CN BREAKUP)
// =============================================================================
interface BEBillingRegisterTabProps {
  invoices: Invoice[];
  dispatchPoints: DispatchPoint[];
}

export const BEBillingRegisterTab: React.FC<BEBillingRegisterTabProps> = ({
  invoices,
  dispatchPoints,
}) => {
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [modeFilter, setModeFilter] = useState<'ALL' | 'REGISTERED_GST' | 'CASH_NON_GST'>('ALL');
  const [dpFilter, setDpFilter] = useState('ALL');
  const [cnStatusFilter, setCnStatusFilter] = useState<'ALL' | 'NO_CN' | 'PENDING_ADMIN_APPROVAL' | 'APPROVED' | 'REJECTED'>('ALL');
  const [search, setSearch] = useState('');

  const dpById = useMemo(() => new Map(dispatchPoints.map((d) => [d.id, d])), [dispatchPoints]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortNewestFirst(invoices, (inv) => inv.created_at || inv.invoice_date)
      .map((inv) => {
        const invYmd = getISTDateString(inv.created_at || inv.invoice_date);
        const gstTotal = (Number(inv.cgst) || 0) + (Number(inv.sgst) || 0) + (Number(inv.igst) || 0);
        const cnStatus = inv.discount_approval_status || (inv.is_credit_note_discount ? 'APPROVED' : 'NO_CN');
        const discountAmt =
          cnStatus === 'PENDING_ADMIN_APPROVAL'
            ? Number(inv.pending_discount_amount) || 0
            : Number(inv.credit_note_discount_amount) || 0;
        const netTotal = Number(inv.total_amount) || 0;
        const paid = Number(inv.paid_amount) || 0;
        const due = Math.max(0, Math.round((netTotal - paid) * 100) / 100);
        const dpName = dpById.get(inv.dispatch_point_id)?.name || inv.dispatch_point_id || '—';
        return {
          inv,
          invYmd,
          taxable: Number(inv.subtotal) || 0,
          gstTotal,
          cnStatus,
          discountAmt,
          netTotal,
          paid,
          due,
          dpName,
        };
      })
      .filter((r) => {
        if (fromDate && r.invYmd < fromDate) return false;
        if (toDate && r.invYmd > toDate) return false;
        if (modeFilter !== 'ALL' && r.inv.invoice_type !== modeFilter) return false;
        if (dpFilter !== 'ALL' && r.inv.dispatch_point_id !== dpFilter) return false;
        if (cnStatusFilter !== 'ALL' && r.cnStatus !== cnStatusFilter) return false;
        if (q) {
          const hay = `${r.inv.invoice_number} ${r.inv.retailer_name} ${r.inv.credit_note_number || ''} ${r.inv.pending_credit_note_number || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [invoices, dpById, fromDate, toDate, modeFilter, dpFilter, cnStatusFilter, search]);

  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, r) => {
          acc.taxable += r.taxable;
          acc.gst += r.gstTotal;
          acc.discount += r.discountAmt;
          acc.net += r.netTotal;
          acc.paid += r.paid;
          acc.due += r.due;
          return acc;
        },
        { taxable: 0, gst: 0, discount: 0, net: 0, paid: 0, due: 0 }
      ),
    [rows]
  );

  const handleExportCsv = () => {
    downloadCsvFile(
      `BE_Billing_Register_${getISTDateString()}.csv`,
      ['Invoice #', 'Date (IST)', 'Party', 'Dispatch Point', 'Sale Mode', 'Taxable (INR)', 'GST (INR)', 'Discount / CN (INR)', 'CN Status', 'Net Total (INR)', 'Paid (INR)', 'Due (INR)'],
      rows.map((r) => [
        r.inv.invoice_number,
        r.invYmd,
        r.inv.retailer_name,
        r.dpName,
        formatHumanStatus(r.inv.invoice_type),
        r.taxable,
        r.gstTotal,
        r.discountAmt,
        r.cnStatus === 'NO_CN' ? 'None' : formatHumanStatus(r.cnStatus),
        r.netTotal,
        r.paid,
        r.due,
      ])
    );
  };

  return (
    <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
            <FileSpreadsheet size={16} className="text-info-fg" />
            BE Billing Register (Sales &amp; Tax Breakup)
          </h2>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={rows.length === 0}
          className={THEME_CLASSES.buttonSecondary}
        >
          <Download size={14} /> Export CSV
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs font-mono">
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Bills</div>
          <div className="text-base font-bold text-fg-emphasized tabular-nums mt-0.5">{rows.length}</div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Taxable Value</div>
          <div className="text-base font-bold text-fg-emphasized tabular-nums mt-0.5">
            ₹{Math.round(totals.taxable).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">GST (CGST+SGST)</div>
          <div className="text-base font-bold text-info-fg tabular-nums mt-0.5">
            ₹{Math.round(totals.gst).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Discount / CN</div>
          <div className="text-base font-bold text-brand-fg tabular-nums mt-0.5">
            ₹{Math.round(totals.discount).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Net Total</div>
          <div className="text-base font-bold text-success-fg tabular-nums mt-0.5">
            ₹{Math.round(totals.net).toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Balance Due</div>
          <div className="text-base font-bold text-warning-fg tabular-nums mt-0.5">
            ₹{Math.round(totals.due).toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="p-3 bg-muted border border-border rounded-xl flex flex-wrap items-center gap-2.5 text-xs">
        <div className="flex items-center gap-1">
          <span className="text-fg-muted">From:</span>
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className={`${THEME_CLASSES.input} font-mono`} />
        </div>
        <div className="flex items-center gap-1">
          <span className="text-fg-muted">To:</span>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className={`${THEME_CLASSES.input} font-mono`} />
        </div>
        <select value={modeFilter} onChange={(e) => setModeFilter(e.target.value as any)} className={THEME_CLASSES.select}>
          <option value="ALL">All Sale Modes</option>
          <option value="REGISTERED_GST">GST Tax Invoice</option>
          <option value="CASH_NON_GST">Cash Non-GST</option>
        </select>
        <select value={dpFilter} onChange={(e) => setDpFilter(e.target.value)} className={THEME_CLASSES.select}>
          <option value="ALL">All Dispatch Points</option>
          {dispatchPoints.map((dp) => (
            <option key={dp.id} value={dp.id}>{dp.name} ({dp.code})</option>
          ))}
        </select>
        <select value={cnStatusFilter} onChange={(e) => setCnStatusFilter(e.target.value as any)} className={THEME_CLASSES.select}>
          <option value="ALL">All CN Statuses</option>
          <option value="NO_CN">No Discount / CN</option>
          <option value="PENDING_ADMIN_APPROVAL">CN Pending Admin</option>
          <option value="APPROVED">CN Approved</option>
          <option value="REJECTED">CN Rejected</option>
        </select>
        <div className="relative ml-auto">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search inv #, party, CN #..."
            className={`${THEME_CLASSES.input} pl-8 w-48`}
          />
        </div>
      </div>

      {/* Table */}
      <div className={THEME_CLASSES.tableWrapper}>
        <div className="overflow-x-auto max-h-[440px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10">
              <tr className={THEME_CLASSES.tableHeadRow}>
                <th className="py-2.5 px-3">Invoice #</th>
                <th className="py-2.5 px-3">Date (IST)</th>
                <th className="py-2.5 px-3">Party &amp; Depot</th>
                <th className="py-2.5 px-3">Mode</th>
                <th className="py-2.5 px-3 text-right">Taxable</th>
                <th className="py-2.5 px-3 text-right">GST</th>
                <th className="py-2.5 px-3 text-right">CN / Disc</th>
                <th className="py-2.5 px-3 text-right">Net Total</th>
                <th className="py-2.5 px-3 text-right">Paid</th>
                <th className="py-2.5 px-3 text-right">Due</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-fg-muted">
                    No invoices match the selected filters.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.inv.id} className={THEME_CLASSES.tableRow}>
                    <td className="py-2.5 px-3 font-mono font-bold text-fg-emphasized whitespace-nowrap">
                      {r.inv.invoice_number}
                      {(r.inv.credit_note_number || r.inv.pending_credit_note_number) && (
                        <div className="text-[10px] text-brand-fg font-normal">
                          CN: {r.inv.credit_note_number || r.inv.pending_credit_note_number}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-fg-muted whitespace-nowrap">
                      {formatISTDateOnly(r.invYmd)}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-fg-emphasized">{r.inv.retailer_name}</div>
                      <div className="text-[10px] text-fg-subtle">{r.dpName}</div>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className={r.inv.invoice_type === 'REGISTERED_GST' ? THEME_CLASSES.badgeInfo : THEME_CLASSES.badgeNeutral}>
                        {formatHumanStatus(r.inv.invoice_type)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">₹{r.taxable.toLocaleString('en-IN')}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-info-fg">₹{r.gstTotal.toLocaleString('en-IN')}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {r.discountAmt > 0 ? (
                        <div>
                          <span className="text-brand-fg font-bold">-₹{r.discountAmt.toLocaleString('en-IN')}</span>
                          <div className="text-[9px] font-sans text-fg-subtle">
                            {formatHumanStatus(r.cnStatus)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-fg-subtle">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-success-fg">
                      ₹{r.netTotal.toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">₹{r.paid.toLocaleString('en-IN')}</td>
                    <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold ${r.due > 0 ? 'text-warning-fg' : 'text-success-fg'}`}>
                      ₹{r.due.toLocaleString('en-IN')}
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

// =============================================================================
// TAB 15: DISCOUNT, CREDIT-NOTE & VERIFICATION AUDIT LOG
// =============================================================================
interface DiscountCreditNoteVerificationAuditTabProps {
  creditNoteRequests: CreditNoteRequest[];
  orders: Order[];
  users: User[];
  currentUser?: User | null;
}

export const DiscountCreditNoteVerificationAuditTab: React.FC<DiscountCreditNoteVerificationAuditTabProps> = ({
  creditNoteRequests,
  orders,
  users,
  currentUser,
}) => {
  const [subView, setSubView] = useState<'CN_DISCOUNTS' | 'ORDER_VERIFICATION'>('CN_DISCOUNTS');
  const [cnStatusFilter, setCnStatusFilter] = useState<'ALL' | 'PENDING_ADMIN_APPROVAL' | 'APPROVED' | 'REJECTED'>('ALL');
  const [orderAuditFilter, setOrderAuditFilter] = useState<'ALL' | 'AMENDED' | 'CANCELLED' | 'VERIFIED'>('ALL');
  const [search, setSearch] = useState('');

  const userNameById = useMemo(() => {
    const map = new Map<string, string>();
    users.forEach((u) => {
      if (u.id) map.set(u.id, u.name);
      if (u.firestore_doc_id) map.set(u.firestore_doc_id, u.name);
    });
    return map;
  }, [users]);

  const isDifferentActor = (actorId?: string | null, actorName?: string | null): boolean => {
    if (!currentUser) return false;
    const rawId = (actorId || '').trim();
    const rawName = (actorName || '').trim();
    if (!rawId && !rawName) return false;
    const currentIds = new Set(
      [currentUser.id, currentUser.firestore_doc_id]
        .filter((v): v is string => Boolean(v && v.trim()))
        .map((v) => v.trim())
    );
    if (rawId && currentIds.has(rawId)) return false;
    if (rawName && currentIds.has(rawName)) return false;
    const resolved = ((rawId && userNameById.get(rawId)) || rawName).trim().toLowerCase();
    const currentName = (currentUser.name || '').trim().toLowerCase();
    if (resolved && currentName && resolved === currentName) return false;
    if (!rawId && ['billing executive', 'admin / sub-admin'].includes(resolved)) return false;
    return Boolean(resolved);
  };

  const sortedCnRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortNewestFirst(creditNoteRequests, (r) => r.requested_at || r.created_at).filter((r) => {
      if (cnStatusFilter !== 'ALL' && r.status !== cnStatusFilter) return false;
      if (q) {
        const hay = `${r.credit_note_number} ${r.invoice_number} ${r.party_name} ${r.reason} ${r.reviewed_by_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [creditNoteRequests, cnStatusFilter, search]);

  const orderAuditRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortNewestFirst(
      orders.filter((o) => {
        const isAmended = Boolean(o.be_amended_items?.length) || (o.lines || []).some((l) => l.is_amended);
        const isCancelled = o.status === 'CANCELLED';
        const isVerified = Boolean(o.verified_at);
        if (!isAmended && !isCancelled && !isVerified) return false;

        if (orderAuditFilter === 'AMENDED' && !isAmended) return false;
        if (orderAuditFilter === 'CANCELLED' && !isCancelled) return false;
        if (orderAuditFilter === 'VERIFIED' && !isVerified) return false;

        if (q) {
          const reason = o.cancelled_reason || o.be_approval_reason || '';
          const hay = `${o.order_number} ${o.retailer_name_raw} ${reason}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }),
      (o) => o.verified_at || o.updated_at || o.created_at || o.order_date
    );
  }, [orders, orderAuditFilter, search]);

  const pendingCnCount = creditNoteRequests.filter((r) => r.status === 'PENDING_ADMIN_APPROVAL').length;
  const approvedCnCount = creditNoteRequests.filter((r) => r.status === 'APPROVED').length;
  const rejectedCnCount = creditNoteRequests.filter((r) => r.status === 'REJECTED').length;
  const amendedOrderCount = orders.filter(
    (o) => Boolean(o.be_amended_items?.length) || (o.lines || []).some((l) => l.is_amended)
  ).length;
  const cancelledOrderCount = orders.filter((o) => o.status === 'CANCELLED').length;

  const handleExportCsv = () => {
    if (subView === 'CN_DISCOUNTS') {
      downloadCsvFile(
        `BE_Discount_CN_Audit_${getISTDateString()}.csv`,
        ['CN #', 'Invoice #', 'Party', 'Requested By', 'Requested At (IST)', 'Gross (INR)', 'Discount (INR)', 'Net (INR)', 'Reason', 'Status', 'Reviewed By', 'Rejection Reason', 'Turnaround'],
        sortedCnRows.map((r) => [
          r.credit_note_number,
          r.invoice_number,
          r.party_name,
          r.requested_by_name,
          formatISTDateTime(r.requested_at || r.created_at),
          r.gross_amount,
          Number(r.requested_discount_amount ?? r.discount_amount) || 0,
          r.proposed_net_amount,
          r.reason,
          r.status,
          r.reviewed_by_name || '',
          r.rejection_reason || '',
          formatTurnaroundCompact(r.requested_at || r.created_at, r.reviewed_at),
        ])
      );
    } else {
      downloadCsvFile(
        `BE_Verification_Amendments_Audit_${getISTDateString()}.csv`,
        ['Order #', 'Party', 'Status', 'Amended', 'Original Value (INR)', 'Final Value (INR)', 'Reviewer', 'Reason', 'Verification Turnaround'],
        orderAuditRows.map((o) => {
          const isAmended = Boolean(o.be_amended_items?.length) || (o.lines || []).some((l) => l.is_amended);
          const reviewer = (o.verified_by_user_id && userNameById.get(o.verified_by_user_id)) || 'Billing Executive';
          const reason = o.cancelled_reason || o.be_approval_reason || (o.be_amended_items || []).map((a) => `${a.sku_name}: ${a.amendment_reason}`).join('; ') || '';
          return [
            o.order_number,
            o.retailer_name_raw,
            o.status,
            isAmended ? 'Yes' : 'No',
            o.original_total_amount ?? o.total_amount,
            o.total_amount,
            reviewer,
            reason,
            formatTurnaroundCompact(o.created_at || o.order_date, o.verified_at),
          ];
        })
      );
    }
  };

  return (
    <div className={`${THEME_CLASSES.card} p-5 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
            <ShieldAlert size={16} className="text-brand-fg" />
            Discount, Credit-Note &amp; Verification Audit Log
          </h2>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className={THEME_CLASSES.buttonSecondary}
        >
          <Download size={14} /> Export CSV
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono">
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Pending Admin CNs</div>
          <div className="text-lg font-bold text-warning-fg tabular-nums mt-0.5">{pendingCnCount}</div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Approved CNs</div>
          <div className="text-lg font-bold text-success-fg tabular-nums mt-0.5">{approvedCnCount}</div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Rejected CNs</div>
          <div className="text-lg font-bold text-destructive-fg tabular-nums mt-0.5">{rejectedCnCount}</div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Amended Orders</div>
          <div className="text-lg font-bold text-info-fg tabular-nums mt-0.5">{amendedOrderCount}</div>
        </div>
        <div className="p-3 bg-muted border border-border rounded-xl">
          <div className="text-[10px] text-fg-muted font-sans">Cancelled Orders</div>
          <div className="text-lg font-bold text-fg-emphasized tabular-nums mt-0.5">{cancelledOrderCount}</div>
        </div>
      </div>

      {/* Sub-view Switch & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubView('CN_DISCOUNTS')}
            className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
              subView === 'CN_DISCOUNTS'
                ? 'bg-brand-solid text-white border-brand-solid'
                : 'bg-muted text-fg-muted border-border hover:text-fg-emphasized'
            }`}
          >
            Discount &amp; Credit-Note Requests ({creditNoteRequests.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('ORDER_VERIFICATION')}
            className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
              subView === 'ORDER_VERIFICATION'
                ? 'bg-brand-solid text-white border-brand-solid'
                : 'bg-muted text-fg-muted border-border hover:text-fg-emphasized'
            }`}
          >
            Order Amendments &amp; Verification ({orderAuditRows.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subView === 'CN_DISCOUNTS' ? (
            <select value={cnStatusFilter} onChange={(e) => setCnStatusFilter(e.target.value as any)} className={THEME_CLASSES.select}>
              <option value="ALL">All CN Statuses</option>
              <option value="PENDING_ADMIN_APPROVAL">Pending Admin Approval</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
            </select>
          ) : (
            <select value={orderAuditFilter} onChange={(e) => setOrderAuditFilter(e.target.value as any)} className={THEME_CLASSES.select}>
              <option value="ALL">All Audited Orders</option>
              <option value="AMENDED">Amended Lines Only</option>
              <option value="CANCELLED">Cancelled Only</option>
              <option value="VERIFIED">Verified Orders</option>
            </select>
          )}
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search CN #, order #, party..."
              className={`${THEME_CLASSES.input} pl-8 w-52`}
            />
          </div>
        </div>
      </div>

      {subView === 'CN_DISCOUNTS' ? (
        <div className={THEME_CLASSES.tableWrapper}>
          <div className="overflow-x-auto max-h-[440px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10">
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="py-2.5 px-3">CN # &amp; Invoice #</th>
                  <th className="py-2.5 px-3">Party &amp; Requester</th>
                  <th className="py-2.5 px-3 text-right">Gross (₹)</th>
                  <th className="py-2.5 px-3 text-right">Discount (₹)</th>
                  <th className="py-2.5 px-3">Reason &amp; Decision Notes</th>
                  <th className="py-2.5 px-3 text-center">Status &amp; Approver</th>
                  <th className="py-2.5 px-3 text-right">Turnaround</th>
                </tr>
              </thead>
              <tbody>
                {sortedCnRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-fg-muted">
                      No discount or credit-note requests match this filter.
                    </td>
                  </tr>
                ) : (
                  sortedCnRows.map((req) => {
                    const discAmt = Number(req.requested_discount_amount ?? req.discount_amount) || 0;
                    return (
                      <tr key={req.id} className={THEME_CLASSES.tableRow}>
                        <td className="py-2.5 px-3 font-mono font-bold text-fg-emphasized whitespace-nowrap">
                          {req.credit_note_number}
                          <div className="text-[10px] text-info-fg font-normal">{req.invoice_number}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-fg-emphasized">{req.party_name}</div>
                          <div className="text-[10px] text-fg-subtle">
                            By {req.requested_by_name} • {formatISTDateTime(req.requested_at || req.created_at)}
                          </div>
                          {isDifferentActor(req.requested_by_user_id, req.requested_by_name) && (
                            <div className="mt-1">
                              <span className={THEME_CLASSES.badgeInfo}>
                                Actioned by: {(req.requested_by_user_id && userNameById.get(req.requested_by_user_id)) || req.requested_by_name}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          ₹{(Number(req.gross_amount) || 0).toLocaleString('en-IN')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-brand-fg">
                          -₹{discAmt.toLocaleString('en-IN')}
                        </td>
                        <td className="py-2.5 px-3 max-w-xs">
                          <div className="text-fg truncate" title={req.reason}>{req.reason}</div>
                          {req.rejection_reason && (
                            <div className="text-[10px] text-destructive-fg truncate" title={req.rejection_reason}>
                              Rejection: {req.rejection_reason}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <span className={getStatusBadgeClasses(req.status)}>
                            {req.status === 'PENDING_ADMIN_APPROVAL' ? 'Pending Admin' : req.status}
                          </span>
                          {req.reviewed_by_name && (
                            <div className="text-[10px] text-fg-subtle mt-0.5">{req.reviewed_by_name}</div>
                          )}
                          {(req.reviewed_by_user_id || req.reviewed_by_name) &&
                            isDifferentActor(req.reviewed_by_user_id, req.reviewed_by_name) && (
                              <div className="mt-1">
                                <span className={THEME_CLASSES.badgeInfo}>
                                  Actioned by: {(req.reviewed_by_user_id && userNameById.get(req.reviewed_by_user_id)) || req.reviewed_by_name}
                                </span>
                              </div>
                            )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[11px] text-fg-muted whitespace-nowrap">
                          {formatTurnaroundCompact(req.requested_at || req.created_at, req.reviewed_at)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className={THEME_CLASSES.tableWrapper}>
          <div className="overflow-x-auto max-h-[440px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10">
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="py-2.5 px-3">Order #</th>
                  <th className="py-2.5 px-3">Party</th>
                  <th className="py-2.5 px-3 text-center">Audit Outcome</th>
                  <th className="py-2.5 px-3 text-right">Original → Verified (₹)</th>
                  <th className="py-2.5 px-3">Approval / Amendment / Cancel Reason</th>
                  <th className="py-2.5 px-3 text-right">Turnaround</th>
                </tr>
              </thead>
              <tbody>
                {orderAuditRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-fg-muted">
                      No order amendments, cancellations, or verifications match this filter.
                    </td>
                  </tr>
                ) : (
                  orderAuditRows.map((o) => {
                    const isAmended = Boolean(o.be_amended_items?.length) || (o.lines || []).some((l) => l.is_amended);
                    const reviewer = (o.verified_by_user_id && userNameById.get(o.verified_by_user_id)) || 'Billing Executive';
                    const reasonText =
                      o.cancelled_reason ||
                      o.be_approval_reason ||
                      (o.be_amended_items || []).map((a) => `${a.sku_name} (${a.original_qty}→${a.verified_qty}): ${a.amendment_reason}`).join('; ') ||
                      'Verified without amendment';

                    return (
                      <tr key={o.id} className={THEME_CLASSES.tableRow}>
                        <td className="py-2.5 px-3 font-mono font-bold text-fg-emphasized whitespace-nowrap">
                          {o.order_number}
                          <div className="text-[10px] font-sans font-normal text-fg-subtle">{reviewer}</div>
                          {o.verified_by_user_id && isDifferentActor(o.verified_by_user_id, reviewer) && (
                            <div className="mt-1 font-sans">
                              <span className={THEME_CLASSES.badgeInfo}>
                                Actioned by: {reviewer}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-fg-emphasized">
                          {o.retailer_name_raw}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1 flex-wrap">
                            <span className={getStatusBadgeClasses(o.status)}>{o.status}</span>
                            {isAmended && <span className={THEME_CLASSES.badgeInfo}>Amended</span>}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {o.original_total_amount && o.original_total_amount !== o.total_amount ? (
                            <>
                              <span className="text-fg-subtle line-through mr-1">
                                ₹{o.original_total_amount.toLocaleString('en-IN')}
                              </span>
                              <span className="font-bold text-fg-emphasized">
                                ₹{(o.total_amount || 0).toLocaleString('en-IN')}
                              </span>
                            </>
                          ) : (
                            <span className="font-bold text-fg-emphasized">
                              ₹{(o.total_amount || 0).toLocaleString('en-IN')}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-fg-muted max-w-sm">
                          <div className="truncate" title={reasonText}>{reasonText}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[11px] text-fg-muted whitespace-nowrap">
                          {formatTurnaroundCompact(o.created_at || o.order_date, o.verified_at)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

