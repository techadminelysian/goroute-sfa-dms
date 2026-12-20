import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Order, SKU } from '../../types';
import { formatINR } from '../../utils/currency';
import { formatBestISTDateTime } from '../../utils/dateFormat';
import { computeIssuedQtyBillingSummary } from '../../utils/caRoutingLogic';

interface DeliveryQuantityAdjustedCalloutProps {
  order: Order;
  skus: SKU[];
  dark?: boolean;
  compact?: boolean;
}

export const DeliveryQuantityAdjustedCallout: React.FC<DeliveryQuantityAdjustedCalloutProps> = ({
  order,
  skus,
  dark = false,
  compact = false,
}) => {
  const lines = order.lines || [];
  const hasLineDiff = lines.some((l) => {
    const exp = Number(l.expected_qty ?? l.verified_quantity ?? l.quantity) || 0;
    const delRaw = l.delivered_qty ?? l.issued_qty ?? l.issued_quantity;
    if (delRaw === undefined || delRaw === null) return false;
    return Number(delRaw) !== exp;
  });

  if (!order.delivery_modified && !hasLineDiff && (order.undelivered_total_qty || 0) <= 0) {
    return null;
  }

  const adjustedLines = lines
    .map((l) => {
      const ordered = Number(l.expected_qty ?? l.verified_quantity ?? l.quantity) || 0;
      const delivered = Number(l.delivered_qty ?? l.issued_qty ?? l.issued_quantity ?? ordered) || 0;
      const delta = delivered - ordered;
      return {
        id: l.id || l.sku_id,
        name: l.sku_name,
        code: skus.find((s) => s.id === l.sku_id)?.code || l.sku_id,
        ordered,
        delivered,
        delta,
        reason: l.short_delivery_reason || '',
      };
    })
    .filter((l) => l.delta !== 0);

  const summary = computeIssuedQtyBillingSummary(order, skus);
  const recalculatedTotal =
    summary.finalBillableAmount > 0
      ? summary.finalBillableAmount
      : Number(order.final_billable_amount ?? order.total_amount) || 0;

  const totalOrdered = lines.reduce(
    (s, l) => s + (Number(l.expected_qty ?? l.verified_quantity ?? l.quantity) || 0),
    0
  );
  const totalDelivered = lines.reduce(
    (s, l) =>
      s +
      (Number(l.delivered_qty ?? l.issued_qty ?? l.issued_quantity ?? l.verified_quantity ?? l.quantity) || 0),
    0
  );
  const netDelta = totalDelivered - totalOrdered;
  const reasonText =
    order.short_delivery_reason ||
    Array.from(new Set(adjustedLines.map((l) => l.reason).filter(Boolean))).join(', ') ||
    'Quantity adjusted at delivery';
  const updatedByText = order.delivery_modified_by || order.delivered_by || 'Depot Staff';
  const updatedAtText = formatBestISTDateTime([order.delivery_modified_at, order.delivered_at]);

  const containerCls = dark
    ? 'rounded-xl border border-amber-500/40 bg-amber-950/35 text-amber-100 p-3 space-y-2.5 text-xs'
    : 'rounded-xl border border-amber-200 bg-amber-50/75 text-amber-900 dark:bg-amber-950/25 dark:border-amber-800 dark:text-amber-100 p-3.5 space-y-2.5 text-xs';

  const rowCls = dark
    ? 'flex items-center justify-between gap-2 py-1 border-b border-amber-500/20 last:border-b-0'
    : 'flex items-center justify-between gap-2 py-1.5 border-b border-amber-200/70 dark:border-amber-800/60 last:border-b-0';

  const metaCls = dark
    ? 'text-[11px] text-amber-200/90'
    : 'text-[11px] text-amber-800/90 dark:text-amber-200/90';

  return (
    <div className={containerCls}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold">
          <AlertTriangle size={14} className="shrink-0" />
          <span>Delivery Quantity Adjusted</span>
          <span
            className={`font-mono text-[10px] px-1.5 py-0.5 rounded border tabular-nums ${
              dark
                ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                : 'bg-surface border-amber-300 text-amber-900 dark:bg-amber-900/40 dark:border-amber-700 dark:text-amber-100'
            }`}
          >
            {netDelta > 0 ? `+${netDelta} Excess` : netDelta < 0 ? `${netDelta} Short` : 'Net 0 (Mixed)'}
          </span>
        </div>
        <div className="font-mono font-bold tabular-nums text-[11px]">
          Billed Total: {formatINR(recalculatedTotal)}
        </div>
      </div>

      <div className={metaCls}>
        <strong className="font-semibold">Reason:</strong> {reasonText} •{' '}
        <strong className="font-semibold">Updated By:</strong> {updatedByText}
        {order.delivery_modified_by_role ? ` (${order.delivery_modified_by_role})` : ''} •{' '}
        <span className="tabular-nums">{updatedAtText}</span>
      </div>

      {!compact && adjustedLines.length > 0 && (
        <div
          className={`rounded-lg px-2.5 py-1.5 ${
            dark
              ? 'bg-slate-950/60 border border-amber-500/25'
              : 'bg-surface/90 border border-amber-200 dark:bg-slate-950/40 dark:border-amber-800/60'
          }`}
        >
          {adjustedLines.map((line) => (
            <div key={line.id} className={rowCls}>
              <div className="min-w-0">
                <div className="font-semibold truncate">{line.name}</div>
                <div className={`text-[10px] font-mono ${dark ? 'text-amber-200/70' : 'text-fg-subtle'}`}>
                  {line.code}
                </div>
              </div>
              <div className="flex items-center gap-2 font-mono tabular-nums shrink-0 text-[11px]">
                <span className={dark ? 'text-slate-300' : 'text-fg-muted'}>
                  Ord {line.ordered} &rarr; Del {line.delivered}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                    line.delta > 0
                      ? dark
                        ? 'bg-sky-500/20 text-sky-200 border-sky-400/40'
                        : 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:border-sky-800'
                      : dark
                      ? 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                      : 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-900/50 dark:text-amber-100 dark:border-amber-700'
                  }`}
                >
                  {line.delta > 0 ? `+${line.delta} Excess` : `${line.delta} Short`}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
