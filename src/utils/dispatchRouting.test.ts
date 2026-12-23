import {
  buildDispatchSkuPartyMatrix,
  doesOrderBelongToDispatchPoint,
  getDispatchPickupBreakdown,
  normalizeDispatchPoint,
  resolveDefaultIsCentralWarehouse,
  resolveDispatchPointIdForCompany,
  resolveDispatchPointSupervisor,
  resolveOrderPrimaryDispatchPointId,
  serializeDispatchMatrixToCsv,
  splitOrderByDispatchPoint,
  syncDispatchPointsForUsers,
  UNMAPPED_DISPATCH_POINT_ID,
  UNMAPPED_DISPATCH_POINT_LABEL,
} from './dispatchRouting';
import {
  MOBILE_ONLY_ROLES,
  WEB_PORTAL_ALLOWED_ROLES,
  getPlatformForRole,
  getWebPortalBlockedMessage,
  hashClientPassword,
  isMobileOnlyRole,
  isWebPortalAllowedRole,
} from './authClient';
import {
  checkRateLimit,
  clearInMemorySessionCacheForTest,
  clearRateLimit,
  createSession,
  getSession,
  hashPassword,
  invalidateAllUserSessions,
  invalidateSession,
  recordFailedAttempt,
  verifyPassword,
} from '../../server/authService';
import {
  buildPartyCreditRecords,
  calculatePartyCreditBreakdown,
  computeUserAccountSummary,
  computeUserLiveCreditProfile,
  resolveOrderCreditExposure,
} from './creditLedger';
import {
  calculateCreditExposure,
  computeIssuedQtyBillingSummary,
  resolveMasterInclusivePtr,
  resolveOrderPrePoEditable,
} from './caRoutingLogic';
import {
  applyDispatchPointCrateDelta,
  buildCrateMovementResult,
  buildOrderCrateLedgerEntries,
  buildUnifiedCrateCustodyRows,
  resolveCrateParty,
  resolveOrderCrateHolder,
  upsertReturnableAssetLedgerEntries,
} from './crateCustody';
import {
  getCanonicalFirestoreDocId,
  normalizeFirestoreOrder,
  normalizeFirestoreStockLedgerEntry,
  normalizeFirestoreUser,
} from '../firebase/firestoreService';
import {
  buildDispatchBatchHistorySummaries,
  computeNextDayDispatchAssignment,
  getConsolidatedDispatchOrdersForDate,
  getISTDateString,
  getOrderEffectiveDispatchDate,
  isOrderStageEligibleForDispatchQueue,
  normalizeTimestampToISO,
  partitionDispatchOrdersForDate,
} from './dispatchBatching';
import {
  buildDispatchAllocationFromOrder,
  buildInwardReceiptFromPO,
  calculateSignedStockDelta,
  getStockLedgerEntrySignedDelta,
  normalizeDispatchAllocation,
  normalizeStockTransfer,
} from './dispatcherSync';
import {
  detectClosingTransferDiscrepancies,
  detectExcessDispatchAllocations,
  detectInwardGrnVariances,
  getDepotAvailableStockMap,
  validateDispatchCorrectionAgainstInvoice,
  validateDownwardInwardCorrection,
} from './stockAvailability';
import {
  Company,
  DispatchAllocation,
  DispatchPoint,
  DistributorInstitution,
  Invoice,
  InwardReceipt,
  Order,
  Payment,
  PrinciplePurchaseOrder,
  Retailer,
  SKU,
  StockLedgerEntry,
  StockTransfer,
  User,
} from '../types';

export function runDispatchRoutingTestSuite() {
  const results: { test: string; passed: boolean; message?: string }[] = [];

  function assert(testName: string, condition: boolean, failMessage?: string) {
    results.push({
      test: testName,
      passed: condition,
      message: condition ? 'PASSED' : failMessage || 'FAILED',
    });
  }

  const dispatchPoints: DispatchPoint[] = [
    {
      id: 'dp_a',
      tenant_id: 't1',
      name: 'Depot A - North Hub',
      code: 'DP-A',
      address: 'Plot 12, North Industrial Estate',
      supervisor_name: 'Suresh',
      phone: '9800000001',
    },
    {
      id: 'dp_b',
      tenant_id: 't1',
      name: 'Depot B - South Hub',
      code: 'DP-B',
      address: 'Sector 45, South Logistics Park',
      supervisor_name: 'Rakesh',
      phone: '9800000002',
    },
  ];

  const companies: Company[] = [
    {
      id: 'comp_x',
      tenant_id: 't1',
      name: 'Company X Foods',
      code: 'CMPX',
      relationship_type: 'SS',
      gstin: '27AAACX1234A1Z1',
      dispatch_point_id: 'dp_a',
      contact_person: 'A',
      email: 'a@cmpx.test',
      phone: '9000000001',
    },
    {
      id: 'comp_y',
      tenant_id: 't1',
      name: 'Company Y Dairy',
      code: 'CMPY',
      relationship_type: 'SS',
      gstin: '27AAACY1234A1Z2',
      dispatch_point_id: 'dp_b',
      contact_person: 'B',
      email: 'b@cmpy.test',
      phone: '9000000002',
    },
  ];

  const skus: SKU[] = [
    {
      id: 'sku_x1',
      tenant_id: 't1',
      company_id: 'comp_x',
      code: 'X-BISC-10',
      name: 'Crisp Biscuit 100g',
      category: 'Biscuits',
      hsn_code: '1905',
      pack_size: '1x24',
      mrp: 120,
      selling_price: 100,
      landing_price: 85,
      tax_rate: 18,
      below_cost_flag: false,
      expected_claim_per_unit: 0,
    },
    {
      id: 'sku_y1',
      tenant_id: 't1',
      company_id: 'comp_y',
      code: 'Y-MILK-0',
      name: 'Pure Cow Milk 1L',
      category: 'Dairy',
      hsn_code: '0401',
      pack_size: '1x12',
      mrp: 70,
      selling_price: 60,
      landing_price: 52,
      tax_rate: 0,
      below_cost_flag: false,
      expected_claim_per_unit: 0,
    },
  ];

  const users: User[] = [
    {
      id: 'usr_cfs_1',
      tenant_id: 't1',
      name: 'Vikram CFS',
      mobile_number: '9911000001',
      role: 'COMMISSION_AGENT',
      company_scope: ['comp_x', 'comp_y'],
      dispatch_point_id: 'dp_a',
      platform: 'MOBILE',
      is_active: true,
      billing_executive_id: 'usr_be_1',
    },
    {
      id: 'usr_sr_1',
      tenant_id: 't1',
      name: 'Amit SR',
      mobile_number: '9911000002',
      role: 'SALES_EXECUTIVE',
      company_scope: ['comp_x'],
      dispatch_point_id: 'dp_a',
      platform: 'MOBILE',
      is_active: true,
      billing_executive_id: 'usr_be_1',
    },
    {
      id: 'usr_dist_1',
      tenant_id: 't1',
      name: 'Metro Traders',
      mobile_number: '9911000003',
      role: 'DISTRIBUTOR',
      company_scope: ['comp_y'],
      dispatch_point_id: 'dp_b',
      platform: 'MOBILE',
      is_active: true,
      billing_executive_id: 'usr_be_1',
    },
  ];

  // Scenario A: CFS submits combined order containing SKUs from Company X (DP A) and Company Y (DP B)
  const mixedCfsOrder: Order = {
    id: 'ord_cfs_mixed_1',
    tenant_id: 't1',
    order_number: 'ORD-GT-9001',
    channel: 'GT',
    company_id: 'MULTI',
    company_ids: ['comp_x', 'comp_y'],
    retailer_id: 'ret_party_alpha',
    retailer_name_raw: 'Alpha Supermart',
    beat_name: 'Beat North',
    dispatch_point_id: 'dp_a',
    billing_executive_id: 'usr_be_1',
    created_by_user_id: 'usr_cfs_1',
    commission_agent_id: 'usr_cfs_1',
    commission_agent_name: 'Vikram CFS',
    order_source_role: 'COMMISSION_AGENT',
    order_date: '2026-11-14',
    delivery_date: '2026-11-15',
    status: 'CONFIRMED',
    total_amount: 1600,
    tax_amount: 152.54,
    taxable_subtotal: 1447.46,
    is_tax_inclusive: true,
    has_below_cost_lines: false,
    lines: [
      {
        id: 'ol_1',
        tenant_id: 't1',
        order_id: 'ord_cfs_mixed_1',
        sku_id: 'sku_x1',
        sku_name: 'Crisp Biscuit 100g',
        quantity: 10,
        unit_price: 100,
        landing_price: 85,
        total: 1000,
        is_below_cost: false,
        expected_claim_total: 0,
        company_id: 'comp_x',
        company_name: 'Company X Foods',
      },
      {
        id: 'ol_2',
        tenant_id: 't1',
        order_id: 'ord_cfs_mixed_1',
        sku_id: 'sku_y1',
        sku_name: 'Pure Cow Milk 1L',
        quantity: 10,
        unit_price: 60,
        landing_price: 52,
        total: 600,
        is_below_cost: false,
        expected_claim_total: 0,
        company_id: 'comp_y',
        company_name: 'Company Y Dairy',
      },
    ],
  };

  const splitOrders = splitOrderByDispatchPoint(mixedCfsOrder, companies, skus, dispatchPoints);
  const dpAOrder = splitOrders.find((o) => o.dispatch_point_id === 'dp_a');
  const dpBOrder = splitOrders.find((o) => o.dispatch_point_id === 'dp_b');

  assert(
    'Multi-DP CFS Order Dynamically Splits into 2 Child Orders',
    splitOrders.length === 2 &&
      Boolean(dpAOrder && dpBOrder) &&
      dpAOrder?.parent_order_id === 'ord_cfs_mixed_1' &&
      dpBOrder?.parent_order_id === 'ord_cfs_mixed_1',
    `Expected 2 child orders for dp_a & dp_b, got ${splitOrders.length}`
  );

  assert(
    'Split Child Orders Route Exclusively & Preserve BE + Inclusive GST Calculation',
    Boolean(
      dpAOrder &&
        dpBOrder &&
        dpAOrder.lines.length === 1 &&
        dpAOrder.lines[0].sku_id === 'sku_x1' &&
        dpAOrder.tax_amount === 152.54 &&
        dpAOrder.taxable_subtotal === 847.46 &&
        dpAOrder.total_amount === 1000 &&
        dpAOrder.is_tax_inclusive === true &&
        dpAOrder.billing_executive_id === 'usr_be_1' &&
        dpBOrder.lines.length === 1 &&
        dpBOrder.lines[0].sku_id === 'sku_y1' &&
        dpBOrder.tax_amount === 0 &&
        dpBOrder.taxable_subtotal === 600 &&
        dpBOrder.total_amount === 600 &&
        dpBOrder.is_tax_inclusive === true &&
        doesOrderBelongToDispatchPoint(dpAOrder, 'dp_a', companies, skus) &&
        !doesOrderBelongToDispatchPoint(dpAOrder, 'dp_b', companies, skus) &&
        doesOrderBelongToDispatchPoint(dpBOrder, 'dp_b', companies, skus) &&
        !doesOrderBelongToDispatchPoint(dpBOrder, 'dp_a', companies, skus)
    ),
    `DP-A total=${dpAOrder?.total_amount} tax=${dpAOrder?.tax_amount}, DP-B total=${dpBOrder?.total_amount} tax=${dpBOrder?.tax_amount}`
  );

  const pickups = getDispatchPickupBreakdown(splitOrders, companies, skus, dispatchPoints);
  assert(
    'Pickup Breakdown Exposes Both Dispatch Point Locations & Addresses to CFS',
    pickups.length === 2 &&
      pickups.some((p) => p.dispatchPointId === 'dp_a' && p.dispatchPointName === 'Depot A - North Hub' && p.address.includes('North Industrial')) &&
      pickups.some((p) => p.dispatchPointId === 'dp_b' && p.dispatchPointName === 'Depot B - South Hub' && p.address.includes('South Logistics')),
    `Got pickup locations: ${JSON.stringify(pickups.map((p) => p.dispatchPointName))}`
  );

  // Scenario B: Single-DP order should NOT split awkwardly into -DP1
  const singleDpOrder: Order = {
    ...mixedCfsOrder,
    id: 'ord_sr_single_1',
    order_number: 'ORD-SR-5001',
    commission_agent_id: null,
    commission_agent_name: undefined,
    created_by_user_id: 'usr_sr_1',
    order_raiser_name: 'Amit SR',
    order_source_role: 'SALES_EXECUTIVE',
    retailer_id: 'ret_party_beta',
    retailer_name_raw: 'Beta Provision Store',
    company_id: 'comp_x',
    company_ids: ['comp_x'],
    lines: [mixedCfsOrder.lines[0]],
  };

  const singleResult = splitOrderByDispatchPoint(singleDpOrder, companies, skus, dispatchPoints);
  assert(
    'Single-DP Order Remains Unsplit & Preserves Order Number',
    singleResult.length === 1 && singleResult[0].order_number === 'ORD-SR-5001' && singleResult[0].dispatch_point_id === 'dp_a',
    `Got ${singleResult.length} orders: ${singleResult.map((o) => o.order_number).join(', ')}`
  );

  // Scenario C: Distributor order in DP B
  const distOrder: Order = {
    ...mixedCfsOrder,
    id: 'ord_dist_1',
    order_number: 'ORD-DIST-7001',
    channel: 'DISTRIBUTOR',
    commission_agent_id: null,
    commission_agent_name: undefined,
    created_by_user_id: 'usr_dist_1',
    order_raiser_name: 'Metro Traders',
    order_source_role: 'DISTRIBUTOR',
    retailer_id: 'dist_metro',
    retailer_name_raw: 'Metro Traders',
    dispatch_point_id: 'dp_b',
    company_id: 'comp_y',
    company_ids: ['comp_y'],
    lines: [{ ...mixedCfsOrder.lines[1], quantity: 25, total: 1500 }],
  };

  const allConfirmedOrders = [...splitOrders, ...singleResult, distOrder];

  // Matrix Check for Dispatch Point A (Company X ONLY)
  const matrixA = buildDispatchSkuPartyMatrix(allConfirmedOrders, 'dp_a', companies, skus, users, dispatchPoints);
  const csvA = serializeDispatchMatrixToCsv(matrixA);
  const csvALines = csvA.split('\n');

  assert(
    'DP-A SKU-vs-Party Matrix Pulls ONLY Company X SKUs & Shows Party Columns in Row 1',
    matrixA.rows.length === 1 &&
      matrixA.rows[0].skuName === 'Crisp Biscuit 100g' &&
      !matrixA.rows.some((r) => r.companyId === 'comp_y') &&
      matrixA.parties.length === 2 &&
      csvALines[0].startsWith('"SKU Name"') &&
      csvALines[0].includes('Alpha Supermart') &&
      csvALines[0].includes('Beta Provision Store') &&
      !csvALines[0].includes('Metro Traders') &&
      csvALines[1].includes('"Crisp Biscuit 100g",10,10,20') &&
      matrixA.grandTotalQuantity === 20,
    `DP-A CSV:\n${csvA}`
  );

  // Matrix Check for Dispatch Point B (Company Y ONLY)
  const matrixB = buildDispatchSkuPartyMatrix(allConfirmedOrders, 'dp_b', companies, skus, users, dispatchPoints);
  const csvB = serializeDispatchMatrixToCsv(matrixB);
  const csvBLines = csvB.split('\n');

  assert(
    'DP-B SKU-vs-Party Matrix Pulls ONLY Company Y SKUs & Excludes Company X SKUs',
    matrixB.rows.length === 1 &&
      matrixB.rows[0].skuName === 'Pure Cow Milk 1L' &&
      !matrixB.rows.some((r) => r.companyId === 'comp_x') &&
      matrixB.parties.length === 2 &&
      csvBLines[0].includes('Alpha Supermart') &&
      csvBLines[0].includes('Metro Traders') &&
      !csvBLines[0].includes('Beta Provision Store') &&
      matrixB.grandTotalQuantity === 35,
    `DP-B CSV:\n${csvB}`
  );

  // Scenario D: Lockout policy check (3 failed attempts -> 30 minutes lockout)
  const testKey = '127.0.0.99_7677681227';
  clearRateLimit(testKey);
  const attempt1 = recordFailedAttempt(testKey);
  const attempt2 = recordFailedAttempt(testKey);
  const attempt3 = recordFailedAttempt(testKey);
  const lockState = checkRateLimit(testKey);
  clearRateLimit(testKey);

  assert(
    'Auth Lockout Triggers on 3rd Failed Attempt for 30 Minutes',
    !attempt1.isNowLocked &&
      !attempt2.isNowLocked &&
      attempt3.isNowLocked &&
      attempt3.lockDurationMinutes === 30 &&
      lockState.isLocked &&
      (lockState.remainingLockSeconds || 0) > 29 * 60,
    `Got attempt1=${JSON.stringify(attempt1)}, attempt3=${JSON.stringify(attempt3)}, lock=${JSON.stringify(lockState)}`
  );

  // Scenario E: Dispatch Point / Hub Supervisor Sync (Create, Reassign, Delete Dispatcher)
  const initialHubs: DispatchPoint[] = [
    {
      id: 'dp_hub_1',
      tenant_id: 't1',
      name: 'Central Hub',
      code: 'DP-C1',
      address: 'NH-8 Warehouse Complex',
      supervisor_name: 'No Supervisor',
      phone: '',
    },
    {
      id: 'dp_hub_2',
      tenant_id: 't1',
      name: 'West Hub',
      code: 'DP-W2',
      address: 'West Zone Logistics',
      supervisor_name: 'Supervisor',
      phone: '',
    },
  ];

  const newDispatcher: User = {
    id: 'usr_disp_1',
    tenant_id: 't1',
    name: 'Manoj Kumar',
    mobile_number: '9876501234',
    role: 'DISPATCHER',
    company_scope: [],
    dispatch_point_id: 'dp_hub_1',
    platform: getPlatformForRole('DISPATCHER'),
    is_active: true,
  };

  const syncAfterCreate = syncDispatchPointsForUsers(initialHubs, [newDispatcher], ['dp_hub_1']);
  const createdHub1 = syncAfterCreate.updatedDispatchPoints.find((dp) => dp.id === 'dp_hub_1');
  const resolvedHub2Placeholder = resolveDispatchPointSupervisor(
    syncAfterCreate.updatedDispatchPoints.find((dp) => dp.id === 'dp_hub_2'),
    [newDispatcher]
  );

  assert(
    'Creating Dispatcher Syncs Warehouse Supervisor Name, ID & Phone and Ignores Placeholder Supervisor',
    createdHub1?.supervisor_name === 'Manoj Kumar' &&
      createdHub1?.dispatcher_user_id === 'usr_disp_1' &&
      createdHub1?.phone === '+91 9876501234' &&
      syncAfterCreate.changedDispatchPoints.length === 1 &&
      resolvedHub2Placeholder.supervisorName === 'No Supervisor' &&
      resolvedHub2Placeholder.isAssignedDispatcher === false,
    `Created Hub 1: ${JSON.stringify(createdHub1)}, Hub 2 resolved: ${JSON.stringify(resolvedHub2Placeholder)}`
  );

  const reassignedDispatcher: User = { ...newDispatcher, dispatch_point_id: 'dp_hub_2' };
  const syncAfterReassign = syncDispatchPointsForUsers(
    syncAfterCreate.updatedDispatchPoints,
    [reassignedDispatcher],
    ['dp_hub_1', 'dp_hub_2']
  );
  const reassignedHub1 = syncAfterReassign.updatedDispatchPoints.find((dp) => dp.id === 'dp_hub_1');
  const reassignedHub2 = syncAfterReassign.updatedDispatchPoints.find((dp) => dp.id === 'dp_hub_2');

  assert(
    'Reassigning Dispatcher Clears Previous Hub to No Supervisor and Updates New Hub',
    reassignedHub1?.supervisor_name === 'No Supervisor' &&
      reassignedHub1?.dispatcher_user_id === undefined &&
      reassignedHub2?.supervisor_name === 'Manoj Kumar' &&
      reassignedHub2?.dispatcher_user_id === 'usr_disp_1' &&
      reassignedHub2?.phone === '+91 9876501234' &&
      syncAfterReassign.changedDispatchPoints.length === 2,
    `After reassign Hub1=${JSON.stringify(reassignedHub1)}, Hub2=${JSON.stringify(reassignedHub2)}`
  );

  const syncAfterDelete = syncDispatchPointsForUsers(
    syncAfterReassign.updatedDispatchPoints,
    [],
    ['dp_hub_2']
  );
  const deletedHub2 = syncAfterDelete.updatedDispatchPoints.find((dp) => dp.id === 'dp_hub_2');

  assert(
    'Deleting Dispatcher Reverts Assigned Hub Back to No Supervisor',
    deletedHub2?.supervisor_name === 'No Supervisor' &&
      deletedHub2?.dispatcher_user_id === undefined &&
      syncAfterDelete.changedDispatchPoints.length === 1,
    `After delete Hub2=${JSON.stringify(deletedHub2)}`
  );

  // Scenario F: Web Portal RBAC vs Mobile-Only Roles vs Dual-Platform DISPATCHER
  const expectedMobileOnlyRoles = [
    'DISTRIBUTOR',
    'SALES_EXECUTIVE',
    'COMMISSION_AGENT',
    'DELIVERY_VAN_EXECUTIVE',
  ] as const;

  const expectedPureWebRoles = [
    'ADMIN',
    'SUB_ADMIN',
    'BILLING',
    'ORDER_PUNCHER',
    'ACCOUNTANT',
  ] as const;

  const allMobileBlockedCorrectly = expectedMobileOnlyRoles.every((role) => {
    const msg = getWebPortalBlockedMessage(role);
    return (
      MOBILE_ONLY_ROLES.includes(role) &&
      isMobileOnlyRole(role) === true &&
      isWebPortalAllowedRole(role) === false &&
      getPlatformForRole(role) === 'MOBILE' &&
      msg.includes('mobile application')
    );
  });

  const allPureWebAllowedCorrectly = expectedPureWebRoles.every((role) => {
    return (
      WEB_PORTAL_ALLOWED_ROLES.includes(role) &&
      isMobileOnlyRole(role) === false &&
      isWebPortalAllowedRole(role) === true &&
      getPlatformForRole(role) === 'WEB'
    );
  });

  const dispatcherDualPlatformCorrect =
    WEB_PORTAL_ALLOWED_ROLES.includes('DISPATCHER') &&
    !MOBILE_ONLY_ROLES.includes('DISPATCHER' as any) &&
    isMobileOnlyRole('DISPATCHER') === false &&
    isWebPortalAllowedRole('DISPATCHER') === true &&
    getPlatformForRole('DISPATCHER') === 'BOTH';

  assert(
    'All 4 Mobile-Only Roles Strictly Blocked from Web Portal & Mapped to MOBILE Platform',
    allMobileBlockedCorrectly && MOBILE_ONLY_ROLES.length === 4,
    `Mobile roles check failed: ${JSON.stringify(MOBILE_ONLY_ROLES)}`
  );

  assert(
    'All 6 Web-Allowed Roles Enabled (5 WEB + DISPATCHER on BOTH Platform)',
    allPureWebAllowedCorrectly && dispatcherDualPlatformCorrect && WEB_PORTAL_ALLOWED_ROLES.length === 6,
    `Web roles check failed: ${JSON.stringify(WEB_PORTAL_ALLOWED_ROLES)}, dispatcherPlatform=${getPlatformForRole('DISPATCHER')}`
  );

  // Scenario G: Signed Admin Session Persistence, Tamper Rejection & Targeted Reset Revocation
  const adminUserForTest: User = {
    id: 'usr_admin_sec_test',
    tenant_id: 't1',
    name: 'Prashant Admin',
    mobile_number: '9811000001',
    role: 'ADMIN',
    company_scope: [],
    dispatch_point_id: null,
    platform: 'WEB',
    is_active: true,
  };
  const staffUserForTest: User = {
    id: 'usr_staff_sec_test',
    tenant_id: 't1',
    name: 'Ramesh Billing',
    mobile_number: '9811000002',
    role: 'BILLING',
    company_scope: ['comp_x'],
    dispatch_point_id: null,
    platform: 'WEB',
    is_active: true,
  };

  const adminSession = createSession(adminUserForTest);
  const staffSession = createSession(staffUserForTest);

  // Simulate server restart / in-memory session cache wipe
  clearInMemorySessionCacheForTest();
  const recoveredAdminSession = getSession(adminSession.token);
  const tamperedParts = adminSession.token.split('.');
  const tamperedToken = `${tamperedParts[0]}.${tamperedParts[1]}.tampered_sig_xyz`;
  const rejectedTampered = getSession(tamperedToken);

  assert(
    'Signed Admin Token Survives Server Memory Cache Clear & Rejects Tampered Signature',
    adminSession.token.startsWith('sess_v1.') &&
      recoveredAdminSession !== null &&
      recoveredAdminSession.userId === adminUserForTest.id &&
      recoveredAdminSession.role === 'ADMIN' &&
      rejectedTampered === null,
    `recovered=${JSON.stringify(recoveredAdminSession)}, tampered=${JSON.stringify(rejectedTampered)}`
  );

  // Simulate Admin resetting Staff password -> only Staff session invalidated, Admin remains active
  invalidateAllUserSessions(staffUserForTest.id);
  const adminAfterStaffReset = getSession(adminSession.token);
  const staffAfterReset = getSession(staffSession.token);

  assert(
    'Password Reset Revokes Only Target Staff Sessions While Preserving Admin Active Session',
    adminAfterStaffReset !== null &&
      adminAfterStaffReset.userId === adminUserForTest.id &&
      staffAfterReset === null,
    `adminAfter=${Boolean(adminAfterStaffReset)}, staffAfter=${Boolean(staffAfterReset)}`
  );

  // Explicit logout revokes Admin token even across stateless verification
  invalidateSession(adminSession.token);
  const adminAfterLogout = getSession(adminSession.token);
  assert(
    'Admin Logout Strictly Revokes Signed Session Token',
    adminAfterLogout === null,
    `Expected null after logout, got ${JSON.stringify(adminAfterLogout)}`
  );

  // PBKDF2 + Legacy Client Hash safe verification without timingSafeEqual crash
  const pbkdf2Creds = hashPassword('CustomPass@2026');
  const legacySalt = 'salt_legacy_test';
  const legacyHash = hashClientPassword('LegacyPass@123', legacySalt);

  assert(
    'Server verifyPassword Validates Both PBKDF2 Reset Passwords & Legacy Client Hashes Safely',
    verifyPassword('CustomPass@2026', pbkdf2Creds.hash, pbkdf2Creds.salt) === true &&
      verifyPassword('WrongPass@2026', pbkdf2Creds.hash, pbkdf2Creds.salt) === false &&
      verifyPassword('LegacyPass@123', legacyHash, legacySalt) === true &&
      verifyPassword('WrongLegacy@123', legacyHash, legacySalt) === false,
    'Password verification failed on PBKDF2 or legacy client hash'
  );

  // Scenario I: Party Ledger & Credit Gate Aggregation + Live Mobile Credit Sync
  const creditRetailers: Retailer[] = [
    {
      id: 'ret_credit_1',
      tenant_id: 't1',
      name: 'Alpha Supermart',
      code: 'RET-001',
      channel: 'GT',
      beat_name: 'Beat North',
      address: 'Main Market',
      contact_person: 'Ramesh',
      phone: '9876500001',
      phase_status: 'ACTIVE',
      credit_limit: 100000,
      current_outstanding: 40000,
    },
  ];

  const creditDistributors: DistributorInstitution[] = [
    {
      id: 'dist_inst_1',
      tenant_id: 't1',
      name: 'Metro Traders',
      code: 'DIST-01',
      channel: 'DISTRIBUTOR',
      address: 'Hub Road',
      contact_person: 'Metro Owner',
      phone: '9911000003',
      phase_status: 'ACTIVE',
      credit_limit: 250000,
      current_outstanding: 90000,
    },
  ];

  const creditUsers: User[] = [
    {
      id: 'usr_cfs_credit',
      tenant_id: 't1',
      name: 'Vikram CFS',
      mobile_number: '9911000001',
      role: 'COMMISSION_AGENT',
      company_scope: ['comp_x'],
      dispatch_point_id: 'dp_a',
      platform: 'MOBILE',
      is_active: true,
      credit_limit: 120000,
      current_outstanding: 35000,
      credit_gate_enabled: true,
    },
    {
      id: 'usr_dist_linked',
      tenant_id: 't1',
      name: 'Metro Traders',
      mobile_number: '9911000003',
      role: 'DISTRIBUTOR',
      company_scope: ['comp_y'],
      dispatch_point_id: 'dp_b',
      platform: 'MOBILE',
      is_active: true,
      credit_limit: 250000,
      credit_gate_enabled: true,
    },
    {
      id: 'usr_dist_standalone',
      tenant_id: 't1',
      name: 'Apex Direct Distributor',
      mobile_number: '9911000099',
      role: 'DISTRIBUTOR',
      company_scope: ['comp_x'],
      dispatch_point_id: 'dp_a',
      platform: 'MOBILE',
      is_active: true,
      credit_limit: 150000,
      credit_gate_enabled: true,
    },
    {
      id: 'usr_cfs_removed',
      tenant_id: 't1',
      name: 'Removed CFS Agent',
      mobile_number: '9911000088',
      role: 'COMMISSION_AGENT',
      company_scope: [],
      dispatch_point_id: null,
      platform: 'MOBILE',
      is_active: true,
      credit_gate_enabled: false,
    },
  ];

  const creditInvoices: Invoice[] = [
    {
      id: 'inv_cfs_1',
      tenant_id: 't1',
      invoice_number: 'INV-CFS-1',
      invoice_type: 'REGISTERED_GST',
      order_id: 'ord_cfs_inv_1',
      retailer_id: 'usr_cfs_credit',
      retailer_name: 'Vikram CFS',
      company_id: 'comp_x',
      dispatch_point_id: 'dp_a',
      subtotal: 45000,
      cgst: 0,
      sgst: 0,
      igst: 0,
      total_amount: 45000,
      paid_amount: 10000,
      due_date: '2026-12-01',
      status: 'PARTIAL',
      invoice_date: '2026-11-15',
    },
  ];

  const creditPayments: Payment[] = [];

  const aggregatedParties = buildPartyCreditRecords({
    retailers: creditRetailers,
    distributors: creditDistributors,
    users: creditUsers,
    orders: [],
    invoices: creditInvoices,
    payments: creditPayments,
    defaultCreditLimit: 50000,
  });

  const cfsPartyRow = aggregatedParties.find((p) => p.id === 'usr_cfs_credit');
  const apexDistRow = aggregatedParties.find((p) => p.id === 'usr_dist_standalone');
  const linkedDistRow = aggregatedParties.find((p) => p.id === 'dist_inst_1');

  assert(
    'Party Ledger & Credit Gate Auto-Populates Active Distributors & CFS Without Duplication and Excludes Removed Parties',
    aggregatedParties.length === 4 &&
      Boolean(cfsPartyRow && cfsPartyRow.category === 'CFS' && cfsPartyRow.current_outstanding === 35000) &&
      Boolean(apexDistRow && apexDistRow.category === 'DISTRIBUTOR' && apexDistRow.credit_limit === 150000) &&
      Boolean(linkedDistRow && linkedDistRow.linkedUserId === 'usr_dist_linked') &&
      !aggregatedParties.some((p) => p.id === 'usr_cfs_removed'),
    `Parties=${JSON.stringify(aggregatedParties.map((p) => ({ id: p.id, cat: p.category, out: p.current_outstanding })))}`
  );

  const liveCfsCreditProfile = computeUserLiveCreditProfile(creditUsers[0], {
    distributors: creditDistributors,
    orders: [],
    invoices: creditInvoices,
    payments: creditPayments,
    defaultCreditLimit: 50000,
  });

  assert(
    'Mobile App Live Credit Profile Computes Credit Limit, Live Outstanding & Available Credit',
    liveCfsCreditProfile.credit_limit === 120000 &&
      liveCfsCreditProfile.current_outstanding === 35000 &&
      liveCfsCreditProfile.available_credit === 85000 &&
      liveCfsCreditProfile.is_credit_blocked === false,
    `Got profile=${JSON.stringify(liveCfsCreditProfile)}`
  );

  const normalizedCreditUser = normalizeFirestoreUser('doc_u_99', {
    id: 'usr_99',
    tenant_id: 't1',
    name: 'Normalized Distributor',
    role: 'DISTRIBUTOR',
    credit_limit: '180000',
    current_outstanding: 25000,
    credit_gate_enabled: true,
  });

  assert(
    'normalizeFirestoreUser Preserves Numeric Credit Limit, Outstanding & Credit Gate Flag',
    normalizedCreditUser.credit_limit === 180000 &&
      normalizedCreditUser.current_outstanding === 25000 &&
      normalizedCreditUser.credit_gate_enabled === true,
    `Got=${JSON.stringify(normalizedCreditUser)}`
  );

  // Scenario J: Real-Time Credit Utilization, Pending Order Reservation, BE Cancellation & Partial Amendment, Over-Limit Fund Shortage, Verified Payments & Explicit Credit Notes
  const scPartyUser: User = {
    id: 'usr_sc_dist',
    tenant_id: 't1',
    name: 'Shakti Distributors',
    mobile_number: '9988776655',
    role: 'DISTRIBUTOR',
    company_scope: ['comp_x'],
    dispatch_point_id: 'dp_a',
    platform: 'MOBILE',
    is_active: true,
    credit_limit: 100000,
    current_outstanding: 57000, // Stale cached figure should be overridden whenever transaction history exists
    credit_gate_enabled: true,
  };

  const makeCreditTestOrder = (id: string, num: string, amount: number, status: Order['status']): Order => ({
    ...mixedCfsOrder,
    id,
    order_number: num,
    channel: 'DISTRIBUTOR',
    retailer_id: 'usr_sc_dist',
    retailer_name_raw: 'Shakti Distributors',
    created_by_user_id: 'usr_sc_dist',
    commission_agent_id: null,
    status,
    total_amount: amount,
    original_total_amount: amount,
    tax_amount: 0,
    lines: [],
  });

  // J1: ₹1,00,000 limit + ₹57,000 PENDING_VERIFICATION order => Utilized = 57,000, Remaining = 43,000
  const pendingOrd1 = makeCreditTestOrder('ord_j1', 'ORD-J1', 57000, 'PENDING_VERIFICATION');
  const profileAfter57k = computeUserLiveCreditProfile(scPartyUser, {
    distributors: [],
    orders: [pendingOrd1],
    invoices: [],
    payments: [],
    defaultCreditLimit: 50000,
  });

  // J2: Second ₹15,000 PENDING_VERIFICATION order => Utilized = 72,000, Remaining = 28,000
  const pendingOrd2 = makeCreditTestOrder('ord_j2', 'ORD-J2', 15000, 'PENDING_VERIFICATION');
  const profileAfter72k = computeUserLiveCreditProfile(scPartyUser, {
    distributors: [],
    orders: [pendingOrd1, pendingOrd2],
    invoices: [],
    payments: [],
    defaultCreditLimit: 50000,
  });

  assert(
    'Real-Time Pending Order Credit Reservation Reserves 57k -> 43k Remaining and 57k+15k -> 28k Remaining',
    profileAfter57k.utilized_credit === 57000 &&
      profileAfter57k.remaining_credit === 43000 &&
      profileAfter72k.utilized_credit === 72000 &&
      profileAfter72k.remaining_credit === 28000,
    `57k=${JSON.stringify(profileAfter57k)}, 72k=${JSON.stringify(profileAfter72k)}`
  );

  // J3: BE Cancels ord_j1 => Remaining restored to 85,000; Cancel both => 1,00,000 Remaining (must NOT revert to stale 57k debt!)
  const cancelledOrd1: Order = { ...pendingOrd1, status: 'CANCELLED' };
  const cancelledOrd2: Order = { ...pendingOrd2, status: 'CANCELLED' };
  const profileAfterCancelOne = computeUserLiveCreditProfile(scPartyUser, {
    distributors: [],
    orders: [cancelledOrd1, pendingOrd2],
    invoices: [],
    payments: [],
    defaultCreditLimit: 50000,
  });
  const profileAfterCancelAll = computeUserLiveCreditProfile(scPartyUser, {
    distributors: [],
    orders: [cancelledOrd1, cancelledOrd2],
    invoices: [],
    payments: [],
    defaultCreditLimit: 50000,
  });

  assert(
    'BE Cancellation Immediately Releases Reserved Order Value & Restores Remaining Credit to 1,00,000',
    profileAfterCancelOne.utilized_credit === 15000 &&
      profileAfterCancelOne.remaining_credit === 85000 &&
      profileAfterCancelAll.utilized_credit === 0 &&
      profileAfterCancelAll.remaining_credit === 100000 &&
      profileAfterCancelAll.fund_shortage === 0,
    `CancelOne=${JSON.stringify(profileAfterCancelOne)}, CancelAll=${JSON.stringify(profileAfterCancelAll)}`
  );

  // J4: BE Partial Approval / Quantity Amendment adjusts Utilized Credit to amended order total
  const partiallyApprovedOrd1: Order = { ...pendingOrd1, status: 'VERIFIED', total_amount: 32000 };
  const exposureDuringAmendment = resolveOrderCreditExposure({
    order: pendingOrd1,
    overrideOrderValue: 32000,
    retailers: [],
    distributors: [],
    users: [scPartyUser],
    orders: [pendingOrd1, pendingOrd2],
    invoices: [],
    payments: [],
    defaultCreditLimit: 50000,
  });
  const profilePostAmendment = computeUserLiveCreditProfile(scPartyUser, {
    distributors: [],
    orders: [partiallyApprovedOrd1, pendingOrd2],
    invoices: [],
    payments: [],
    defaultCreditLimit: 50000,
  });

  assert(
    'BE Partial Approval Adjusts Utilized Credit Live to Amended Order Total (32k + 15k = 47k)',
    exposureDuringAmendment.totalLiability === 47000 &&
      exposureDuringAmendment.remainingCredit === 53000 &&
      profilePostAmendment.utilized_credit === 47000 &&
      profilePostAmendment.remaining_credit === 53000,
    `Exposure=${JSON.stringify(exposureDuringAmendment)}, Post=${JSON.stringify(profilePostAmendment)}`
  );

  // J5: Over-Limit Liability & Fund Shortage Example Scenario (25k + 71k existing unpaid + 24k new on 1,00,000 limit)
  const existing25k = makeCreditTestOrder('ord_ex_25k', 'ORD-25K', 25000, 'DELIVERED');
  const existing71k = makeCreditTestOrder('ord_ex_71k', 'ORD-71K', 71000, 'INVOICED');
  const new24k = makeCreditTestOrder('ord_new_24k', 'ORD-24K', 24000, 'PENDING_VERIFICATION');

  const exposureOnBEQueue = resolveOrderCreditExposure({
    order: new24k,
    retailers: [],
    distributors: [],
    users: [scPartyUser],
    orders: [existing25k, existing71k, new24k],
    invoices: [],
    payments: [],
    defaultCreditLimit: 50000,
  });
  const partyLedgerRowOverLimit = buildPartyCreditRecords({
    retailers: [],
    distributors: [],
    users: [scPartyUser],
    orders: [existing25k, existing71k, new24k],
    invoices: [],
    payments: [],
    defaultCreditLimit: 50000,
  })[0];
  const helperCreditExp = calculateCreditExposure(
    { credit_limit: 100000, current_outstanding: 96000 },
    24000,
    100000
  );

  assert(
    'Over-Limit Liability Computes Total Liability ₹1,20,000, Remaining Credit ₹0 & Fund Shortage ₹20,000',
    exposureOnBEQueue.priorUnpaidOrders === 96000 &&
      exposureOnBEQueue.newOrderValue === 24000 &&
      exposureOnBEQueue.totalLiability === 120000 &&
      exposureOnBEQueue.remainingCredit === 0 &&
      exposureOnBEQueue.fundShortage === 20000 &&
      exposureOnBEQueue.isExceeded === true &&
      partyLedgerRowOverLimit.total_liability === 120000 &&
      partyLedgerRowOverLimit.remaining_credit === 0 &&
      partyLedgerRowOverLimit.fund_shortage === 20000 &&
      helperCreditExp.remainingCredit === 0 &&
      helperCreditExp.fundShortage === 20000,
    `BEExposure=${JSON.stringify(exposureOnBEQueue)}, Ledger=${JSON.stringify(partyLedgerRowOverLimit)}`
  );

  // J6: Pending vs Verified Payment & Explicit-Only Credit Note Discount
  const pendingPayment: Payment = {
    id: 'pay_pend',
    tenant_id: 't1',
    payment_number: 'PAY-PEND-1',
    retailer_id: 'usr_sc_dist',
    retailer_name: 'Shakti Distributors',
    amount: 30000,
    payment_mode: 'NEFT_RTGS',
    reference_number: 'UTR-PEND-1',
    payment_date: '2026-11-18',
    matched_invoice_id: null,
    status: 'PENDING',
  };
  const verifiedPayment: Payment = {
    ...pendingPayment,
    id: 'pay_ver',
    payment_number: 'PAY-VER-2',
    reference_number: 'UTR-VER-2',
    status: 'VERIFIED',
  };
  const normalOrderWithNoDefaultFlag = { ...new24k };
  const explicitCreditNoteOrder: Order = {
    ...existing71k,
    is_credit_note_discount: true,
    credit_note_discount_amount: 5000,
    credit_note_number: 'CN-2026-01',
    credit_note_reason: 'Occasional scheme settlement',
  };

  const breakdownWithPendingPay = calculatePartyCreditBreakdown({
    matchIds: ['usr_sc_dist'],
    matchNames: ['Shakti Distributors'],
    creditLimit: 100000,
    orders: [existing25k, existing71k, normalOrderWithNoDefaultFlag],
    invoices: [],
    payments: [pendingPayment],
  });
  const breakdownWithVerifiedPayAndCN = calculatePartyCreditBreakdown({
    matchIds: ['usr_sc_dist'],
    matchNames: ['Shakti Distributors'],
    creditLimit: 100000,
    orders: [existing25k, explicitCreditNoteOrder, normalOrderWithNoDefaultFlag],
    invoices: [],
    payments: [verifiedPayment],
  });

  assert(
    'Pending Payment Ignored, Verified Payment & Explicit BE Credit Note Reduce Liability & Default Orders Lack Credit-Note Flags',
    normalOrderWithNoDefaultFlag.is_credit_note_discount === undefined &&
      breakdownWithPendingPay.totalLiability === 120000 &&
      breakdownWithPendingPay.creditNoteDiscountsTotal === 0 &&
      breakdownWithVerifiedPayAndCN.verifiedPaymentsTotal === 30000 &&
      breakdownWithVerifiedPayAndCN.creditNoteDiscountsTotal === 5000 &&
      breakdownWithVerifiedPayAndCN.totalLiability === 85000 &&
      breakdownWithVerifiedPayAndCN.remainingCredit === 15000 &&
      breakdownWithVerifiedPayAndCN.fundShortage === 0,
    `PendingPay=${JSON.stringify(breakdownWithPendingPay)}, VerifiedAndCN=${JSON.stringify(breakdownWithVerifiedPayAndCN)}`
  );

  // =========================================================================
  // SCENARIO K: DAILY FRESH DISPATCH BATCHING (IST D+1), STAGE GATE & BACKLOG ISOLATION
  // =========================================================================

  // K1: IST Midnight Cutoff & Dynamic Confirmation-Date Scheduling (ignores original order_date)
  const preMidnightIST = '2026-11-19T18:20:00Z'; // 2026-11-19 23:50 IST -> D = 2026-11-19, D+1 = 2026-11-20
  const postMidnightIST = '2026-11-19T18:45:00Z'; // 2026-11-20 00:15 IST -> D = 2026-11-20, D+1 = 2026-11-21
  const assignPre = computeNextDayDispatchAssignment(preMidnightIST);
  const assignPost = computeNextDayDispatchAssignment(postMidnightIST);

  assert(
    'K1: IST Confirmation Cutoff Assigns Next-Day (D+1) Dispatch Date Dynamically Across 00:00 IST Boundary',
    getISTDateString(preMidnightIST) === '2026-11-19' &&
      assignPre.dispatch_date === '2026-11-20' &&
      assignPre.dispatch_batch_id === 'BATCH-2026-11-20' &&
      getISTDateString(postMidnightIST) === '2026-11-20' &&
      assignPost.dispatch_date === '2026-11-21',
    `Pre=${JSON.stringify(assignPre)}, Post=${JSON.stringify(assignPost)}`
  );

  // K2: Delayed Order Confirmed Today (created D-2, confirmed on 2026-11-19 IST) -> queues for 2026-11-20 (Tomorrow)
  const delayedFreshOrder: Order = {
    id: 'ord_k_fresh',
    tenant_id: 't1',
    order_number: 'ORD-K-FRESH',
    channel: 'GT',
    company_id: 'comp_a',
    company_ids: ['comp_a'],
    retailer_id: 'ret_k1',
    retailer_name_raw: 'Fresh Mart',
    beat_name: 'Beat 1',
    dispatch_point_id: 'dp_a',
    created_by_user_id: 'usr_ca1',
    order_source_role: 'COMMISSION_AGENT',
    order_raiser_name: 'Ramesh CFS',
    order_date: '2026-11-17T06:00:00Z', // Created 2 days prior
    delivery_date: '',
    status: 'CONFIRMED',
    fulfillment_source: 'PRINCIPAL_PO',
    confirmed_at: assignPre.confirmed_at, // Confirmed on 2026-11-19 IST
    dispatch_date: assignPre.dispatch_date, // 2026-11-20
    dispatch_batch_id: assignPre.dispatch_batch_id,
    total_amount: 5000,
    tax_amount: 0,
    has_below_cost_lines: false,
    lines: [
      {
        id: 'lk1',
        tenant_id: 't1',
        order_id: 'ord_k_fresh',
        sku_id: 'sku_a1',
        sku_name: 'Milk Powder 1L',
        company_id: 'comp_a',
        quantity: 25,
        unit_price: 200,
        landing_price: 160,
        total: 5000,
        is_below_cost: false,
        expected_claim_total: 0,
      },
    ],
  };

  const pendingVerifBlocked: Order = {
    ...delayedFreshOrder,
    id: 'ord_k_pending_verif',
    order_number: 'ORD-K-PEND',
    status: 'PENDING_VERIFICATION',
    confirmed_at: null,
    dispatch_date: null,
    dispatch_batch_id: null,
  };

  const verifiedUnconfirmedBlocked: Order = {
    ...delayedFreshOrder,
    id: 'ord_k_verified_only',
    order_number: 'ORD-K-VER',
    status: 'VERIFIED',
    confirmed_at: null,
    dispatch_date: null,
    dispatch_batch_id: null,
  };

  const priorBacklogOrder: Order = {
    ...delayedFreshOrder,
    id: 'ord_k_prior_backlog',
    order_number: 'ORD-K-OLD',
    retailer_name_raw: 'Legacy Backlog Store',
    order_date: '2026-11-15T06:00:00Z',
    confirmed_at: '2026-11-16T08:00:00Z',
    dispatch_date: '2026-11-17',
    dispatch_batch_id: 'BATCH-2026-11-17',
    status: 'CONFIRMED',
    dispatched_at: null,
  };

  const legacyNoDispatchDateOrder: Order = {
    ...delayedFreshOrder,
    id: 'ord_k_legacy_nodate',
    order_number: 'ORD-K-LEG',
    retailer_name_raw: 'No-Date Legacy Store',
    order_date: '2026-11-16T06:00:00Z',
    verified_at: '2026-11-16T10:00:00Z',
    confirmed_at: null,
    dispatch_date: null,
    status: 'CONFIRMED',
    dispatched_at: null,
  };

  const invoicedUndispatchedTomorrowOrder: Order = {
    ...delayedFreshOrder,
    id: 'ord_k_inv_undisp',
    order_number: 'ORD-K-INV',
    retailer_id: 'ret_k2',
    retailer_name_raw: 'Billed Fresh Store',
    status: 'INVOICED',
    invoiced_at: '2026-11-19T12:00:00Z',
    dispatched_at: null,
    dispatch_date: '2026-11-20',
  };

  const alreadyDispatchedTomorrowOrder: Order = {
    ...delayedFreshOrder,
    id: 'ord_k_already_disp',
    order_number: 'ORD-K-DONE',
    retailer_name_raw: 'Already Loaded Store',
    status: 'DISPATCHED',
    dispatched_at: '2026-11-19T15:00:00Z',
    dispatch_date: '2026-11-20',
  };

  const allScenarioKOrders = [
    delayedFreshOrder,
    pendingVerifBlocked,
    verifiedUnconfirmedBlocked,
    priorBacklogOrder,
    legacyNoDispatchDateOrder,
    invoicedUndispatchedTomorrowOrder,
    alreadyDispatchedTomorrowOrder,
  ];

  const partitionedK = partitionDispatchOrdersForDate(allScenarioKOrders, '2026-11-20');

  assert(
    'K2: Stage Gate Blocks PENDING_VERIFICATION & Unconfirmed VERIFIED While Isolating Prior Backlog From Tomorrow Matrix',
    isOrderStageEligibleForDispatchQueue(pendingVerifBlocked) === false &&
      isOrderStageEligibleForDispatchQueue(verifiedUnconfirmedBlocked) === false &&
      partitionedK.freshBatchOrders.map((o) => o.id).sort().join(',') === 'ord_k_fresh,ord_k_inv_undisp' &&
      partitionedK.priorBacklogOrders.map((o) => o.id).sort().join(',') === 'ord_k_legacy_nodate,ord_k_prior_backlog' &&
      partitionedK.dispatchedForDateOrders.map((o) => o.id).join(',') === 'ord_k_already_disp' &&
      getOrderEffectiveDispatchDate(legacyNoDispatchDateOrder) === '2026-11-17',
    `Fresh=${partitionedK.freshBatchOrders.map((o) => o.id)}, Backlog=${partitionedK.priorBacklogOrders.map((o) => o.id)}`
  );

  const dpK: DispatchPoint = {
    id: 'dp_a',
    tenant_id: 't1',
    name: 'North Hub Depot',
    code: 'DP-NTH',
    address: 'Plot 12, Industrial Sector',
    phone: '9800000001',
    supervisor_name: 'Vikram Supervisor',
  };
  const compK: Company = {
    id: 'comp_a',
    tenant_id: 't1',
    name: 'Amul Foods',
    code: 'AMUL',
    relationship_type: 'SS',
    gstin: '27AAACA1234A1Z1',
    dispatch_point_id: 'dp_a',
    contact_person: 'Vikram',
    email: 'amul@test.in',
    phone: '9800000001',
  };
  const skuK: SKU = {
    id: 'sku_a1',
    tenant_id: 't1',
    company_id: 'comp_a',
    code: 'SKU-A1',
    name: 'Milk Powder 1L',
    category: 'Dairy',
    hsn_code: '0402',
    mrp: 240,
    landing_price: 160,
    selling_price: 200,
    tax_rate: 5,
    pack_size: '1x12',
    below_cost_flag: false,
    expected_claim_per_unit: 0,
  };

  // K3: Fresh SKU-vs-Party CSV Contains Strictly Fresh Tomorrow Orders (Column A = SKU Name, Row 1 = Party Names)
  const freshMatrixK = buildDispatchSkuPartyMatrix(
    partitionedK.freshBatchOrders,
    'dp_a',
    [compK],
    [skuK],
    [],
    [dpK]
  );
  const freshCsvK = serializeDispatchMatrixToCsv(freshMatrixK);
  const freshCsvFirstLine = freshCsvK.split('\n')[0] || '';
  const freshCsvSecondLine = freshCsvK.split('\n')[1] || '';

  assert(
    'K3: Fresh Tomorrow Matrix CSV Excludes Backlog & Formats Column A = SKU Name and Row 1 = Party Names',
    freshMatrixK.parties.length === 2 &&
      !freshCsvK.includes('Legacy Backlog Store') &&
      !freshCsvK.includes('No-Date Legacy Store') &&
      freshCsvFirstLine.startsWith('"SKU Name","Billed Fresh Store') &&
      freshCsvFirstLine.includes('Fresh Mart (CFS: Ramesh CFS)') &&
      freshCsvSecondLine.startsWith('"Milk Powder 1L",25,25,50'),
    `CSV:\n${freshCsvK}`
  );

  // K4: Dispatch Batch History Summarizes Batches Accurately (FINALIZED vs PARTIAL vs QUEUED)
  const batchHistorySummaries = buildDispatchBatchHistorySummaries(
    allScenarioKOrders,
    [dpK],
    [compK],
    [skuK]
  );
  const batchNov20 = batchHistorySummaries.find((b) => b.dispatchDate === '2026-11-20');
  const batchNov17 = batchHistorySummaries.find((b) => b.dispatchDate === '2026-11-17');

  assert(
    'K4: Dispatch Batch History Aggregates Daily Batches With Accurate Dispatched/Pending Counts & Status',
    batchHistorySummaries.length === 2 &&
      batchNov20?.totalOrders === 3 &&
      batchNov20?.dispatchedCount === 1 &&
      batchNov20?.pendingCount === 2 &&
      batchNov20?.status === 'PARTIAL' &&
      batchNov17?.totalOrders === 2 &&
      batchNov17?.pendingCount === 2 &&
      batchNov17?.status === 'QUEUED',
    `Batches=${JSON.stringify(batchHistorySummaries.map((b) => ({ d: b.dispatchDate, t: b.totalOrders, dC: b.dispatchedCount, p: b.pendingCount, s: b.status })))}`
  );

  // Scenario L: Strict Principal Company -> Dispatch Point Mapping & Unmapped Dispatch Point Flagging
  const unmappedCompany: Company = {
    id: 'comp_unmapped_1',
    tenant_id: 't1',
    name: 'Unmapped Dairy Co',
    code: 'UNMAP',
    relationship_type: 'SS',
    gstin: '27AAACU1234A1Z1',
    dispatch_point_id: null,
    contact_person: 'Nikhil',
    email: 'unmap@test.in',
    phone: '9800000099',
  };
  const unmappedSku: SKU = {
    ...skuK,
    id: 'sku_unmap_1',
    company_id: 'comp_unmapped_1',
    code: 'SKU-UNM-1',
    name: 'Unmapped Curd 500g',
  };
  const unmappedOrder: Order = {
    ...delayedFreshOrder,
    id: 'ord_unmapped_dp',
    order_number: 'ORD-UNMAP-01',
    company_id: 'comp_unmapped_1',
    company_ids: ['comp_unmapped_1'],
    dispatch_point_id: '',
    status: 'CONFIRMED',
    dispatch_date: '2026-11-20',
    confirmed_at: '2026-11-19T06:00:00.000Z',
    lines: [
      {
        id: 'ol_unmap_1',
        tenant_id: 't1',
        order_id: 'ord_unmapped_dp',
        sku_id: 'sku_unmap_1',
        sku_name: 'Unmapped Curd 500g',
        quantity: 12,
        unit_price: 100,
        landing_price: 80,
        total: 1200,
        is_below_cost: false,
        expected_claim_total: 0,
        company_id: 'comp_unmapped_1',
      },
    ],
  };

  const resolvedUnmappedCompDp = resolveDispatchPointIdForCompany('comp_unmapped_1', [compK, unmappedCompany], [dpK]);
  const resolvedUnmappedOrderDp = resolveOrderPrimaryDispatchPointId(unmappedOrder, [compK, unmappedCompany], [skuK, unmappedSku], [dpK]);
  const splitUnmapped = splitOrderByDispatchPoint(unmappedOrder, [compK, unmappedCompany], [skuK, unmappedSku], [dpK]);
  const unmappedPickups = getDispatchPickupBreakdown(splitUnmapped, [compK, unmappedCompany], [skuK, unmappedSku], [dpK]);
  const unmappedMatrix = buildDispatchSkuPartyMatrix(splitUnmapped, UNMAPPED_DISPATCH_POINT_ID, [compK, unmappedCompany], [skuK, unmappedSku], [], [dpK]);
  const mappedMatrixEmptyForUnmapped = buildDispatchSkuPartyMatrix(splitUnmapped, 'dp_a', [compK, unmappedCompany], [skuK, unmappedSku], [], [dpK]);

  assert(
    'L1: Unmapped Principal Company Never Substitutes Fake DP ID & Flags Unmapped Dispatch Point',
    resolvedUnmappedCompDp === UNMAPPED_DISPATCH_POINT_ID &&
      resolvedUnmappedOrderDp === UNMAPPED_DISPATCH_POINT_ID &&
      splitUnmapped[0]?.dispatch_point_id === UNMAPPED_DISPATCH_POINT_ID &&
      unmappedPickups[0]?.dispatchPointName === UNMAPPED_DISPATCH_POINT_LABEL &&
      unmappedMatrix.dispatchPointName === UNMAPPED_DISPATCH_POINT_LABEL &&
      unmappedMatrix.rows.length === 1 &&
      mappedMatrixEmptyForUnmapped.rows.length === 0,
    `resolvedComp=${resolvedUnmappedCompDp}, splitDp=${splitUnmapped[0]?.dispatch_point_id}, pickup=${unmappedPickups[0]?.dispatchPointName}`
  );

  // ============================================================================
  // TEST SECTION M: Sales Executive Attribution & Strict Credit Exclusion (#SR-ORD-5616)
  // ============================================================================
  const rawBogusSalesExecUser = {
    id: 'usr_1794992800831',
    tenant_id: 'tenant_ms_enterprises',
    name: 'Aashish Tyagi',
    mobile_number: '9837231184',
    role: 'SALES_EXECUTIVE',
    platform: 'MOBILE',
    billing_executive_id: 'usr_be_1',
    credit_gate_enabled: true, // Dirty DB flag must be neutralized for SALES_EXECUTIVE
    credit_limit: 50000,
    current_outstanding: 13570,
  };
  const sanitizedSalesExecUser = normalizeFirestoreUser('usr_1794992800831', rawBogusSalesExecUser);
  const salesExecLiveCreditProfile = computeUserLiveCreditProfile(sanitizedSalesExecUser, {
    distributors: [],
    orders: [],
    invoices: [],
    payments: [],
    defaultCreditLimit: 50000,
  });

  assert(
    'M1: SALES_EXECUTIVE User Sanitization Strips Credit Gate & Credit Balances',
    sanitizedSalesExecUser.role === 'SALES_EXECUTIVE' &&
      sanitizedSalesExecUser.credit_gate_enabled === false &&
      sanitizedSalesExecUser.credit_limit === undefined &&
      sanitizedSalesExecUser.current_outstanding === undefined &&
      salesExecLiveCreditProfile.credit_tracked === false &&
      salesExecLiveCreditProfile.credit_limit === 0 &&
      salesExecLiveCreditProfile.utilized_credit === 0,
    `gate=${sanitizedSalesExecUser.credit_gate_enabled}, tracked=${salesExecLiveCreditProfile.credit_tracked}, limit=${salesExecLiveCreditProfile.credit_limit}`
  );

  const rawMobileSrOrderPayload = {
    id: 'ord_sr_5616',
    tenant_id: 'tenant_ms_enterprises',
    order_number: '#SR-ORD-5616',
    channel: 'GT',
    company_id: 'comp_x',
    retailer_id: 'usr_1794992800831',
    retailer_name_raw: 'Aashish Tyagi (Sales Rep)',
    beat_name: 'Meerut Beat',
    dispatch_point_id: 'dp_a',
    billing_executive_id: 'usr_be_1',
    created_by_user_id: 'usr_1794992800831',
    commission_agent_id: 'usr_1794992800831', // Buggy mobile app stamp
    commission_agent_name: 'Aashish Tyagi',
    order_type: 'SALES_EXECUTIVE', // Legacy mobile field without order_source_role
    order_date: '2026-11-20',
    delivery_date: '2026-11-21',
    status: 'CONFIRMED',
    total_amount: 13570,
    tax_amount: 2070,
    approved_credit_limit_snapshot: 50000, // Buggy mobile fallback credit snapshot
    credit_limit_exceeded: false,
    lines: [
      {
        id: 'ol_sr_5616',
        tenant_id: 'tenant_ms_enterprises',
        order_id: 'ord_sr_5616',
        sku_id: 'sku_x1',
        sku_name: 'Crisp Biscuit 100g',
        quantity: 5,
        unit_price: 100,
        landing_price: 85,
        total: 500,
        is_below_cost: false,
        expected_claim_total: 0,
        company_id: 'comp_x',
      },
    ],
  };

  const normalizedSrOrder = normalizeFirestoreOrder(
    'ord_sr_5616',
    rawMobileSrOrderPayload,
    [sanitizedSalesExecUser],
    []
  );
  const srCreditExposure = resolveOrderCreditExposure({
    order: normalizedSrOrder,
    retailers: [],
    distributors: [],
    users: [sanitizedSalesExecUser],
    orders: [normalizedSrOrder],
    invoices: [],
    payments: [],
    defaultCreditLimit: 50000,
  });
  const srDispatchMatrix = buildDispatchSkuPartyMatrix(
    [normalizedSrOrder],
    'dp_a',
    companies,
    skus,
    [sanitizedSalesExecUser],
    dispatchPoints
  );
  assert(
    'M2: normalizeFirestoreOrder Strips Buggy CFS Tag & Credit Snapshot for SALES_EXECUTIVE Order',
    normalizedSrOrder.order_source_role === 'SALES_EXECUTIVE' &&
      normalizedSrOrder.commission_agent_id === null &&
      normalizedSrOrder.commission_agent_name === undefined &&
      normalizedSrOrder.approved_credit_limit_snapshot === 0 &&
      srCreditExposure.creditTracked === false &&
      srCreditExposure.creditLimit === 0 &&
      srCreditExposure.isExceeded === false &&
      srDispatchMatrix.parties[0]?.raiserRoleLabel === 'SR',
    `sourceRole=${normalizedSrOrder.order_source_role}, caId=${normalizedSrOrder.commission_agent_id}, snap=${normalizedSrOrder.approved_credit_limit_snapshot}, creditTracked=${srCreditExposure.creditTracked}, roleLabel=${srDispatchMatrix.parties[0]?.raiserRoleLabel}`
  );

  // ============================================================================
  // TEST SECTION N: 5-Depot Central Hub Topology, Mirror Collections, Closing Transfers & Android Delivery Sync
  // ============================================================================
  const hubOFC = normalizeDispatchPoint({ id: 'dp_ofc', tenant_id: 't1', code: 'OFC-01', name: 'LSL Sector -11 Office' });
  const spokeKNP = normalizeDispatchPoint({ id: 'dp_knp', tenant_id: 't1', code: 'KNP-02', name: 'Kanpur Depot' });
  const spokeSCP = normalizeDispatchPoint({ id: 'dp_scp', tenant_id: 't1', code: 'SCP-03', name: 'South City Point' });
  const spokeHBP = normalizeDispatchPoint({ id: 'dp_hbp', tenant_id: 't1', code: 'HBP-04', name: 'Haridwar Bypass Point' });
  const spokeNJP = normalizeDispatchPoint({ id: 'dp_njp', tenant_id: 't1', code: 'NJP-05', name: 'Najibabad Point' });
  const explicitOverrideHub = normalizeDispatchPoint({
    id: 'dp_override',
    tenant_id: 't1',
    code: 'KNP-02',
    name: 'Kanpur Override Hub',
    is_central_warehouse: true,
  });

  assert(
    'N1: 5-Depot Topology Defaults OFC-01 to Central Warehouse Hub & Spoke Depots to false (Respecting Explicit Overrides)',
    hubOFC.is_central_warehouse === true &&
      spokeKNP.is_central_warehouse === false &&
      spokeSCP.is_central_warehouse === false &&
      spokeHBP.is_central_warehouse === false &&
      spokeNJP.is_central_warehouse === false &&
      explicitOverrideHub.is_central_warehouse === true &&
      resolveDefaultIsCentralWarehouse('OFC-01', 'LSL Sector -11 Office') === true &&
      resolveDefaultIsCentralWarehouse('KNP-02', 'Kanpur Depot') === false,
    `hubOFC=${hubOFC.is_central_warehouse}, spokes=${[spokeKNP, spokeSCP, spokeHBP, spokeNJP].map((d) => d.is_central_warehouse).join(',')}`
  );

  const samplePO: PrinciplePurchaseOrder = {
    id: 'po_n_1',
    tenant_id: 't1',
    po_number: 'PO-2026-001',
    company_id: 'comp_x',
    company_name: 'Company X Foods',
    company_code: 'CMPX',
    depot_id: 'dp_a',
    status: 'DISPATCHED_BY_PRINCIPLE',
    total_quantity: 40,
    total_amount: 3400,
    linked_order_ids: ['ord_cfs_mixed_1'],
    transporter_lr_no: 'LR-7788',
    vehicle_no: 'UP16AB1234',
    items: [
      {
        sku_id: 'sku_x1',
        sku_code: 'X-BISC-10',
        sku_name: 'Crisp Biscuit 100g',
        pack_size: '1x24',
        demanded_quantity: 40,
        total_quantity: 40,
        master_landing_price: 85,
        purchase_price: 85,
        total_amount: 3400,
        verified_rate: true,
      },
    ],
    created_at: '2026-11-20T06:00:00Z',
  };

  const mirroredInward = buildInwardReceiptFromPO(samplePO, companies, dispatchPoints);
  const mirroredAlloc = buildDispatchAllocationFromOrder(delayedFreshOrder, [compK], [skuK], [dpK]);

  assert(
    'N2: Mirror Builders Scope inward_receipts & dispatch_allocations by tenant_id, dispatch_point_id & dispatch_batch_id',
    mirroredInward.id === 'inw_po_n_1' &&
      mirroredInward.tenant_id === 't1' &&
      mirroredInward.dispatch_point_id === 'dp_a' &&
      mirroredInward.status === 'IN_TRANSIT' &&
      mirroredInward.items[0]?.expected_quantity === 40 &&
      mirroredAlloc.id === 'da_ord_k_fresh' &&
      mirroredAlloc.tenant_id === 't1' &&
      mirroredAlloc.dispatch_point_id === 'dp_a' &&
      mirroredAlloc.dispatch_batch_id === 'BATCH-2026-11-20' &&
      mirroredAlloc.total_quantity === 25,
    `inward=${JSON.stringify(mirroredInward)}, alloc=${JSON.stringify(mirroredAlloc)}`
  );

  const closingStockLedger: StockLedgerEntry[] = [
    {
      id: 'sl_1',
      tenant_id: 't1',
      dispatch_point_id: spokeKNP.id,
      sku_id: 'sku_x1',
      entry_type: 'INWARD',
      quantity: 50,
      reference_doc_type: 'INWARD_CHALLAN',
      reference_doc_id: 'inw_po_n_1',
      timestamp: '2026-11-20T09:00:00Z',
      performed_by_user_id: 'usr_disp_1',
      dispatcher_name: 'Dispatcher KNP',
      notes: 'Inward stock receipt',
    },
    {
      id: 'sl_2',
      tenant_id: 't1',
      dispatch_point_id: spokeKNP.id,
      sku_id: 'sku_x1',
      entry_type: 'CLOSING_TRANSFER_OUT',
      quantity: 12,
      reference_doc_type: 'TRANSFER_NOTE',
      reference_doc_id: 'st_1',
      source_dispatch_point_id: spokeKNP.id,
      target_dispatch_point_id: hubOFC.id,
      transfer_id: 'st_1',
      timestamp: '2026-11-20T18:00:00Z',
      performed_by_user_id: 'usr_disp_1',
      dispatcher_name: 'Dispatcher KNP',
      notes: 'EOD closing transfer out to Central Hub',
    },
    {
      id: 'sl_3',
      tenant_id: 't1',
      dispatch_point_id: hubOFC.id,
      sku_id: 'sku_x1',
      entry_type: 'CLOSING_TRANSFER_IN',
      quantity: 12,
      reference_doc_type: 'TRANSFER_NOTE',
      reference_doc_id: 'st_1',
      source_dispatch_point_id: spokeKNP.id,
      target_dispatch_point_id: hubOFC.id,
      transfer_id: 'st_1',
      timestamp: '2026-11-20T18:10:00Z',
      performed_by_user_id: 'usr_disp_hub',
      dispatcher_name: 'Dispatcher OFC',
      notes: 'EOD closing transfer in from Spoke Depot',
    },
  ];
  const knpStockMap = getDepotAvailableStockMap(spokeKNP.id, closingStockLedger, []);
  const ofcStockMap = getDepotAvailableStockMap(hubOFC.id, closingStockLedger, []);
  const normalizedTransfer = normalizeStockTransfer('st_1', {
    tenant_id: 't1',
    source_dispatch_point_id: spokeKNP.id,
    target_dispatch_point_id: hubOFC.id,
    status: 'COMPLETED',
    items: [{ sku_id: 'sku_x1', sku_name: 'Crisp Biscuit 100g', quantity: 12 }],
  });

  assert(
    'N3: Closing Stock Transfer Moves Balance From Spoke Depot (CLOSING_TRANSFER_OUT) to Central Hub (CLOSING_TRANSFER_IN)',
    calculateSignedStockDelta('CLOSING_TRANSFER_OUT', 12) === -12 &&
      calculateSignedStockDelta('CLOSING_TRANSFER_IN', 12) === 12 &&
      knpStockMap['sku_x1']?.physicalOnHand === 38 &&
      ofcStockMap['sku_x1']?.physicalOnHand === 12 &&
      normalizedTransfer.source_dispatch_point_id === spokeKNP.id &&
      normalizedTransfer.target_dispatch_point_id === hubOFC.id &&
      normalizedTransfer.total_quantity === 12,
    `knp=${knpStockMap['sku_x1']?.physicalOnHand}, ofc=${ofcStockMap['sku_x1']?.physicalOnHand}`
  );

  const deliveredRemoteOrder = normalizeFirestoreOrder(
    'ord_remote_deliv',
    {
      tenant_id: 't1',
      order_number: 'ORD-DELIV-99',
      status: 'DELIVERED',
      dispatch_point_id: 'dp_ofc',
      delivered_at: '2026-11-20T16:45:00Z',
      delivered_by: 'Dispatcher OFC',
      delivery_proof_ref: 'POD-PHOTO-99.jpg',
      delivery_notes: 'Handed over intact without OTP',
      lines: [],
    },
    [],
    []
  );

  assert(
    'N4: normalizeFirestoreOrder Preserves Android DELIVERED Proof & Audit Metadata Without OTP',
    deliveredRemoteOrder.status === 'DELIVERED' &&
      deliveredRemoteOrder.delivered_at === '2026-11-20T16:45:00Z' &&
      deliveredRemoteOrder.delivered_by === 'Dispatcher OFC' &&
      deliveredRemoteOrder.delivery_proof_ref === 'POD-PHOTO-99.jpg' &&
      deliveredRemoteOrder.delivery_notes === 'Handed over intact without OTP',
    `delivered=${JSON.stringify({
      status: deliveredRemoteOrder.status,
      at: deliveredRemoteOrder.delivered_at,
      by: deliveredRemoteOrder.delivered_by,
      ref: deliveredRemoteOrder.delivery_proof_ref,
    })}`
  );

  // ============================================================================
  // TEST SECTION O: 4-Stage Role Locks, issued_qty x Master PTR, Typo Correction Guards & Operational Detectors
  // ============================================================================
  const prePoAllowed =
    resolveOrderPrePoEditable('PUNCHED') &&
    resolveOrderPrePoEditable('PENDING_VERIFICATION') &&
    resolveOrderPrePoEditable('FLAGGED');
  const postPoBlocked =
    !resolveOrderPrePoEditable('VERIFIED') &&
    !resolveOrderPrePoEditable('CONFIRMED') &&
    !resolveOrderPrePoEditable('PO_GENERATED') &&
    !resolveOrderPrePoEditable('DISPATCHED') &&
    !resolveOrderPrePoEditable('DELIVERED') &&
    !resolveOrderPrePoEditable('INVOICED');
  const masterPtrResolved = resolveMasterInclusivePtr(
    { sku_id: 'sku_x1', unit_price: 88 }, // stale line rate should be overridden by SKU master selling_price=100
    skus
  );

  assert(
    'O1: Pre-PO Editable Gate & Admin Master PTR Lock Enforce Strict Stage Boundaries',
    prePoAllowed && postPoBlocked && masterPtrResolved === 100,
    `prePoAllowed=${prePoAllowed}, postPoBlocked=${postPoBlocked}, masterPtr=${masterPtrResolved}`
  );

  const mixedSupplyVarianceOrder: Order = {
    ...mixedCfsOrder,
    id: 'ord_supply_var_1',
    order_number: 'ORD-VAR-101',
    status: 'DELIVERED',
    lines: [
      {
        ...mixedCfsOrder.lines[0],
        id: 'ol_var_1',
        ordered_qty: 10,
        quantity: 10,
        issued_qty: 12, // +2 Excess supply
        unit_price: 92, // stale rate; Master PTR is 100 (18% incl GST)
      },
      {
        ...mixedCfsOrder.lines[1],
        id: 'ol_var_2',
        ordered_qty: 10,
        quantity: 10,
        issued_qty: 8, // -2 Short supply
        unit_price: 55, // stale rate; Master PTR is 60 (0% GST)
      },
    ],
  };

  const issuedSummary = computeIssuedQtyBillingSummary(mixedSupplyVarianceOrder, skus);
  // Line 1: 12 * 100 = 1200 (18% GST incl -> tax = 183.05, taxable = 1016.95)
  // Line 2: 8 * 60 = 480 (0% GST -> tax = 0, taxable = 480)
  // Ordered total at Master PTR: 10*100 + 10*60 = 1600; Final Billable: 1680
  assert(
    'O2: computeIssuedQtyBillingSummary Locks Post-Delivery Billable Total to issued_qty x Admin Master PTR',
    issuedSummary.orderedTotal === 1600 &&
      issuedSummary.finalBillableAmount === 1680 &&
      issuedSummary.hasSupplyVariance === true &&
      issuedSummary.excessUnits === 2 &&
      issuedSummary.shortUnits === 2 &&
      issuedSummary.gstAmount === 183.05 &&
      issuedSummary.taxableSubtotal === 1496.95,
    `summary=${JSON.stringify({
      ordered: issuedSummary.orderedTotal,
      billable: issuedSummary.finalBillableAmount,
      excess: issuedSummary.excessUnits,
      short: issuedSummary.shortUnits,
      gst: issuedSummary.gstAmount,
    })}`
  );

  const corrLedger: StockLedgerEntry[] = [
    {
      id: 'sl_corr_base_in',
      tenant_id: 't1',
      dispatch_point_id: 'dp_a',
      sku_id: 'sku_x1',
      entry_type: 'INWARD',
      quantity: 50,
      reference_doc_type: 'INWARD_CHALLAN',
      reference_doc_id: 'inw_1',
      timestamp: '2026-11-21T08:00:00Z',
      performed_by_user_id: 'usr_disp_1',
      notes: 'Initial GRN',
    },
    {
      id: 'sl_corr_base_out',
      tenant_id: 't1',
      dispatch_point_id: 'dp_a',
      sku_id: 'sku_x1',
      entry_type: 'DISPATCH_OUT',
      quantity: 35,
      reference_doc_type: 'ORDER',
      reference_doc_id: 'ORD-1',
      linked_order_id: 'ord_corr_1',
      timestamp: '2026-11-21T09:00:00Z',
      performed_by_user_id: 'usr_disp_1',
      notes: 'Initial dispatch',
    },
    {
      id: 'sl_corr_inward_adj',
      tenant_id: 't1',
      dispatch_point_id: 'dp_a',
      sku_id: 'sku_x1',
      entry_type: 'INWARD_CORRECTION',
      quantity: 5,
      delta_quantity: 5, // +5 inward typo fix (50 -> 55)
      reference_doc_type: 'STOCK_CORRECTION',
      reference_doc_id: 'scr_1',
      timestamp: '2026-11-21T10:00:00Z',
      performed_by_user_id: 'usr_admin',
      notes: 'Approved inward typo fix',
    },
    {
      id: 'sl_corr_dispatch_adj',
      tenant_id: 't1',
      dispatch_point_id: 'dp_a',
      sku_id: 'sku_x1',
      entry_type: 'DISPATCH_CORRECTION',
      quantity: 3,
      delta_quantity: -3, // -3 stock because dispatch qty went 35 -> 38
      reference_doc_type: 'STOCK_CORRECTION',
      reference_doc_id: 'scr_2',
      timestamp: '2026-11-21T11:00:00Z',
      performed_by_user_id: 'usr_admin',
      notes: 'Approved dispatch typo fix',
    },
  ];
  // Balance: +50 - 35 + 5 - 3 = 17 physical on hand
  const corrStockMap = getDepotAvailableStockMap('dp_a', corrLedger, []);

  // Guard checks:
  // Total inwarded = 55, already dispatched = 38 => lowering original 50 to 20 (delta -30 => total inwarded 25 < 38) must be blocked!
  const blockedInwardDown = validateDownwardInwardCorrection({
    dispatchPointId: 'dp_a',
    skuId: 'sku_x1',
    originalInwardQty: 50,
    correctedInwardQty: 20,
    stockLedger: corrLedger,
  });
  const allowedInwardDown = validateDownwardInwardCorrection({
    dispatchPointId: 'dp_a',
    skuId: 'sku_x1',
    originalInwardQty: 50,
    correctedInwardQty: 40, // delta -10 => 45 >= 38, physical on hand 17 - 10 = 7 >= 0
    stockLedger: corrLedger,
  });
  const blockedDispatchOnInvoiced = validateDispatchCorrectionAgainstInvoice({
    order: { ...mixedSupplyVarianceOrder, status: 'INVOICED', invoice_id: 'inv_123' },
    invoices: [],
  });
  const allowedDispatchPreInvoice = validateDispatchCorrectionAgainstInvoice({
    order: mixedSupplyVarianceOrder,
    invoices: [],
  });

  assert(
    'O3: Signed Stock Correction Deltas & Maker-Checker Safety Guards Prevent Negative Stock & Post-Invoice Mutations',
    getStockLedgerEntrySignedDelta(corrLedger[2]) === 5 &&
      getStockLedgerEntrySignedDelta(corrLedger[3]) === -3 &&
      corrStockMap['sku_x1']?.physicalOnHand === 17 &&
      blockedInwardDown.allowed === false &&
      allowedInwardDown.allowed === true &&
      blockedDispatchOnInvoiced.allowed === false &&
      allowedDispatchPreInvoice.allowed === true,
    `onHand=${corrStockMap['sku_x1']?.physicalOnHand}, blockedInw=${blockedInwardDown.allowed}, allowedInw=${allowedInwardDown.allowed}, blockedInv=${blockedDispatchOnInvoiced.allowed}`
  );

  const grnReceiptsForDetect: InwardReceipt[] = [
    {
      id: 'inw_var_detect_1',
      tenant_id: 't1',
      dispatch_point_id: 'dp_a',
      po_id: 'po_var_1',
      po_number: 'PO-VAR-2026-01',
      company_id: 'comp_x',
      company_name: 'Company X Foods',
      status: 'INWARDED',
      total_quantity: 50,
      total_received_quantity: 46,
      total_amount: 4250,
      linked_order_ids: [],
      challan_photo_url: 'https://example.com/challan-46.jpg',
      items: [
        {
          sku_id: 'sku_x1',
          sku_code: 'X-BISC-10',
          sku_name: 'Crisp Biscuit 100g',
          pack_size: '1x24',
          expected_quantity: 50,
          received_quantity: 46,
          purchase_price: 85,
          total_amount: 3910,
          variance_reason: '4 cases damaged in transit',
        },
      ],
      created_at: '2026-11-21T08:30:00Z',
    },
  ];
  const grnAlerts = detectInwardGrnVariances({
    inwardReceipts: grnReceiptsForDetect,
    stockLedger: [],
    dispatchPoints,
    companies,
  });

  const excessAllocOrder: Order = {
    ...mixedSupplyVarianceOrder,
    id: 'ord_excess_det_1',
    order_number: 'ORD-EXCESS-99',
    retailer_id: 'ret_credit_1',
    retailer_name_raw: 'Alpha Supermart',
    dispatch_point_id: 'dp_a',
    total_amount: 120000,
    lines: [mixedSupplyVarianceOrder.lines[0]],
  };
  const allocListForDetect: DispatchAllocation[] = [
    {
      id: 'da_excess_1',
      tenant_id: 't1',
      dispatch_point_id: 'dp_a',
      dispatch_batch_id: 'BATCH-2026-11-21',
      dispatch_date: '2026-11-21',
      order_id: 'ord_excess_det_1',
      order_number: 'ORD-EXCESS-99',
      status: 'DELIVERED',
      retailer_id: 'ret_credit_1',
      retailer_name: 'Alpha Supermart',
      company_id: 'comp_x',
      total_quantity: 12,
      total_amount: 1200,
      lines: [
        {
          line_id: 'ol_var_1',
          sku_id: 'sku_x1',
          sku_name: 'Crisp Biscuit 100g',
          quantity: 10,
          ordered_qty: 10,
          issued_qty: 12,
          unit_price: 100,
          total: 1200,
        },
      ],
    },
  ];
  const excessAlerts = detectExcessDispatchAllocations({
    orders: [excessAllocOrder],
    dispatchAllocations: allocListForDetect,
    dispatchPoints,
    retailers: creditRetailers,
    distributors: [],
    users: [],
    invoices: [],
    payments: [],
    defaultCreditLimit: 50000,
  });

  const mismatchTransfers: StockTransfer[] = [
    {
      id: 'tr_mismatch_1',
      tenant_id: 't1',
      transfer_number: 'TRF-KNP-OFC-01',
      source_dispatch_point_id: spokeKNP.id,
      source_dispatch_point_name: spokeKNP.name,
      target_dispatch_point_id: hubOFC.id,
      target_dispatch_point_name: hubOFC.name,
      status: 'RECEIVED',
      transfer_date: '2026-11-21',
      items: [{ sku_id: 'sku_x1', sku_name: 'Crisp Biscuit 100g', quantity: 20, sent_qty: 20, received_at_central_qty: 18 }],
      total_quantity: 20,
      sent_qty: 20,
      received_at_central_qty: 18,
      discrepancy_notes: '2 cartons crushed during transfer to OFC-01',
      proof_image_url: 'https://example.com/trf-proof.jpg',
      created_at: '2026-11-21T18:30:00Z',
    },
  ];
  const transferAlerts = detectClosingTransferDiscrepancies({
    stockTransfers: mismatchTransfers,
    stockLedger: [],
    dispatchPoints: [hubOFC, spokeKNP],
  });

  assert(
    'O4: Operational Discrepancy Detectors Surface Inward GRN Variances, Excess Dispatch Exposure & Spoke-to-OFC-01 Transfer Mismatches',
    grnAlerts.length === 1 &&
      grnAlerts[0].varianceQty === -4 &&
      grnAlerts[0].proofImageUrl === 'https://example.com/challan-46.jpg' &&
      excessAlerts.length === 1 &&
      excessAlerts[0].excessQty === 2 &&
      excessAlerts[0].creditExposure.fundShortage === 20000 &&
      transferAlerts.length === 1 &&
      transferAlerts[0].varianceQty === -2 &&
      transferAlerts[0].proofImageUrl === 'https://example.com/trf-proof.jpg',
    `grn=${grnAlerts.length}, excess=${excessAlerts.length}, transfer=${transferAlerts.length}`
  );

  // Scenario P: CFS / Distributor / Retailer Crate Custody Resolution, Deterministic IDs & Unified Matrix
  const crateCfsUser: User = {
    id: 'usr_cfs_crate_1',
    user_code: 'CFS-014',
    tenant_id: 't1',
    name: 'Amit Singh CFS',
    role: 'COMMISSION_AGENT',
    platform: 'MOBILE',
    company_scope: ['comp_1'],
    dispatch_point_id: 'dp_1',
    is_active: true,
    crate_custody_balance: 5,
    credit_limit: 50000,
  };
  const crateDistInst: DistributorInstitution = {
    id: 'dist_crate_1',
    tenant_id: 't1',
    name: 'Shree Ganesh Distributors',
    code: 'DIST-101',
    channel: 'DISTRIBUTOR',
    address: 'Depot Road',
    contact_person: 'Mohan',
    phone: '9876543211',
    phase_status: 'ACTIVE',
    credit_limit: 100000,
    current_outstanding: 0,
    crate_custody_balance: 8,
  };
  const crateDistUser: User = {
    id: 'usr_dist_crate_1',
    user_code: 'DIST-101',
    tenant_id: 't1',
    name: 'Shree Ganesh Distributors',
    role: 'DISTRIBUTOR',
    platform: 'MOBILE',
    company_scope: ['comp_1'],
    dispatch_point_id: 'dp_1',
    is_active: true,
    distributor_id: 'dist_crate_1',
    crate_custody_balance: 8,
    credit_limit: 100000,
  };
  const crateStandaloneDist: DistributorInstitution = {
    id: 'dist_crate_standalone',
    tenant_id: 't1',
    name: 'Apex Institutional Mart',
    code: 'DIST-102',
    channel: 'INSTITUTIONAL',
    address: 'NH-58',
    contact_person: 'Suresh',
    phone: '9876543212',
    phase_status: 'ACTIVE',
    credit_limit: 50000,
    current_outstanding: 0,
    crate_custody_balance: 3,
  };
  const crateRetailer: Retailer = {
    id: 'ret_crate_1',
    tenant_id: 't1',
    name: 'Gupta Kirana Store',
    code: 'RET-101',
    channel: 'GT',
    beat_name: 'Sadar',
    address: 'Main Market',
    contact_person: 'Gupta',
    phone: '9876543210',
    phase_status: 'ACTIVE',
    credit_limit: 30000,
    current_outstanding: 0,
    crate_custody_balance: 4,
  };

  const cfsOrderNoRetailer: Order = {
    id: 'ord_cfs_crate_1',
    tenant_id: 't1',
    order_number: '#CFS-141226-0099',
    channel: 'GT',
    company_id: 'comp_1',
    dispatch_point_id: 'dp_1',
    retailer_id: '',
    retailer_name_raw: 'Amit Singh CFS',
    commission_agent_id: 'usr_cfs_crate_1',
    created_by_user_id: 'usr_cfs_crate_1',
    order_source_role: 'COMMISSION_AGENT',
    beat_name: 'CFS Direct',
    order_date: '2026-12-18',
    delivery_date: '2026-12-19',
    status: 'DELIVERED',
    total_amount: 10000,
    tax_amount: 476.19,
    has_below_cost_lines: false,
    lines: [],
  };
  const distOrderNoRetailer: Order = {
    id: 'ord_dist_crate_1',
    tenant_id: 't1',
    order_number: '#DIST-141226-0022',
    channel: 'DISTRIBUTOR',
    company_id: 'comp_1',
    dispatch_point_id: 'dp_1',
    retailer_id: '',
    retailer_name_raw: 'Shree Ganesh Distributors',
    distributor_id: 'dist_crate_1',
    created_by_user_id: 'usr_dist_crate_1',
    order_source_role: 'DISTRIBUTOR',
    beat_name: 'Direct',
    order_date: '2026-12-18',
    delivery_date: '2026-12-19',
    status: 'DELIVERED',
    total_amount: 20000,
    tax_amount: 952.38,
    has_below_cost_lines: false,
    lines: [],
  };

  const resolvedCfsHolder = resolveOrderCrateHolder(cfsOrderNoRetailer, {
    retailers: [crateRetailer],
    users: [crateCfsUser, crateDistUser],
    distributors: [crateDistInst, crateStandaloneDist],
  });
  const resolvedDistHolder = resolveOrderCrateHolder(distOrderNoRetailer, {
    retailers: [crateRetailer],
    users: [crateCfsUser, crateDistUser],
    distributors: [crateDistInst, crateStandaloneDist],
  });

  const cfsCrateRes = buildOrderCrateLedgerEntries({
    order: cfsOrderNoRetailer,
    holderType: 'COMMISSION_AGENT',
    holderId: crateCfsUser.id,
    holderName: crateCfsUser.name,
    currentBalance: crateCfsUser.crate_custody_balance || 0,
    cratesIssued: 10,
    cratesReturned: 3,
    dispatchPointId: 'dp_1',
    actorUserId: 'usr_disp_1',
    actorName: 'Dispatcher',
    nowIso: '2026-12-18T10:00:00.000Z',
  });
  const dedupedCrateLedger = upsertReturnableAssetLedgerEntries(
    cfsCrateRes.entries,
    cfsCrateRes.entries
  );
  const cfsSummaryWithCrates = computeUserAccountSummary(
    { ...crateCfsUser, crate_custody_balance: cfsCrateRes.newBalance },
    {
      orders: [cfsOrderNoRetailer],
      invoices: [],
      payments: [],
      distributors: [crateDistInst, crateStandaloneDist],
      cfsMarginLedger: [],
      allUsers: [crateCfsUser],
    }
  );
  const unifiedMatrixRows = buildUnifiedCrateCustodyRows({
    retailers: [crateRetailer],
    users: [crateCfsUser, crateDistUser],
    distributors: [crateDistInst, crateStandaloneDist],
  });

  assert(
    'P1: CFS & Distributor Orders Without retailer_id Resolve Canonical Holders, Deterministic Ledger IDs, Deduplication & Account Summary Crate Balance',
    resolvedCfsHolder?.kind === 'USER' &&
      resolvedCfsHolder.holderType === 'COMMISSION_AGENT' &&
      resolvedCfsHolder.user.id === crateCfsUser.id &&
      resolvedDistHolder?.kind === 'USER' &&
      resolvedDistHolder.holderType === 'DISTRIBUTOR' &&
      resolvedDistHolder.linkedDistributor?.id === crateDistInst.id &&
      cfsCrateRes.newBalance === 12 &&
      cfsCrateRes.entries[0]?.id === 'ral_iss_ord_cfs_crate_1' &&
      cfsCrateRes.entries[1]?.id === 'ral_ret_ord_cfs_crate_1' &&
      dedupedCrateLedger.length === 2 &&
      getCanonicalFirestoreDocId('returnable_asset_ledger', 'ral_hub_test_1', {}) === 'ral_hub_test_1' &&
      cfsSummaryWithCrates.crate_custody_balance === 12 &&
      unifiedMatrixRows.length === 4 &&
      unifiedMatrixRows.some((r) => r.partyType === 'COMMISSION_AGENT' && r.partyId === crateCfsUser.id) &&
      unifiedMatrixRows.filter((r) => r.partyType === 'DISTRIBUTOR').length === 2,
    `cfsKind=${resolvedCfsHolder?.kind}, distKind=${resolvedDistHolder?.kind}, newBal=${cfsCrateRes.newBalance}, matrixLen=${unifiedMatrixRows.length}`
  );

  // ============================================================================
  // TEST P2: Per-DP Crate Pool Normalization, Cross-Depot Returns & Audit Close
  // ============================================================================
  const dpUnconfigured = normalizeDispatchPoint(
    { id: 'dp_unconf', name: 'New Depot', code: 'NEW-01' },
    'dp_unconf'
  );
  const dpA = normalizeDispatchPoint(
    { id: 'dp_a', name: 'Office Hub', code: 'OFC-01', total_crates: 120, available_crates: 100 },
    'dp_a'
  );
  const dpB = normalizeDispatchPoint(
    { id: 'dp_b', name: 'Kanpur Spoke', code: 'KNP-02', total_crates: 80, available_crates: 60 },
    'dp_b'
  );
  const partyCfs = resolveCrateParty({
    partyType: 'COMMISSION_AGENT',
    partyId: crateCfsUser.id,
    retailers: [crateRetailer],
    users: [crateCfsUser, crateDistUser],
    distributors: [crateDistInst, crateStandaloneDist],
  });
  const partyDist = resolveCrateParty({
    partyType: 'DISTRIBUTOR',
    partyId: crateStandaloneDist.id,
    retailers: [crateRetailer],
    users: [crateCfsUser, crateDistUser],
    distributors: [crateDistInst, crateStandaloneDist],
  });
  const partyRet = resolveCrateParty({
    partyType: 'RETAILER',
    partyId: crateRetailer.id,
    retailers: [crateRetailer],
    users: [crateCfsUser, crateDistUser],
    distributors: [crateDistInst, crateStandaloneDist],
  });

  // Step 1: Issue 15 crates from DP A to CFS (initial bal 5 -> 20; DP A 100 -> 85)
  const crossIssue = buildCrateMovementResult({
    tenantId: 't1',
    holderType: 'COMMISSION_AGENT',
    holderId: crateCfsUser.id,
    holderName: crateCfsUser.name,
    currentBalance: crateCfsUser.crate_custody_balance || 0,
    movementType: 'ISSUED',
    quantity: 15,
    dispatchPointId: dpA.id,
    dispatchPointCode: dpA.code,
    movementKey: 'cross_dp_issue_1',
    actorUserId: 'usr_billing_1',
    actorName: 'Billing Executive',
    nowIso: '2026-12-18T11:00:00.000Z',
    referenceDoc: 'SHEET-101',
  });
  const dpAAfterIssue = applyDispatchPointCrateDelta(dpA, crossIssue.dispatchPointAvailableDelta).updatedDispatchPoint;

  // Step 2: Return 8 empties at DP B (party 20 -> 12; DP B 60 -> 68)
  const crossReturn = buildCrateMovementResult({
    tenantId: 't1',
    holderType: 'COMMISSION_AGENT',
    holderId: crateCfsUser.id,
    holderName: crateCfsUser.name,
    currentBalance: crossIssue.newPartyBalance,
    movementType: 'RETURNED',
    quantity: 8,
    dispatchPointId: dpB.id,
    dispatchPointCode: dpB.code,
    movementKey: 'cross_dp_return_1',
    actorUserId: 'usr_disp_2',
    actorName: 'Dispatcher KNP',
    nowIso: '2026-12-18T14:00:00.000Z',
    referenceDoc: 'SHEET-102',
  });
  const dpBAfterReturn = applyDispatchPointCrateDelta(dpB, crossReturn.dispatchPointAvailableDelta).updatedDispatchPoint;

  // Step 3: AUDIT_ADJUSTMENT settle balance from 12 -> 0 with 2 physical empties gated into DP B (DP B 68 -> 70)
  const auditClose = buildCrateMovementResult({
    tenantId: 't1',
    holderType: 'COMMISSION_AGENT',
    holderId: crateCfsUser.id,
    holderName: crateCfsUser.name,
    currentBalance: crossReturn.newPartyBalance,
    movementType: 'AUDIT_ADJUSTMENT',
    adjustedBalance: 0,
    returnToDepotCrates: 2,
    dispatchPointId: dpB.id,
    dispatchPointCode: dpB.code,
    movementKey: 'cross_dp_audit_1',
    actorUserId: 'usr_billing_1',
    actorName: 'Billing Executive',
    nowIso: '2026-12-18T16:00:00.000Z',
    referenceDoc: 'AUDIT-2026-99',
    notes: 'Account closure physical verification',
  });
  const dpBAfterAudit = applyDispatchPointCrateDelta(
    dpBAfterReturn,
    auditClose.dispatchPointAvailableDelta
  ).updatedDispatchPoint;

  assert(
    'P2: Per-DP Crate Pool Normalization, Cross-Depot Returns (DP A -> DP B) & AUDIT_ADJUSTMENT Settlement to 0',
    dpUnconfigured.total_crates === 0 &&
      dpUnconfigured.available_crates === 0 &&
      dpA.total_crates === 120 &&
      dpA.available_crates === 100 &&
      partyCfs?.kind === 'USER' &&
      partyDist?.kind === 'DISTRIBUTOR_INSTITUTION' &&
      partyRet?.kind === 'RETAILER' &&
      crossIssue.newPartyBalance === 20 &&
      dpAAfterIssue.available_crates === 85 &&
      crossIssue.ledgerEntry.id === 'ral_iss_cross_dp_issue_1' &&
      crossReturn.newPartyBalance === 12 &&
      dpBAfterReturn.available_crates === 68 &&
      crossReturn.ledgerEntry.id === 'ral_ret_cross_dp_return_1' &&
      crossReturn.ledgerEntry.dispatch_point_id === 'dp_b' &&
      auditClose.newPartyBalance === 0 &&
      dpBAfterAudit.available_crates === 70 &&
      auditClose.ledgerEntry.movement_type === 'AUDIT_ADJUSTMENT' &&
      auditClose.ledgerEntry.id === 'ral_adj_cross_dp_audit_1' &&
      getCanonicalFirestoreDocId('returnable_asset_ledger', auditClose.ledgerEntry.id, auditClose.ledgerEntry) ===
        'ral_adj_cross_dp_audit_1',
    `dpA=${dpAAfterIssue.available_crates}, dpB=${dpBAfterAudit.available_crates}, auditBal=${auditClose.newPartyBalance}`
  );

  // ============================================================================
  // SCENARIO Q: HISTORICAL CONSOLIDATED DISPATCH SHEET & TIMESTAMP HYDRATION
  // ============================================================================
  const nov18MorningUtc = Date.parse('2026-11-18T06:30:00.000Z'); // 2026-11-18 12:00 IST
  const tsPlain = { seconds: Math.floor(nov18MorningUtc / 1000), nanoseconds: 0 };
  const tsAdmin = { _seconds: Math.floor(nov18MorningUtc / 1000), _nanoseconds: 0 };
  const tsObj = { toDate: () => new Date(nov18MorningUtc) };

  const hydratedOrderQ = normalizeFirestoreOrder('ord_q_ts', {
    id: 'ord_q_ts',
    tenant_id: 't1',
    order_number: 'ORD-Q-TS',
    channel: 'GT',
    company_id: 'comp_a',
    retailer_id: 'ret_q1',
    retailer_name_raw: 'Timestamp Hydrated Store',
    beat_name: 'Beat Q',
    order_date: tsPlain as any,
    created_at: tsAdmin as any,
    dispatch_date: tsObj as any,
    dispatched_at: tsPlain as any,
    delivered_at: tsObj as any,
    status: 'DELIVERED',
    fulfillment_source: 'PRINCIPAL_PO',
    total_amount: 2400,
    tax_amount: 0,
    has_below_cost_lines: false,
    lines: [
      {
        id: 'lq1',
        tenant_id: 't1',
        order_id: 'ord_q_ts',
        sku_id: 'sku_a1',
        sku_name: 'Milk Powder 1L',
        company_id: 'comp_a',
        quantity: 0,
        issued_qty: 12,
        unit_price: 200,
        landing_price: 160,
        total: 2400,
        is_below_cost: false,
        expected_claim_total: 0,
      },
    ],
  });

  const hydratedLedgerQ = normalizeFirestoreStockLedgerEntry('sl_q_1', {
    id: 'sl_q_1',
    tenant_id: 't1',
    company_id: 'comp_a',
    sku_id: 'sku_a1',
    sku_name: 'Milk Powder 1L',
    entry_type: 'DISPATCH_OUT',
    quantity: -10,
    linked_order_id: 'ord_q_ledger',
    timestamp: tsPlain as any,
    ack_status: 'ACKED',
    ack_timestamp: tsObj as any,
    created_by: 'Dispatcher',
    notes: 'Loaded',
  });

  const hydratedAllocQ = normalizeDispatchAllocation('da_q_1', {
    id: 'da_q_1',
    tenant_id: 't1',
    order_id: 'ord_q_alloc',
    order_number: 'ORD-Q-ALLOC',
    retailer_id: 'ret_q2',
    retailer_name: 'Alloc History Mart',
    dispatch_point_id: 'dp_a',
    dispatch_date: tsObj as any,
    status: 'DISPATCHED',
    dispatched_at: tsPlain as any,
    lines: [],
    updated_at: tsAdmin as any,
  } as any);

  assert(
    'Q1: Hardened IST Date Parsing & Firestore Timestamp Hydration Return Empty For Invalid Input & Parse Timestamps/DD-MM-YYYY',
    /^\d{4}-\d{2}-\d{2}$/.test(getISTDateString()) &&
      getISTDateString(null) === '' &&
      getISTDateString(undefined) === '' &&
      getISTDateString('') === '' &&
      getISTDateString('not-a-date') === '' &&
      getISTDateString(tsPlain) === '2026-11-18' &&
      getISTDateString(tsAdmin) === '2026-11-18' &&
      getISTDateString(tsObj) === '2026-11-18' &&
      getISTDateString('18-11-2026') === '2026-11-18' &&
      getISTDateString('18/11/2026') === '2026-11-18' &&
      Boolean(normalizeTimestampToISO(tsPlain)) &&
      hydratedOrderQ.dispatch_date === '2026-11-18' &&
      getISTDateString(hydratedOrderQ.dispatched_at) === '2026-11-18' &&
      getISTDateString(hydratedLedgerQ.timestamp) === '2026-11-18' &&
      hydratedAllocQ.dispatch_date === '2026-11-18',
    `hydratedOrderQ=${JSON.stringify({ dd: hydratedOrderQ.dispatch_date, da: hydratedOrderQ.dispatched_at })}`
  );

  // Q2: Historical Reconstruction for Yesterday (2026-11-18, todayIST=2026-11-20)
  const ordQDispatchedOnPastDate: Order = {
    ...hydratedOrderQ,
    id: 'ord_q_disp_past',
    order_number: 'ORD-Q-DISP',
    status: 'DISPATCHED',
    dispatch_date: '2026-11-19', // scheduled D+1, actually dispatched D-2
    dispatched_at: '2026-11-18T11:00:00Z',
    delivered_at: null,
  };
  const ordQDeliveredOnPastDate: Order = {
    ...hydratedOrderQ,
    id: 'ord_q_deliv_past',
    order_number: 'ORD-Q-DELIV',
    status: 'delivered' as any,
    dispatch_date: '2026-11-17',
    dispatched_at: '2026-11-17T14:00:00Z',
    delivered_at: '2026-11-18T15:00:00Z',
  };
  const ordQPoGenUnconfirmedPast: Order = {
    ...hydratedOrderQ,
    id: 'ord_q_pogen',
    order_number: 'ORD-Q-POGEN',
    status: 'PO_GENERATED',
    confirmed_at: null,
    dispatch_date: null,
    dispatched_at: null,
    delivered_at: null,
    order_date: '2026-11-18T05:00:00Z',
    created_at: '2026-11-18T05:00:00Z',
  };
  const ordQViaAlloc: Order = {
    ...hydratedOrderQ,
    id: 'ord_q_alloc',
    order_number: 'ORD-Q-ALLOC',
    status: 'DISPATCHED',
    dispatch_date: '2026-11-19',
    dispatched_at: null,
    delivered_at: null,
    confirmed_at: '2026-11-17T08:00:00Z',
    order_date: '2026-11-17T08:00:00Z',
  };
  const ordQViaLedger: Order = {
    ...hydratedOrderQ,
    id: 'ord_q_ledger',
    order_number: 'ORD-Q-LEDGER',
    status: 'DISPATCHED',
    dispatch_date: '2026-11-19',
    dispatched_at: null,
    delivered_at: null,
    confirmed_at: '2026-11-17T08:00:00Z',
    order_date: '2026-11-17T08:00:00Z',
  };
  const ordQCancelledPast: Order = {
    ...hydratedOrderQ,
    id: 'ord_q_cancelled',
    order_number: 'ORD-Q-CANC',
    status: 'CANCELLED',
    dispatch_date: '2026-11-18',
    order_date: '2026-11-18T06:00:00Z',
  };

  const pastConsolidatedQ = getConsolidatedDispatchOrdersForDate({
    orders: [
      ordQDispatchedOnPastDate,
      ordQDeliveredOnPastDate,
      ordQPoGenUnconfirmedPast,
      ordQViaAlloc,
      ordQViaLedger,
      ordQCancelledPast,
    ],
    targetDate: '2026-11-18',
    includeAlreadyDispatched: true,
    dispatchAllocations: [hydratedAllocQ],
    stockLedger: [hydratedLedgerQ],
    todayIST: '2026-11-20',
  });

  const matrixWithIssuedQtyQ = buildDispatchSkuPartyMatrix(
    [ordQDispatchedOnPastDate],
    'dp_a',
    [compK],
    [skuK],
    [],
    [dpK]
  );

  assert(
    'Q2: Past Date Dispatch Sheet Reconstructs Event-Matched, Pre-Dispatch PO_GENERATED, Allocation/Ledger Orders & Issued Qty Matrix',
    pastConsolidatedQ.isPastDate === true &&
      pastConsolidatedQ.manifestOrders.map((o) => o.id).sort().join(',') ===
        'ord_q_alloc,ord_q_deliv_past,ord_q_disp_past,ord_q_ledger,ord_q_pogen' &&
      !pastConsolidatedQ.manifestOrders.some((o) => o.id === 'ord_q_cancelled') &&
      matrixWithIssuedQtyQ.grandTotalQuantity === 12,
    `manifest=${pastConsolidatedQ.manifestOrders.map((o) => o.id).join(',')}, matrixQty=${matrixWithIssuedQtyQ.grandTotalQuantity}`
  );

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`\n========================================`);
  console.log(`DISPATCH ROUTING & LOCKOUT TEST RESULTS: ${passedCount}/${results.length} PASSED`);
  console.log(`========================================`);
  results.forEach((r, idx) => {
    console.log(`${idx + 1}. [${r.passed ? 'PASS' : 'FAIL'}] ${r.test}: ${r.message}`);
  });
  console.log(`========================================\n`);

  return {
    allPassed: passedCount === results.length,
    passedCount,
    totalCount: results.length,
    results,
  };
}

if (typeof process !== 'undefined' && process.argv && process.argv[1]?.includes('dispatchRouting.test')) {
  const res = runDispatchRoutingTestSuite();
  if (!res.allPassed) process.exit(1);
  process.exit(0);
}
