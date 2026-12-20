import React, { useMemo, useState } from 'react';
import {
  Claim,
  Company,
  DispatchPoint,
  DistributorInstitution,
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
import {
  formatCleanCrateNote,
  formatISTDateOnly,
  formatISTDateTime,
  parseTimestampMs,
  sortNewestFirst,
} from '../../../utils/dateFormat';
import { getEffectiveLineCompanyId } from '../../../utils/dispatchRouting';
import { getISTDateString } from '../../../utils/dispatchBatching';
import {
  downloadCsvFile,
  getOrderEffectiveLineQty,
  getOrderReconciledLineValue,
  getOrderSaleDateInput,
  isSellableSku,
} from './reportUtils';
import {
  Boxes,
  Clock,
  Download,
  PackageX,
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
          <p className={`${THEME_CLASSES.bodyMuted} mt-0.5`}>
            See top-selling products with days of stock cover, plus cash tied up in unsold or slow-moving stock.
          </p>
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
          <p className={`${THEME_CLASSES.bodyMuted} mt-0.5`}>
            Track open, settled, and overdue principal claims. Claims missing a raised date are separated under Unclassified.
          </p>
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
            <p className={`${THEME_CLASSES.bodyMuted} mt-0.5`}>
              Live comparison of physical crates stored at each Dispatch Point versus crates currently held by parties in the market.
            </p>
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
