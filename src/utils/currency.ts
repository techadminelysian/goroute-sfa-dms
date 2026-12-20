/**
 * Shared Indian Rupee (INR) currency formatting utility.
 * Always displays clean 2-decimal en-IN grouping (e.g., ₹41,655.19) and normalizes -0 / NaN to ₹0.00.
 */
const INR_NUMBER_FORMATTER = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export interface FormatINROptions {
  /** Prefix with the ₹ symbol. Defaults to true. */
  showSymbol?: boolean;
  /** Prefix positive non-zero values with '+'. Defaults to false. */
  showPlus?: boolean;
}

export function formatINR(
  value: number | string | null | undefined,
  options: FormatINROptions = {}
): string {
  const { showSymbol = true, showPlus = false } = options;
  const parsed = typeof value === 'string' ? Number(value) : value;
  const numeric = typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : 0;
  // Normalize -0 or values that round to 0.00 to positive zero so we never show "-₹0.00"
  const rounded = Math.round(numeric * 100) / 100;
  const safe = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  const isNegative = safe < 0;
  const formatted = INR_NUMBER_FORMATTER.format(Math.abs(safe));
  const symbol = showSymbol ? '₹' : '';

  if (isNegative) return `-${symbol}${formatted}`;
  if (showPlus && safe > 0) return `+${symbol}${formatted}`;
  return `${symbol}${formatted}`;
}

/**
 * Formats integer/unit counts without misleading "+0" or "-0" signs.
 */
export function formatSignedUnits(
  value: number | null | undefined,
  sign: '+' | '-',
  unitLabel = 'units'
): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
  if (safe === 0) return `0 ${unitLabel}`;
  return `${sign}${safe.toLocaleString('en-IN')} ${unitLabel}`;
}
