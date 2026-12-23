import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileCheck2,
  Package,
  Truck,
  X,
} from 'lucide-react';
import { useAppStore } from '../../data/store';
import { formatINR } from '../../utils/currency';
import { formatBestISTDateTime, formatHumanRole, formatISTDateTime } from '../../utils/dateFormat';
import { getISTDateString } from '../../utils/dispatchBatching';
import { downloadCsvFile } from '../modules/reporting/reportUtils';
import { THEME_CLASSES } from '../../theme/tokens';

type AuditFilter = 'ALL' | 'PO_INWARD' | 'DELIVERY_ADJUSTMENT';

interface VarianceAuditRow {
  key: string;
  kind: 'PO_INWARD' | 'DELIVERY_ADJUSTMENT';
  refId: string;
  timestamp: string;
  partyOrCompany: string;
  subLabel: string;
  skuCount: number;
  expectedUnits: number;
  actualUnits: number;
  netDelta: number;
  valueImpact: number;
  modifiedBy: string;
  modifiedRole: string;
  reason: string;
  proofPhotoUrl?: string;
  isReviewed: boolean;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  entryIds: string[];
  orderId?: string;
  lines: Array<{
    skuName: string;
    expected: number;
    actual: number;
    delta: number;
    reason: string;
  }>;
}

interface StockDeliveryVarianceAuditProps {
  compact?: boolean;
  maxRows?: number;
}

export const StockDeliveryVarianceAudit: React.FC<StockDeliveryVarianceAuditProps> = ({
  compact = false,
  maxRows,
}) => {
  const {
    activeRole,
    currentUser,
    stockLedger,
    orders,
    purchaseOrders,
    skus,
    companies,
    acknowledgeVarianceAudit,
  } = useAppStore();

  const effectiveRole = currentUser?.role || activeRole;
  const canView = effectiveRole === 'ADMIN' || effectiveRole === 'SUB_ADMIN';

  const [filter, setFilter] = useState<AuditFilter>('ALL');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{ title: string; url: string } | null>(null);

  const auditRows = useMemo<VarianceAuditRow[]>(() => {
    const rows: VarianceAuditRow[] = [];

    // 1. PO Inward variances grouped by po_id or reference_doc_id
    const poGroups = new Map<string, typeof stockLedger>();
    (stockLedger || []).forEach((st) => {
      if (st.entry_type !== 'INWARD') return;
      const v = Number(st.variance_quantity) || 0;
      if (v === 0) return;
      const groupKey = st.po_id || st.reference_doc_id || st.id;
      const arr = poGroups.get(groupKey) || [];
      arr.push(st);
      poGroups.set(groupKey, arr);
    });

    poGroups.forEach((entries, groupKey) => {
      const first = entries[0];
      const linkedPo = (purchaseOrders || []).find(
        (po) => po.id === first.po_id || po.po_number === first.reference_doc_id || po.transporter_lr_no === first.reference_doc_id
      );
      const comp = (companies || []).find((c) => c.id === first.company_id);
      let expectedUnits = 0;
      let actualUnits = 0;
      let valueImpact = 0;
      const reasons = new Set<string>();
      const lines = entries.map((e) => {
        const sku = (skus || []).find((s) => s.id === e.sku_id);
        const actual = Number(e.quantity) || 0;
        const delta = Number(e.variance_quantity) || 0;
        const expected =
          e.expected_quantity !== undefined && e.expected_quantity !== null
            ? Number(e.expected_quantity)
            : Math.max(0, actual - delta);
        expectedUnits += expected;
        actualUnits += actual;
        const unitPrice = Number(sku?.landing_price ?? sku?.ptr ?? 0) || 0;
        valueImpact += delta * unitPrice;
        if (e.variance_reason) reasons.add(e.variance_reason);
        return {
          skuName: sku?.name || e.sku_id,
          expected,
          actual,
          delta,
          reason: e.variance_reason || 'Dock variance recorded',
        };
      });
      const isReviewed = entries.every((e) => Boolean(e.variance_reviewed_at));
      const photoUrl = entries.find((e) => e.proof_image_url)?.proof_image_url || linkedPo?.challan_photo_url || undefined;
      rows.push({
        key: `po_${groupKey}`,
        kind: 'PO_INWARD',
        refId: linkedPo?.po_number || first.reference_doc_id,
        timestamp: first.timestamp,
        partyOrCompany: linkedPo?.company_name || comp?.name || 'Principal Company',
        subLabel: first.reference_doc_id ? `Challan: ${first.reference_doc_id}` : 'PO Dock Inward',
        skuCount: entries.length,
        expectedUnits,
        actualUnits,
        netDelta: actualUnits - expectedUnits,
        valueImpact: Math.round(valueImpact),
        modifiedBy: first.dispatcher_name || first.ack_by_user_name || 'Depot Dock Staff',
        modifiedRole: 'Depot Inward',
        reason: Array.from(reasons).join(', ') || 'Dock variance recorded',
        proofPhotoUrl: photoUrl,
        isReviewed,
        reviewedBy: first.variance_reviewed_by || null,
        reviewedAt: first.variance_reviewed_at || null,
        entryIds: entries.map((e) => e.id),
        lines,
      });
    });

    // 2. Party Delivery Adjustments (from orders flagged delivery_modified or with line variances)
    (orders || []).forEach((ord) => {
      const orderLines = ord.lines || [];
      const changedLines = orderLines.filter((l) => {
        const exp = Number(l.expected_qty ?? l.verified_quantity ?? l.quantity) || 0;
        const delRaw = l.delivered_qty ?? l.issued_qty ?? l.issued_quantity;
        if (delRaw === undefined || delRaw === null) return false;
        return Number(delRaw) !== exp;
      });
      if (!ord.delivery_modified && changedLines.length === 0) return;

      const linkedLedger = (stockLedger || []).filter(
        (st) => st.entry_type === 'DISPATCH_OUT' && st.linked_order_id === ord.id
      );

      let expectedUnits = 0;
      let actualUnits = 0;
      let valueImpact = 0;
      const reasons = new Set<string>();
      const detailLines = (changedLines.length > 0 ? changedLines : orderLines).map((l) => {
        const exp = Number(l.expected_qty ?? l.verified_quantity ?? l.quantity) || 0;
        const act = Number(l.delivered_qty ?? l.issued_qty ?? l.issued_quantity ?? exp) || 0;
        const delta = act - exp;
        expectedUnits += exp;
        actualUnits += act;
        const unitPrice = Number(l.unit_price) || 0;
        valueImpact += delta * unitPrice;
        if (l.short_delivery_reason) reasons.add(l.short_delivery_reason);
        return {
          skuName: l.sku_name,
          expected: exp,
          actual: act,
          delta,
          reason: l.short_delivery_reason || ord.short_delivery_reason || 'Adjusted at delivery',
        };
      });

      const isReviewed = Boolean(ord.variance_reviewed_at);
      rows.push({
        key: `ord_${ord.id}`,
        kind: 'DELIVERY_ADJUSTMENT',
        refId: ord.order_number,
        timestamp: ord.delivery_modified_at || ord.delivered_at || ord.created_at,
        partyOrCompany: ord.retailer_name_raw || ord.order_raiser_name || 'Party Account',
        subLabel: `${ord.channel || 'B2B'} Order`,
        skuCount: detailLines.length,
        expectedUnits,
        actualUnits,
        netDelta: actualUnits - expectedUnits,
        valueImpact: Math.round(valueImpact),
        modifiedBy: ord.delivery_modified_by || ord.delivered_by || 'Depot Staff',
        modifiedRole: ord.delivery_modified_by_role ? formatHumanRole(ord.delivery_modified_by_role) : 'Delivery',
        reason: ord.short_delivery_reason || Array.from(reasons).join(', ') || 'Adjusted at delivery',
        proofPhotoUrl: ord.delivery_proof_photo_url || undefined,
        isReviewed,
        reviewedBy: ord.variance_reviewed_by || null,
        reviewedAt: ord.variance_reviewed_at || null,
        entryIds: linkedLedger.map((e) => e.id),
        orderId: ord.id,
        lines: detailLines,
      });
    });

    return rows.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [stockLedger, orders, purchaseOrders, skus, companies]);

  if (!canView) return null;

  const filteredRows = auditRows.filter((r) => filter === 'ALL' || r.kind === filter);
  const displayedRows = maxRows ? filteredRows.slice(0, maxRows) : filteredRows;
  const unreviewedCount = auditRows.filter((r) => !r.isReviewed).length;
  const poCount = auditRows.filter((r) => r.kind === 'PO_INWARD').length;
  const deliveryCount = auditRows.filter((r) => r.kind === 'DELIVERY_ADJUSTMENT').length;

  const handleExportCsv = () => {
    downloadCsvFile(
      `Stock_Delivery_Variance_Audit_${getISTDateString()}.csv`,
      [
        'Reference #',
        'Timestamp (IST)',
        'Type',
        'Party / Principal',
        'Channel / Sub-Label',
        'SKU Count',
        'Expected Units',
        'Actual Units',
        'Net Delta',
        'Value Impact (INR)',
        'Modified By',
        'Modified Role',
        'Reason',
        'Review Status',
        'Reviewed By',
        'Reviewed At (IST)',
      ],
      filteredRows.map((row) => [
        row.refId,
        formatISTDateTime(row.timestamp),
        row.kind === 'PO_INWARD' ? 'PO Inward' : 'Delivery Edit',
        row.partyOrCompany,
        row.subLabel,
        row.skuCount,
        row.expectedUnits,
        row.actualUnits,
        row.netDelta,
        row.valueImpact,
        row.modifiedBy,
        row.modifiedRole,
        row.reason,
        row.isReviewed ? 'Reviewed' : 'Pending Review',
        row.reviewedBy || '',
        row.reviewedAt ? formatBestISTDateTime([row.reviewedAt]) : '',
      ])
    );
  };

  return (
    <div className={`${THEME_CLASSES.card} ${compact ? 'p-4' : 'p-5'} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
            <AlertTriangle
              size={16}
              className={unreviewedCount > 0 ? 'text-warning-fg' : 'text-success-fg'}
            />
            Stock &amp; Delivery Variance Audit ({auditRows.length})
          </h2>
          <p className="text-[11px] text-fg-muted mt-0.5 tabular-nums">
            {unreviewedCount > 0
              ? `${unreviewedCount} variance record(s) awaiting Admin / Sub-Admin acknowledgement.`
              : 'All PO inward variances and delivery quantity adjustments have been reviewed.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 bg-muted p-1 rounded-lg border border-border">
            {(
              [
                { id: 'ALL', label: `All Variances (${auditRows.length})` },
                { id: 'PO_INWARD', label: `PO Company Short/Excess (${poCount})` },
                { id: 'DELIVERY_ADJUSTMENT', label: `Party Delivery Adjustments (${deliveryCount})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilter(pill.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                  filter === pill.id
                    ? 'bg-surface text-fg-emphasized border border-border shadow-sm'
                    : 'text-fg-muted hover:text-fg-emphasized border border-transparent'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRows.length === 0}
            className={`${THEME_CLASSES.buttonSecondary} disabled:opacity-50`}
          >
            <Download size={14} /> Export CSV
          </button>
        </div>
      </div>

      <div className={THEME_CLASSES.tableWrapper}>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className={`${THEME_CLASSES.tableHeadRow} text-[10px]`}>
                <th className="py-2.5 px-3">Ref # &amp; Time (IST)</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Party / Principal</th>
                <th className="py-2.5 px-3 text-right">Qty Adjustment</th>
                <th className="py-2.5 px-3 text-right">Value Impact</th>
                <th className="py-2.5 px-3">Modified By &amp; Reason</th>
                <th className="py-2.5 px-3 text-right">Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-fg">
              {displayedRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-fg-subtle">
                    No variance or quantity adjustment records found for this filter.
                  </td>
                </tr>
              ) : (
                displayedRows.map((row) => {
                  const isExpanded = expandedKey === row.key;
                  return (
                    <React.Fragment key={row.key}>
                      <tr
                        className={`${THEME_CLASSES.tableRow} cursor-pointer`}
                        onClick={() => setExpandedKey(isExpanded ? null : row.key)}
                      >
                        <td className="py-2.5 px-3 font-mono font-bold text-fg-emphasized">
                          {row.refId}
                          <div className="text-[10px] text-fg-subtle font-sans font-normal tabular-nums">
                            {formatISTDateTime(row.timestamp)}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-semibold ${
                              row.kind === 'PO_INWARD'
                                ? 'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700'
                                : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800'
                            }`}
                          >
                            {row.kind === 'PO_INWARD' ? <Package size={11} /> : <Truck size={11} />}
                            {row.kind === 'PO_INWARD' ? 'PO Inward' : 'Delivery Edit'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-fg-emphasized">{row.partyOrCompany}</div>
                          <div className="text-[10px] text-fg-subtle">{row.subLabel}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          <div className="text-fg-muted text-[11px]">
                            {row.expectedUnits} &rarr; <strong className="text-fg-emphasized">{row.actualUnits}</strong>
                          </div>
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-bold mt-0.5 ${
                              row.netDelta > 0
                                ? 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:border-sky-800'
                                : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800'
                            }`}
                          >
                            {row.skuCount} SKU{row.skuCount === 1 ? '' : 's'} · {row.netDelta > 0 ? `+${row.netDelta}` : row.netDelta}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">
                          <span className={row.valueImpact >= 0 ? 'text-sky-800 dark:text-sky-300' : 'text-amber-800 dark:text-amber-300'}>
                            {row.valueImpact > 0 ? '+' : ''}
                            {formatINR(row.valueImpact)}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 max-w-xs">
                          <div className="font-medium text-fg-emphasized">
                            {row.modifiedBy}
                            <span className="text-[10px] text-fg-subtle font-normal"> ({row.modifiedRole})</span>
                          </div>
                          <div className="text-[10px] text-fg-muted truncate" title={row.reason}>
                            {row.reason}
                          </div>
                        </td>
                        <td
                          className="py-2.5 px-3 text-right space-x-1 whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {row.proofPhotoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewPhoto({
                                  title: `Proof Photo · ${row.refId}`,
                                  url: row.proofPhotoUrl!,
                                })
                              }
                              className={`${THEME_CLASSES.buttonSecondary} !px-2 !py-1 !text-[10px] inline-flex items-center gap-1`}
                            >
                              <Eye size={11} /> Proof
                            </button>
                          )}
                          {row.isReviewed ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-semibold bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-200 dark:border-emerald-800">
                              <CheckCircle2 size={11} /> Reviewed
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                acknowledgeVarianceAudit({
                                  kind: row.kind,
                                  refId: row.refId,
                                  entryIds: row.entryIds,
                                  orderId: row.orderId,
                                })
                              }
                              className={`${THEME_CLASSES.buttonPrimary} !px-2.5 !py-1 !text-[10px] inline-flex items-center gap-1`}
                            >
                              <FileCheck2 size={11} /> Mark Reviewed
                            </button>
                          )}
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-muted/60">
                          <td colSpan={7} className="p-3">
                            <div className="rounded-lg border border-border bg-surface overflow-hidden">
                              <table className="w-full text-left text-[11px] border-collapse">
                                <thead>
                                  <tr className="bg-muted text-fg-subtle uppercase text-[10px]">
                                    <th className="py-1.5 px-3">SKU Product</th>
                                    <th className="py-1.5 px-3 text-right">Expected / Ordered</th>
                                    <th className="py-1.5 px-3 text-right">Actual / Delivered</th>
                                    <th className="py-1.5 px-3 text-right">Variance</th>
                                    <th className="py-1.5 px-3">Reason</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-border font-mono tabular-nums">
                                  {row.lines.map((l, idx) => (
                                    <tr key={idx}>
                                      <td className="py-1.5 px-3 font-sans font-semibold text-fg-emphasized">
                                        {l.skuName}
                                      </td>
                                      <td className="py-1.5 px-3 text-right text-fg-muted">{l.expected}</td>
                                      <td className="py-1.5 px-3 text-right font-bold text-fg-emphasized">{l.actual}</td>
                                      <td className="py-1.5 px-3 text-right font-bold">
                                        <span className={l.delta > 0 ? 'text-sky-700 dark:text-sky-300' : 'text-amber-700 dark:text-amber-300'}>
                                          {l.delta > 0 ? `+${l.delta}` : l.delta}
                                        </span>
                                      </td>
                                      <td className="py-1.5 px-3 font-sans text-fg-muted">{l.reason}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            {row.isReviewed && row.reviewedBy && (
                              <div className="text-[10px] text-fg-subtle mt-1.5 tabular-nums">
                                Reviewed by <strong className="text-fg">{row.reviewedBy}</strong> at{' '}
                                {formatBestISTDateTime([row.reviewedAt])}
                              </div>
                            )}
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

      {previewPhoto && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-2xl w-full p-5 space-y-3`}>
            <div className="flex items-center justify-between pb-2 border-b border-border">
              <h3 className="text-sm font-bold text-fg-emphasized">{previewPhoto.title}</h3>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className={`${THEME_CLASSES.buttonSecondary} !p-1.5`}
              >
                <X size={15} />
              </button>
            </div>
            <div className="rounded-xl border border-border bg-muted p-2 flex items-center justify-center max-h-[70vh] overflow-auto">
              <img
                src={previewPhoto.url}
                alt={previewPhoto.title}
                className="max-h-[65vh] w-auto rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
