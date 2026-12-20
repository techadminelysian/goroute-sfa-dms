import { Order, OrderLine, SKU } from '../../../types';
import { PartyCreditRecord } from '../../../utils/creditLedger';
import { addDaysToYYYYMMDD, getISTDateString } from '../../../utils/dispatchBatching';

export type DateRangePreset = 'TODAY' | '7D' | '30D' | 'THIS_MONTH' | 'ALL';

export type ValuationBasis = 'LANDING' | 'PTS' | 'PTR' | 'MRP';

export const VALUATION_BASIS_LABELS: Record<ValuationBasis, string> = {
  LANDING: 'Landing Cost',
  PTS: 'PTS (Distributor Price)',
  PTR: 'PTR / Selling Price',
  MRP: 'MRP',
};

export function isSellableSku(sku: SKU): boolean {
  return sku.sku_type !== 'RETURNABLE_ASSET' && !sku.is_returnable_asset;
}

export function isPartyOverLimit(p: PartyCreditRecord): boolean {
  return (
    p.is_credit_blocked ||
    p.fund_shortage > 0 ||
    (p.credit_limit > 0 && p.total_liability > p.credit_limit)
  );
}

export function getPartyHealthStatus(p: PartyCreditRecord): 'OVER_LIMIT' | 'NEAR_LIMIT' | 'HEALTHY' {
  if (isPartyOverLimit(p)) return 'OVER_LIMIT';
  if (p.credit_limit > 0 && p.total_liability > p.credit_limit * 0.8) return 'NEAR_LIMIT';
  return 'HEALTHY';
}

export function getOrderBookDateInput(order: Order): string | null {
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

export function getOrderSaleDateInput(order: Order): string | null {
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

export function getOrderEffectiveLineQty(line: OrderLine): number {
  return (
    Number(
      line.issued_qty ??
        line.issued_quantity ??
        line.verified_quantity ??
        line.quantity
    ) || 0
  );
}

export function getOrderReconciledLineValue(line: OrderLine): number {
  const qty = getOrderEffectiveLineQty(line);
  if (line.issued_qty != null || line.issued_quantity != null) {
    const unitPrice = Number(line.unit_price) || 0;
    const discPct = Number(line.discount_percentage) || 0;
    const gross = qty * unitPrice;
    const disc = discPct > 0 ? (gross * discPct) / 100 : Number(line.discount_amount) || 0;
    return Math.round(Math.max(0, gross - disc) * 100) / 100;
  }
  const explicitTotal = Number(line.total);
  if (Number.isFinite(explicitTotal) && explicitTotal > 0) {
    return Math.round(explicitTotal * 100) / 100;
  }
  return Math.round(qty * (Number(line.unit_price) || 0) * 100) / 100;
}

export function getOrderReconciledAmount(order: Order): number {
  const lines = order.lines || [];
  if (lines.length > 0) {
    const lineSum = lines.reduce((sum, l) => sum + getOrderReconciledLineValue(l), 0);
    if (lineSum > 0) {
      return Math.round(lineSum * 100) / 100;
    }
  }
  if (order.final_billable_amount != null && Number(order.final_billable_amount) > 0) {
    return Math.round((Number(order.final_billable_amount) || 0) * 100) / 100;
  }
  return Math.round((Number(order.total_amount) || 0) * 100) / 100;
}

export function getSkuUnitValuationPrice(sku: SKU, basis: ValuationBasis): number {
  if (basis === 'PTS') {
    return Number(sku.pts) || Number(sku.landing_price) || 0;
  }
  if (basis === 'PTR') {
    return Number(sku.ptr) || Number(sku.selling_price) || 0;
  }
  if (basis === 'MRP') {
    return Number(sku.mrp) || 0;
  }
  return Number(sku.landing_price) || 0;
}

export function getDateRangeBounds(
  preset: DateRangePreset,
  todayIST: string = getISTDateString(new Date())
): { from: string | null; to: string | null } {
  if (preset === 'TODAY') return { from: todayIST, to: todayIST };
  if (preset === '7D') return { from: addDaysToYYYYMMDD(todayIST, -6), to: todayIST };
  if (preset === '30D') return { from: addDaysToYYYYMMDD(todayIST, -29), to: todayIST };
  if (preset === 'THIS_MONTH') return { from: `${todayIST.slice(0, 7)}-01`, to: todayIST };
  return { from: null, to: null };
}

export function isDateInPreset(
  dateInput: string | null | undefined,
  preset: DateRangePreset,
  todayIST: string = getISTDateString(new Date())
): boolean {
  if (preset === 'ALL') return true;
  if (!dateInput) return false;
  const ymd = getISTDateString(dateInput);
  if (!ymd) return false;
  const { from, to } = getDateRangeBounds(preset, todayIST);
  if (from && ymd < from) return false;
  if (to && ymd > to) return false;
  return true;
}

export function formatCompactINR(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 10000000) return `₹${(value / 10000000).toFixed(abs >= 100000000 ? 0 : 1)}Cr`;
  if (abs >= 100000) return `₹${(value / 100000).toFixed(abs >= 1000000 ? 0 : 1)}L`;
  if (abs >= 1000) return `₹${(value / 1000).toFixed(abs >= 10000 ? 0 : 1)}K`;
  return `₹${Math.round(value)}`;
}

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '""';
  const str = String(value);
  return `"${str.replace(/"/g, '""')}"`;
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): void {
  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
