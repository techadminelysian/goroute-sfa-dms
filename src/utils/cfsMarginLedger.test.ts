import assert from 'node:assert/strict';
import {
  buildCfsMarginAccrualEntry,
  buildCfsMarginPayoutDebitEntry,
  canApproveMarginPayout,
  canDisburseMarginPayout,
  canInitiateMarginPayout,
  computeCfsMarginSummary,
  deduplicateCfsMarginLedger,
  isCfsMarginRateConfigured,
  reconcileAndDeduplicateCfsMarginLedger,
  resolveCfsMarginRatePercent,
  resolveCfsPayoutCycle,
  resolveCfsUserIdForOrder,
  syncCfsMarginLedgerWithInvoices,
} from './cfsMarginLedger';
import {
  buildPartyCreditRecords,
  calculatePartyCreditBreakdown,
  computeUserAccountSummary,
  reconcileUnallocatedVerifiedPayments,
  resolveOrderCreditExposure,
} from './creditLedger';
import {
  CfsMarginLedgerEntry,
  Company,
  Invoice,
  MarginPayoutRequest,
  Order,
  Payment,
  TenantSettings,
  User,
} from '../types';

function runCfsMarginLedgerTests() {
  const cfsUser: User = {
    id: 'usr_cfs_1',
    tenant_id: 'tenant_ms_enterprises',
    name: 'Ramesh CFS Agency',
    user_code: 'CFS-0001',
    mobile_number: '9811100001',
    role: 'COMMISSION_AGENT',
    company_scope: [],
    dispatch_point_id: 'dp_ofc_1',
    platform: 'MOBILE',
    is_active: true,
    cfs_margin_rate_percent: 2.5,
    cfs_company_margin_rates: {
      comp_amul: 2.2727,
      comp_2: 2.3913,
    },
    cfs_payout_cycle: 'WEEKLY',
  };

  const cfsExact: User = {
    ...cfsUser,
    cfs_margin_rate_percent: 2.0,
    cfs_company_margin_rates: {
      comp_a: 2.5,
    },
  };

  const salesExecUser: User = {
    id: 'usr_se_1',
    tenant_id: 'tenant_ms_enterprises',
    name: 'Vikram Sales Exec',
    user_code: 'SE-0001',
    mobile_number: '9811100002',
    role: 'SALES_EXECUTIVE',
    company_scope: [],
    dispatch_point_id: 'dp_ofc_1',
    platform: 'MOBILE',
    is_active: true,
  };

  const companies: Company[] = [
    {
      id: 'comp_a',
      tenant_id: 'tenant_ms_enterprises',
      name: 'Amul Dairy',
      code: 'AMUL',
      relationship_type: 'CF',
      gstin: '07AAAAA0000A1Z5',
      contact_person: 'Amul Ops',
      email: 'ops@amul.example.com',
      phone: '9800000001',
      dispatch_point_id: 'dp_ofc_1',
    },
    {
      id: 'comp_b',
      tenant_id: 'tenant_ms_enterprises',
      name: 'Mother Dairy',
      code: 'MOTH',
      relationship_type: 'SS',
      gstin: '07BBBBB0000B1Z5',
      contact_person: 'Mother Dairy Ops',
      email: 'ops@motherdairy.example.com',
      phone: '9800000002',
      dispatch_point_id: 'dp_ofc_1',
    },
    {
      id: 'comp_c',
      tenant_id: 'tenant_ms_enterprises',
      name: 'Brittania',
      code: 'BRIT',
      relationship_type: 'TCD',
      gstin: '07CCCCC0000C1Z5',
      contact_person: 'Brit Ops',
      email: 'ops@brit.example.com',
      phone: '9800000003',
      dispatch_point_id: 'dp_ofc_1',
    },
  ];

  // Configure exact percentage overrides
  const testCfs: User = {
    ...cfsExact,
    cfs_margin_rate_percent: 2.5,
    cfs_company_margin_rates: {
      comp_b: 3.0,
    },
    cfs_payout_cycle: 'BI_WEEKLY',
  };

  const tenantSettings: Partial<TenantSettings> = {
    default_cfs_payout_cycle: 'MONTHLY',
  };

  assert.equal(resolveCfsMarginRatePercent(testCfs, 'comp_a'), 2.5);
  assert.equal(resolveCfsMarginRatePercent(testCfs, 'comp_b'), 3.0);
  assert.equal(resolveCfsPayoutCycle(testCfs, tenantSettings), 'BI_WEEKLY');
  assert.equal(resolveCfsPayoutCycle({ ...testCfs, cfs_payout_cycle: undefined }, tenantSettings), 'MONTHLY');

  // 1. Order attribution: CFS order even when retailer_id is an outlet ret_outlet_1
  const cfsOrder1: Order = {
    id: 'ord_cfs_1',
    tenant_id: 'tenant_ms_enterprises',
    order_number: '#ORD-101',
    channel: 'GT',
    company_id: 'comp_a',
    retailer_id: 'ret_outlet_1',
    retailer_name_raw: 'Gupta Kirana Store',
    beat_name: 'Sector 11',
    dispatch_point_id: 'dp_ofc_1',
    created_by_user_id: 'usr_cfs_1',
    commission_agent_id: 'usr_cfs_1',
    order_source_role: 'COMMISSION_AGENT',
    order_date: '2026-12-01',
    delivery_date: '2026-12-02',
    status: 'INVOICED',
    total_amount: 22000,
    tax_amount: 0,
    lines: [],
    has_below_cost_lines: false,
  };

  const cfsOrder2: Order = {
    ...cfsOrder1,
    id: 'ord_cfs_2',
    order_number: '#ORD-102',
    company_id: 'comp_b',
    total_amount: 23000,
  };

  const cfsOrder3: Order = {
    ...cfsOrder1,
    id: 'ord_cfs_3',
    order_number: '#ORD-103',
    company_id: 'comp_c',
    total_amount: 7000,
  };

  const seOrder: Order = {
    ...cfsOrder1,
    id: 'ord_se_1',
    order_number: '#ORD-104',
    created_by_user_id: 'usr_se_1',
    commission_agent_id: null,
    order_source_role: 'SALES_EXECUTIVE',
    total_amount: 15000,
  };

  assert.equal(resolveCfsUserIdForOrder(cfsOrder1, [testCfs, salesExecUser]), 'usr_cfs_1');
  assert.equal(resolveCfsUserIdForOrder(seOrder, [testCfs, salesExecUser]), null);

  // Verify Party Ledger / Credit Breakdown keeps 100% gross (₹22K + ₹23K + ₹7K = ₹52,000)
  const grossCreditBreakdown = calculatePartyCreditBreakdown({
    matchIds: ['ret_outlet_1'],
    matchNames: ['Gupta Kirana Store'],
    creditLimit: 100000,
    orders: [cfsOrder1, cfsOrder2, cfsOrder3],
    invoices: [],
    payments: [],
  });
  assert.equal(grossCreditBreakdown.nonCancelledOrdersTotal, 52000);
  assert.equal(grossCreditBreakdown.totalLiability, 52000);

  // Build Invoices & deterministic Margin Accruals
  const inv1: Invoice = {
    id: 'inv_cfs_1',
    tenant_id: 'tenant_ms_enterprises',
    invoice_number: 'INV-2026-001',
    invoice_type: 'REGISTERED_GST',
    order_id: 'ord_cfs_1',
    company_id: 'comp_a',
    retailer_id: 'ret_outlet_1',
    retailer_name: 'Gupta Kirana Store',
    cfs_user_id: 'usr_cfs_1',
    dispatch_point_id: 'dp_ofc_1',
    subtotal: 22000,
    cgst: 0,
    sgst: 0,
    igst: 0,
    invoice_date: '2026-12-01',
    due_date: '2026-12-15',
    total_amount: 22000,
    paid_amount: 0,
    status: 'UNPAID',
  };
  const inv2: Invoice = {
    ...inv1,
    id: 'inv_cfs_2',
    invoice_number: 'INV-2026-002',
    order_id: 'ord_cfs_2',
    company_id: 'comp_b',
    total_amount: 23000,
  };
  const inv3: Invoice = {
    ...inv1,
    id: 'inv_cfs_3',
    invoice_number: 'INV-2026-003',
    order_id: 'ord_cfs_3',
    company_id: 'comp_c',
    total_amount: 7000,
  };

  const accrual1 = buildCfsMarginAccrualEntry({
    invoice: inv1,
    order: cfsOrder1,
    cfsUser: testCfs,
    companies,
    nowIso: '2026-12-01T10:00:00.000Z',
  });
  const accrual2 = buildCfsMarginAccrualEntry({
    invoice: inv2,
    order: cfsOrder2,
    cfsUser: testCfs,
    companies,
    nowIso: '2026-12-01T10:01:00.000Z',
  });
  const accrual3 = buildCfsMarginAccrualEntry({
    invoice: inv3,
    order: cfsOrder3,
    cfsUser: testCfs,
    companies,
    nowIso: '2026-12-01T10:02:00.000Z',
  });

  assert.equal(accrual1.id, 'cml_inv_cfs_1');
  assert.equal(accrual1.earned_margin, 550);
  assert.equal(accrual1.status, 'LOCKED_UNPAID_INVOICE');
  assert.equal(accrual1.credit_amount, 550); // 22000 * 2.5%
  assert.equal(accrual2.credit_amount, 690); // 23000 * 3.0%
  assert.equal(accrual3.credit_amount, 175); // 7000 * 2.5%

  // 2. Partial payment MUST keep accrual LOCKED_UNPAID_INVOICE; 100% settlement unlocks ELIGIBLE_FOR_PAYOUT
  const inv1Partial: Invoice = { ...inv1, paid_amount: 12000, status: 'PARTIAL' };
  const inv2Paid: Invoice = { ...inv2, paid_amount: 23000, status: 'PAID' };

  const syncAfterPartial = syncCfsMarginLedgerWithInvoices({
    entries: [accrual1, accrual2, accrual3],
    invoices: [inv1Partial, inv2Paid, inv3],
    users: [testCfs],
    nowIso: '2026-12-02T09:00:00.000Z',
  });

  const entry1AfterPartial = syncAfterPartial.nextEntries.find((e) => e.id === accrual1.id)!;
  const entry2AfterPartial = syncAfterPartial.nextEntries.find((e) => e.id === accrual2.id)!;
  const entry3AfterPartial = syncAfterPartial.nextEntries.find((e) => e.id === accrual3.id)!;

  assert.equal(entry1AfterPartial.status, 'LOCKED_UNPAID_INVOICE');
  assert.equal(entry2AfterPartial.status, 'ELIGIBLE_FOR_PAYOUT');
  assert.equal(entry3AfterPartial.status, 'LOCKED_UNPAID_INVOICE');

  // 3. Credit Note reduction recalculates LOCKED accrual accurately
  const inv3AfterCN: Invoice = {
    ...inv3,
    gross_amount: 7000,
    credit_note_discount_amount: 1000,
    total_amount: 6000, // 6000 * 2.5% = ₹150
    paid_amount: 6000,
    status: 'PAID',
  };
  const inv1FullPaid: Invoice = { ...inv1, paid_amount: 22000, status: 'PAID' };

  const syncAfterCNAndFull = syncCfsMarginLedgerWithInvoices({
    entries: syncAfterPartial.nextEntries,
    invoices: [inv1FullPaid, inv2Paid, inv3AfterCN],
    users: [testCfs],
    nowIso: '2026-12-03T12:00:00.000Z',
  });

  const unlocked1 = syncAfterCNAndFull.nextEntries.find((e) => e.id === accrual1.id)!;
  const unlocked2 = syncAfterCNAndFull.nextEntries.find((e) => e.id === accrual2.id)!;
  const unlocked3 = syncAfterCNAndFull.nextEntries.find((e) => e.id === accrual3.id)!;

  assert.equal(unlocked1.status, 'ELIGIBLE_FOR_PAYOUT');
  assert.equal(unlocked2.status, 'ELIGIBLE_FOR_PAYOUT');
  assert.equal(unlocked3.status, 'ELIGIBLE_FOR_PAYOUT');
  assert.equal(unlocked3.gross_order_amount, 6000);
  assert.equal(unlocked3.credit_amount, 150);

  const preRequestSummary = computeCfsMarginSummary({
    cfsUser: testCfs,
    ledgerEntries: syncAfterCNAndFull.nextEntries,
    tenantSettings,
  });
  assert.equal(preRequestSummary.locked_margin, 0);
  assert.equal(preRequestSummary.eligible_margin, 550 + 690 + 150); // 1390
  assert.equal(preRequestSummary.net_unpaid_margin_balance, 1390);
  assert.equal(preRequestSummary.paid_margin_total, 0);

  // 4. Rejection / Approval / Disbursement lifecycle & deterministic debit entry
  const payoutRequest: MarginPayoutRequest = {
    id: 'mpr_test_1',
    tenant_id: 'tenant_ms_enterprises',
    request_number: 'MPR-2026-0001',
    cfs_user_id: testCfs.id,
    cfs_user_code: testCfs.user_code,
    cfs_name: testCfs.name,
    payout_cycle: 'BI_WEEKLY',
    ledger_entry_ids: [unlocked1.id, unlocked2.id, unlocked3.id],
    order_ids: ['ord_cfs_1', 'ord_cfs_2', 'ord_cfs_3'],
    invoice_ids: ['inv_cfs_1', 'inv_cfs_2', 'inv_cfs_3'],
    total_gross_amount: 51000,
    total_margin_amount: 1390,
    status: 'PAID',
    requested_by_user_id: 'usr_acc',
    requested_by_name: 'Sunita Accountant',
    requested_by_role: 'ACCOUNTANT',
    requested_at: '2026-12-04T10:00:00.000Z',
    reviewed_by_user_id: 'usr_admin',
    reviewed_by_name: 'Yash Admin',
    reviewed_by_role: 'ADMIN',
    reviewed_at: '2026-12-04T11:00:00.000Z',
    disbursed_by_user_id: 'usr_acc',
    disbursed_by_name: 'Sunita Accountant',
    payout_mode: 'NEFT_RTGS',
    utr_number: 'UTRHDFC99887766',
    payout_date: '2026-12-04',
  };

  const paidAccruals: CfsMarginLedgerEntry[] = syncAfterCNAndFull.nextEntries.map((e) => ({
    ...e,
    status: 'PAID',
    payout_request_id: payoutRequest.id,
    payout_mode: 'NEFT_RTGS',
    utr_number: 'UTRHDFC99887766',
    payout_date: '2026-12-04',
  }));

  const debitEntry = buildCfsMarginPayoutDebitEntry({
    request: payoutRequest,
    disbursedByUser: { id: 'usr_acc', name: 'Sunita Accountant' },
    payoutMode: 'NEFT_RTGS',
    utrNumber: 'UTRHDFC99887766',
    payoutDate: '2026-12-04',
  });
  assert.equal(debitEntry.id, 'cml_payout_mpr_test_1');
  assert.equal(debitEntry.debit_amount, 1390);
  assert.equal(debitEntry.credit_amount, 0);

  const dedupedLedger = deduplicateCfsMarginLedger([...paidAccruals, debitEntry, debitEntry]);
  assert.equal(dedupedLedger.length, 4); // 3 accruals + 1 deterministic debit

  const postPayoutSummary = computeCfsMarginSummary({
    cfsUser: testCfs,
    ledgerEntries: dedupedLedger,
    tenantSettings,
  });
  assert.equal(postPayoutSummary.paid_margin_total, 1390);
  assert.equal(postPayoutSummary.net_unpaid_margin_balance, 0);
  assert.equal(postPayoutSummary.eligible_margin, 0);

  // 5. Strict Maker-Checker Role Permissions
  assert.equal(canInitiateMarginPayout('ACCOUNTANT'), true);
  assert.equal(canDisburseMarginPayout('ACCOUNTANT'), true);
  assert.equal(canApproveMarginPayout('ACCOUNTANT'), false);

  assert.equal(canApproveMarginPayout('ADMIN'), true);
  assert.equal(canApproveMarginPayout('SUB_ADMIN'), true);

  assert.equal(canInitiateMarginPayout('BILLING'), false);
  assert.equal(canApproveMarginPayout('BILLING'), false);
  assert.equal(canDisburseMarginPayout('BILLING'), false);

  assert.equal(canInitiateMarginPayout('COMMISSION_AGENT'), false);
  assert.equal(canApproveMarginPayout('COMMISSION_AGENT'), false);
  assert.equal(canDisburseMarginPayout('COMMISSION_AGENT'), false);

  // 6. Explicit CFS Margin Rate Configuration Check (0% is valid; undefined/null/NaN are unconfigured)
  assert.equal(isCfsMarginRateConfigured(testCfs), true);
  assert.equal(isCfsMarginRateConfigured({ ...testCfs, cfs_margin_rate_percent: 0, cfs_company_margin_rates: {} }), true);
  assert.equal(
    isCfsMarginRateConfigured({ ...testCfs, cfs_margin_rate_percent: undefined, cfs_company_margin_rates: {} }),
    false
  );
  assert.equal(
    isCfsMarginRateConfigured({ ...testCfs, cfs_margin_rate_percent: null as unknown as number, cfs_company_margin_rates: {} }),
    false
  );
  assert.equal(
    isCfsMarginRateConfigured({ ...testCfs, cfs_margin_rate_percent: undefined, cfs_company_margin_rates: { comp_b: 0 } }, 'comp_b'),
    true
  );
  assert.equal(
    isCfsMarginRateConfigured({ ...testCfs, cfs_margin_rate_percent: 0, cfs_company_margin_rates: { comp_b: 3 } }, 'comp_b'),
    true
  );

  // 7. Duplicate Reconciliation collapses legacy cml_inv_inv_* and random doc IDs into cml_<invoice_id>
  const reconciled = reconcileAndDeduplicateCfsMarginLedger({
    entries: [
      { docId: 'cml_inv_inv_cfs_1', entry: { ...accrual1, id: 'cml_inv_inv_cfs_1' } },
      { docId: 'rand_xyz_123', entry: { ...accrual1, id: 'rand_xyz_123', status: 'ELIGIBLE_FOR_PAYOUT' } },
      { docId: 'cml_inv_cfs_2', entry: unlocked2 },
      { docId: 'cml_inv_cfs_3', entry: unlocked3 },
    ],
    invoices: [inv1FullPaid, inv2Paid, inv3AfterCN],
    orders: [cfsOrder1, cfsOrder2, cfsOrder3],
    users: [testCfs],
    companies,
  });
  assert.equal(reconciled.deduplicatedEntries.length, 3);
  assert.deepEqual(reconciled.docIdsToDelete.sort(), ['cml_inv_inv_cfs_1', 'rand_xyz_123']);
  assert.equal(reconciled.deduplicatedEntries.find((e) => e.invoice_id === 'inv_cfs_1')?.id, 'cml_inv_cfs_1');

  // 8. Canonical users/{userId}.account_summary computation
  const summaryUser: User = { ...testCfs, credit_limit: 100000 };
  const acctSummary = computeUserAccountSummary(summaryUser, {
    orders: [cfsOrder1, cfsOrder2, cfsOrder3],
    invoices: [inv1FullPaid, inv2Paid, inv3AfterCN],
    payments: [
      {
        id: 'pay_test_1',
        tenant_id: 'tenant_ms_enterprises',
        payment_number: 'PAY-2026-0001',
        retailer_id: 'usr_cfs_1',
        retailer_name: testCfs.name,
        amount: 50000,
        verified_amount: 50000,
        payment_mode: 'NEFT_RTGS',
        reference_number: 'UTR123456',
        payment_date: '2026-12-03',
        matched_invoice_id: null,
        status: 'VERIFIED',
      },
    ],
    cfsMarginLedger: dedupedLedger,
    tenantSettings,
    allUsers: [summaryUser],
  });
  assert.equal(acctSummary.verified_order_value, 52000);
  assert.equal(acctSummary.credit_limit, 100000);
  assert.equal(acctSummary.remittance_collected, 50000);
  assert.equal(acctSummary.margin_summary.total_earned, 1390);
  assert.equal(acctSummary.margin_summary.paid_margin, 1390);
  assert.equal(acctSummary.margin_summary.eligible_margin, 0);
  assert.equal(acctSummary.margin_summary.margin_rate_percent, 2.5);
  assert.equal(acctSummary.margin_summary.payout_cycle, 'BI_WEEKLY');

  // 9. Regression: CFS-014 (usr_1797248785874) order debit + BE invoice CN discount + unallocated payment FIFO unlock
  const cfs014User: User = {
    id: 'usr_1797248785874',
    tenant_id: 'tenant_ms_enterprises',
    name: 'Amit Singh',
    user_code: 'CFS-014',
    mobile_number: '9876543210',
    role: 'COMMISSION_AGENT',
    company_scope: ['comp_amul'],
    dispatch_point_id: 'dp_ofc_1',
    platform: 'MOBILE',
    is_active: true,
    credit_limit: 50000,
    credit_gate_enabled: true,
    cfs_margin_rate_percent: 2.5,
    cfs_payout_cycle: 'WEEKLY',
  };

  const cfs014Order: Order = {
    ...cfsOrder1,
    id: 'ord_CFS-141226-0012',
    order_number: 'CFS-141226-0012',
    created_by_user_id: 'usr_1797248785874',
    commission_agent_id: 'usr_1797248785874',
    retailer_id: '',
    retailer_name_raw: 'Amit Singh',
    channel: 'GT',
    order_source_role: 'COMMISSION_AGENT',
    status: 'INVOICED',
    total_amount: 17255,
    order_date: '2026-12-14',
    lines: [],
  };

  const cfs014Invoice: Invoice = {
    ...inv1,
    id: 'inv_1797496666444',
    invoice_number: 'INV-2026-014',
    order_id: 'ord_CFS-141226-0012',
    retailer_id: '', // Legacy missing retailer_id on CFS invoice
    cfs_user_id: 'usr_1797248785874',
    retailer_name: 'Amit Singh',
    invoice_date: '2026-12-14',
    gross_amount: 17255,
    total_amount: 16823.62,
    is_credit_note_discount: true,
    credit_note_discount_amount: 431.38,
    credit_note_number: 'CN-2026-4464',
    discount_approval_status: 'APPROVED',
    paid_amount: 0,
    status: 'UNPAID',
  };

  const cfs014Payment: Payment = {
    id: 'pay_1797499425965',
    tenant_id: 'tenant_ms_enterprises',
    payment_number: 'PAY-2026-7478',
    retailer_id: 'usr_1797248785874',
    retailer_name: 'Amit Singh',
    amount: 17500,
    verified_amount: 17500,
    payment_mode: 'NEFT_RTGS',
    reference_number: 'UTR-CFS014-7478',
    payment_date: '2026-12-15',
    matched_invoice_id: null,
    status: 'VERIFIED',
  };

  const cfs014PartyRecords = buildPartyCreditRecords({
    retailers: [],
    distributors: [],
    users: [cfs014User],
    orders: [cfs014Order],
    invoices: [cfs014Invoice],
    payments: [cfs014Payment],
    defaultCreditLimit: 50000,
  });
  assert.equal(cfs014PartyRecords.length, 1);
  assert.equal(cfs014PartyRecords[0].non_cancelled_orders_total, 17255);
  assert.equal(cfs014PartyRecords[0].credit_note_discounts_total, 431.38);
  assert.equal(cfs014PartyRecords[0].verified_payments_total, 17500);
  assert.equal(cfs014PartyRecords[0].total_liability, -676.38);
  assert.equal(cfs014PartyRecords[0].remaining_credit, 50676.38);

  const cfs014SummaryBefore = computeUserAccountSummary(cfs014User, {
    orders: [cfs014Order],
    invoices: [cfs014Invoice],
    payments: [cfs014Payment],
    tenantSettings,
    allUsers: [cfs014User],
    defaultCreditLimit: 50000,
  });
  assert.equal(cfs014SummaryBefore.total_liability, -676.38);
  assert.equal(cfs014SummaryBefore.available_credit, 50676.38);
  assert.equal(cfs014SummaryBefore.verified_order_value, 17255);
  assert.equal(cfs014SummaryBefore.remittance_collected, 17500);

  // Order exposure check includes prior net credit balance (-676.38)
  const nextCfsOrder: Order = {
    ...cfs014Order,
    id: 'ord_CFS-next',
    order_number: 'CFS-141226-0099',
    status: 'PENDING_VERIFICATION',
    total_amount: 1000,
    order_date: '2026-12-16',
  };
  const exposure = resolveOrderCreditExposure({
    order: nextCfsOrder,
    retailers: [],
    distributors: [],
    users: [cfs014User],
    orders: [cfs014Order, nextCfsOrder],
    invoices: [cfs014Invoice],
    payments: [cfs014Payment],
    defaultCreditLimit: 50000,
  });
  assert.equal(exposure.priorUnpaidOrders, -676.38);
  assert.equal(exposure.totalLiability, 323.62);
  assert.equal(exposure.remainingCredit, 49676.38);

  // Backfill FIFO settlement links pay_1797499425965 -> inv_1797496666444 and marks it PAID
  const lockedAccrual014 = buildCfsMarginAccrualEntry({
    invoice: cfs014Invoice,
    order: cfs014Order,
    cfsUser: cfs014User,
    companies,
    nowIso: '2026-12-14T10:00:00.000Z',
  });
  assert.equal(lockedAccrual014.status, 'LOCKED_UNPAID_INVOICE');

  const fifoResult = reconcileUnallocatedVerifiedPayments({
    payments: [cfs014Payment],
    invoices: [cfs014Invoice],
    orders: [cfs014Order],
    users: [cfs014User],
    distributors: [],
    retailers: [],
    defaultCreditLimit: 50000,
  });
  assert.equal(fifoResult.changedInvoices.length, 1);
  assert.equal(fifoResult.changedPayments.length, 1);
  assert.equal(fifoResult.changedInvoices[0].status, 'PAID');
  assert.equal(fifoResult.changedInvoices[0].paid_amount, 16823.62);
  assert.equal(fifoResult.changedInvoices[0].retailer_id, 'usr_1797248785874');
  assert.deepEqual(fifoResult.changedPayments[0].allocations, [
    {
      invoice_id: 'inv_1797496666444',
      invoice_number: 'INV-2026-014',
      amount: 16823.62,
    },
  ]);

  // Idempotent on second pass
  const secondPass = reconcileUnallocatedVerifiedPayments({
    payments: fifoResult.payments,
    invoices: fifoResult.invoices,
    orders: [cfs014Order],
    users: [cfs014User],
    distributors: [],
    retailers: [],
    defaultCreditLimit: 50000,
  });
  assert.equal(secondPass.changedInvoices.length, 0);
  assert.equal(secondPass.changedPayments.length, 0);

  // Syncing CFS margin ledger after FIFO settlement unlocks the margin entry to ELIGIBLE_FOR_PAYOUT
  const synced014Margin = syncCfsMarginLedgerWithInvoices({
    entries: [lockedAccrual014],
    invoices: fifoResult.invoices,
    users: [cfs014User],
    nowIso: '2026-12-15T12:00:00.000Z',
  });
  assert.equal(synced014Margin.changedEntries.length, 1);
  assert.equal(synced014Margin.changedEntries[0].id, 'cml_inv_1797496666444');
  assert.equal(synced014Margin.changedEntries[0].status, 'ELIGIBLE_FOR_PAYOUT');

  console.log('ALL CFS MARGIN LEDGER TESTS PASSED');
}

runCfsMarginLedgerTests();
