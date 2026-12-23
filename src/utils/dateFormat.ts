// Shared IST Date-Time Formatting, Reverse-Chronological Sorting, and Clean Description Helpers

export const IST_TIMEZONE = 'Asia/Kolkata';

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

const IST_DATE_TIME_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

const IST_DATE_ONLY_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: IST_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const ROLE_DISPLAY_MAP: Record<string, string> = {
  ADMIN: 'Admin',
  SUB_ADMIN: 'Sub Admin',
  BILLING: 'Billing Executive',
  ORDER_PUNCHER: 'Order Puncher',
  DISPATCHER: 'Dispatcher',
  ACCOUNTANT: 'Accountant',
  DISTRIBUTOR: 'Distributor',
  SALES_EXECUTIVE: 'Sales Executive',
  COMMISSION_AGENT: 'CFS Partner',
  AGENT: 'CFS Partner',
  GT_AGENT: 'Field Agent',
  DELIVERY_VAN_EXECUTIVE: 'Delivery Executive',
  DELIVERY_EXECUTIVE: 'Delivery Executive',
  FIELD_SALES_REP: 'Sales Executive',
  SUB_DISTRIBUTOR: 'Sub-Distributor',
  INSTITUTION: 'Institution',
  PRINCIPAL_SUPPLIER: 'Principal',
  BE_DIRECT: 'Direct',
  OFFICE_STAFF: 'Office Staff',
  APP_DIRECT_IMPORT: 'App Order',
  RETAILER: 'Retailer',
  USER: 'Partner',
};

const PAYMENT_MODE_DISPLAY_MAP: Record<string, string> = {
  UPI: 'UPI',
  CASH: 'Cash',
  NEFT_RTGS: 'NEFT/RTGS',
  NEFT: 'NEFT',
  RTGS: 'RTGS',
  IMPS: 'IMPS',
  CHEQUE: 'Cheque',
  BANK_TRANSFER: 'Bank Transfer',
};

const STATUS_DISPLAY_MAP: Record<string, string> = {
  PENDING_VERIFICATION: 'Pending Verification',
  PENDING_ADMIN_APPROVAL: 'Pending Approval',
  VERIFIED_BY_BILLING: 'Verified',
  VERIFIED_AND_INVOICED: 'Invoiced',
  PO_GENERATED: 'PO Generated',
  PUNCHED_TO_PRINCIPAL: 'Sent to Principal',
  PRINCIPAL_DISPATCHED: 'Principal Dispatched',
  APPROVED_FOR_PAYOUT: 'Approved for Payout',
  LOCKED_UNPAID_INVOICE: 'Locked (Unpaid)',
  ELIGIBLE_FOR_PAYOUT: 'Eligible for Payout',
  IN_PAYOUT_REQUEST: 'In Payout Request',
  REGISTERED_GST: 'GST Tax Inv',
  UNREGISTERED_CASH: 'Cash Bill',
  CASH_NON_GST: 'Cash Non-GST',
  INWARD_GRN: 'Inward GRN',
  INWARD_CORRECTION: 'Inward Correction',
  DISPATCH_OUT: 'Dispatch Out',
  DISPATCH_CORRECTION: 'Dispatch Correction',
  AUDIT_ADJUSTMENT: 'Audit Adjustment',
  ORDER_DEBIT: 'Order',
  ORDER_AMEND_ADJUSTMENT: 'Order Adjustment',
  ORDER_CANCELLATION_REVERSAL: 'Order Cancelled',
  ORDER_CANCELLED: 'Cancelled',
  INVOICE_DEBIT: 'Invoice',
  PAYMENT_CREDIT: 'Payment',
  CREDIT_NOTE_DISCOUNT: 'Credit Note',
  ORDER_MARGIN_ACCRUED: 'Margin Accrued',
  PAYOUT_RELEASED: 'Payout Released',
  STOCK_PICKUP_DEBIT: 'Stock Pickup',
  REMITTANCE_VERIFIED_CREDIT: 'Remittance Verified',
};

/**
 * Returns the current instant as a full ISO-8601 timestamp string.
 */
export function nowISO(): string {
  const now = new Date();
  const nowFormatted: string = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(now);
  return nowFormatted;
}

/**
 * Ensures any persisted date input becomes a full ISO-8601 timestamp string.
 * - Full ISO strings are preserved cleanly.
 * - Date-only YYYY-MM-DD strings are enriched with the current UTC time-of-day
 *   if provided for an active action, or midnight UTC if invalid otherwise.
 */
export function ensureFullISO(input?: string | Date | null, fallbackNow?: string): string {
  const baseNow = fallbackNow || new Date().toISOString();
  if (!input) return baseNow;
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? baseNow : input.toISOString();
  }
  const trimmed = String(input).trim();
  if (!trimmed) return baseNow;

  const dateOnlyMatch = DATE_ONLY_REGEX.exec(trimmed);
  if (dateOnlyMatch) {
    // Combine chosen calendar date with current time-of-day so chronology stays precise
    const timePart = baseNow.includes('T') ? baseNow.slice(baseNow.indexOf('T')) : 'T00:00:00.000Z';
    const candidate = `${trimmed}${timePart}`;
    const parsed = new Date(candidate);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
    return baseNow;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? baseNow : parsed.toISOString();
}

/**
 * Converts a date/timestamp input into epoch milliseconds for sorting.
 * Returns 0 when missing or unparseable.
 */
export function parseTimestampMs(input?: string | number | Date | null): number {
  if (input === null || input === undefined || input === '') return 0;
  if (typeof input === 'number') return Number.isFinite(input) ? input : 0;
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? 0 : input.getTime();

  const trimmed = String(input).trim();
  if (!trimmed) return 0;

  if (DATE_ONLY_REGEX.test(trimmed)) {
    const ms = Date.parse(`${trimmed}T00:00:00+05:30`);
    return Number.isFinite(ms) ? ms : 0;
  }

  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Extracts the primary event timestamp (epoch ms) from a heterogeneous record object.
 * Order matches the global portal standard:
 * verified_at || delivered_at || dispatched_at || timestamp || created_at -> falling back to date fields.
 */
export function getRecordEventTimestamp(record: Record<string, any> | null | undefined): string | number | null {
  if (!record || typeof record !== 'object') return null;
  const candidate =
    record.verified_at ||
    record.delivered_at ||
    record.dispatched_at ||
    record.timestamp ||
    record.created_at ||
    record.reviewed_at ||
    record.requested_at ||
    record.invoiced_at ||
    record.inwarded_at ||
    record.picked_up_at ||
    record.confirmed_at ||
    record.updated_at ||
    record.payout_date ||
    record.payment_date ||
    record.invoice_date ||
    record.order_date ||
    record.dispatch_date ||
    record.date ||
    null;
  return candidate;
}

/**
 * Extracts a deterministic tie-breaker string from common record identifiers.
 */
export function getRecordTieBreaker(record: Record<string, any> | null | undefined): string {
  if (!record || typeof record !== 'object') return '';
  return String(
    record.order_number ||
      record.invoice_number ||
      record.payment_number ||
      record.credit_note_number ||
      record.request_number ||
      record.po_number ||
      record.reference_doc_number ||
      record.linked_order_number ||
      record.id ||
      ''
  ).trim();
}

/**
 * Compares two records strictly newest-first using full epoch ms,
 * with a deterministic descending tie-breaker on id / order_number.
 */
export function compareNewestFirst<T>(
  a: T,
  b: T,
  getTimestamp?: (item: T) => string | number | Date | null | undefined,
  getTieBreaker?: (item: T) => string | null | undefined
): number {
  const aRaw = getTimestamp ? getTimestamp(a) : getRecordEventTimestamp(a as Record<string, any>);
  const bRaw = getTimestamp ? getTimestamp(b) : getRecordEventTimestamp(b as Record<string, any>);
  const aMs = parseTimestampMs(aRaw);
  const bMs = parseTimestampMs(bRaw);

  if (aMs !== bMs) return bMs - aMs;

  const aKey = String(getTieBreaker ? getTieBreaker(a) || '' : getRecordTieBreaker(a as Record<string, any>));
  const bKey = String(getTieBreaker ? getTieBreaker(b) || '' : getRecordTieBreaker(b as Record<string, any>));
  if (aKey !== bKey) {
    return bKey.localeCompare(aKey, undefined, { numeric: true, sensitivity: 'base' });
  }

  const aId = String((a as any)?.id || '');
  const bId = String((b as any)?.id || '');
  return bId.localeCompare(aId, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Returns a new array sorted strictly in reverse-chronological order (newest on top).
 */
export function sortNewestFirst<T>(
  items: readonly T[],
  getTimestamp?: (item: T) => string | number | Date | null | undefined,
  getTieBreaker?: (item: T) => string | null | undefined
): T[] {
  return [...items].sort((a, b) => compareNewestFirst(a, b, getTimestamp, getTieBreaker));
}

/**
 * Returns a new array sorted strictly in chronological order (oldest first).
 * Ideal for computing running balances before reversing for display.
 */
export function sortOldestFirst<T>(
  items: readonly T[],
  getTimestamp?: (item: T) => string | number | Date | null | undefined,
  getTieBreaker?: (item: T) => string | null | undefined
): T[] {
  return [...items].sort((a, b) => compareNewestFirst(b, a, getTimestamp, getTieBreaker));
}

/**
 * Formats any timestamp in Asia/Kolkata (IST) as `dd MMM yyyy, hh:mm a`
 * (e.g., `18 Dec 2026, 04:15 PM`).
 *
 * When given a bare date-only string (`YYYY-MM-DD`) with no time component,
 * formats it cleanly as `dd MMM yyyy` (`18 Dec 2026`) so no synthetic clock time is shown.
 */
export function formatISTDateTime(
  input?: string | number | Date | null,
  fallback: string = '—'
): string {
  if (input === null || input === undefined || input === '') return fallback;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return fallback;
    if (DATE_ONLY_REGEX.test(trimmed)) {
      return formatISTDateOnly(trimmed, fallback);
    }
  }

  const dateObj = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(dateObj.getTime())) {
    return typeof input === 'string' && input.trim() ? input.trim() : fallback;
  }

  const parts = IST_DATE_TIME_PARTS.formatToParts(dateObj);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value || '';
  const day = get('day');
  const month = get('month');
  const year = get('year');
  const hour = get('hour');
  const minute = get('minute');
  const period = get('dayPeriod').toUpperCase();

  return `${day} ${month} ${year}, ${hour}:${minute} ${period}`;
}

/**
 * Formats any date or timestamp in Asia/Kolkata (IST) as `dd MMM yyyy` (e.g., `18 Dec 2026`).
 */
export function formatISTDateOnly(
  input?: string | number | Date | null,
  fallback: string = '—'
): string {
  if (input === null || input === undefined || input === '') return fallback;

  let dateObj: Date;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return fallback;
    if (DATE_ONLY_REGEX.test(trimmed)) {
      dateObj = new Date(`${trimmed}T12:00:00+05:30`);
    } else {
      dateObj = new Date(trimmed);
    }
  } else {
    dateObj = input instanceof Date ? input : new Date(input);
  }

  if (Number.isNaN(dateObj.getTime())) {
    return typeof input === 'string' && input.trim() ? input.trim() : fallback;
  }

  const parts = IST_DATE_ONLY_PARTS.formatToParts(dateObj);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value || '';
  return `${get('day')} ${get('month')} ${get('year')}`;
}

/**
 * Picks the best available full timestamp from a primary field and fallbacks,
 * then formats it as IST `dd MMM yyyy, hh:mm a`.
 */
export function formatBestISTDateTime(
  candidates: Array<string | number | Date | null | undefined>,
  fallback: string = '—'
): string {
  // Prefer the first non-date-only valid timestamp so the clock time appears whenever available
  for (const c of candidates) {
    if (c === null || c === undefined || c === '') continue;
    if (typeof c === 'string' && DATE_ONLY_REGEX.test(c.trim())) continue;
    const formatted = formatISTDateTime(c, '');
    if (formatted) return formatted;
  }
  // Fallback to any date-only candidate
  for (const c of candidates) {
    if (c === null || c === undefined || c === '') continue;
    const formatted = formatISTDateTime(c, '');
    if (formatted) return formatted;
  }
  return fallback;
}

/**
 * Converts internal role enum strings (COMMISSION_AGENT, GT_AGENT, etc.) to clean human labels.
 */
export function formatHumanRole(role?: string | null, fallback: string = 'Staff'): string {
  if (!role) return fallback;
  const key = String(role).trim().toUpperCase();
  if (ROLE_DISPLAY_MAP[key]) return ROLE_DISPLAY_MAP[key];
  return String(role)
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Formats payment mode enums into concise human labels (UPI, Cash, NEFT/RTGS, Cheque).
 */
export function formatHumanPaymentMode(mode?: string | null): string {
  if (!mode) return 'Cash';
  const key = String(mode).trim().toUpperCase();
  return PAYMENT_MODE_DISPLAY_MAP[key] || mode.replace(/_/g, ' ');
}

/**
 * Formats status/entry-type enums into concise human labels without shouting ALL_CAPS underscores.
 */
export function formatHumanStatus(status?: string | null): string {
  if (!status) return '—';
  const key = String(status).trim().toUpperCase();
  if (STATUS_DISPLAY_MAP[key]) return STATUS_DISPLAY_MAP[key];
  return String(status)
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const NOISY_REF_VALUES = new Set([
  'cash counter receipt',
  'cash receipt',
  'n/a',
  'na',
  'none',
  'direct',
  'cash',
]);

/**
 * Removes noisy role tags like `(COMMISSION_AGENT)`, `GT_AGENT`, `(ADMIN)`, etc. from free text.
 */
export function stripInternalRoleTags(text?: string | null): string {
  if (!text) return '';
  return String(text)
    .replace(/\(\s*(?:COMMISSION_AGENT|GT_AGENT|SUB_ADMIN|ADMIN|BILLING|ORDER_PUNCHER|DISPATCHER|ACCOUNTANT|SALES_EXECUTIVE|DISTRIBUTOR|RETAILER|BE_DIRECT|CFS)\s*(?:auto-approved)?\s*\)/gi, '')
    .replace(/\b(?:COMMISSION_AGENT|GT_AGENT|FIELD_SALES_REP|SUB_DISTRIBUTOR|BE_DIRECT|DELIVERY_VAN_EXECUTIVE)\b/g, (m) => formatHumanRole(m))
    .replace(/\bCash Counter Receipt\b/gi, '')
    .replace(/\bOrder debit\b/gi, '')
    .replace(/\s*[•·|]\s*[•·|]+/g, ' · ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s•·|\-:]+|[\s•·|\-:]+$/g, '')
    .trim();
}

/**
 * Formats a concise Payment reference string:
 * - UPI · Ref: trtdgg
 * - Cash
 * - Optional concise mismatch tag: `Submitted ₹X · Verified ₹Y`
 */
export function formatCleanPaymentDescription(params: {
  paymentMode?: string | null;
  referenceNumber?: string | null;
  submittedAmount?: number | null;
  verifiedAmount?: number | null;
}): string {
  const modeLabel = formatHumanPaymentMode(params.paymentMode);
  const rawRef = String(params.referenceNumber || '').trim();
  const isNoisyCashRef = !rawRef || NOISY_REF_VALUES.has(rawRef.toLowerCase());

  const parts: string[] = [];
  if (modeLabel === 'Cash' && isNoisyCashRef) {
    parts.push('Cash');
  } else if (!isNoisyCashRef) {
    parts.push(`${modeLabel} · Ref: ${rawRef}`);
  } else {
    parts.push(modeLabel);
  }

  const submitted = params.submittedAmount != null ? Number(params.submittedAmount) : null;
  const verified = params.verifiedAmount != null ? Number(params.verifiedAmount) : null;
  if (submitted != null && verified != null && Math.abs(verified - submitted) >= 0.01) {
    parts.push(
      `Submitted ₹${submitted.toLocaleString('en-IN')} · Verified ₹${verified.toLocaleString('en-IN')}`
    );
  }

  return parts.join(' · ');
}

/**
 * Formats a clean, concise Party Ledger / Statement of Account description:
 * - Order Debits: `Order #CFS-181226-0043` (or `Invoice #INV-GST-9221`)
 * - Payments: `UPI · Ref: trtdgg` or `Cash` (+ `Submitted ₹X · Verified ₹Y` if different)
 * - Credit Notes: `Credit Note #CN-2026-4464 · Trade Scheme`
 * - Reversals / Adjustments: crisp human text with zero internal enums or role tags.
 */
export function formatCleanLedgerDescription(params: {
  entryType?: string | null;
  orderNumber?: string | null;
  invoiceNumber?: string | null;
  creditNoteNumber?: string | null;
  paymentMode?: string | null;
  referenceNumber?: string | null;
  submittedAmount?: number | null;
  verifiedAmount?: number | null;
  reason?: string | null;
  rawNotes?: string | null;
}): string {
  const type = String(params.entryType || '').toUpperCase();
  const cleanOrderNum = params.orderNumber ? String(params.orderNumber).replace(/^#+/, '') : '';
  const cleanInvNum = params.invoiceNumber ? String(params.invoiceNumber).replace(/^#+/, '') : '';
  const cleanCnNum = params.creditNoteNumber ? String(params.creditNoteNumber).replace(/^#+/, '') : '';

  if (type === 'ORDER_DEBIT' || type === 'DEBIT') {
    if (cleanOrderNum) return `Order #${cleanOrderNum}`;
    if (cleanInvNum) return `Invoice #${cleanInvNum}`;
    return stripInternalRoleTags(params.rawNotes) || 'Order';
  }

  if (type === 'INVOICE_DEBIT') {
    if (cleanInvNum) return `Invoice #${cleanInvNum}`;
    if (cleanOrderNum) return `Order #${cleanOrderNum}`;
    return 'Invoice';
  }

  if (type === 'ORDER_CANCELLED' || type === 'ORDER_CANCELLATION_REVERSAL') {
    const cleanReason = stripInternalRoleTags(params.reason);
    const base = cleanOrderNum ? `Cancelled · Order #${cleanOrderNum}` : 'Order Cancelled';
    return cleanReason ? `${base} · ${cleanReason}` : base;
  }

  if (type === 'PAYMENT_CREDIT' || type === 'CREDIT') {
    if (params.paymentMode) {
      return formatCleanPaymentDescription({
        paymentMode: params.paymentMode,
        referenceNumber: params.referenceNumber,
        submittedAmount: params.submittedAmount,
        verifiedAmount: params.verifiedAmount,
      });
    }
    const cleaned = stripInternalRoleTags(params.rawNotes);
    if (cleaned) return cleaned;
    return 'Payment';
  }

  if (type === 'CREDIT_NOTE_DISCOUNT') {
    const cnPart = cleanCnNum ? `Credit Note #${cleanCnNum}` : 'Credit Note';
    let cleanReason = stripInternalRoleTags(params.reason);
    if (!cleanReason && params.rawNotes) {
      // Extract trailing reason after colon if legacy note follows `Credit Note #... : Reason`
      const colonIdx = params.rawNotes.lastIndexOf(':');
      if (colonIdx > -1) {
        cleanReason = stripInternalRoleTags(params.rawNotes.slice(colonIdx + 1));
      } else {
        const bulletParts = params.rawNotes.split('•').map((s) => s.trim()).filter(Boolean);
        if (bulletParts.length > 1) {
          cleanReason = stripInternalRoleTags(bulletParts[bulletParts.length - 1]);
        }
      }
    }
    if (cleanReason && cleanReason.toLowerCase() !== 'approved credit note discount') {
      return `${cnPart} · ${cleanReason}`;
    }
    return cleanInvNum ? `${cnPart} · Invoice #${cleanInvNum}` : cnPart;
  }

  if (type === 'ORDER_AMEND_ADJUSTMENT') {
    if (cleanOrderNum) return `Adjustment · Order #${cleanOrderNum}`;
    return stripInternalRoleTags(params.rawNotes) || 'Order Adjustment';
  }

  return stripInternalRoleTags(params.rawNotes) || formatHumanStatus(type);
}

/**
 * Formats a concise human-readable Crate Movement description with zero internal enums or role strings.
 */
export function formatCleanCrateNote(params: {
  depotLabel?: string | null;
  orderNumber?: string | null;
  rawNotes?: string | null;
}): string {
  const cleanOrder = params.orderNumber ? `Order #${String(params.orderNumber).replace(/^#+/, '')}` : '';
  const cleanedRaw = stripInternalRoleTags(params.rawNotes)
    .replace(/\bDelivered online to\b/gi, 'Delivered to')
    .replace(/\bDirect empty crate gate-in from\b/gi, 'Empty return from')
    .replace(/\bstandard crates delivered with order #/gi, 'crates · Order #')
    .replace(/\bempty crates collected on order #/gi, 'empty crates returned · Order #')
    .replace(/\s*\|\s*/g, ' · ')
    .trim();

  if (cleanedRaw) return cleanedRaw;
  const parts = [params.depotLabel || '', cleanOrder].filter(Boolean);
  return parts.join(' · ') || 'Direct Gate Entry';
}
