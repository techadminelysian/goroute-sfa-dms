export type TenantType = 'CF' | 'SUPER_STOCKIST' | 'TCD';

export interface Tenant {
  id: string;
  name: string;
  type: TenantType;
  logo_url?: string;
  accent_color: string;
  gstin: string;
  address: string;
  phone: string;
  email: string;
  created_at: string;
}

export type AccountingSystem = 'ZOHO' | 'TALLY' | 'SAP' | 'CUSTOM' | 'NONE';
export type CfsPayoutCycle = 'WEEKLY' | 'BI_WEEKLY' | 'MONTHLY';

export interface TenantSettings {
  tenant_id: string;
  credit_limit_default: number;
  credit_days_threshold: number;
  claim_recoverable_days: number;
  stock_count_frequency: 'DAILY' | 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY';
  accounting_integration: AccountingSystem;
  accounting_sync_status: 'SYNCED' | 'PENDING' | 'DISCONNECTED';
  enabled_channels: OrderChannel[];
  require_stock_gate: boolean;
  default_cfs_payout_cycle?: CfsPayoutCycle;
}

export type CompanyRelationship = 'CF' | 'SS' | 'TCD';

export interface Company {
  id: string;
  tenant_id: string;
  name: string;
  code: string;
  relationship_type: CompanyRelationship;
  gstin: string;
  contact_person: string;
  email: string;
  phone: string;
  dispatch_point_id: string; // Mandatory foreign key referencing DispatchPoint
  dispatch_point_name?: string;
  logo_url?: string | null;
}

export interface DispatchPoint {
  id: string;
  tenant_id: string;
  name: string;
  code: string;
  address: string;
  supervisor_name: string;
  phone: string;
  dispatcher_user_id?: string;
  is_central_warehouse?: boolean;
  total_crates?: number;
  available_crates?: number;
}

export type SKUType = 'SELLABLE' | 'RETURNABLE_ASSET';

export type ClaimFormulaMode =
  | 'SELLING_MINUS_BACKEND_RATE'
  | 'BELOW_LANDING'
  | 'FIXED_BACKEND_MARGIN'
  | 'SCHEME_ONLY';

export interface SKU {
  id: string;
  tenant_id: string;
  company_id: string;
  code: string;
  name: string;
  category: string;
  hsn_code: string;
  mrp: number;
  landing_price: number;
  selling_price: number;
  pts?: number; // Price to Stockist / Distributor Purchase Price
  ptr?: number; // Price to Retailer / Base Selling Price
  backend_margin_rate?: number; // Pre-agreed post-sale backend support rate (e.g. ₹70 where selling ₹80 - ₹70 = ₹10 claim)
  backend_margin_per_unit?: number; // Optional fixed per-unit backend margin support
  claim_formula_mode?: ClaimFormulaMode;
  below_cost_flag: boolean;
  expected_claim_per_unit: number;
  pack_size: string;
  tax_rate: number; // 0 | 5 | 12 | 18 | 28
  is_tax_inclusive?: boolean; // PTR / selling_price is GST-inclusive by default (true)
  is_claim_eligible?: boolean;
  claim_scheme_id?: string | null;
  effective_from?: string;
  effective_to?: string | null;
  sku_type?: SKUType;
  is_returnable_asset?: boolean;
  asset_deposit_value?: number;
}

/**
 * SKU Master entity interface with pricing and trade claim eligibility
 */
export interface SKUMaster {
  skuId: string; // UUID primary key
  productName: string;
  pts: number; // Price to Stockist / Distributor Purchase Price
  ptr: number; // Price to Retailer / Base Selling Price
  backendMarginRate?: number;
  backendMarginPerUnit?: number;
  claimFormulaMode?: ClaimFormulaMode;
  isClaimEligible: boolean; // Flag to determine claim participation
  claimSchemeId?: string | null; // Foreign key referencing trade scheme
  effectiveFrom: string; // ISO 8601 Date / Timestamp (e.g. 'YYYY-MM-DD')
  effectiveTo?: string | null; // ISO 8601 Date / Timestamp or null if active indefinitely
}

/**
 * Trade Scheme Types for FMCG Distributor Claims Calculation
 */
export type TradeSchemeType = 'PRICE_DIFF' | 'TRADE_DISCOUNT' | 'QPS' | 'FOC';

export type TradeSchemeStatus = 'ACTIVE' | 'INACTIVE';

/**
 * Calculation parameters specific to the scheme type
 */
export interface SchemeCalculationLogic {
  priceDifferenceMargin?: number; // Margin rate or flat difference for PRICE_DIFF
  tradeDiscountPercent?: number; // Discount percentage (e.g. 5 for 5%)
  tradeDiscountFlat?: number; // Flat discount per unit in currency (e.g. ₹10)
  quantityBonus?: number; // QPS bonus amount per unit (e.g. ₹5/unit on bulk slab)
  buyQuantity?: number; // Threshold quantity for QPS or FOC (e.g. Buy 10)
  freeQuantity?: number; // Free units given for FOC (e.g. Get 1 Free)
}

/**
 * Trade Scheme Configuration Master
 */
export interface TradeScheme {
  schemeId: string; // UUID primary key
  schemeName: string; // Scheme title (e.g. "Summer QPS Oil Bonanza")
  companyId: string; // Foreign key referencing company/manufacturer
  schemeType: TradeSchemeType; // Enum: PRICE_DIFF | TRADE_DISCOUNT | QPS | FOC
  calculationLogic: SchemeCalculationLogic; // Type-specific calculation variables
  validFrom: string; // ISO 8601 Date string (YYYY-MM-DD)
  validTo: string; // ISO 8601 Date string (YYYY-MM-DD)
  status: TradeSchemeStatus; // Enum: ACTIVE | INACTIVE
}

/**
 * Claims Ledger Lifecycle Status
 */
export type ClaimsLedgerStatus =
  | 'ACCUMULATING'
  | 'CLAIM_FILED'
  | 'APPROVED'
  | 'SETTLED'
  | 'REJECTED';

/**
 * Claims Ledger Collection Document Interface
 *
 * Tracks expected vs. claimed vs. settled claims per SKU, per company, per distributor across a specific period.
 * Claims accrue during the active scheme period and are settled via company credit note.
 *
 * Relationships:
 * - companyId -> companies collection document ID
 * - distributorId -> tenants / distributors collection document ID
 * - skuId -> SKUMaster (sku_master) document ID
 * - schemeId -> TradeScheme (trade_schemes) document ID
 *
 * Recommended Firestore Composite Indexes:
 * - (companyId ASC, distributorId ASC, periodStart ASC, periodEnd ASC) -> for company period queries
 * - (distributorId ASC, status ASC, periodStart DESC) -> for distributor claims overview
 * - (schemeId ASC, status ASC) -> for scheme-level reconciliation
 */
export interface ClaimsLedgerEntry {
  ledgerId: string; // Primary key (UUID / string)
  companyId: string; // Foreign key referencing Company
  distributorId: string; // Foreign key referencing Distributor / Tenant
  skuId: string; // Foreign key referencing SKU Master
  schemeId: string; // Foreign key referencing Trade Scheme
  periodStart: string; // Scheme billing period start date (ISO 8601: YYYY-MM-DD)
  periodEnd: string; // Scheme billing period end date (ISO 8601: YYYY-MM-DD)
  unitsSold: number; // Cumulative eligible units sold to retailers in the period
  expectedClaimPerUnit: number; // Claim rate per unit derived from scheme & rate gap
  totalExpectedClaim: number; // unitsSold * expectedClaimPerUnit
  claimedAmount: number; // Total amount officially filed in claim submission
  settledAmount: number; // Total amount approved & settled by company
  status: ClaimsLedgerStatus; // Current lifecycle status
  creditNoteNumber?: string | null; // Optional credit note issued by principal company upon settlement
  createdAt?: string; // Document creation timestamp (ISO 8601)
  updatedAt?: string; // Last update timestamp (ISO 8601)
}

/**
 * Type alias for ClaimsLedger
 */
export type ClaimsLedger = ClaimsLedgerEntry;

/**
 * Summary metrics of claims grouped by FMCG manufacturer / company
 */
export interface CompanyClaimSummary {
  companyId: string;
  companyName?: string;
  totalExpected: number; // Sum of all totalExpectedClaim
  totalClaimed: number; // Sum of all claimedAmount
  totalSettled: number; // Sum of all settledAmount
  pendingAmount: number; // totalExpected - totalSettled (or claimedAmount - settledAmount based on status)
  unclaimedAccrual?: number; // totalExpected - claimedAmount
  activeClaimCount?: number; // Number of open/unsettled claims
}

/**
 * Single item in an aging report breakdown
 */
export interface ClaimAgingBucketItem {
  companyId: string;
  companyName?: string;
  bucket: string; // e.g. "0-30 Days", "31-60 Days", "61-90 Days", "90+ Days"
  amount: number; // Outstanding pending claim amount in this age bracket
  claimCount?: number; // Number of claims falling in this bucket
}

/**
 * Line item in a Sales Invoice processed for claims accrual
 */
export interface InvoiceLineItemInput {
  skuId: string; // Foreign key referencing SKU Master
  quantity: number; // Quantity billed to retailer
  unitPrice: number; // Selling rate billed on invoice
}

/**
 * Sales Invoice input payload for distributor claim processing
 */
export interface SalesInvoice {
  invoiceId: string; // Unique Invoice identifier
  distributorId: string; // Distributor / Tenant ID raising the invoice
  lineItems: InvoiceLineItemInput[]; // Array of billed products
  invoiceDate: string; // ISO 8601 date string (e.g. 'YYYY-MM-DD')
  companyId?: string; // Optional principal company ID
}

/**
 * Result details for a single line item evaluated during invoice processing
 */
export interface AccruedLineItemResult {
  skuId: string;
  productName?: string;
  quantity: number;
  isClaimEligible: boolean;
  schemeId?: string | null;
  schemeName?: string;
  schemeType?: TradeSchemeType;
  priceDifference: number; // max(0, pts - ptr)
  activeDiscount: number; // Discount component per unit
  expectedClaimPerUnit: number; // (pts - ptr) + activeDiscount
  totalLineClaim: number; // quantity * expectedClaimPerUnit
  ledgerId?: string; // Claims ledger entry ID updated/inserted
  reason?: string; // e.g. "Eligible - Accrued to active period", "Skipped - Normal SKU"
}

/**
 * Summary result returned by processSalesInvoice
 */
export interface ClaimAccrualResult {
  success: boolean;
  invoiceId: string;
  distributorId: string;
  totalEligibleUnits: number;
  totalAccruedAmount: number;
  accruedItemsCount: number;
  skippedItemsCount: number;
  processedItems: AccruedLineItemResult[];
  accruedLedgerEntries: ClaimsLedgerEntry[];
  message: string;
  error?: string;
}

export type RetailerChannel = 'GT' | 'MT' | 'INSTITUTIONAL' | 'ECOMMERCE' | 'DIRECT' | 'DISTRIBUTOR';
export type RetailerPhaseStatus = 'LEAD' | 'VERIFIED' | 'ACTIVE' | 'BLOCKED';
export type DistributorChannel = 'DISTRIBUTOR' | 'INSTITUTIONAL';

export interface DistributorInstitution {
  id: string;
  tenant_id: string;
  name: string;
  code: string;
  channel: DistributorChannel;
  beat_name?: string; // 'Direct / Institutional (No Beat)'
  gstin?: string | null;
  pan_number?: string | null;
  fssai_license?: string | null;
  email?: string | null;
  address: string;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  contact_person: string;
  phone: string;
  phase_status: RetailerPhaseStatus;
  credit_limit: number;
  credit_days?: number | null;
  dispatch_point_id?: string | null;
  billing_executive_id?: string | null; // Fixed mapping: Distributor -> Billing Executive (Many-to-One)
  current_outstanding: number;
  utilized_credit?: number;
  available_credit?: number;
  remaining_credit?: number;
  fund_shortage?: number;
  onboarded_by_role?: string | null;
  onboarded_by_user_id?: string | null;
  crate_custody_balance?: number; // Running balance of standard crates held
  last_crate_return_date?: string | null;
  last_crate_issue_date?: string | null;
  created_at?: string;
  updated_at?: string;
  notes?: string | null;
}

export interface Beat {
  id: string;
  tenant_id: string;
  name: string;
  code: string;
  description?: string;
  assigned_agent_id?: string;
  assigned_agent_name?: string;
  retailer_ids: string[]; // collection of retailers in this beat (1:1 enforced)
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface Retailer {
  id: string; // nullable in orders if quick punch
  tenant_id: string;
  name: string;
  code: string;
  channel: RetailerChannel;
  beat_name: string;
  beat_id?: string;
  gstin?: string | null;
  pan_number?: string | null;
  fssai_license?: string | null;
  email?: string | null;
  address: string;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  contact_person: string;
  phone: string;
  phase_status: RetailerPhaseStatus;
  credit_limit: number;
  credit_days?: number | null;
  dispatch_point_id?: string | null;
  current_outstanding: number;
  utilized_credit?: number;
  available_credit?: number;
  remaining_credit?: number;
  fund_shortage?: number;
  onboarded_by_role?: string | null;
  onboarded_by_user_id?: string | null;
  crate_custody_balance?: number; // Running balance of standard crates held
  last_crate_return_date?: string | null; // ISO 8601 or YYYY-MM-DD
  last_crate_issue_date?: string | null;
  created_at?: string;
}

export type OrderChannel = 'GT' | 'MT' | 'INSTITUTIONAL' | 'ECOMMERCE' | 'DIRECT' | 'DISTRIBUTOR';
export type OrderStatus =
  | 'PENDING_VERIFICATION'
  | 'PUNCHED'
  | 'VERIFIED'
  | 'VERIFIED_BY_BILLING'
  | 'CONFIRMED'
  | 'PO_GENERATED'
  | 'READY_FOR_DISPATCH'
  | 'PUNCHED_TO_PRINCIPAL'
  | 'PRINCIPAL_DISPATCHED'
  | 'CLEARED'
  | 'FLAGGED'
  | 'APPROVED'
  | 'DISPATCHED'
  | 'DELIVERED'
  | 'INVOICED'
  | 'VERIFIED_AND_INVOICED'
  | 'CANCELLED';

export interface PrinciplePOItem {
  sku_id: string;
  sku_code: string;
  sku_name: string;
  pack_size: string;
  total_quantity: number;
  demanded_quantity?: number;
  purchase_price: number; // Master purchase price / landing price
  master_landing_price?: number;
  total_amount: number;
  verified_rate: boolean;
  is_rate_verified?: boolean;
}

export type POStatus =
  | 'DRAFT'
  | 'RATES_VERIFIED'
  | 'SUBMITTED_TO_PRINCIPLE'
  | 'DISPATCHED_BY_PRINCIPLE'
  | 'INWARDED_AT_DEPOT'
  | 'CANCELLED';

export interface PrinciplePurchaseOrder {
  id: string;
  po_number: string;
  tenant_id: string;
  company_id: string;
  company_name: string;
  company_code: string;
  status: POStatus;
  created_at: string;
  submitted_at?: string | null;
  dispatched_at?: string | null;
  inwarded_at?: string | null;
  items: PrinciplePOItem[];
  total_quantity: number;
  total_amount: number;
  linked_order_ids: string[];
  source_order_ids?: string[];
  notes?: string;
  gate_verified_by?: string;
  transporter_lr_no?: string | null;
  vehicle_no?: string | null;
  depot_id?: string;
  challan_photo_url?: string | null;
}

export type NotificationType =
  | 'VERIFIED_PARALLEL_ALERT'
  | 'PO_SUBMITTED'
  | 'ORDER_CONFIRMED_PO_SUBMITTED'
  | 'ORDER_CONFIRMED_DEPOT_STOCK'
  | 'READY_FOR_PICKUP'
  | 'PRINCIPLE_DISPATCH'
  | 'INWARD_COMPLETED'
  | 'OUTWARD_ALLOCATED'
  | 'ORDER_CANCELLED_CREDIT_LIMIT'
  | 'ORDER_AMENDED_PARTIAL_APPROVAL'
  | 'ORDER_VERIFIED_LOCKED'
  | 'REMITTANCE_VERIFIED'
  | 'CREDIT_NOTE_PENDING_APPROVAL'
  | 'CREDIT_NOTE_APPROVED'
  | 'CREDIT_NOTE_REJECTED'
  | 'PAYMENT_VERIFIED'
  | 'PAYMENT_SHORT_RECEIPT_PENDING'
  | 'PAYMENT_SHORT_RECEIPT_APPROVED'
  | 'PAYMENT_SHORT_RECEIPT_REJECTED'
  | 'STOCK_CORRECTION_PENDING'
  | 'STOCK_CORRECTION_APPROVED'
  | 'STOCK_CORRECTION_REJECTED'
  | 'ORDER_ISSUED_QTY_UPDATED'
  | 'MARGIN_PAYOUT_REQUESTED'
  | 'MARGIN_PAYOUT_APPROVED'
  | 'MARGIN_PAYOUT_REJECTED'
  | 'MARGIN_PAYOUT_PAID'
  | 'PARTIAL_DELIVERY_LOGGED'
  | 'INWARD_VARIANCE_LOGGED'
  | 'DELIVERY_QTY_ADJUSTED'
  | 'CLAIM_RAISED'
  | 'CLAIM_SETTLED'
  | 'CLAIM_REJECTED'
  | 'CLAIM_EXPORTED'
  | 'BE_DELEGATION_UPDATED';

export interface WorkflowNotification {
  id: string;
  timestamp: string;
  created_at?: string;
  tenant_id?: string;
  title: string;
  message: string;
  type: NotificationType;
  target_roles: (UserRole | 'ALL')[];
  target_user_id?: string; // Target specific CA / Sales Rep / user for push alerts
  related_entity_id?: string;
  related_entity_type?: 'ORDER' | 'PURCHASE_ORDER' | 'STOCK_LEDGER' | 'REMITTANCE' | 'CREDIT_NOTE_REQUEST' | 'PAYMENT' | 'STOCK_CORRECTION_REQUEST' | 'MARGIN_PAYOUT_REQUEST' | 'CLAIM';
  order_id?: string;
  order_number?: string;
  retailer_name?: string;
  company_name?: string;
  dispatch_point_id?: string | null;
  dispatch_point_name?: string | null;
  dispatch_point_address?: string | null;
  dispatch_point_phone?: string | null;
  is_read?: boolean;
  metadata?: Record<string, any>;
}

export interface OrderItemSnapshot {
  line_id: string;
  sku_id: string;
  sku_name: string;
  quantity: number;
  unit_price: number;
  total: number;
  company_id?: string;
}

export interface OrderAmendmentItem {
  sku_id: string;
  sku_name: string;
  action: 'ADDED' | 'REMOVED' | 'MODIFIED';
  original_qty: number;
  verified_qty: number;
  unit_price: number;
  amended_by: string;
  amended_at: string;
  amendment_reason: string;
}

export interface OrderLine {
  id: string;
  tenant_id: string;
  order_id: string;
  sku_id: string;
  sku_name: string;
  quantity: number; // Ordered quantity by CA / CFS / Distributor
  ordered_qty?: number; // Explicit preserved original ordered quantity before dispatcher supply variance
  verified_quantity?: number; // Quantity verified / amended by Billing Executive (pre-PO only)
  issued_qty?: number | null; // Actual physical quantity issued by Dispatcher (locks post-delivery billing)
  issued_quantity?: number | null; // Android mirror alias for issued_qty
  expected_qty?: number | null; // Immutable expected snapshot at delivery entry
  delivered_qty?: number | null; // Actual delivered qty recorded at offline/field delivery
  undelivered_qty?: number | null; // expected_qty - delivered_qty (remains in spoke depot stock)
  short_delivery_reason?: string | null;
  is_amended?: boolean; // Flag set if verified_quantity != quantity
  unit_price: number;
  landing_price: number;
  total: number;
  discount_percentage?: number;
  discount_amount?: number;
  principal_discount_slab?: string;
  is_below_cost: boolean;
  expected_claim_total: number;
  tax_rate?: number;
  gst_percent?: number;
  tax_amount?: number;
  gst_amount?: number;
  taxable_subtotal?: number;
  is_tax_inclusive?: boolean;
  company_id?: string;
  company_name?: string;
}

export type OrderInvoicingType = 'UNREGISTERED_CASH' | 'REGISTERED_GST';

export interface Order {
  id: string;
  tenant_id: string;
  order_number: string;
  channel: OrderChannel;
  company_id: string;
  company_ids?: string[];
  retailer_id: string | null; // Nullable for quick unverified punch
  retailer_name_raw: string;
  beat_id?: string;
  beat_name: string;
  dispatch_point_id: string; // Mapped DP ID (Fixed assignment from Principal Company)
  dispatch_point_name?: string | null; // Denormalized DP name for instant Sales Rep pickup display
  billing_executive_id?: string | null; // Mapped BE ID (Fixed assignment from CFS, Sales Executive, or Distributor)
  order_source_role?: 'COMMISSION_AGENT' | 'SALES_EXECUTIVE' | 'DISTRIBUTOR' | 'BE_DIRECT' | string;
  order_raiser_name?: string;
  created_by_user_id: string;
  commission_agent_id?: string | null;
  commission_agent_name?: string;
  cfs_user_id?: string | null;
  distributor_id?: string | null;
  party_id?: string | null;
  order_date: string;
  delivery_date: string;
  created_at?: string;
  updated_at?: string;
  status: OrderStatus;
  total_amount: number;
  original_total_amount?: number; // Pre-amendment total amount
  final_billable_amount?: number; // Locked issued_qty x Admin Master PTR post-dispatch billable amount
  total_payable?: number;
  tax_amount: number;
  gst_amount?: number;
  taxable_subtotal?: number;
  gross_subtotal?: number;
  is_tax_inclusive?: boolean;
  lines: OrderLine[];
  original_items?: OrderItemSnapshot[];
  be_amended_items?: OrderAmendmentItem[];
  invoice_id?: string | null;
  has_below_cost_lines: boolean;
  
  // Credit limit validation & BE verification
  credit_limit_exceeded?: boolean; // True if (Current Outstanding + New Order Gross) > Retailer Credit Limit
  exposure_variance?: number; // Amount exceeded beyond approved credit limit
  approved_credit_limit_snapshot?: number;
  retailer_outstanding_snapshot?: number;
  be_approval_reason?: string | null; // e.g. "Post-dated cheque received #88192"
  verified_by_user_id?: string | null;
  verified_by_name?: string | null;
  verified_at?: string | null;
  cancelled_reason?: string | null;
  is_locked?: boolean; // Locked once verified by BE, preventing CA edits or deletions

  // Order invoicing classification marked by BE upon verification
  order_invoicing_type?: OrderInvoicingType | null;

  exception_flag?: string | null;
  exception_comment?: string | null;
  source_type?: 'GT_AGENT' | 'OFFICE_STAFF' | 'APP_DIRECT_IMPORT' | 'BE_DIRECT';
  notes?: string;
  is_direct_be_order?: boolean;
  company_discount_slabs?: Record<string, { company_id: string; company_name: string; slab_name: string; discount_percent: number }>;
  crates_issued?: number;
  crates_returned?: number;
  fulfillment_source?: 'PRINCIPAL_PO' | 'DEPOT_STOCK' | null;
  parent_order_id?: string | null;
  client_request_id?: string | null;
  split_sequence?: number;
  po_punched_company_ids?: string[];
  po_ids_by_company?: Record<string, string>;
  partial_inward_warning?: boolean;
  inward_short_supply_notes?: string | null;
  dispatched_at?: string | null;
  picked_up_at?: string | null;
  picked_up_by_user_id?: string | null;
  delivered_at?: string | null;
  delivered_by?: string | null;
  delivery_proof_ref?: string | null;
  delivery_proof_photo_url?: string | null;
  delivery_notes?: string | null;
  delivery_modified?: boolean;
  delivery_modified_by?: string | null;
  delivery_modified_by_role?: string | null;
  delivery_modified_at?: string | null;
  short_delivery_reason?: string | null;
  excess_delivery_reason?: string | null;
  undelivered_total_qty?: number | null;
  variance_reviewed_by?: string | null;
  variance_reviewed_at?: string | null;
  invoiced_at?: string | null;
  confirmed_at?: string | null;
  dispatch_date?: string | null;
  dispatch_batch_id?: string | null;
  is_credit_note_discount?: boolean;
  credit_note_discount_amount?: number;
  credit_note_number?: string | null;
  credit_note_reason?: string | null;
  firestore_doc_id?: string;
}

export type StockEntryType =
  | 'INWARD'
  | 'DISPATCH_OUT'
  | 'CLOSING_TRANSFER_OUT'
  | 'CLOSING_TRANSFER_IN'
  | 'INWARD_CORRECTION'
  | 'DISPATCH_CORRECTION'
  | 'ADJUSTMENT_DAMAGE'
  | 'RETURN';
export type RecipientType = 'SUB_DISTRIBUTOR' | 'INSTITUTION' | 'COMMISSION_AGENT' | 'FIELD_SALES_REP' | 'DELIVERY_VAN' | 'DELIVERY_EXECUTIVE' | 'PRINCIPAL_SUPPLIER';
export type AckStatus = 'PENDING' | 'RECEIVED' | 'DISPUTED';
export type AckType = 'DIGITAL_SIGNATURE' | 'PAPER_PHOTO' | 'APP_CONFIRM';

export interface StockLedgerEntry {
  id: string;
  tenant_id: string;
  dispatch_point_id: string;
  company_id?: string;
  sku_id: string;
  entry_type: StockEntryType;
  quantity: number;
  delta_quantity?: number | null; // Signed stock delta for immutable INWARD_CORRECTION / DISPATCH_CORRECTION entries
  correction_request_id?: string | null;
  original_entry_id?: string | null;
  expected_quantity?: number;
  variance_quantity?: number;
  variance_reason?: string;
  reference_doc_type: 'ORDER' | 'INWARD_CHALLAN' | 'AUDIT' | 'TRANSFER_NOTE' | 'GATE_PASS' | 'STOCK_CORRECTION';
  reference_doc_id: string;
  vehicle_number?: string;
  recipient_type?: RecipientType;
  recipient_id?: string;
  recipient_name?: string;
  linked_order_id?: string;
  po_id?: string | null;
  source_dispatch_point_id?: string | null;
  target_dispatch_point_id?: string | null;
  transfer_id?: string | null;
  timestamp: string;
  performed_by_user_id: string;
  dispatcher_name?: string;
  notes: string;
  ack_status?: AckStatus;
  ack_type?: AckType;
  ack_by_user_name?: string;
  ack_timestamp?: string;
  proof_image_url?: string;
  signature_svg?: string;
  dispute_reason?: string;
  variance_reviewed_by?: string | null;
  variance_reviewed_at?: string | null;
}

export type InwardReceiptStatus = 'PENDING' | 'IN_TRANSIT' | 'INWARDED' | 'CANCELLED';

export interface InwardReceiptItem {
  sku_id: string;
  sku_code: string;
  sku_name: string;
  pack_size: string;
  expected_quantity: number;
  received_quantity: number;
  purchase_price: number;
  total_amount: number;
  variance_reason?: string | null;
}

export interface InwardReceipt {
  id: string;
  tenant_id: string;
  dispatch_point_id: string;
  dispatch_point_name?: string | null;
  po_id: string;
  po_number: string;
  company_id: string;
  company_name: string;
  company_code?: string;
  status: InwardReceiptStatus;
  items: InwardReceiptItem[];
  total_quantity: number;
  total_received_quantity?: number | null;
  total_amount: number;
  linked_order_ids: string[];
  transporter_lr_no?: string | null;
  vehicle_no?: string | null;
  challan_photo_url?: string | null;
  proof_image_url?: string | null;
  created_at: string;
  updated_at?: string;
}

export type DispatchAllocationStatus = 'QUEUED' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED';

export interface DispatchAllocationLine {
  line_id: string;
  sku_id: string;
  sku_code?: string;
  sku_name: string;
  quantity: number;
  ordered_qty?: number;
  issued_qty?: number | null;
  issued_quantity?: number | null;
  unit_price: number;
  total: number;
  company_id?: string;
}

export interface DispatchAllocation {
  id: string;
  tenant_id: string;
  dispatch_point_id: string;
  dispatch_point_name?: string | null;
  dispatch_batch_id: string;
  dispatch_date: string;
  order_id: string;
  order_number: string;
  status: DispatchAllocationStatus;
  fulfillment_source?: 'PRINCIPAL_PO' | 'DEPOT_STOCK' | null;
  retailer_id: string | null;
  retailer_name: string;
  order_source_role?: string;
  created_by_user_id?: string | null;
  commission_agent_id?: string | null;
  billing_executive_id?: string | null;
  company_id: string;
  company_ids?: string[];
  total_quantity: number;
  total_amount: number;
  lines: DispatchAllocationLine[];
  confirmed_at?: string | null;
  dispatched_at?: string | null;
  delivered_at?: string | null;
  delivered_by?: string | null;
  updated_at?: string;
}

export type StockTransferStatus = 'INITIATED' | 'IN_TRANSIT' | 'RECEIVED' | 'COMPLETED' | 'CANCELLED';

export interface StockTransferItem {
  sku_id: string;
  sku_code?: string;
  sku_name: string;
  quantity: number;
  sent_qty?: number;
  received_at_central_qty?: number;
  company_id?: string;
}

export interface StockTransfer {
  id: string;
  tenant_id: string;
  transfer_number: string;
  source_dispatch_point_id: string;
  source_dispatch_point_name?: string | null;
  target_dispatch_point_id: string;
  target_dispatch_point_name?: string | null;
  status: StockTransferStatus;
  transfer_date: string;
  items: StockTransferItem[];
  total_quantity: number;
  sent_qty?: number;
  received_at_central_qty?: number;
  initiated_by_user_id?: string | null;
  received_by_user_id?: string | null;
  proof_image_url?: string | null;
  discrepancy_notes?: string | null;
  notes?: string;
  created_at: string;
  completed_at?: string | null;
  updated_at?: string;
}

export type StockCorrectionType = 'INWARD' | 'DISPATCH';
export type StockCorrectionStatus = 'PENDING_ADMIN_APPROVAL' | 'APPROVED' | 'REJECTED';

export interface StockCorrectionRequest {
  id: string;
  tenant_id: string;
  dispatch_point_id: string;
  dispatch_point_name?: string | null;
  correction_type: StockCorrectionType;
  reference_doc_id: string;
  reference_doc_number?: string | null;
  original_ledger_entry_id?: string | null;
  order_id?: string | null;
  order_number?: string | null;
  inward_receipt_id?: string | null;
  sku_id: string;
  sku_name: string;
  original_qty: number;
  corrected_qty: number;
  delta_qty: number;
  reason: string;
  proof_image_url?: string | null;
  status: StockCorrectionStatus;
  requested_by_user_id: string;
  requested_by_name: string;
  requested_by_role?: UserRole | string;
  requested_at: string;
  reviewed_by_user_id?: string | null;
  reviewed_by_name?: string | null;
  reviewed_by_role?: UserRole | string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
  resulting_ledger_entry_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

export type InvoiceType = 'REGISTERED_GST' | 'CASH_NON_GST';
export type InvoiceStatus = 'UNPAID' | 'PARTIAL' | 'PAID' | 'OVERDUE';
export type CreditNoteApprovalStatus = 'PENDING_ADMIN_APPROVAL' | 'APPROVED' | 'REJECTED';
export type CreditNoteRequestSource = 'INVOICE_TIME_DISCOUNT' | 'POST_INVOICE_CREDIT_NOTE';

export interface Invoice {
  id: string;
  tenant_id: string;
  invoice_number: string;
  invoice_type: InvoiceType;
  order_id: string;
  company_id: string;
  retailer_id: string | null;
  retailer_name: string;
  cfs_user_id?: string | null;
  dispatch_point_id: string;
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  gross_amount?: number;
  discount_type?: 'NONE' | 'FLAT' | 'PERCENT';
  discount_value?: number;
  total_amount: number;
  paid_amount: number;
  status: InvoiceStatus;
  invoice_date: string;
  due_date: string;
  created_at?: string;
  credit_days?: number | null;
  is_locked?: boolean;
  verified_by?: string;
  verified_at?: string;
  e_way_bill_no?: string;
  irn_no?: string;
  zoho_synced?: boolean;
  zoho_exported_at?: string | null;
  is_credit_note_discount?: boolean;
  credit_note_discount_amount?: number;
  credit_note_number?: string | null;
  credit_note_reason?: string | null;
  discount_approval_status?: CreditNoteApprovalStatus | null;
  pending_discount_request_id?: string | null;
  pending_discount_amount?: number | null;
  pending_discount_type?: 'FLAT' | 'PERCENT' | null;
  pending_discount_value?: number | null;
  pending_credit_note_number?: string | null;
  pending_discount_reason?: string | null;
  pending_discount_requested_by?: string | null;
  pending_discount_requested_at?: string | null;
  discount_approved_by_user_id?: string | null;
  discount_approved_by_name?: string | null;
  discount_approved_at?: string | null;
  discount_rejected_reason?: string | null;
}

export interface CreditNoteRequest {
  id: string;
  tenant_id: string;
  source_type: CreditNoteRequestSource;
  invoice_id: string;
  invoice_number: string;
  order_id?: string | null;
  order_number?: string | null;
  party_id: string | null;
  party_name: string;
  gross_amount: number;
  discount_type?: 'FLAT' | 'PERCENT';
  discount_value?: number;
  discount_amount?: number;
  requested_discount_amount: number;
  proposed_net_amount: number;
  credit_note_number: string;
  reason: string;
  status: CreditNoteApprovalStatus;
  requested_by_user_id: string;
  requested_by_name: string;
  requested_by_role: UserRole | string;
  requested_at: string;
  reviewed_by_user_id?: string | null;
  reviewed_by_name?: string | null;
  reviewed_by_role?: UserRole | string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
  created_at?: string;
  updated_at?: string;
}

export type ClaimType = 'SCHEME_MARGIN' | 'DAMAGE_EXPIRY' | 'PRICE_DIFFERENCE' | 'PROMOTIONAL';
export type ClaimStatus = 'RAISED' | 'SUBMITTED' | 'UNDER_REVIEW' | 'SETTLED' | 'REJECTED';
export type ClaimSourceType = 'INVOICE' | 'ORDER' | 'INWARD_VARIANCE' | 'DAMAGE_STOCK' | 'MANUAL';

export interface ClaimLine {
  sku_id: string;
  sku_code?: string;
  sku_name: string;
  quantity: number;
  landing_price?: number;
  selling_rate?: number;
  backend_margin_rate?: number;
  rate_per_unit: number;
  line_claim_amount: number;
  reason?: string;
}

export interface Claim {
  id: string;
  tenant_id: string;
  claim_number: string;
  company_id: string;
  company_name: string;
  sku_id: string;
  sku_name: string;
  invoice_id: string;
  claim_type: ClaimType;
  quantity: number;
  rate_per_unit: number;
  claim_amount: number;
  status: ClaimStatus;
  raised_date: string;
  submitted_date: string | null;
  settled_date: string | null;
  is_leakage_flagged: boolean; // Auto flagged if selling price < landing price with no matching claim or overdue within window
  source_type?: ClaimSourceType;
  source_reference_ids?: string[];
  dispatch_point_id?: string;
  lines?: ClaimLine[];
  approved_amount?: number;
  settled_amount?: number;
  credit_note_number?: string;
  credit_note_date?: string;
  short_claim_reason?: string;
  rejection_reason?: string;
  proof_image_urls?: string[];
  notes?: string;
}

export type PaymentMode = 'UPI' | 'NEFT_RTGS' | 'CHEQUE' | 'CASH';
export type PaymentPurpose = 'PARTY_CREDIT_SETTLEMENT' | 'SALES_REP_REMITTANCE';
export type PaymentDiscrepancyStatus =
  | 'NONE'
  | 'OVER_RECEIPT_VERIFIED'
  | 'SHORT_RECEIPT_APPROVAL'
  | 'SHORT_RECEIPT_APPROVED'
  | 'SHORT_RECEIPT_REJECTED';

export type PaymentAuditAction =
  | 'SUBMITTED'
  | 'VERIFIED_EXACT'
  | 'VERIFIED_OVER_RECEIPT'
  | 'SUBMITTED_SHORT_RECEIPT_FOR_APPROVAL'
  | 'ADMIN_APPROVED_SHORT_RECEIPT'
  | 'ADMIN_REJECTED_SHORT_RECEIPT'
  | 'FLAGGED'
  | 'UNFLAGGED';

export interface PaymentAuditLogEntry {
  id: string;
  payment_id: string;
  tenant_id?: string;
  actor_id?: string;
  actor_user_id?: string;
  actor_name?: string;
  actor_role: UserRole | string;
  action: PaymentAuditAction;
  submitted_amount: number;
  verified_amount?: number | null;
  variance?: number | null;
  reason?: string | null;
  mismatch_reason?: string | null;
  notes?: string | null;
  verification_note?: string | null;
  previous_status?: Payment['status'] | string;
  next_status?: Payment['status'] | string;
  timestamp?: string;
  created_at?: string;
}

export interface PaymentAllocation {
  invoice_id: string;
  invoice_number: string;
  amount: number;
}

export interface Payment {
  id: string;
  tenant_id: string;
  payment_number: string;
  payment_purpose?: PaymentPurpose; // Omitted defaults to PARTY_CREDIT_SETTLEMENT
  retailer_id: string | null; // For SALES_REP_REMITTANCE, holds the Sales Rep User.id or party ref
  retailer_name: string;
  remitted_by_user_id?: string | null; // Sales Rep User.id for SALES_REP_REMITTANCE
  remitted_by_name?: string | null;
  linked_order_ids?: string[] | null; // Optional order tags for running-balance remittance
  amount: number; // Effective ledger-credited amount (initially equals submitted_amount; updates to verified_amount once verified)
  submitted_amount?: number; // Immutable original amount claimed by payer / field collector
  verified_amount?: number | null; // Actual amount received & verified in bank/cash (or proposed during PENDING_ADMIN_APPROVAL)
  amount_variance?: number | null; // verified_amount - submitted_amount
  mismatch_reason?: string | null;
  verification_note?: string | null;
  discrepancy_status?: PaymentDiscrepancyStatus | null;
  submitted_by_user_id?: string | null;
  submitted_by_name?: string | null;
  short_receipt_requested_by_user_id?: string | null;
  short_receipt_requested_by_name?: string | null;
  short_receipt_requested_at?: string | null;
  verification_audit_log?: PaymentAuditLogEntry[];
  payment_mode: PaymentMode;
  reference_number: string; // UTR / UPI Ref / Cheque # / Cash Receipt #
  payment_date: string;
  matched_invoice_id: string | null;
  allocations?: PaymentAllocation[];
  status: 'VERIFIED' | 'PENDING' | 'PENDING_ADMIN_APPROVAL' | 'FLAGGED' | 'REJECTED';
  collector_id?: string | null;
  collector_name?: string; // e.g. 'Agent Amit Kumar', 'Institutional Direct', 'Office Staff'
  utr_number?: string | null;
  party_id?: string | null;
  proof_url?: string; // e.g. 'UPI_Screenshot_Ref_90123.png'
  flag_reason?: string | null;
  verified_by_user_id?: string | null;
  verified_at?: string | null;
  bank_name?: string | null;
  cash_status?: 'IN_SAFE' | 'BANKED';
  notes?: string;
  created_at?: string;
}

export type UserRole = 'ADMIN' | 'SUB_ADMIN' | 'BILLING' | 'ORDER_PUNCHER' | 'DISPATCHER' | 'ACCOUNTANT' | 'DISTRIBUTOR' | 'SALES_EXECUTIVE' | 'COMMISSION_AGENT' | 'DELIVERY_VAN_EXECUTIVE';

export interface User {
  id: string;
  user_code?: string;
  tenant_id: string;
  name: string;
  email?: string;
  mobile_number?: string;
  password_hash?: string;
  salt?: string;
  role: UserRole;
  company_scope: string[]; // empty means all companies
  dispatch_point_id: string | null;
  beat_id?: string | null; // Primary assigned FMCG Beat
  beat_name?: string | null;
  assigned_beat_ids?: string[]; // Multiple beats assigned (1 CA -> N Beats)
  billing_executive_id?: string | null; // Fixed mapping: CFS/Commission Agent, Sales Executive, or Distributor -> Billing Executive (Many-to-One)
  leave_status?: 'ACTIVE' | 'ON_LEAVE';
  delegate_be_id?: string | null;
  leave_reason?: string | null;
  leave_until?: string | null;
  delegated_at?: string | null;
  delegated_by?: string | null;
  platform: 'WEB' | 'MOBILE' | 'BOTH';
  is_active?: boolean;
  can_manage_tenant_settings?: boolean;
  can_access_onboarding?: boolean;
  is_platform_admin?: boolean;
  credit_limit?: number;
  current_outstanding?: number;
  utilized_credit?: number;
  available_credit?: number;
  remaining_credit?: number;
  fund_shortage?: number;
  credit_gate_enabled?: boolean;
  distributor_id?: string | null;
  monthly_sales_target?: number; // Admin-assigned monthly sales target in INR for SALES_EXECUTIVE
  target_month?: string | null; // Optional YYYY-MM tag
  pending_remittance?: number; // Cached live stock-pickup pending cash remittance for SALES_EXECUTIVE
  cfs_margin_rate_percent?: number; // Master default CFS margin % for COMMISSION_AGENT
  cfs_company_margin_rates?: Record<string, number>; // Optional per-company margin % overrides for COMMISSION_AGENT
  cfs_payout_cycle?: CfsPayoutCycle; // Payout cycle cadence for COMMISSION_AGENT
  crate_custody_balance?: number; // Running balance of standard crates held in transit/van
  last_crate_return_date?: string | null;
  last_crate_issue_date?: string | null;
  account_summary?: AccountSummary; // Centralized real-time mirror summary for Android/Web
  last_login_at?: string;
  firestore_doc_id?: string;
}

export interface AccountSummaryMargin {
  total_earned: number;
  locked_margin: number;
  eligible_margin: number;
  pending_approval_margin: number;
  approved_margin: number;
  paid_margin: number;
  margin_rate_percent: number;
  payout_cycle: CfsPayoutCycle;
}

export interface AccountSummary {
  verified_order_value: number;
  gross_order_payable: number;
  total_liability: number;
  available_credit: number;
  credit_limit: number;
  remittance_collected: number;
  pending_remittance: number;
  crate_custody_balance?: number;
  margin_summary: AccountSummaryMargin;
  updated_at: string;
}

export type SalesRepRemittanceEntryType =
  | 'STOCK_PICKUP_DEBIT'
  | 'REMITTANCE_VERIFIED_CREDIT'
  | 'STOCK_RETURN_CREDIT'
  | 'ADMIN_ADJUSTMENT';

export interface SalesRepRemittanceEntry {
  id: string;
  tenant_id: string;
  sales_rep_id: string;
  sales_rep_name: string;
  entry_type: SalesRepRemittanceEntryType;
  order_id?: string | null;
  order_number?: string | null;
  payment_id?: string | null;
  payment_number?: string | null;
  linked_order_ids?: string[] | null;
  dispatch_point_id?: string | null;
  dispatch_point_name?: string | null;
  debit_amount: number;
  credit_amount: number;
  balance_after: number;
  notes?: string;
  created_by_user_id?: string | null;
  created_by_name?: string | null;
  created_at: string;
}

export type PartyLedgerEntryType =
  | 'ORDER_DEBIT'
  | 'ORDER_AMEND_ADJUSTMENT'
  | 'ORDER_CANCELLATION_REVERSAL'
  | 'PAYMENT_CREDIT'
  | 'CREDIT_NOTE_DISCOUNT';

export interface PartyLedgerEntry {
  id: string;
  tenant_id: string;
  party_id: string;
  user_code?: string | null;
  party_kind: 'RETAILER' | 'DISTRIBUTOR_INSTITUTION' | 'USER';
  party_name: string;
  entry_type: PartyLedgerEntryType;
  order_id?: string | null;
  order_number?: string | null;
  invoice_id?: string | null;
  invoice_number?: string | null;
  payment_id?: string | null;
  payment_number?: string | null;
  debit_amount: number;
  credit_amount: number;
  balance_after: number;
  credit_limit_snapshot: number;
  remaining_credit_after: number;
  fund_shortage_after: number;
  is_credit_note_discount?: boolean;
  credit_note_number?: string | null;
  notes?: string;
  created_by_user_id?: string | null;
  created_by_name?: string | null;
  created_at: string;
}

export type CfsMarginLedgerEntryType = 'ORDER_MARGIN_ACCRUED' | 'PAYOUT_RELEASED';

export type CfsMarginLedgerStatus =
  | 'LOCKED_UNPAID_INVOICE'
  | 'ELIGIBLE_FOR_PAYOUT'
  | 'REQUESTED'
  | 'APPROVED_FOR_PAYOUT'
  | 'PAID';

export type MarginPayoutMode = 'NEFT_RTGS' | 'UPI' | 'CHEQUE' | 'CASH';

export interface CfsMarginLedgerEntry {
  id: string; // Deterministic: cml_<invoice_id> or cml_payout_<request_id>
  tenant_id: string;
  cfs_user_id: string;
  cfs_user_code?: string | null;
  cfs_name: string;
  entry_type: CfsMarginLedgerEntryType;
  order_id?: string | null;
  order_number?: string | null;
  invoice_id?: string | null;
  invoice_number?: string | null;
  company_id?: string | null;
  company_name?: string | null;
  retailer_id?: string | null;
  retailer_name?: string | null;
  gross_order_amount: number;
  margin_rate_percent: number;
  earned_margin?: number; // Canonical snake_case alias for accrued margin (= credit_amount)
  credit_amount: number; // Accrued margin (+)
  debit_amount: number;  // Payout released (-)
  status: CfsMarginLedgerStatus;
  payout_request_id?: string | null;
  payout_mode?: MarginPayoutMode | null;
  utr_number?: string | null;
  utr_reference?: string | null; // Canonical snake_case alias for utr_number
  payout_date?: string | null;
  paid_at?: string | null; // Canonical snake_case ISO/date timestamp when PAID
  notes?: string;
  unlocked_at?: string | null;
  created_by_user_id?: string | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at?: string;
}

export type MarginPayoutRequestStatus =
  | 'PENDING_ADMIN_APPROVAL'
  | 'APPROVED_FOR_PAYOUT'
  | 'REJECTED'
  | 'PAID';

export interface MarginPayoutRequest {
  id: string; // Deterministic: mpr_<id>
  tenant_id: string;
  request_number: string;
  cfs_user_id: string;
  cfs_user_code?: string | null;
  cfs_name: string;
  payout_cycle: CfsPayoutCycle;
  ledger_entry_ids: string[];
  order_ids: string[];
  invoice_ids: string[];
  total_gross_amount: number;
  total_margin_amount: number;
  total_payout_amount?: number; // Canonical snake_case alias for total_margin_amount
  status: MarginPayoutRequestStatus;
  requested_by_user_id: string;
  requested_by_name: string;
  requested_by_role?: UserRole | string;
  requested_at: string;
  reviewed_by_user_id?: string | null;
  reviewed_by_name?: string | null;
  reviewed_by_role?: UserRole | string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
  disbursed_by_user_id?: string | null;
  disbursed_by_name?: string | null;
  payout_mode?: MarginPayoutMode | null;
  utr_number?: string | null;
  utr_reference?: string | null; // Canonical snake_case alias for utr_number
  payout_date?: string | null;
  paid_at?: string | null; // Canonical snake_case ISO/date timestamp when PAID
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface CfsMarginSummary {
  cfs_user_id: string;
  cfs_user_code?: string | null;
  cfs_name: string;
  margin_rate_percent: number;
  company_margin_rates?: Record<string, number>;
  payout_cycle: CfsPayoutCycle;
  total_earned?: number;
  locked_margin: number;
  eligible_margin: number;
  pending_approval_margin: number;
  approved_ready_margin: number;
  paid_margin_total: number;
  net_unpaid_margin_balance: number;
  total_gross_sales_invoiced: number;
  locked_count: number;
  eligible_count: number;
  requested_count: number;
  approved_count: number;
  paid_count: number;
}

export interface AuthSession {
  token: string;
  user: User;
  expires_at: string;
}

export interface LoginResponse {
  success: boolean;
  message?: string;
  token?: string;
  user?: User;
  error?: string;
  locked_until?: string;
}

export interface PasswordResetRequestResponse {
  success: boolean;
  message: string;
  sms_sent: boolean;
  masked_mobile?: string;
  dev_sms_token?: string; // Provided in dev preview for ease of testing
}

export interface PasswordResetConfirmResponse {
  success: boolean;
  message: string;
  error?: string;
}

export interface AdminResetUserPasswordResponse {
  success: boolean;
  message?: string;
  new_password?: string;
  user?: Partial<User>;
  error?: string;
}

/**
 * Returnable Asset (Crate / Empties) Ledger Model
 * Tracks physical custody independently of sales revenue & GST
 */
export type AssetMovementType = 'ISSUED' | 'RETURNED' | 'AUDIT_ADJUSTMENT';
export type AssetHolderType = 'COMMISSION_AGENT' | 'AGENT' | 'RETAILER' | 'DISTRIBUTOR' | 'DISPATCH_POINT';

export interface ReturnableAssetLedgerEntry {
  id: string; // ledger_entry_id (PK)
  tenant_id: string;
  asset_sku_id: string; // FK -> SKU
  asset_name: string; // Default: 'Standard Crate'
  holder_type: AssetHolderType; // 'COMMISSION_AGENT' | 'RETAILER' | 'DISTRIBUTOR' | 'DISPATCH_POINT'
  holder_id: string; // FK -> User.id, DistributorInstitution.id, Retailer.id, or DispatchPoint.id
  holder_name: string;
  movement_type: AssetMovementType; // 'ISSUED' (debit custody) | 'RETURNED' (credit custody)
  quantity: number;
  dispatch_point_id?: string | null; // FK -> DispatchPoint
  linked_order_id?: string | null; // FK -> Order (when issued/returned during delivery)
  linked_order_number?: string | null;
  timestamp: string; // ISO 8601
  recorded_by_user_id: string;
  recorded_by_user_name?: string;
  running_balance: number; // Snapshot balance after this entry
  notes?: string;
}

// Business Rules & Aging Thresholds for Crates
export const CRATE_AGING_WARNING_DAYS = 10;
export const CRATE_AGING_CRITICAL_DAYS = 15;
export const CRATE_HIGH_DEFICIT_THRESHOLD = 30;
export const DEFAULT_CRATE_DEPOSIT_VALUE = 250; // ₹250 standard nominal value per crate

// Application UI Theme Type
export type AppTheme = 'light' | 'dark';

// Mobile UI Language Type
export type AppLanguage = 'en' | 'hi';

