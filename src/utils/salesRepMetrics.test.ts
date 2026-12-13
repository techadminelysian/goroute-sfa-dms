import assert from 'node:assert/strict';
import {
  SALES_REP_COUNTED_SALE_STATUSES,
  CAN_VERIFY_REMITTANCE_ROLES,
  canVerifySalesRepRemittance,
  canonicalRemittanceOrderKey,
  computeSalesRepLivePendingRemittance,
  computeSalesRepPerformanceMetrics,
  buildSalesRepRemittanceSummaries,
  deduplicateSalesRepRemittanceLedger,
  resolveDispatchPointDetailsForOrder,
  isSalesRepOrderDispatchedForRemittance,
} from './salesRepMetrics';
import { Company, DispatchPoint, Order, Payment, SalesRepRemittanceEntry, User } from '../types';

function runSalesRepMetricsUnitTests() {
  const repUser: User = {
    id: 'usr_sr_aashish',
    tenant_id: 'tenant_ms_enterprises',
    name: 'Aashish Tyagi',
    email: '',
    mobile_number: '9837231184',
    role: 'SALES_EXECUTIVE',
    company_scope: ['comp_1'],
    dispatch_point_id: 'dp_meerut_1',
    platform: 'MOBILE',
    credit_gate_enabled: false,
    monthly_sales_target: 100000,
    target_month: '2026-11',
  };

  const billingUser: User = {
    id: 'usr_be_ramesh',
    tenant_id: 'tenant_ms_enterprises',
    name: 'Ramesh Patil',
    email: '',
    mobile_number: '8668829674',
    role: 'BILLING',
    company_scope: [],
    dispatch_point_id: null,
    platform: 'WEB',
  };

  const companies: Company[] = [
    {
      id: 'comp_1',
      tenant_id: 'tenant_ms_enterprises',
      name: 'Parle Agro',
      code: 'PA',
      relationship_type: 'CF',
      gstin: '09AAACP1234A1Z5',
      contact_person: 'Raj Sharma',
      email: 'ops@parleagro.example',
      phone: '9810099887',
      dispatch_point_id: 'dp_meerut_1',
    },
  ];

  const dispatchPoints: DispatchPoint[] = [
    {
      id: 'dp_meerut_1',
      tenant_id: 'tenant_ms_enterprises',
      name: 'Meerut Central Hub',
      code: 'MRT-HUB',
      address: 'Plot 12 Transport Nagar, Meerut',
      supervisor_name: 'Vikram Singh',
      phone: '9810011223',
    },
  ];

  const makeOrder = (overrides: Partial<Order>): Order => ({
    id: 'ord_default',
    tenant_id: 'tenant_ms_enterprises',
    order_number: '#SR-001',
    channel: 'GT',
    company_id: 'comp_1',
    retailer_id: 'ret_1',
    retailer_name_raw: 'Gupta Store',
    beat_name: 'Sadar',
    dispatch_point_id: 'dp_meerut_1',
    created_by_user_id: repUser.id,
    order_source_role: 'SALES_EXECUTIVE',
    order_raiser_name: repUser.name,
    commission_agent_id: null,
    order_date: '2026-11-22',
    delivery_date: '2026-11-23',
    status: 'CONFIRMED',
    total_amount: 10000,
    tax_amount: 1500,
    lines: [],
    has_below_cost_lines: false,
    ...overrides,
  });

  const referenceDate = new Date('2026-11-22T09:00:00+05:30');

  // 1. Sales Calculation Rule: ONLY CONFIRMED, DISPATCHED, DELIVERED, INVOICED (and legacy aliases) count.
  // PENDING_VERIFICATION, PUNCHED, VERIFIED, VERIFIED_BY_BILLING, CLEARED, FLAGGED, CANCELLED MUST NOT count.
  const testOrders: Order[] = [
    makeOrder({ id: 'ord_pending', status: 'PENDING_VERIFICATION', total_amount: 99999 }),
    makeOrder({ id: 'ord_punched', status: 'PUNCHED', total_amount: 88888 }),
    makeOrder({ id: 'ord_verified', status: 'VERIFIED', total_amount: 77777 }),
    makeOrder({ id: 'ord_verified_be', status: 'VERIFIED_BY_BILLING', total_amount: 66666 }),
    makeOrder({ id: 'ord_cancelled', status: 'CANCELLED', total_amount: 55555 }),
    makeOrder({ id: 'ord_flagged', status: 'FLAGGED', total_amount: 44444 }),
    makeOrder({ id: 'ord_confirmed_today', status: 'CONFIRMED', order_date: '2026-11-22', total_amount: 15000 }),
    makeOrder({ id: 'ord_dispatched_today', status: 'DISPATCHED', order_date: '2026-11-22', total_amount: 20000 }),
    makeOrder({ id: 'ord_delivered_earlier_month', status: 'DELIVERED', order_date: '2026-11-10', total_amount: 35000 }),
    makeOrder({ id: 'ord_invoiced_earlier_month', status: 'INVOICED', order_date: '2026-11-05', total_amount: 10000 }),
    makeOrder({ id: 'ord_prev_month', status: 'DELIVERED', order_date: '2026-10-28', total_amount: 25000 }),
  ];

  assert.equal(SALES_REP_COUNTED_SALE_STATUSES.has('CONFIRMED'), true);
  assert.equal(SALES_REP_COUNTED_SALE_STATUSES.has('DISPATCHED'), true);
  assert.equal(SALES_REP_COUNTED_SALE_STATUSES.has('DELIVERED'), true);
  assert.equal(SALES_REP_COUNTED_SALE_STATUSES.has('INVOICED'), true);
  assert.equal(SALES_REP_COUNTED_SALE_STATUSES.has('PENDING_VERIFICATION'), false);
  assert.equal(SALES_REP_COUNTED_SALE_STATUSES.has('VERIFIED'), false);
  assert.equal(SALES_REP_COUNTED_SALE_STATUSES.has('CANCELLED'), false);

  const metricsBeforeRemittance = computeSalesRepPerformanceMetrics({
    rep: repUser,
    orders: testOrders,
    payments: [],
    remittanceLedger: [],
    users: [repUser, billingUser],
    companies,
    dispatchPoints,
    referenceDate,
  });

  // Today's sales = 15,000 + 20,000 = 35,000 (ignores PENDING_VERIFICATION / VERIFIED / CANCELLED)
  assert.equal(metricsBeforeRemittance.todaysSales, 35000);
  assert.equal(metricsBeforeRemittance.todaysOrderCount, 2);
  // MTD sales = 15,000 + 20,000 + 35,000 + 10,000 = 80,000 (ignores Oct order & unconfirmed orders)
  assert.equal(metricsBeforeRemittance.mtdSales, 80000);
  assert.equal(metricsBeforeRemittance.monthlyTarget, 100000);
  assert.equal(metricsBeforeRemittance.targetAchievementPct, 80);

  // Ready for pickup includes ONLY confirmed pre-dispatch order (`ord_confirmed_today`), NOT VERIFIED or DISPATCHED
  assert.equal(metricsBeforeRemittance.readyForPickupOrders.length, 1);
  assert.equal(metricsBeforeRemittance.readyForPickupOrders[0].order.id, 'ord_confirmed_today');
  assert.equal(metricsBeforeRemittance.readyForPickupOrders[0].dispatchPointName, 'Meerut Central Hub');
  assert.equal(metricsBeforeRemittance.readyForPickupOrders[0].dispatchPointAddress, 'Plot 12 Transport Nagar, Meerut');
  assert.equal(metricsBeforeRemittance.readyForPickupOrders[0].dispatchPointPhone, '9810011223');

  // 2. Pending Remittance only triggers on DISPATCHED / DELIVERED / INVOICED (NOT CONFIRMED / VERIFIED)
  // Expected: ord_dispatched_today (20k) + ord_delivered_earlier_month (35k) + ord_invoiced_earlier_month (10k) + ord_prev_month (25k) = 90,000
  assert.equal(isSalesRepOrderDispatchedForRemittance(testOrders.find((o) => o.id === 'ord_confirmed_today')!), false);
  assert.equal(isSalesRepOrderDispatchedForRemittance(testOrders.find((o) => o.id === 'ord_dispatched_today')!), true);
  assert.equal(metricsBeforeRemittance.pendingRemittance, 90000);

  // 3. Idempotent Ledger Entries + PENDING vs VERIFIED Remittance
  const ledgerEntries: SalesRepRemittanceEntry[] = [
    {
      id: 'srl_pickup_ord_dispatched_today',
      tenant_id: 'tenant_ms_enterprises',
      sales_rep_id: repUser.id,
      sales_rep_name: repUser.name,
      entry_type: 'STOCK_PICKUP_DEBIT',
      order_id: 'ord_dispatched_today',
      debit_amount: 20000,
      credit_amount: 0,
      balance_after: 20000,
      created_at: '2026-11-22T07:00:00Z',
    },
    {
      id: 'srl_remit_pmt_verified',
      tenant_id: 'tenant_ms_enterprises',
      sales_rep_id: repUser.id,
      sales_rep_name: repUser.name,
      entry_type: 'REMITTANCE_VERIFIED_CREDIT',
      payment_id: 'pmt_verified',
      debit_amount: 0,
      credit_amount: 30000,
      balance_after: 60000,
      created_at: '2026-11-22T08:00:00Z',
    },
  ];

  const payments: Payment[] = [
    {
      id: 'pmt_verified',
      tenant_id: 'tenant_ms_enterprises',
      payment_number: 'RMT-1001',
      retailer_id: repUser.id,
      retailer_name: repUser.name,
      amount: 30000,
      payment_mode: 'CASH',
      reference_number: 'CASH-1001',
      payment_date: '2026-11-22',
      matched_invoice_id: null,
      status: 'VERIFIED',
      payment_purpose: 'SALES_REP_REMITTANCE',
      remitted_by_user_id: repUser.id,
      remitted_by_name: repUser.name,
      linked_order_ids: ['ord_dispatched_today'],
    },
    {
      id: 'pmt_pending',
      tenant_id: 'tenant_ms_enterprises',
      payment_number: 'RMT-1002',
      retailer_id: repUser.id,
      retailer_name: repUser.name,
      amount: 12000,
      payment_mode: 'UPI',
      reference_number: 'UTR998877',
      payment_date: '2026-11-22',
      matched_invoice_id: null,
      status: 'PENDING',
      payment_purpose: 'SALES_REP_REMITTANCE',
      remitted_by_user_id: repUser.id,
      remitted_by_name: repUser.name,
    },
  ];

  const liveRemittance = computeSalesRepLivePendingRemittance({
    rep: repUser,
    orders: testOrders,
    payments,
    remittanceLedger: ledgerEntries,
    users: [repUser, billingUser],
  });

  // 20,000 (from ledger) + 70,000 (3 un-debited dispatched orders backfilled once) = 90,000 total dispatched
  // Minus ONLY verified 30,000 (PENDING 12,000 does not reduce balance until Accountant/Admin verifies) = 60,000
  assert.equal(liveRemittance.totalDispatchedStockValue, 90000);
  assert.equal(liveRemittance.totalVerifiedRemitted, 30000);
  assert.equal(liveRemittance.pendingVerificationRemittance, 12000);
  assert.equal(liveRemittance.pendingRemittance, 60000);

  // 4. Remittance Verification RBAC: Strictly ACCOUNTANT, ADMIN, SUB_ADMIN; NEVER BILLING or SALES_EXECUTIVE
  assert.equal(CAN_VERIFY_REMITTANCE_ROLES.has('ACCOUNTANT'), true);
  assert.equal(CAN_VERIFY_REMITTANCE_ROLES.has('ADMIN'), true);
  assert.equal(CAN_VERIFY_REMITTANCE_ROLES.has('SUB_ADMIN'), true);
  assert.equal(canVerifySalesRepRemittance('ACCOUNTANT'), true);
  assert.equal(canVerifySalesRepRemittance('ADMIN'), true);
  assert.equal(canVerifySalesRepRemittance('SUB_ADMIN'), true);
  assert.equal(canVerifySalesRepRemittance('BILLING'), false);
  assert.equal(canVerifySalesRepRemittance('SALES_EXECUTIVE'), false);
  assert.equal(canVerifySalesRepRemittance('DISPATCHER'), false);
  assert.equal(canVerifySalesRepRemittance('ORDER_PUNCHER'), false);

  // 5. Summary roster builder & Dispatch Point resolver
  const dpResolved = resolveDispatchPointDetailsForOrder(testOrders[6], companies, dispatchPoints);
  assert.equal(dpResolved.name, 'Meerut Central Hub');

  const summaries = buildSalesRepRemittanceSummaries({
    tenantId: 'tenant_ms_enterprises',
    users: [repUser, billingUser],
    orders: testOrders,
    payments,
    remittanceLedger: ledgerEntries,
    companies,
    dispatchPoints,
    referenceDate,
  });
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].pendingRemittance, 60000);

  // 6. Canonical order ID & ledger deduplication (eliminates srl_pickup_#... vs srl_pickup_ord_... vs srrem_pickup_...)
  assert.equal(canonicalRemittanceOrderKey('ord_SR-ORD-2888', '#SR-ORD-2888'), 'ord_SR-ORD-2888');
  assert.equal(canonicalRemittanceOrderKey('#SR-ORD-2888', '#SR-ORD-2888'), 'ord_SR-ORD-2888');
  assert.equal(canonicalRemittanceOrderKey('', '#SR-ORD-2888'), 'ord_SR-ORD-2888');
  assert.equal(canonicalRemittanceOrderKey('SR-ORD-2888', null), 'ord_SR-ORD-2888');

  const duplicateLedger: SalesRepRemittanceEntry[] = [
    {
      id: 'srl_pickup_#SR-ORD-2888',
      tenant_id: 'tenant_ms_enterprises',
      sales_rep_id: repUser.id,
      sales_rep_name: repUser.name,
      entry_type: 'STOCK_PICKUP_DEBIT',
      order_id: '#SR-ORD-2888',
      order_number: '#SR-ORD-2888',
      debit_amount: 80562.72,
      credit_amount: 0,
      balance_after: 80562.72,
      created_at: '2026-11-23T19:52:23.000Z',
    },
    {
      id: 'srrem_pickup_ord_SR-ORD-2888_1795463544093',
      tenant_id: 'tenant_ms_enterprises',
      sales_rep_id: repUser.id,
      sales_rep_name: repUser.name,
      entry_type: 'STOCK_PICKUP_DEBIT',
      order_id: 'ord_SR-ORD-2888',
      order_number: '#SR-ORD-2888',
      debit_amount: 80562.72,
      credit_amount: 0,
      balance_after: 161125.44,
      created_at: '2026-11-23T19:52:24.092Z',
    },
    {
      id: 'srl_pickup_ord_SR-ORD-2888',
      tenant_id: 'tenant_ms_enterprises',
      sales_rep_id: repUser.id,
      sales_rep_name: repUser.name,
      entry_type: 'STOCK_PICKUP_DEBIT',
      order_id: 'ord_SR-ORD-2888',
      order_number: '#SR-ORD-2888',
      debit_amount: 80562.72,
      credit_amount: 0,
      balance_after: 80562.72,
      created_at: '2026-11-23T19:52:23.948Z',
    },
    {
      id: 'srrem_ver_pmt_1',
      tenant_id: 'tenant_ms_enterprises',
      sales_rep_id: repUser.id,
      sales_rep_name: repUser.name,
      entry_type: 'REMITTANCE_VERIFIED_CREDIT',
      payment_id: 'pmt_1',
      debit_amount: 0,
      credit_amount: 10000,
      balance_after: 70562.72,
      created_at: '2026-11-23T20:00:00.000Z',
    },
    {
      id: 'srl_remit_pmt_1',
      tenant_id: 'tenant_ms_enterprises',
      sales_rep_id: repUser.id,
      sales_rep_name: repUser.name,
      entry_type: 'REMITTANCE_VERIFIED_CREDIT',
      payment_id: 'pmt_1',
      debit_amount: 0,
      credit_amount: 10000,
      balance_after: 70562.72,
      created_at: '2026-11-23T20:00:00.000Z',
    },
  ];

  const dedupedLedger = deduplicateSalesRepRemittanceLedger(duplicateLedger);
  assert.equal(dedupedLedger.length, 2);
  assert.equal(dedupedLedger.find((e) => e.entry_type === 'STOCK_PICKUP_DEBIT')?.id, 'srl_pickup_ord_SR-ORD-2888');
  assert.equal(dedupedLedger.find((e) => e.entry_type === 'REMITTANCE_VERIFIED_CREDIT')?.id, 'srl_remit_pmt_1');

  const dedupedRemittance = computeSalesRepLivePendingRemittance({
    rep: repUser,
    orders: [makeOrder({ id: 'ord_SR-ORD-2888', order_number: '#SR-ORD-2888', status: 'INVOICED', total_amount: 80562.72 })],
    payments: [
      {
        id: 'pmt_1',
        tenant_id: 'tenant_ms_enterprises',
        payment_number: 'REM-1',
        retailer_id: repUser.id,
        retailer_name: repUser.name,
        amount: 10000,
        payment_mode: 'CASH',
        reference_number: 'CASH',
        payment_date: '2026-11-23',
        matched_invoice_id: null,
        status: 'VERIFIED',
        payment_purpose: 'SALES_REP_REMITTANCE',
        remitted_by_user_id: repUser.id,
      },
      {
        id: 'pmt_pending_ver',
        tenant_id: 'tenant_ms_enterprises',
        payment_number: 'REM-2',
        retailer_id: repUser.id,
        retailer_name: repUser.name,
        amount: 5000,
        payment_mode: 'UPI',
        reference_number: 'UTR-2',
        payment_date: '2026-11-24',
        matched_invoice_id: null,
        status: 'PENDING_VERIFICATION' as any,
        payment_purpose: 'SALES_REP_REMITTANCE',
        remitted_by_user_id: repUser.id,
      },
    ],
    remittanceLedger: duplicateLedger,
    users: [repUser, billingUser],
  });

  assert.equal(dedupedRemittance.totalDispatchedStockValue, 80562.72);
  assert.equal(dedupedRemittance.totalVerifiedRemitted, 10000);
  assert.equal(dedupedRemittance.pendingVerificationRemittance, 5000);
  assert.equal(dedupedRemittance.pendingRemittance, 70562.72);

  console.log('✅ All Sales Rep workflow, deduplication & remittance RBAC unit tests passed (6 suites verified).');
}

runSalesRepMetricsUnitTests();
