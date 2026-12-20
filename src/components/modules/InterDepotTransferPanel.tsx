import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, CheckCircle2, AlertTriangle, Warehouse, Upload, RotateCcw } from 'lucide-react';
import { useAppStore } from '../../data/store';
import { THEME_CLASSES } from '../../theme/tokens';
import { getDepotAvailableStockMap } from '../../utils/stockAvailability';
import { formatBestISTDateTime, sortNewestFirst } from '../../utils/dateFormat';

interface InterDepotTransferPanelProps {
  defaultSourceDpId?: string;
  onNotify?: (banner: { type: 'success' | 'error'; text: string }) => void;
}

export const InterDepotTransferPanel: React.FC<InterDepotTransferPanelProps> = ({
  defaultSourceDpId,
  onNotify,
}) => {
  const {
    dispatchPoints,
    skus,
    companies,
    stockLedger,
    stockTransfers,
    orders,
    activeRole,
    currentUser,
    createInterDepotClosingTransfer,
  } = useAppStore();

  const effectiveRole = currentUser?.role || activeRole;
  const canTransfer = ['BILLING', 'ADMIN', 'SUB_ADMIN', 'DISPATCHER'].includes(effectiveRole);

  const centralHub = useMemo(
    () =>
      dispatchPoints.find((dp) => dp.is_central_warehouse) ||
      dispatchPoints.find((dp) => dp.code?.toUpperCase() === 'OFC-01') ||
      dispatchPoints[0],
    [dispatchPoints]
  );

  const spokeDepots = useMemo(
    () => dispatchPoints.filter((dp) => dp.id !== centralHub?.id),
    [dispatchPoints, centralHub?.id]
  );

  const initialSourceId = useMemo(() => {
    if (defaultSourceDpId && spokeDepots.some((dp) => dp.id === defaultSourceDpId)) {
      return defaultSourceDpId;
    }
    return spokeDepots[0]?.id || '';
  }, [defaultSourceDpId, spokeDepots]);

  const [sourceDpId, setSourceDpId] = useState<string>(initialSourceId);
  const [transferQtyMap, setTransferQtyMap] = useState<Record<string, number>>({});
  const [transferNotes, setTransferNotes] = useState('');
  const [proofPhotoUrl, setProofPhotoUrl] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const activeSourceDp = useMemo(
    () => spokeDepots.find((dp) => dp.id === sourceDpId) || spokeDepots[0],
    [spokeDepots, sourceDpId]
  );

  const sourceStockMap = useMemo(() => {
    if (!activeSourceDp) return {};
    return getDepotAvailableStockMap(activeSourceDp.id, stockLedger || [], orders || []);
  }, [activeSourceDp, stockLedger, orders]);

  const spokeStockRows = useMemo(() => {
    return (skus || [])
      .map((sku) => {
        const physical = Math.max(0, sourceStockMap[sku.id]?.physicalOnHand || 0);
        const comp = (companies || []).find((c) => c.id === sku.company_id);
        return { sku, comp, physical };
      })
      .filter((row) => row.physical > 0);
  }, [skus, sourceStockMap, companies]);

  const totalSelectedUnits = useMemo(
    () =>
      spokeStockRows.reduce((sum, row) => {
        const entered = Math.max(0, Math.round(Number(transferQtyMap[row.sku.id]) || 0));
        return sum + Math.min(entered, row.physical);
      }, 0),
    [spokeStockRows, transferQtyMap]
  );

  const sortedTransfers = useMemo(
    () => sortNewestFirst(stockTransfers || []),
    [stockTransfers]
  );

  const handleTransferAllRemaining = () => {
    const next: Record<string, number> = {};
    spokeStockRows.forEach((row) => {
      next[row.sku.id] = row.physical;
    });
    setTransferQtyMap(next);
    setFormError(null);
  };

  const handleProofUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setProofPhotoUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (!activeSourceDp || !centralHub) {
      setFormError('Both a source Spoke Depot and Central Hub (OFC-01) must be configured.');
      return;
    }

    const items = spokeStockRows
      .map((row) => ({
        skuId: row.sku.id,
        quantity: Math.max(0, Math.round(Number(transferQtyMap[row.sku.id]) || 0)),
      }))
      .filter((it) => it.quantity > 0);

    if (items.length === 0) {
      setFormError('Enter a transfer quantity greater than 0 for at least one SKU.');
      return;
    }

    const res = createInterDepotClosingTransfer({
      sourceDispatchPointId: activeSourceDp.id,
      targetDispatchPointId: centralHub.id,
      items,
      notes: transferNotes,
      proofImageUrl: proofPhotoUrl || undefined,
    });

    if (!res.success) {
      setFormError(res.message);
      onNotify?.({ type: 'error', text: res.message });
      return;
    }

    setFormSuccess(res.message);
    onNotify?.({ type: 'success', text: res.message });
    setTransferQtyMap({});
    setTransferNotes('');
    setProofPhotoUrl('');
  };

  return (
    <div className="space-y-6">
      {/* Transfer Form Card */}
      <div className={`${THEME_CLASSES.card} p-5 space-y-5`}>
        <div className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b border-border">
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-lg bg-brand-subtle text-brand-fg border border-brand-border flex items-center justify-center shrink-0">
              <ArrowRightLeft size={18} />
            </span>
            <div>
              <h3 className="text-sm font-bold text-fg-emphasized">
                Inter-Depot Stock Transfer (Return to Central Hub)
              </h3>
              <p className="text-xs text-fg-muted mt-0.5">
                Move remaining or undelivered end-of-day stock from a Spoke Depot back to{' '}
                <strong className="text-fg-emphasized">
                  {centralHub ? `${centralHub.name} (${centralHub.code})` : 'Central Hub (OFC-01)'}
                </strong>
                . Creates linked Outward and Inward ledger entries atomically.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 bg-muted px-2.5 py-1.5 rounded-lg border border-border text-xs">
              <Warehouse size={14} className="text-brand-fg shrink-0" />
              <span className="text-fg-muted font-medium">From Spoke:</span>
              <select
                value={activeSourceDp?.id || ''}
                onChange={(e) => {
                  setSourceDpId(e.target.value);
                  setTransferQtyMap({});
                  setFormError(null);
                  setFormSuccess(null);
                }}
                className={`${THEME_CLASSES.select} font-semibold`}
              >
                {spokeDepots.length === 0 ? (
                  <option value="">No Spoke Depots Configured</option>
                ) : (
                  spokeDepots.map((dp) => (
                    <option key={dp.id} value={dp.id}>
                      {dp.name} ({dp.code})
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>
        </div>

        {formError && (
          <div className="p-3 rounded-lg bg-destructive-subtle border border-destructive-border text-destructive-fg text-xs flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{formError}</span>
          </div>
        )}
        {formSuccess && (
          <div className="p-3 rounded-lg bg-success-subtle border border-success-border text-success-fg text-xs flex items-center gap-2">
            <CheckCircle2 size={14} className="shrink-0" />
            <span>{formSuccess}</span>
          </div>
        )}

        {spokeStockRows.length === 0 ? (
          <div className="p-8 text-center rounded-xl bg-muted border border-dashed border-border text-xs text-fg-muted">
            No remaining physical stock at {activeSourceDp?.name || 'this Spoke Depot'} to return.
          </div>
        ) : (
          <form onSubmit={handleSubmitTransfer} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-fg-muted">
                Showing <strong className="text-fg-emphasized tabular-nums">{spokeStockRows.length}</strong> SKU(s) with positive physical balance at{' '}
                <strong className="text-fg-emphasized">{activeSourceDp?.name}</strong>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTransferAllRemaining}
                  className={`${THEME_CLASSES.buttonSecondary} !text-xs flex items-center gap-1.5`}
                >
                  <RotateCcw size={13} /> Transfer All Remaining Stock
                </button>
                {Object.keys(transferQtyMap).length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTransferQtyMap({})}
                    className="text-xs text-fg-muted hover:text-fg-emphasized underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className={THEME_CLASSES.tableWrapper}>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className={THEME_CLASSES.tableHeadRow}>
                      <th className="py-2.5 px-3">SKU &amp; Company</th>
                      <th className="py-2.5 px-3">Code</th>
                      <th className="py-2.5 px-3 text-right">Available at Spoke</th>
                      <th className="py-2.5 px-3 text-right w-40">Transfer Qty to Hub</th>
                      <th className="py-2.5 px-3 text-right">Balance After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border text-fg">
                    {spokeStockRows.map(({ sku, comp, physical }) => {
                      const qtyVal = Math.max(0, Math.round(Number(transferQtyMap[sku.id]) || 0));
                      const clamped = Math.min(qtyVal, physical);
                      return (
                        <tr key={sku.id} className={THEME_CLASSES.tableRow}>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-fg-emphasized">{sku.name}</div>
                            <div className="text-[10px] text-fg-subtle">{comp?.name || 'Principal'}</div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-fg-muted">{sku.code}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-fg-emphasized tabular-nums">
                            {physical.toLocaleString('en-IN')} units
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <input
                              type="number"
                              min={0}
                              max={physical}
                              value={qtyVal === 0 ? '' : qtyVal}
                              placeholder="0"
                              onChange={(e) => {
                                const raw = e.target.value === '' ? 0 : Math.max(0, Math.round(Number(e.target.value) || 0));
                                setTransferQtyMap((prev) => ({
                                  ...prev,
                                  [sku.id]: Math.min(physical, raw),
                                }));
                              }}
                              className={`${THEME_CLASSES.input} w-28 text-right font-mono tabular-nums`}
                            />
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-fg-muted tabular-nums">
                            {(physical - clamped).toLocaleString('en-IN')} units
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block text-fg-muted mb-1 font-semibold">Transfer Notes / Vehicle Ref (Optional)</label>
                <input
                  type="text"
                  value={transferNotes}
                  onChange={(e) => setTransferNotes(e.target.value)}
                  placeholder="e.g., End-of-day undelivered return via van"
                  className={`${THEME_CLASSES.input} w-full`}
                />
              </div>
              <div>
                <label className="block text-fg-muted mb-1 font-semibold">Transfer Slip Photo (Optional)</label>
                <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-muted border border-border-strong text-fg-muted hover:text-fg-emphasized cursor-pointer transition-colors">
                  <Upload size={14} className="shrink-0" />
                  <span className="truncate">
                    {proofPhotoUrl ? 'Photo attached (click to replace)' : 'Attach signed transfer slip photo'}
                  </span>
                  <input type="file" accept="image/*" onChange={handleProofUpload} className="hidden" />
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
              <div className="text-xs text-fg-muted tabular-nums">
                Total Units Returning to {centralHub?.code || 'OFC-01'}:{' '}
                <strong className="text-fg-emphasized font-mono">{totalSelectedUnits.toLocaleString('en-IN')} units</strong>
              </div>
              {canTransfer ? (
                <button
                  type="submit"
                  disabled={totalSelectedUnits <= 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors cursor-pointer"
                >
                  <CheckCircle2 size={14} /> Confirm Closing Transfer to {centralHub?.code || 'OFC-01'}
                </button>
              ) : (
                <span className={THEME_CLASSES.badgeNeutral}>Authorized Roles Only</span>
              )}
            </div>
          </form>
        )}
      </div>

      {/* Transfer History */}
      <div className={`${THEME_CLASSES.card} p-5 space-y-3`}>
        <h4 className="text-xs font-bold uppercase tracking-wider text-fg-muted">
          Inter-Depot Transfer History ({sortedTransfers.length})
        </h4>
        {sortedTransfers.length === 0 ? (
          <div className="p-6 text-center rounded-xl bg-muted border border-dashed border-border text-xs text-fg-muted">
            No inter-depot closing stock transfers recorded yet.
          </div>
        ) : (
          <div className={THEME_CLASSES.tableWrapper}>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="py-2.5 px-3">Transfer # &amp; Date (IST)</th>
                    <th className="py-2.5 px-3">Route</th>
                    <th className="py-2.5 px-3">SKUs</th>
                    <th className="py-2.5 px-3 text-right">Qty Moved</th>
                    <th className="py-2.5 px-3">Notes</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-fg">
                  {sortedTransfers.map((trf) => {
                    const sentQty = trf.sent_qty ?? trf.total_quantity ?? 0;
                    const recvQty = trf.received_at_central_qty ?? sentQty;
                    const hasVariance = recvQty !== sentQty;
                    return (
                      <tr key={trf.id} className={THEME_CLASSES.tableRow}>
                        <td className="py-2.5 px-3">
                          <div className="font-mono font-bold text-fg-emphasized">{trf.transfer_number}</div>
                          <div className="text-[10px] font-mono text-fg-subtle tabular-nums">
                            {formatBestISTDateTime([trf.completed_at, trf.transfer_date, trf.created_at])}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="font-medium text-fg-emphasized">{trf.source_dispatch_point_name || trf.source_dispatch_point_id}</span>
                          <span className="text-fg-subtle mx-1.5">→</span>
                          <span className="font-medium text-fg-emphasized">{trf.target_dispatch_point_name || trf.target_dispatch_point_id}</span>
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-fg-muted">
                          {(trf.items || []).map((it) => `${it.sku_name} (${it.quantity})`).join(', ')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-fg-emphasized">
                          {trf.total_quantity.toLocaleString('en-IN')} units
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-fg-muted">
                          {trf.notes || 'Closing return'}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {hasVariance ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800">
                              Variance ({recvQty - sentQty})
                            </span>
                          ) : (
                            <span className={THEME_CLASSES.badgeSuccess}>Matched</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
