import assert from 'node:assert/strict';
import {
  calculatePartyCreditBreakdown,
  canApproveCreditNoteDiscount,
  canVerifyB2BPayments,
  evaluatePaymentVerificationMismatch,
  findDuplicatePaymentReference,
  normalizePaymentStatusValue,
  reconcileAndDeduplicatePartyLedgerEntries,
} from './creditLedger';
import { DistributorInstitution, Invoice, Order, PartyLedgerEntry, Payment, User } from '../types';

function runLedgerApprovalTests() {
  const baseOrder: Order = {
    id: 'ord_dist_1',
    tenant_id: 'tenant_ms_enterprises',
    order_number: '#1001',
    channel: 'DISTRIBUTOR',
    company_id: 'comp_1',
    retailer_id: 'usr_dist_a',
    retailer_name_raw: 'Ashish Tyagi',
    beat_name: 'Central',
    dispatch_point_id: 'dp_1',
    created_by_user_id: 'usr_dist_a',
    order_source_role: 'DISTRIBUTOR',
    order_date: '2026-11-24',
    delivery_date: '2026-11-25',
    status: 'INVOICED',
    total_amount: 10000,
    tax_amount: 0,
    lines: [],
    has_below_cost_lines: false,
  };

  // 1. Strict canonical ID matching (no fuzzy name collision between two same-named users)
  const sameNameOtherOrder: Order = {
    ...baseOrder,
    id: 'ord_dist_other_same_name',
    order_number: '#1002',
    retailer_id: 'usr_dist_b',
    created_by_user_id: 'usr_dist_b',
    retailer_name_raw: 'Ashish Tyagi',
    total_amount: 25000,
  };
  const sameNameOtherPayment: Payment = {
    id: 'pmt_other_same_name',
    tenant_id: 'tenant_ms_enterprises',
    payment_number: 'PAY-2001',
    retailer_id: 'usr_dist_b',
    retailer_name: 'Ashish Tyagi',
    amount: 5000,
    payment_mode: 'UPI',
    reference_number: 'UTR2001',
    payment_date: '2026-11-24',
    matched_invoice_id: null,
    status: 'VERIFIED',
  };

  const isolatedBreakdown = calculatePartyCreditBreakdown({
    matchIds: ['usr_dist_a'],
    matchNames: ['Ashish Tyagi'],
    creditLimit: 50000,
    orders: [baseOrder, sameNameOtherOrder],
    invoices: [],
    payments: [sameNameOtherPayment],
  });
  assert.equal(isolatedBreakdown.nonCancelledOrdersCount, 1);
  assert.equal(isolatedBreakdown.nonCancelledOrdersTotal, 10000);
  assert.equal(isolatedBreakdown.verifiedPaymentsTotal, 0);
  assert.equal(isolatedBreakdown.totalLiability, 10000);
  assert.equal(isolatedBreakdown.remainingCredit, 40000);

  // 2. Exclude SALES_REP_REMITTANCE from B2B party credit breakdown
  const repRemittancePayment: Payment = {
    id: 'pmt_remit_1',
    tenant_id: 'tenant_ms_enterprises',
    payment_number: 'REM-101',
    retailer_id: 'usr_dist_a', // even if matched by ID, purpose excludes it from B2B ledger
    retailer_name: 'Ashish Tyagi',
    amount: 4000,
    payment_mode: 'CASH',
    reference_number: 'CASH-101',
    payment_date: '2026-11-24',
    matched_invoice_id: null,
    status: 'VERIFIED',
    payment_purpose: 'SALES_REP_REMITTANCE',
  };
  const b2bVerifiedPayment: Payment = {
    id: 'pmt_b2b_1',
    tenant_id: 'tenant_ms_enterprises',
    payment_number: 'PAY-101',
    retailer_id: 'usr_dist_a',
    retailer_name: 'Ashish Tyagi',
    amount: 2500,
    payment_mode: 'NEFT_RTGS',
    reference_number: 'UTR101',
    payment_date: '2026-11-24',
    matched_invoice_id: null,
    status: 'VERIFIED',
    payment_purpose: 'PARTY_CREDIT_SETTLEMENT',
  };

  const remittanceExcludedBreakdown = calculatePartyCreditBreakdown({
    matchIds: ['usr_dist_a'],
    matchNames: ['Ashish Tyagi'],
    creditLimit: 50000,
    orders: [baseOrder],
    invoices: [],
    payments: [repRemittancePayment, b2bVerifiedPayment],
  });
  assert.equal(remittanceExcludedBreakdown.verifiedPaymentsTotal, 2500);
  assert.equal(remittanceExcludedBreakdown.totalLiability, 7500);

  // 3. Payment status normalization (mobile PENDING_VERIFICATION -> PENDING; preserve PENDING_ADMIN_APPROVAL)
  assert.equal(normalizePaymentStatusValue('PENDING_VERIFICATION'), 'PENDING');
  assert.equal(normalizePaymentStatusValue('PENDING'), 'PENDING');
  assert.equal(normalizePaymentStatusValue('PENDING_ADMIN_APPROVAL'), 'PENDING_ADMIN_APPROVAL');
  assert.equal(normalizePaymentStatusValue('VERIFIED'), 'VERIFIED');
  assert.equal(normalizePaymentStatusValue('FLAGGED'), 'FLAGGED');
  assert.equal(normalizePaymentStatusValue('REJECTED'), 'REJECTED');

  // 4. RBAC alignment: Discount approval vs B2B payment verification
  assert.equal(canApproveCreditNoteDiscount('ADMIN'), true);
  assert.equal(canApproveCreditNoteDiscount('SUB_ADMIN'), true);
  assert.equal(canApproveCreditNoteDiscount('BILLING'), false);
  assert.equal(canApproveCreditNoteDiscount('ACCOUNTANT'), false);
  assert.equal(canApproveCreditNoteDiscount('SALES_EXECUTIVE'), false);

  assert.equal(canVerifyB2BPayments('ADMIN'), true);
  assert.equal(canVerifyB2BPayments('SUB_ADMIN'), true);
  assert.equal(canVerifyB2BPayments('ACCOUNTANT'), true);
  assert.equal(canVerifyB2BPayments('BILLING'), false);
  assert.equal(canVerifyB2BPayments('SALES_EXECUTIVE'), false);

  // 5. PENDING_ADMIN_APPROVAL protection: pending discount must NOT reduce party liability
  const pendingDiscountInvoice: Invoice = {
    id: 'inv_pending_1',
    tenant_id: 'tenant_ms_enterprises',
    invoice_number: 'INV-GST-1001',
    order_id: 'ord_dist_1',
    company_id: 'comp_1',
    dispatch_point_id: 'dp_1',
    retailer_id: 'usr_dist_a',
    retailer_name: 'Ashish Tyagi',
    invoice_date: '2026-11-24',
    due_date: '2026-12-08',
    invoice_type: 'REGISTERED_GST',
    subtotal: 10000,
    cgst: 0,
    sgst: 0,
    igst: 0,
    gross_amount: 10000,
    total_amount: 10000,
    paid_amount: 0,
    status: 'UNPAID',
    is_locked: true,
    discount_approval_status: 'PENDING_ADMIN_APPROVAL',
    pending_discount_type: 'FLAT',
    pending_discount_value: 1500,
    pending_discount_amount: 1500,
    credit_note_discount_amount: 0,
    is_credit_note_discount: false,
  };

  const pendingBreakdown = calculatePartyCreditBreakdown({
    matchIds: ['usr_dist_a'],
    matchNames: ['Ashish Tyagi'],
    creditLimit: 50000,
    orders: [baseOrder],
    invoices: [pendingDiscountInvoice],
    payments: [],
  });
  assert.equal(pendingBreakdown.creditNoteDiscountsTotal, 0);
  assert.equal(pendingBreakdown.totalLiability, 10000);

  const approvedDiscountInvoice: Invoice = {
    ...pendingDiscountInvoice,
    is_locked: false,
    discount_approval_status: 'APPROVED',
    total_amount: 8500,
    is_credit_note_discount: true,
    credit_note_discount_amount: 1500,
  };
  const approvedBreakdown = calculatePartyCreditBreakdown({
    matchIds: ['usr_dist_a'],
    matchNames: ['Ashish Tyagi'],
    creditLimit: 50000,
    orders: [baseOrder],
    invoices: [approvedDiscountInvoice],
    payments: [],
  });
  assert.equal(approvedBreakdown.creditNoteDiscountsTotal, 1500);
  assert.equal(approvedBreakdown.totalLiability, 8500);

  // 6. Signed negative balance / Advance Credit calculation (verified_amount precedence)
  const advanceOverpayment: Payment = {
    ...b2bVerifiedPayment,
    id: 'pmt_adv_1',
    amount: 12000,
    submitted_amount: 10000,
    verified_amount: 12000,
  };
  const advanceBreakdown = calculatePartyCreditBreakdown({
    matchIds: ['usr_dist_a'],
    matchNames: ['Ashish Tyagi'],
    creditLimit: 50000,
    orders: [baseOrder],
    invoices: [],
    payments: [advanceOverpayment],
  });
  assert.equal(advanceBreakdown.verifiedPaymentsTotal, 12000);
  assert.equal(advanceBreakdown.totalLiability, -2000);
  assert.equal(advanceBreakdown.advanceCredit, 2000);
  assert.equal(advanceBreakdown.remainingCredit, 52000);
  assert.equal(advanceBreakdown.fundShortage, 0);

  // 7. Asymmetric Anti-Fraud Payment Mismatch Verification Rules
  const exactRes = evaluatePaymentVerificationMismatch({
    submittedAmount: 10000,
    verifiedAmount: 10000,
    actorRole: 'ACCOUNTANT',
  });
  assert.equal(exactRes.hasMismatch, false);
  assert.equal(exactRes.requiresAdminApproval, false);
  assert.equal(exactRes.nextStatus, 'VERIFIED');
  assert.equal(exactRes.discrepancyStatus, 'NONE');
  assert.equal(exactRes.variance, 0);

  const overRes = evaluatePaymentVerificationMismatch({
    submittedAmount: 10000,
    verifiedAmount: 10500,
    actorRole: 'ACCOUNTANT',
  });
  assert.equal(overRes.hasMismatch, true);
  assert.equal(overRes.isOverReceipt, true);
  assert.equal(overRes.requiresAdminApproval, false);
  assert.equal(overRes.nextStatus, 'VERIFIED');
  assert.equal(overRes.discrepancyStatus, 'OVER_RECEIPT_VERIFIED');
  assert.equal(overRes.variance, 500);

  const shortAccountantRes = evaluatePaymentVerificationMismatch({
    submittedAmount: 10000,
    verifiedAmount: 8500,
    actorRole: 'ACCOUNTANT',
  });
  assert.equal(shortAccountantRes.hasMismatch, true);
  assert.equal(shortAccountantRes.isShortReceipt, true);
  assert.equal(shortAccountantRes.requiresAdminApproval, true);
  assert.equal(shortAccountantRes.nextStatus, 'PENDING_ADMIN_APPROVAL');
  assert.equal(shortAccountantRes.discrepancyStatus, 'SHORT_RECEIPT_APPROVAL');
  assert.equal(shortAccountantRes.variance, -1500);

  const shortAdminRes = evaluatePaymentVerificationMismatch({
    submittedAmount: 10000,
    verifiedAmount: 8500,
    actorRole: 'ADMIN',
  });
  assert.equal(shortAdminRes.hasMismatch, true);
  assert.equal(shortAdminRes.isShortReceipt, true);
  assert.equal(shortAdminRes.requiresAdminApproval, false);
  assert.equal(shortAdminRes.nextStatus, 'VERIFIED');
  assert.equal(shortAdminRes.discrepancyStatus, 'SHORT_RECEIPT_APPROVED');
  assert.equal(shortAdminRes.variance, -1500);

  // 8. Duplicate non-cash UTR / reference_number guard
  const dupTestPayments: Payment[] = [
    b2bVerifiedPayment, // VERIFIED UTR101
    {
      ...b2bVerifiedPayment,
      id: 'pmt_flagged_utr',
      status: 'FLAGGED',
      reference_number: 'UTR-FLAGGED-99',
    },
    {
      ...b2bVerifiedPayment,
      id: 'pmt_cash_1',
      payment_mode: 'CASH',
      reference_number: 'CASH-SAME',
      status: 'VERIFIED',
    },
  ];
  assert.ok(
    findDuplicatePaymentReference({
      payments: dupTestPayments,
      paymentMode: 'NEFT_RTGS',
      referenceNumber: 'utr101',
    })
  );
  assert.equal(
    findDuplicatePaymentReference({
      payments: dupTestPayments,
      paymentMode: 'NEFT_RTGS',
      referenceNumber: 'UTR-FLAGGED-99',
    }),
    undefined
  );
  assert.equal(
    findDuplicatePaymentReference({
      payments: dupTestPayments,
      paymentMode: 'CASH',
      referenceNumber: 'CASH-SAME',
    }),
    undefined
  );

  // 9. Idempotent party_ledger payment deduplication & canonical Android sync backfill
  const cfsUser: User = {
    id: 'usr_cfs_1',
    tenant_id: 'tenant_ms_enterprises',
    name: 'Rohan Sharma (CFS)',
    mobile_number: '9988776655',
    role: 'COMMISSION_AGENT',
    user_code: 'CFS-0001',
    platform: 'MOBILE',
    company_scope: ['comp_1'],
    dispatch_point_id: null,
    credit_limit: 100000,
  };
  const distUser: User = {
    id: 'usr_dist_1',
    tenant_id: 'tenant_ms_enterprises',
    name: 'Shree Ganesh Distributors',
    mobile_number: '9876543210',
    role: 'DISTRIBUTOR',
    user_code: 'DIST-001',
    distributor_id: 'dist_1',
    platform: 'MOBILE',
    company_scope: ['comp_1'],
    dispatch_point_id: null,
    credit_limit: 200000,
  };
  const distInst: DistributorInstitution = {
    id: 'dist_1',
    tenant_id: 'tenant_ms_enterprises',
    name: 'Shree Ganesh Distributors',
    code: 'DIST-001',
    channel: 'DISTRIBUTOR',
    address: 'Industrial Area',
    contact_person: 'Ramesh',
    phone: '9876543210',
    phase_status: 'ACTIVE',
    credit_limit: 200000,
    current_outstanding: 0,
  };

  const payRecent50k: Payment = {
    id: 'pay_recent_50k',
    tenant_id: 'tenant_ms_enterprises',
    payment_number: 'PAY-2026-5000',
    retailer_id: 'dist_1', // created using institution id on Web Portal
    retailer_name: 'Shree Ganesh Distributors',
    amount: 50000,
    submitted_amount: 50000,
    verified_amount: 50000,
    payment_mode: 'NEFT_RTGS',
    reference_number: 'UTR50000',
    payment_date: '2026-12-08',
    matched_invoice_id: null,
    status: 'VERIFIED',
  };

  const payCfsDup: Payment = {
    id: 'pay_cfs_dup',
    tenant_id: 'tenant_ms_enterprises',
    payment_number: 'PAY-2026-4123',
    retailer_id: 'usr_cfs_1',
    retailer_name: 'Rohan Sharma (CFS)',
    amount: 15000,
    submitted_amount: 15000,
    verified_amount: 15000,
    payment_mode: 'UPI',
    reference_number: 'UPI4123',
    payment_date: '2026-12-07',
    matched_invoice_id: null,
    status: 'VERIFIED',
  };

  const dirtyLedgerEntries: PartyLedgerEntry[] = [
    // Duplicate random doc alongside canonical doc for PAY-2026-4123
    {
      id: 'pl_1796123456_abcd',
      tenant_id: 'tenant_ms_enterprises',
      party_id: 'usr_cfs_1',
      party_kind: 'USER',
      party_name: 'Rohan Sharma (CFS)',
      entry_type: 'PAYMENT_CREDIT',
      payment_id: 'pay_cfs_dup',
      debit_amount: 0,
      credit_amount: 15000,
      balance_after: -15000,
      credit_limit_snapshot: 100000,
      remaining_credit_after: 115000,
      fund_shortage_after: 0,
      notes: 'Payment #PAY-2026-4123 verified',
      created_at: '2026-12-07T10:00:00.000Z',
    },
    // Canonical doc missing payment_number & user_code
    {
      id: 'pl_pay_pay_cfs_dup',
      tenant_id: 'tenant_ms_enterprises',
      party_id: 'usr_cfs_1',
      party_kind: 'USER',
      party_name: 'Rohan Sharma (CFS)',
      entry_type: 'PAYMENT_CREDIT',
      payment_id: 'pay_cfs_dup',
      debit_amount: 0,
      credit_amount: 15000,
      balance_after: -15000,
      credit_limit_snapshot: 100000,
      remaining_credit_after: 115000,
      fund_shortage_after: 0,
      notes: 'Payment #PAY-2026-4123 verified',
      created_at: '2026-12-07T10:00:00.000Z',
    },
    // Non-payment ORDER_DEBIT row must never be deleted
    {
      id: 'pl_ord_debit_ord_dist_1',
      tenant_id: 'tenant_ms_enterprises',
      party_id: 'dist_1',
      party_kind: 'DISTRIBUTOR_INSTITUTION',
      party_name: 'Shree Ganesh Distributors',
      entry_type: 'ORDER_DEBIT',
      order_id: 'ord_dist_1',
      order_number: '#1001',
      debit_amount: 10000,
      credit_amount: 0,
      balance_after: 10000,
      credit_limit_snapshot: 200000,
      remaining_credit_after: 190000,
      fund_shortage_after: 0,
      notes: 'Order debit',
      created_at: '2026-12-06T09:00:00.000Z',
    },
  ];

  const firstPass = reconcileAndDeduplicatePartyLedgerEntries({
    entries: dirtyLedgerEntries,
    payments: [payRecent50k, payCfsDup],
    users: [cfsUser, distUser],
    distributors: [distInst],
    retailers: [],
    backfillMissingVerifiedPayments: true,
  });

  // Random duplicate pl_1796123456_abcd must be scheduled for deletion
  assert.deepEqual(firstPass.docIdsToDelete, ['pl_1796123456_abcd']);
  // Two canonical payment rows + one non-payment ORDER_DEBIT row
  assert.equal(firstPass.deduplicatedEntries.length, 3);

  const cfsCanonical = firstPass.deduplicatedEntries.find((e) => e.id === 'pl_pay_pay_cfs_dup');
  assert.ok(cfsCanonical);
  assert.equal(cfsCanonical.payment_number, 'PAY-2026-4123');
  assert.equal(cfsCanonical.party_id, 'usr_cfs_1');
  assert.equal(cfsCanonical.user_code, 'CFS-0001');

  const backfilled50k = firstPass.deduplicatedEntries.find((e) => e.id === 'pl_pay_pay_recent_50k');
  assert.ok(backfilled50k);
  assert.equal(backfilled50k.credit_amount, 50000);
  assert.equal(backfilled50k.payment_number, 'PAY-2026-5000');
  assert.equal(backfilled50k.party_id, 'usr_dist_1'); // canonical user.id even though payment used dist_1
  assert.equal(backfilled50k.user_code, 'DIST-001');

  // Re-running on deduplicated result must be 100% idempotent (0 deletes, 0 upserts)
  const secondPass = reconcileAndDeduplicatePartyLedgerEntries({
    entries: firstPass.deduplicatedEntries,
    payments: [payRecent50k, payCfsDup],
    users: [cfsUser, distUser],
    distributors: [distInst],
    retailers: [],
    backfillMissingVerifiedPayments: true,
  });
  assert.equal(secondPass.docIdsToDelete.length, 0);
  assert.equal(secondPass.docsToUpsert.length, 0);

  console.log(
    '✅ All Ledger Isolation, Remittance Exclusion, RBAC, Mismatch Verification, Duplicate UTR & Party Ledger Cleanup unit tests passed.'
  );
}

runLedgerApprovalTests();
