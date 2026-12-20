# FIRESTORE_SCHEMA_CONTRACT.md

**Version:** `1.9.0`  
**Shared Cloud Firestore Database:** `goroute-sfa-dms`  
**Scope:** Canonical cross-repository contract between the **Web Portal (`React + Express`)** and the external **Android Mobile App (`Kotlin`)**.  
**Rule of Precedence:** Both repositories MUST adhere strictly to the collection names, field keys, enum strings, and role invariants defined in this file. Never invent ad-hoc aliases (e.g., `order_type`, `source_role`, `ca_id`) without incrementing the contract version across **both** repositories.

---

## 1. Canonical Collections (`goroute-sfa-dms`)

| Collection Name | Purpose | Primary Writers |
|---|---|---|
| `tenants` | Distributor / CF organization metadata | Admin (Web) |
| `tenant_settings` | Tenant credit defaults, operational thresholds | Admin (Web) |
| `users` | Staff, Field Agents, Distributors, Dispatchers, BEs | Admin / BE (Web) |
| `companies` | Principal FMCG companies mapped 1:1 to `dispatch_point_id`, with optional `logo_url` (`string \| null`) | Admin / Sub-Admin (Web) |
| `dispatch_points` | Physical warehouse / depot locations (`name`, `code`, `address`, `phone`, `is_central_warehouse`) | Admin (Web) |
| `skus` | Product catalog mapped to `company_id` | Admin (Web) |
| `beats` | Sales routes mapped to agents/stores | Admin / BE (Web) |
| `retailers` | GT/MT/Institutional outlets | Mobile App + Web |
| `distributors` | B2B Distributor institutions | Admin / BE (Web) |
| `orders` | Multi-stage orders from capture through invoicing (including `dispatch_batch_id` & `DELIVERED` metadata) | Mobile App + Web |
| `inward_receipts` | Principal PO inward manifests scoped by `tenant_id` and `dispatch_point_id` | Web + Dispatcher App |
| `dispatch_allocations` | Daily D+1 dispatch batch allocations scoped by `tenant_id`, `dispatch_point_id`, and `dispatch_batch_id` | Web + Dispatcher App |
| `stock_transfers` | End-of-day closing stock transfers from spoke depots to Central Warehouse (`is_central_warehouse: true`) | Dispatcher App + Web |
| `stock_ledger` | Depot inward, outward, closing transfer & correction movements (`INWARD`, `DISPATCH_OUT`, `CLOSING_TRANSFER_OUT`, `CLOSING_TRANSFER_IN`, `ADJUSTMENT_DAMAGE`, `RETURN`, `INWARD_CORRECTION`, `DISPATCH_CORRECTION`) | Web + Dispatcher App |
| `stock_correction_requests` | Maker-Checker approval queue (`PENDING_ADMIN_APPROVAL` / `APPROVED` / `REJECTED`) for Dispatcher inward or pre-invoice order dispatch typo corrections | Dispatcher App + Web |
| `returnable_asset_ledger` | Returnable crate/empties custody ledger per holder and depot | Web + Dispatcher App |
| `invoices` | GST / Non-GST tax invoices generated post-`DELIVERED` | Web Portal (BE) |
| `payments` | B2B party collections AND `SALES_REP_REMITTANCE` cash/UPI submissions | Mobile App + Web |
| `party_ledger` | Chronological B2B financial ledger (`DISTRIBUTOR` / `COMMISSION_AGENT` / `RETAILER` only, strictly keyed by canonical IDs, 100% gross billed value) | Web / Express Server |
| `cfs_margin_ledger` | Isolated CFS (`COMMISSION_AGENT`) Margin Accrual & Payout Ledger (`ORDER_MARGIN_ACCRUED`, `PAYOUT_RELEASED`), separate from `party_ledger` | Web / Express Server |
| `margin_payout_requests` | Maker-Checker CFS margin payout release requests (`PENDING_ADMIN_APPROVAL` ➔ `APPROVED_FOR_PAYOUT` / `REJECTED` ➔ `PAID`) | Web / Express Server |
| `credit_note_requests` | Approval queue (`PENDING_ADMIN_APPROVAL` / `APPROVED` / `REJECTED`) for invoice-time discounts & post-invoice credit notes | Web / Express Server |
| `sales_rep_remittance_ledger` | Isolated Sales Rep cash liability ledger (`STOCK_PICKUP_DEBIT` & `REMITTANCE_VERIFIED_CREDIT`) | Web / Server + Dispatcher App |
| `workflow_notifications` | Cross-app alerts (`READY_FOR_PICKUP`, `REMITTANCE_VERIFIED`, `CREDIT_NOTE_*`, `STOCK_CORRECTION_*`, `ORDER_ISSUED_QTY_UPDATED`, `MARGIN_PAYOUT_*`, order approvals/cancellations) | Web / Server |
| `claims` | Principal trade scheme claims | Web Portal |

---

## 2. Canonical Enumerations (Exact Uppercase Strings)

### `UserRole` (`users.role`)
- **Web Portal Roles (`platform: "WEB"`):**
  - `ADMIN`
  - `SUB_ADMIN`
  - `BILLING` (Billing Executive / BE)
  - `ORDER_PUNCHER`
  - `ACCOUNTANT`
- **Dual-Platform Roles (`platform: "BOTH"`):**
  - `DISPATCHER` (`DISP-XXX`) — Enabled on **both** Web Portal & Android Mobile App with **no OTP requirement in this phase** (login or handover proofs).
- **Mobile App Roles (`platform: "MOBILE"`):**
  - `COMMISSION_AGENT` (CFS / Commission Agent)
  - `SALES_EXECUTIVE` (Sales Rep / SR)
  - `DISTRIBUTOR` (B2B Distributor Buyer)
  - `DELIVERY_VAN_EXECUTIVE`

### `OrderSourceRole` (`orders.order_source_role`)
Must ALWAYS be written explicitly on every new order:
- `COMMISSION_AGENT` — Created by a `COMMISSION_AGENT` (CFS)
- `SALES_EXECUTIVE` — Created by a `SALES_EXECUTIVE` (Sales Rep)
- `DISTRIBUTOR` — Created by a `DISTRIBUTOR` user or on behalf of a `distributors` party
- `BE_DIRECT` — Created directly on Web Portal by BE / Office Staff

> **Prohibited Alias:** Do NOT use `order_type` as the primary field on new Android payloads. Always set `order_source_role`.

### `OrderStatus` (`orders.status`)
1. `PENDING_VERIFICATION` (Initial status on mobile & portal order entry)
2. `VERIFIED` (Approved by BE; awaits PO or Depot Stock Confirmation)
3. `CONFIRMED` (PO submitted to Principal OR allocated from Depot Stock — **Stage Gate to enter Dispatch Sheet & triggers `READY_FOR_PICKUP` alert for `SALES_EXECUTIVE`**)
4. `DISPATCHED` (Stock handed over / dispatched from Depot via Dispatcher Mobile App or offline Web BE/Admin Dispatch — **Triggers `STOCK_PICKUP_DEBIT` for `SALES_EXECUTIVE`**)
5. `DELIVERED` (Physical delivery confirmed — **Strict Gate before Invoicing**)
6. `INVOICED` (Tax/Cash invoice generated on Web Portal)
7. `CANCELLED` (Cancelled during `PENDING_VERIFICATION` or prior to dispatch)

*(Legacy aliases normalized defensively on read by Web/Server: `VERIFIED_BY_BILLING` ➔ `VERIFIED`; `APPROVED` / `PUNCHED_TO_PRINCIPAL` / `PO_GENERATED` / `PRINCIPAL_DISPATCHED` ➔ `CONFIRMED` / `DISPATCHED` in pipeline checks.)*

### `OrderChannel` (`orders.channel`)
`GT` | `MT` | `INSTITUTIONAL` | `ECOMMERCE` | `DIRECT` | `DISTRIBUTOR`

### `PartyLedgerEntryType` (`party_ledger.entry_type`)
`ORDER_DEBIT` | `ORDER_AMEND_ADJUSTMENT` | `ORDER_CANCELLATION_REVERSAL` | `PAYMENT_CREDIT` | `CREDIT_NOTE_DISCOUNT`

### `PaymentPurpose` (`payments.payment_purpose`)
- `PARTY_COLLECTION` (or omitted): B2B customer / distributor / CFS payment credited to `party_ledger` & `invoices`.
- `SALES_REP_REMITTANCE`: Cash/UPI/Bank deposit remitted by a `SALES_EXECUTIVE` against their running `pending_remittance` liability. **NEVER** touches `party_ledger` or customer `invoices`.

### `SalesRepRemittanceEntryType` (`sales_rep_remittance_ledger.entry_type`)
- `STOCK_PICKUP_DEBIT`: Idempotent (`id = "srl_pickup_<order.id>"`), created once when a `SALES_EXECUTIVE` order enters `DISPATCHED` (or `DELIVERED`/`INVOICED` without prior debit).
- `REMITTANCE_VERIFIED_CREDIT`: Idempotent (`id = "srl_remit_<payment.id>"`), created once when `ACCOUNTANT` / `ADMIN` / `SUB_ADMIN` verifies a `SALES_REP_REMITTANCE` payment.

### `CreditNoteApprovalStatus` (`credit_note_requests.status` & `invoices.discount_approval_status`)
`PENDING_ADMIN_APPROVAL` | `APPROVED` | `REJECTED`

### `PaymentStatus` (`payments.status`)
`PENDING` | `VERIFIED` | `FLAGGED` | `REJECTED`
*(Mobile alias `PENDING_VERIFICATION` is normalized to `PENDING` on read by Web/Server.)*

### `NotificationType` (`workflow_notifications.type`)
`ORDER_AMENDED_PARTIAL_APPROVAL` | `ORDER_CANCELLED_CREDIT_LIMIT` | `ORDER_VERIFIED_LOCKED` | `VERIFIED_PARALLEL_ALERT` | `READY_FOR_PICKUP` | `REMITTANCE_VERIFIED` | `CREDIT_NOTE_PENDING_APPROVAL` | `CREDIT_NOTE_APPROVED` | `CREDIT_NOTE_REJECTED` | `STOCK_CORRECTION_PENDING` | `STOCK_CORRECTION_APPROVED` | `STOCK_CORRECTION_REJECTED` | `ORDER_ISSUED_QTY_UPDATED` | `MARGIN_PAYOUT_REQUESTED` | `MARGIN_PAYOUT_APPROVED` | `MARGIN_PAYOUT_REJECTED` | `MARGIN_PAYOUT_PAID`

### `CfsPayoutCycle` (`users.cfs_payout_cycle` & `tenant_settings.default_cfs_payout_cycle`)
`WEEKLY` | `BI_WEEKLY` | `MONTHLY`

### `CfsMarginLedgerEntryType` (`cfs_margin_ledger.entry_type`)
`ORDER_MARGIN_ACCRUED` | `PAYOUT_RELEASED`

### `CfsMarginLedgerStatus` (`cfs_margin_ledger.status`)
`LOCKED_UNPAID_INVOICE` | `ELIGIBLE_FOR_PAYOUT` | `REQUESTED` | `APPROVED_FOR_PAYOUT` | `PAID`

### `MarginPayoutRequestStatus` (`margin_payout_requests.status`)
`PENDING_ADMIN_APPROVAL` | `APPROVED_FOR_PAYOUT` | `REJECTED` | `PAID`

### `StockEntryType` (`stock_ledger.entry_type`)
- **Additions (`+`):** `INWARD` | `RETURN` | `CLOSING_TRANSFER_IN`
- **Subtractions (`-`):** `DISPATCH_OUT` | `ADJUSTMENT_DAMAGE` | `CLOSING_TRANSFER_OUT`
- **Signed Maker-Checker Corrections (`delta_quantity`):** `INWARD_CORRECTION` | `DISPATCH_CORRECTION` (immutable append-only delta entries created strictly upon `ADMIN`/`SUB_ADMIN` approval; `delta_quantity` > 0 adds to depot stock, `delta_quantity` < 0 removes from depot stock)

### `StockAckType` (`stock_ledger.ack_type`)
`DIGITAL_SIGNATURE` | `PAPER_PHOTO` | `APP_CONFIRM`
*(OTP gate removed in `v1.6.0` — no OTP requirement for Dispatcher login or handover in this phase.)*

---

## 3. Role Attribution, Credit Matrix & Sales Rep Operational Rules (CRITICAL INVARIANTS)

| User Role | `credit_gate_enabled` Allowed? | Writes/Reads `party_ledger`? | Show Credit Limit UI? | Order `order_source_role` | Order `commission_agent_id` | Order `retailer_id` |
|---|---|---|---|---|---|---|
| `COMMISSION_AGENT` (CFS) | **YES** (`true` by default) | **YES** | **YES** (CFS Credit Profile) | `"COMMISSION_AGENT"` | **Required:** `user.id` | Outlet `retailer.id` (or `null`) |
| `DISTRIBUTOR` | **YES** (`true` by default) | **YES** | **YES** (Distributor Credit Profile) | `"DISTRIBUTOR"` | **`null`** (MUST BE NULL) | Distributor ID (`user.distributor_id` or `user.id`) |
| `SALES_EXECUTIVE` (SR) | **NO — STRICTLY `false`** | **NEVER** | **NEVER (HIDDEN)** | `"SALES_EXECUTIVE"` | **`null`** (MUST NEVER BE SET TO `user.id`) | Retail Outlet ID (`retailer.id`) — **never** `user.id` unless explicitly selected outlet |
| `BILLING` / `ADMIN` / `ORDER_PUNCHER` | **NO (`false`)** | Manages ledger for Parties only | N/A | `"BE_DIRECT"` (or on behalf of Distributor) | **`null`** | Target Retailer / Distributor ID |
| `DISPATCHER` | **NO (`false`)** | **NO** | **NEVER** | N/A (`platform: "BOTH"`, No OTP Gate) | N/A | N/A |

### Hard Invariants (Must Be Enforced on Both Clients + Server)
1. **Sales Rep (`SALES_EXECUTIVE`) Credit Prohibition:**
   - A `SALES_EXECUTIVE` user document MUST have `credit_gate_enabled: false` and MUST NOT carry `credit_limit`, `current_outstanding`, `utilized_credit`, `available_credit`, `remaining_credit`, or `fund_shortage`.
   - Orders raised by a `SALES_EXECUTIVE` MUST NOT display credit limit checks in Mobile UI, MUST NOT stamp `approved_credit_limit_snapshot: 50000` or `credit_limit_exceeded`, and MUST NEVER write `ORDER_DEBIT` rows to `party_ledger`.
2. **Sales Calculation Rule (`Today's Sales` & `Target vs. Sales` in `Asia/Kolkata`):**
   - Only `SALES_EXECUTIVE` orders in `CONFIRMED`, `DISPATCHED`, `DELIVERED`, or post-delivery `INVOICED` (plus legacy aliases `APPROVED`, `PO_GENERATED`, `PUNCHED_TO_PRINCIPAL`, `PRINCIPAL_DISPATCHED`) count toward Today's Sales and MTD Target achievement.
   - `PENDING_VERIFICATION`, `PUNCHED`, `VERIFIED`, `VERIFIED_BY_BILLING`, `CLEARED`, `FLAGGED`, and `CANCELLED` MUST BE EXCLUDED.
3. **Post-PO Pickup Notification (`READY_FOR_PICKUP`):**
   - When a `SALES_EXECUTIVE` order transitions to `CONFIRMED` (PO submitted or Depot Stock confirmed), stamp `dispatch_point_id` + `dispatch_point_name` and emit a `workflow_notifications` doc with `type: "READY_FOR_PICKUP"`, `target_roles: ["SALES_EXECUTIVE"]`, `target_user_id: <rep.id>`, and Dispatch Point `dispatch_point_name`, `dispatch_point_address`, and `dispatch_point_phone`.
4. **Stock Pickup & Pending Remittance Trigger (Dispatcher Mobile App OR Offline Web BE/Admin Dispatch):**
   - Stock liability does **NOT** trigger at `CONFIRMED`. It triggers **the moment stock is dispatched / handed over** (`DISPATCHED`, or if transitioned directly to `DELIVERED` / `INVOICED` without prior debit).
   - The writer stamps `picked_up_at` and `picked_up_by_user_id` on `orders/{orderId}`, writes an idempotent `STOCK_PICKUP_DEBIT` doc `sales_rep_remittance_ledger/srl_pickup_<orderId>`, and updates `users/{repDocId}.pending_remittance`.
5. **Remittance Settlement & Verification RBAC:**
   - Sales Reps remit against their **overall running `pending_remittance` balance** (with optional `linked_order_ids` array on `payments/{paymentId}`), setting `payment_purpose: "SALES_REP_REMITTANCE"` and `remitted_by_user_id`.
   - **Strictly ONLY `ACCOUNTANT`, `ADMIN`, and `SUB_ADMIN`** may set a `SALES_REP_REMITTANCE` payment's status to `VERIFIED` or `FLAGGED`, which triggers `REMITTANCE_VERIFIED_CREDIT` (`sales_rep_remittance_ledger/srl_remit_<paymentId>`), reduces `users/{repDocId}.pending_remittance`, and writes a `REMITTANCE_VERIFIED` alert to `workflow_notifications`.
   - **`BILLING` (BE)** has **read-only visibility** of Sales Rep `pending_remittance` balances and MUST BE BLOCKED from verifying or flagging remittances (403 on server API / disabled in UI).
6. **CFS Isolation & Dispatch Point Single Source of Truth:**
   - `commission_agent_id` belongs exclusively to `COMMISSION_AGENT` orders. Never hardcode `dp_*` IDs; resolve `dispatch_point_id` strictly from `companies[company_id].dispatch_point_id`.
7. **Discount & Credit Note Approval Gate (`PENDING_ADMIN_APPROVAL`):**
   - Both invoice-time discounts and post-invoice Credit Notes submitted by `BILLING` (BE) MUST enter `credit_note_requests` with `status: "PENDING_ADMIN_APPROVAL"`, lock the invoice (`is_locked: true`, `discount_approval_status: "PENDING_ADMIN_APPROVAL"`), and make **zero** deduction to `invoice.total_amount` or `party_ledger` until approved by `ADMIN` or `SUB_ADMIN`.
   - Direct discounts / Credit Notes submitted by `ADMIN` or `SUB_ADMIN` auto-approve immediately.
8. **Strict Canonical Party ID Ledger Isolation:**
   - `party_ledger` and `calculatePartyCreditBreakdown` match orders, invoices, and payments strictly by canonical IDs (`usr_*` / `dist_*` / `ret_*`), never by fuzzy name fallback, and exclude `payment_purpose: "SALES_REP_REMITTANCE"`. Every non-cancelled credit-tracked order writes an idempotent `pl_ord_debit_<orderId>` row in `party_ledger`.
9. **GST-Inclusive PTR Pricing & `UNREGISTERED_CASH` Parity (`is_tax_inclusive: true`):**
   - All SKU catalog rates (`skus.selling_price` / PTR) and order line `unit_price` / `total` values are **GST-inclusive (`is_tax_inclusive: true`)** — NEVER tax-exclusive and NEVER subject to a flat 18% surcharge.
   - Both Mobile App and Web Portal/Server MUST compute line-level tax breakdown strictly via back-calculation using each product's SKU Master `skus[sku_id].tax_rate`:
     - `grossLineTotal = round2(qty * unit_price - lineDiscount)` (payable GST-inclusive PTR total)
     - `lineGst = taxRate > 0 ? round2((grossLineTotal * taxRate) / (100 + taxRate)) : 0`
     - `taxableSubtotal = round2(grossLineTotal - lineGst)`
     - Order `total_amount = total_payable = round2(sum(grossLineTotal))`
     - Order `tax_amount = gst_amount = round2(sum(lineGst))`
     - Order `taxable_subtotal = gross_subtotal = round2(total_amount - tax_amount)`
   - Selecting `UNREGISTERED_CASH` / `CASH_NON_GST` MUST preserve the exact same GST-inclusive PTR `total_amount` / `gross_amount` (never stripping embedded GST from the payable order or invoice amount); it only tags `order_invoicing_type` / `invoice_type` and sets B2B tax credit fields (`cgst` / `sgst`) to `0` on `CASH_NON_GST` commercial bills.
10. **Standardized Role-Prefixed `user_code` (Single-Prefix Rule):**
    - Every document in `users/{docId}` MUST carry a single-prefixed `user_code: string` (`ADM-XXX` for `ADMIN`, `SADM-XXX` for `SUB_ADMIN`, `BE-XXX` for `BILLING`, `AE-XXX` for `ACCOUNTANT`, `OP-XXX` for `ORDER_PUNCHER`, `DISP-XXX` for `DISPATCHER`, `SR-XXX` for `SALES_EXECUTIVE`, `DIST-XXX` for `DISTRIBUTOR`, `CFS-XXX` for `COMMISSION_AGENT`, `DVE-XXX` for `DELIVERY_VAN_EXECUTIVE`).
    - UI display slots across Web Portal and Mobile App MUST render `user.user_code` cleanly as-is (never re-prepending prefixes like `BE-BE-001` or exposing raw `usr_*` Firestore doc IDs in User ID / Party Code fields). `usr_*` remains strictly internal for Firestore document keys and joins.
11. **5-Depot Hub-and-Spoke Topology (`is_central_warehouse`):**
    - Every `dispatch_points/{docId}` document MUST include `is_central_warehouse: boolean`.
    - Central Warehouse (`OFC-01` — `LSL Sector -11 Office`) defaults to `is_central_warehouse: true`; all 4 spoke depots (`KNP-02`, `SCP-03`, `HBP-04`, `NJP-05`, and any newly added spoke depots) default to `false`.
    - The Android Dispatcher app dynamically identifies the Central Warehouse receiving end-of-day closing stock transfers by checking `is_central_warehouse == true` (never hardcoding depot IDs or names).
12. **OTP-Free Dispatcher Flow, PO Inward Manifests, D+1 Dispatch Batches & Delivery Sync:**
    - `DISPATCHER` (`DISP-XXX`) is enabled on `platform: "BOTH"` (Web + Android) with **no OTP requirement in this phase** for login or receiver handover proofs (Digital Signature / Paper Slip Photo / App Confirm only).
    - Principal PO submissions mirror deterministic manifests into `inward_receipts/inw_<poId>` scoped by `tenant_id` and `dispatch_point_id`.
    - Confirmed D+1 dispatch batch orders mirror deterministic allocations into `dispatch_allocations/da_<orderId>` (matching `orders.dispatch_batch_id`), scoped by `tenant_id` and `dispatch_point_id`.
    - Closing stock transfers from spoke depots to Central Warehouse emit `stock_transfers/{transferId}` plus paired `CLOSING_TRANSFER_OUT` (spoke) and `CLOSING_TRANSFER_IN` (central hub) entries in `stock_ledger`.
    - Real-time `DELIVERED` updates pushed by Android on `orders/{orderId}` (stamping `delivered_at`, `delivered_by`, `delivery_proof_ref`, `delivery_notes`) sync immediately to the Web Portal and unlock Billing invoicing.

13. **Strict 4-Stage Role Locks (BE Pre-PO Only ➔ Order Puncher PO-Only ➔ Dispatcher Supply ➔ Sub-Admin Approvals):**
    - **Stage 2 (`BILLING`):** May review, amend line items/quantities strictly at read-only Admin SKU Master GST-inclusive PTR (`skus.selling_price`, zero manual rate edits), and verify an order **strictly once while pre-PO** (`PENDING_VERIFICATION` / `PUNCHED` / `CLEARED` / `FLAGGED`). Must preserve `original_items`, record `be_amended_items` with a mandatory `amendment_reason`, and emit `ORDER_AMENDED_PARTIAL_APPROVAL` alerts. Once verified or past pre-PO, `BILLING` CANNOT edit items, quantities, or rates; post-delivery, `BILLING` can only generate the invoice (locked to `issued_qty`) or submit a discount/Credit Note request (`PENDING_ADMIN_APPROVAL`).
    - **Stage 3 (`ORDER_PUNCHER`):** Compiles verified orders into Principal POs (`CONFIRMED`) with **zero** ability to edit SKU quantities, prices, or depot stock.
14. **Excess / Short Supply `issued_qty` Billing Lock & Typo Correction Cascade (`stock_correction_requests`):**
    - When `DISPATCHER` records `issued_qty` on order lines during dispatch/delivery, post-delivery invoicing automatically bills **`issued_qty × Admin SKU Master GST-Inclusive PTR`** (`final_billable_amount`) while preserving `ordered_qty` (`quantity` / `original_items`) side-by-side.
    - Dispatcher typo correction requests enter `stock_correction_requests` (`PENDING_ADMIN_APPROVAL`), require `ADMIN` or `SUB_ADMIN` approval, block downward inward corrections below already-dispatched depot stock, block order dispatch corrections once `order.invoice_id != null` (or `status === 'INVOICED'`), append immutable `INWARD_CORRECTION`/`DISPATCH_CORRECTION` entries to `stock_ledger`, and atomically cascade pre-invoice `orders.issued_qty`, `final_billable_amount`, `dispatch_allocations`, Sales Rep `pending_remittance` or `party_ledger`, and mobile `ORDER_ISSUED_QTY_UPDATED` alerts.

15. **Single Centralized Firestore Source of Truth (`users/{userId}.account_summary` & Deterministic Document IDs):**
    - The Web Portal and Express Server atomically publish a live `account_summary` map onto `users/{userId}` via `setDoc(..., { account_summary }, { merge: true })` whenever orders, invoices, payments, credit notes, or CFS margin accruals/payouts change.
    - The Android Mobile App MUST mirror `users/{userId}.account_summary` directly for live balances (`verified_order_value`, `gross_order_payable`, `total_liability`, `available_credit`, `credit_limit`, `remittance_collected`, `pending_remittance`, `margin_summary`) with zero local shadow recomputations.
    - **Deterministic Document IDs (Zero `addDoc()`):** Every financial & workflow write MUST use deterministic IDs via `setDoc(..., { merge: true })`:
      - `orders`: `ord_<id>` (or preserved legacy `#ORD-*` `firestore_doc_id`)
      - `party_ledger`: `pl_<id>` (`pl_ord_debit_<orderId>`, `pl_pay_<paymentId>`, `pl_cn_<requestId>`)
      - `cfs_margin_ledger`: `cml_<invoice_id>` for `ORDER_MARGIN_ACCRUED` (`cml_payout_<request_id>` for `PAYOUT_RELEASED`)
      - `margin_payout_requests`: `mpr_<id>`
    - **Explicit CFS Margin Rate Check:** A `COMMISSION_AGENT` MUST have `cfs_margin_rate_percent > 0` (or a positive company override in `cfs_company_margin_rates`) configured in Setup &gt; Users; invoicing is blocked if unconfigured.

---

## 4. Collection Document Schemas (`v1.9.0`)

### A. `users/{docId}` — Example: `SALES_EXECUTIVE`
```json
{
  "id": "usr_1794992800831",
  "user_code": "SR-001",
  "tenant_id": "tenant_ms_enterprises",
  "name": "Aashish Tyagi",
  "mobile_number": "9837231184",
  "role": "SALES_EXECUTIVE",
  "platform": "MOBILE",
  "is_active": true,
  "billing_executive_id": "usr_1787775362294",
  "dispatch_point_id": null,
  "company_scope": ["comp_1"],
  "assigned_beat_ids": [],
  "credit_gate_enabled": false,
  "distributor_id": null,
  "monthly_sales_target": 250000,
  "target_month": "2026-11",
  "pending_remittance": 13570
}
```
*For `COMMISSION_AGENT` or `DISTRIBUTOR` ONLY:* include `"credit_gate_enabled": true`, `"credit_limit": 50000`, `"current_outstanding": 0`, etc.
*For `COMMISSION_AGENT` (CFS) ONLY:* include `"cfs_margin_rate_percent": 2.5`, optional `"cfs_company_margin_rates": { "<companyId>": 3.0 }`, and `"cfs_payout_cycle": "WEEKLY" | "BI_WEEKLY" | "MONTHLY"`.
*Canonical Real-Time `account_summary` Map (Published on `users/{userId}` for Android Mirror):*
```json
"account_summary": {
  "verified_order_value": 52000,
  "gross_order_payable": 52000,
  "total_liability": 12000,
  "available_credit": 38000,
  "credit_limit": 50000,
  "remittance_collected": 40000,
  "pending_remittance": 12000,
  "margin_summary": {
    "total_earned": 1390,
    "locked_margin": 150,
    "eligible_margin": 690,
    "pending_approval_margin": 0,
    "approved_margin": 0,
    "paid_margin": 550,
    "margin_rate_percent": 2.5,
    "payout_cycle": "WEEKLY"
  },
  "updated_at": "2026-12-01T12:00:00.000Z"
}
```
*Note on CFS Ledger Separation:* `party_ledger` always records 100% gross billed receivables; CFS margins accrue exclusively in `cfs_margin_ledger` (`cml_<invoiceId>`) at `LOCKED_UNPAID_INVOICE` and unlock to `ELIGIBLE_FOR_PAYOUT` only once the gross invoice reaches `PAID` (`paid_amount >= total_amount`). Mobile `GET /api/mobile/credit-profile/:userId` and live `users/{userId}.account_summary` return identical real-time figures.

### B. `orders/{docId}` — Example: `SALES_EXECUTIVE` Order
```json
{
  "id": "ord_sr_1794999900001",
  "tenant_id": "tenant_ms_enterprises",
  "order_number": "#SR-ORD-5616",
  "channel": "GT",
  "company_id": "comp_1",
  "company_ids": ["comp_1"],
  "dispatch_point_id": "dp_meerut_1",
  "dispatch_point_name": "Meerut Central Hub",
  "billing_executive_id": "usr_1787775362294",
  "created_by_user_id": "usr_1794992800831",
  "order_source_role": "SALES_EXECUTIVE",
  "order_raiser_name": "Aashish Tyagi",
  "commission_agent_id": null,
  "retailer_id": "ret_outlet_123",
  "retailer_name_raw": "Gupta Kirana Store",
  "beat_name": "Sadar Bazaar",
  "order_date": "2026-11-21",
  "delivery_date": "2026-11-22",
  "dispatch_date": "2026-11-22",
  "dispatch_batch_id": "BATCH-2026-11-22",
  "status": "DELIVERED",
  "dispatched_at": "2026-11-22T08:15:00.000Z",
  "picked_up_at": "2026-11-22T08:15:00.000Z",
  "picked_up_by_user_id": "usr_disp_1",
  "delivered_at": "2026-11-22T14:30:00.000Z",
  "delivered_by": "DISP-001",
  "delivery_proof_ref": "POD-88412",
  "delivery_notes": "Delivered & accepted without OTP",
  "total_amount": 9100,
  "original_total_amount": 9100,
  "total_payable": 9100,
  "tax_amount": 433.33,
  "gst_amount": 433.33,
  "taxable_subtotal": 8666.67,
  "gross_subtotal": 8666.67,
  "is_tax_inclusive": true,
  "lines": [
    {
      "id": "line_sr_1",
      "sku_id": "sku_bulk_1793712579207_20",
      "sku_name": "Amul Lite 15 Kg Matka",
      "quantity": 10,
      "verified_quantity": 10,
      "unit_price": 910,
      "total": 9100,
      "tax_rate": 5,
      "gst_percent": 5,
      "tax_amount": 433.33,
      "gst_amount": 433.33,
      "taxable_subtotal": 8666.67,
      "is_tax_inclusive": true
    }
  ],
  "has_below_cost_lines": false,
  "credit_limit_exceeded": false,
  "exposure_variance": 0,
  "approved_credit_limit_snapshot": 0,
  "retailer_outstanding_snapshot": 0,
  "source_type": "GT_AGENT"
}
```

### C. `payments/{docId}` — Example: `SALES_REP_REMITTANCE`
```json
{
  "id": "pmt_remit_1795001100001",
  "tenant_id": "tenant_ms_enterprises",
  "payment_number": "RMT-48210",
  "retailer_id": "usr_1794992800831",
  "retailer_name": "Aashish Tyagi",
  "amount": 10000,
  "payment_mode": "CASH",
  "reference_number": "CASH-482101",
  "payment_date": "2026-11-22",
  "status": "VERIFIED",
  "payment_purpose": "SALES_REP_REMITTANCE",
  "remitted_by_user_id": "usr_1794992800831",
  "remitted_by_name": "Aashish Tyagi",
  "linked_order_ids": ["ord_sr_1794999900001"],
  "verified_by_user_id": "usr_acc_1",
  "verified_at": "2026-11-22T10:45:00.000Z",
  "collector_id": "usr_1794992800831",
  "collector_name": "Aashish Tyagi",
  "notes": "Evening market cash deposit"
}
```

### D. `sales_rep_remittance_ledger/{docId}`
```json
{
  "id": "srl_pickup_ord_sr_1794999900001",
  "tenant_id": "tenant_ms_enterprises",
  "sales_rep_user_id": "usr_1794992800831",
  "sales_rep_name": "Aashish Tyagi",
  "entry_type": "STOCK_PICKUP_DEBIT",
  "order_id": "ord_sr_1794999900001",
  "order_number": "#SR-ORD-5616",
  "dispatch_point_id": "dp_meerut_1",
  "dispatch_point_name": "Meerut Central Hub",
  "debit_amount": 13570,
  "credit_amount": 0,
  "balance_after": 13570,
  "notes": "Stock dispatched/picked up for #SR-ORD-5616",
  "created_by_user_id": "usr_disp_1",
  "created_by_name": "Depot Dispatcher",
  "created_at": "2026-11-22T08:15:00.000Z"
}
```

### E. `workflow_notifications/{docId}` — Example: `READY_FOR_PICKUP`
```json
{
  "id": "notif_pickup_ord_sr_1794999900001",
  "tenant_id": "tenant_ms_enterprises",
  "type": "READY_FOR_PICKUP",
  "title": "Stock Ready for Pickup — #SR-ORD-5616",
  "message": "Order #SR-ORD-5616 is CONFIRMED. Collect stock from Meerut Central Hub.",
  "target_roles": ["SALES_EXECUTIVE"],
  "target_user_id": "usr_1794992800831",
  "order_id": "ord_sr_1794999900001",
  "order_number": "#SR-ORD-5616",
  "dispatch_point_id": "dp_meerut_1",
  "dispatch_point_name": "Meerut Central Hub",
  "dispatch_point_address": "Plot 12, Transport Nagar, Meerut",
  "dispatch_point_phone": "9810011223",
  "is_read": false,
  "created_at": "2026-11-22T06:30:00.000Z"
}
```

### F. `companies/{docId}` — Example: Principal Company
```json
{
  "id": "comp_1787775100001",
  "tenant_id": "tenant_ms_enterprises",
  "name": "Britannia Industries",
  "code": "BRIT",
  "relationship_type": "CF",
  "gstin": "07AAACB1234A1Z1",
  "contact_person": "Rajesh Sharma",
  "email": "orders.delhi@britannia.com",
  "phone": "+91 98101 23456",
  "dispatch_point_id": "dp_meerut_1",
  "dispatch_point_name": "Meerut Central Hub",
  "logo_url": "https://firebasestorage.googleapis.com/.../company_logos%2Ftenant_ms_enterprises%2Fbrit_1795002000000.png"
}
```
*Note:* `logo_url` is optional (`string | null`) and accepts either a hosted HTTPS URL (Firebase Storage / CDN) or a compact optimized `data:image/*` URI. Both Web Portal and Android Mobile App fall back to a clean 2-letter monogram when `logo_url` is `null` or empty.

### G. `dispatch_points/{docId}` — Example: Central Warehouse vs Spoke Depot
```json
{
  "id": "dp_ofc_01",
  "tenant_id": "tenant_ms_enterprises",
  "code": "OFC-01",
  "name": "LSL Sector -11 Office",
  "is_central_warehouse": true,
  "address": "Sector 11 Central Warehouse Hub",
  "supervisor_name": "Rajeev Dispatcher",
  "phone": "+91 98111 00001",
  "dispatcher_user_id": "usr_disp_1"
}
```
*Spoke Depots (`KNP-02`, `SCP-03`, `HBP-04`, `NJP-05`) MUST set `"is_central_warehouse": false`.*

### H. `inward_receipts/{docId}` — Example: PO Inward Manifest
```json
{
  "id": "inw_po_1795003000001",
  "tenant_id": "tenant_ms_enterprises",
  "dispatch_point_id": "dp_ofc_01",
  "dispatch_point_name": "LSL Sector -11 Office",
  "po_id": "po_1795003000001",
  "po_number": "PO-BRIT-2026-014",
  "company_id": "comp_1787775100001",
  "company_name": "Britannia Industries",
  "company_code": "BRIT",
  "status": "PENDING",
  "items": [
    {
      "sku_id": "sku_brit_1",
      "sku_code": "BRIT-GD-100",
      "sku_name": "Good Day Butter 100g",
      "pack_size": "24x100g",
      "expected_quantity": 200,
      "received_quantity": 0,
      "purchase_price": 180,
      "total_amount": 36000
    }
  ],
  "total_quantity": 200,
  "total_amount": 36000,
  "linked_order_ids": ["ord_1795002000001"],
  "created_at": "2026-11-22T06:00:00.000Z",
  "updated_at": "2026-11-22T06:00:00.000Z"
}
```

### I. `dispatch_allocations/{docId}` — Example: D+1 Dispatch Batch Allocation
```json
{
  "id": "da_ord_sr_1794999900001",
  "tenant_id": "tenant_ms_enterprises",
  "dispatch_point_id": "dp_ofc_01",
  "dispatch_point_name": "LSL Sector -11 Office",
  "dispatch_batch_id": "BATCH-2026-11-22",
  "dispatch_date": "2026-11-22",
  "order_id": "ord_sr_1794999900001",
  "order_number": "#SR-ORD-5616",
  "status": "QUEUED",
  "fulfillment_source": "DEPOT_STOCK",
  "retailer_id": "ret_outlet_123",
  "retailer_name": "Gupta Kirana Store",
  "order_source_role": "SALES_EXECUTIVE",
  "created_by_user_id": "usr_1794992800831",
  "commission_agent_id": null,
  "billing_executive_id": "usr_1787775362294",
  "company_id": "comp_1",
  "company_ids": ["comp_1"],
  "total_quantity": 10,
  "total_amount": 9100,
  "confirmed_at": "2026-11-21T16:10:00.000Z",
  "updated_at": "2026-11-21T16:10:00.000Z"
}
```

### J. `stock_transfers/{docId}` — Example: End-of-Day Closing Stock Transfer to Central Hub
```json
{
  "id": "trf_1795020000001",
  "tenant_id": "tenant_ms_enterprises",
  "transfer_number": "TRF-KNP02-20261122-01",
  "source_dispatch_point_id": "dp_knp_02",
  "source_dispatch_point_name": "KNP-02 Spoke Depot",
  "target_dispatch_point_id": "dp_ofc_01",
  "target_dispatch_point_name": "LSL Sector -11 Office",
  "status": "COMPLETED",
  "transfer_date": "2026-11-22",
  "items": [
    { "sku_id": "sku_brit_1", "sku_name": "Good Day Butter 100g", "quantity": 18 }
  ],
  "total_quantity": 18,
  "initiated_by_user_id": "usr_disp_knp2",
  "received_by_user_id": "usr_disp_1",
  "created_at": "2026-11-22T18:30:00.000Z",
  "completed_at": "2026-11-22T19:10:00.000Z"
}
```

### K. `stock_correction_requests/{docId}` — Example: Maker-Checker Typo Correction Request
```json
{
  "id": "scr_1795030000001",
  "tenant_id": "tenant_ms_enterprises",
  "dispatch_point_id": "dp_knp_02",
  "dispatch_point_name": "KNP-02 Spoke Depot",
  "correction_type": "DISPATCH",
  "status": "PENDING_ADMIN_APPROVAL",
  "sku_id": "sku_brit_1",
  "sku_name": "Good Day Butter 100g",
  "stock_ledger_entry_id": "stk_out_1795010000001",
  "inward_receipt_id": null,
  "order_id": "ord_sr_1794999900001",
  "order_number": "#SR-ORD-5616",
  "line_id": "line_sr_1",
  "original_qty": 20,
  "corrected_qty": 2,
  "delta_qty": -18,
  "reason": "Typo on gate pass: issued 2 cartons, typed 20",
  "challan_photo_url": "https://firebasestorage.googleapis.com/.../gatepass_correction.jpg",
  "requested_by_user_id": "usr_disp_knp2",
  "requested_by_name": "Dispatcher KNP",
  "requested_by_role": "DISPATCHER",
  "requested_at": "2026-11-22T15:10:00.000Z",
  "reviewed_by_user_id": null,
  "reviewed_by_name": null,
  "reviewed_by_role": null,
  "reviewed_at": null,
  "rejection_reason": null,
  "resulting_stock_ledger_id": null
}
```

### L. `cfs_margin_ledger/{docId}` — Example: Locked & Unlocked CFS Margin Accrual / Payout Debit
```json
{
  "id": "cml_inv_1795040000001",
  "tenant_id": "tenant_ms_enterprises",
  "cfs_user_id": "usr_cfs_001",
  "cfs_user_code": "CFS-001",
  "cfs_name": "Kisan Agro CFS",
  "entry_type": "ORDER_MARGIN_ACCRUED",
  "order_id": "ord_cfs_101",
  "order_number": "#ORD-7701",
  "invoice_id": "inv_1795040000001",
  "invoice_number": "INV-2026-0412",
  "company_id": "comp_1",
  "company_name": "Amul",
  "retailer_id": "ret_1",
  "retailer_name": "Verma Dairy Mart",
  "gross_order_amount": 22000,
  "margin_rate_percent": 2.27,
  "earned_margin": 500,
  "credit_amount": 500,
  "debit_amount": 0,
  "status": "ELIGIBLE_FOR_PAYOUT",
  "payout_request_id": null,
  "utr_reference": null,
  "paid_at": null,
  "unlocked_at": "2026-11-24T11:20:00.000Z",
  "created_at": "2026-11-22T17:00:00.000Z"
}
```

### M. `margin_payout_requests/{docId}` — Example: Maker-Checker Margin Payout Request
```json
{
  "id": "mpr_1795050000001",
  "tenant_id": "tenant_ms_enterprises",
  "request_number": "MPR-2026-0014",
  "cfs_user_id": "usr_cfs_001",
  "cfs_user_code": "CFS-001",
  "cfs_name": "Kisan Agro CFS",
  "payout_cycle": "WEEKLY",
  "ledger_entry_ids": ["cml_inv_1795040000001"],
  "order_ids": ["ord_cfs_101"],
  "invoice_ids": ["inv_1795040000001"],
  "total_gross_amount": 22000,
  "total_margin_amount": 500,
  "total_payout_amount": 500,
  "status": "PENDING_ADMIN_APPROVAL",
  "requested_by_user_id": "usr_acc_1",
  "requested_by_name": "Ramesh Accountant",
  "requested_by_role": "ACCOUNTANT",
  "requested_at": "2026-11-25T09:00:00.000Z",
  "reviewed_by_user_id": null,
  "reviewed_by_name": null,
  "reviewed_at": null,
  "rejection_reason": null,
  "payout_mode": null,
  "utr_number": null,
  "utr_reference": null,
  "payout_date": null,
  "paid_at": null
}
```

---

## 5. Cross-Repository Synchronization Workflow

1. **Single Contract Change Rule:** Any new collection, field, enum value, or business invariant MUST be updated in `FIRESTORE_SCHEMA_CONTRACT.md` **first** before writing client/server code in either repo.
2. **Copy-Pin Parity:** Copy the updated `FIRESTORE_SCHEMA_CONTRACT.md` verbatim into the root of **both** repositories (`web-portal/FIRESTORE_SCHEMA_CONTRACT.md` and `mobile-app/FIRESTORE_SCHEMA_CONTRACT.md`) with identical version numbers (`v1.9.0`).
3. **Reader-First Rollout:** Web Portal & Express Server deploy first so `is_central_warehouse`, `inward_receipts`, `dispatch_allocations`, `stock_transfers`, `stock_correction_requests`, `cfs_margin_ledger`, `margin_payout_requests`, `users/{userId}.account_summary`, `INWARD_CORRECTION`/`DISPATCH_CORRECTION`, `issued_qty`, and `DISPATCHER` `platform: "BOTH"` are active before rolling Mobile App updates.
4. **Pre-Release Checklist for Mobile & Web:**
   - [ ] Confirm `users/{userId}.account_summary` is published atomically on all order, invoice, payment, credit note, and CFS margin mutations and mirrored directly on Android with zero shadow calculations.
   - [ ] Confirm all financial/ledger writes use deterministic doc IDs (`cml_<invoice_id>`, `cml_payout_<request_id>`, `mpr_<id>`, `ord_<id>`, `pl_<id>`) via `setDoc(..., { merge: true })` and zero `addDoc()`.
   - [ ] Verify all enum strings match Section 2 verbatim (including `CLOSING_TRANSFER_OUT`, `CLOSING_TRANSFER_IN`, `INWARD_CORRECTION`, `DISPATCH_CORRECTION`, `LOCKED_UNPAID_INVOICE`, `ELIGIBLE_FOR_PAYOUT`, `APPROVED_FOR_PAYOUT`, `MARGIN_PAYOUT_REQUESTED`, `MARGIN_PAYOUT_APPROVED`, `MARGIN_PAYOUT_REJECTED`, `MARGIN_PAYOUT_PAID`).
   - [ ] Confirm `OFC-01` (`LSL Sector -11 Office`) carries `is_central_warehouse: true` and `KNP-02`, `SCP-03`, `HBP-04`, `NJP-05` carry `false`.
   - [ ] Confirm `DISPATCHER` (`DISP-XXX`) authenticates on Web & Android (`platform: "BOTH"`) with zero OTP prompts on login or handover.
   - [ ] Confirm Principal POs mirror into `inward_receipts`, D+1 batches mirror into `dispatch_allocations`, and Android `DELIVERED` updates with `issued_qty` unlock Web invoicing locked to `issued_qty × Master PTR`.
   - [ ] Confirm `BILLING` is locked post-verification (`VERIFIED` onward) and `ORDER_PUNCHER` cannot alter SKU quantities, prices, or depot stock.
   - [ ] Confirm `stock_correction_requests` enforce downward-inward and pre-invoice locks and cascade atomically on `ADMIN` / `SUB_ADMIN` approval.
   - [ ] Confirm only `ACCOUNTANT`, `ADMIN`, or `SUB_ADMIN` can verify/flag `SALES_REP_REMITTANCE`, while `BILLING` has read-only visibility.
   - [ ] Confirm `party_ledger` tracks 100% gross billed receivables for `COMMISSION_AGENT` orders, while `cfs_margin_ledger` remains strictly separate, auto-unlocks only on `PAID` gross invoices, and enforces `ACCOUNTANT ➔ ADMIN/SUB_ADMIN ➔ ACCOUNTANT` payout Maker-Checker controls.

