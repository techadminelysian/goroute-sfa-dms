import { Beat, Order, OrderLine, Retailer, User, WorkflowNotification, DistributorInstitution, SKU } from '../types';

/**
 * Result structure returned by credit limit validation calculation
 */
export interface CreditValidationResult {
  isExceeded: boolean;
  creditLimit: number;
  currentOutstanding: number;
  newOrderValue: number;
  totalExposure: number;
  remainingCredit: number;
  fundShortage: number;
  variance: number; // Alias for fundShortage = Max(0, totalExposure - creditLimit)
  recommendation: 'APPROVE' | 'FLAG_HIGH_RISK';
}

/**
 * Calculates financial credit exposure for an order:
 * Total Liability = Current Unpaid Orders + New Order Value
 * Remaining Credit = Max(0, Credit Limit - Total Liability)
 * Fund Shortage = Max(0, Total Liability - Credit Limit)
 */
export function calculateCreditExposure(
  retailer: Pick<Retailer, 'credit_limit' | 'current_outstanding'> | null | undefined,
  newOrderGrossValue: number,
  fallbackCreditLimit: number = 50000
): CreditValidationResult {
  const creditLimit = retailer ? Math.max(0, Number(retailer.credit_limit) || 0) : fallbackCreditLimit;
  const currentOutstanding = retailer ? Math.max(0, Number(retailer.current_outstanding) || 0) : 0;
  const newOrderValue = Math.max(0, Number(newOrderGrossValue) || 0);
  const totalExposure = Math.round((currentOutstanding + newOrderValue) * 100) / 100;
  const remainingCredit = Math.max(0, Math.round((creditLimit - totalExposure) * 100) / 100);
  const fundShortage = Math.max(0, Math.round((totalExposure - creditLimit) * 100) / 100);
  const isExceeded = fundShortage > 0;

  return {
    isExceeded,
    creditLimit,
    currentOutstanding,
    newOrderValue,
    totalExposure,
    remainingCredit,
    fundShortage,
    variance: fundShortage,
    recommendation: isExceeded ? 'FLAG_HIGH_RISK' : 'APPROVE',
  };
}

export type ResolvedOrderSourceRole =
  | 'COMMISSION_AGENT'
  | 'SALES_EXECUTIVE'
  | 'DISTRIBUTOR'
  | 'BE_DIRECT';

const VALID_ORDER_SOURCE_ROLES = new Set<string>([
  'COMMISSION_AGENT',
  'SALES_EXECUTIVE',
  'DISTRIBUTOR',
  'BE_DIRECT',
]);

/**
 * Derives the authoritative order source role from the `users` collection first
 * (via created_by_user_id / user_id / commission_agent_id), falling back to
 * explicit `order_source_role`, legacy mobile `order_type`, `channel`, and
 * `distributors` records. Prevents mis-tagging Sales Executive orders as CFS (CA).
 */
export function resolveEffectiveOrderSourceRole(
  order: Partial<Order> & { order_type?: string; user_id?: string },
  users: User[] = [],
  distributors: DistributorInstitution[] = []
): ResolvedOrderSourceRole {
  const rawOrder = order as Partial<Order> & { order_type?: string; user_id?: string };
  const primaryCreatorId = rawOrder.created_by_user_id || rawOrder.user_id || '';
  const primaryUser = primaryCreatorId
    ? users.find((u) => u.id === primaryCreatorId || u.firestore_doc_id === primaryCreatorId)
    : undefined;

  if (primaryUser) {
    if (primaryUser.role === 'SALES_EXECUTIVE') return 'SALES_EXECUTIVE';
    if (primaryUser.role === 'DISTRIBUTOR') return 'DISTRIBUTOR';
    if (primaryUser.role === 'COMMISSION_AGENT') return 'COMMISSION_AGENT';
  }

  const explicitRole = String(rawOrder.order_source_role || '').trim().toUpperCase();
  if (VALID_ORDER_SOURCE_ROLES.has(explicitRole)) {
    return explicitRole as ResolvedOrderSourceRole;
  }

  const mobileOrderType = String(rawOrder.order_type || '').trim().toUpperCase();
  if (VALID_ORDER_SOURCE_ROLES.has(mobileOrderType)) {
    return mobileOrderType as ResolvedOrderSourceRole;
  }

  if (
    rawOrder.channel === 'DISTRIBUTOR' ||
    (rawOrder.retailer_id && distributors.some((d) => d.id === rawOrder.retailer_id))
  ) {
    return 'DISTRIBUTOR';
  }

  if (
    rawOrder.is_direct_be_order ||
    rawOrder.source_type === 'BE_DIRECT' ||
    rawOrder.source_type === 'OFFICE_STAFF'
  ) {
    return 'BE_DIRECT';
  }

  if (rawOrder.commission_agent_id) {
    const caUser = users.find(
      (u) => u.id === rawOrder.commission_agent_id || u.firestore_doc_id === rawOrder.commission_agent_id
    );
    if (caUser?.role === 'SALES_EXECUTIVE') return 'SALES_EXECUTIVE';
    if (caUser?.role === 'DISTRIBUTOR') return 'DISTRIBUTOR';
    return 'COMMISSION_AGENT';
  }

  return 'COMMISSION_AGENT';
}

/**
 * Normalizes order source attribution (`order_source_role`, `order_raiser_name`,
 * and strips erroneous `commission_agent_id` / stale credit snapshots on Sales Executive orders).
 */
export function reconcileOrderAttribution<T extends Partial<Order> & { order_type?: string; user_id?: string }>(
  order: T,
  users: User[] = [],
  distributors: DistributorInstitution[] = []
): T {
  const effectiveRole = resolveEffectiveOrderSourceRole(order, users, distributors);
  const creatorId = order.created_by_user_id || order.user_id || '';
  const creatorUser =
    (creatorId
      ? users.find((u) => u.id === creatorId || u.firestore_doc_id === creatorId)
      : undefined) ||
    (order.commission_agent_id
      ? users.find((u) => u.id === order.commission_agent_id || u.firestore_doc_id === order.commission_agent_id)
      : undefined);

  const raiserName =
    order.order_raiser_name ||
    creatorUser?.name ||
    (effectiveRole === 'COMMISSION_AGENT' ? order.commission_agent_name : undefined) ||
    order.commission_agent_name ||
    undefined;

  if (effectiveRole === 'SALES_EXECUTIVE') {
    const isSelfAttributedMobileOrder = Boolean(
      !order.retailer_id ||
        (creatorId && order.retailer_id === creatorId) ||
        (creatorUser?.id && order.retailer_id === creatorUser.id)
    );

    return {
      ...order,
      created_by_user_id: creatorId || creatorUser?.id || order.created_by_user_id || '',
      order_source_role: 'SALES_EXECUTIVE',
      order_raiser_name: raiserName,
      commission_agent_id: null,
      commission_agent_name: undefined,
      ...(isSelfAttributedMobileOrder
        ? {
            credit_limit_exceeded: false,
            exposure_variance: 0,
            approved_credit_limit_snapshot: 0,
            retailer_outstanding_snapshot: 0,
          }
        : {}),
    };
  }

  if (effectiveRole === 'DISTRIBUTOR' || effectiveRole === 'BE_DIRECT') {
    return {
      ...order,
      created_by_user_id: creatorId || creatorUser?.id || order.created_by_user_id || '',
      order_source_role: effectiveRole,
      order_raiser_name: raiserName,
      commission_agent_id: null,
      commission_agent_name: undefined,
    };
  }

  return {
    ...order,
    created_by_user_id: creatorId || creatorUser?.id || order.created_by_user_id || '',
    order_source_role: 'COMMISSION_AGENT',
    order_raiser_name: raiserName,
    commission_agent_id: order.commission_agent_id || creatorUser?.id || creatorId || null,
    commission_agent_name: order.commission_agent_name || raiserName,
  };
}

/**
 * Auto-fetches and applies fixed BE mappings (Assigned BE) to an order.
 * Supports Commission Agents (CFS), Sales Executives, and Distributors in a Many-to-One mapping to BE.
 */
export function applyCAMappingsToOrder(
  order: Partial<Order>,
  agentUser: User | null | undefined,
  allUsers: User[],
  defaultDpId: string = '',
  clientDistributor?: DistributorInstitution | null
): {
  dispatch_point_id: string;
  billing_executive_id: string | null;
  commission_agent_id: string;
  commission_agent_name: string;
  order_source_role?: string;
  order_raiser_name?: string;
} {
  const isCA = !agentUser || agentUser.role === 'COMMISSION_AGENT';
  const isSE = agentUser?.role === 'SALES_EXECUTIVE';
  const isDist = agentUser?.role === 'DISTRIBUTOR';

  const raiserId = agentUser?.id || order.created_by_user_id || order.commission_agent_id || 'usr_agent_1';
  const raiserName = agentUser?.name || order.order_raiser_name || order.commission_agent_name || (isSE ? 'Sales Executive' : isDist ? 'Distributor' : 'Commission Agent');

  // DP lookup: order DP or agent DP or supplied default (never a hardcoded fake DP ID; Principal Company -> DP resolves on split)
  const dpId = order.dispatch_point_id || agentUser?.dispatch_point_id || defaultDpId || '';

  // Strict BE lookup: User profile fixed BE, or distributor mapped BE, or explicit order BE (no fallback to primary BE)
  const beId = agentUser?.billing_executive_id || clientDistributor?.billing_executive_id || order.billing_executive_id || null;

  const roleTag = isSE ? 'SALES_EXECUTIVE' : isDist ? 'DISTRIBUTOR' : 'COMMISSION_AGENT';

  return {
    dispatch_point_id: dpId,
    billing_executive_id: beId,
    commission_agent_id: isCA ? raiserId : '',
    commission_agent_name: isCA ? raiserName : '',
    order_source_role: roleTag,
    order_raiser_name: raiserName,
  };
}

/**
 * Creates push notification payload for Commission Agent on order cancellation
 * Format: "Order #1024 for Retailer X has been cancelled by billing due to credit limit exposure."
 */
export function createOrderCancelledAlert(
  order: Order,
  reason: string,
  retailerName: string
): WorkflowNotification {
  return {
    id: `notif_cancel_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toISOString(),
    created_at: new Date().toISOString(),
    tenant_id: order.tenant_id,
    title: `Order ${order.order_number} Cancelled`,
    message: `Order #${order.order_number} for ${retailerName} has been cancelled by billing due to credit limit exposure. Reason: ${reason}`,
    type: 'ORDER_CANCELLED_CREDIT_LIMIT',
    target_roles: ['COMMISSION_AGENT', 'ADMIN'],
    target_user_id: order.commission_agent_id || order.created_by_user_id,
    related_entity_id: order.id,
    related_entity_type: 'ORDER',
    order_id: order.id,
    order_number: order.order_number,
    retailer_name: retailerName,
    is_read: false,
    metadata: {
      cancelled_reason: reason,
      previous_status: order.status,
    },
  };
}

/**
 * Creates push notification payload for Commission Agent on line-item quantity amendment (Partial Approval)
 * Format: "Order #1024 for Retailer X has been amended. [SKU Name] reduced from [X] to [Y] boxes to match credit limits. Click to view updated dispatch totals."
 */
export function createOrderAmendedAlert(
  order: Order,
  retailerName: string,
  amendedItems: { skuName: string; originalQty: number; verifiedQty: number }[]
): WorkflowNotification {
  const itemsText = amendedItems
    .map((item) => `${item.skuName} reduced from ${item.originalQty} to ${item.verifiedQty} units`)
    .join(', ');

  return {
    id: `notif_amend_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toISOString(),
    created_at: new Date().toISOString(),
    tenant_id: order.tenant_id,
    title: `Order ${order.order_number} Amended & Approved`,
    message: `Order #${order.order_number} for ${retailerName} has been amended. ${itemsText} to match credit limits. Click to view updated dispatch totals.`,
    type: 'ORDER_AMENDED_PARTIAL_APPROVAL',
    target_roles: ['COMMISSION_AGENT', 'ADMIN'],
    target_user_id: order.commission_agent_id || order.created_by_user_id,
    related_entity_id: order.id,
    related_entity_type: 'ORDER',
    order_id: order.id,
    order_number: order.order_number,
    retailer_name: retailerName,
    is_read: false,
    metadata: {
      amended_lines: amendedItems,
      new_total: order.total_amount,
      original_total: order.original_total_amount,
    },
  };
}

/**
 * Checks whether an order belongs to the designated Billing Executive's queue.
 * Strictly verifies that the order was raised by a Commission Agent (CFS), Sales Executive,
 * or Distributor assigned to this BE, or explicitly tagged with this BE's ID.
 */
export function isOrderAssignedToBE(
  order: Order,
  beId: string,
  allUsers: User[],
  allDistributors: DistributorInstitution[] = []
): boolean {
  if (!beId) return false;

  // 1. Direct tag match on the order
  if (order.billing_executive_id && order.billing_executive_id === beId) {
    return true;
  }

  // 2. Check the creator / raiser user (CFS / Sales Executive / Distributor)
  const creatorId = order.created_by_user_id || order.commission_agent_id;
  if (creatorId) {
    const creatorUser = allUsers.find((u) => u.id === creatorId);
    if (creatorUser && creatorUser.billing_executive_id === beId) {
      return true;
    }
  }

  // 3. Check if order.retailer_id references a Distributor entity OR a mobile User profile with mapped BE
  if (order.retailer_id) {
    const matchedDistributor = allDistributors.find((d) => d.id === order.retailer_id);
    if (matchedDistributor && matchedDistributor.billing_executive_id === beId) {
      return true;
    }
    const matchedUserByRetailerId = allUsers.find((u) => u.id === order.retailer_id);
    if (matchedUserByRetailerId && matchedUserByRetailerId.billing_executive_id === beId) {
      return true;
    }
  }

  // 4. Check matching by raiser / agent name if IDs were unpopulated
  const checkName = (order.order_raiser_name || order.commission_agent_name || '').trim().toLowerCase();
  if (checkName) {
    const userByName = allUsers.find(
      (u) =>
        (u.role === 'COMMISSION_AGENT' || u.role === 'SALES_EXECUTIVE' || u.role === 'DISTRIBUTOR') &&
        u.name.toLowerCase() === checkName
    );
    if (userByName && userByName.billing_executive_id === beId) {
      return true;
    }
  }

  return false;
}

/**
 * Identifies unmapped/orphaned orders that do not resolve to any active Billing Executive.
 * These orders are routed strictly to the Admin / Sub-Admin Unassigned Exception Queue.
 */
export function isOrderUnassignedToAnyBE(
  order: Order,
  allUsers: User[],
  allDistributors: DistributorInstitution[] = []
): boolean {
  const activeBEs = allUsers.filter((u) => u.role === 'BILLING' && u.is_active !== false);
  if (activeBEs.length === 0) return true;
  return !activeBEs.some((be) => isOrderAssignedToBE(order, be.id, allUsers, allDistributors));
}

/**
 * Returns all Commission Agents (CFS) assigned to a specific Billing Executive
 */
export function getCommissionAgentsForBE(beId: string, allUsers: User[]): User[] {
  return allUsers.filter((u) => u.role === 'COMMISSION_AGENT' && u.billing_executive_id === beId);
}

/**
 * Returns all Sales Executives assigned to a specific Billing Executive
 */
export function getSalesExecutivesForBE(beId: string, allUsers: User[]): User[] {
  return allUsers.filter((u) => u.role === 'SALES_EXECUTIVE' && u.billing_executive_id === beId);
}

/**
 * Returns all Distributors assigned to a specific Billing Executive
 */
export function getDistributorsForBE(
  beId: string,
  allUsers: User[],
  allDistributors: DistributorInstitution[] = []
): { users: User[]; clients: DistributorInstitution[] } {
  const users = allUsers.filter((u) => u.role === 'DISTRIBUTOR' && u.billing_executive_id === beId);
  const clients = allDistributors.filter((d) => d.billing_executive_id === beId);
  return { users, clients };
}

/**
 * Returns all mapped Order Raisers (CFS, Sales Executives, and Distributors) for a Billing Executive
 */
export function getMappedRaisersForBE(
  beId: string,
  allUsers: User[],
  allDistributors: DistributorInstitution[] = []
): {
  commissionAgents: User[];
  salesExecutives: User[];
  distributorUsers: User[];
  distributorClients: DistributorInstitution[];
  totalRaisers: number;
} {
  const commissionAgents = getCommissionAgentsForBE(beId, allUsers);
  const salesExecutives = getSalesExecutivesForBE(beId, allUsers);
  const { users: distributorUsers, clients: distributorClients } = getDistributorsForBE(beId, allUsers, allDistributors);

  return {
    commissionAgents,
    salesExecutives,
    distributorUsers,
    distributorClients,
    totalRaisers: commissionAgents.length + salesExecutives.length + distributorUsers.length + distributorClients.length,
  };
}

export interface OrderFinancialSummary {
  productValue: number;       // Taxable Subtotal (Excl. GST)
  gstAmount: number;          // Embedded/Inclusive SKU-wise GST back-calculated from PTR
  totalAmountWithGst: number; // Final GST-Inclusive PTR Order Total (productValue + gstAmount)
}

function roundCurrency2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

/**
 * Resolves the effective GST percentage for an order line strictly from:
 * 1. SKU Master `skus[].tax_rate`
 * 2. Line-level `tax_rate` / `gst_percent`
 * 3. `0` if exempt or unspecified (never forces flat 18%).
 */
export function resolveLineTaxRate(
  line: { sku_id?: string; tax_rate?: number | null; gst_percent?: number | null },
  matchedSku?: Pick<SKU, 'tax_rate'> | null
): number | null {
  if (matchedSku && matchedSku.tax_rate !== undefined && matchedSku.tax_rate !== null && !Number.isNaN(Number(matchedSku.tax_rate))) {
    return Math.max(0, Number(matchedSku.tax_rate));
  }
  if (line.tax_rate !== undefined && line.tax_rate !== null && !Number.isNaN(Number(line.tax_rate))) {
    return Math.max(0, Number(line.tax_rate));
  }
  if (line.gst_percent !== undefined && line.gst_percent !== null && !Number.isNaN(Number(line.gst_percent))) {
    return Math.max(0, Number(line.gst_percent));
  }
  return null;
}

/**
 * Computes tax breakdown when PTR / line total is GST-inclusive:
 *   lineGst = round2(grossLineTotal * taxRate / (100 + taxRate))
 *   taxableSubtotal = round2(grossLineTotal - lineGst)
 */
export function calculateInclusiveLineTaxBreakdown(
  grossLineTotal: number,
  taxRate: number
): {
  grossTotal: number;
  gstAmount: number;
  taxableSubtotal: number;
  taxRate: number;
} {
  const safeGross = roundCurrency2(Math.max(0, Number(grossLineTotal) || 0));
  const safeRate = Math.max(0, Number(taxRate) || 0);
  const gstAmount = safeRate > 0 ? roundCurrency2((safeGross * safeRate) / (100 + safeRate)) : 0;
  const taxableSubtotal = roundCurrency2(Math.max(0, safeGross - gstAmount));
  return {
    grossTotal: safeGross,
    gstAmount,
    taxableSubtotal,
    taxRate: safeRate,
  };
}

/**
 * Recalculates an order's lines and totals under the GST-inclusive PTR rule.
 * Preserves line discounts if present; uses `verified_quantity` when `useVerifiedQty` is true.
 */
export function recalculateOrderInclusiveTax<
  TLine extends {
    sku_id?: string;
    quantity: number;
    verified_quantity?: number;
    unit_price: number;
    total?: number;
    discount_percentage?: number;
    discount_amount?: number;
    tax_rate?: number;
    gst_percent?: number;
  }
>(
  lines: TLine[],
  skus: Pick<SKU, 'id' | 'tax_rate'>[] = [],
  options: { useVerifiedQty?: boolean } = {}
): {
  lines: (TLine & {
    total: number;
    tax_rate: number;
    gst_percent: number;
    tax_amount: number;
    gst_amount: number;
    taxable_subtotal: number;
    is_tax_inclusive: true;
  })[];
  totalAmount: number;
  taxAmount: number;
  taxableSubtotal: number;
} {
  let totalAmount = 0;
  let totalGst = 0;

  const normalizedLines = (lines || []).map((line) => {
    const qty = options.useVerifiedQty
      ? Math.max(0, Number(line.verified_quantity ?? line.quantity) || 0)
      : Math.max(0, Number(line.quantity) || 0);
    const unitPrice = Math.max(0, Number(line.unit_price) || 0);
    const rawGross = qty * unitPrice;
    const discPct = Math.min(100, Math.max(0, Number(line.discount_percentage) || 0));
    const discAmt =
      discPct > 0
        ? roundCurrency2((rawGross * discPct) / 100)
        : !options.useVerifiedQty || qty === Number(line.quantity)
          ? Math.max(0, Number(line.discount_amount) || 0)
          : 0;
    const grossLineTotal =
      !options.useVerifiedQty && line.total != null && !Number.isNaN(Number(line.total)) && qty === Number(line.quantity) && discAmt === 0
        ? roundCurrency2(Math.max(0, Number(line.total)))
        : roundCurrency2(Math.max(0, rawGross - discAmt));

    const matchedSku = skus.find((s) => s.id === line.sku_id);
    const resolvedRate = resolveLineTaxRate(line, matchedSku);
    const taxRate = resolvedRate !== null ? resolvedRate : 0;
    const breakdown = calculateInclusiveLineTaxBreakdown(grossLineTotal, taxRate);

    totalAmount += breakdown.grossTotal;
    totalGst += breakdown.gstAmount;

    return {
      ...line,
      total: breakdown.grossTotal,
      tax_rate: taxRate,
      gst_percent: taxRate,
      tax_amount: breakdown.gstAmount,
      gst_amount: breakdown.gstAmount,
      taxable_subtotal: breakdown.taxableSubtotal,
      is_tax_inclusive: true as const,
    };
  });

  const roundedTotal = roundCurrency2(totalAmount);
  const roundedGst = roundCurrency2(Math.min(roundedTotal, totalGst));
  const roundedTaxable = roundCurrency2(Math.max(0, roundedTotal - roundedGst));

  return {
    lines: normalizedLines,
    totalAmount: roundedTotal,
    taxAmount: roundedGst,
    taxableSubtotal: roundedTaxable,
  };
}

/**
 * Single source of truth for calculating order financial breakdown under GST-inclusive PTR:
 * - totalAmountWithGst: Sum of GST-inclusive PTR lines (never adds forward GST on top)
 * - gstAmount: Back-calculated itemized GST per SKU master tax_rate (`lineTotal * taxRate / (100 + taxRate)`)
 * - productValue: Base taxable subtotal (`totalAmountWithGst - gstAmount`)
 */
export function getOrderFinancialSummary(
  order: Partial<Order> | null | undefined,
  skus: SKU[] = []
): OrderFinancialSummary {
  if (!order) {
    return { productValue: 0, gstAmount: 0, totalAmountWithGst: 0 };
  }

  const lines = order.lines || [];
  if (lines.length === 0) {
    const grossTotal = roundCurrency2(Math.max(0, Number(order.total_amount) || 0));
    const storedGst = Number(order.gst_amount ?? order.tax_amount) || 0;
    const gstAmount = roundCurrency2(Math.min(grossTotal, Math.max(0, storedGst)));
    const productValue = roundCurrency2(Math.max(0, grossTotal - gstAmount));
    return {
      productValue,
      gstAmount,
      totalAmountWithGst: grossTotal,
    };
  }

  let totalGross = 0;
  let computedLineTax = 0;
  let hasAnyResolvedRate = false;

  lines.forEach((l) => {
    const qty = Number(l.verified_quantity ?? l.quantity) || 0;
    const unitPrice = Number(l.unit_price) || 0;
    const lineGross =
      l.total != null && !Number.isNaN(Number(l.total))
        ? roundCurrency2(Math.max(0, Number(l.total)))
        : roundCurrency2(Math.max(0, qty * unitPrice));
    totalGross += lineGross;

    const matchedSku = skus.find((s) => s.id === l.sku_id);
    const resolvedRate = resolveLineTaxRate(l, matchedSku);
    if (resolvedRate !== null) {
      hasAnyResolvedRate = true;
      computedLineTax += calculateInclusiveLineTaxBreakdown(lineGross, resolvedRate).gstAmount;
    } else if (l.gst_amount != null || l.tax_amount != null) {
      hasAnyResolvedRate = true;
      computedLineTax += Math.max(0, Number(l.gst_amount ?? l.tax_amount) || 0);
    }
  });

  const totalAmountWithGst = roundCurrency2(totalGross);
  let gstAmount = 0;
  if (hasAnyResolvedRate) {
    gstAmount = roundCurrency2(Math.min(totalAmountWithGst, computedLineTax));
  } else {
    const fallbackOrderTax = Number(order.gst_amount ?? order.tax_amount) || 0;
    gstAmount = roundCurrency2(Math.min(totalAmountWithGst, Math.max(0, fallbackOrderTax)));
  }

  const productValue = roundCurrency2(Math.max(0, totalAmountWithGst - gstAmount));

  return {
    productValue,
    gstAmount,
    totalAmountWithGst,
  };
}

/**
 * Resolves all Beats assigned to a specific Commission Agent.
 * Checks:
 * 1. user.assigned_beat_ids (array)
 * 2. user.beat_id (legacy single beat)
 * 3. beat.assigned_agent_id === user.id
 */
export function getAgentAssignedBeats(
  agentUser: User | null | undefined,
  allBeats: Beat[] = []
): Beat[] {
  if (!agentUser) return [];

  return allBeats.filter((b) => {
    const hasAssignedId = Array.isArray(agentUser.assigned_beat_ids) && agentUser.assigned_beat_ids.includes(b.id);
    const hasSingleBeatId = Boolean(agentUser.beat_id && agentUser.beat_id === b.id);
    const hasAssignedAgentId = Boolean(b.assigned_agent_id && b.assigned_agent_id === agentUser.id);

    return hasAssignedId || hasSingleBeatId || hasAssignedAgentId;
  });
}

/**
 * Resolves all Retail Stores belonging to a Commission Agent's assigned beats.
 * If the agent has no beats assigned, returns an empty array.
 */
export function getAgentAssignedStores(
  agentUser: User | null | undefined,
  allRetailers: Retailer[] = [],
  allBeats: Beat[] = []
): Retailer[] {
  if (!agentUser) return [];

  const assignedBeats = getAgentAssignedBeats(agentUser, allBeats);
  if (assignedBeats.length === 0) return [];

  const assignedBeatIds = new Set(assignedBeats.map((b) => b.id));
  const assignedBeatNames = new Set(
    assignedBeats.map((b) => b.name.trim().toLowerCase())
  );
  const beatRetailerIds = new Set<string>();
  assignedBeats.forEach((b) => {
    if (Array.isArray(b.retailer_ids)) {
      b.retailer_ids.forEach((id) => beatRetailerIds.add(id));
    }
  });

  return allRetailers.filter((r) => {
    if (r.beat_id && assignedBeatIds.has(r.beat_id)) return true;
    if (r.beat_name && assignedBeatNames.has(r.beat_name.trim().toLowerCase())) return true;
    if (beatRetailerIds.has(r.id)) return true;
    return false;
  });
}

/**
 * Validates whether an Order belongs to the Commission Agent's assigned beats/stores.
 * Always follows the beat.
 */
export function isOrderInAgentBeats(
  order: Order,
  assignedStoreIds: Set<string>,
  assignedBeatIds: Set<string>,
  assignedBeatNames: Set<string>
): boolean {
  if (assignedBeatIds.size === 0) return false;

  if (order.retailer_id && assignedStoreIds.has(order.retailer_id)) {
    return true;
  }
  if (order.beat_id && assignedBeatIds.has(order.beat_id)) {
    return true;
  }
  if (order.beat_name && assignedBeatNames.has(order.beat_name.trim().toLowerCase())) {
    return true;
  }
  return false;
}

/**
 * Resolves all Beats under all Commission Agents mapped to a specific Billing Executive (BE).
 * Used when a BE is onboarding new stores, giving full visibility into their assigned CAs' beats.
 */
export function getBeatsForBE(
  beId: string,
  allUsers: User[],
  allBeats: Beat[]
): Beat[] {
  if (!beId) return [];

  const caUsers = allUsers.filter((u) => u.role === 'COMMISSION_AGENT' && u.billing_executive_id === beId);
  if (caUsers.length === 0) {
    return [];
  }

  const assignedBeatIdSet = new Set<string>();
  caUsers.forEach((agent) => {
    const beatsForAgent = getAgentAssignedBeats(agent, allBeats);
    beatsForAgent.forEach((b) => assignedBeatIdSet.add(b.id));
  });

  return allBeats.filter((b) => assignedBeatIdSet.has(b.id));
}

export const FIELD_ACCESS_SCOPED_ROLES: ReadonlyArray<User['role']> = [
  'COMMISSION_AGENT',
  'SALES_EXECUTIVE',
  'DISTRIBUTOR',
];

export function isFieldScopedRole(role?: User['role'] | string | null): boolean {
  if (!role) return false;
  return FIELD_ACCESS_SCOPED_ROLES.includes(role as User['role']);
}

/**
 * Returns Principal Companies visible to a user under Zero-Trust Access Matrix rules.
 * - Field roles (COMMISSION_AGENT, SALES_EXECUTIVE, DISTRIBUTOR): strictly restricted to user.company_scope.
 *   If company_scope is empty/undefined, returns [] (0 companies).
 * - Office/Admin roles: returns all provided companies.
 */
export function getAllowedCompaniesForUser<T extends { id: string }>(
  user: User | null | undefined,
  companies: T[] = []
): T[] {
  if (!user || !isFieldScopedRole(user.role)) {
    return companies;
  }
  const scope = Array.isArray(user.company_scope) ? user.company_scope : [];
  if (scope.length === 0) return [];
  const scopeSet = new Set(scope);
  return companies.filter((c) => scopeSet.has(c.id));
}

/**
 * Returns SKUs visible to a user based on their allowed Principal Companies (Zero-Trust).
 */
export function getAllowedSkusForUser(
  user: User | null | undefined,
  companies: { id: string }[] = [],
  skus: SKU[] = []
): SKU[] {
  if (!user || !isFieldScopedRole(user.role)) {
    return skus;
  }
  const allowedCompanies = getAllowedCompaniesForUser(user, companies);
  const allowedIds = new Set(allowedCompanies.map((c) => c.id));
  if (allowedIds.size === 0) return [];
  return skus.filter((s) => allowedIds.has(s.company_id));
}

export function isFieldUserAccessLocked(user: User | null | undefined): boolean {
  if (!user || !isFieldScopedRole(user.role)) return false;
  return !Array.isArray(user.company_scope) || user.company_scope.length === 0;
}

export const PRE_PO_EDITABLE_ORDER_STATUSES: ReadonlyArray<string> = [
  'PENDING_VERIFICATION',
  'PUNCHED',
  'CLEARED',
  'FLAGGED',
];

/**
 * Returns true ONLY while an order is still in Stage 1/2 pre-PO verification.
 * Once verified by BE or moved to PO / Depot Stock / Dispatch / Delivery / Invoice,
 * Billing Executive line-item & quantity mutations are permanently locked.
 */
export function resolveOrderPrePoEditable(status?: Order['status'] | string | null): boolean {
  const s = String(status || '').trim().toUpperCase();
  return PRE_PO_EDITABLE_ORDER_STATUSES.includes(s);
}

/**
 * Resolves the Admin-maintained GST-inclusive PTR (`selling_price`) from SKU Master,
 * falling back to the line's stored unit_price only if SKU Master entry is missing.
 */
export function resolveMasterInclusivePtr(
  line: Pick<OrderLine, 'sku_id' | 'unit_price'>,
  skus: Pick<SKU, 'id' | 'selling_price'>[] = []
): number {
  const matched = skus.find((s) => s.id === line.sku_id);
  if (matched && Number(matched.selling_price) > 0) {
    return roundCurrency2(Number(matched.selling_price));
  }
  return roundCurrency2(Math.max(0, Number(line.unit_price) || 0));
}

export function resolveOrderedLineQty(
  line: Partial<Pick<OrderLine, 'ordered_qty' | 'verified_quantity' | 'quantity'>>
): number {
  return Math.max(0, Number(line.ordered_qty ?? line.verified_quantity ?? line.quantity) || 0);
}

export function resolveEffectiveIssuedLineQty(
  line: Partial<Pick<OrderLine, 'issued_qty' | 'issued_quantity' | 'verified_quantity' | 'quantity'>>
): number {
  if (line.issued_qty !== undefined && line.issued_qty !== null && !Number.isNaN(Number(line.issued_qty))) {
    return Math.max(0, Number(line.issued_qty));
  }
  if (line.issued_quantity !== undefined && line.issued_quantity !== null && !Number.isNaN(Number(line.issued_quantity))) {
    return Math.max(0, Number(line.issued_quantity));
  }
  return Math.max(0, Number(line.verified_quantity ?? line.quantity) || 0);
}

export interface IssuedQtyBillingLineSummary {
  lineId: string;
  skuId: string;
  skuName: string;
  orderedQty: number;
  issuedQty: number;
  deltaQty: number;
  masterPtr: number;
  lineGrossTotal: number;
  taxRate: number;
  lineGstAmount: number;
  lineTaxableSubtotal: number;
}

export interface IssuedQtyBillingSummary {
  lines: IssuedQtyBillingLineSummary[];
  orderedTotal: number;
  orderedQty: number;
  issuedQty: number;
  finalBillableAmount: number;
  taxableSubtotal: number;
  gstAmount: number;
  cgst: number;
  sgst: number;
  hasSupplyVariance: boolean;
  excessUnits: number;
  shortUnits: number;
}

/**
 * Calculates the locked post-dispatch/delivery billable totals strictly from:
 *   issued_qty * Admin SKU Master GST-Inclusive PTR
 * Preserving orderedQty and orderedTotal side-by-side without allowing manual rate/qty edits.
 */
export function computeIssuedQtyBillingSummary(
  order: Pick<Order, 'lines' | 'total_amount'>,
  skus: SKU[] = []
): IssuedQtyBillingSummary {
  let orderedTotal = 0;
  let orderedQtyTotal = 0;
  let issuedQtyTotal = 0;
  let finalBillable = 0;
  let totalGst = 0;
  let excessUnits = 0;
  let shortUnits = 0;

  const summaryLines: IssuedQtyBillingLineSummary[] = (order.lines || []).map((line) => {
    const orderedQty = resolveOrderedLineQty(line);
    const issuedQty = resolveEffectiveIssuedLineQty(line);
    const deltaQty = issuedQty - orderedQty;
    if (deltaQty > 0) excessUnits += deltaQty;
    if (deltaQty < 0) shortUnits += Math.abs(deltaQty);

    const masterPtr = resolveMasterInclusivePtr(line, skus);
    const discPct = Math.min(100, Math.max(0, Number(line.discount_percentage) || 0));

    const orderedGrossRaw = orderedQty * masterPtr;
    const orderedDisc = discPct > 0 ? roundCurrency2((orderedGrossRaw * discPct) / 100) : 0;
    orderedTotal += roundCurrency2(Math.max(0, orderedGrossRaw - orderedDisc));

    const issuedGrossRaw = issuedQty * masterPtr;
    const issuedDisc = discPct > 0 ? roundCurrency2((issuedGrossRaw * discPct) / 100) : 0;
    const lineGrossTotal = roundCurrency2(Math.max(0, issuedGrossRaw - issuedDisc));

    const matchedSku = skus.find((s) => s.id === line.sku_id);
    const taxRate = resolveLineTaxRate(line, matchedSku) ?? 0;
    const breakdown = calculateInclusiveLineTaxBreakdown(lineGrossTotal, taxRate);

    orderedQtyTotal += orderedQty;
    issuedQtyTotal += issuedQty;
    finalBillable += breakdown.grossTotal;
    totalGst += breakdown.gstAmount;

    return {
      lineId: line.id,
      skuId: line.sku_id,
      skuName: line.sku_name,
      orderedQty,
      issuedQty,
      deltaQty,
      masterPtr,
      lineGrossTotal: breakdown.grossTotal,
      taxRate,
      lineGstAmount: breakdown.gstAmount,
      lineTaxableSubtotal: breakdown.taxableSubtotal,
    };
  });

  const roundedBillable = roundCurrency2(finalBillable);
  const roundedGst = roundCurrency2(Math.min(roundedBillable, totalGst));
  const roundedTaxable = roundCurrency2(Math.max(0, roundedBillable - roundedGst));
  const halfGst = roundCurrency2(roundedGst / 2);

  return {
    lines: summaryLines,
    orderedTotal: roundCurrency2(orderedTotal),
    orderedQty: orderedQtyTotal,
    issuedQty: issuedQtyTotal,
    finalBillableAmount: roundedBillable,
    taxableSubtotal: roundedTaxable,
    gstAmount: roundedGst,
    cgst: halfGst,
    sgst: roundCurrency2(roundedGst - halfGst),
    hasSupplyVariance: excessUnits > 0 || shortUnits > 0,
    excessUnits,
    shortUnits,
  };
}


