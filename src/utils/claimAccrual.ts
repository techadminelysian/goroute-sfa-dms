import {
  SalesInvoice,
  SKU,
  SKUMaster,
  TradeScheme,
  ClaimsLedgerEntry,
  ClaimAccrualResult,
  AccruedLineItemResult,
  Claim,
  ClaimFormulaMode,
  Invoice,
  Order,
} from '../types';
import { INITIAL_TRADE_SCHEMES } from '../data/tradeSchemes';

/**
 * In-memory / fallback store for SKU Master, Trade Schemes, and Claims Ledger
 * Allows the claim engine to work seamlessly across both client-side state and backend services.
 */
let inMemorySKUMaster: Map<string, SKUMaster> = new Map();
let inMemoryTradeSchemes: Map<string, TradeScheme> = new Map(
  INITIAL_TRADE_SCHEMES.map((s) => [s.schemeId, s])
);
let inMemoryClaimsLedger: Map<string, ClaimsLedgerEntry> = new Map();

export interface ClaimSkuPricingInput {
  pts?: number;
  ptr?: number;
  landing_price?: number;
  selling_price?: number;
  backend_margin_rate?: number;
  backendMarginRate?: number;
  backend_margin_per_unit?: number;
  backendMarginPerUnit?: number;
  claim_formula_mode?: ClaimFormulaMode;
  claimFormulaMode?: ClaimFormulaMode;
}

const round2 = (value: number): number => Math.round((Number(value) || 0) * 100) / 100;

/**
 * Helper to seed or update the SKU master store for testing / runtime
 */
export function registerSKUMaster(skus: (SKUMaster | SKU)[]): void {
  for (const sku of skus) {
    const skuId = (sku as SKUMaster).skuId || (sku as SKU).id;
    const pts = Number((sku as SKUMaster).pts ?? (sku as SKU).landing_price ?? 0);
    const ptr = Number((sku as SKUMaster).ptr ?? (sku as SKU).selling_price ?? 0);
    const backendMarginRate = (sku as SKUMaster).backendMarginRate ?? (sku as SKU).backend_margin_rate;
    const backendMarginPerUnit = (sku as SKUMaster).backendMarginPerUnit ?? (sku as SKU).backend_margin_per_unit;
    const claimFormulaMode = (sku as SKUMaster).claimFormulaMode ?? (sku as SKU).claim_formula_mode;
    const isClaimEligible = Boolean((sku as SKUMaster).isClaimEligible ?? (sku as SKU).is_claim_eligible ?? false);
    const claimSchemeId = (sku as SKUMaster).claimSchemeId ?? (sku as SKU).claim_scheme_id ?? null;

    inMemorySKUMaster.set(skuId, {
      skuId,
      productName: (sku as SKUMaster).productName || (sku as SKU).name || 'Unknown SKU',
      pts,
      ptr,
      ...(backendMarginRate !== undefined ? { backendMarginRate } : {}),
      ...(backendMarginPerUnit !== undefined ? { backendMarginPerUnit } : {}),
      ...(claimFormulaMode !== undefined ? { claimFormulaMode } : {}),
      isClaimEligible,
      claimSchemeId,
      effectiveFrom: (sku as SKUMaster).effectiveFrom || (sku as SKU).effective_from || new Date().toISOString(),
      effectiveTo: (sku as SKUMaster).effectiveTo ?? (sku as SKU).effective_to ?? null,
    });
  }
}

/**
 * Helper to seed or update trade schemes in the engine
 */
export function registerTradeSchemes(schemes: TradeScheme[]): void {
  for (const scheme of schemes) {
    inMemoryTradeSchemes.set(scheme.schemeId, scheme);
  }
}

/**
 * Helper to retrieve all active claims ledger entries
 */
export function getClaimsLedgerEntries(): ClaimsLedgerEntry[] {
  return Array.from(inMemoryClaimsLedger.values());
}

/**
 * 1. Fetches an SKU Master record by its unique ID
 */
export async function fetchSKUMaster(skuId: string): Promise<SKUMaster | null> {
  return inMemorySKUMaster.get(skuId) || null;
}

/**
 * 2. Fetches a Trade Scheme configuration by its unique ID
 */
export async function fetchTradeScheme(schemeId: string): Promise<TradeScheme | null> {
  return inMemoryTradeSchemes.get(schemeId) || null;
}

/**
 * Determines the billing period date range (e.g. Month-start to Month-end) for the given invoice date
 */
export function getPeriodDateRange(invoiceDateStr: string): { periodStart: string; periodEnd: string } {
  const date = new Date(invoiceDateStr);
  if (isNaN(date.getTime())) {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    return {
      periodStart: new Date(Date.UTC(year, month, 1)).toISOString().split('T')[0],
      periodEnd: new Date(Date.UTC(year, month + 1, 0)).toISOString().split('T')[0],
    };
  }

  const year = date.getFullYear();
  const month = date.getMonth(); // 0-indexed

  const firstDay = new Date(Date.UTC(year, month, 1));
  const lastDay = new Date(Date.UTC(year, month + 1, 0));

  return {
    periodStart: firstDay.toISOString().split('T')[0],
    periodEnd: lastDay.toISOString().split('T')[0],
  };
}

/**
 * Calculates the expected claim per unit for an SKU based on trade scheme type and calculation logic.
 *
 * Formula:
 * - PRICE_DIFF: (pts - ptr)
 * - TRADE_DISCOUNT: (pts - ptr) + (tradeDiscountFlat || (pts * tradeDiscountPercent / 100))
 * - QPS: (pts - ptr) + quantityBonus
 * - FOC: (pts - ptr) + freeGoodsValue, where freeGoodsValue = (freeQuantity * pts) / buyQuantity
 *
 * Validation:
 * - Throws Error if scheme status is not 'ACTIVE'
 * - Throws Error if scheme validity dates are invalid or referenceDate is out of bounds
 * - Throws Error if SKU PTS or PTR are negative or invalid numbers
 *
 * @param sku The SKU or SKUMaster containing pts and ptr rates
 * @param scheme The TradeScheme configuration
 * @param referenceDate Optional date to check validity against (defaults to current date)
 * @returns number Expected claim per unit in currency
 *
 * --- UNIT TEST EXAMPLES ---
 *
 * Example 1 (PRICE_DIFF Scheme):
 * ```typescript
 * const sku = { pts: 110, ptr: 105 };
 * const scheme = {
 *   schemeId: 'SCH-01',
 *   schemeName: 'Price Subsidy',
 *   companyId: 'COMP-1',
 *   schemeType: 'PRICE_DIFF',
 *   status: 'ACTIVE',
 *   validFrom: '2026-01-01',
 *   validTo: '2026-12-31',
 *   calculationLogic: {}
 * };
 * const claim = calculateExpectedClaimPerUnit(sku, scheme);
 * // Expected Output: (110 - 105) = 5
 * ```
 *
 * Example 2 (TRADE_DISCOUNT with flat amount):
 * ```typescript
 * const sku = { pts: 100, ptr: 100 };
 * const scheme = {
 *   schemeId: 'SCH-02',
 *   schemeName: 'Flat Trade Off',
 *   companyId: 'COMP-1',
 *   schemeType: 'TRADE_DISCOUNT',
 *   status: 'ACTIVE',
 *   validFrom: '2026-01-01',
 *   validTo: '2026-12-31',
 *   calculationLogic: { tradeDiscountFlat: 10 }
 * };
 * const claim = calculateExpectedClaimPerUnit(sku, scheme);
 * // Expected Output: (100 - 100) + 10 = 10
 * ```
 *
 * Example 3 (TRADE_DISCOUNT with percentage):
 * ```typescript
 * const sku = { pts: 200, ptr: 190 };
 * const scheme = {
 *   schemeId: 'SCH-03',
 *   schemeName: '5% Trade Incentive',
 *   companyId: 'COMP-1',
 *   schemeType: 'TRADE_DISCOUNT',
 *   status: 'ACTIVE',
 *   validFrom: '2026-01-01',
 *   validTo: '2026-12-31',
 *   calculationLogic: { tradeDiscountPercent: 5 }
 * };
 * const claim = calculateExpectedClaimPerUnit(sku, scheme);
 * // Expected Output: (200 - 190) + (200 * 5 / 100) = 10 + 10 = 20
 * ```
 *
 * Example 4 (QPS with Quantity Bonus):
 * ```typescript
 * const sku = { pts: 150, ptr: 150 };
 * const scheme = {
 *   schemeId: 'SCH-04',
 *   schemeName: 'Bulk Volume QPS',
 *   companyId: 'COMP-1',
 *   schemeType: 'QPS',
 *   status: 'ACTIVE',
 *   validFrom: '2026-01-01',
 *   validTo: '2026-12-31',
 *   calculationLogic: { quantityBonus: 8 }
 * };
 * const claim = calculateExpectedClaimPerUnit(sku, scheme);
 * // Expected Output: (150 - 150) + 8 = 8
 * ```
 *
 * Example 5 (FOC - Buy 10 Get 1 Free):
 * ```typescript
 * const sku = { pts: 100, ptr: 100 };
 * const scheme = {
 *   schemeId: 'SCH-05',
 *   schemeName: 'Buy 10 Get 1 Free',
 *   companyId: 'COMP-1',
 *   schemeType: 'FOC',
 *   status: 'ACTIVE',
 *   validFrom: '2026-01-01',
 *   validTo: '2026-12-31',
 *   calculationLogic: { buyQuantity: 10, freeQuantity: 1 }
 * };
 * const claim = calculateExpectedClaimPerUnit(sku, scheme);
 * // Expected Output: (100 - 100) + (1 * 100 / 10) = 0 + 10 = 10
 * ```
 *
 * Example 6 (Validation Failure - Inactive Scheme):
 * ```typescript
 * const sku = { pts: 100, ptr: 90 };
 * const scheme = { ...scheme, status: 'INACTIVE' };
 * // calculateExpectedClaimPerUnit(sku, scheme) throws Error("Trade scheme 'SCH-01' is INACTIVE.")
 * ```
 */
export function resolveClaimFormulaMode(
  sku: ClaimSkuPricingInput,
  hasScheme: boolean
): ClaimFormulaMode {
  const explicitMode = sku.claim_formula_mode ?? sku.claimFormulaMode;
  if (explicitMode) return explicitMode;

  const backendMarginRate = sku.backend_margin_rate ?? sku.backendMarginRate;
  if (backendMarginRate !== undefined && backendMarginRate !== null && Number.isFinite(Number(backendMarginRate)) && Number(backendMarginRate) > 0) {
    return 'SELLING_MINUS_BACKEND_RATE';
  }

  const backendMarginPerUnit = sku.backend_margin_per_unit ?? sku.backendMarginPerUnit;
  if (backendMarginPerUnit !== undefined && backendMarginPerUnit !== null && Number.isFinite(Number(backendMarginPerUnit)) && Number(backendMarginPerUnit) > 0) {
    return 'FIXED_BACKEND_MARGIN';
  }

  const landingPrice = Number(sku.landing_price ?? sku.pts ?? 0);
  const sellingPrice = Number(sku.selling_price ?? sku.ptr ?? 0);
  if (sellingPrice < landingPrice) {
    return 'BELOW_LANDING';
  }

  if (hasScheme) {
    return 'SCHEME_ONLY';
  }

  return 'BELOW_LANDING';
}

function computeBaseClaimComponent(sku: ClaimSkuPricingInput, hasScheme: boolean): {
  formulaMode: ClaimFormulaMode;
  landingPrice: number;
  sellingPrice: number;
  backendMarginRate: number | null;
  backendMarginPerUnit: number | null;
  baseClaim: number;
} {
  const landingPrice = Number(sku.landing_price ?? sku.pts ?? 0);
  const sellingPrice = Number(sku.selling_price ?? sku.ptr ?? 0);
  const rawBackendRate = sku.backend_margin_rate ?? sku.backendMarginRate;
  const backendMarginRate =
    rawBackendRate !== undefined && rawBackendRate !== null && rawBackendRate !== ('' as unknown as number) && Number.isFinite(Number(rawBackendRate))
      ? Number(rawBackendRate)
      : null;
  const rawBackendPerUnit = sku.backend_margin_per_unit ?? sku.backendMarginPerUnit;
  const backendMarginPerUnit =
    rawBackendPerUnit !== undefined && rawBackendPerUnit !== null && rawBackendPerUnit !== ('' as unknown as number) && Number.isFinite(Number(rawBackendPerUnit))
      ? Number(rawBackendPerUnit)
      : null;

  if (isNaN(landingPrice) || landingPrice < 0) {
    throw new Error(`Invalid SKU landing price / PTS: '${landingPrice}'. Value must be a non-negative number.`);
  }
  if (isNaN(sellingPrice) || sellingPrice < 0) {
    throw new Error(`Invalid SKU selling price / PTR: '${sellingPrice}'. Value must be a non-negative number.`);
  }

  const formulaMode = resolveClaimFormulaMode(sku, hasScheme);
  let baseClaim = 0;

  switch (formulaMode) {
    case 'SELLING_MINUS_BACKEND_RATE':
      baseClaim = backendMarginRate !== null && backendMarginRate >= 0
        ? Math.max(0, sellingPrice - backendMarginRate)
        : 0;
      break;
    case 'BELOW_LANDING':
      baseClaim = Math.max(0, landingPrice - sellingPrice);
      break;
    case 'FIXED_BACKEND_MARGIN':
      baseClaim = backendMarginPerUnit !== null ? Math.max(0, backendMarginPerUnit) : 0;
      break;
    case 'SCHEME_ONLY':
      baseClaim = 0;
      break;
  }

  return {
    formulaMode,
    landingPrice,
    sellingPrice,
    backendMarginRate,
    backendMarginPerUnit,
    baseClaim: round2(baseClaim),
  };
}

function computeSchemeBonusComponent(
  scheme: TradeScheme | null | undefined,
  landingPrice: number,
  referenceDate?: string | Date
): number {
  if (!scheme) return 0;

  if (scheme.status !== 'ACTIVE') {
    throw new Error(
      `Trade scheme '${scheme.schemeName || scheme.schemeId}' is INACTIVE. Claims cannot be calculated for inactive schemes.`
    );
  }

  if (!scheme.validFrom || !scheme.validTo) {
    throw new Error(`Trade scheme '${scheme.schemeId}' missing validFrom or validTo date range.`);
  }

  const validFromTime = new Date(scheme.validFrom).getTime();
  const validToTime = new Date(scheme.validTo).getTime();

  if (isNaN(validFromTime) || isNaN(validToTime)) {
    throw new Error(`Trade scheme '${scheme.schemeId}' contains invalid date format in validity range.`);
  }

  if (validToTime < validFromTime) {
    throw new Error(
      `Trade scheme '${scheme.schemeId}' date range is invalid: validTo (${scheme.validTo}) is earlier than validFrom (${scheme.validFrom}).`
    );
  }

  if (referenceDate) {
    const refTime = typeof referenceDate === 'string' ? new Date(referenceDate).getTime() : referenceDate.getTime();
    if (!isNaN(refTime)) {
      const startOfDay = new Date(scheme.validFrom).setHours(0, 0, 0, 0);
      const endOfDay = new Date(scheme.validTo).setHours(23, 59, 59, 999);
      if (refTime < startOfDay || refTime > endOfDay) {
        throw new Error(
          `Reference date (${new Date(refTime).toISOString().split('T')[0]}) is outside the trade scheme validity window [${scheme.validFrom} to ${scheme.validTo}].`
        );
      }
    }
  }

  const logic = scheme.calculationLogic || {};
  let schemeBonus = 0;

  switch (scheme.schemeType) {
    case 'PRICE_DIFF':
      schemeBonus = Math.max(0, Number(logic.priceDifferenceMargin || 0));
      break;
    case 'TRADE_DISCOUNT':
      if (logic.tradeDiscountFlat !== undefined && logic.tradeDiscountFlat !== null && Number(logic.tradeDiscountFlat) > 0) {
        schemeBonus = Number(logic.tradeDiscountFlat);
      } else if (logic.tradeDiscountPercent !== undefined && logic.tradeDiscountPercent !== null) {
        const percent = Math.max(0, Number(logic.tradeDiscountPercent));
        schemeBonus = (landingPrice * percent) / 100;
      }
      break;
    case 'QPS':
      schemeBonus = Math.max(0, Number(logic.quantityBonus ?? logic.tradeDiscountFlat ?? logic.priceDifferenceMargin ?? 0));
      break;
    case 'FOC': {
      const buyQty = Number(logic.buyQuantity || 0);
      const freeQty = Number(logic.freeQuantity || 0);
      if (buyQty > 0 && freeQty > 0) {
        schemeBonus = (freeQty * landingPrice) / buyQty;
      }
      break;
    }
    default:
      throw new Error(`Unsupported trade scheme type: '${(scheme as any).schemeType}'.`);
  }

  return round2(Math.max(0, schemeBonus));
}

export function getClaimCalculationBreakdown(
  sku: ClaimSkuPricingInput,
  scheme?: TradeScheme | null,
  referenceDate?: string | Date
): {
  pts: number;
  ptr: number;
  landingPrice: number;
  sellingPrice: number;
  backendMarginRate: number | null;
  formulaMode: ClaimFormulaMode;
  priceDifference: number;
  schemeBonus: number;
  expectedClaimPerUnit: number;
} {
  const base = computeBaseClaimComponent(sku, Boolean(scheme));
  const schemeBonus = computeSchemeBonusComponent(scheme, base.landingPrice, referenceDate);
  const expectedClaimPerUnit = round2(base.baseClaim + schemeBonus);

  return {
    pts: base.landingPrice,
    ptr: base.sellingPrice,
    landingPrice: base.landingPrice,
    sellingPrice: base.sellingPrice,
    backendMarginRate: base.backendMarginRate,
    formulaMode: base.formulaMode,
    priceDifference: base.baseClaim,
    schemeBonus,
    expectedClaimPerUnit,
  };
}

export function calculateExpectedClaimPerUnit(
  sku: ClaimSkuPricingInput,
  scheme?: TradeScheme | null,
  referenceDate?: string | Date
): number {
  return getClaimCalculationBreakdown(sku, scheme, referenceDate).expectedClaimPerUnit;
}

/**
 * Computes deterministic expected claim per unit & line total for an order/invoice line.
 * Safe against scheme date errors (falls back cleanly to base claim mode without negative subtraction).
 */
export function evaluateLineExpectedClaim(
  sku: SKU | undefined | null,
  quantity: number,
  unitPriceOverride?: number,
  scheme?: TradeScheme | null,
  referenceDate?: string | Date
): {
  formulaMode: ClaimFormulaMode;
  ratePerUnit: number;
  totalClaim: number;
  isBelowCost: boolean;
  isClaimEligible: boolean;
} {
  const qty = Math.max(0, Number(quantity) || 0);
  if (!sku) {
    return { formulaMode: 'BELOW_LANDING', ratePerUnit: 0, totalClaim: 0, isBelowCost: false, isClaimEligible: false };
  }

  const landingPrice = Number(sku.landing_price ?? sku.pts ?? 0);
  const sellingPrice = Number(
    unitPriceOverride !== undefined && unitPriceOverride !== null && Number.isFinite(Number(unitPriceOverride))
      ? unitPriceOverride
      : (sku.selling_price ?? sku.ptr ?? 0)
  );
  const isBelowCost = landingPrice > 0 && sellingPrice < landingPrice;
  const resolvedScheme =
    scheme !== undefined
      ? scheme
      : sku.claim_scheme_id
      ? INITIAL_TRADE_SCHEMES.find((s) => s.schemeId === sku.claim_scheme_id) || null
      : null;

  const hasBackendRate =
    sku.backend_margin_rate !== undefined &&
    sku.backend_margin_rate !== null &&
    Number.isFinite(Number(sku.backend_margin_rate)) &&
    Number(sku.backend_margin_rate) > 0;
  const hasFixedBackend =
    sku.backend_margin_per_unit !== undefined &&
    sku.backend_margin_per_unit !== null &&
    Number.isFinite(Number(sku.backend_margin_per_unit)) &&
    Number(sku.backend_margin_per_unit) > 0;

  const isClaimEligible = Boolean(
    sku.is_claim_eligible ||
    isBelowCost ||
    hasBackendRate ||
    hasFixedBackend ||
    Boolean(resolvedScheme)
  );

  if (!isClaimEligible) {
    return {
      formulaMode: resolveClaimFormulaMode({ ...sku, landing_price: landingPrice, selling_price: sellingPrice }, false),
      ratePerUnit: 0,
      totalClaim: 0,
      isBelowCost,
      isClaimEligible: false,
    };
  }

  const input: ClaimSkuPricingInput = {
    landing_price: landingPrice,
    selling_price: sellingPrice,
    backend_margin_rate: sku.backend_margin_rate,
    backend_margin_per_unit: sku.backend_margin_per_unit,
    claim_formula_mode: sku.claim_formula_mode,
  };

  let breakdown;
  try {
    breakdown = getClaimCalculationBreakdown(input, resolvedScheme, referenceDate);
  } catch {
    breakdown = getClaimCalculationBreakdown(input, null, referenceDate);
  }

  const ratePerUnit = breakdown.expectedClaimPerUnit > 0
    ? breakdown.expectedClaimPerUnit
    : (!hasBackendRate && !hasFixedBackend && !resolvedScheme ? 0 : breakdown.expectedClaimPerUnit);

  return {
    formulaMode: breakdown.formulaMode,
    ratePerUnit: round2(ratePerUnit),
    totalClaim: round2(ratePerUnit * qty),
    isBelowCost,
    isClaimEligible: ratePerUnit > 0 || Boolean(sku.is_claim_eligible),
  };
}

/**
 * Evaluates whether a claim has breached the tenant's recoverable aging window.
 */
export function isClaimLeakageFlagged(
  claim: Pick<Claim, 'status' | 'raised_date' | 'submitted_date' | 'is_leakage_flagged'>,
  claimRecoverableDays: number = 45,
  nowMs: number = Date.now()
): boolean {
  if (claim.status === 'SETTLED' || claim.status === 'REJECTED') return false;
  const windowDays = Math.max(1, Number(claimRecoverableDays) || 45);
  const refDate = claim.raised_date || claim.submitted_date;
  if (!refDate) return Boolean(claim.is_leakage_flagged);
  const refMs = new Date(refDate).getTime();
  if (isNaN(refMs)) return Boolean(claim.is_leakage_flagged);
  const elapsedDays = Math.floor((nowMs - refMs) / 86400000);
  return elapsedDays > windowDays;
}

export interface UnclaimedMarginLeakageItem {
  invoice_id: string;
  invoice_number: string;
  invoice_date: string;
  order_id: string;
  company_id: string;
  sku_id: string;
  sku_name: string;
  quantity: number;
  rate_per_unit: number;
  expected_claim_amount: number;
  formula_mode: ClaimFormulaMode;
}

/**
 * Finds invoiced secondary sale lines that qualify for backend margin / below-landing claims
 * but have no matching Claim record linked to the invoice + SKU.
 */
export function findUnclaimedEligibleInvoiceLines(
  invoices: Invoice[],
  orders: Order[],
  skus: SKU[],
  claims: Claim[]
): UnclaimedMarginLeakageItem[] {
  const orderById = new Map<string, Order>();
  orders.forEach((o) => orderById.set(o.id, o));
  const skuById = new Map<string, SKU>();
  skus.forEach((s) => skuById.set(s.id, s));

  const claimedKeys = new Set<string>();
  claims.forEach((c) => {
    const refs = new Set<string>([c.invoice_id, ...(c.source_reference_ids || [])].filter(Boolean));
    const skuIds = new Set<string>([c.sku_id, ...((c.lines || []).map((l) => l.sku_id))].filter(Boolean));
    refs.forEach((ref) => {
      skuIds.forEach((sid) => {
        claimedKeys.add(`${ref}::${sid}`);
      });
    });
  });

  const unclaimed: UnclaimedMarginLeakageItem[] = [];

  for (const inv of invoices) {
    const order = inv.order_id ? orderById.get(inv.order_id) : undefined;
    const rawLines = (inv as any).lines || (inv as any).items || order?.lines || [];
    if (!Array.isArray(rawLines) || rawLines.length === 0) continue;

    for (const line of rawLines) {
      const skuId = line.sku_id;
      if (!skuId) continue;
      if (
        claimedKeys.has(`${inv.id}::${skuId}`) ||
        claimedKeys.has(`${inv.invoice_number}::${skuId}`)
      ) {
        continue;
      }

      const sku = skuById.get(skuId);
      const qty = Math.max(0, Number(line.verified_quantity ?? line.delivered_qty ?? line.quantity ?? 0));
      if (qty <= 0) continue;

      const sellRate = Number(line.unit_price ?? sku?.selling_price ?? 0);
      const evaluation = evaluateLineExpectedClaim(sku, qty, sellRate, undefined, inv.invoice_date);
      if (evaluation.isClaimEligible && evaluation.totalClaim > 0) {
        unclaimed.push({
          invoice_id: inv.id,
          invoice_number: inv.invoice_number,
          invoice_date: inv.invoice_date,
          order_id: inv.order_id,
          company_id: line.company_id || sku?.company_id || inv.company_id,
          sku_id: skuId,
          sku_name: line.sku_name || sku?.name || skuId,
          quantity: qty,
          rate_per_unit: evaluation.ratePerUnit,
          expected_claim_amount: evaluation.totalClaim,
          formula_mode: evaluation.formulaMode,
        });
      }
    }
  }

  return unclaimed;
}

/**
 * Upserts an accrual record in the Claims Ledger table/collection:
 * - If a ledger entry exists for (distributorId, skuId, schemeId, periodStart, periodEnd),
 *   it updates unitsSold and increments totalExpectedClaim.
 * - Otherwise, it creates a new entry with status 'ACCUMULATING'.
 */
export async function upsertClaimsLedgerEntry(params: {
  companyId: string;
  distributorId: string;
  skuId: string;
  schemeId: string;
  periodStart: string;
  periodEnd: string;
  quantityToAdd: number;
  expectedClaimPerUnit: number;
}): Promise<ClaimsLedgerEntry> {
  const {
    companyId,
    distributorId,
    skuId,
    schemeId,
    periodStart,
    periodEnd,
    quantityToAdd,
    expectedClaimPerUnit,
  } = params;

  // Composite key identifier for ledger entry
  const compositeKey = `${companyId}_${distributorId}_${skuId}_${schemeId}_${periodStart}_${periodEnd}`;
  const now = new Date().toISOString();

  let existingEntry = inMemoryClaimsLedger.get(compositeKey);

  if (existingEntry) {
    // UPDATE existing period ledger
    const updatedUnitsSold = existingEntry.unitsSold + quantityToAdd;
    const updatedTotalExpected = updatedUnitsSold * expectedClaimPerUnit;

    const updatedEntry: ClaimsLedgerEntry = {
      ...existingEntry,
      unitsSold: updatedUnitsSold,
      expectedClaimPerUnit,
      totalExpectedClaim: updatedTotalExpected,
      updatedAt: now,
    };

    inMemoryClaimsLedger.set(compositeKey, updatedEntry);
    return updatedEntry;
  } else {
    // INSERT new period ledger entry
    const newEntry: ClaimsLedgerEntry = {
      ledgerId: `LEDGER-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`,
      companyId,
      distributorId,
      skuId,
      schemeId,
      periodStart,
      periodEnd,
      unitsSold: quantityToAdd,
      expectedClaimPerUnit,
      totalExpectedClaim: quantityToAdd * expectedClaimPerUnit,
      claimedAmount: 0,
      settledAmount: 0,
      status: 'ACCUMULATING',
      creditNoteNumber: null,
      createdAt: now,
      updatedAt: now,
    };

    inMemoryClaimsLedger.set(compositeKey, newEntry);
    return newEntry;
  }
}

/**
 * Processes a Sales Invoice and automatically accrues distributor trade claims for claim-eligible SKUs.
 *
 * Workflow:
 * 1. Iterates over all invoice line items.
 * 2. Fetches SKU master data to check if `isClaimEligible` is true and retrieves `claimSchemeId`.
 * 3. Skips normal SKUs (isClaimEligible = false).
 * 4. For eligible SKUs, fetches the linked Trade Scheme configuration.
 * 5. Calculates expectedClaimPerUnit via pure `calculateExpectedClaimPerUnit` utility.
 * 6. Upserts the claim in the Claims Ledger table (`claims_ledger`).
 * 7. Returns a detailed accrual summary.
 *
 * @param invoice The Sales Invoice to process
 * @returns Promise<ClaimAccrualResult> Summary of accrued and skipped items
 */
export async function processSalesInvoice(invoice: SalesInvoice): Promise<ClaimAccrualResult> {
  try {
    // Validation
    if (!invoice || !invoice.invoiceId || !invoice.distributorId) {
      throw new Error('Invalid invoice payload: invoiceId and distributorId are required.');
    }

    if (!Array.isArray(invoice.lineItems) || invoice.lineItems.length === 0) {
      return {
        success: true,
        invoiceId: invoice.invoiceId,
        distributorId: invoice.distributorId,
        totalEligibleUnits: 0,
        totalAccruedAmount: 0,
        accruedItemsCount: 0,
        skippedItemsCount: 0,
        processedItems: [],
        accruedLedgerEntries: [],
        message: 'No line items to process in invoice.',
      };
    }

    const { periodStart, periodEnd } = getPeriodDateRange(invoice.invoiceDate || new Date().toISOString());
    const processedItems: AccruedLineItemResult[] = [];
    const accruedLedgerMap = new Map<string, ClaimsLedgerEntry>();

    let totalEligibleUnits = 0;
    let totalAccruedAmount = 0;
    let accruedItemsCount = 0;
    let skippedItemsCount = 0;

    // Process each line item asynchronously
    for (const item of invoice.lineItems) {
      const { skuId, quantity, unitPrice } = item;

      // 1. Fetch SKU Master
      const skuMaster = await fetchSKUMaster(skuId);

      if (!skuMaster) {
        skippedItemsCount++;
        processedItems.push({
          skuId,
          quantity,
          isClaimEligible: false,
          priceDifference: 0,
          activeDiscount: 0,
          expectedClaimPerUnit: 0,
          totalLineClaim: 0,
          reason: 'Skipped - SKU master record not found in system.',
        });
        continue;
      }

      // Check claim eligibility
      if (!skuMaster.isClaimEligible || !skuMaster.claimSchemeId) {
        skippedItemsCount++;
        processedItems.push({
          skuId,
          productName: skuMaster.productName,
          quantity,
          isClaimEligible: false,
          priceDifference: 0,
          activeDiscount: 0,
          expectedClaimPerUnit: 0,
          totalLineClaim: 0,
          reason: 'Skipped - Normal SKU (not eligible for trade claim).',
        });
        continue;
      }

      // 2. Fetch linked Trade Scheme
      const tradeScheme = await fetchTradeScheme(skuMaster.claimSchemeId);

      if (!tradeScheme || tradeScheme.status !== 'ACTIVE') {
        skippedItemsCount++;
        processedItems.push({
          skuId,
          productName: skuMaster.productName,
          quantity,
          isClaimEligible: true,
          schemeId: skuMaster.claimSchemeId,
          priceDifference: 0,
          activeDiscount: 0,
          expectedClaimPerUnit: 0,
          totalLineClaim: 0,
          reason: 'Skipped - Linked trade scheme is inactive or not found.',
        });
        continue;
      }

      // 3. Calculation via unified breakdown utility (no negative base subtraction)
      const pts = Number(skuMaster.pts);
      const ptr = Number(unitPrice ?? skuMaster.ptr);

      let breakdown;
      try {
        breakdown = getClaimCalculationBreakdown(
          {
            pts,
            ptr,
            backendMarginRate: skuMaster.backendMarginRate,
            backendMarginPerUnit: skuMaster.backendMarginPerUnit,
            claimFormulaMode: skuMaster.claimFormulaMode,
          },
          tradeScheme,
          invoice.invoiceDate
        );
      } catch (err: any) {
        skippedItemsCount++;
        processedItems.push({
          skuId: skuMaster.skuId,
          productName: skuMaster.productName,
          quantity,
          isClaimEligible: true,
          schemeId: tradeScheme.schemeId,
          priceDifference: 0,
          activeDiscount: 0,
          expectedClaimPerUnit: 0,
          totalLineClaim: 0,
          reason: `Skipped - Claim calculation error: ${err.message}`,
        });
        continue;
      }

      const priceDifference = breakdown.priceDifference;
      const activeDiscount = breakdown.schemeBonus;
      const expectedClaimPerUnit = breakdown.expectedClaimPerUnit;
      const totalLineClaim = round2(quantity * expectedClaimPerUnit);

      // 4. Accrue claim in Claims Ledger (INSERT or UPDATE)
      const companyId = tradeScheme.companyId || invoice.companyId || 'COMPANY-DEFAULT';
      const ledgerEntry = await upsertClaimsLedgerEntry({
        companyId,
        distributorId: invoice.distributorId,
        skuId: skuMaster.skuId,
        schemeId: tradeScheme.schemeId,
        periodStart,
        periodEnd,
        quantityToAdd: quantity,
        expectedClaimPerUnit,
      });

      accruedLedgerMap.set(ledgerEntry.ledgerId, ledgerEntry);

      totalEligibleUnits += quantity;
      totalAccruedAmount += totalLineClaim;
      accruedItemsCount++;

      processedItems.push({
        skuId: skuMaster.skuId,
        productName: skuMaster.productName,
        quantity,
        isClaimEligible: true,
        schemeId: tradeScheme.schemeId,
        schemeName: tradeScheme.schemeName,
        schemeType: tradeScheme.schemeType,
        priceDifference,
        activeDiscount,
        expectedClaimPerUnit,
        totalLineClaim,
        ledgerId: ledgerEntry.ledgerId,
        reason: `Eligible - Accrued ₹${totalLineClaim.toFixed(2)} to ledger ${ledgerEntry.ledgerId}`,
      });
    }

    return {
      success: true,
      invoiceId: invoice.invoiceId,
      distributorId: invoice.distributorId,
      totalEligibleUnits,
      totalAccruedAmount: Number(totalAccruedAmount.toFixed(2)),
      accruedItemsCount,
      skippedItemsCount,
      processedItems,
      accruedLedgerEntries: Array.from(accruedLedgerMap.values()),
      message: `Processed invoice ${invoice.invoiceId}: Accrued ₹${totalAccruedAmount.toFixed(2)} across ${accruedItemsCount} eligible SKU(s). ${skippedItemsCount} normal SKU(s) skipped.`,
    };
  } catch (error: any) {
    return {
      success: false,
      invoiceId: invoice?.invoiceId || 'UNKNOWN',
      distributorId: invoice?.distributorId || 'UNKNOWN',
      totalEligibleUnits: 0,
      totalAccruedAmount: 0,
      accruedItemsCount: 0,
      skippedItemsCount: 0,
      processedItems: [],
      accruedLedgerEntries: [],
      message: `Error processing sales invoice: ${error?.message || 'Unknown error'}`,
      error: error?.message || String(error),
    };
  }
}

