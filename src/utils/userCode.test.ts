import assert from 'node:assert/strict';
import {
  normalizeUserCode,
  generateNextUserCode,
  resolveDisplayUserCode,
  backfillMissingUserCodes,
} from './userCode';
import type { User } from '../types';

// 1. Strip doubled/repeated prefixes and enforce canonical single prefix
assert.equal(normalizeUserCode('BE-BE-001', 'BILLING'), 'BE-001');
assert.equal(normalizeUserCode('ADM-ADM-001', 'ADMIN'), 'ADM-001');
assert.equal(normalizeUserCode('SR-SR-SR-002', 'SALES_EXECUTIVE'), 'SR-002');
assert.equal(normalizeUserCode('cfs-001', 'COMMISSION_AGENT'), 'CFS-001');
assert.equal(normalizeUserCode('BE003', 'BILLING'), 'BE-003');
assert.equal(normalizeUserCode('usr_1787775362294', 'BILLING'), '');

// 2. Sequential single-prefix generation
const existingUsers: Pick<User, 'id' | 'role' | 'user_code'>[] = [
  { id: 'usr_1', role: 'ADMIN', user_code: 'ADM-001' },
  { id: 'usr_2', role: 'BILLING', user_code: 'BE-BE-001' },
  { id: 'usr_3', role: 'SALES_EXECUTIVE', user_code: 'SR-001' },
  { id: 'usr_4', role: 'SALES_EXECUTIVE', user_code: 'SR-002' },
];
assert.equal(generateNextUserCode('ADMIN', existingUsers), 'ADM-002');
assert.equal(generateNextUserCode('BILLING', existingUsers), 'BE-002');
assert.equal(generateNextUserCode('SALES_EXECUTIVE', existingUsers), 'SR-003');
assert.equal(generateNextUserCode('DISTRIBUTOR', existingUsers), 'DIST-001');
assert.equal(generateNextUserCode('COMMISSION_AGENT', existingUsers), 'CFS-001');

// 3. Display resolution never leaks usr_* or mobile
assert.equal(resolveDisplayUserCode({ user_code: 'BE-BE-001', role: 'BILLING' }), 'BE-001');
assert.equal(resolveDisplayUserCode({ user_code: 'usr_17999', role: 'BILLING' }), '—');

// 4. Deterministic backfill preserves valid codes & fixes missing/doubled ones
const sampleRoster: User[] = [
  {
    id: 'usr_adm_1',
    user_code: 'ADM-ADM-001',
    tenant_id: 't1',
    name: 'Admin User',
    role: 'ADMIN',
    company_scope: [],
    dispatch_point_id: null,
    platform: 'WEB',
  },
  {
    id: 'usr_sr_1',
    user_code: 'SR-001',
    tenant_id: 't1',
    name: 'Rep 1',
    role: 'SALES_EXECUTIVE',
    company_scope: [],
    dispatch_point_id: null,
    platform: 'MOBILE',
  },
  {
    id: 'usr_sr_2',
    tenant_id: 't1',
    name: 'Rep 2',
    role: 'SALES_EXECUTIVE',
    company_scope: [],
    dispatch_point_id: null,
    platform: 'MOBILE',
  },
];

const backfilled = backfillMissingUserCodes(sampleRoster);
assert.equal(backfilled.users[0].user_code, 'ADM-001');
assert.equal(backfilled.users[1].user_code, 'SR-001');
assert.equal(backfilled.users[2].user_code, 'SR-002');
assert.equal(backfilled.changedUsers.length, 2);

console.log('userCode.test.ts: ALL ASSERTIONS PASSED');
