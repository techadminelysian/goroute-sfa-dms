import React, { useMemo, useState } from 'react';
import {
  CfsMarginLedgerEntry,
  Company,
  DispatchPoint,
  DistributorInstitution,
  MarginPayoutRequest,
  Order,
  Payment,
  Retailer,
  ReturnableAssetLedgerEntry,
  SKU,
  StockLedgerEntry,
  User,
} from '../../types';
import { PartyCreditRecord } from '../../utils/creditLedger';
import { resolveEffectiveOrderSourceRole } from '../../utils/caRoutingLogic';
import { buildUnifiedCrateCustodyRows } from '../../utils/crateCustody';
import { getDepotAvailableStockMap } from '../../utils/stockAvailability';
import { addDaysToYYYYMMDD, getISTDateString } from '../../utils/dispatchBatching';
import { formatISTDateOnly, parseTimestampMs } from '../../utils/dateFormat';
import { THEME_CLASSES } from '../../theme/tokens';
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  Clock,
  Layers,
  PackageX,
  TrendingUp,
  Warehouse,
} from 'lucide-react';

interface AdminOwnerAnalyticsProps {
  activeNonCancelledOrders: Order[];
  verifiedB2BPayments: Payment[];
  skus: SKU[];
  companies: Company[];
  dispatchPoints: DispatchPoint[];
  stockLedger: StockLedgerEntry[];
  returnableAssetLedger: ReturnableAssetLedgerEntry[];
  retailers: Retailer[];
  distributors: DistributorInstitution[];
  users: User[];
  partyCreditRecords: PartyCreditRecord[];
  cfsMarginLedger: CfsMarginLedgerEntry[];
  marginPayoutRequests: MarginPayoutRequest[];
  onNavigate: (module: string) => void;
}

export function isSellableSku(sku: SKU): boolean {
  return sku.sku_type !== 'RETURNABLE_ASSET' && !sku.is_returnable_asset;
}

function formatCompactINR(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 10000000) return `₹${(value / 10000000).toFixed(abs >= 100000000 ? 0 : 1)}Cr`;
  if (abs >= 100000) return `₹${(value / 100000).toFixed(abs >= 1000000 ? 0 : 1)}L`;
  if (abs >= 1000) return `₹${(value / 1000).toFixed(abs >= 10000 ? 0 : 1)}K`;
  return `₹${Math.round(value)}`;
}

function getOrderPrimaryDateInput(order: Order): string | null {
  return (
    order.order_date ||
    order.created_at ||
    order.confirmed_at ||
    order.verified_at ||
    order.dispatched_at ||
    order.delivered_at ||
    null
  );
}

function getOrderSaleDateInput(order: Order): string | null {
  return (
    order.delivered_at ||
    order.invoiced_at ||
    order.dispatched_at ||
    order.confirmed_at ||
    order.verified_at ||
    order.created_at ||
    order.order_date ||
    null
  );
}

export function isPartyOverLimit(p: PartyCreditRecord): boolean {
  return (
    p.is_credit_blocked ||
    p.fund_shortage > 0 ||
    (p.credit_limit > 0 && p.total_liability > p.credit_limit)
  );
}

export const AdminOwnerAnalytics: React.FC<AdminOwnerAnalyticsProps> = ({
  activeNonCancelledOrders,
  verifiedB2BPayments,
  skus,
  companies,
  dispatchPoints,
  stockLedger,
  returnableAssetLedger,
  retailers,
  distributors,
  users,
  partyCreditRecords,
  cfsMarginLedger,
  marginPayoutRequests,
  onNavigate,
}) => {
  const [trendRange, setTrendRange] = useState<14 | 30>(14);
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);
  const [deadStockFilter, setDeadStockFilter] = useState<'ALL' | 'NON_30' | 'NON_60' | 'SLOW'>('ALL');

  const sellableSkus = useMemo(() => skus.filter(isSellableSku), [skus]);
  const sellableSkuIds = useMemo(() => new Set(sellableSkus.map((s) => s.id)), [sellableSkus]);
  const skuById = useMemo(() => new Map(skus.map((s) => [s.id, s])), [skus]);
  const companyById = useMemo(() => new Map(companies.map((c) => [c.id, c])), [companies]);

  // ---------------------------------------------------------------------------
  // 1. Sales vs. Collection Trend (Last 14 / 30 Days IST)
  // ---------------------------------------------------------------------------
  const trendData = useMemo(() => {
    const todayIST = getISTDateString(new Date());
    const days: string[] = [];
    for (let i = trendRange - 1; i >= 0; i--) {
      days.push(addDaysToYYYYMMDD(todayIST, -i));
    }
    const dayMap = new Map<string, { day: string; label: string; sales: number; collected: number }>();
    for (const d of days) {
      dayMap.set(d, {
        day: d,
        label: formatISTDateOnly(d).replace(/\s+\d{4}$/, ''),
        sales: 0,
        collected: 0,
      });
    }

    for (const ord of activeNonCancelledOrders) {
      const dateRaw = getOrderPrimaryDateInput(ord);
      if (!dateRaw) continue;
      const dayKey = getISTDateString(dateRaw);
      const bucket = dayMap.get(dayKey);
      if (bucket) {
        bucket.sales += Number(ord.total_amount) || 0;
      }
    }

    for (const pay of verifiedB2BPayments) {
      const dateRaw = pay.verified_at || pay.payment_date || pay.created_at;
      if (!dateRaw) continue;
      const dayKey = getISTDateString(dateRaw);
      const bucket = dayMap.get(dayKey);
      if (bucket) {
        bucket.collected += Math.max(0, Number(pay.verified_amount ?? pay.amount) || 0);
      }
    }

    const rows = days.map((d) => dayMap.get(d)!);
    const totalSales = rows.reduce((s, r) => s + r.sales, 0);
    const totalCollected = rows.reduce((s, r) => s + r.collected, 0);
    const maxVal = Math.max(
      1000,
      ...rows.map((r) => Math.max(r.sales, r.collected))
    );
    const niceMax = (() => {
      const magnitude = Math.pow(10, Math.floor(Math.log10(maxVal)));
      const normalized = maxVal / magnitude;
      if (normalized <= 1.2) return 1.2 * magnitude;
      if (normalized <= 2) return 2 * magnitude;
      if (normalized <= 5) return 5 * magnitude;
      return 10 * magnitude;
    })();

    return {
      rows,
      totalSales: Math.round(totalSales * 100) / 100,
      totalCollected: Math.round(totalCollected * 100) / 100,
      collectionPct: totalSales > 0 ? Math.min(999, (totalCollected / totalSales) * 100) : 0,
      niceMax,
    };
  }, [activeNonCancelledOrders, verifiedB2BPayments, trendRange]);

  // ---------------------------------------------------------------------------
  // 2. Channel & Party-Type Mix + Credit Health Breakdown
  // ---------------------------------------------------------------------------
  const channelMix = useMemo(() => {
    const buckets: Record<
      'CFS' | 'DISTRIBUTOR' | 'GT' | 'MT_INST',
      { key: string; label: string; colorClass: string; sales: number; orders: number; receivable: number }
    > = {
      CFS: {
        key: 'CFS',
        label: 'CFS Partners',
        colorClass: 'bg-brand-solid',
        sales: 0,
        orders: 0,
        receivable: 0,
      },
      DISTRIBUTOR: {
        key: 'DISTRIBUTOR',
        label: 'Distributors',
        colorClass: 'bg-info-solid',
        sales: 0,
        orders: 0,
        receivable: 0,
      },
      GT: {
        key: 'GT',
        label: 'GT Retailers',
        colorClass: 'bg-success-solid',
        sales: 0,
        orders: 0,
        receivable: 0,
      },
      MT_INST: {
        key: 'MT_INST',
        label: 'MT / Institutional',
        colorClass: 'bg-warning-solid',
        sales: 0,
        orders: 0,
        receivable: 0,
      },
    };

    let grandSales = 0;
    for (const ord of activeNonCancelledOrders) {
      const amount = Number(ord.total_amount) || 0;
      grandSales += amount;
      const role = resolveEffectiveOrderSourceRole(ord, users, distributors);
      const ch = String(ord.channel || '').toUpperCase();
      let bucketKey: 'CFS' | 'DISTRIBUTOR' | 'GT' | 'MT_INST';
      if (role === 'COMMISSION_AGENT') {
        bucketKey = 'CFS';
      } else if (role === 'DISTRIBUTOR' || ch === 'DISTRIBUTOR') {
        bucketKey = 'DISTRIBUTOR';
      } else if (ch === 'MT' || ch === 'INSTITUTIONAL' || ch === 'ECOMMERCE' || ch === 'DIRECT') {
        bucketKey = 'MT_INST';
      } else {
        bucketKey = 'GT';
      }
      buckets[bucketKey].sales += amount;
      buckets[bucketKey].orders += 1;
    }

    for (const p of partyCreditRecords) {
      const liability = Number(p.total_liability) || 0;
      if (p.category === 'CFS') {
        buckets.CFS.receivable += liability;
      } else if (p.category === 'DISTRIBUTOR') {
        buckets.DISTRIBUTOR.receivable += liability;
      } else {
        const matchedRet = retailers.find((r) => r.id === p.id);
        const rType = String(matchedRet?.channel || '').toUpperCase();
        if (rType === 'MT' || rType === 'INSTITUTIONAL' || rType === 'ECOMMERCE') {
          buckets.MT_INST.receivable += liability;
        } else {
          buckets.GT.receivable += liability;
        }
      }
    }

    return {
      grandSales,
      rows: Object.values(buckets).map((b) => ({
        ...b,
        sales: Math.round(b.sales * 100) / 100,
        receivable: Math.round(b.receivable * 100) / 100,
        sharePct: grandSales > 0 ? (b.sales / grandSales) * 100 : 0,
      })),
    };
  }, [activeNonCancelledOrders, partyCreditRecords, retailers, distributors, users]);

  const creditHealth = useMemo(() => {
    const within: PartyCreditRecord[] = [];
    const near: PartyCreditRecord[] = [];
    const over: PartyCreditRecord[] = [];

    for (const p of partyCreditRecords) {
      if (isPartyOverLimit(p)) {
        over.push(p);
      } else if (p.credit_limit > 0 && p.total_liability > p.credit_limit * 0.8) {
        near.push(p);
      } else {
        within.push(p);
      }
    }

    const total = Math.max(1, partyCreditRecords.length);
    const sumLiab = (list: PartyCreditRecord[]) =>
      Math.round(list.reduce((s, p) => s + (p.total_liability || 0), 0) * 100) / 100;

    return {
      totalParties: partyCreditRecords.length,
      within: { count: within.length, pct: (within.length / total) * 100, exposure: sumLiab(within) },
      near: { count: near.length, pct: (near.length / total) * 100, exposure: sumLiab(near) },
      over: {
        count: over.length,
        pct: (over.length / total) * 100,
        exposure: sumLiab(over),
        top: [...over].sort((a, b) => b.fund_shortage - a.fund_shortage || b.total_liability - a.total_liability).slice(0, 3),
      },
    };
  }, [partyCreditRecords]);

  // ---------------------------------------------------------------------------
  // 3. Per-Dispatch-Point Stock Health & Crate Custody Pulse
  // ---------------------------------------------------------------------------
  const depotPulse = useMemo(() => {
    const rows = dispatchPoints.map((dp) => {
      const stockMap = getDepotAvailableStockMap(dp.id, stockLedger, activeNonCancelledOrders);
      let closingUnits = 0;
      let closingValue = 0;
      let trackedSkuCount = 0;

      for (const [skuId, info] of Object.entries(stockMap)) {
        if (!sellableSkuIds.has(skuId)) continue;
        const sku = skuById.get(skuId);
        if (!sku || info.physicalOnHand <= 0) continue;
        trackedSkuCount += 1;
        closingUnits += info.physicalOnHand;
        closingValue += info.physicalOnHand * (Number(sku.landing_price) || 0);
      }

      const availableCrates = Math.max(0, Math.round(Number(dp.available_crates ?? dp.total_crates ?? 0) || 0));
      const totalCrates = Math.max(0, Math.round(Number(dp.total_crates ?? dp.available_crates ?? 0) || 0));

      let issuedFromDp = 0;
      let returnedToDp = 0;
      for (const entry of returnableAssetLedger) {
        if (entry.dispatch_point_id !== dp.id) continue;
        const qty = Math.max(0, Number(entry.quantity) || 0);
        if (entry.movement_type === 'ISSUED') issuedFromDp += qty;
        else if (entry.movement_type === 'RETURNED') returnedToDp += qty;
      }
      const netOutRaw = issuedFromDp - returnedToDp;
      const netCratesOut = Math.max(0, netOutRaw);
      const netCrossReturned = netOutRaw < 0 ? Math.abs(netOutRaw) : 0;

      return {
        dp,
        trackedSkuCount,
        closingUnits,
        closingValue: Math.round(closingValue * 100) / 100,
        availableCrates,
        totalCrates,
        netCratesOut,
        netCrossReturned,
      };
    });

    const unifiedCustodyRows = buildUnifiedCrateCustodyRows({ retailers, users, distributors });
    const totalPartyCustodyCrates = unifiedCustodyRows.reduce(
      (s, r) => s + (Number(r.crate_custody_balance) || 0),
      0
    );

    const totalClosingUnits = rows.reduce((s, r) => s + r.closingUnits, 0);
    const totalClosingValue = Math.round(rows.reduce((s, r) => s + r.closingValue, 0) * 100) / 100;
    const totalAvailableCrates = rows.reduce((s, r) => s + r.availableCrates, 0);
    const totalPoolCrates = rows.reduce((s, r) => s + r.totalCrates, 0);

    return {
      rows,
      totalClosingUnits,
      totalClosingValue,
      totalAvailableCrates,
      totalPoolCrates,
      totalPartyCustodyCrates,
    };
  }, [dispatchPoints, stockLedger, activeNonCancelledOrders, sellableSkuIds, skuById, returnableAssetLedger, retailers, users, distributors]);

  // ---------------------------------------------------------------------------
  // 4. Top 10 SKUs & Slow-Moving / Non-Moving Inventory
  // ---------------------------------------------------------------------------
  const skuAnalytics = useMemo(() => {
    const nowMs = Date.now();
    const thirtyDaysAgoMs = nowMs - 30 * 86400000;
    const salesBySku = new Map<
      string,
      { skuId: string; name: string; companyId: string; soldQty: number; soldQty30d: number; salesValue: number; lastSoldMs: number }
    >();
    let totalLineSalesValue = 0;

    for (const ord of activeNonCancelledOrders) {
      const ordMs = parseTimestampMs(getOrderSaleDateInput(ord));
      for (const line of ord.lines || []) {
        const qty = Number(line.issued_qty ?? line.issued_quantity ?? line.verified_quantity ?? line.quantity) || 0;
        const val = Number(line.total) || qty * (Number(line.unit_price) || 0);
        if (qty <= 0 && val <= 0) continue;

        totalLineSalesValue += val;
        const sku = skuById.get(line.sku_id);
        const existing = salesBySku.get(line.sku_id) || {
          skuId: line.sku_id,
          name: sku?.name || line.sku_name || line.sku_id,
          companyId: sku?.company_id || line.company_id || ord.company_id || '',
          soldQty: 0,
          soldQty30d: 0,
          salesValue: 0,
          lastSoldMs: 0,
        };
        existing.soldQty += qty;
        if (ordMs >= thirtyDaysAgoMs) {
          existing.soldQty30d += qty;
        }
        existing.salesValue += val;
        if (ordMs > existing.lastSoldMs) {
          existing.lastSoldMs = ordMs;
        }
        salesBySku.set(line.sku_id, existing);
      }
    }

    const top10Skus = Array.from(salesBySku.values())
      .filter((s) => sellableSkuIds.has(s.skuId) || !skuById.has(s.skuId))
      .sort((a, b) => b.salesValue - a.salesValue)
      .slice(0, 10)
      .map((s) => {
        const comp = companyById.get(s.companyId);
        return {
          ...s,
          code: skuById.get(s.skuId)?.code || '',
          companyName: comp?.name || 'Principal',
          salesValue: Math.round(s.salesValue * 100) / 100,
          sharePct: totalLineSalesValue > 0 ? (s.salesValue / totalLineSalesValue) * 100 : 0,
        };
      });

    // Aggregate physicalOnHand across all dispatch points (and any ledger DP not in dispatchPoints)
    const physicalBySku = new Map<string, number>();
    const ledgerDpIds = new Set<string>(dispatchPoints.map((d) => d.id));
    for (const st of stockLedger) {
      if (st.dispatch_point_id) ledgerDpIds.add(st.dispatch_point_id);
    }
    for (const dpId of ledgerDpIds) {
      const map = getDepotAvailableStockMap(dpId, stockLedger, activeNonCancelledOrders);
      for (const [skuId, info] of Object.entries(map)) {
        if (info.physicalOnHand > 0) {
          physicalBySku.set(skuId, (physicalBySku.get(skuId) || 0) + info.physicalOnHand);
        }
      }
    }

    const deadStockRows: Array<{
      skuId: string;
      name: string;
      code: string;
      companyName: string;
      closingQty: number;
      blockedValue: number;
      soldQty30d: number;
      turnoverPct30d: number;
      daysSinceLastSale: number | null;
      lastSoldMs: number;
      status: 'NEVER_SOLD' | 'NON_60' | 'NON_30' | 'SLOW';
    }> = [];

    for (const sku of sellableSkus) {
      const closingQty = physicalBySku.get(sku.id) || 0;
      if (closingQty <= 0) continue;
      const salesRec = salesBySku.get(sku.id);
      const soldQty30d = salesRec?.soldQty30d || 0;
      const lastSoldMs = salesRec?.lastSoldMs || 0;
      const daysSinceLastSale = lastSoldMs > 0 ? Math.max(0, Math.floor((nowMs - lastSoldMs) / 86400000)) : null;
      const turnoverPct30d = closingQty + soldQty30d > 0 ? (soldQty30d / (closingQty + soldQty30d)) * 100 : 0;

      let status: 'NEVER_SOLD' | 'NON_60' | 'NON_30' | 'SLOW' | null = null;
      if (!lastSoldMs) {
        status = 'NEVER_SOLD';
      } else if (soldQty30d === 0 && daysSinceLastSale !== null && daysSinceLastSale >= 60) {
        status = 'NON_60';
      } else if (soldQty30d === 0) {
        status = 'NON_30';
      } else if (turnoverPct30d < 10) {
        status = 'SLOW';
      }
      if (!status) continue;

      const blockedValue = Math.round(closingQty * (Number(sku.landing_price) || 0) * 100) / 100;
      deadStockRows.push({
        skuId: sku.id,
        name: sku.name,
        code: sku.code,
        companyName: companyById.get(sku.company_id)?.name || 'Principal',
        closingQty,
        blockedValue,
        soldQty30d,
        turnoverPct30d,
        daysSinceLastSale,
        lastSoldMs,
        status,
      });
    }

    deadStockRows.sort((a, b) => b.blockedValue - a.blockedValue);
    const totalBlockedValue = Math.round(deadStockRows.reduce((s, r) => s + r.blockedValue, 0) * 100) / 100;
    const nonMovingCount = deadStockRows.filter((r) => r.status !== 'SLOW').length;
    const slowMovingCount = deadStockRows.filter((r) => r.status === 'SLOW').length;

    return {
      top10Skus,
      totalLineSalesValue,
      deadStockRows,
      totalBlockedValue,
      nonMovingCount,
      slowMovingCount,
    };
  }, [activeNonCancelledOrders, skuById, sellableSkuIds, sellableSkus, companyById, dispatchPoints, stockLedger]);

  const filteredDeadStock = useMemo(() => {
    if (deadStockFilter === 'NON_30') {
      return skuAnalytics.deadStockRows.filter((r) => r.status === 'NON_30' || r.status === 'NON_60' || r.status === 'NEVER_SOLD');
    }
    if (deadStockFilter === 'NON_60') {
      return skuAnalytics.deadStockRows.filter((r) => r.status === 'NON_60' || r.status === 'NEVER_SOLD');
    }
    if (deadStockFilter === 'SLOW') {
      return skuAnalytics.deadStockRows.filter((r) => r.status === 'SLOW');
    }
    return skuAnalytics.deadStockRows;
  }, [skuAnalytics.deadStockRows, deadStockFilter]);

  // Quick live CFS summary buckets for subtle contextual link
  const cfsMarginSummary = useMemo(() => {
    const eligible = cfsMarginLedger
      .filter((e) => e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.status === 'ELIGIBLE_FOR_PAYOUT')
      .reduce((s, e) => s + (Number(e.credit_amount) || 0), 0);
    const pendingApproval = marginPayoutRequests
      .filter((r) => r.status === 'PENDING_ADMIN_APPROVAL')
      .reduce((s, r) => s + (Number(r.total_margin_amount) || 0), 0);
    const approvedReady = marginPayoutRequests
      .filter((r) => r.status === 'APPROVED_FOR_PAYOUT')
      .reduce((s, r) => s + (Number(r.total_margin_amount) || 0), 0);
    return { eligible, pendingApproval, approvedReady };
  }, [cfsMarginLedger, marginPayoutRequests]);

  // SVG Chart Geometry
  const chartW = 760;
  const chartH = 220;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 34;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const slotW = plotW / Math.max(1, trendData.rows.length);
  const barW = Math.max(6, Math.min(26, slotW * 0.56));
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    val: trendData.niceMax * ratio,
    y: padT + plotH - plotH * ratio,
  }));
  const linePoints = trendData.rows
    .map((r, i) => {
      const x = padL + slotW * i + slotW / 2;
      const y = padT + plotH - (r.collected / trendData.niceMax) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const xTickStep = trendRange === 14 ? 2 : 5;
  const hoveredRow = hoveredDayIdx !== null ? trendData.rows[hoveredDayIdx] : null;

  return (
    <div className="space-y-4">
      {/* 1. Sales vs. Collection Trend Chart */}
      <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-border">
          <div>
            <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
              <BarChart3 size={15} className="text-brand-fg" />
              Sales vs. Collection Trend (Last {trendRange} Days)
            </h2>
            <p className="text-[11px] text-fg-muted mt-0.5">
              Daily non-cancelled Billed Sales (bars) compared with Verified Cash &amp; Bank Collections (line).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-3 font-mono tabular-nums text-[11px]">
              <span className="inline-flex items-center gap-1.5 text-fg">
                <span className="w-2.5 h-2.5 rounded-sm bg-brand-solid inline-block" />
                Sales: <strong className="text-fg-emphasized">{formatCompactINR(trendData.totalSales)}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 text-fg">
                <span className="w-2.5 h-2.5 rounded-full bg-success-solid inline-block" />
                Collected: <strong className="text-success-fg">{formatCompactINR(trendData.totalCollected)}</strong>
              </span>
              <span className="text-fg-muted">
                Rate: <strong className="text-fg-emphasized">{trendData.collectionPct.toFixed(1)}%</strong>
              </span>
            </div>
            <div className="inline-flex rounded-lg border border-border overflow-hidden bg-muted">
              {([14, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => {
                    setTrendRange(days);
                    setHoveredDayIdx(null);
                  }}
                  className={`px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                    trendRange === days
                      ? 'bg-brand-solid text-white'
                      : 'text-fg-muted hover:text-fg'
                  }`}
                >
                  {days} Days
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="relative w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="w-full min-w-[540px] h-[220px] select-none"
            onMouseLeave={() => setHoveredDayIdx(null)}
          >
            {/* Horizontal grid lines & Y ticks */}
            {yTicks.map((t, i) => (
              <g key={i}>
                <line
                  x1={padL}
                  y1={t.y}
                  x2={chartW - padR}
                  y2={t.y}
                  stroke="var(--color-border)"
                  strokeWidth={i === 0 ? 1 : 0.75}
                  strokeDasharray={i === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 8}
                  y={t.y + 3.5}
                  textAnchor="end"
                  fill="var(--color-fg-subtle)"
                  fontSize={10}
                  className="font-mono tabular-nums"
                >
                  {formatCompactINR(t.val)}
                </text>
              </g>
            ))}

            {/* Daily Sales Bars */}
            {trendData.rows.map((r, i) => {
              const cx = padL + slotW * i + slotW / 2;
              const barH = Math.max(0, (r.sales / trendData.niceMax) * plotH);
              const barY = padT + plotH - barH;
              const isHovered = hoveredDayIdx === i;
              return (
                <g key={r.day}>
                  {isHovered && (
                    <rect
                      x={padL + slotW * i}
                      y={padT}
                      width={slotW}
                      height={plotH}
                      fill="var(--color-muted)"
                      opacity={0.75}
                    />
                  )}
                  <rect
                    x={cx - barW / 2}
                    y={barY}
                    width={barW}
                    height={barH}
                    rx={3}
                    fill="var(--color-brand-solid)"
                    opacity={hoveredDayIdx === null || isHovered ? 0.88 : 0.4}
                    className="transition-opacity"
                  />
                  {/* X-axis label */}
                  {(i % xTickStep === 0 || i === trendData.rows.length - 1) && (
                    <text
                      x={cx}
                      y={chartH - 12}
                      textAnchor="middle"
                      fill="var(--color-fg-subtle)"
                      fontSize={10}
                    >
                      {r.label}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Verified Collections Polyline */}
            <polyline
              fill="none"
              stroke="var(--color-success-solid)"
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              points={linePoints}
            />

            {/* Nodes & Invisible Hover Hit Columns */}
            {trendData.rows.map((r, i) => {
              const cx = padL + slotW * i + slotW / 2;
              const cy = padT + plotH - (r.collected / trendData.niceMax) * plotH;
              const isHovered = hoveredDayIdx === i;
              return (
                <g
                  key={`hit_${r.day}`}
                  onMouseEnter={() => setHoveredDayIdx(i)}
                  className="cursor-pointer"
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isHovered ? 5 : r.collected > 0 ? 3 : 2}
                    fill="var(--color-surface)"
                    stroke="var(--color-success-solid)"
                    strokeWidth={isHovered ? 2.5 : 2}
                  />
                  <rect
                    x={padL + slotW * i}
                    y={padT}
                    width={slotW}
                    height={plotH + 16}
                    fill="transparent"
                  />
                </g>
              );
            })}
          </svg>

          {hoveredRow && hoveredDayIdx !== null && (
            <div
              className="pointer-events-none absolute top-2 bg-elevated border border-border-strong rounded-lg px-3 py-2 shadow-[var(--shadow-modal)] text-[11px] space-y-1 z-10 min-w-[175px]"
              style={{
                left: hoveredDayIdx > trendData.rows.length * 0.65 ? 'auto' : `calc(${Math.min(72, (hoveredDayIdx / trendData.rows.length) * 100)}% + 16px)`,
                right: hoveredDayIdx > trendData.rows.length * 0.65 ? '16px' : 'auto',
              }}
            >
              <div className="font-bold text-fg-emphasized border-b border-border pb-1">
                {formatISTDateOnly(hoveredRow.day)}
              </div>
              <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
                <span className="text-fg-muted">Billed Sales</span>
                <span className="font-semibold text-brand-fg">₹{Math.round(hoveredRow.sales).toLocaleString('en-IN')}</span>
              </div>
              <div className="flex items-center justify-between gap-4 font-mono tabular-nums">
                <span className="text-fg-muted">Collected</span>
                <span className="font-semibold text-success-fg">₹{Math.round(hoveredRow.collected).toLocaleString('en-IN')}</span>
              </div>
              <div className="flex items-center justify-between gap-4 font-mono tabular-nums pt-0.5 border-t border-border">
                <span className="text-fg-muted">Net Gap</span>
                <span className={`font-semibold ${hoveredRow.sales - hoveredRow.collected > 0 ? 'text-warning-fg' : 'text-success-fg'}`}>
                  ₹{Math.round(hoveredRow.sales - hoveredRow.collected).toLocaleString('en-IN')}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. Channel & Party-Type Mix + Credit Health Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Channel & Party-Type Mix */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
            <div>
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <Layers size={15} className="text-info-fg" />
                Channel &amp; Party-Type Mix
              </h2>
              <p className="text-[11px] text-fg-muted mt-0.5">
                Sales share and live net receivable across each business channel.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs font-semibold text-brand-fg hover:underline cursor-pointer shrink-0"
            >
              Reports →
            </button>
          </div>

          <div className="space-y-3">
            {channelMix.rows.map((row) => (
              <div key={row.key} className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-sm ${row.colorClass} shrink-0`} />
                    <span className="font-semibold text-fg-emphasized">{row.label}</span>
                    <span className="text-[11px] text-fg-muted">({row.orders} orders)</span>
                  </div>
                  <div className="font-mono tabular-nums text-right">
                    <span className="font-bold text-fg-emphasized">
                      ₹{Math.round(row.sales).toLocaleString('en-IN')}
                    </span>
                    <span className="text-[11px] text-fg-muted ml-1.5">
                      ({row.sharePct.toFixed(1)}%)
                    </span>
                  </div>
                </div>
                <div className="w-full h-2 rounded-full bg-muted overflow-hidden">
                  <div
                    className={`h-full rounded-full ${row.colorClass} transition-all`}
                    style={{ width: `${Math.min(100, Math.max(row.sales > 0 ? 2 : 0, row.sharePct))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-fg-muted font-mono tabular-nums">
                  <span>Net Receivable</span>
                  <span className={row.receivable > 0 ? 'text-warning-fg font-medium' : 'text-success-fg font-medium'}>
                    {row.receivable < 0
                      ? `₹${Math.abs(Math.round(row.receivable)).toLocaleString('en-IN')} Adv Cr`
                      : `₹${Math.round(row.receivable).toLocaleString('en-IN')}`}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Traffic-Light Credit Health Breakdown */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
            <div>
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <AlertTriangle size={15} className={creditHealth.over.count > 0 ? 'text-destructive-fg' : 'text-success-fg'} />
                Credit Health Breakdown ({creditHealth.totalParties} Parties)
              </h2>
              <p className="text-[11px] text-fg-muted mt-0.5">
                Live utilization against each party&apos;s own approved credit limit.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('credit')}
              className="text-xs font-semibold text-brand-fg hover:underline cursor-pointer shrink-0"
            >
              Manage Credit →
            </button>
          </div>

          {/* Stacked Traffic-Light Bar */}
          <div className="w-full h-3.5 rounded-full bg-muted overflow-hidden flex">
            {creditHealth.within.count > 0 && (
              <div
                className="h-full bg-success-solid"
                style={{ width: `${creditHealth.within.pct}%` }}
                title={`Within Limit: ${creditHealth.within.count}`}
              />
            )}
            {creditHealth.near.count > 0 && (
              <div
                className="h-full bg-warning-solid"
                style={{ width: `${creditHealth.near.pct}%` }}
                title={`Near Limit (>80%): ${creditHealth.near.count}`}
              />
            )}
            {creditHealth.over.count > 0 && (
              <div
                className="h-full bg-destructive-solid"
                style={{ width: `${creditHealth.over.pct}%` }}
                title={`Over-Limit / Blocked: ${creditHealth.over.count}`}
              />
            )}
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="p-2.5 rounded-xl bg-success-subtle border border-success-border">
              <div className="text-[10px] font-bold uppercase text-success-fg">Within Limit</div>
              <div className="text-lg font-bold font-mono tabular-nums text-fg-emphasized mt-0.5">
                {creditHealth.within.count}
              </div>
              <div className="text-[10px] font-mono tabular-nums text-fg-muted">
                {formatCompactINR(creditHealth.within.exposure)} net
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-warning-subtle border border-warning-border">
              <div className="text-[10px] font-bold uppercase text-warning-fg">Near Limit &gt;80%</div>
              <div className="text-lg font-bold font-mono tabular-nums text-fg-emphasized mt-0.5">
                {creditHealth.near.count}
              </div>
              <div className="text-[10px] font-mono tabular-nums text-fg-muted">
                {formatCompactINR(creditHealth.near.exposure)} net
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-destructive-subtle border border-destructive-border">
              <div className="text-[10px] font-bold uppercase text-destructive-fg">Over-Limit</div>
              <div className="text-lg font-bold font-mono tabular-nums text-fg-emphasized mt-0.5">
                {creditHealth.over.count}
              </div>
              <div className="text-[10px] font-mono tabular-nums text-fg-muted">
                {formatCompactINR(creditHealth.over.exposure)} net
              </div>
            </div>
          </div>

          {creditHealth.over.top.length > 0 ? (
            <div className="space-y-1.5 pt-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fg-subtle">
                Top Over-Limit Parties
              </div>
              {creditHealth.over.top.map((p) => (
                <div
                  key={`${p.partyKind}_${p.id}`}
                  className="px-2.5 py-1.5 bg-muted border border-border rounded-lg flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-fg-emphasized truncate">{p.name}</span>
                    <span className="ml-1.5 text-[10px] text-fg-muted">{p.category === 'CFS' ? 'CFS' : p.categoryLabel}</span>
                  </div>
                  <div className="font-mono tabular-nums text-right shrink-0">
                    <span className="font-bold text-destructive-fg">
                      ₹{Math.round(p.total_liability).toLocaleString('en-IN')}
                    </span>
                    <span className="text-[10px] text-fg-muted ml-1">
                      / ₹{Math.round(p.credit_limit).toLocaleString('en-IN')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-2.5 rounded-lg bg-success-subtle/60 border border-success-border text-[11px] text-success-fg">
              All parties are operating within their approved credit limits.
            </div>
          )}

          {/* Compact CFS Margin Quick Line */}
          {(cfsMarginSummary.eligible > 0 || cfsMarginSummary.pendingApproval > 0 || cfsMarginSummary.approvedReady > 0) && (
            <div className="pt-2 border-t border-border flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-fg-muted">
              <span>
                CFS Margin: Eligible <strong className="text-success-fg">₹{Math.round(cfsMarginSummary.eligible).toLocaleString('en-IN')}</strong>
              </span>
              <span>
                Pending <strong className="text-warning-fg">₹{Math.round(cfsMarginSummary.pendingApproval).toLocaleString('en-IN')}</strong> · Ready <strong className="text-info-fg">₹{Math.round(cfsMarginSummary.approvedReady).toLocaleString('en-IN')}</strong>
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 3. 5 Dispatch Points & Crate Custody Pulse */}
      <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
          <div>
            <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
              <Warehouse size={15} className="text-success-fg" />
              Dispatch Points &amp; Crate Custody Pulse ({depotPulse.rows.length} Depots)
            </h2>
            <p className="text-[11px] text-fg-muted mt-0.5">
              Live sellable closing stock value at landing price alongside physical crate pool and market custody.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className="text-xs font-semibold text-brand-fg hover:underline cursor-pointer"
          >
            Open Depot Inventory →
          </button>
        </div>

        <div className={THEME_CLASSES.tableWrapper}>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="py-2 px-3">Dispatch Point</th>
                  <th className="py-2 px-3 text-right">Active SKUs</th>
                  <th className="py-2 px-3 text-right">Closing Qty</th>
                  <th className="py-2 px-3 text-right">Closing Stock Value</th>
                  <th className="py-2 px-3 text-right">Crates Available (At Depot)</th>
                  <th className="py-2 px-3 text-right">Crates Out in Market</th>
                </tr>
              </thead>
              <tbody>
                {depotPulse.rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-fg-muted">
                      No dispatch points configured yet.
                    </td>
                  </tr>
                ) : (
                  depotPulse.rows.map((r) => (
                    <tr key={r.dp.id} className={THEME_CLASSES.tableRow}>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-fg-emphasized">{r.dp.name}</span>
                          <span className="text-[10px] font-mono text-fg-muted">({r.dp.code})</span>
                          {r.dp.is_central_warehouse && (
                            <span className={THEME_CLASSES.badgeSuccess}>Hub</span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg-muted">
                        {r.trackedSkuCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-fg">
                        {r.closingUnits.toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-success-fg">
                        ₹{Math.round(r.closingValue).toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <span className="font-semibold text-fg-emphasized">{r.availableCrates.toLocaleString('en-IN')}</span>
                        <span className="text-[10px] text-fg-subtle"> / {r.totalCrates.toLocaleString('en-IN')}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <span className={r.netCratesOut > 0 ? 'font-semibold text-warning-fg' : 'text-fg-muted'}>
                          {r.netCratesOut.toLocaleString('en-IN')}
                        </span>
                        {r.netCrossReturned > 0 && (
                          <span className="text-[10px] text-success-fg ml-1">
                            (+{r.netCrossReturned} ret.)
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {depotPulse.rows.length > 0 && (
                <tfoot>
                  <tr className="bg-muted/70 border-t border-border font-semibold text-xs">
                    <td className="py-2 px-3 text-fg-emphasized">Total Across All Depots</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-fg-muted">—</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-fg-emphasized">
                      {depotPulse.totalClosingUnits.toLocaleString('en-IN')}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-success-fg">
                      ₹{Math.round(depotPulse.totalClosingValue).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-fg-emphasized">
                      {depotPulse.totalAvailableCrates.toLocaleString('en-IN')}
                      <span className="text-[10px] font-normal text-fg-subtle"> / {depotPulse.totalPoolCrates.toLocaleString('en-IN')}</span>
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-warning-fg">
                      {depotPulse.totalPartyCustodyCrates.toLocaleString('en-IN')}
                      <span className="text-[10px] font-normal text-fg-subtle ml-1">party bal.</span>
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      </div>

      {/* 4. Top 10 SKUs by Sales Value & Slow/Non-Moving Inventory Alert */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top 10 SKUs */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
            <div>
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <TrendingUp size={15} className="text-brand-fg" />
                Top 10 SKUs by Sales Value
              </h2>
              <p className="text-[11px] text-fg-muted mt-0.5">
                Ranked from all non-cancelled order lines by delivered/ordered value.
              </p>
            </div>
            <Boxes size={15} className="text-fg-subtle shrink-0" />
          </div>

          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-2 px-2.5 w-7">#</th>
                    <th className="py-2 px-2.5">SKU Name</th>
                    <th className="py-2 px-2.5">Company</th>
                    <th className="py-2 px-2.5 text-right">Qty</th>
                    <th className="py-2 px-2.5 text-right">Sales ₹</th>
                    <th className="py-2 px-2.5 text-right w-24">Share %</th>
                  </tr>
                </thead>
                <tbody>
                  {skuAnalytics.top10Skus.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-fg-muted">
                        No non-cancelled SKU sales recorded yet.
                      </td>
                    </tr>
                  ) : (
                    skuAnalytics.top10Skus.map((s, idx) => (
                      <tr key={s.skuId} className={THEME_CLASSES.tableRow}>
                        <td className="py-2 px-2.5 font-mono text-fg-subtle">{idx + 1}</td>
                        <td className="py-2 px-2.5">
                          <div className="font-semibold text-fg-emphasized truncate max-w-[180px]" title={s.name}>
                            {s.name}
                          </div>
                          {s.code && <div className="text-[10px] font-mono text-fg-subtle">{s.code}</div>}
                        </td>
                        <td className="py-2 px-2.5 text-fg-muted truncate max-w-[110px]" title={s.companyName}>
                          {s.companyName}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums text-fg">
                          {s.soldQty.toLocaleString('en-IN')}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-fg-emphasized">
                          ₹{Math.round(s.salesValue).toLocaleString('en-IN')}
                        </td>
                        <td className="py-2 px-2.5 text-right">
                          <div className="font-mono tabular-nums text-[11px] font-medium text-brand-fg">
                            {s.sharePct.toFixed(1)}%
                          </div>
                          <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden mt-0.5">
                            <div
                              className="h-full bg-brand-solid rounded-full"
                              style={{ width: `${Math.min(100, s.sharePct * 2.5)}%` }}
                            />
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Slow-Moving & Non-Moving Inventory Alert */}
        <div className={`${THEME_CLASSES.card} p-4 space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-border">
            <div>
              <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                <PackageX size={15} className={skuAnalytics.deadStockRows.length > 0 ? 'text-warning-fg' : 'text-success-fg'} />
                Slow &amp; Non-Moving Stock (30d / 60d)
              </h2>
              <p className="text-[11px] text-fg-muted mt-0.5">
                Blocked Capital: <strong className="text-warning-fg font-mono tabular-nums">₹{Math.round(skuAnalytics.totalBlockedValue).toLocaleString('en-IN')}</strong> · {skuAnalytics.nonMovingCount} idle · {skuAnalytics.slowMovingCount} slow (&lt;10% turnover)
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'ALL', label: `All (${skuAnalytics.deadStockRows.length})` },
                  { id: 'NON_30', label: '30d+' },
                  { id: 'NON_60', label: '60d+' },
                  { id: 'SLOW', label: 'Slow' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDeadStockFilter(t.id)}
                  className={`px-2 py-1 rounded-md text-[10px] font-semibold border cursor-pointer transition-colors ${
                    deadStockFilter === t.id
                      ? 'bg-brand-solid text-white border-brand-solid'
                      : 'bg-muted text-fg-muted border-border hover:text-fg'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto max-h-[370px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10">
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-2 px-2.5">SKU &amp; Company</th>
                    <th className="py-2 px-2.5 text-right">Qty</th>
                    <th className="py-2 px-2.5 text-right">Blocked ₹</th>
                    <th className="py-2 px-2.5 text-right">Last Sale</th>
                    <th className="py-2 px-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDeadStock.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-fg-muted">
                        No slow or idle stock alerts match this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredDeadStock.slice(0, 15).map((item) => (
                      <tr key={item.skuId} className={THEME_CLASSES.tableRow}>
                        <td className="py-2 px-2.5">
                          <div className="font-semibold text-fg-emphasized truncate max-w-[180px]" title={item.name}>
                            {item.name}
                          </div>
                          <div className="text-[10px] text-fg-muted truncate max-w-[180px]">
                            {item.companyName}
                          </div>
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums text-fg">
                          {item.closingQty.toLocaleString('en-IN')}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-warning-fg">
                          ₹{Math.round(item.blockedValue).toLocaleString('en-IN')}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[11px] text-fg-muted whitespace-nowrap">
                          {item.daysSinceLastSale === null ? (
                            <span className="text-destructive-fg">No sales</span>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <Clock size={11} /> {item.daysSinceLastSale}d ago
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 text-right whitespace-nowrap">
                          {item.status === 'NEVER_SOLD' ? (
                            <span className={THEME_CLASSES.badgeAlert}>Never Sold</span>
                          ) : item.status === 'NON_60' ? (
                            <span className={THEME_CLASSES.badgeAlert}>60d+ Idle</span>
                          ) : item.status === 'NON_30' ? (
                            <span className={THEME_CLASSES.badgePending}>30d+ Idle</span>
                          ) : (
                            <span className={THEME_CLASSES.badgeInfo}>
                              Slow {item.turnoverPct30d.toFixed(0)}%
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          {filteredDeadStock.length > 15 && (
            <div className="text-[10px] text-fg-subtle text-right">
              Showing top 15 by blocked capital out of {filteredDeadStock.length} flagged SKUs.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
