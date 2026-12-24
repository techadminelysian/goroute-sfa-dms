import 'dotenv/config';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  getDocs,
  getDoc,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  writeBatch,
  runTransaction,
} from 'firebase/firestore';
import {
  Tenant,
  TenantSettings,
  Company,
  DispatchPoint,
  SKU,
  Beat,
  Retailer,
  DistributorInstitution,
  Order,
  OrderLine,
  OrderItemSnapshot,
  OrderAmendmentItem,
  OrderInvoicingType,
  OrderStatus,
  StockLedgerEntry,
  ReturnableAssetLedgerEntry,
  StockCorrectionRequest,
  Invoice,
  Claim,
  Payment,
  PaymentAllocation,
  PaymentAuditLogEntry,
  PartyLedgerEntry,
  CreditNoteRequest,
  SalesRepRemittanceEntry,
  User,
  PrinciplePurchaseOrder,
  WorkflowNotification,
  InwardReceipt,
  DispatchAllocation,
  StockTransfer,
  CfsMarginLedgerEntry,
  MarginPayoutMode,
  MarginPayoutRequest,
} from '../src/types';
import { generateStrongPassword, hashPassword } from './authService';
import { getPlatformForRole, sanitizeUserForClient } from '../src/utils/authClient';
export { sanitizeUserForClient };
import {
  normalizeDispatchPoint,
  syncDispatchPointsForUsers,
  resolveOrderPrimaryDispatchPointId,
  resolveDispatchPointIdForCompany,
  UNMAPPED_DISPATCH_POINT_ID,
} from '../src/utils/dispatchRouting';
import {
  findDuplicateOrderForSingleUpsert,
} from '../src/utils/orderIdempotency';
import {
  buildDispatchAllocationFromOrder,
  normalizeDispatchAllocation,
  normalizeInwardReceipt,
  normalizeStockCorrectionRequest,
  normalizeStockTransfer,
} from '../src/utils/dispatcherSync';
import {
  formatAlreadyDeliveredConflictMessage,
  getOrderForwardStatusRank,
} from '../src/utils/dispatchBatching';
import {
  validateDispatchCorrectionAgainstInvoice,
  validateDownwardInwardCorrection,
} from '../src/utils/stockAvailability';
import {
  buildPartyCreditRecords,
  canApproveCreditNoteDiscount,
  canVerifyB2BPayments,
  computeUserAccountSummary,
  computeUserLiveCreditProfile,
  DEFAULT_PARTY_CREDIT_LIMIT,
  doesInvoiceBelongToPartySet,
  evaluatePaymentVerificationMismatch,
  extractPaymentNumberFromText,
  findDuplicatePaymentReference,
  isCreditTrackedUserRole,
  normalizePaymentStatusValue,
  normalizeUserCreditGate,
  PartyCreditProfile,
  reconcileAndDeduplicatePartyLedgerEntries,
  reconcileUnallocatedVerifiedPayments,
  resolveCanonicalPartyIdentityForLedger,
} from '../src/utils/creditLedger';
import {
  calculateInclusiveLineTaxBreakdown,
  computeIssuedQtyBillingSummary,
  recalculateOrderInclusiveTax,
  reconcileOrderAttribution,
  resolveEffectiveOrderSourceRole,
  resolveLineTaxRate,
  resolveMasterInclusivePtr,
  resolveOrderPrePoEditable,
} from '../src/utils/caRoutingLogic';
import {
  applyDispatchPointCrateDelta,
  buildDeterministicOrderCrateLedgerIds,
  buildOrderCrateLedgerEntries,
  resolveOrderCrateHolder,
  upsertReturnableAssetLedgerEntries,
} from '../src/utils/crateCustody';
import {
  canVerifySalesRepRemittance,
  canonicalRemittanceOrderKey,
  computeSalesRepLivePendingRemittance,
  computeSalesRepPerformanceMetrics,
  deduplicateSalesRepRemittanceLedger,
  isSalesRepOrderDispatchedForRemittance,
  resolveDispatchPointDetailsForOrder,
  SalesRepPerformanceMetrics,
} from '../src/utils/salesRepMetrics';
import {
  buildCfsMarginAccrualEntry,
  buildCfsMarginPayoutDebitEntry,
  canApproveMarginPayout,
  canDisburseMarginPayout,
  canInitiateMarginPayout,
  computeCfsMarginSummary,
  deduplicateCfsMarginLedger,
  getCanonicalCfsMarginAccrualId,
  normalizeCfsMarginLedgerEntry,
  normalizeCfsPayoutCycle,
  normalizeMarginPayoutMode,
  normalizeMarginPayoutRequest,
  reconcileAndDeduplicateCfsMarginLedger,
  resolveCfsPayoutCycle,
  resolveCfsUserForInvoice,
  round2Margin,
  syncCfsMarginLedgerWithInvoices,
} from '../src/utils/cfsMarginLedger';
import {
  ensureFullISO,
  formatCleanPaymentDescription,
} from '../src/utils/dateFormat';
import {
  backfillMissingUserCodes,
  generateNextUserCode,
  normalizeUserCode,
} from '../src/utils/userCode';

export function resolveServerPartyName(
  partyId?: string | null,
  existingName?: string | null,
  users: User[] = inMemoryDb.users,
  distributors: DistributorInstitution[] = inMemoryDb.distributors,
  retailers: Retailer[] = inMemoryDb.retailers
): string {
  const clean = typeof existingName === 'string' ? existingName.trim() : '';
  if (clean) return clean;
  if (!partyId) return '';
  const u = (users || []).find((x) => x.id === partyId || x.firestore_doc_id === partyId);
  if (u?.name) return u.name;
  const d = (distributors || []).find((x) => x.id === partyId);
  if (d?.name) return d.name;
  const r = (retailers || []).find((x) => x.id === partyId);
  if (r?.name) return r.name;
  return '';
}

export function normalizeServerPayment(
  docId: string,
  raw: any,
  users: User[] = inMemoryDb.users,
  distributors: DistributorInstitution[] = inMemoryDb.distributors,
  retailers: Retailer[] = inMemoryDb.retailers
): Payment {
  const p = (raw || {}) as Payment;
  const isRemit = p.payment_purpose === 'SALES_REP_REMITTANCE';
  const resolvedPartyId =
    p.retailer_id ??
    (isRemit ? p.remitted_by_user_id || p.collector_id || p.party_id || null : p.party_id ?? null);
  const resolvedName = resolveServerPartyName(
    resolvedPartyId || p.remitted_by_user_id || p.collector_id,
    p.retailer_name || p.remitted_by_name,
    users,
    distributors,
    retailers
  );
  const rawMode = String(p.payment_mode || 'CASH').toUpperCase();
  const normalizedMode = (rawMode === 'NEFT' ? 'NEFT_RTGS' : rawMode) as Payment['payment_mode'];
  const amountVal = Number(p.amount) || 0;
  const submittedAmount = Number(p.submitted_amount ?? amountVal) || 0;
  const verifiedAmount =
    p.verified_amount !== undefined && p.verified_amount !== null ? Number(p.verified_amount) : null;
  const variance =
    p.amount_variance !== undefined && p.amount_variance !== null
      ? Number(p.amount_variance)
      : verifiedAmount !== null
        ? Math.round((verifiedAmount - submittedAmount) * 100) / 100
        : null;
  return {
    ...p,
    id: p.id || docId,
    tenant_id: p.tenant_id || 'tenant_ms_enterprises',
    retailer_id: resolvedPartyId,
    retailer_name: resolvedName || p.retailer_name || '',
    collector_id: p.collector_id ?? (isRemit ? p.remitted_by_user_id || p.retailer_id || null : null),
    matched_invoice_id: p.matched_invoice_id ?? null,
    payment_mode: normalizedMode,
    bank_name: normalizedMode === 'CASH' ? null : (p.bank_name ?? null),
    reference_number: p.reference_number || p.utr_number || '',
    linked_order_ids: Array.isArray(p.linked_order_ids) ? p.linked_order_ids : undefined,
    amount: amountVal,
    submitted_amount: submittedAmount,
    verified_amount: verifiedAmount,
    amount_variance: variance,
    mismatch_reason: p.mismatch_reason ?? null,
    verification_note: p.verification_note ?? null,
    discrepancy_status: p.discrepancy_status ?? null,
    submitted_by_user_id: p.submitted_by_user_id ?? null,
    short_receipt_requested_by_user_id: p.short_receipt_requested_by_user_id ?? null,
    short_receipt_requested_by_name: p.short_receipt_requested_by_name ?? null,
    short_receipt_requested_at: p.short_receipt_requested_at ?? null,
    verification_audit_log: Array.isArray(p.verification_audit_log) ? p.verification_audit_log : [],
    status: normalizePaymentStatusValue((p as any).status),
  };
}

const userCredentialsMap = new Map<string, { password_hash: string; salt: string }>();

function cacheUserCredentials(
  docId: string | undefined,
  userId: string | undefined,
  hash: string | undefined,
  salt: string | undefined
): void {
  if (!hash || !salt) return;
  const creds = { password_hash: hash, salt };
  if (docId) userCredentialsMap.set(docId, creds);
  if (userId) userCredentialsMap.set(userId, creds);
}

export async function saveDbUserCredentials(
  docId: string,
  userId: string | undefined,
  hash: string,
  salt: string
): Promise<boolean> {
  const canonicalId = docId || userId || '';
  if (!canonicalId || !hash || !salt) return false;
  cacheUserCredentials(canonicalId, userId, hash, salt);
  const db = getFirestoreDb();
  if (!db) return true;
  try {
    const credRef = doc(db, 'user_credentials', canonicalId);
    const userRef = doc(db, 'users', canonicalId);
    const batch = writeBatch(db);
    batch.set(
      credRef,
      {
        password_hash: hash,
        salt,
        updated_at: new Date().toISOString(),
      },
      { merge: true }
    );
    batch.update(userRef, {
      password_hash: deleteField(),
      salt: deleteField(),
    });
    await batch.commit();
  } catch {
    // Fallback when users/{canonicalId} document does not exist yet
    try {
      await setDoc(
        doc(db, 'user_credentials', canonicalId),
        {
          password_hash: hash,
          salt,
          updated_at: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      console.error('[DATABASE] Firestore save user_credentials error:', err);
      return false;
    }
    try {
      await updateDoc(doc(db, 'users', canonicalId), {
        password_hash: deleteField(),
        salt: deleteField(),
      });
    } catch {
      // Legacy credential fields may not exist or users doc may be newly created
    }
  }
  return true;
}

export async function getDbUserCredentialsLive(
  user: User | null | undefined
): Promise<{ password_hash: string; salt: string } | null> {
  if (!user) return null;
  const docId = user.firestore_doc_id || user.id;
  const cached =
    (docId ? userCredentialsMap.get(docId) : undefined) ||
    (user.id ? userCredentialsMap.get(user.id) : undefined);

  const db = getFirestoreDb();

  // Check dedicated server-only user_credentials collection when not yet cached
  if (!cached && db && docId) {
    try {
      const credSnap = await getDoc(doc(db, 'user_credentials', docId));
      if (credSnap.exists()) {
        const data = credSnap.data() as { password_hash?: string; salt?: string };
        if (data.password_hash && data.salt) {
          cacheUserCredentials(docId, user.id, data.password_hash, data.salt);
          return { password_hash: data.password_hash, salt: data.salt };
        }
      }
    } catch (err) {
      console.warn('[DATABASE] user_credentials lookup warning:', err);
    }
  }

  if (cached) return cached;

  // Backward-compatible fallback for legacy users/{docId} records: auto-migrate & strip
  if (db && docId) {
    try {
      const userSnap = await getDoc(doc(db, 'users', docId));
      if (userSnap.exists()) {
        const data = userSnap.data() as { password_hash?: string; salt?: string };
        if (data.password_hash && data.salt) {
          cacheUserCredentials(docId, user.id, data.password_hash, data.salt);
          saveDbUserCredentials(docId, user.id, data.password_hash, data.salt).catch((err) =>
            console.warn('[DATABASE] Legacy credential auto-migration warning:', err)
          );
          return { password_hash: data.password_hash, salt: data.salt };
        }
      }
    } catch (err) {
      console.warn('[DATABASE] Legacy user credentials fallback warning:', err);
    }
  }

  return null;
}

export function normalizeServerUser(docId: string, raw: any): User {
  const u = (raw || {}) as User;
  if (u.password_hash && u.salt) {
    cacheUserCredentials(docId, u.id || docId, u.password_hash, u.salt);
  }
  const creditTracked = isCreditTrackedUserRole(u.role);
  const normalizedCode = normalizeUserCode(u.user_code, u.role);
  return sanitizeUserForClient({
    ...u,
    id: u.id || docId,
    user_code: normalizedCode || undefined,
    firestore_doc_id: docId,
    platform: getPlatformForRole(u.role),
    company_scope: Array.isArray(u.company_scope) ? u.company_scope : [],
    can_manage_tenant_settings: u.can_manage_tenant_settings === true ? true : undefined,
    can_access_onboarding: u.can_access_onboarding === true ? true : undefined,
    is_platform_admin: u.is_platform_admin === true ? true : undefined,
    credit_limit:
      creditTracked && u.credit_limit !== undefined && u.credit_limit !== null
        ? Number(u.credit_limit)
        : undefined,
    current_outstanding:
      creditTracked && u.current_outstanding !== undefined && u.current_outstanding !== null
        ? Number(u.current_outstanding)
        : undefined,
    utilized_credit:
      creditTracked && u.utilized_credit !== undefined && u.utilized_credit !== null
        ? Number(u.utilized_credit)
        : undefined,
    available_credit:
      creditTracked && u.available_credit !== undefined && u.available_credit !== null
        ? Number(u.available_credit)
        : undefined,
    remaining_credit:
      creditTracked && u.remaining_credit !== undefined && u.remaining_credit !== null
        ? Number(u.remaining_credit)
        : undefined,
    fund_shortage:
      creditTracked && u.fund_shortage !== undefined && u.fund_shortage !== null
        ? Number(u.fund_shortage)
        : undefined,
    credit_gate_enabled: normalizeUserCreditGate(u.role, u.credit_gate_enabled),
    distributor_id: u.distributor_id ?? null,
    monthly_sales_target:
      u.monthly_sales_target !== undefined && u.monthly_sales_target !== null
        ? Number(u.monthly_sales_target)
        : undefined,
    target_month: u.target_month ?? null,
    pending_remittance:
      u.pending_remittance !== undefined && u.pending_remittance !== null
        ? Number(u.pending_remittance)
        : undefined,
    cfs_margin_rate_percent:
      u.role === 'COMMISSION_AGENT' && u.cfs_margin_rate_percent !== undefined && u.cfs_margin_rate_percent !== null
        ? Number(u.cfs_margin_rate_percent)
        : undefined,
    cfs_company_margin_rates:
      u.role === 'COMMISSION_AGENT' && u.cfs_company_margin_rates && typeof u.cfs_company_margin_rates === 'object'
        ? u.cfs_company_margin_rates
        : undefined,
    cfs_payout_cycle:
      u.role === 'COMMISSION_AGENT'
        ? normalizeCfsPayoutCycle(u.cfs_payout_cycle)
        : undefined,
    crate_custody_balance:
      u.crate_custody_balance !== undefined && u.crate_custody_balance !== null
        ? Number(u.crate_custody_balance)
        : undefined,
    last_crate_issue_date: u.last_crate_issue_date ?? null,
    last_crate_return_date: u.last_crate_return_date ?? null,
  });
}

export interface DatabaseSchema {
  tenants: Tenant[];
  tenantSettings: Record<string, TenantSettings>;
  companies: Company[];
  dispatchPoints: DispatchPoint[];
  skus: SKU[];
  beats: Beat[];
  retailers: Retailer[];
  distributors: DistributorInstitution[];
  orders: Order[];
  purchaseOrders: PrinciplePurchaseOrder[];
  workflowNotifications: WorkflowNotification[];
  inwardReceipts: InwardReceipt[];
  dispatchAllocations: DispatchAllocation[];
  stockTransfers: StockTransfer[];
  stockLedger: StockLedgerEntry[];
  returnableAssetLedger?: ReturnableAssetLedgerEntry[];
  stockCorrectionRequests: StockCorrectionRequest[];
  invoices: Invoice[];
  claims: Claim[];
  payments: Payment[];
  partyLedger: PartyLedgerEntry[];
  cfsMarginLedger: CfsMarginLedgerEntry[];
  marginPayoutRequests: MarginPayoutRequest[];
  creditNoteRequests: CreditNoteRequest[];
  salesRepRemittanceLedger: SalesRepRemittanceEntry[];
  users: User[];
  metadata: {
    lastSeededAt: string;
    version: number;
    totalRecords: number;
  };
}

interface ServerFirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  databaseId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

function resolveFirebaseConfigFromEnv(): {
  config: ServerFirebaseConfig;
  missingVars: string[];
} {
  const apiKey = process.env.FIREBASE_API_KEY?.trim() || process.env.VITE_FIREBASE_API_KEY?.trim() || '';
  const authDomain = process.env.FIREBASE_AUTH_DOMAIN?.trim() || process.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || '';
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim() || '';
  const databaseId = process.env.FIREBASE_DATABASE_ID?.trim() || process.env.VITE_FIREBASE_DATABASE_ID?.trim() || '';
  const storageBucket = process.env.FIREBASE_STORAGE_BUCKET?.trim() || process.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || '';
  const messagingSenderId = process.env.FIREBASE_MESSAGING_SENDER_ID?.trim() || process.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '';
  const appId = process.env.FIREBASE_APP_ID?.trim() || process.env.VITE_FIREBASE_APP_ID?.trim() || '';

  const missingVars: string[] = [];
  if (!apiKey) missingVars.push('FIREBASE_API_KEY (or VITE_FIREBASE_API_KEY)');
  if (!authDomain) missingVars.push('FIREBASE_AUTH_DOMAIN (or VITE_FIREBASE_AUTH_DOMAIN)');
  if (!projectId) missingVars.push('FIREBASE_PROJECT_ID (or VITE_FIREBASE_PROJECT_ID)');
  if (!appId) missingVars.push('FIREBASE_APP_ID (or VITE_FIREBASE_APP_ID)');

  return {
    config: {
      apiKey,
      authDomain,
      projectId,
      databaseId,
      storageBucket,
      messagingSenderId,
      appId,
    },
    missingVars,
  };
}

let firestoreInstance: ReturnType<typeof getFirestore> | null = null;
let firestoreMode: 'CLIENT_SDK' | 'MEMORY' = 'MEMORY';
let hasLoggedMissingFirebaseEnv = false;
let activeFirestoreDatabaseLabel = '(default)';

export function getFirestoreMode(): 'CLIENT_SDK' | 'MEMORY' {
  return firestoreMode;
}

export function getFirestoreDb() {
  if (firestoreInstance) return firestoreInstance;
  const { config, missingVars } = resolveFirebaseConfigFromEnv();

  if (missingVars.length > 0) {
    if (!hasLoggedMissingFirebaseEnv) {
      hasLoggedMissingFirebaseEnv = true;
      console.error(
        `[DATABASE] Missing required Firebase environment variables: ${missingVars.join(', ')}. Firestore is disabled until configured.`
      );
    }
    firestoreMode = 'MEMORY';
    return null;
  }

  try {
    const appConfig = {
      apiKey: config.apiKey,
      authDomain: config.authDomain,
      projectId: config.projectId,
      ...(config.storageBucket ? { storageBucket: config.storageBucket } : {}),
      ...(config.messagingSenderId ? { messagingSenderId: config.messagingSenderId } : {}),
      appId: config.appId,
    };
    const app = getApps().length > 0 ? getApp() : initializeApp(appConfig);
    const targetDatabaseId =
      config.databaseId && config.databaseId !== '(default)' ? config.databaseId : undefined;
    activeFirestoreDatabaseLabel = targetDatabaseId || '(default)';
    firestoreInstance = targetDatabaseId ? getFirestore(app, targetDatabaseId) : getFirestore(app);
    firestoreMode = 'CLIENT_SDK';
    return firestoreInstance;
  } catch (err) {
    console.error("[DATABASE] Failed to initialize Firestore on server:", err);
    firestoreMode = 'MEMORY';
    return null;
  }
}

export type SequentialDocType = 'INV' | 'CN' | 'ORD' | 'PAY';

const inMemoryDocCounters = new Map<string, number>();

/**
 * Returns the 4-digit Indian fiscal year code (e.g., Apr 2026–Mar 2027 => "2627") in IST.
 */
export function getIndianFiscalYearCode(date: Date = new Date()): string {
  const istParts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const year = Number(istParts.find((p) => p.type === 'year')?.value) || date.getUTCFullYear();
  const month = Number(istParts.find((p) => p.type === 'month')?.value) || date.getUTCMonth() + 1;
  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  return `${String(startYear).slice(-2)}${String(endYear).slice(-2)}`;
}

export function isLegacyRandomDocNumber(value: string | null | undefined, docType: SequentialDocType): boolean {
  const clean = String(value || '').trim();
  if (!clean) return true;
  if (docType === 'INV') return /^INV-(GST|CASH)-\d{3,6}$/i.test(clean);
  if (docType === 'CN') return /^CN-(\d{4}-\d{3,6}|\d{5,6})$/i.test(clean);
  if (docType === 'ORD') return /^ORD-(DIR-\d{4,6}|\d{4}-\d{3,6})$/i.test(clean);
  if (docType === 'PAY') return /^PAY-\d{4,6}$/i.test(clean);
  return false;
}

/**
 * Allocates a sequential per-tenant, per-Indian-fiscal-year document number
 * backed by a Firestore Client SDK transaction on tenant_counters/{tenantId}_{fy}_{docType}
 * with a sequential in-memory fallback.
 */
export async function nextSequentialDocNumber(params: {
  tenantId: string;
  docType: SequentialDocType;
  date?: Date;
}): Promise<string> {
  const safeTenantId = String(params.tenantId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!safeTenantId) {
    throw new Error('tenantId is required to generate a sequential document number.');
  }
  const fy = getIndianFiscalYearCode(params.date || new Date());
  const counterKey = `${safeTenantId}_${fy}_${params.docType}`;
  const db = getFirestoreDb();
  let nextSeq: number;

  if (db) {
    const counterRef = doc(db, 'tenant_counters', counterKey);
    try {
      nextSeq = await runTransaction(db, async (tx) => {
        const snap = await tx.get(counterRef);
        const current = snap.exists() ? Math.max(0, Number(snap.data()?.seq) || 0) : 0;
        const memCurrent = inMemoryDocCounters.get(counterKey) || 0;
        const computed = Math.max(current, memCurrent) + 1;
        tx.set(
          counterRef,
          {
            tenant_id: params.tenantId,
            fy,
            doc_type: params.docType,
            seq: computed,
            updated_at: new Date().toISOString(),
          },
          { merge: true }
        );
        return computed;
      });
      inMemoryDocCounters.set(counterKey, nextSeq);
    } catch (err) {
      console.warn(`[COUNTERS] Falling back to in-memory sequence for ${counterKey}:`, err);
      nextSeq = (inMemoryDocCounters.get(counterKey) || 0) + 1;
      inMemoryDocCounters.set(counterKey, nextSeq);
    }
  } else {
    nextSeq = (inMemoryDocCounters.get(counterKey) || 0) + 1;
    inMemoryDocCounters.set(counterKey, nextSeq);
  }

  return `${params.docType}-${fy}-${String(nextSeq).padStart(4, '0')}`;
}

function createEmptyDatabase(): DatabaseSchema {
  return {
    tenants: [],
    tenantSettings: {},
    companies: [],
    dispatchPoints: [],
    skus: [],
    beats: [],
    retailers: [],
    distributors: [],
    orders: [],
    purchaseOrders: [],
    workflowNotifications: [],
    inwardReceipts: [],
    dispatchAllocations: [],
    stockTransfers: [],
    stockLedger: [],
    returnableAssetLedger: [],
    stockCorrectionRequests: [],
    invoices: [],
    claims: [],
    payments: [],
    partyLedger: [],
    cfsMarginLedger: [],
    marginPayoutRequests: [],
    creditNoteRequests: [],
    salesRepRemittanceLedger: [],
    users: [],
    metadata: {
      lastSeededAt: new Date().toISOString(),
      version: 2,
      totalRecords: 0
    }
  };
}

// In-memory cache holding real-time Cloud Firestore state for high-performance server lookups
let inMemoryDb: DatabaseSchema = createEmptyDatabase();
let isInitialized = false;

/**
 * Recursively strips `undefined` properties from objects and array items
 * because Cloud Firestore rejects any `undefined` field values on writes.
 */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const cleaned: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (v !== undefined) {
        cleaned[k] = stripUndefined(v);
      }
    }
    return cleaned as T;
  }
  return value;
}

/**
 * Normalizes an order from Firestore for server cache consistency.
 */
function normalizeServerOrder(
  docId: string,
  raw: any,
  users: User[] = [],
  distributors: DistributorInstitution[] = []
): Order {
  const tenantId = raw.tenant_id || 'tenant_ms_enterprises';
  const orderId = raw.id || docId;
  const orderNumber = raw.order_number || docId;

  const rawLines =
    Array.isArray(raw.lines) && raw.lines.length > 0
      ? raw.lines
      : Array.isArray(raw.items) && raw.items.length > 0
        ? raw.items
        : [];

  const lines = rawLines.map((it: any, idx: number) => {
    const qty = Number(it.quantity) || 0;
    const unitPrice = Number(it.unit_price) || 0;
    const verifiedQty = it.verified_quantity != null ? Number(it.verified_quantity) : qty;
    const lineTotal =
      it.total != null && !Number.isNaN(Number(it.total))
        ? Math.round(Math.max(0, Number(it.total)) * 100) / 100
        : Math.round(Math.max(0, qty * unitPrice) * 100) / 100;
    const resolvedRate = resolveLineTaxRate(it);
    const breakdown = resolvedRate !== null ? calculateInclusiveLineTaxBreakdown(lineTotal, resolvedRate) : null;
    const lineTax =
      it.gst_amount != null || it.tax_amount != null
        ? Math.round(Math.max(0, Number(it.gst_amount ?? it.tax_amount) || 0) * 100) / 100
        : breakdown?.gstAmount;
    const lineTaxable =
      it.taxable_subtotal != null && !Number.isNaN(Number(it.taxable_subtotal))
        ? Math.round(Math.max(0, Number(it.taxable_subtotal)) * 100) / 100
        : lineTax !== undefined
          ? Math.round(Math.max(0, lineTotal - lineTax) * 100) / 100
          : breakdown?.taxableSubtotal;

    const orderedQty = it.ordered_qty != null ? Number(it.ordered_qty) : qty;
    const rawIssued = it.issued_qty ?? it.issued_quantity;
    const issuedQty = rawIssued != null && !Number.isNaN(Number(rawIssued)) ? Math.max(0, Number(rawIssued)) : null;

    return stripUndefined({
      ...it,
      id: it.id || `line_${orderId}_${it.sku_id || idx}`,
      tenant_id: it.tenant_id || tenantId,
      order_id: it.order_id || orderId,
      sku_id: it.sku_id || '',
      sku_name: it.sku_name || '',
      quantity: qty,
      ordered_qty: orderedQty,
      verified_quantity: verifiedQty,
      issued_qty: issuedQty,
      issued_quantity: issuedQty,
      is_amended: Boolean(it.is_amended),
      unit_price: unitPrice,
      landing_price: Number(it.landing_price) || 0,
      total: lineTotal,
      discount_percentage: Number(it.discount_percentage) || 0,
      discount_amount: Number(it.discount_amount) || 0,
      is_below_cost: Boolean(it.is_below_cost),
      expected_claim_total: Number(it.expected_claim_total) || 0,
      company_id: it.company_id || raw.company_id || undefined,
      company_name: it.company_name || undefined,
      tax_rate: resolvedRate ?? undefined,
      gst_percent: it.gst_percent != null && !Number.isNaN(Number(it.gst_percent)) ? Number(it.gst_percent) : (resolvedRate ?? undefined),
      tax_amount: lineTax,
      gst_amount: it.gst_amount != null && !Number.isNaN(Number(it.gst_amount)) ? Number(it.gst_amount) : lineTax,
      taxable_subtotal: lineTaxable,
      is_tax_inclusive: it.is_tax_inclusive !== undefined ? Boolean(it.is_tax_inclusive) : true,
    });
  });

  // Status normalization: Every incoming order that has not been explicitly verified by a BE must enter PENDING_VERIFICATION
  const postVerificationStatuses: OrderStatus[] = [
    'VERIFIED',
    'VERIFIED_BY_BILLING',
    'CONFIRMED',
    'READY_FOR_DISPATCH',
    'PO_GENERATED',
    'PUNCHED_TO_PRINCIPAL',
    'PRINCIPAL_DISPATCHED',
    'APPROVED',
    'DISPATCHED',
    'DELIVERED',
    'INVOICED',
    'VERIFIED_AND_INVOICED',
  ];
  const rawStatus = String(raw.status || '') as OrderStatus;
  let resolvedStatus: OrderStatus = 'PENDING_VERIFICATION';
  const isPostVerificationStatus = postVerificationStatuses.includes(rawStatus);
  const isExplicitlyVerified = isPostVerificationStatus || Boolean(raw.verified_at || raw.verified_by_user_id);

  if (rawStatus === 'CANCELLED') {
    resolvedStatus = 'CANCELLED';
  } else if (isPostVerificationStatus) {
    resolvedStatus = rawStatus;
  } else if (isExplicitlyVerified) {
    resolvedStatus = 'VERIFIED';
  } else {
    resolvedStatus = 'PENDING_VERIFICATION';
  }

  const linesSum = Math.round(lines.reduce((s: number, l: any) => s + (Number(l.total) || 0), 0) * 100) / 100;
  const rawTotal =
    raw.total_amount != null && !Number.isNaN(Number(raw.total_amount))
      ? Number(raw.total_amount)
      : raw.total_payable != null && !Number.isNaN(Number(raw.total_payable))
        ? Number(raw.total_payable)
        : linesSum;
  const resolvedTotal = Math.round(Math.max(0, rawTotal || linesSum) * 100) / 100;
  const linesTaxSum = lines.reduce((s: number, l: any) => s + (Number(l.gst_amount ?? l.tax_amount) || 0), 0);
  const rawTaxVal =
    raw.gst_amount != null && !Number.isNaN(Number(raw.gst_amount))
      ? Number(raw.gst_amount)
      : raw.tax_amount != null && !Number.isNaN(Number(raw.tax_amount))
        ? Number(raw.tax_amount)
        : linesTaxSum;
  const resolvedTaxAmount = Math.round(Math.min(resolvedTotal, Math.max(0, rawTaxVal)) * 100) / 100;
  const rawTaxableVal =
    raw.taxable_subtotal != null && !Number.isNaN(Number(raw.taxable_subtotal))
      ? Number(raw.taxable_subtotal)
      : raw.gross_subtotal != null && !Number.isNaN(Number(raw.gross_subtotal))
        ? Number(raw.gross_subtotal)
        : resolvedTotal - resolvedTaxAmount;
  const resolvedTaxableSubtotal = Math.round(Math.max(0, rawTaxableVal) * 100) / 100;

  const baseOrder = stripUndefined({
    ...raw,
    id: orderId,
    tenant_id: tenantId,
    order_number: orderNumber,
    retailer_name_raw: resolveServerPartyName(
      raw.retailer_id || raw.created_by_user_id,
      raw.retailer_name_raw || raw.retailer_name,
      users,
      distributors,
      []
    ),
    channel: raw.channel || 'GT',
    company_id: raw.company_id || (raw.company_ids && raw.company_ids[0]) || '',
    company_ids: Array.isArray(raw.company_ids) ? raw.company_ids : (raw.company_id ? [raw.company_id] : []),
    retailer_id: raw.retailer_id || null,
    beat_id: raw.beat_id || undefined,
    beat_name: raw.beat_name || '',
    dispatch_point_id: raw.dispatch_point_id || '',
    dispatch_point_name: raw.dispatch_point_name || null,
    billing_executive_id: raw.billing_executive_id || null,
    created_by_user_id: raw.created_by_user_id || raw.user_id || '',
    commission_agent_id: raw.commission_agent_id || null,
    commission_agent_name: raw.commission_agent_name || undefined,
    order_date: raw.order_date || new Date().toISOString(),
    delivery_date: raw.delivery_date || '',
    status: resolvedStatus,
    total_amount: resolvedTotal,
    total_payable:
      raw.total_payable != null && !Number.isNaN(Number(raw.total_payable))
        ? Math.round(Math.max(0, Number(raw.total_payable)) * 100) / 100
        : resolvedTotal,
    original_total_amount: Number(raw.original_total_amount) || resolvedTotal,
    final_billable_amount:
      raw.final_billable_amount != null && !Number.isNaN(Number(raw.final_billable_amount))
        ? Math.round(Math.max(0, Number(raw.final_billable_amount)) * 100) / 100
        : undefined,
    tax_amount: resolvedTaxAmount,
    gst_amount:
      raw.gst_amount != null && !Number.isNaN(Number(raw.gst_amount))
        ? Math.round(Math.max(0, Number(raw.gst_amount)) * 100) / 100
        : resolvedTaxAmount,
    taxable_subtotal: resolvedTaxableSubtotal,
    gross_subtotal:
      raw.gross_subtotal != null && !Number.isNaN(Number(raw.gross_subtotal))
        ? Math.round(Math.max(0, Number(raw.gross_subtotal)) * 100) / 100
        : resolvedTaxableSubtotal,
    is_tax_inclusive: raw.is_tax_inclusive !== undefined ? Boolean(raw.is_tax_inclusive) : true,
    lines,
    original_items: Array.isArray(raw.original_items) ? raw.original_items : undefined,
    be_amended_items: Array.isArray(raw.be_amended_items) ? raw.be_amended_items : undefined,
    invoice_id: raw.invoice_id || null,
    has_below_cost_lines: Boolean(raw.has_below_cost_lines),
    credit_limit_exceeded: Boolean(raw.credit_limit_exceeded),
    exposure_variance: Number(raw.exposure_variance) || 0,
    approved_credit_limit_snapshot: Number(raw.approved_credit_limit_snapshot) || 0,
    retailer_outstanding_snapshot: Number(raw.retailer_outstanding_snapshot) || 0,
    be_approval_reason: raw.be_approval_reason || null,
    verified_by_user_id: raw.verified_by_user_id || null,
    verified_at: raw.verified_at || null,
    is_locked: Boolean(raw.is_locked),
    order_invoicing_type: raw.order_invoicing_type || null,
    crates_issued: Number(raw.crates_issued) || 0,
    crates_returned: Number(raw.crates_returned) || 0,
    fulfillment_source: raw.fulfillment_source || null,
    parent_order_id: raw.parent_order_id || null,
    split_sequence: raw.split_sequence != null ? Number(raw.split_sequence) : undefined,
    po_punched_company_ids: Array.isArray(raw.po_punched_company_ids) ? raw.po_punched_company_ids : undefined,
    po_ids_by_company:
      raw.po_ids_by_company && typeof raw.po_ids_by_company === 'object'
        ? raw.po_ids_by_company
        : undefined,
    partial_inward_warning: raw.partial_inward_warning !== undefined ? Boolean(raw.partial_inward_warning) : undefined,
    inward_short_supply_notes: raw.inward_short_supply_notes || null,
    excess_delivery_reason: raw.excess_delivery_reason || null,
    dispatched_at: raw.dispatched_at || null,
    picked_up_at: raw.picked_up_at || null,
    picked_up_by_user_id: raw.picked_up_by_user_id || null,
    delivered_at: raw.delivered_at || null,
    delivered_by: raw.delivered_by || null,
    delivery_proof_ref: raw.delivery_proof_ref || null,
    delivery_notes: raw.delivery_notes || null,
    invoiced_at: raw.invoiced_at || null,
    confirmed_at: raw.confirmed_at || null,
    dispatch_date: raw.dispatch_date || null,
    dispatch_batch_id: raw.dispatch_batch_id || null,
    firestore_doc_id: docId,
  });

  return stripUndefined(reconcileOrderAttribution(baseOrder, users, distributors));
}

const ORDER_STATUS_PRIORITY: Record<string, number> = {
  PENDING_VERIFICATION: 1,
  PUNCHED: 1,
  FLAGGED: 1,
  CLEARED: 1,
  VERIFIED: 5,
  VERIFIED_BY_BILLING: 5,
  APPROVED: 6,
  PO_GENERATED: 7,
  CONFIRMED: 8,
  PUNCHED_TO_PRINCIPAL: 8,
  PRINCIPAL_DISPATCHED: 9,
  READY_FOR_DISPATCH: 10,
  DISPATCHED: 11,
  DELIVERED: 12,
  INVOICED: 13,
  VERIFIED_AND_INVOICED: 13,
  CANCELLED: 99,
};

function getOrderPrecedenceScore(o: Order): number {
  const statusScore = (ORDER_STATUS_PRIORITY[o.status] || 0) * 100;
  const verifiedScore = o.verified_at ? 20 : 0;
  const lockedScore = o.is_locked ? 10 : 0;
  const mobileDocScore = o.firestore_doc_id?.startsWith('#') ? 1 : 0;
  return statusScore + verifiedScore + lockedScore + mobileDocScore;
}

/**
 * Deduplicates orders by unique ID or order_number while preferring the highest workflow state.
 */
export function deduplicateOrders(orders: Order[]): Order[] {
  const byKey = new Map<string, Order>();
  for (const o of orders) {
    const key = o.id || o.order_number;
    if (!key) continue;
    const existing = byKey.get(key);
    if (!existing || getOrderPrecedenceScore(o) > getOrderPrecedenceScore(existing)) {
      byKey.set(key, o);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Single source of truth: Cloud Firestore hydration
 */
export async function initDatabase(): Promise<DatabaseSchema> {
  const db = getFirestoreDb();
  if (!db) {
    console.warn('[DATABASE] Cloud Firestore not accessible, using in-memory defaults.');
    return inMemoryDb;
  }

  try {
    const [
      tenantsSnap,
      tenantSettingsSnap,
      companiesSnap,
      dispatchPointsSnap,
      skusSnap,
      beatsSnap,
      retailersSnap,
      distributorsSnap,
      ordersSnap,
      inwardReceiptsSnap,
      dispatchAllocationsSnap,
      stockTransfersSnap,
      stockLedgerSnap,
      returnableAssetLedgerSnap,
      stockCorrectionReqSnap,
      invoicesSnap,
      claimsSnap,
      paymentsSnap,
      partyLedgerSnap,
      cfsMarginLedgerSnap,
      marginPayoutReqSnap,
      creditNoteReqSnap,
      salesRepRemittanceSnap,
      workflowNotifSnap,
      usersSnap,
    ] = await Promise.all([
      getDocs(collection(db, "tenants")),
      getDocs(collection(db, "tenant_settings")),
      getDocs(collection(db, "companies")),
      getDocs(collection(db, "dispatch_points")),
      getDocs(collection(db, "skus")),
      getDocs(collection(db, "beats")),
      getDocs(collection(db, "retailers")),
      getDocs(collection(db, "distributors")),
      getDocs(collection(db, "orders")),
      getDocs(collection(db, "inward_receipts")),
      getDocs(collection(db, "dispatch_allocations")),
      getDocs(collection(db, "stock_transfers")),
      getDocs(collection(db, "stock_ledger")),
      getDocs(collection(db, "returnable_asset_ledger")),
      getDocs(collection(db, "stock_correction_requests")),
      getDocs(collection(db, "invoices")),
      getDocs(collection(db, "claims")),
      getDocs(collection(db, "payments")),
      getDocs(collection(db, "party_ledger")),
      getDocs(collection(db, "cfs_margin_ledger")),
      getDocs(collection(db, "margin_payout_requests")),
      getDocs(collection(db, "credit_note_requests")),
      getDocs(collection(db, "sales_rep_remittance_ledger")),
      getDocs(collection(db, "workflow_notifications")),
      getDocs(collection(db, "users")),
    ]);

    const tenantSettings: Record<string, TenantSettings> = {};
    tenantSettingsSnap.docs.forEach((d) => {
      tenantSettings[d.id] = d.data() as TenantSettings;
    });

    const loadedCompanies = companiesSnap.docs.map((d) => {
      const raw = d.data() as Company;
      return {
        ...raw,
        id: raw.id || d.id,
        logo_url: typeof raw.logo_url === 'string' && raw.logo_url.trim() ? raw.logo_url.trim() : null,
      };
    });
    const loadedDispatchPoints = dispatchPointsSnap.docs.map((d) => normalizeDispatchPoint(d.data(), d.id));
    const loadedSkus = skusSnap.docs.map((d) => d.data() as SKU);
    const loadedDistributors = distributorsSnap.docs.map((d) => d.data() as DistributorInstitution);
    const { users: normalizedUsers, changedUsers: backfilledCodeUsers } = backfillMissingUserCodes(
      usersSnap.docs.map((d) => normalizeServerUser(d.id, d.data()))
    );
    if (backfilledCodeUsers.length > 0) {
      backfilledCodeUsers.forEach((u) => {
        const docId = u.firestore_doc_id || u.id;
        if (docId && u.user_code) {
          setDoc(doc(db, 'users', docId), { user_code: u.user_code }, { merge: true }).catch((err) =>
            console.error('[DATABASE] Firestore user_code backfill sync error:', err)
          );
        }
      });
    }
    const validDpIds = new Set(loadedDispatchPoints.map((d) => d.id));
    const normalizedOrders = deduplicateOrders(
      ordersSnap.docs.map((d) => normalizeServerOrder(d.id, d.data(), normalizedUsers, loadedDistributors))
    ).map((ord) => {
      const resolvedDp = resolveOrderPrimaryDispatchPointId(ord, loadedCompanies, loadedSkus, loadedDispatchPoints);
      if (resolvedDp !== UNMAPPED_DISPATCH_POINT_ID) {
        return { ...ord, dispatch_point_id: resolvedDp };
      }
      if (!ord.dispatch_point_id || !validDpIds.has(ord.dispatch_point_id)) {
        return { ...ord, dispatch_point_id: UNMAPPED_DISPATCH_POINT_ID };
      }
      return ord;
    });

    inMemoryDb = {
      tenants: tenantsSnap.docs.map((d) => d.data() as Tenant),
      tenantSettings,
      companies: loadedCompanies,
      dispatchPoints: loadedDispatchPoints,
      skus: loadedSkus,
      beats: beatsSnap.docs.map((d) => d.data() as Beat),
      retailers: retailersSnap.docs.map((d) => d.data() as Retailer),
      distributors: loadedDistributors,
      orders: normalizedOrders,
      purchaseOrders: [],
      workflowNotifications: workflowNotifSnap.docs.map((d) => ({
        ...(d.data() as WorkflowNotification),
        id: (d.data() as any).id || d.id,
      })),
      inwardReceipts: inwardReceiptsSnap.docs.map((d) => normalizeInwardReceipt(d.id, d.data())),
      dispatchAllocations: dispatchAllocationsSnap.docs.map((d) => normalizeDispatchAllocation(d.id, d.data())),
      stockTransfers: stockTransfersSnap.docs.map((d) => normalizeStockTransfer(d.id, d.data())),
      stockLedger: stockLedgerSnap.docs.map((d) => ({
        ...(d.data() as StockLedgerEntry),
        id: (d.data() as any).id || d.id,
      })),
      returnableAssetLedger: returnableAssetLedgerSnap.docs.map((d) => ({
        ...(d.data() as ReturnableAssetLedgerEntry),
        id: (d.data() as any).id || d.id,
      })),
      stockCorrectionRequests: stockCorrectionReqSnap.docs.map((d) =>
        normalizeStockCorrectionRequest(d.id, d.data())
      ),
      invoices: invoicesSnap.docs.map((d) => {
        const rawInv = d.data() as Invoice;
        const invId = rawInv.id || d.id;
        const linkedOrd = rawInv.order_id
          ? normalizedOrders.find((o) => o.id === rawInv.order_id)
          : undefined;
        const cfsUser = resolveCfsUserForInvoice(
          { ...rawInv, id: invId },
          linkedOrd || null,
          normalizedUsers,
          loadedDistributors
        );
        const effectiveRetailerId =
          rawInv.retailer_id ||
          linkedOrd?.retailer_id ||
          cfsUser?.id ||
          rawInv.cfs_user_id ||
          linkedOrd?.commission_agent_id ||
          linkedOrd?.party_id ||
          '';
        return {
          ...rawInv,
          id: invId,
          tenant_id: rawInv.tenant_id || 'tenant_ms_enterprises',
          retailer_id: effectiveRetailerId,
          cfs_user_id: rawInv.cfs_user_id ?? cfsUser?.id ?? null,
          retailer_name: resolveServerPartyName(
            effectiveRetailerId || rawInv.retailer_id,
            rawInv.retailer_name,
            normalizedUsers,
            loadedDistributors,
            retailersSnap.docs.map((r) => r.data() as Retailer)
          ),
        };
      }),
      claims: claimsSnap.docs.map((d) => d.data() as Claim),
      payments: paymentsSnap.docs.map((d) =>
        normalizeServerPayment(
          d.id,
          d.data(),
          normalizedUsers,
          loadedDistributors,
          retailersSnap.docs.map((r) => r.data() as Retailer)
        )
      ),
      partyLedger: partyLedgerSnap.docs.map((d) => {
        const rawPl = d.data() as PartyLedgerEntry;
        return {
          ...rawPl,
          id: (rawPl as any).id || d.id,
          tenant_id: rawPl.tenant_id || 'tenant_ms_enterprises',
          payment_number: rawPl.payment_number || extractPaymentNumberFromText(rawPl.notes) || null,
        };
      }),
      cfsMarginLedger: deduplicateCfsMarginLedger(
        cfsMarginLedgerSnap.docs.map((d) => normalizeCfsMarginLedgerEntry(d.id, d.data()))
      ),
      marginPayoutRequests: marginPayoutReqSnap.docs.map((d) => normalizeMarginPayoutRequest(d.id, d.data())),
      creditNoteRequests: creditNoteReqSnap.docs.map((d) => {
        const cn = d.data() as CreditNoteRequest;
        return {
          ...cn,
          id: (cn as any).id || d.id,
          tenant_id: cn.tenant_id || 'tenant_ms_enterprises',
          party_name: resolveServerPartyName(
            cn.party_id,
            cn.party_name,
            normalizedUsers,
            loadedDistributors,
            retailersSnap.docs.map((r) => r.data() as Retailer)
          ),
        };
      }),
      salesRepRemittanceLedger: deduplicateSalesRepRemittanceLedger(
        salesRepRemittanceSnap.docs.map((d) => ({
          ...(d.data() as SalesRepRemittanceEntry),
          id: (d.data() as any).id || d.id,
        }))
      ),
      users: normalizedUsers,
      metadata: {
        lastSeededAt: new Date().toISOString(),
        version: 2,
        totalRecords: usersSnap.size + ordersSnap.size + skusSnap.size,
      },
    };

    // Idempotent party_ledger deduplication + canonical payment_number/party_id/user_code backfill
    try {
      const reconciledLedger = reconcileAndDeduplicatePartyLedgerEntries({
        entries: partyLedgerSnap.docs.map((d) => ({
          docId: d.id,
          entry: {
            ...(d.data() as PartyLedgerEntry),
            id: (d.data() as any).id || d.id,
            tenant_id: (d.data() as any).tenant_id || 'tenant_ms_enterprises',
          },
        })),
        payments: inMemoryDb.payments,
        users: inMemoryDb.users,
        distributors: inMemoryDb.distributors,
        retailers: inMemoryDb.retailers,
        orders: inMemoryDb.orders,
        invoices: inMemoryDb.invoices,
        defaultCreditLimit:
          inMemoryDb.tenantSettings?.['tenant_ms_enterprises']?.credit_limit_default ?? 50000,
        backfillMissingVerifiedPayments: true,
      });

      inMemoryDb.partyLedger = reconciledLedger.deduplicatedEntries;

      const ops: Array<{ type: 'upsert' | 'delete'; docId: string; payload?: PartyLedgerEntry }> = [];
      reconciledLedger.docsToUpsert.forEach((entry) => {
        ops.push({ type: 'upsert', docId: entry.id, payload: stripUndefined(entry) });
      });
      reconciledLedger.docIdsToDelete.forEach((docId) => {
        ops.push({ type: 'delete', docId });
      });

      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = ops.slice(i, i + 400);
        chunk.forEach((op) => {
          const ref = doc(db, 'party_ledger', op.docId);
          if (op.type === 'upsert' && op.payload) {
            batch.set(ref, op.payload, { merge: true });
          } else if (op.type === 'delete') {
            batch.delete(ref);
          }
        });
        await batch.commit();
      }
      if (reconciledLedger.docIdsToDelete.length > 0 || reconciledLedger.docsToUpsert.length > 0) {
        console.log(
          `[DATABASE] party_ledger cleanup: upserted ${reconciledLedger.docsToUpsert.length} canonical docs, deleted ${reconciledLedger.docIdsToDelete.length} duplicate docs.`
        );
      }
    } catch (cleanupErr) {
      console.warn('[DATABASE] Non-fatal party_ledger deduplication warning during init:', cleanupErr);
    }

    // Idempotent FIFO reconciliation for verified unallocated B2B/CFS payments + CFS margin ledger & account_summary sync
    try {
      const reconciledAlloc = reconcileUnallocatedVerifiedPayments({
        payments: inMemoryDb.payments,
        invoices: inMemoryDb.invoices,
        orders: inMemoryDb.orders,
        users: inMemoryDb.users,
        distributors: inMemoryDb.distributors,
        retailers: inMemoryDb.retailers,
        defaultCreditLimit:
          inMemoryDb.tenantSettings?.['tenant_ms_enterprises']?.credit_limit_default ?? 50000,
      });

      if (reconciledAlloc.changedPayments.length > 0 || reconciledAlloc.changedInvoices.length > 0) {
        inMemoryDb.payments = reconciledAlloc.payments;
        inMemoryDb.invoices = reconciledAlloc.invoices;
        await Promise.all([
          ...reconciledAlloc.changedInvoices.map((inv) =>
            setDoc(doc(db, 'invoices', inv.id), stripUndefined(inv), { merge: true })
          ),
          ...reconciledAlloc.changedPayments.map((pay) =>
            setDoc(doc(db, 'payments', pay.id), stripUndefined(pay), { merge: true })
          ),
        ]);
        console.log(
          `[DATABASE] Reconciled unallocated verified payments: updated ${reconciledAlloc.changedPayments.length} payment(s) and ${reconciledAlloc.changedInvoices.length} invoice(s).`
        );
      }

      const marginSyncRes = await deduplicateAndSyncCfsMarginLedgerInDb();
      if (marginSyncRes.deletedCount > 0 || marginSyncRes.upsertedCount > 0) {
        console.log(
          `[DATABASE] CFS margin ledger cleanup: upserted ${marginSyncRes.upsertedCount}, deleted ${marginSyncRes.deletedCount} legacy duplicate doc(s).`
        );
      }
      if (reconciledAlloc.affectedPartyUserIds.length > 0) {
        await publishDbAccountSummaryForUserIds(reconciledAlloc.affectedPartyUserIds);
      }
    } catch (payReconcileErr) {
      console.warn('[DATABASE] Non-fatal payment/CFS margin reconciliation warning during init:', payReconcileErr);
    }

    const { updatedDispatchPoints, changedDispatchPoints } = syncDispatchPointsForUsers(
      inMemoryDb.dispatchPoints,
      inMemoryDb.users
    );
    inMemoryDb.dispatchPoints = updatedDispatchPoints;
    if (changedDispatchPoints.length > 0) {
      changedDispatchPoints.forEach((dp) => {
        setDoc(doc(db, 'dispatch_points', dp.id), stripUndefined(dp), { merge: true }).catch((err) =>
          console.error('[DATABASE] Firestore DP supervisor init sync error:', err)
        );
      });
    }

    isInitialized = true;
    console.log(`[DATABASE] Single Source of Truth connected to Cloud Firestore (${activeFirestoreDatabaseLabel}): ${inMemoryDb.users.length} users, ${inMemoryDb.orders.length} orders.`);
  } catch (err) {
    console.error('[DATABASE] Failed to hydrate database from Cloud Firestore:', err);
  }
  return inMemoryDb;
}

// Initial fire-and-forget hydration on module load so synchronous getters have cached state
initDatabase().catch(() => {});

/**
 * Retires disk file storage (no-op retained for backwards compatibility)
 */
export function saveDatabaseToDisk(): boolean {
  return true;
}

export function getDatabase(): DatabaseSchema {
  return inMemoryDb;
}

export function seedDatabase(force = false): { success: boolean; totalRecords: number; message: string } {
  initDatabase().catch((e) => console.error('[DATABASE] seed re-sync error:', e));
  return {
    success: true,
    totalRecords: inMemoryDb.metadata.totalRecords,
    message: `Cloud Firestore synced as single source of truth (${inMemoryDb.metadata.totalRecords} records across collections).`
  };
}

export function getDbUsers(): User[] {
  return inMemoryDb.users;
}

export function sanitizeMobile(m: string): string {
  return m ? m.replace(/[\s\-\(\)\+]/g, '').slice(-10) : '';
}

export function findDbUserByMobile(mobileNumber: string): User | undefined {
  const target = sanitizeMobile(mobileNumber);
  return inMemoryDb.users.find((u) => sanitizeMobile(u.mobile_number || '') === target);
}

export async function findDbUserByMobileLive(mobileNumber: string): Promise<User | undefined> {
  const target = sanitizeMobile(mobileNumber);
  if (!target) return undefined;

  const db = getFirestoreDb();
  const cached = findDbUserByMobile(target);
  if (cached) {
    if (db) {
      const targetDocId = cached.firestore_doc_id || cached.id;
      if (targetDocId) {
        try {
          const freshSnap = await getDoc(doc(db, 'users', targetDocId));
          if (freshSnap.exists()) {
            const u = freshSnap.data() as User;
            const refreshed = normalizeServerUser(freshSnap.id, { ...cached, ...u });
            const idx = inMemoryDb.users.findIndex(
              (usr) => usr.id === refreshed.id || usr.firestore_doc_id === freshSnap.id
            );
            if (idx >= 0) {
              inMemoryDb.users[idx] = refreshed;
            }
            return refreshed;
          }
        } catch (err) {
          console.warn('[DATABASE] Live user doc refresh warning:', err);
        }
      }
    }
    return cached;
  }

  if (!db) return undefined;

  try {
    const usersSnap = await getDocs(collection(db, 'users'));
    for (const d of usersSnap.docs) {
      const u = d.data() as User;
      if (sanitizeMobile(u.mobile_number || '') === target) {
        const normalized = normalizeServerUser(d.id, u);
        const existingIdx = inMemoryDb.users.findIndex(
          (usr) => usr.id === normalized.id || usr.firestore_doc_id === d.id
        );
        if (existingIdx >= 0) {
          inMemoryDb.users[existingIdx] = normalized;
        } else {
          inMemoryDb.users.push(normalized);
        }
        return normalized;
      }
    }
  } catch (err) {
    console.warn('[DATABASE] Live mobile lookup warning:', err);
  }
  return undefined;
}

export function findDbUserById(userId: string): User | undefined {
  return inMemoryDb.users.find((u) => u.id === userId || u.firestore_doc_id === userId);
}

export async function findDbUserByIdLive(userId: string): Promise<User | undefined> {
  if (!userId) return undefined;
  const cached = findDbUserById(userId);
  if (cached) return cached;

  const db = getFirestoreDb();
  if (!db) return undefined;

  try {
    const directSnap = await getDoc(doc(db, 'users', userId));
    if (directSnap.exists()) {
      const normalized = normalizeServerUser(directSnap.id, directSnap.data());
      inMemoryDb.users.push(normalized);
      return normalized;
    }

    const usersSnap = await getDocs(collection(db, 'users'));
    for (const d of usersSnap.docs) {
      const u = d.data() as User;
      if (d.id === userId || u.id === userId) {
        const normalized = normalizeServerUser(d.id, u);
        const existingIdx = inMemoryDb.users.findIndex(
          (usr) => usr.id === normalized.id || usr.firestore_doc_id === d.id
        );
        if (existingIdx >= 0) {
          inMemoryDb.users[existingIdx] = normalized;
        } else {
          inMemoryDb.users.push(normalized);
        }
        return normalized;
      }
    }
  } catch (err) {
    console.warn('[DATABASE] Live ID lookup warning:', err);
  }
  return undefined;
}

export function upsertDbUser(user: User): User {
  const targetMobile = sanitizeMobile(user.mobile_number || '');
  const existingIdx = inMemoryDb.users.findIndex(
    (u) =>
      u.id === user.id ||
      (user.firestore_doc_id && u.firestore_doc_id === user.firestore_doc_id) ||
      (targetMobile && sanitizeMobile(u.mobile_number || '') === targetMobile)
  );

  const targetDocId =
    user.firestore_doc_id ||
    (existingIdx >= 0 ? inMemoryDb.users[existingIdx].firestore_doc_id : undefined) ||
    user.id;
  const normalizedUser = normalizeServerUser(targetDocId, user);
  if (!normalizedUser.user_code) {
    normalizedUser.user_code = generateNextUserCode(normalizedUser.role, inMemoryDb.users, normalizedUser.id);
  }

  if (existingIdx >= 0) {
    inMemoryDb.users[existingIdx] = { ...inMemoryDb.users[existingIdx], ...normalizedUser };
  } else {
    inMemoryDb.users.push(normalizedUser);
    inMemoryDb.metadata.totalRecords += 1;
  }

  // Persist directly to Cloud Firestore using canonical doc ID
  const db = getFirestoreDb();
  if (db) {
    setDoc(doc(db, 'users', targetDocId), stripUndefined(normalizedUser), { merge: true }).catch((err) =>
      console.error('[DATABASE] Firestore upsert user error:', err)
    );
  }

  return normalizedUser;
}

export function addDbUser(userData: {
  name: string;
  email?: string;
  mobile_number: string;
  role: User['role'];
  tenant_id: string;
  user_code?: string;
  password?: string;
  dispatch_point_id?: string | null;
  beat_id?: string | null;
  billing_executive_id?: string | null;
  company_scope?: string[];
  monthly_sales_target?: number;
  target_month?: string | null;
  cfs_margin_rate_percent?: number;
  cfs_company_margin_rates?: Record<string, number>;
  cfs_payout_cycle?: User['cfs_payout_cycle'];
  id?: string;
}): { success: boolean; user?: User; error?: string } {
  const sanitize = (m: string) => m.replace(/[\s\-\(\)\+]/g, '').slice(-10);
  const targetMobile = sanitize(userData.mobile_number);

  if (!targetMobile || targetMobile.length !== 10) {
    return { success: false, error: 'Mobile number must be a valid 10-digit number.' };
  }

  const existing = findDbUserByMobile(targetMobile);
  if (existing) {
    return { success: false, error: `A user with mobile number ${targetMobile} already exists in the database.` };
  }

  const initialPassword =
    typeof userData.password === 'string' && userData.password.trim()
      ? userData.password.trim()
      : generateStrongPassword(14);
  const { hash, salt } = hashPassword(initialPassword);
  const userId = userData.id || `usr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const resolvedUserCode =
    normalizeUserCode(userData.user_code, userData.role) ||
    generateNextUserCode(userData.role, inMemoryDb.users, userId);

  const newUser: User = {
    id: userId,
    user_code: resolvedUserCode,
    firestore_doc_id: userId,
    tenant_id: userData.tenant_id || 'tenant_ms_enterprises',
    name: userData.name.trim(),
    email: (userData.email || '').trim().toLowerCase(),
    mobile_number: targetMobile,
    role: userData.role,
    company_scope: Array.isArray(userData.company_scope) ? [...userData.company_scope] : [],
    dispatch_point_id: userData.dispatch_point_id !== undefined ? userData.dispatch_point_id : null,
    billing_executive_id: userData.billing_executive_id || null,
    beat_id: userData.beat_id || null,
    monthly_sales_target:
      userData.role === 'SALES_EXECUTIVE' && userData.monthly_sales_target !== undefined
        ? Math.max(0, Number(userData.monthly_sales_target) || 0)
        : undefined,
    target_month: userData.role === 'SALES_EXECUTIVE' ? userData.target_month || null : null,
    pending_remittance: userData.role === 'SALES_EXECUTIVE' ? 0 : undefined,
    ...(userData.role === 'COMMISSION_AGENT'
      ? {
          cfs_margin_rate_percent:
            userData.cfs_margin_rate_percent !== undefined
              ? Math.min(100, Math.max(0, round2Margin(userData.cfs_margin_rate_percent)))
              : 0,
          cfs_company_margin_rates:
            userData.cfs_company_margin_rates && typeof userData.cfs_company_margin_rates === 'object'
              ? userData.cfs_company_margin_rates
              : undefined,
          cfs_payout_cycle: normalizeCfsPayoutCycle(
            userData.cfs_payout_cycle || inMemoryDb.tenantSettings[userData.tenant_id || 'tenant_ms_enterprises']?.default_cfs_payout_cycle
          ),
        }
      : {}),
    platform: getPlatformForRole(userData.role),
    credit_gate_enabled: isCreditTrackedUserRole(userData.role),
    is_active: true
  };

  inMemoryDb.users.push(newUser);
  inMemoryDb.metadata.totalRecords += 1;

  // Persist user profile without credentials, and store credentials in isolated server-only collection
  saveDbUserCredentials(userId, userId, hash, salt).catch((err) =>
    console.error('[DATABASE] Firestore save new user credentials error:', err)
  );
  const db = getFirestoreDb();
  if (db) {
    setDoc(doc(db, 'users', userId), stripUndefined(sanitizeUserForClient(newUser))).catch((err) =>
      console.error('[DATABASE] Firestore add user error:', err)
    );
  }

  if (newUser.role === 'DISPATCHER' && newUser.dispatch_point_id) {
    syncDbDispatchPointsSupervisor([newUser.dispatch_point_id]);
  }

  return { success: true, user: newUser };
}

export async function updateDbUser(userId: string, updates: Partial<User>): Promise<User | undefined> {
  const user = findDbUserById(userId);
  if (!user) return undefined;

  const prevRole = user.role;
  const prevDpId = user.dispatch_point_id;

  const { password_hash: _ph, salt: _s, password: _pw, ...safeUpdates } = updates as any;
  const nextTenantId = safeUpdates.tenant_id || user.tenant_id;
  const nextUser: User = {
    ...user,
    ...safeUpdates,
    ...(nextTenantId ? { tenant_id: nextTenantId } : {}),
  };
  if (updates.role) {
    nextUser.platform = getPlatformForRole(updates.role);
  }
  nextUser.user_code =
    normalizeUserCode(updates.user_code ?? nextUser.user_code, nextUser.role) ||
    generateNextUserCode(nextUser.role, inMemoryDb.users, nextUser.id);
  if (!isCreditTrackedUserRole(nextUser.role)) {
    nextUser.credit_gate_enabled = false;
    delete nextUser.credit_limit;
    delete nextUser.current_outstanding;
    delete nextUser.utilized_credit;
    delete nextUser.available_credit;
    delete nextUser.remaining_credit;
    delete nextUser.fund_shortage;
  }
  const targetDocId = nextUser.firestore_doc_id || nextUser.id || userId;

  // Persist directly to Cloud Firestore before committing to in-memory state
  const db = getFirestoreDb();
  if (db) {
    const payload = stripUndefined(sanitizeUserForClient(nextUser));
    await setDoc(doc(db, 'users', targetDocId), payload, { merge: true }).catch((err) => {
      console.error('[DATABASE] Firestore update user error:', err);
      throw err;
    });
  }

  Object.assign(user, nextUser);
  if (!isCreditTrackedUserRole(user.role)) {
    delete user.credit_limit;
    delete user.current_outstanding;
    delete user.utilized_credit;
    delete user.available_credit;
    delete user.remaining_credit;
    delete user.fund_shortage;
  }

  if (
    prevRole === 'DISPATCHER' ||
    user.role === 'DISPATCHER' ||
    updates.dispatch_point_id !== undefined ||
    updates.name !== undefined ||
    updates.mobile_number !== undefined
  ) {
    syncDbDispatchPointsSupervisor([prevDpId, user.dispatch_point_id]);
  }

  return user;
}

export function findDbDistributorById(distributorId: string): DistributorInstitution | undefined {
  if (!distributorId) return undefined;
  return (inMemoryDb.distributors || []).find((d) => d.id === distributorId);
}

export async function findDbDistributorByIdLive(
  distributorId: string
): Promise<DistributorInstitution | undefined> {
  if (!distributorId) return undefined;
  const cached = findDbDistributorById(distributorId);
  if (cached) return cached;
  const db = getFirestoreDb();
  if (!db) return undefined;
  try {
    const snap = await getDoc(doc(db, 'distributors', distributorId));
    if (!snap.exists()) return undefined;
    const raw = snap.data() as DistributorInstitution;
    const hydrated: DistributorInstitution = { ...raw, id: raw.id || snap.id };
    inMemoryDb.distributors = [...(inMemoryDb.distributors || []), hydrated];
    return hydrated;
  } catch (err) {
    console.error('[DATABASE] Firestore live distributor lookup error:', err);
    return undefined;
  }
}

export async function updateDbDistributor(
  distributorId: string,
  updates: Partial<DistributorInstitution>
): Promise<DistributorInstitution | undefined> {
  const existing = await findDbDistributorByIdLive(distributorId);
  if (!existing) return undefined;

  const { id: _ignoredId, ...safeUpdates } = updates as any;
  const nextTenantId = safeUpdates.tenant_id || existing.tenant_id;
  const nextDistributor: DistributorInstitution = {
    ...existing,
    ...safeUpdates,
    id: existing.id,
    ...(nextTenantId ? { tenant_id: nextTenantId } : {}),
  };

  const db = getFirestoreDb();
  if (db) {
    await setDoc(
      doc(db, 'distributors', nextDistributor.id),
      stripUndefined(nextDistributor),
      { merge: true }
    ).catch((err) => {
      console.error('[DATABASE] Firestore update distributor error:', err);
      throw err;
    });
  }

  inMemoryDb.distributors = (inMemoryDb.distributors || []).map((d) =>
    d.id === nextDistributor.id ? nextDistributor : d
  );

  return nextDistributor;
}

export function syncDbDispatchPointsSupervisor(affectedDpIds?: (string | null | undefined)[]): DispatchPoint[] {
  const { updatedDispatchPoints, changedDispatchPoints } = syncDispatchPointsForUsers(
    inMemoryDb.dispatchPoints,
    inMemoryDb.users,
    affectedDpIds
  );
  inMemoryDb.dispatchPoints = updatedDispatchPoints;

  const db = getFirestoreDb();
  if (db && changedDispatchPoints.length > 0) {
    changedDispatchPoints.forEach((dp) => {
      setDoc(doc(db, 'dispatch_points', dp.id), stripUndefined(dp), { merge: true }).catch((err) =>
        console.error('[DATABASE] Firestore sync dispatch point supervisor error:', err)
      );
    });
  }

  return changedDispatchPoints;
}

export function upsertDbDispatchPoint(dp: DispatchPoint): DispatchPoint {
  const idx = inMemoryDb.dispatchPoints.findIndex((item) => item.id === dp.id);
  const nextDp: DispatchPoint = stripUndefined(normalizeDispatchPoint(dp, dp.id));
  if (idx >= 0) {
    inMemoryDb.dispatchPoints[idx] = { ...inMemoryDb.dispatchPoints[idx], ...nextDp };
  } else {
    inMemoryDb.dispatchPoints.unshift(nextDp);
  }

  const db = getFirestoreDb();
  if (db) {
    setDoc(doc(db, 'dispatch_points', nextDp.id), stripUndefined(nextDp), { merge: true }).catch((err) =>
      console.error('[DATABASE] Firestore upsert dispatch point error:', err)
    );
  }

  syncDbDispatchPointsSupervisor([nextDp.id]);
  return inMemoryDb.dispatchPoints.find((item) => item.id === nextDp.id) || nextDp;
}

export function updateDbDispatchPoint(dpId: string, updates: Partial<DispatchPoint>): DispatchPoint | undefined {
  const idx = inMemoryDb.dispatchPoints.findIndex((dp) => dp.id === dpId);
  if (idx < 0) return undefined;

  const updated = stripUndefined(
    normalizeDispatchPoint(
      {
        ...inMemoryDb.dispatchPoints[idx],
        ...updates,
        id: dpId,
      },
      dpId
    )
  );
  inMemoryDb.dispatchPoints[idx] = updated;

  const db = getFirestoreDb();
  if (db) {
    setDoc(doc(db, 'dispatch_points', dpId), updated, { merge: true }).catch((err) =>
      console.error('[DATABASE] Firestore update dispatch point error:', err)
    );
  }

  return updated;
}

export async function deleteDbDispatchPoint(dpId: string): Promise<boolean> {
  inMemoryDb.dispatchPoints = inMemoryDb.dispatchPoints.filter((dp) => dp.id !== dpId);
  const db = getFirestoreDb();
  if (db) {
    try {
      await deleteDoc(doc(db, 'dispatch_points', dpId));
    } catch (err) {
      console.error('[DATABASE] Firestore delete dispatch point error:', err);
      return false;
    }
  }
  return true;
}

export async function updateDbUserPassword(userId: string, newHash: string, salt: string): Promise<boolean> {
  const user = await findDbUserByIdLive(userId);
  if (!user) return false;

  const targetDocId = user.firestore_doc_id || user.id || userId;
  return await saveDbUserCredentials(targetDocId, user.id, newHash, salt);
}

export function updateDbUserCompanyScope(userId: string, companyScope: string[]): boolean {
  const user = findDbUserById(userId);
  if (user) {
    user.company_scope = [...companyScope];
  }
  const targetDocId = user?.firestore_doc_id || user?.id || userId;

  // Persist directly to Cloud Firestore (merge ensures sync even if user was just created on client)
  const db = getFirestoreDb();
  if (db) {
    setDoc(doc(db, 'users', targetDocId), { company_scope: [...companyScope] }, { merge: true }).catch((err) =>
      console.error('[DATABASE] Firestore update company scope error:', err)
    );
  }

  return Boolean(user || db);
}

export function batchUpdateDbUserCompanyScopes(updates: { userId: string; company_scope: string[] }[]): { success: boolean; count: number } {
  let count = 0;
  const db = getFirestoreDb();

  updates.forEach(({ userId, company_scope }) => {
    const user = findDbUserById(userId);
    const targetDocId = user?.firestore_doc_id || user?.id || userId;
    if (user) {
      user.company_scope = [...company_scope];
      count++;
    }
    if (db) {
      setDoc(doc(db, 'users', targetDocId), { company_scope: [...company_scope] }, { merge: true }).catch((err) =>
        console.error('[DATABASE] Firestore batch update company scope error:', err)
      );
      if (!user) count++;
    }
  });

  return { success: true, count };
}

export async function deleteDbUser(userId: string): Promise<{ success: boolean; deletedUser?: User; error?: string }> {
  const existing = findDbUserById(userId);
  const targetDocId = existing?.firestore_doc_id || existing?.id || userId;

  inMemoryDb.users = inMemoryDb.users.filter(
    (u) => u.id !== userId && u.firestore_doc_id !== userId && u.firestore_doc_id !== targetDocId
  );

  const db = getFirestoreDb();
  if (db) {
    try {
      const docIdsToDelete = new Set<string>([targetDocId, userId]);
      const usersSnap = await getDocs(collection(db, 'users'));
      usersSnap.docs.forEach((d) => {
        const data = d.data() as Partial<User>;
        if (d.id === userId || d.id === targetDocId || data?.id === userId) {
          docIdsToDelete.add(d.id);
        }
      });

      for (const idToDelete of docIdsToDelete) {
        await deleteDoc(doc(db, 'users', idToDelete));
      }
    } catch (err: any) {
      if (existing) {
        inMemoryDb.users.push(existing);
      }
      console.error('[DATABASE] Firestore delete user error:', err);
      return {
        success: false,
        error: err?.message || 'Failed to delete user from Cloud Firestore.',
      };
    }
  }

  if (existing && (existing.role === 'DISPATCHER' || existing.dispatch_point_id)) {
    syncDbDispatchPointsSupervisor([existing.dispatch_point_id]);
  }

  return { success: true, deletedUser: existing };
}

// ---------------------------------------------------------------------------
// ORDERS OPERATIONS & ORDER INVOICING TYPE ENFORCEMENT
// ---------------------------------------------------------------------------

export function getDbOrders(): Order[] {
  return inMemoryDb.orders;
}

export function findDbOrderById(orderId: string): Order | undefined {
  return inMemoryDb.orders.find((o) => o.id === orderId || o.firestore_doc_id === orderId);
}

export function recordDbOrderDebitIfCreditTracked(order: Order): PartyLedgerEntry | null {
  if (!order || order.status === 'CANCELLED') return null;
  const effectiveSourceRole = resolveEffectiveOrderSourceRole(order, inMemoryDb.users, inMemoryDb.distributors);
  if (effectiveSourceRole === 'SALES_EXECUTIVE') return null;

  const tenantId = order.tenant_id || 'tenant_ms_enterprises';
  const defaultLimit = inMemoryDb.tenantSettings[tenantId]?.credit_limit_default ?? 50000;
  const partyRecords = buildPartyCreditRecords({
    retailers: inMemoryDb.retailers.filter((r) => !tenantId || r.tenant_id === tenantId),
    distributors: inMemoryDb.distributors.filter((d) => !tenantId || d.tenant_id === tenantId),
    users: inMemoryDb.users.filter((u) => !tenantId || u.tenant_id === tenantId),
    orders: inMemoryDb.orders.filter((o) => !tenantId || o.tenant_id === tenantId),
    invoices: inMemoryDb.invoices.filter((i) => !tenantId || i.tenant_id === tenantId),
    payments: inMemoryDb.payments.filter((p) => !tenantId || p.tenant_id === tenantId),
    defaultCreditLimit: defaultLimit,
  });

  const matchedParty =
    (order.retailer_id ? partyRecords.find((p) => p.matchIds.includes(order.retailer_id!)) : undefined) ||
    (order.created_by_user_id && (order.channel === 'DISTRIBUTOR' || order.order_source_role === 'DISTRIBUTOR')
      ? partyRecords.find((p) => p.matchIds.includes(order.created_by_user_id))
      : undefined);
  if (!matchedParty) return null;

  const ledgerDocId = `pl_ord_debit_${order.id}`;
  const orderNumberClean = String(order.order_number || '').replace(/^#/, '');
  const candidateOrderKeys = new Set(
    [
      order.id,
      order.order_number,
      orderNumberClean,
      orderNumberClean ? `#${orderNumberClean}` : '',
      order.firestore_doc_id,
    ].filter((v): v is string => Boolean(v))
  );
  const candidateDocIds = new Set(
    [
      ledgerDocId,
      orderNumberClean ? `led_ord_${orderNumberClean}` : '',
    ].filter(Boolean)
  );
  const alreadyExists = (inMemoryDb.partyLedger || []).find((e) => {
    if (e.id && candidateDocIds.has(e.id)) return true;
    const isDebitType = e.entry_type === 'ORDER_DEBIT' || (e.entry_type as string) === 'DEBIT';
    if (!isDebitType) return false;
    return Boolean((e.order_id && candidateOrderKeys.has(e.order_id)) || (e.order_number && candidateOrderKeys.has(e.order_number)));
  });
  if (alreadyExists) return alreadyExists;

  const hasAmendEntry = (inMemoryDb.partyLedger || []).some(
    (e) => e.entry_type === 'ORDER_AMEND_ADJUSTMENT' && e.order_id === order.id
  );
  const debitAmount = Math.max(
    0,
    Math.round(
      (hasAmendEntry && order.original_total_amount !== undefined
        ? Number(order.original_total_amount)
        : Number(order.total_amount) || 0) * 100
    ) / 100
  );
  if (debitAmount <= 0) return null;

  const canonicalOrdIdentity = resolveCanonicalPartyIdentityForLedger({
    rawPartyId: order.retailer_id || matchedParty.id,
    users: inMemoryDb.users,
    distributors: inMemoryDb.distributors,
    retailers: inMemoryDb.retailers,
    fallbackName: matchedParty.name,
    fallbackKind: matchedParty.partyKind,
    existingUserCode: matchedParty.code,
    tenantId,
  });

  const entry: PartyLedgerEntry = stripUndefined({
    id: ledgerDocId,
    tenant_id: tenantId,
    party_id: canonicalOrdIdentity.partyId || matchedParty.id,
    user_code: canonicalOrdIdentity.userCode ?? matchedParty.code ?? null,
    party_kind: canonicalOrdIdentity.partyKind || matchedParty.partyKind,
    party_name: canonicalOrdIdentity.partyName || matchedParty.name,
    entry_type: 'ORDER_DEBIT',
    order_id: order.id,
    order_number: order.order_number,
    debit_amount: debitAmount,
    credit_amount: 0,
    balance_after: matchedParty.total_liability,
    credit_limit_snapshot: matchedParty.credit_limit,
    remaining_credit_after: matchedParty.remaining_credit,
    fund_shortage_after: matchedParty.fund_shortage,
    notes: `Order #${order.order_number}`,
    created_by_user_id: order.created_by_user_id || null,
    created_by_name: order.order_raiser_name || matchedParty.name,
    created_at: ensureFullISO(order.created_at || order.order_date),
  });

  inMemoryDb.partyLedger = [entry, ...(inMemoryDb.partyLedger || [])];
  const db = getFirestoreDb();
  if (db) {
    setDoc(doc(db, 'party_ledger', ledgerDocId), entry, { merge: true }).catch((err) =>
      console.error('[DATABASE] Firestore ORDER_DEBIT ledger error:', err)
    );
  }
  return entry;
}

export async function publishDbAccountSummaryForUserIds(
  candidateIds: Array<string | null | undefined>,
  tenantId?: string,
  nowIso?: string
): Promise<void> {
  const cleanSet = new Set(
    candidateIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  );
  if (cleanSet.size === 0) return;

  const timestamp = nowIso || new Date().toISOString();
  const db = getFirestoreDb();
  const writes: Promise<any>[] = [];
  const handledUserIds = new Set<string>();

  for (const u of inMemoryDb.users || []) {
    if (tenantId && u.tenant_id && u.tenant_id !== tenantId) continue;
    if (
      u.role !== 'DISTRIBUTOR' &&
      u.role !== 'COMMISSION_AGENT' &&
      u.role !== 'SALES_EXECUTIVE'
    ) {
      continue;
    }
    const matches =
      cleanSet.has(u.id) ||
      (u.firestore_doc_id && cleanSet.has(u.firestore_doc_id)) ||
      (u.user_code && cleanSet.has(u.user_code)) ||
      (u.distributor_id && cleanSet.has(u.distributor_id));
    if (!matches || handledUserIds.has(u.id)) continue;
    handledUserIds.add(u.id);

    const tSettings = inMemoryDb.tenantSettings?.[u.tenant_id] || null;
    const summary = computeUserAccountSummary(u, {
      orders: inMemoryDb.orders || [],
      invoices: inMemoryDb.invoices || [],
      payments: inMemoryDb.payments || [],
      distributors: inMemoryDb.distributors || [],
      cfsMarginLedger: inMemoryDb.cfsMarginLedger || [],
      salesRepRemittanceLedger: inMemoryDb.salesRepRemittanceLedger || [],
      tenantSettings: tSettings,
      allUsers: inMemoryDb.users || [],
      defaultCreditLimit: tSettings?.credit_limit_default ?? 50000,
      nowIso: timestamp,
    });

    const extraFields: Partial<User> =
      u.role === 'SALES_EXECUTIVE'
        ? { pending_remittance: summary.pending_remittance }
        : {
            current_outstanding: summary.total_liability,
            utilized_credit: summary.total_liability,
            available_credit: summary.available_credit,
            remaining_credit: summary.available_credit,
            credit_limit: summary.credit_limit,
          };

    Object.assign(u, extraFields, { account_summary: summary });

    if (db) {
      const targetDocId = u.firestore_doc_id || u.id;
      const userRef = doc(db, 'users', targetDocId);
      const mergePayload = stripUndefined({
        ...(u.tenant_id ? { tenant_id: u.tenant_id } : {}),
        ...extraFields,
        account_summary: summary,
      });
      writes.push(
        setDoc(userRef, mergePayload, { merge: true }).catch(async (err: any) => {
          const code = String(err?.code || '').toLowerCase();
          if (code === 'not-found' || String(err?.message || '').includes('No document to update')) {
            return;
          }
          if (code === 'permission-denied') {
            try {
              const snap = await getDoc(userRef);
              if (snap.exists()) {
                const raw = snap.data() as {
                  tenant_id?: string;
                  password_hash?: string;
                  salt?: string;
                  password?: string;
                };
                const existingTenantId = raw?.tenant_id || u.tenant_id;
                const safeRetryPayload = stripUndefined({
                  ...mergePayload,
                  ...(existingTenantId ? { tenant_id: existingTenantId } : {}),
                });
                const hasLegacySecret = Boolean(raw?.password_hash || raw?.salt || raw?.password);
                if (hasLegacySecret) {
                  if (raw.password_hash && raw.salt) {
                    const migrated = await saveDbUserCredentials(
                      targetDocId,
                      u.id,
                      raw.password_hash,
                      raw.salt
                    );
                    if (!migrated) {
                      console.error(
                        `[DATABASE] Firestore account_summary merge aborted: failed to migrate legacy credentials for users/${targetDocId}`
                      );
                      return;
                    }
                  }
                  await updateDoc(userRef, {
                    ...safeRetryPayload,
                    password_hash: deleteField(),
                    salt: deleteField(),
                    password: deleteField(),
                  });
                  return;
                }
                if (raw?.tenant_id && raw.tenant_id !== mergePayload.tenant_id) {
                  await setDoc(userRef, safeRetryPayload, { merge: true });
                  return;
                }
              }
            } catch (retryErr) {
              console.error('[DATABASE] Firestore account_summary merge retry error:', retryErr);
              return;
            }
          }
          console.error('[DATABASE] Firestore account_summary merge error:', err);
        })
      );
    }
  }

  if (writes.length > 0) {
    await Promise.all(writes);
  }
}

export function upsertDbOrder(order: Order): Order {
  const existingIdx = inMemoryDb.orders.findIndex((o) => o.id === order.id || (order.firestore_doc_id && o.firestore_doc_id === order.firestore_doc_id));
  if (existingIdx < 0) {
    const duplicateMatch = findDuplicateOrderForSingleUpsert(inMemoryDb.orders, order);
    if (duplicateMatch) {
      return duplicateMatch;
    }
  }
  const rawId = String(order.id || '').trim();
  const deterministicOrderId =
    rawId && !rawId.startsWith('ord_') && !rawId.startsWith('#') ? `ord_${rawId}` : rawId;
  const targetDocId =
    order.firestore_doc_id ||
    (existingIdx >= 0 ? inMemoryDb.orders[existingIdx].firestore_doc_id : undefined) ||
    deterministicOrderId ||
    order.id;
  const reconciled = reconcileOrderAttribution(
    { ...order, firestore_doc_id: targetDocId },
    inMemoryDb.users,
    inMemoryDb.distributors
  );
  const orderWithDocId: Order = stripUndefined(reconciled);

  if (existingIdx >= 0) {
    inMemoryDb.orders[existingIdx] = { ...inMemoryDb.orders[existingIdx], ...orderWithDocId };
  } else {
    inMemoryDb.orders.unshift(orderWithDocId);
    inMemoryDb.metadata.totalRecords += 1;
  }

  // Persist directly to Cloud Firestore using canonical doc ID
  const db = getFirestoreDb();
  if (db) {
    setDoc(doc(db, 'orders', targetDocId), stripUndefined(orderWithDocId), { merge: true }).catch((err) =>
      console.error('[DATABASE] Firestore upsert order error:', err)
    );
  }

  recordDbOrderDebitIfCreditTracked(orderWithDocId);
  publishDbAccountSummaryForUserIds(
    [orderWithDocId.retailer_id, orderWithDocId.created_by_user_id, orderWithDocId.commission_agent_id],
    orderWithDocId.tenant_id
  ).catch(() => {});

  return orderWithDocId;
}

export function updateDbOrder(orderId: string, updates: Partial<Order>): Order | undefined {
  const existingIdx = inMemoryDb.orders.findIndex((o) => o.id === orderId || o.firestore_doc_id === orderId);
  if (existingIdx < 0) return undefined;

  const existingOrder = inMemoryDb.orders[existingIdx];
  const targetDocId = existingOrder.firestore_doc_id || updates.firestore_doc_id || orderId;

  if (updates.status) {
    const liveRank = getOrderForwardStatusRank(existingOrder.status);
    const targetRank = getOrderForwardStatusRank(updates.status);
    if (targetRank <= liveRank && !(updates.status === 'PENDING_VERIFICATION' && existingOrder.status === 'FLAGGED')) {
      return existingOrder;
    }
  }

  const nextOrder = stripUndefined({
    ...existingOrder,
    ...updates,
    firestore_doc_id: targetDocId,
  });
  inMemoryDb.orders[existingIdx] = nextOrder;

  // Persist directly to Cloud Firestore using canonical doc ID
  const db = getFirestoreDb();
  if (db) {
    setDoc(doc(db, 'orders', targetDocId), stripUndefined(updates), { merge: true }).catch((err) =>
      console.error('[DATABASE] Firestore update order error:', err)
    );
  }

  if (isSalesRepOrderDispatchedForRemittance(nextOrder)) {
    recordDbSalesRepStockPickupDebitIfMissing(nextOrder, 'Dispatch Update');
  }
  publishDbAccountSummaryForUserIds(
    [nextOrder.retailer_id, nextOrder.created_by_user_id, nextOrder.commission_agent_id],
    nextOrder.tenant_id
  ).catch(() => {});

  return inMemoryDb.orders[existingIdx];
}

async function syncDbOrderDeliveryCrates(
  order: Order,
  options?: { alreadySyncedByClient?: boolean }
): Promise<void> {
  const ci = Math.max(0, Number(order.crates_issued) || 0);
  const cr = Math.max(0, Number(order.crates_returned) || 0);
  if (ci === 0 && cr === 0) return;

  const { issueId, returnId } = buildDeterministicOrderCrateLedgerIds(order.id);
  const existingLedger = inMemoryDb.returnableAssetLedger || [];
  const inMemoryHasEntries =
    (ci === 0 || existingLedger.some((e) => e.id === issueId)) &&
    (cr === 0 || existingLedger.some((e) => e.id === returnId));
  if (inMemoryHasEntries) return;

  const db = getFirestoreDb();
  let firestoreAlreadyHasEntries = false;
  if (db && !options?.alreadySyncedByClient) {
    try {
      const checkIds = [ci > 0 ? issueId : null, cr > 0 ? returnId : null].filter(
        (id): id is string => Boolean(id)
      );
      const snaps = await Promise.all(
        checkIds.map((id) => getDoc(doc(db, 'returnable_asset_ledger', id)))
      );
      firestoreAlreadyHasEntries = snaps.length > 0 && snaps.every((s) => s.exists());
    } catch {
      firestoreAlreadyHasEntries = false;
    }
  }

  const resolvedHolder = resolveOrderCrateHolder(order, {
    retailers: inMemoryDb.retailers || [],
    users: inMemoryDb.users || [],
    distributors: inMemoryDb.distributors || [],
  });
  if (!resolvedHolder) return;

  const nowIso = order.delivered_at || new Date().toISOString();
  const actorName = order.delivered_by || 'Dispatcher';
  const actorUserId = order.picked_up_by_user_id || 'usr_dispatcher_1';
  const dpId = order.dispatch_point_id || null;
  const shouldWriteFirestore = Boolean(db && !options?.alreadySyncedByClient && !firestoreAlreadyHasEntries);

  let updatedDp: DispatchPoint | null = null;
  const dpDelta = cr - ci;
  if (dpId && dpDelta !== 0 && !options?.alreadySyncedByClient && !firestoreAlreadyHasEntries) {
    const targetDp = (inMemoryDb.dispatchPoints || []).find((d) => d.id === dpId);
    if (targetDp) {
      updatedDp = applyDispatchPointCrateDelta(targetDp, dpDelta).updatedDispatchPoint;
      inMemoryDb.dispatchPoints = (inMemoryDb.dispatchPoints || []).map((d) =>
        d.id === updatedDp!.id ? updatedDp! : d
      );
      if (db) {
        setDoc(doc(db, 'dispatch_points', updatedDp.id), stripUndefined(updatedDp), { merge: true }).catch(
          (err) => console.error('[DATABASE] Firestore dispatch point crate sync error:', err)
        );
      }
    }
  }

  if (resolvedHolder.kind === 'RETAILER') {
    const targetRetailer = resolvedHolder.retailer;
    const currentBal = targetRetailer.crate_custody_balance || 0;
    const { newBalance, entries } = buildOrderCrateLedgerEntries({
      order,
      holderType: 'RETAILER',
      holderId: targetRetailer.id,
      holderName: targetRetailer.name,
      currentBalance: currentBal,
      cratesIssued: ci,
      cratesReturned: cr,
      dispatchPointId: dpId,
      actorUserId,
      actorName,
      nowIso,
      deliveryNotes: order.delivery_notes || undefined,
    });
    const updatedRetailer: Retailer = {
      ...targetRetailer,
      crate_custody_balance: newBalance,
      last_crate_issue_date: ci > 0 ? nowIso : targetRetailer.last_crate_issue_date ?? null,
      last_crate_return_date: cr > 0 ? nowIso : targetRetailer.last_crate_return_date ?? null,
    };
    inMemoryDb.retailers = (inMemoryDb.retailers || []).map((r) =>
      r.id === targetRetailer.id ? updatedRetailer : r
    );
    inMemoryDb.returnableAssetLedger = upsertReturnableAssetLedgerEntries(
      inMemoryDb.returnableAssetLedger || [],
      entries
    );
    if (shouldWriteFirestore && db) {
      await Promise.all([
        setDoc(doc(db, 'retailers', updatedRetailer.id), stripUndefined(updatedRetailer), { merge: true }),
        ...entries.map((entry) =>
          setDoc(doc(db, 'returnable_asset_ledger', entry.id), stripUndefined(entry), { merge: true })
        ),
      ]).catch((err) => console.error('[DATABASE] Firestore retailer crate sync error:', err));
    }
    return;
  }

  if (resolvedHolder.kind === 'USER') {
    const targetUser = resolvedHolder.user;
    const currentBal =
      targetUser.crate_custody_balance !== undefined
        ? targetUser.crate_custody_balance
        : resolvedHolder.linkedDistributor?.crate_custody_balance || 0;
    const { newBalance, entries } = buildOrderCrateLedgerEntries({
      order,
      holderType: resolvedHolder.holderType,
      holderId: targetUser.id,
      holderName: targetUser.name,
      currentBalance: currentBal,
      cratesIssued: ci,
      cratesReturned: cr,
      dispatchPointId: dpId,
      actorUserId,
      actorName,
      nowIso,
      deliveryNotes: order.delivery_notes || undefined,
    });
    const nextIssueDate = ci > 0 ? nowIso : targetUser.last_crate_issue_date ?? null;
    const nextReturnDate = cr > 0 ? nowIso : targetUser.last_crate_return_date ?? null;
    targetUser.crate_custody_balance = newBalance;
    targetUser.last_crate_issue_date = nextIssueDate;
    targetUser.last_crate_return_date = nextReturnDate;

    let updatedDist: DistributorInstitution | null = null;
    if (resolvedHolder.linkedDistributor) {
      const linked = resolvedHolder.linkedDistributor;
      updatedDist = {
        ...linked,
        crate_custody_balance: newBalance,
        last_crate_issue_date: nextIssueDate,
        last_crate_return_date: nextReturnDate,
      };
      inMemoryDb.distributors = (inMemoryDb.distributors || []).map((d) =>
        d.id === linked.id ? updatedDist! : d
      );
    }

    inMemoryDb.returnableAssetLedger = upsertReturnableAssetLedgerEntries(
      inMemoryDb.returnableAssetLedger || [],
      entries
    );

    if (shouldWriteFirestore && db) {
      const userDocId = targetUser.firestore_doc_id || targetUser.id;
      await Promise.all([
        setDoc(
          doc(db, 'users', userDocId),
          stripUndefined({
            crate_custody_balance: newBalance,
            last_crate_issue_date: nextIssueDate,
            last_crate_return_date: nextReturnDate,
          }),
          { merge: true }
        ),
        ...(updatedDist
          ? [setDoc(doc(db, 'distributors', updatedDist.id), stripUndefined(updatedDist), { merge: true })]
          : []),
        ...entries.map((entry) =>
          setDoc(doc(db, 'returnable_asset_ledger', entry.id), stripUndefined(entry), { merge: true })
        ),
      ]).catch((err) => console.error('[DATABASE] Firestore user crate sync error:', err));
    }
    return;
  }

  if (resolvedHolder.kind === 'DISTRIBUTOR_INSTITUTION') {
    const targetDist = resolvedHolder.distributor;
    const currentBal = targetDist.crate_custody_balance || 0;
    const { newBalance, entries } = buildOrderCrateLedgerEntries({
      order,
      holderType: 'DISTRIBUTOR',
      holderId: targetDist.id,
      holderName: targetDist.name,
      currentBalance: currentBal,
      cratesIssued: ci,
      cratesReturned: cr,
      dispatchPointId: dpId,
      actorUserId,
      actorName,
      nowIso,
      deliveryNotes: order.delivery_notes || undefined,
    });
    const updatedDist: DistributorInstitution = {
      ...targetDist,
      crate_custody_balance: newBalance,
      last_crate_issue_date: ci > 0 ? nowIso : targetDist.last_crate_issue_date ?? null,
      last_crate_return_date: cr > 0 ? nowIso : targetDist.last_crate_return_date ?? null,
    };
    inMemoryDb.distributors = (inMemoryDb.distributors || []).map((d) =>
      d.id === targetDist.id ? updatedDist : d
    );
    inMemoryDb.returnableAssetLedger = upsertReturnableAssetLedgerEntries(
      inMemoryDb.returnableAssetLedger || [],
      entries
    );
    if (shouldWriteFirestore && db) {
      await Promise.all([
        setDoc(doc(db, 'distributors', updatedDist.id), stripUndefined(updatedDist), { merge: true }),
        ...entries.map((entry) =>
          setDoc(doc(db, 'returnable_asset_ledger', entry.id), stripUndefined(entry), { merge: true })
        ),
      ]).catch((err) => console.error('[DATABASE] Firestore distributor crate sync error:', err));
    }
  }
}

export async function transitionDbOrderForward(
  orderId: string,
  updates: Partial<Order> & { crates_ledger_synced?: boolean }
): Promise<{
  success: boolean;
  conflict?: boolean;
  order?: Order;
  liveOrder?: Order;
  error?: string;
}> {
  const existingIdx = inMemoryDb.orders.findIndex((o) => o.id === orderId || o.firestore_doc_id === orderId);
  if (existingIdx < 0) {
    return { success: false, error: 'Order not found.' };
  }

  const { crates_ledger_synced: cratesAlreadySyncedByClient, ...cleanUpdates } = updates;
  const existingOrder = inMemoryDb.orders[existingIdx];
  const targetDocId = existingOrder.firestore_doc_id || cleanUpdates.firestore_doc_id || orderId;
  const targetStatus = cleanUpdates.status ? String(cleanUpdates.status) : null;

  if (targetStatus) {
    const memRank = getOrderForwardStatusRank(existingOrder.status);
    const targetRank = getOrderForwardStatusRank(targetStatus);
    if (targetRank <= memRank && !(targetStatus === 'PENDING_VERIFICATION' && existingOrder.status === 'FLAGGED')) {
      return {
        success: false,
        conflict: true,
        liveOrder: existingOrder,
        error: formatAlreadyDeliveredConflictMessage(existingOrder),
      };
    }
  }

  const db = getFirestoreDb();
  if (db && targetStatus) {
    const docRef = doc(db, 'orders', targetDocId);
    try {
      const txResult = await runTransaction(db, async (tx) => {
        const snap = await tx.get(docRef);
        if (snap.exists()) {
          const liveData = snap.data() as Partial<Order>;
          const liveRank = getOrderForwardStatusRank(String(liveData.status || 'PENDING_VERIFICATION'));
          const targetRank = getOrderForwardStatusRank(targetStatus);
          if (targetRank <= liveRank && !(targetStatus === 'PENDING_VERIFICATION' && liveData.status === 'FLAGGED')) {
            const mergedLive = stripUndefined({
              ...existingOrder,
              ...liveData,
              id: existingOrder.id,
              firestore_doc_id: targetDocId,
            }) as Order;
            return {
              conflict: true as const,
              liveOrder: mergedLive,
              error: formatAlreadyDeliveredConflictMessage(mergedLive),
            };
          }
        }
        tx.set(docRef, stripUndefined({ ...cleanUpdates, firestore_doc_id: targetDocId }), { merge: true });
        return { conflict: false as const };
      });

      if (txResult.conflict) {
        inMemoryDb.orders[existingIdx] = txResult.liveOrder;
        return {
          success: false,
          conflict: true,
          liveOrder: txResult.liveOrder,
          error: txResult.error,
        };
      }
    } catch (err) {
      console.error('[DATABASE] Firestore forward transition error:', err);
      // Fallback to in-memory update check already passed above
    }
  } else if (db) {
    setDoc(doc(db, 'orders', targetDocId), stripUndefined(cleanUpdates), { merge: true }).catch((err) =>
      console.error('[DATABASE] Firestore update order error:', err)
    );
  }

  const nextOrder = stripUndefined({
    ...existingOrder,
    ...cleanUpdates,
    firestore_doc_id: targetDocId,
  }) as Order;
  inMemoryDb.orders[existingIdx] = nextOrder;

  if (nextOrder.status === 'DELIVERED') {
    await syncDbOrderDeliveryCrates(nextOrder, {
      alreadySyncedByClient: Boolean(cratesAlreadySyncedByClient),
    });
  }

  if (isSalesRepOrderDispatchedForRemittance(nextOrder)) {
    recordDbSalesRepStockPickupDebitIfMissing(nextOrder, 'Dispatch Update');
  }
  publishDbAccountSummaryForUserIds(
    [nextOrder.retailer_id, nextOrder.created_by_user_id, nextOrder.commission_agent_id, nextOrder.distributor_id],
    nextOrder.tenant_id
  ).catch(() => {});

  return { success: true, order: nextOrder };
}

export function verifyAndApproveDbOrder(
  orderId: string,
  data: {
    order_invoicing_type: OrderInvoicingType;
    approverUserId?: string;
    approvalReason?: string;
    amendedLines?: Array<{
      sku_id: string;
      verified_quantity: number;
      quantity?: number;
      unit_price?: number;
      sku_name?: string;
      landing_price?: number;
      tax_rate?: number;
      company_id?: string;
      company_name?: string;
    }>;
  }
): { success: boolean; statusCode?: number; order?: Order; error?: string } {
  const existingIdx = inMemoryDb.orders.findIndex((o) => o.id === orderId || o.firestore_doc_id === orderId);
  if (existingIdx < 0) {
    return { success: false, statusCode: 404, error: `Order with ID ${orderId} not found.` };
  }

  const existingOrder = inMemoryDb.orders[existingIdx];
  const targetDocId = existingOrder.firestore_doc_id || orderId;

  // Stage 2 Strict Pre-PO Lock: BE can verify/amend an order strictly ONCE while pre-PO
  if (!resolveOrderPrePoEditable(existingOrder.status)) {
    return {
      success: false,
      statusCode: 409,
      error: `Order #${existingOrder.order_number} is already in status ${existingOrder.status}. Billing Executive line-item/quantity verification is strictly one-time Pre-PO only.`,
    };
  }

  // Business Rule: BE must mark type of the order before approving any order
  if (!data.order_invoicing_type || (data.order_invoicing_type !== 'UNREGISTERED_CASH' && data.order_invoicing_type !== 'REGISTERED_GST')) {
    return {
      success: false,
      statusCode: 400,
      error: 'Order Invoicing Type is mandatory for BE approval. Must be either "UNREGISTERED_CASH" or "REGISTERED_GST".',
    };
  }

  const now = new Date().toISOString();
  const approverId = data.approverUserId || 'usr_billing_1';
  const approver = findDbUserById(approverId);
  const approverName = approver?.name || 'Billing Executive';
  const cleanReason = String(data.approvalReason || existingOrder.be_approval_reason || '').trim();

  // Preserve immutable pre-BE original_items snapshot
  const originalItems: OrderItemSnapshot[] =
    Array.isArray(existingOrder.original_items) && existingOrder.original_items.length > 0
      ? existingOrder.original_items
      : (existingOrder.lines || []).map((l) => ({
          line_id: l.id,
          sku_id: l.sku_id,
          sku_name: l.sku_name,
          quantity: Number(l.ordered_qty ?? l.quantity) || 0,
          unit_price: resolveMasterInclusivePtr(l, inMemoryDb.skus),
          total: Number(l.total) || 0,
          company_id: l.company_id || existingOrder.company_id,
        }));

  const beAmendedItems: OrderAmendmentItem[] = [];
  let draftLines: OrderLine[];

  if (data.amendedLines !== undefined) {
    const survivingInputs = data.amendedLines.filter((item) => Number(item.verified_quantity) > 0);
    if (survivingInputs.length === 0) {
      return {
        success: false,
        statusCode: 400,
        error: 'Cannot save an empty order. At least 1 SKU line item is required.',
      };
    }

    const existingBySku = new Map<string, OrderLine>();
    (existingOrder.lines || []).forEach((l) => {
      if (!existingBySku.has(l.sku_id)) {
        existingBySku.set(l.sku_id, l);
      }
    });

    draftLines = survivingInputs.map((item, idx) => {
      const existingLine = existingBySku.get(item.sku_id);
      const skuObj = inMemoryDb.skus.find((s) => s.id === item.sku_id);
      const verifiedQty = Math.max(1, Math.round(Number(item.verified_quantity) || 1));

      if (existingLine) {
        // Read-only Admin SKU Master GST-inclusive PTR lock (never permit arbitrary BE price edits)
        const masterPtr = resolveMasterInclusivePtr(existingLine, inMemoryDb.skus);
        const origQty = Number(existingLine.ordered_qty ?? existingLine.quantity) || 0;
        const isAmended = verifiedQty !== origQty;
        if (isAmended) {
          beAmendedItems.push({
            sku_id: existingLine.sku_id,
            sku_name: existingLine.sku_name,
            action: 'MODIFIED',
            original_qty: origQty,
            verified_qty: verifiedQty,
            unit_price: masterPtr,
            amended_by: approverName,
            amended_at: now,
            amendment_reason: cleanReason,
          });
        }
        return {
          ...existingLine,
          ordered_qty: origQty,
          unit_price: masterPtr,
          verified_quantity: verifiedQty,
          is_amended: isAmended,
        };
      }

      const compId = item.company_id || skuObj?.company_id || existingOrder.company_id;
      const compObj = inMemoryDb.companies.find((c) => c.id === compId);
      // Lock unit price strictly to Admin SKU Master selling_price
      const masterPtr = resolveMasterInclusivePtr(
        { sku_id: item.sku_id, unit_price: Number(item.unit_price ?? 0) },
        inMemoryDb.skus
      );
      const landingPrice = Number(skuObj?.landing_price ?? item.landing_price ?? 0);
      const taxRate = Number(skuObj?.tax_rate ?? item.tax_rate ?? 0);
      const skuName = skuObj?.name || item.sku_name || item.sku_id;
      const originalQty = Number(item.quantity ?? verifiedQty);

      beAmendedItems.push({
        sku_id: item.sku_id,
        sku_name: skuName,
        action: 'ADDED',
        original_qty: 0,
        verified_qty: verifiedQty,
        unit_price: masterPtr,
        amended_by: approverName,
        amended_at: now,
        amendment_reason: cleanReason,
      });

      return {
        id: `line_${existingOrder.id}_${item.sku_id}_${Date.now()}_${idx}`,
        tenant_id: existingOrder.tenant_id,
        order_id: existingOrder.id,
        sku_id: item.sku_id,
        sku_name: skuName,
        quantity: originalQty,
        ordered_qty: 0,
        verified_quantity: verifiedQty,
        is_amended: true,
        unit_price: masterPtr,
        landing_price: landingPrice,
        total: Math.round(verifiedQty * masterPtr * 100) / 100,
        discount_percentage: 0,
        discount_amount: 0,
        is_below_cost: masterPtr < landingPrice,
        expected_claim_total: 0,
        tax_rate: taxRate,
        gst_percent: taxRate,
        is_tax_inclusive: true,
        company_id: compId,
        company_name: item.company_name || compObj?.name,
      };
    });

    const survivingSkuIds = new Set(draftLines.map((l) => l.sku_id));
    (existingOrder.lines || []).forEach((origLine) => {
      if (!survivingSkuIds.has(origLine.sku_id)) {
        const origQty = Number(origLine.ordered_qty ?? origLine.quantity) || 0;
        beAmendedItems.push({
          sku_id: origLine.sku_id,
          sku_name: origLine.sku_name,
          action: 'REMOVED',
          original_qty: origQty,
          verified_qty: 0,
          unit_price: resolveMasterInclusivePtr(origLine, inMemoryDb.skus),
          amended_by: approverName,
          amended_at: now,
          amendment_reason: cleanReason,
        });
      }
    });
  } else {
    draftLines = (existingOrder.lines || []).map((line) => {
      const masterPtr = resolveMasterInclusivePtr(line, inMemoryDb.skus);
      const origQty = Number(line.ordered_qty ?? line.quantity) || 0;
      const verifiedQty = line.verified_quantity ?? origQty;
      const isAmended = verifiedQty !== origQty;
      if (isAmended) {
        beAmendedItems.push({
          sku_id: line.sku_id,
          sku_name: line.sku_name,
          action: 'MODIFIED',
          original_qty: origQty,
          verified_qty: verifiedQty,
          unit_price: masterPtr,
          amended_by: approverName,
          amended_at: now,
          amendment_reason: cleanReason,
        });
      }
      return {
        ...line,
        ordered_qty: origQty,
        unit_price: masterPtr,
        verified_quantity: verifiedQty,
        is_amended: isAmended,
      };
    });
  }

  // Mandatory Amendment Reason check whenever lines or quantities changed
  if (beAmendedItems.length > 0 && !cleanReason) {
    return {
      success: false,
      statusCode: 400,
      error: 'A non-empty Amendment Reason is mandatory whenever SKU items or quantities are modified during BE verification.',
    };
  }

  // Business Rule: PTR (unit_price) is ALWAYS GST-inclusive; back-calculate itemized SKU GST without adding forward tax.
  const inclusiveSummary = recalculateOrderInclusiveTax(draftLines, inMemoryDb.skus, {
    useVerifiedQty: true,
  });
  const updatedCompanyIds = Array.from(
    new Set(inclusiveSummary.lines.map((l) => l.company_id).filter((id): id is string => Boolean(id)))
  );

  const updatedOrder: Order = {
    ...existingOrder,
    status: 'VERIFIED',
    order_invoicing_type: data.order_invoicing_type,
    lines: inclusiveSummary.lines,
    ...(Array.isArray((existingOrder as any).items) ? { items: inclusiveSummary.lines } : {}),
    original_items: originalItems,
    be_amended_items: beAmendedItems.length > 0 ? beAmendedItems : existingOrder.be_amended_items,
    company_ids: updatedCompanyIds.length > 0 ? updatedCompanyIds : existingOrder.company_ids,
    has_below_cost_lines: inclusiveSummary.lines.some(
      (l) => Boolean(l.is_below_cost) || Number(l.unit_price) < Number(l.landing_price)
    ),
    total_amount: inclusiveSummary.totalAmount,
    total_payable: inclusiveSummary.totalAmount,
    tax_amount: inclusiveSummary.taxAmount,
    gst_amount: inclusiveSummary.taxAmount,
    taxable_subtotal: inclusiveSummary.taxableSubtotal,
    gross_subtotal: inclusiveSummary.taxableSubtotal,
    is_tax_inclusive: true,
    original_total_amount: existingOrder.original_total_amount || existingOrder.total_amount,
    verified_by_user_id: approverId,
    verified_at: now,
    be_approval_reason: cleanReason || null,
    is_locked: true,
    firestore_doc_id: targetDocId,
  };

  const sanitizedOrder = stripUndefined(updatedOrder);
  inMemoryDb.orders[existingIdx] = sanitizedOrder;

  const newNotifs: WorkflowNotification[] = [];
  if (beAmendedItems.length > 0) {
    const diffText = beAmendedItems
      .map((item) => {
        if (item.action === 'ADDED') return `${item.sku_name} added (${item.verified_qty} units)`;
        if (item.action === 'REMOVED') return `${item.sku_name} removed (was ${item.original_qty} units)`;
        return `${item.sku_name}: ${item.original_qty} → ${item.verified_qty} units`;
      })
      .join(', ');
    newNotifs.push(
      stripUndefined({
        id: `notif_be_amend_${existingOrder.id}_${Date.now()}`,
        timestamp: now,
        created_at: now,
        tenant_id: existingOrder.tenant_id,
        title: `Order #${existingOrder.order_number} Amended & Approved by BE`,
        message: `${approverName} amended #${existingOrder.order_number} (${diffText}). Reason: ${cleanReason}. Updated total: ₹${inclusiveSummary.totalAmount.toLocaleString('en-IN')}.`,
        type: 'ORDER_AMENDED_PARTIAL_APPROVAL',
        target_roles: ['COMMISSION_AGENT', 'SALES_EXECUTIVE', 'DISTRIBUTOR', 'ORDER_PUNCHER', 'ADMIN', 'SUB_ADMIN'],
        target_user_id: existingOrder.created_by_user_id || existingOrder.commission_agent_id || undefined,
        related_entity_id: existingOrder.id,
        related_entity_type: 'ORDER',
        order_id: existingOrder.id,
        order_number: existingOrder.order_number,
        retailer_name: existingOrder.retailer_name_raw,
        is_read: false,
        metadata: {
          amended_lines: beAmendedItems,
          reason: cleanReason,
          original_total: updatedOrder.original_total_amount,
          new_total: inclusiveSummary.totalAmount,
        },
      })
    );
  }
  if (newNotifs.length > 0) {
    inMemoryDb.workflowNotifications = [...newNotifs, ...(inMemoryDb.workflowNotifications || [])];
  }

  // Persist directly to Cloud Firestore using canonical doc ID
  const db = getFirestoreDb();
  if (db) {
    setDoc(doc(db, 'orders', targetDocId), sanitizedOrder, { merge: true }).catch((err) =>
      console.error('[DATABASE] Firestore verify order error:', err)
    );
    newNotifs.forEach((n) => {
      setDoc(doc(db, 'workflow_notifications', n.id), n, { merge: true }).catch(() => {});
    });
  }

  publishDbAccountSummaryForUserIds(
    [sanitizedOrder.retailer_id, sanitizedOrder.created_by_user_id, sanitizedOrder.commission_agent_id],
    sanitizedOrder.tenant_id,
    now
  ).catch(() => {});

  return { success: true, order: sanitizedOrder };
}

export async function getLivePartyCreditProfileFromDb(userId: string): Promise<PartyCreditProfile | null> {
  const db = getFirestoreDb();
  let user = await findDbUserByIdLive(userId);

  if (db) {
    try {
      const [usersSnap, distSnap, ordersSnap, invSnap, paySnap, settingsSnap, cfsMarginSnap, marginReqSnap] = await Promise.all([
        getDocs(collection(db, 'users')),
        getDocs(collection(db, 'distributors')),
        getDocs(collection(db, 'orders')),
        getDocs(collection(db, 'invoices')),
        getDocs(collection(db, 'payments')),
        getDocs(collection(db, 'tenant_settings')),
        getDocs(collection(db, 'cfs_margin_ledger')),
        getDocs(collection(db, 'margin_payout_requests')),
      ]);

      const allUsers = usersSnap.docs.map((d) => normalizeServerUser(d.id, d.data()));
      user = allUsers.find((u) => u.id === userId || u.firestore_doc_id === userId) || user;
      if (!user) return null;

      const tenantId = user.tenant_id;
      const settingsDoc = settingsSnap.docs.find((s) => s.id === tenantId)?.data() as TenantSettings | undefined;
      const defaultLimit = settingsDoc?.credit_limit_default ?? inMemoryDb.tenantSettings[tenantId]?.credit_limit_default ?? 50000;

      const distributors = distSnap.docs
        .map((d) => d.data() as DistributorInstitution)
        .filter((d) => !tenantId || d.tenant_id === tenantId);
      const orders = deduplicateOrders(
        ordersSnap.docs.map((d) => normalizeServerOrder(d.id, d.data(), allUsers, distributors))
      ).filter((o) => !tenantId || o.tenant_id === tenantId);
      const invoices = invSnap.docs
        .map((d) => d.data() as Invoice)
        .filter((i) => !tenantId || i.tenant_id === tenantId);
      const payments = paySnap.docs
        .map((d) => d.data() as Payment)
        .filter((p) => !tenantId || p.tenant_id === tenantId);

      const profile = computeUserLiveCreditProfile(user, {
        distributors,
        orders,
        invoices,
        payments,
        defaultCreditLimit: defaultLimit,
      });

      if (user.role === 'COMMISSION_AGENT') {
        const cfsEntries = deduplicateCfsMarginLedger(
          cfsMarginSnap.docs
            .map((d) => normalizeCfsMarginLedgerEntry(d.id, d.data()))
            .filter((e) => (!tenantId || e.tenant_id === tenantId) && e.cfs_user_id === user!.id)
        );
        const cfsRequests = marginReqSnap.docs
          .map((d) => normalizeMarginPayoutRequest(d.id, d.data()))
          .filter((r) => (!tenantId || r.tenant_id === tenantId) && r.cfs_user_id === user!.id)
          .sort((a, b) => new Date(b.requested_at || 0).getTime() - new Date(a.requested_at || 0).getTime());

        profile.cfs_margin_summary = computeCfsMarginSummary({
          cfsUser: user,
          ledgerEntries: cfsEntries,
          tenantSettings: settingsDoc || inMemoryDb.tenantSettings[tenantId],
        });
        profile.cfs_margin_ledger = cfsEntries;
        profile.margin_payout_requests = cfsRequests;
      }

      return profile;
    } catch (err) {
      console.warn('[DATABASE] Live Firestore credit profile fetch error, falling back to cache:', err);
    }
  }

  if (!user) return null;
  const tenantId = user.tenant_id;
  const defaultLimit = inMemoryDb.tenantSettings[tenantId]?.credit_limit_default ?? 50000;
  const profile = computeUserLiveCreditProfile(user, {
    distributors: inMemoryDb.distributors.filter((d) => !tenantId || d.tenant_id === tenantId),
    orders: inMemoryDb.orders.filter((o) => !tenantId || o.tenant_id === tenantId),
    invoices: inMemoryDb.invoices.filter((i) => !tenantId || i.tenant_id === tenantId),
    payments: inMemoryDb.payments.filter((p) => !tenantId || p.tenant_id === tenantId),
    defaultCreditLimit: defaultLimit,
  });
  if (user.role === 'COMMISSION_AGENT') {
    const cfsEntries = deduplicateCfsMarginLedger(
      (inMemoryDb.cfsMarginLedger || []).filter(
        (e) => (!tenantId || e.tenant_id === tenantId) && e.cfs_user_id === user!.id
      )
    );
    const cfsRequests = (inMemoryDb.marginPayoutRequests || [])
      .filter((r) => (!tenantId || r.tenant_id === tenantId) && r.cfs_user_id === user!.id)
      .sort((a, b) => new Date(b.requested_at || 0).getTime() - new Date(a.requested_at || 0).getTime());

    profile.cfs_margin_summary = computeCfsMarginSummary({
      cfsUser: user,
      ledgerEntries: cfsEntries,
      tenantSettings: inMemoryDb.tenantSettings[tenantId],
    });
    profile.cfs_margin_ledger = cfsEntries;
    profile.margin_payout_requests = cfsRequests;
  }
  return profile;
}

export function recordDbSalesRepStockPickupDebitIfMissing(
  order: Order,
  actorName: string = 'Dispatch Team',
  actorUserId?: string
): SalesRepRemittanceEntry | null {
  if (!order || order.status === 'CANCELLED') return null;
  const effectiveRole = resolveEffectiveOrderSourceRole(order, inMemoryDb.users);
  if (effectiveRole !== 'SALES_EXECUTIVE') return null;

  const repId = order.created_by_user_id || order.commission_agent_id;
  if (!repId) return null;

  const rep = findDbUserById(repId);
  const canonicalRepId = rep?.id || repId;
  const canonicalOrderId = canonicalRemittanceOrderKey(order.id, order.order_number) || order.id;
  const canonicalEntryId = `srl_pickup_${canonicalOrderId}`;

  const existing = (inMemoryDb.salesRepRemittanceLedger || []).find(
    (e) =>
      e.entry_type === 'STOCK_PICKUP_DEBIT' &&
      (e.sales_rep_id === canonicalRepId || e.sales_rep_id === repId) &&
      (e.id === canonicalEntryId ||
        canonicalRemittanceOrderKey(e.order_id, e.order_number) === canonicalOrderId)
  );
  if (existing) return existing;

  const dpInfo = resolveDispatchPointDetailsForOrder(
    order,
    inMemoryDb.companies,
    inMemoryDb.dispatchPoints
  );
  const currentBreakdown = rep
    ? computeSalesRepLivePendingRemittance({
        rep,
        remittanceLedger: inMemoryDb.salesRepRemittanceLedger || [],
        orders: inMemoryDb.orders.filter((o) => canonicalRemittanceOrderKey(o.id, o.order_number) !== canonicalOrderId),
        payments: inMemoryDb.payments,
        users: inMemoryDb.users,
      })
    : { pendingRemittance: 0 };

  const debitAmt = Math.max(0, Number(order.total_amount || 0));
  const now = new Date().toISOString();
  const entry: SalesRepRemittanceEntry = stripUndefined({
    id: canonicalEntryId,
    tenant_id: order.tenant_id || rep?.tenant_id || 'tenant_ms_enterprises',
    sales_rep_id: canonicalRepId,
    sales_rep_name: rep?.name || order.order_raiser_name || 'Sales Executive',
    entry_type: 'STOCK_PICKUP_DEBIT',
    order_id: canonicalOrderId,
    order_number: order.order_number,
    dispatch_point_id: dpInfo.id || order.dispatch_point_id || null,
    dispatch_point_name: dpInfo.name,
    debit_amount: debitAmt,
    credit_amount: 0,
    balance_after: Math.round((currentBreakdown.pendingRemittance + debitAmt) * 100) / 100,
    notes: `Stock dispatched/picked up for Order #${order.order_number} from ${dpInfo.name}`,
    created_by_user_id: actorUserId || null,
    created_by_name: actorName,
    created_at: order.dispatched_at || order.picked_up_at || now,
  });

  inMemoryDb.salesRepRemittanceLedger = [entry, ...(inMemoryDb.salesRepRemittanceLedger || [])];
  if (rep) {
    rep.pending_remittance = entry.balance_after;
  }

  const db = getFirestoreDb();
  if (db) {
    setDoc(doc(db, 'sales_rep_remittance_ledger', entry.id), entry, { merge: true }).catch((err) =>
      console.error('[DATABASE] Firestore stock pickup debit error:', err)
    );
    if (rep) {
      const targetDocId = rep.firestore_doc_id || rep.id;
      setDoc(doc(db, 'users', targetDocId), { pending_remittance: entry.balance_after }, { merge: true }).catch((err) =>
        console.error('[DATABASE] Firestore rep pending_remittance sync error:', err)
      );
    }
  }
  return entry;
}

export async function getLiveSalesRepProfileFromDb(userId: string): Promise<{
  user: User;
  metrics: SalesRepPerformanceMetrics;
  remittanceLedger: SalesRepRemittanceEntry[];
  remittancePayments: Payment[];
  pickupNotifications: WorkflowNotification[];
} | null> {
  const db = getFirestoreDb();
  let user = await findDbUserByIdLive(userId);
  let users = inMemoryDb.users;
  let orders = inMemoryDb.orders;
  let payments = inMemoryDb.payments;
  let remittanceLedger = inMemoryDb.salesRepRemittanceLedger || [];
  let companies = inMemoryDb.companies;
  let dispatchPoints = inMemoryDb.dispatchPoints;
  let notifications = inMemoryDb.workflowNotifications || [];

  if (db) {
    try {
      const [usersSnap, ordersSnap, paySnap, remSnap, compSnap, dpSnap, notifSnap, distSnap] = await Promise.all([
        getDocs(collection(db, 'users')),
        getDocs(collection(db, 'orders')),
        getDocs(collection(db, 'payments')),
        getDocs(collection(db, 'sales_rep_remittance_ledger')),
        getDocs(collection(db, 'companies')),
        getDocs(collection(db, 'dispatch_points')),
        getDocs(collection(db, 'workflow_notifications')),
        getDocs(collection(db, 'distributors')),
      ]);
      users = usersSnap.docs.map((d) => normalizeServerUser(d.id, d.data()));
      user = users.find((u) => u.id === userId || u.firestore_doc_id === userId) || user;
      const distributors = distSnap.docs.map((d) => d.data() as DistributorInstitution);
      orders = deduplicateOrders(
        ordersSnap.docs.map((d) => normalizeServerOrder(d.id, d.data(), users, distributors))
      );
      payments = paySnap.docs.map((d) =>
        normalizeServerPayment(d.id, d.data(), users, distributors, inMemoryDb.retailers)
      );
      remittanceLedger = deduplicateSalesRepRemittanceLedger(
        remSnap.docs.map((d) => ({ ...(d.data() as SalesRepRemittanceEntry), id: (d.data() as any).id || d.id }))
      );
      companies = compSnap.docs.map((d) => d.data() as Company);
      dispatchPoints = dpSnap.docs.map((d) => d.data() as DispatchPoint);
      notifications = notifSnap.docs.map((d) => ({ ...(d.data() as WorkflowNotification), id: (d.data() as any).id || d.id }));
    } catch (err) {
      console.warn('[DATABASE] Live Sales Rep profile fetch fallback:', err);
    }
  }

  if (!user) return null;
  const tenantId = user.tenant_id;
  const tenantOrders = orders.filter((o) => !tenantId || o.tenant_id === tenantId);
  const tenantPayments = payments.filter((p) => !tenantId || p.tenant_id === tenantId);
  const tenantRemLedger = remittanceLedger.filter((e) => !tenantId || e.tenant_id === tenantId);
  const metrics = computeSalesRepPerformanceMetrics({
    rep: user,
    orders: tenantOrders,
    payments: tenantPayments,
    remittanceLedger: tenantRemLedger,
    users,
    companies: companies.filter((c) => !tenantId || c.tenant_id === tenantId),
    dispatchPoints: dispatchPoints.filter((d) => !tenantId || d.tenant_id === tenantId),
  });

  const repIds = new Set([user.id, user.firestore_doc_id].filter((v): v is string => Boolean(v)));
  return {
    user,
    metrics,
    remittanceLedger: tenantRemLedger
      .filter((e) => repIds.has(e.sales_rep_id))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
    remittancePayments: tenantPayments
      .filter(
        (p) =>
          p.payment_purpose === 'SALES_REP_REMITTANCE' &&
          ((p.remitted_by_user_id && repIds.has(p.remitted_by_user_id)) ||
            (p.retailer_id && repIds.has(p.retailer_id)))
      )
      .sort((a, b) => new Date(b.payment_date).getTime() - new Date(a.payment_date).getTime()),
    pickupNotifications: notifications
      .filter(
        (n) =>
          (!tenantId || n.tenant_id === tenantId) &&
          (n.target_roles.includes('SALES_EXECUTIVE') || n.target_roles.includes('ALL')) &&
          (!n.target_user_id || repIds.has(n.target_user_id))
      )
      .sort((a, b) => new Date(b.timestamp || b.created_at || '').getTime() - new Date(a.timestamp || a.created_at || '').getTime()),
  };
}

export async function verifySalesRepRemittanceInDb(params: {
  paymentId: string;
  status: 'VERIFIED' | 'FLAGGED' | 'REJECTED' | 'PENDING';
  actorUser: User;
  flagReason?: string;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  payment?: Payment;
  ledgerEntry?: SalesRepRemittanceEntry;
  pendingRemittance?: number;
}> {
  const { paymentId, status, actorUser, flagReason } = params;
  if (!canVerifySalesRepRemittance(actorUser.role)) {
    return {
      success: false,
      statusCode: 403,
      error: 'Access Denied: Only Accountant, Admin, or Sub-Admin can verify or flag Sales Rep remittances.',
    };
  }

  const db = getFirestoreDb();
  let payment = inMemoryDb.payments.find((p) => p.id === paymentId);
  if (!payment && db) {
    try {
      const snap = await getDoc(doc(db, 'payments', paymentId));
      if (snap.exists()) {
        payment = normalizeServerPayment(snap.id, snap.data());
      }
    } catch {
      // ignore
    }
  }

  if (!payment) {
    return { success: false, statusCode: 404, error: `Payment ${paymentId} not found.` };
  }
  if (payment.payment_purpose !== 'SALES_REP_REMITTANCE') {
    return {
      success: false,
      statusCode: 400,
      error: 'This payment is a regular party credit settlement, not a Sales Rep remittance.',
    };
  }

  if (normalizePaymentStatusValue(payment.status) === 'VERIFIED' && status !== 'VERIFIED') {
    return {
      success: false,
      statusCode: 400,
      error: 'Verified remittances are permanently locked and cannot be reverted or flagged.',
    };
  }

  const now = new Date().toISOString();
  const updatedPayment: Payment = stripUndefined({
    ...payment,
    status,
    flag_reason: status === 'FLAGGED' || status === 'REJECTED' ? flagReason || 'Verification flagged' : null,
    verified_by_user_id: status === 'VERIFIED' ? actorUser.id : status === 'PENDING' ? null : (payment.verified_by_user_id ?? null),
    verified_at: status === 'VERIFIED' ? now : status === 'PENDING' ? null : (payment.verified_at ?? null),
  });

  const existingIdx = inMemoryDb.payments.findIndex((p) => p.id === paymentId);
  if (existingIdx >= 0) {
    inMemoryDb.payments[existingIdx] = updatedPayment;
  } else {
    inMemoryDb.payments.unshift(updatedPayment);
  }

  if (db) {
    await setDoc(doc(db, 'payments', paymentId), updatedPayment, { merge: true });
  }

  const repId = payment.remitted_by_user_id || payment.retailer_id || '';
  const rep = repId ? await findDbUserByIdLive(repId) : undefined;
  let createdEntry: SalesRepRemittanceEntry | undefined;

  if (status === 'VERIFIED' && repId) {
    const canonicalRemitEntryId = `srl_remit_${payment.id}`;
    const existingCredit = (inMemoryDb.salesRepRemittanceLedger || []).find(
      (e) =>
        e.entry_type === 'REMITTANCE_VERIFIED_CREDIT' &&
        (e.payment_id === payment!.id || e.id === canonicalRemitEntryId)
    );
    const liveBefore = rep
      ? computeSalesRepLivePendingRemittance({
          rep,
          remittanceLedger: inMemoryDb.salesRepRemittanceLedger || [],
          orders: inMemoryDb.orders,
          payments: inMemoryDb.payments.filter((p) => p.id !== payment!.id),
          users: inMemoryDb.users,
        })
      : { pendingRemittance: 0 };

    const creditAmount = Math.max(0, Number(payment.amount || 0));
    const nextPending = Math.max(0, Math.round((liveBefore.pendingRemittance - creditAmount) * 100) / 100);

    if (!existingCredit) {
      createdEntry = stripUndefined({
        id: canonicalRemitEntryId,
        tenant_id: payment.tenant_id || rep?.tenant_id || 'tenant_ms_enterprises',
        sales_rep_id: rep?.id || repId,
        sales_rep_name: rep?.name || payment.remitted_by_name || payment.retailer_name,
        entry_type: 'REMITTANCE_VERIFIED_CREDIT',
        payment_id: payment.id,
        payment_number: payment.payment_number,
        linked_order_ids: payment.linked_order_ids || null,
        debit_amount: 0,
        credit_amount: creditAmount,
        balance_after: nextPending,
        notes: `Remittance #${payment.payment_number} (${payment.payment_mode}) verified by ${actorUser.name}`,
        created_by_user_id: actorUser.id,
        created_by_name: actorUser.name,
        created_at: now,
      });
      inMemoryDb.salesRepRemittanceLedger = [createdEntry, ...(inMemoryDb.salesRepRemittanceLedger || [])];
      if (db) {
        await setDoc(doc(db, 'sales_rep_remittance_ledger', createdEntry.id), createdEntry, { merge: true });
      }
    } else {
      createdEntry = existingCredit;
    }

    if (rep) {
      const refreshed = computeSalesRepLivePendingRemittance({
        rep,
        remittanceLedger: inMemoryDb.salesRepRemittanceLedger || [],
        orders: inMemoryDb.orders,
        payments: inMemoryDb.payments,
        users: inMemoryDb.users,
      });
      rep.pending_remittance = refreshed.pendingRemittance;
      if (db) {
        const repDocId = rep.firestore_doc_id || rep.id;
        await setDoc(doc(db, 'users', repDocId), { pending_remittance: refreshed.pendingRemittance }, { merge: true });
      }

      const notif: WorkflowNotification = stripUndefined({
        id: `notif_rem_${payment.id}_${Date.now()}`,
        timestamp: now,
        created_at: now,
        tenant_id: payment.tenant_id,
        title: `Remittance Verified: ₹${creditAmount.toLocaleString('en-IN')}`,
        message: `Your remittance #${payment.payment_number} (${payment.payment_mode}) was verified by ${actorUser.name}. Updated Pending Remittance: ₹${refreshed.pendingRemittance.toLocaleString('en-IN')}.`,
        type: 'REMITTANCE_VERIFIED',
        target_roles: ['SALES_EXECUTIVE'],
        target_user_id: rep.id,
        related_entity_id: payment.id,
        related_entity_type: 'REMITTANCE',
        is_read: false,
      });
      inMemoryDb.workflowNotifications = [notif, ...(inMemoryDb.workflowNotifications || [])];
      if (db) {
        await setDoc(doc(db, 'workflow_notifications', notif.id), notif, { merge: true });
      }
    }
  }

  return {
    success: true,
    payment: updatedPayment,
    ledgerEntry: createdEntry,
    pendingRemittance: rep?.pending_remittance,
  };
}

// ---------------------------------------------------------------------------
// DISCOUNT & CREDIT NOTE APPROVAL QUEUE (STRICT ADMIN / SUB-ADMIN RBAC)
// ---------------------------------------------------------------------------

export async function getDbCreditNoteRequests(tenantId?: string): Promise<CreditNoteRequest[]> {
  const db = getFirestoreDb();
  if (db) {
    try {
      const snap = await getDocs(collection(db, 'credit_note_requests'));
      inMemoryDb.creditNoteRequests = snap.docs.map((d) => {
        const cn = d.data() as CreditNoteRequest;
        return {
          ...cn,
          id: (cn as any).id || d.id,
          tenant_id: cn.tenant_id || 'tenant_ms_enterprises',
          party_name: resolveServerPartyName(cn.party_id, cn.party_name),
        };
      });
    } catch (err) {
      console.warn('[DATABASE] Live credit_note_requests fetch fallback:', err);
    }
  }
  return (inMemoryDb.creditNoteRequests || [])
    .filter((r) => !tenantId || r.tenant_id === tenantId)
    .sort((a, b) => new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime());
}

export async function createCreditNoteRequestInDb(params: {
  request: Partial<CreditNoteRequest>;
  invoice?: Partial<Invoice> | null;
  actorUser: User;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  request?: CreditNoteRequest;
  invoice?: Invoice;
}> {
  const { request, invoice, actorUser } = params;
  if (!canApproveCreditNoteDiscount(actorUser.role) && actorUser.role !== 'BILLING' && actorUser.role !== 'ACCOUNTANT') {
    return {
      success: false,
      statusCode: 403,
      error: 'Access Denied: Only Billing Executives, Accountants, Admin, or Sub-Admin can submit Credit Note requests.',
    };
  }

  const invoiceId = String(request.invoice_id || invoice?.id || '').trim();
  if (!invoiceId) {
    return { success: false, statusCode: 400, error: 'invoice_id is required to create a Credit Note request.' };
  }

  const db = getFirestoreDb();
  const invIdx = inMemoryDb.invoices.findIndex((i) => i.id === invoiceId);
  let targetInv: Invoice | undefined = invIdx >= 0 ? inMemoryDb.invoices[invIdx] : undefined;
  if (!targetInv && invoice) {
    targetInv = stripUndefined({
      ...(invoice as Invoice),
      id: invoiceId,
      tenant_id: invoice.tenant_id || actorUser.tenant_id || 'tenant_ms_enterprises',
      retailer_name: resolveServerPartyName(invoice.retailer_id, invoice.retailer_name),
    });
  }
  if (!targetInv) {
    return { success: false, statusCode: 404, error: `Invoice ${invoiceId} not found.` };
  }

  const rawDiscount = Math.max(
    0,
    Number(request.requested_discount_amount ?? request.discount_amount ?? request.discount_value) || 0
  );
  if (rawDiscount <= 0) {
    return { success: false, statusCode: 400, error: 'Discount amount must be greater than zero.' };
  }

  const now = new Date().toISOString();
  const tenantId = request.tenant_id || targetInv.tenant_id || actorUser.tenant_id || 'tenant_ms_enterprises';
  const reqId = String(request.id || `cnr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`);
  const baseGross = Math.max(0, Number(targetInv.gross_amount ?? request.gross_amount ?? targetInv.total_amount) || 0);
  const existingCN = Number(targetInv.credit_note_discount_amount) || 0;
  const currentNet = Math.max(0, baseGross - existingCN);
  const paidAmt = Math.max(0, Number(targetInv.paid_amount) || 0);
  const maxAllowable = Math.max(0, currentNet - paidAmt);
  const boundedDiscount = Math.min(maxAllowable, Math.round(rawDiscount * 100) / 100);
  if (boundedDiscount <= 0) {
    return {
      success: false,
      statusCode: 400,
      error: 'Invoice has no remaining unpaid balance eligible for a Credit Note discount.',
    };
  }
  // Zero self-approval: ALL order/invoice discount requests ALWAYS enter PENDING_ADMIN_APPROVAL
  const isApprover = false;
  const rawCnNum = String(request.credit_note_number || '').trim();
  const cnNumber = isLegacyRandomDocNumber(rawCnNum, 'CN')
    ? await nextSequentialDocNumber({ tenantId, docType: 'CN' })
    : rawCnNum;
  const reason = String(request.reason || 'Credit Note Discount').trim();
  const resolvedPartyName =
    resolveServerPartyName(request.party_id || targetInv.retailer_id, request.party_name || targetInv.retailer_name) ||
    'Party Account';

  const status: CreditNoteRequest['status'] = 'PENDING_ADMIN_APPROVAL';
  const nextTotalCN = existingCN;
  const proposedNet = Math.max(0, Math.round((baseGross - (existingCN + boundedDiscount)) * 100) / 100);

  const cnRequest: CreditNoteRequest = stripUndefined({
    id: reqId,
    tenant_id: tenantId,
    source_type: request.source_type || 'POST_INVOICE_CREDIT_NOTE',
    invoice_id: targetInv.id,
    invoice_number: request.invoice_number || targetInv.invoice_number,
    order_id: request.order_id ?? targetInv.order_id ?? null,
    order_number: request.order_number ?? null,
    party_id: String(request.party_id || targetInv.retailer_id || ''),
    party_name: resolvedPartyName,
    gross_amount: request.gross_amount ?? currentNet,
    discount_type: request.discount_type || 'FLAT',
    discount_value: Number(request.discount_value) || boundedDiscount,
    discount_amount: boundedDiscount,
    requested_discount_amount: boundedDiscount,
    proposed_net_amount: proposedNet,
    credit_note_number: cnNumber,
    reason,
    status,
    requested_by_user_id: actorUser.id,
    requested_by_name: actorUser.name,
    requested_by_role: actorUser.role,
    requested_at: request.requested_at || now,
    reviewed_by_user_id: isApprover ? actorUser.id : null,
    reviewed_by_name: isApprover ? actorUser.name : null,
    reviewed_by_role: isApprover ? actorUser.role : null,
    reviewed_at: isApprover ? now : null,
    created_at: request.created_at || now,
    updated_at: now,
  });

  const existingReqIdx = (inMemoryDb.creditNoteRequests || []).findIndex((r) => r.id === reqId);
  if (existingReqIdx >= 0) {
    inMemoryDb.creditNoteRequests[existingReqIdx] = cnRequest;
  } else {
    inMemoryDb.creditNoteRequests = [cnRequest, ...(inMemoryDb.creditNoteRequests || [])];
  }

  const updatedInvoice: Invoice = stripUndefined({
    ...targetInv,
    retailer_name: resolvedPartyName,
    gross_amount: baseGross,
    total_amount: isApprover ? Math.max(0, baseGross - nextTotalCN) : targetInv.total_amount,
    is_credit_note_discount: isApprover ? true : Boolean(targetInv.is_credit_note_discount),
    credit_note_discount_amount: isApprover ? nextTotalCN : (targetInv.credit_note_discount_amount || 0),
    credit_note_number: isApprover ? cnNumber : (targetInv.credit_note_number ?? null),
    credit_note_reason: isApprover ? reason : (targetInv.credit_note_reason ?? null),
    is_locked: isApprover ? Boolean(targetInv.is_locked) : true,
    discount_approval_status: isApprover ? 'APPROVED' : 'PENDING_ADMIN_APPROVAL',
    pending_discount_request_id: isApprover ? null : reqId,
    pending_discount_amount: isApprover ? null : boundedDiscount,
    pending_credit_note_number: isApprover ? null : cnNumber,
    pending_discount_reason: isApprover ? null : reason,
    pending_discount_requested_by: isApprover ? null : actorUser.name,
    pending_discount_requested_at: isApprover ? null : now,
  });

  if (invIdx >= 0) {
    inMemoryDb.invoices[invIdx] = updatedInvoice;
  } else {
    inMemoryDb.invoices = [updatedInvoice, ...inMemoryDb.invoices];
  }

  if (db) {
    await Promise.all([
      setDoc(doc(db, 'credit_note_requests', cnRequest.id), cnRequest, { merge: true }),
      setDoc(doc(db, 'invoices', updatedInvoice.id), updatedInvoice, { merge: true }),
    ]);
  }

  return {
    success: true,
    request: cnRequest,
    invoice: updatedInvoice,
  };
}

export async function approveCreditNoteRequestInDb(params: {
  requestId: string;
  actorUser: User;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  request?: CreditNoteRequest;
  invoice?: Invoice;
  ledgerEntry?: PartyLedgerEntry;
}> {
  const { requestId, actorUser } = params;
  if (!canApproveCreditNoteDiscount(actorUser.role)) {
    return {
      success: false,
      statusCode: 403,
      error: 'Access Denied: Only Admin or Sub-Admin can approve Discount & Credit Note requests.',
    };
  }

  const db = getFirestoreDb();
  if (db) {
    try {
      const [reqSnap, invSnap, ordSnap, ledgerSnap, usersSnap, distSnap, retSnap, paySnap] = await Promise.all([
        getDocs(collection(db, 'credit_note_requests')),
        getDocs(collection(db, 'invoices')),
        getDocs(collection(db, 'orders')),
        getDocs(collection(db, 'party_ledger')),
        getDocs(collection(db, 'users')),
        getDocs(collection(db, 'distributors')),
        getDocs(collection(db, 'retailers')),
        getDocs(collection(db, 'payments')),
      ]);
      inMemoryDb.creditNoteRequests = reqSnap.docs.map((d) => ({ ...(d.data() as CreditNoteRequest), id: (d.data() as any).id || d.id }));
      inMemoryDb.invoices = invSnap.docs.map((d) => d.data() as Invoice);
      inMemoryDb.users = usersSnap.docs.map((d) => normalizeServerUser(d.id, d.data()));
      inMemoryDb.distributors = distSnap.docs.map((d) => d.data() as DistributorInstitution);
      inMemoryDb.retailers = retSnap.docs.map((d) => d.data() as Retailer);
      inMemoryDb.orders = deduplicateOrders(
        ordSnap.docs.map((d) => normalizeServerOrder(d.id, d.data(), inMemoryDb.users, inMemoryDb.distributors))
      );
      inMemoryDb.partyLedger = ledgerSnap.docs.map((d) => ({ ...(d.data() as PartyLedgerEntry), id: (d.data() as any).id || d.id }));
      inMemoryDb.payments = paySnap.docs.map((d) =>
        normalizeServerPayment(d.id, d.data(), inMemoryDb.users, inMemoryDb.distributors, inMemoryDb.retailers)
      );
    } catch (err) {
      console.warn('[DATABASE] Firestore refresh before CN approval failed, using cached state:', err);
    }
  }

  const reqIdx = (inMemoryDb.creditNoteRequests || []).findIndex((r) => r.id === requestId);
  if (reqIdx < 0) {
    return { success: false, statusCode: 404, error: `Credit Note request ${requestId} not found.` };
  }

  const reqItem = inMemoryDb.creditNoteRequests[reqIdx];
  if (reqItem.status !== 'PENDING_ADMIN_APPROVAL') {
    return {
      success: false,
      statusCode: 400,
      error: `Request ${reqItem.credit_note_number || reqItem.id} is already ${reqItem.status}.`,
    };
  }

  const invIdx = inMemoryDb.invoices.findIndex((i) => i.id === reqItem.invoice_id);
  const existingInv = invIdx >= 0 ? inMemoryDb.invoices[invIdx] : undefined;
  const grossAmount = Math.max(0, Number(existingInv?.gross_amount ?? existingInv?.total_amount ?? reqItem.gross_amount) || 0);
  const existingCN = Number(existingInv?.credit_note_discount_amount) || 0;
  const currentNet = Math.max(0, grossAmount - existingCN);
  const paidAmt = Number(existingInv?.paid_amount) || 0;
  const maxAllowable = Math.max(0, currentNet - paidAmt);
  const rawDisc =
    reqItem.discount_type === 'PERCENT'
      ? Math.round((currentNet * (Number(reqItem.discount_value) || 0)) / 100 * 100) / 100
      : Math.round((Number(reqItem.requested_discount_amount ?? reqItem.discount_amount ?? reqItem.discount_value) || 0) * 100) / 100;
  const discountAmount = Math.min(maxAllowable, Math.max(0, rawDisc));
  if (discountAmount <= 0) {
    return {
      success: false,
      statusCode: 400,
      error: 'Invoice has no remaining unpaid balance eligible for this Credit Note discount.',
    };
  }
  const newTotalCN = Math.round((existingCN + discountAmount) * 100) / 100;
  const netTotal = Math.max(0, Math.round((grossAmount - newTotalCN) * 100) / 100);
  const now = new Date().toISOString();

  const updatedReq: CreditNoteRequest = stripUndefined({
    ...reqItem,
    gross_amount: currentNet,
    discount_amount: discountAmount,
    requested_discount_amount: discountAmount,
    proposed_net_amount: netTotal,
    status: 'APPROVED',
    reviewed_by_user_id: actorUser.id,
    reviewed_by_name: actorUser.name,
    reviewed_by_role: actorUser.role,
    reviewed_at: now,
    rejection_reason: null,
  });
  inMemoryDb.creditNoteRequests[reqIdx] = updatedReq;

  let updatedInvoice: Invoice | undefined;
  if (existingInv && invIdx >= 0) {
    const nextInvStatus: Invoice['status'] =
      paidAmt >= netTotal
        ? 'PAID'
        : paidAmt > 0
          ? 'PARTIAL'
          : existingInv.status === 'OVERDUE'
            ? 'OVERDUE'
            : 'UNPAID';

    updatedInvoice = stripUndefined({
      ...existingInv,
      gross_amount: grossAmount,
      discount_type: reqItem.discount_type,
      discount_value: reqItem.discount_value,
      total_amount: netTotal,
      status: nextInvStatus,
      is_credit_note_discount: true,
      credit_note_discount_amount: newTotalCN,
      credit_note_number: reqItem.credit_note_number,
      credit_note_reason: reqItem.reason,
      is_locked: false,
      discount_approval_status: 'APPROVED',
      pending_discount_request_id: null,
      pending_discount_amount: null,
      pending_discount_type: null,
      pending_discount_value: null,
      pending_credit_note_number: null,
      pending_discount_reason: null,
      discount_approved_by_user_id: actorUser.id,
      discount_approved_by_name: actorUser.name,
      discount_approved_at: now,
      discount_rejected_reason: null,
    });
    inMemoryDb.invoices[invIdx] = updatedInvoice;
  }

  const targetOrderId = existingInv?.order_id || reqItem.order_id;
  let updatedOrder: Order | undefined;
  if (targetOrderId) {
    const ordIdx = inMemoryDb.orders.findIndex((o) => o.id === targetOrderId);
    if (ordIdx >= 0) {
      updatedOrder = stripUndefined({
        ...inMemoryDb.orders[ordIdx],
        is_credit_note_discount: true,
        credit_note_discount_amount: (Number(inMemoryDb.orders[ordIdx].credit_note_discount_amount) || 0) + discountAmount,
        credit_note_number: reqItem.credit_note_number,
        credit_note_reason: reqItem.reason,
      });
      inMemoryDb.orders[ordIdx] = updatedOrder;
    }
  }

  // Recompute party credit & write CREDIT_NOTE_DISCOUNT ledger entry if credit-tracked
  const partyId = reqItem.party_id || existingInv?.retailer_id || null;
  const tenantId = reqItem.tenant_id || existingInv?.tenant_id || 'tenant_ms_enterprises';
  const defaultLimit = inMemoryDb.tenantSettings[tenantId]?.credit_limit_default ?? 50000;
  const partyRecords = buildPartyCreditRecords({
    retailers: inMemoryDb.retailers.filter((r) => !tenantId || r.tenant_id === tenantId),
    distributors: inMemoryDb.distributors.filter((d) => !tenantId || d.tenant_id === tenantId),
    users: inMemoryDb.users.filter((u) => !tenantId || u.tenant_id === tenantId),
    orders: inMemoryDb.orders.filter((o) => !tenantId || o.tenant_id === tenantId),
    invoices: inMemoryDb.invoices.filter((i) => !tenantId || i.tenant_id === tenantId),
    payments: inMemoryDb.payments.filter((p) => !tenantId || p.tenant_id === tenantId),
    defaultCreditLimit: defaultLimit,
  });
  const matchedParty = partyId ? partyRecords.find((p) => p.matchIds.includes(partyId)) : undefined;

  let createdLedgerEntry: PartyLedgerEntry | undefined;
  if (matchedParty && discountAmount > 0) {
    const ledgerId = `pl_cn_${updatedReq.id}`;
    const alreadyExists = (inMemoryDb.partyLedger || []).some((e) => e.id === ledgerId);
    if (!alreadyExists) {
      const canonicalCnIdentity = resolveCanonicalPartyIdentityForLedger({
        rawPartyId: partyId || matchedParty.id,
        users: inMemoryDb.users,
        distributors: inMemoryDb.distributors,
        retailers: inMemoryDb.retailers,
        fallbackName: matchedParty.name,
        fallbackKind: matchedParty.partyKind,
        existingUserCode: matchedParty.code,
        tenantId,
      });
      createdLedgerEntry = stripUndefined({
        id: ledgerId,
        tenant_id: tenantId,
        party_id: canonicalCnIdentity.partyId || matchedParty.id,
        user_code: canonicalCnIdentity.userCode ?? matchedParty.code ?? null,
        party_kind: canonicalCnIdentity.partyKind || matchedParty.partyKind,
        party_name: canonicalCnIdentity.partyName || matchedParty.name,
        entry_type: 'CREDIT_NOTE_DISCOUNT',
        order_id: targetOrderId || null,
        order_number: updatedOrder?.order_number || reqItem.order_number || null,
        invoice_id: reqItem.invoice_id,
        invoice_number: reqItem.invoice_number,
        debit_amount: 0,
        credit_amount: discountAmount,
        balance_after: matchedParty.total_liability,
        credit_limit_snapshot: matchedParty.credit_limit,
        remaining_credit_after: matchedParty.remaining_credit,
        fund_shortage_after: matchedParty.fund_shortage,
        is_credit_note_discount: true,
        credit_note_number: reqItem.credit_note_number,
        notes: `Credit Note #${reqItem.credit_note_number}${reqItem.reason ? ` · ${reqItem.reason}` : ''}`,
        created_by_user_id: actorUser.id,
        created_by_name: actorUser.name,
        created_at: now,
      });
      inMemoryDb.partyLedger = [createdLedgerEntry, ...(inMemoryDb.partyLedger || [])];
    }

    // Update cached party balances
    inMemoryDb.users.forEach((u) => {
      if (isCreditTrackedUserRole(u.role) && matchedParty.matchIds.includes(u.id)) {
        u.current_outstanding = matchedParty.total_liability;
        u.utilized_credit = matchedParty.total_liability;
        u.available_credit = matchedParty.remaining_credit;
        u.remaining_credit = matchedParty.remaining_credit;
        u.fund_shortage = matchedParty.fund_shortage;
      }
    });
  }

  const notif: WorkflowNotification = stripUndefined({
    id: `notif_cn_app_${updatedReq.id}_${Date.now()}`,
    timestamp: now,
    created_at: now,
    tenant_id: tenantId,
    title: `Discount / Credit Note Approved: ${reqItem.credit_note_number}`,
    message: `${actorUser.name} approved ₹${discountAmount.toLocaleString('en-IN')} discount on Invoice #${reqItem.invoice_number} (${reqItem.party_name}). Party ledger & invoice updated.`,
    type: 'CREDIT_NOTE_APPROVED',
    target_roles: ['BILLING', 'ADMIN', 'SUB_ADMIN'],
    target_user_id: reqItem.requested_by_user_id,
    related_entity_id: updatedReq.id,
    related_entity_type: 'CREDIT_NOTE_REQUEST',
    order_id: targetOrderId || undefined,
    order_number: updatedOrder?.order_number || reqItem.order_number || undefined,
    retailer_name: reqItem.party_name,
    is_read: false,
  });
  inMemoryDb.workflowNotifications = [notif, ...(inMemoryDb.workflowNotifications || [])];

  const changedMarginEntries = syncDbCfsMarginLedgerWithInvoices(now);

  if (db) {
    await Promise.all([
      setDoc(doc(db, 'credit_note_requests', updatedReq.id), updatedReq, { merge: true }),
      updatedInvoice ? setDoc(doc(db, 'invoices', updatedInvoice.id), updatedInvoice, { merge: true }) : Promise.resolve(),
      updatedOrder
        ? setDoc(doc(db, 'orders', updatedOrder.firestore_doc_id || updatedOrder.id), updatedOrder, { merge: true })
        : Promise.resolve(),
      createdLedgerEntry
        ? setDoc(doc(db, 'party_ledger', createdLedgerEntry.id), createdLedgerEntry, { merge: true })
        : Promise.resolve(),
      ...changedMarginEntries.map((me) => setDoc(doc(db, 'cfs_margin_ledger', me.id), stripUndefined(me), { merge: true })),
      setDoc(doc(db, 'workflow_notifications', notif.id), notif, { merge: true }),
    ]);
    if (matchedParty) {
      for (const u of inMemoryDb.users) {
        if (isCreditTrackedUserRole(u.role) && matchedParty.matchIds.includes(u.id)) {
          await setDoc(
            doc(db, 'users', u.firestore_doc_id || u.id),
            {
              current_outstanding: matchedParty.total_liability,
              utilized_credit: matchedParty.total_liability,
              available_credit: matchedParty.remaining_credit,
              remaining_credit: matchedParty.remaining_credit,
              fund_shortage: matchedParty.fund_shortage,
            },
            { merge: true }
          );
        }
      }
    }
  }

  const affectedUserIds: Array<string | null | undefined> = [
    ...(matchedParty ? matchedParty.matchIds : []),
    updatedInvoice?.retailer_id,
    updatedInvoice?.cfs_user_id,
    updatedOrder?.commission_agent_id,
    updatedOrder?.created_by_user_id,
    ...changedMarginEntries.map((me) => me.cfs_user_id),
  ];
  await publishDbAccountSummaryForUserIds(affectedUserIds, tenantId, now);

  return {
    success: true,
    request: updatedReq,
    invoice: updatedInvoice,
    ledgerEntry: createdLedgerEntry,
  };
}

export async function rejectCreditNoteRequestInDb(params: {
  requestId: string;
  actorUser: User;
  rejectionReason: string;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  request?: CreditNoteRequest;
  invoice?: Invoice;
}> {
  const { requestId, actorUser, rejectionReason } = params;
  if (!canApproveCreditNoteDiscount(actorUser.role)) {
    return {
      success: false,
      statusCode: 403,
      error: 'Access Denied: Only Admin or Sub-Admin can reject Discount & Credit Note requests.',
    };
  }
  const cleanReason = (rejectionReason || '').trim();
  if (!cleanReason) {
    return {
      success: false,
      statusCode: 400,
      error: 'A rejection reason is required when rejecting a Discount / Credit Note request.',
    };
  }

  const db = getFirestoreDb();
  if (db) {
    try {
      const [reqSnap, invSnap] = await Promise.all([
        getDocs(collection(db, 'credit_note_requests')),
        getDocs(collection(db, 'invoices')),
      ]);
      inMemoryDb.creditNoteRequests = reqSnap.docs.map((d) => ({ ...(d.data() as CreditNoteRequest), id: (d.data() as any).id || d.id }));
      inMemoryDb.invoices = invSnap.docs.map((d) => d.data() as Invoice);
    } catch (err) {
      console.warn('[DATABASE] Firestore refresh before CN rejection failed, using cached state:', err);
    }
  }

  const reqIdx = (inMemoryDb.creditNoteRequests || []).findIndex((r) => r.id === requestId);
  if (reqIdx < 0) {
    return { success: false, statusCode: 404, error: `Credit Note request ${requestId} not found.` };
  }

  const reqItem = inMemoryDb.creditNoteRequests[reqIdx];
  if (reqItem.status !== 'PENDING_ADMIN_APPROVAL') {
    return {
      success: false,
      statusCode: 400,
      error: `Request ${reqItem.credit_note_number || reqItem.id} is already ${reqItem.status}.`,
    };
  }

  const now = new Date().toISOString();
  const updatedReq: CreditNoteRequest = stripUndefined({
    ...reqItem,
    status: 'REJECTED',
    reviewed_by_user_id: actorUser.id,
    reviewed_by_name: actorUser.name,
    reviewed_by_role: actorUser.role,
    reviewed_at: now,
    rejection_reason: cleanReason,
  });
  inMemoryDb.creditNoteRequests[reqIdx] = updatedReq;

  const invIdx = inMemoryDb.invoices.findIndex((i) => i.id === reqItem.invoice_id);
  const existingInv = invIdx >= 0 ? inMemoryDb.invoices[invIdx] : undefined;
  let updatedInvoice: Invoice | undefined;
  if (existingInv && invIdx >= 0) {
    const grossRestored = Math.max(0, Number(existingInv.gross_amount ?? existingInv.total_amount ?? reqItem.gross_amount) || 0);
    const hasPriorApprovedCN = Boolean(existingInv.is_credit_note_discount && Number(existingInv.credit_note_discount_amount) > 0);
    updatedInvoice = stripUndefined({
      ...existingInv,
      total_amount: hasPriorApprovedCN
        ? Math.max(0, Math.round((grossRestored - (Number(existingInv.credit_note_discount_amount) || 0)) * 100) / 100)
        : grossRestored,
      discount_type: hasPriorApprovedCN ? existingInv.discount_type : 'NONE',
      discount_value: hasPriorApprovedCN ? existingInv.discount_value : 0,
      is_locked: false,
      discount_approval_status: 'REJECTED',
      pending_discount_request_id: null,
      pending_discount_amount: null,
      pending_discount_type: null,
      pending_discount_value: null,
      pending_credit_note_number: null,
      pending_discount_reason: null,
      discount_rejected_reason: cleanReason,
    });
    inMemoryDb.invoices[invIdx] = updatedInvoice;
  }

  const notif: WorkflowNotification = stripUndefined({
    id: `notif_cn_rej_${updatedReq.id}_${Date.now()}`,
    timestamp: now,
    created_at: now,
    tenant_id: reqItem.tenant_id || 'tenant_ms_enterprises',
    title: `Discount / Credit Note Rejected: ${reqItem.credit_note_number}`,
    message: `${actorUser.name} rejected ₹${(Number(reqItem.requested_discount_amount ?? reqItem.discount_amount) || 0).toLocaleString('en-IN')} discount request on Invoice #${reqItem.invoice_number}. Reason: ${cleanReason}`,
    type: 'CREDIT_NOTE_REJECTED',
    target_roles: ['BILLING', 'ADMIN', 'SUB_ADMIN'],
    target_user_id: reqItem.requested_by_user_id,
    related_entity_id: updatedReq.id,
    related_entity_type: 'CREDIT_NOTE_REQUEST',
    retailer_name: reqItem.party_name,
    is_read: false,
  });
  inMemoryDb.workflowNotifications = [notif, ...(inMemoryDb.workflowNotifications || [])];

  if (db) {
    await Promise.all([
      setDoc(doc(db, 'credit_note_requests', updatedReq.id), updatedReq, { merge: true }),
      updatedInvoice ? setDoc(doc(db, 'invoices', updatedInvoice.id), updatedInvoice, { merge: true }) : Promise.resolve(),
      setDoc(doc(db, 'workflow_notifications', notif.id), notif, { merge: true }),
    ]);
  }

  return {
    success: true,
    request: updatedReq,
    invoice: updatedInvoice,
  };
}

// ---------------------------------------------------------------------------
// B2B PAYMENT VERIFICATION & ANTI-FORGERY MISMATCH AUDIT ENDPOINT SERVICE
// ---------------------------------------------------------------------------

export async function verifyB2BPaymentInDb(params: {
  paymentId: string;
  actorUser: User;
  action?: 'VERIFY' | 'REJECT_SHORT_RECEIPT';
  verifiedAmount?: number;
  mismatchReason?: string | null;
  verificationNote?: string | null;
  rejectionReason?: string | null;
  allocations?: PaymentAllocation[];
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  payment?: Payment;
  pendingAdminApproval?: boolean;
  ledgerEntry?: PartyLedgerEntry;
  auditEntry?: PaymentAuditLogEntry;
}> {
  const { paymentId, actorUser, action = 'VERIFY' } = params;
  if (!canVerifyB2BPayments(actorUser.role)) {
    return {
      success: false,
      statusCode: 403,
      error: 'Access Denied: Only Accountant, Sub-Admin, or Admin can verify payments.',
    };
  }

  const db = getFirestoreDb();
  if (db) {
    try {
      const [paySnap, invSnap, ordSnap, ledgerSnap, usersSnap, distSnap, retSnap] = await Promise.all([
        getDocs(collection(db, 'payments')),
        getDocs(collection(db, 'invoices')),
        getDocs(collection(db, 'orders')),
        getDocs(collection(db, 'party_ledger')),
        getDocs(collection(db, 'users')),
        getDocs(collection(db, 'distributors')),
        getDocs(collection(db, 'retailers')),
      ]);
      inMemoryDb.users = usersSnap.docs.map((d) => normalizeServerUser(d.id, d.data()));
      inMemoryDb.distributors = distSnap.docs.map((d) => d.data() as DistributorInstitution);
      inMemoryDb.retailers = retSnap.docs.map((d) => d.data() as Retailer);
      inMemoryDb.payments = paySnap.docs.map((d) =>
        normalizeServerPayment(d.id, d.data(), inMemoryDb.users, inMemoryDb.distributors, inMemoryDb.retailers)
      );
      inMemoryDb.invoices = invSnap.docs.map((d) => d.data() as Invoice);
      inMemoryDb.orders = deduplicateOrders(
        ordSnap.docs.map((d) => normalizeServerOrder(d.id, d.data(), inMemoryDb.users, inMemoryDb.distributors))
      );
      inMemoryDb.partyLedger = ledgerSnap.docs.map((d) => ({
        ...(d.data() as PartyLedgerEntry),
        id: (d.data() as any).id || d.id,
      }));
    } catch (err) {
      console.warn('[DATABASE] Firestore refresh before payment verify failed, using cached state:', err);
    }
  }

  const payIdx = inMemoryDb.payments.findIndex((p) => p.id === paymentId);
  if (payIdx < 0) {
    return { success: false, statusCode: 404, error: `Payment ${paymentId} not found.` };
  }
  const payment = inMemoryDb.payments[payIdx];
  if (normalizePaymentStatusValue(payment.status) === 'VERIFIED') {
    return {
      success: false,
      statusCode: 400,
      error: 'Payment is already verified and permanently locked.',
    };
  }

  const now = new Date().toISOString();
  const submittedAmount = Math.max(0, Math.round((Number(payment.submitted_amount ?? payment.amount) || 0) * 100) / 100);
  const resolvedPartyName =
    resolveServerPartyName(payment.retailer_id, payment.retailer_name || payment.remitted_by_name) ||
    'Customer Account';
  const submitterUserId =
    payment.submitted_by_user_id || payment.collector_id || payment.remitted_by_user_id || payment.retailer_id || undefined;
  const tenantId = payment.tenant_id || actorUser.tenant_id || 'tenant_ms_enterprises';

  if (action === 'REJECT_SHORT_RECEIPT') {
    if (!canApproveCreditNoteDiscount(actorUser.role)) {
      return {
        success: false,
        statusCode: 403,
        error: 'Access Denied: Only Admin or Sub-Admin can reject short-receipt approval requests.',
      };
    }
    const cleanReason = String(params.rejectionReason || '').trim();
    if (!cleanReason) {
      return { success: false, statusCode: 400, error: 'Rejection reason is required.' };
    }

    const auditEntry: PaymentAuditLogEntry = stripUndefined({
      id: `pal_rej_${payment.id}_${Date.now()}`,
      payment_id: payment.id,
      tenant_id: tenantId,
      action: 'ADMIN_REJECTED_SHORT_RECEIPT',
      actor_user_id: actorUser.id,
      actor_name: actorUser.name,
      actor_role: actorUser.role,
      submitted_amount: submittedAmount,
      verified_amount: payment.verified_amount ?? undefined,
      variance: payment.amount_variance ?? undefined,
      mismatch_reason: payment.mismatch_reason ?? null,
      verification_note: cleanReason,
      previous_status: payment.status,
      next_status: 'FLAGGED',
      created_at: now,
    });

    const updatedPayment: Payment = stripUndefined({
      ...payment,
      amount: submittedAmount,
      submitted_amount: submittedAmount,
      status: 'FLAGGED',
      discrepancy_status: 'SHORT_RECEIPT_REJECTED',
      flag_reason: `Admin Rejected Short Receipt: ${cleanReason}`,
      verification_audit_log: [...(payment.verification_audit_log || []), auditEntry],
    });
    inMemoryDb.payments[payIdx] = updatedPayment;

    const notif: WorkflowNotification = stripUndefined({
      id: `notif_pay_rej_${payment.id}_${Date.now()}`,
      timestamp: now,
      created_at: now,
      tenant_id: tenantId,
      title: `Short Receipt Request Rejected — #${payment.payment_number}`,
      message: `${actorUser.name} rejected short-receipt request for Payment #${payment.payment_number} (${resolvedPartyName}). Reason: ${cleanReason}`,
      type: 'PAYMENT_SHORT_RECEIPT_REJECTED',
      target_roles: ['ACCOUNTANT', 'ADMIN', 'SUB_ADMIN'],
      target_user_id: payment.short_receipt_requested_by_user_id || submitterUserId,
      related_entity_id: payment.id,
      related_entity_type: 'PAYMENT',
      retailer_name: resolvedPartyName,
      is_read: false,
    });
    inMemoryDb.workflowNotifications = [notif, ...(inMemoryDb.workflowNotifications || [])];

    if (db) {
      await Promise.all([
        setDoc(doc(db, 'payments', updatedPayment.id), updatedPayment, { merge: true }),
        setDoc(doc(db, 'payment_audit_logs', auditEntry.id), auditEntry, { merge: true }),
        setDoc(doc(db, 'workflow_notifications', notif.id), notif, { merge: true }),
      ]);
    }

    return { success: true, payment: updatedPayment, auditEntry };
  }

  const duplicateRef = findDuplicatePaymentReference({
    payments: inMemoryDb.payments,
    paymentMode: payment.payment_mode,
    referenceNumber: payment.reference_number || payment.utr_number,
    excludePaymentId: payment.id,
    tenantId,
  });
  if (duplicateRef) {
    return {
      success: false,
      statusCode: 409,
      error: `Duplicate Reference / UTR "${payment.reference_number || payment.utr_number}" already exists on Payment #${duplicateRef.payment_number}.`,
    };
  }

  const proposedAmount = Math.round((Number(params.verifiedAmount ?? payment.verified_amount ?? submittedAmount) || 0) * 100) / 100;
  if (proposedAmount <= 0) {
    return { success: false, statusCode: 400, error: 'Verified amount must be greater than zero.' };
  }

  const evaluation = evaluatePaymentVerificationMismatch({
    submittedAmount,
    verifiedAmount: proposedAmount,
    actorRole: actorUser.role,
  });
  const cleanReason = String(params.mismatchReason ?? payment.mismatch_reason ?? '').trim();
  const cleanNote = String(params.verificationNote ?? payment.verification_note ?? '').trim();
  if (evaluation.hasMismatch && !cleanReason) {
    return {
      success: false,
      statusCode: 400,
      error: 'A mismatch reason is required whenever verified amount differs from submitted amount.',
    };
  }

  const auditAction: PaymentAuditLogEntry['action'] = evaluation.requiresAdminApproval
    ? 'SUBMITTED_SHORT_RECEIPT_FOR_APPROVAL'
    : evaluation.isShortReceipt
      ? 'ADMIN_APPROVED_SHORT_RECEIPT'
      : evaluation.isOverReceipt
        ? 'VERIFIED_OVER_RECEIPT'
        : 'VERIFIED_EXACT';

  const auditEntry: PaymentAuditLogEntry = stripUndefined({
    id: `pal_${payment.id}_${Date.now()}`,
    payment_id: payment.id,
    tenant_id: tenantId,
    action: auditAction,
    actor_user_id: actorUser.id,
    actor_name: actorUser.name,
    actor_role: actorUser.role,
    submitted_amount: submittedAmount,
    verified_amount: evaluation.verifiedAmount,
    variance: evaluation.variance,
    mismatch_reason: evaluation.hasMismatch ? cleanReason : null,
    verification_note: cleanNote || null,
    previous_status: payment.status,
    next_status: evaluation.nextStatus,
    created_at: now,
  });

  const nextAuditTrail = [...(payment.verification_audit_log || []), auditEntry];

  if (evaluation.requiresAdminApproval) {
    const pendingPayment: Payment = stripUndefined({
      ...payment,
      retailer_name: resolvedPartyName,
      amount: submittedAmount,
      submitted_amount: submittedAmount,
      verified_amount: evaluation.verifiedAmount,
      amount_variance: evaluation.variance,
      mismatch_reason: cleanReason,
      verification_note: cleanNote || null,
      discrepancy_status: 'SHORT_RECEIPT_APPROVAL',
      status: 'PENDING_ADMIN_APPROVAL',
      flag_reason: null,
      short_receipt_requested_by_user_id: actorUser.id,
      short_receipt_requested_by_name: actorUser.name,
      short_receipt_requested_at: now,
      verification_audit_log: nextAuditTrail,
    });
    inMemoryDb.payments[payIdx] = pendingPayment;

    const notifs: WorkflowNotification[] = [
      stripUndefined({
        id: `notif_pay_short_${payment.id}_${Date.now()}`,
        timestamp: now,
        created_at: now,
        tenant_id: tenantId,
        title: `Short-Receipt Verification Approval Needed — #${payment.payment_number}`,
        message: `${actorUser.name} (${actorUser.role}) flagged short receipt for ${resolvedPartyName}: Submitted ₹${submittedAmount.toLocaleString('en-IN')}, Verified ₹${evaluation.verifiedAmount.toLocaleString('en-IN')}. Reason: ${cleanReason}.`,
        type: 'PAYMENT_SHORT_RECEIPT_PENDING',
        target_roles: ['ADMIN', 'SUB_ADMIN'],
        related_entity_id: payment.id,
        related_entity_type: 'PAYMENT',
        retailer_name: resolvedPartyName,
        is_read: false,
      }),
    ];
    if (submitterUserId) {
      notifs.push(
        stripUndefined({
          id: `notif_pay_sub_${payment.id}_${Date.now()}`,
          timestamp: now,
          created_at: now,
          tenant_id: tenantId,
          title: `Payment Under Admin Review — #${payment.payment_number}`,
          message: `Your payment #${payment.payment_number} (Submitted ₹${submittedAmount.toLocaleString('en-IN')}) is pending Admin review at ₹${evaluation.verifiedAmount.toLocaleString('en-IN')}.`,
          type: 'PAYMENT_SHORT_RECEIPT_PENDING',
          target_roles: ['DISTRIBUTOR', 'COMMISSION_AGENT', 'SALES_EXECUTIVE', 'ADMIN'],
          target_user_id: submitterUserId,
          related_entity_id: payment.id,
          related_entity_type: 'PAYMENT',
          retailer_name: resolvedPartyName,
          is_read: false,
        })
      );
    }
    inMemoryDb.workflowNotifications = [...notifs, ...(inMemoryDb.workflowNotifications || [])];

    if (db) {
      await Promise.all([
        setDoc(doc(db, 'payments', pendingPayment.id), pendingPayment, { merge: true }),
        setDoc(doc(db, 'payment_audit_logs', auditEntry.id), auditEntry, { merge: true }),
        ...notifs.map((n) => setDoc(doc(db, 'workflow_notifications', n.id), n, { merge: true })),
      ]);
    }

    return {
      success: true,
      payment: pendingPayment,
      pendingAdminApproval: true,
      auditEntry,
    };
  }

  // Verified path
  const verifiedPayment: Payment = stripUndefined({
    ...payment,
    retailer_name: resolvedPartyName,
    amount: evaluation.verifiedAmount,
    submitted_amount: submittedAmount,
    verified_amount: evaluation.verifiedAmount,
    amount_variance: evaluation.variance,
    mismatch_reason: evaluation.hasMismatch ? cleanReason : null,
    verification_note: cleanNote || null,
    discrepancy_status: evaluation.discrepancyStatus,
    status: 'VERIFIED',
    allocations: Array.isArray(params.allocations) && params.allocations.length > 0 ? params.allocations : payment.allocations,
    flag_reason: null,
    verified_by_user_id: actorUser.id,
    verified_at: now,
    verification_audit_log: nextAuditTrail,
  });
  inMemoryDb.payments[payIdx] = verifiedPayment;

  let createdLedgerEntry: PartyLedgerEntry | undefined;
  const duplicateDocIdsToDelete: string[] = [];
  const partyId = verifiedPayment.retailer_id;
  if (verifiedPayment.payment_purpose !== 'SALES_REP_REMITTANCE' && partyId) {
    const defaultLimit = inMemoryDb.tenantSettings[tenantId]?.credit_limit_default ?? 50000;
    const partyRecords = buildPartyCreditRecords({
      retailers: inMemoryDb.retailers.filter((r) => !tenantId || r.tenant_id === tenantId),
      distributors: inMemoryDb.distributors.filter((d) => !tenantId || d.tenant_id === tenantId),
      users: inMemoryDb.users.filter((u) => !tenantId || u.tenant_id === tenantId),
      orders: inMemoryDb.orders.filter((o) => !tenantId || o.tenant_id === tenantId),
      invoices: inMemoryDb.invoices.filter((i) => !tenantId || i.tenant_id === tenantId),
      payments: inMemoryDb.payments.filter((p) => !tenantId || p.tenant_id === tenantId),
      defaultCreditLimit: defaultLimit,
    });
    const matchedParty = partyRecords.find((p) => p.matchIds.includes(partyId));
    const canonicalIdentity = resolveCanonicalPartyIdentityForLedger({
      rawPartyId: matchedParty?.id || partyId,
      users: inMemoryDb.users.filter((u) => !tenantId || u.tenant_id === tenantId),
      distributors: inMemoryDb.distributors.filter((d) => !tenantId || d.tenant_id === tenantId),
      retailers: inMemoryDb.retailers.filter((r) => !tenantId || r.tenant_id === tenantId),
      fallbackName: matchedParty?.name || resolvedPartyName,
      fallbackKind: matchedParty?.partyKind || 'USER',
      existingUserCode: matchedParty?.code,
      tenantId,
    });
    const ledgerId = `pl_pay_${verifiedPayment.id}`;
    const upperPayNum = verifiedPayment.payment_number
      ? String(verifiedPayment.payment_number).trim().toUpperCase()
      : '';

    const relatedDocs = (inMemoryDb.partyLedger || []).filter((e) => {
      if (e.id === ledgerId) return true;
      const t = String(e.entry_type || '').toUpperCase();
      if (t !== 'PAYMENT_CREDIT' && t !== 'CREDIT') return false;
      const ePayNum = (e.payment_number || extractPaymentNumberFromText(e.notes) || '').trim().toUpperCase();
      return Boolean(
        e.payment_id === verifiedPayment.id ||
          (upperPayNum && ePayNum && ePayNum === upperPayNum)
      );
    });

    const existingCanonical = relatedDocs.find((e) => e.id === ledgerId);
    relatedDocs.forEach((d) => {
      if (d.id && d.id !== ledgerId) {
        duplicateDocIdsToDelete.push(d.id);
      }
    });

    createdLedgerEntry = stripUndefined({
      ...(existingCanonical || {}),
      id: ledgerId,
      tenant_id: tenantId,
      party_id: canonicalIdentity.partyId || matchedParty?.id || partyId,
      user_code: canonicalIdentity.userCode ?? matchedParty?.code ?? null,
      party_kind: canonicalIdentity.partyKind || matchedParty?.partyKind || 'USER',
      party_name: canonicalIdentity.partyName || matchedParty?.name || resolvedPartyName,
      entry_type: 'PAYMENT_CREDIT',
      payment_id: verifiedPayment.id,
      payment_number: verifiedPayment.payment_number || null,
      debit_amount: 0,
      credit_amount: evaluation.verifiedAmount,
      balance_after: matchedParty?.total_liability ?? -evaluation.verifiedAmount,
      credit_limit_snapshot: matchedParty?.credit_limit ?? 0,
      remaining_credit_after: matchedParty?.remaining_credit ?? 0,
      fund_shortage_after: matchedParty?.fund_shortage ?? 0,
      is_credit_note_discount: false,
      credit_note_number: null,
      notes:
        existingCanonical?.notes ||
        formatCleanPaymentDescription({
          paymentMode: verifiedPayment.payment_mode,
          referenceNumber: verifiedPayment.reference_number,
          submittedAmount,
          verifiedAmount: evaluation.verifiedAmount,
        }),
      created_by_user_id: existingCanonical?.created_by_user_id || actorUser.id,
      created_by_name: existingCanonical?.created_by_name || actorUser.name,
      created_at: existingCanonical?.created_at || now,
    });

    const removeSet = new Set([ledgerId, ...duplicateDocIdsToDelete]);
    inMemoryDb.partyLedger = [
      createdLedgerEntry,
      ...(inMemoryDb.partyLedger || []).filter((e) => !removeSet.has(e.id)),
    ];

    if (matchedParty) {
      inMemoryDb.users.forEach((u) => {
        if (isCreditTrackedUserRole(u.role) && matchedParty.matchIds.includes(u.id)) {
          u.current_outstanding = matchedParty.total_liability;
          u.utilized_credit = matchedParty.total_liability;
          u.available_credit = matchedParty.remaining_credit;
          u.remaining_credit = matchedParty.remaining_credit;
          u.fund_shortage = matchedParty.fund_shortage;
        }
      });
    }
  }

  let updatedInvoicesFromPayment: Invoice[] = [];
  let changedMarginEntries: CfsMarginLedgerEntry[] = [];
  if (verifiedPayment.payment_purpose !== 'SALES_REP_REMITTANCE') {
    const invUpdate = applyVerifiedPaymentToServerInvoices(verifiedPayment, verifiedPayment.allocations);
    updatedInvoicesFromPayment = invUpdate.updatedInvoices;
    if (invUpdate.appliedAllocations.length > 0) {
      verifiedPayment.allocations = invUpdate.appliedAllocations;
      inMemoryDb.payments[payIdx] = verifiedPayment;
    }
    changedMarginEntries = syncDbCfsMarginLedgerWithInvoices(now);
  }

  if (db) {
    await Promise.all([
      setDoc(doc(db, 'payments', verifiedPayment.id), verifiedPayment, { merge: true }),
      setDoc(doc(db, 'payment_audit_logs', auditEntry.id), auditEntry, { merge: true }),
      createdLedgerEntry
        ? setDoc(doc(db, 'party_ledger', createdLedgerEntry.id), createdLedgerEntry, { merge: true })
        : Promise.resolve(),
      ...updatedInvoicesFromPayment.map((inv) => setDoc(doc(db, 'invoices', inv.id), stripUndefined(inv), { merge: true })),
      ...changedMarginEntries.map((me) => setDoc(doc(db, 'cfs_margin_ledger', me.id), stripUndefined(me), { merge: true })),
      ...duplicateDocIdsToDelete.map((dupId) =>
        deleteDoc(doc(db, 'party_ledger', dupId)).catch(() => {})
      ),
    ]);
  }

  const affectedUserIds: Array<string | null | undefined> = [
    verifiedPayment.retailer_id,
    ...changedMarginEntries.map((me) => me.cfs_user_id),
  ];
  await publishDbAccountSummaryForUserIds(affectedUserIds, tenantId, now);

  return {
    success: true,
    payment: verifiedPayment,
    pendingAdminApproval: false,
    ledgerEntry: createdLedgerEntry,
    auditEntry,
  };
}

export async function createB2BPaymentInDb(params: {
  payment: Payment;
  actorUser: User;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  payment?: Payment;
  ledgerEntry?: PartyLedgerEntry;
}> {
  const { payment, actorUser } = params;
  if (!payment || !payment.id) {
    return { success: false, statusCode: 400, error: 'Payment payload or id is missing.' };
  }

  const tenantId = payment.tenant_id || actorUser.tenant_id || 'tenant_ms_enterprises';
  const duplicateRef = findDuplicatePaymentReference({
    payments: inMemoryDb.payments || [],
    paymentMode: payment.payment_mode,
    referenceNumber: payment.reference_number || payment.utr_number,
    excludePaymentId: payment.id,
    tenantId,
  });
  if (duplicateRef) {
    return {
      success: false,
      statusCode: 409,
      error: `Duplicate Reference / UTR "${payment.reference_number || payment.utr_number}" already recorded on Payment #${duplicateRef.payment_number}.`,
    };
  }

  const sanitizedStatus: Payment['status'] =
    payment.payment_purpose !== 'SALES_REP_REMITTANCE' &&
    normalizePaymentStatusValue(payment.status) === 'VERIFIED' &&
    !canVerifyB2BPayments(actorUser.role)
      ? 'PENDING'
      : normalizePaymentStatusValue(payment.status);

  const resolvedPaymentNumber = isLegacyRandomDocNumber(payment.payment_number, 'PAY')
    ? await nextSequentialDocNumber({ tenantId, docType: 'PAY' })
    : String(payment.payment_number).trim();
  const resolvedPartyName =
    resolveServerPartyName(payment.retailer_id, payment.retailer_name || payment.remitted_by_name) ||
    'Customer Account';
  const normalizedPay = stripUndefined(
    normalizeServerPayment(
      payment.id,
      {
        ...payment,
        tenant_id: tenantId,
        payment_number: resolvedPaymentNumber,
        retailer_name: resolvedPartyName,
        status: sanitizedStatus,
      },
      inMemoryDb.users,
      inMemoryDb.distributors,
      inMemoryDb.retailers
    )
  );

  const existingIdx = (inMemoryDb.payments || []).findIndex((p) => p.id === normalizedPay.id);
  if (existingIdx >= 0) {
    inMemoryDb.payments[existingIdx] = normalizedPay;
  } else {
    inMemoryDb.payments = [normalizedPay, ...(inMemoryDb.payments || [])];
  }

  let createdLedgerEntry: PartyLedgerEntry | undefined;
  const duplicateDocIdsToDelete: string[] = [];
  if (
    normalizedPay.status === 'VERIFIED' &&
    normalizedPay.payment_purpose !== 'SALES_REP_REMITTANCE' &&
    normalizedPay.retailer_id
  ) {
    const defaultLimit = inMemoryDb.tenantSettings[tenantId]?.credit_limit_default ?? DEFAULT_PARTY_CREDIT_LIMIT;
    const partyRecords = buildPartyCreditRecords({
      retailers: inMemoryDb.retailers.filter((r) => !tenantId || r.tenant_id === tenantId),
      distributors: inMemoryDb.distributors.filter((d) => !tenantId || d.tenant_id === tenantId),
      users: inMemoryDb.users.filter((u) => !tenantId || u.tenant_id === tenantId),
      orders: inMemoryDb.orders.filter((o) => !tenantId || o.tenant_id === tenantId),
      invoices: inMemoryDb.invoices.filter((i) => !tenantId || i.tenant_id === tenantId),
      payments: inMemoryDb.payments.filter((p) => !tenantId || p.tenant_id === tenantId),
      defaultCreditLimit: defaultLimit,
    });
    const matchedParty = partyRecords.find((p) => p.matchIds.includes(normalizedPay.retailer_id!));
    const canonicalIdentity = resolveCanonicalPartyIdentityForLedger({
      rawPartyId: normalizedPay.retailer_id,
      users: inMemoryDb.users.filter((u) => !tenantId || u.tenant_id === tenantId),
      distributors: inMemoryDb.distributors.filter((d) => !tenantId || d.tenant_id === tenantId),
      retailers: inMemoryDb.retailers.filter((r) => !tenantId || r.tenant_id === tenantId),
      fallbackName: matchedParty?.name || resolvedPartyName,
      fallbackKind: matchedParty?.partyKind || 'USER',
      existingUserCode: matchedParty?.code,
      tenantId,
    });
    const ledgerId = `pl_pay_${normalizedPay.id}`;
    const upperPayNum = normalizedPay.payment_number
      ? String(normalizedPay.payment_number).trim().toUpperCase()
      : '';
    const relatedDocs = (inMemoryDb.partyLedger || []).filter((e) => {
      if (e.id === ledgerId) return true;
      const t = String(e.entry_type || '').toUpperCase();
      if (t !== 'PAYMENT_CREDIT' && t !== 'CREDIT') return false;
      const ePayNum = (e.payment_number || extractPaymentNumberFromText(e.notes) || '').trim().toUpperCase();
      return Boolean(
        e.payment_id === normalizedPay.id || (upperPayNum && ePayNum && ePayNum === upperPayNum)
      );
    });
    relatedDocs.forEach((d) => {
      if (d.id && d.id !== ledgerId) duplicateDocIdsToDelete.push(d.id);
    });

    const verifiedAmt = Math.max(
      0,
      Math.round((Number(normalizedPay.verified_amount ?? normalizedPay.amount) || 0) * 100) / 100
    );
    createdLedgerEntry = stripUndefined({
      id: ledgerId,
      tenant_id: tenantId,
      party_id: canonicalIdentity.partyId || matchedParty?.id || normalizedPay.retailer_id,
      user_code: canonicalIdentity.userCode ?? matchedParty?.code ?? null,
      party_kind: canonicalIdentity.partyKind || matchedParty?.partyKind || 'USER',
      party_name: canonicalIdentity.partyName || matchedParty?.name || resolvedPartyName,
      entry_type: 'PAYMENT_CREDIT',
      payment_id: normalizedPay.id,
      payment_number: normalizedPay.payment_number || null,
      debit_amount: 0,
      credit_amount: verifiedAmt,
      balance_after: matchedParty?.total_liability ?? -verifiedAmt,
      credit_limit_snapshot: matchedParty?.credit_limit ?? 0,
      remaining_credit_after: matchedParty?.remaining_credit ?? 0,
      fund_shortage_after: matchedParty?.fund_shortage ?? 0,
      is_credit_note_discount: false,
      credit_note_number: null,
      notes: formatCleanPaymentDescription({
        paymentMode: normalizedPay.payment_mode,
        referenceNumber: normalizedPay.reference_number,
        submittedAmount: normalizedPay.submitted_amount ?? normalizedPay.amount,
        verifiedAmount: normalizedPay.verified_amount ?? normalizedPay.amount,
      }),
      created_by_user_id: normalizedPay.verified_by_user_id || actorUser.id,
      created_by_name: normalizedPay.collector_name || actorUser.name,
      created_at: ensureFullISO(normalizedPay.verified_at || normalizedPay.created_at || normalizedPay.payment_date),
    });

    const removeSet = new Set([ledgerId, ...duplicateDocIdsToDelete]);
    inMemoryDb.partyLedger = [
      createdLedgerEntry,
      ...(inMemoryDb.partyLedger || []).filter((e) => !removeSet.has(e.id)),
    ];
  }

  let updatedInvoicesFromPayment: Invoice[] = [];
  let changedMarginEntries: CfsMarginLedgerEntry[] = [];
  if (
    normalizedPay.status === 'VERIFIED' &&
    normalizedPay.payment_purpose !== 'SALES_REP_REMITTANCE'
  ) {
    const invUpdate = applyVerifiedPaymentToServerInvoices(normalizedPay, normalizedPay.allocations);
    updatedInvoicesFromPayment = invUpdate.updatedInvoices;
    if (invUpdate.appliedAllocations.length > 0) {
      normalizedPay.allocations = invUpdate.appliedAllocations;
      const pIdx = inMemoryDb.payments.findIndex((p) => p.id === normalizedPay.id);
      if (pIdx >= 0) inMemoryDb.payments[pIdx] = normalizedPay;
    }
    changedMarginEntries = syncDbCfsMarginLedgerWithInvoices(new Date().toISOString());
  }

  const db = getFirestoreDb();
  if (db) {
    await Promise.all([
      setDoc(doc(db, 'payments', normalizedPay.id), normalizedPay, { merge: true }),
      createdLedgerEntry
        ? setDoc(doc(db, 'party_ledger', createdLedgerEntry.id), createdLedgerEntry, { merge: true })
        : Promise.resolve(),
      ...updatedInvoicesFromPayment.map((inv) => setDoc(doc(db, 'invoices', inv.id), stripUndefined(inv), { merge: true })),
      ...changedMarginEntries.map((me) => setDoc(doc(db, 'cfs_margin_ledger', me.id), stripUndefined(me), { merge: true })),
      ...duplicateDocIdsToDelete.map((dupId) =>
        deleteDoc(doc(db, 'party_ledger', dupId)).catch(() => {})
      ),
    ]);
  }

  const affectedUserIds: Array<string | null | undefined> = [
    normalizedPay.retailer_id,
    ...changedMarginEntries.map((me) => me.cfs_user_id),
  ];
  await publishDbAccountSummaryForUserIds(affectedUserIds, tenantId);

  return {
    success: true,
    payment: normalizedPay,
    ledgerEntry: createdLedgerEntry,
  };
}

// ---------------------------------------------------------------------------
// DISPATCHER TYPO CORRECTION REQUESTS (MAKER-CHECKER ATOMIC CASCADE)
// ---------------------------------------------------------------------------

export async function getDbStockCorrectionRequests(tenantId?: string): Promise<StockCorrectionRequest[]> {
  const db = getFirestoreDb();
  if (db) {
    try {
      const snap = await getDocs(collection(db, 'stock_correction_requests'));
      const live = snap.docs
        .map((d) => normalizeStockCorrectionRequest(d.id, d.data()))
        .sort((a, b) => new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime());
      inMemoryDb.stockCorrectionRequests = live;
      return tenantId ? live.filter((r) => !r.tenant_id || r.tenant_id === tenantId) : live;
    } catch (err) {
      console.warn('[DATABASE] Live stock_correction_requests fetch fallback:', err);
    }
  }
  const cached = inMemoryDb.stockCorrectionRequests || [];
  return tenantId ? cached.filter((r) => !r.tenant_id || r.tenant_id === tenantId) : cached;
}

export async function createStockCorrectionRequestInDb(params: {
  request: Partial<StockCorrectionRequest>;
  actorUser: User;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  request?: StockCorrectionRequest;
}> {
  const { request, actorUser } = params;
  if (!request || !request.sku_id) {
    return { success: false, statusCode: 400, error: 'SKU ID is required for a correction request.' };
  }
  const cleanReason = String(request.reason || '').trim();
  if (!cleanReason) {
    return { success: false, statusCode: 400, error: 'A mandatory reason is required for stock correction requests.' };
  }

  const now = new Date().toISOString();
  const reqId = request.id || `scr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const normalized = normalizeStockCorrectionRequest(reqId, {
    ...request,
    id: reqId,
    tenant_id: request.tenant_id || actorUser.tenant_id || 'tenant_ms_enterprises',
    dispatch_point_id: request.dispatch_point_id || actorUser.dispatch_point_id || UNMAPPED_DISPATCH_POINT_ID,
    reason: cleanReason,
    status: 'PENDING_ADMIN_APPROVAL',
    requested_by_user_id: actorUser.id,
    requested_by_name: actorUser.name,
    requested_by_role: actorUser.role,
    requested_at: now,
    created_at: now,
    updated_at: now,
  });

  if (normalized.delta_qty === 0) {
    return {
      success: false,
      statusCode: 400,
      error: 'Corrected quantity matches original quantity; no correction needed.',
    };
  }

  if (normalized.correction_type === 'INWARD') {
    const guard = validateDownwardInwardCorrection({
      dispatchPointId: normalized.dispatch_point_id,
      skuId: normalized.sku_id,
      originalInwardQty: normalized.original_qty,
      correctedInwardQty: normalized.corrected_qty,
      stockLedger: inMemoryDb.stockLedger || [],
    });
    if (!guard.allowed) {
      return { success: false, statusCode: 400, error: guard.reason };
    }
  } else {
    const targetOrder = normalized.order_id ? findDbOrderById(normalized.order_id) : undefined;
    const invGuard = validateDispatchCorrectionAgainstInvoice({
      order: targetOrder,
      invoices: inMemoryDb.invoices || [],
    });
    if (!invGuard.allowed) {
      return { success: false, statusCode: 400, error: invGuard.reason };
    }
  }

  inMemoryDb.stockCorrectionRequests = [
    normalized,
    ...(inMemoryDb.stockCorrectionRequests || []).filter((r) => r.id !== normalized.id),
  ];

  const notif: WorkflowNotification = stripUndefined({
    id: `notif_scr_pending_${normalized.id}`,
    timestamp: now,
    created_at: now,
    tenant_id: normalized.tenant_id,
    title: `Typo Correction Request — ${normalized.sku_name || normalized.sku_id}`,
    message: `${actorUser.name} requested ${normalized.correction_type} correction (${normalized.original_qty} → ${normalized.corrected_qty}) on ${normalized.reference_doc_number || normalized.reference_doc_id}. Reason: ${cleanReason}.`,
    type: 'STOCK_CORRECTION_PENDING',
    target_roles: ['ADMIN', 'SUB_ADMIN'],
    related_entity_id: normalized.id,
    related_entity_type: 'STOCK_CORRECTION_REQUEST',
    order_id: normalized.order_id || undefined,
    order_number: normalized.order_number || undefined,
    dispatch_point_id: normalized.dispatch_point_id,
    dispatch_point_name: normalized.dispatch_point_name || undefined,
    is_read: false,
  });
  inMemoryDb.workflowNotifications = [notif, ...(inMemoryDb.workflowNotifications || [])];

  const db = getFirestoreDb();
  if (db) {
    await Promise.all([
      setDoc(doc(db, 'stock_correction_requests', normalized.id), stripUndefined(normalized), { merge: true }),
      setDoc(doc(db, 'workflow_notifications', notif.id), notif, { merge: true }),
    ]);
  }

  return { success: true, request: normalized };
}

export async function approveStockCorrectionRequestInDb(params: {
  requestId: string;
  actorUser: User;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  request?: StockCorrectionRequest;
  ledgerEntry?: StockLedgerEntry;
  updatedOrder?: Order;
}> {
  const { requestId, actorUser } = params;
  if (!canApproveCreditNoteDiscount(actorUser.role)) {
    return {
      success: false,
      statusCode: 403,
      error: `Access Denied: Role ${actorUser.role} cannot approve Dispatcher typo corrections. Only ADMIN or SUB_ADMIN may approve.`,
    };
  }

  const db = getFirestoreDb();
  let reqObj = (inMemoryDb.stockCorrectionRequests || []).find((r) => r.id === requestId);
  if (!reqObj && db) {
    try {
      const snap = await getDoc(doc(db, 'stock_correction_requests', requestId));
      if (snap.exists()) {
        reqObj = normalizeStockCorrectionRequest(snap.id, snap.data());
      }
    } catch {
      // ignore
    }
  }
  if (!reqObj) {
    return { success: false, statusCode: 404, error: `Stock correction request ${requestId} not found.` };
  }
  if (reqObj.status !== 'PENDING_ADMIN_APPROVAL') {
    return {
      success: false,
      statusCode: 409,
      error: `Correction request is already ${reqObj.status}.`,
    };
  }

  const deltaQty = reqObj.corrected_qty - reqObj.original_qty;
  const now = new Date().toISOString();

  // Guard 1: Downward INWARD check
  if (reqObj.correction_type === 'INWARD') {
    const inwardGuard = validateDownwardInwardCorrection({
      dispatchPointId: reqObj.dispatch_point_id,
      skuId: reqObj.sku_id,
      originalInwardQty: reqObj.original_qty,
      correctedInwardQty: reqObj.corrected_qty,
      stockLedger: inMemoryDb.stockLedger || [],
    });
    if (!inwardGuard.allowed) {
      return { success: false, statusCode: 400, error: inwardGuard.reason };
    }
  }

  // Guard 2: Pre-invoice check for DISPATCH corrections
  let targetOrder: Order | undefined;
  if (reqObj.correction_type === 'DISPATCH' && reqObj.order_id) {
    targetOrder = findDbOrderById(reqObj.order_id);
    if (!targetOrder && db) {
      try {
        const ordSnap = await getDoc(doc(db, 'orders', reqObj.order_id));
        if (ordSnap.exists()) {
          targetOrder = normalizeServerOrder(ordSnap.id, ordSnap.data(), inMemoryDb.users, inMemoryDb.distributors);
        }
      } catch {
        // ignore
      }
    }
    const invGuard = validateDispatchCorrectionAgainstInvoice({
      order: targetOrder,
      invoices: inMemoryDb.invoices || [],
    });
    if (!invGuard.allowed) {
      return { success: false, statusCode: 400, error: invGuard.reason };
    }
  }

  // Cascade Step 1: Append immutable signed delta entry to stock_ledger
  const signedStockDelta = reqObj.correction_type === 'INWARD' ? deltaQty : -deltaQty;
  const ledgerEntryId = `stk_corr_${reqObj.id}`;
  const skuObj = inMemoryDb.skus.find((s) => s.id === reqObj!.sku_id);
  const correctionLedgerEntry: StockLedgerEntry = stripUndefined({
    id: ledgerEntryId,
    tenant_id: reqObj.tenant_id,
    dispatch_point_id: reqObj.dispatch_point_id,
    company_id: skuObj?.company_id || targetOrder?.company_id || undefined,
    sku_id: reqObj.sku_id,
    entry_type: reqObj.correction_type === 'INWARD' ? 'INWARD_CORRECTION' : 'DISPATCH_CORRECTION',
    quantity: Math.abs(deltaQty),
    delta_quantity: signedStockDelta,
    expected_quantity: reqObj.original_qty,
    variance_quantity: deltaQty,
    reference_doc_type: 'STOCK_CORRECTION',
    reference_doc_id: reqObj.reference_doc_number || reqObj.reference_doc_id,
    linked_order_id: reqObj.order_id || undefined,
    correction_request_id: reqObj.id,
    original_entry_id: reqObj.original_ledger_entry_id || null,
    timestamp: now,
    performed_by_user_id: actorUser.id,
    dispatcher_name: actorUser.name,
    notes: `${reqObj.correction_type} typo correction approved by ${actorUser.name}: ${reqObj.original_qty} → ${reqObj.corrected_qty} (${reqObj.reason})`,
    ack_status: 'RECEIVED',
  });

  inMemoryDb.stockLedger = [
    correctionLedgerEntry,
    ...(inMemoryDb.stockLedger || []).filter((e) => e.id !== correctionLedgerEntry.id),
  ];

  // Optional Cascade: update InwardReceipt item count if linked
  let updatedInwardReceipt: InwardReceipt | undefined;
  if (reqObj.correction_type === 'INWARD' && reqObj.inward_receipt_id) {
    const recIdx = (inMemoryDb.inwardReceipts || []).findIndex((r) => r.id === reqObj!.inward_receipt_id);
    if (recIdx >= 0) {
      const rec = inMemoryDb.inwardReceipts[recIdx];
      const nextItems = (rec.items || []).map((it) =>
        it.sku_id === reqObj!.sku_id ? { ...it, received_quantity: reqObj!.corrected_qty } : it
      );
      updatedInwardReceipt = stripUndefined({
        ...rec,
        items: nextItems,
        total_received_quantity: nextItems.reduce((s, it) => s + (Number(it.received_quantity) || 0), 0),
        updated_at: now,
      });
      inMemoryDb.inwardReceipts[recIdx] = updatedInwardReceipt;
    }
  }

  // Cascade Step 2: Update pre-invoice Order issued_qty + final_billable_amount + DispatchAllocation + SalesRep/Party Ledger + Notifications
  let updatedOrder: Order | undefined;
  let updatedAllocation: DispatchAllocation | undefined;
  let createdRepEntry: SalesRepRemittanceEntry | undefined;
  let updatedRepUser: User | undefined;
  let createdPartyEntry: PartyLedgerEntry | undefined;
  const emittedNotifs: WorkflowNotification[] = [];

  if (reqObj.correction_type === 'DISPATCH' && targetOrder) {
    const previousTotal = Math.round((Number(targetOrder.final_billable_amount ?? targetOrder.total_amount) || 0) * 100) / 100;
    const nextLines: OrderLine[] = (targetOrder.lines || []).map((l) => {
      if (l.sku_id !== reqObj!.sku_id) return l;
      const orderedQty = Number(l.ordered_qty ?? l.verified_quantity ?? l.quantity) || 0;
      const masterPtr = resolveMasterInclusivePtr(l, inMemoryDb.skus);
      return {
        ...l,
        ordered_qty: orderedQty,
        issued_qty: reqObj!.corrected_qty,
        issued_quantity: reqObj!.corrected_qty,
        unit_price: masterPtr,
        total: Math.round(reqObj!.corrected_qty * masterPtr * 100) / 100,
      };
    });

    const billingSummary = computeIssuedQtyBillingSummary(
      { lines: nextLines, total_amount: targetOrder.total_amount },
      inMemoryDb.skus
    );
    const summaryMap = new Map(billingSummary.lines.map((sl) => [sl.lineId, sl]));
    const finalizedLines: OrderLine[] = nextLines.map((l) => {
      const sLine = summaryMap.get(l.id);
      if (!sLine) return l;
      return {
        ...l,
        unit_price: sLine.masterPtr,
        total: sLine.lineGrossTotal,
        tax_rate: sLine.taxRate,
        gst_percent: sLine.taxRate,
        tax_amount: sLine.lineGstAmount,
        gst_amount: sLine.lineGstAmount,
        taxable_subtotal: sLine.lineTaxableSubtotal,
        is_tax_inclusive: true,
      };
    });

    updatedOrder = stripUndefined({
      ...targetOrder,
      lines: finalizedLines,
      ...(Array.isArray((targetOrder as any).items) ? { items: finalizedLines } : {}),
      final_billable_amount: billingSummary.finalBillableAmount,
      total_amount: billingSummary.finalBillableAmount,
      total_payable: billingSummary.finalBillableAmount,
      tax_amount: billingSummary.gstAmount,
      gst_amount: billingSummary.gstAmount,
      taxable_subtotal: billingSummary.taxableSubtotal,
      gross_subtotal: billingSummary.taxableSubtotal,
    });

    const ordIdx = inMemoryDb.orders.findIndex((o) => o.id === targetOrder!.id);
    if (ordIdx >= 0) {
      inMemoryDb.orders[ordIdx] = updatedOrder;
    }

    updatedAllocation = stripUndefined(
      buildDispatchAllocationFromOrder(
        updatedOrder,
        inMemoryDb.companies || [],
        inMemoryDb.skus || [],
        inMemoryDb.dispatchPoints || []
      )
    );
    inMemoryDb.dispatchAllocations = [
      updatedAllocation,
      ...(inMemoryDb.dispatchAllocations || []).filter(
        (da) => da.id !== updatedAllocation!.id && da.order_id !== updatedOrder!.id
      ),
    ];

    const financialDelta = Math.round((billingSummary.finalBillableAmount - previousTotal) * 100) / 100;
    const effSourceRole = resolveEffectiveOrderSourceRole(updatedOrder, inMemoryDb.users, inMemoryDb.distributors);

    if (financialDelta !== 0 && effSourceRole === 'SALES_EXECUTIVE' && isSalesRepOrderDispatchedForRemittance(updatedOrder)) {
      const repId = updatedOrder.created_by_user_id || updatedOrder.commission_agent_id;
      const rep = repId ? findDbUserById(repId) : undefined;
      if (rep) {
        const dpInfo = resolveDispatchPointDetailsForOrder(
          updatedOrder,
          inMemoryDb.companies,
          inMemoryDb.dispatchPoints
        );
        const liveRepSummary = computeSalesRepLivePendingRemittance({
          rep,
          orders: inMemoryDb.orders,
          payments: inMemoryDb.payments,
          remittanceLedger: inMemoryDb.salesRepRemittanceLedger || [],
          users: inMemoryDb.users,
        });
        const newPending = Math.max(0, Math.round((liveRepSummary.pendingRemittance + financialDelta) * 100) / 100);
        createdRepEntry = stripUndefined({
          id: `srl_corr_${reqObj.id}`,
          tenant_id: reqObj.tenant_id,
          sales_rep_id: rep.id,
          sales_rep_name: rep.name,
          entry_type: 'ADMIN_ADJUSTMENT',
          order_id: updatedOrder.id,
          order_number: updatedOrder.order_number,
          dispatch_point_id: dpInfo.id,
          dispatch_point_name: dpInfo.name,
          debit_amount: financialDelta > 0 ? financialDelta : 0,
          credit_amount: financialDelta < 0 ? Math.abs(financialDelta) : 0,
          balance_after: newPending,
          notes: `Dispatch qty typo correction approved for #${updatedOrder.order_number} (${reqObj.sku_name}: ${reqObj.original_qty} → ${reqObj.corrected_qty})`,
          created_by_user_id: actorUser.id,
          created_by_name: actorUser.name,
          created_at: now,
        });
        inMemoryDb.salesRepRemittanceLedger = [
          createdRepEntry,
          ...(inMemoryDb.salesRepRemittanceLedger || []).filter((e) => e.id !== createdRepEntry!.id),
        ];
        rep.pending_remittance = newPending;
        updatedRepUser = rep;
      }
    } else if (financialDelta !== 0 && updatedOrder.retailer_id) {
      const partyId = updatedOrder.retailer_id;
      const defaultLimit = inMemoryDb.tenantSettings[reqObj.tenant_id]?.credit_limit_default ?? 50000;
      const partyRecords = buildPartyCreditRecords({
        retailers: inMemoryDb.retailers.filter((r) => !reqObj!.tenant_id || r.tenant_id === reqObj!.tenant_id),
        distributors: inMemoryDb.distributors.filter((d) => !reqObj!.tenant_id || d.tenant_id === reqObj!.tenant_id),
        users: inMemoryDb.users.filter((u) => !reqObj!.tenant_id || u.tenant_id === reqObj!.tenant_id),
        orders: inMemoryDb.orders.filter((o) => !reqObj!.tenant_id || o.tenant_id === reqObj!.tenant_id),
        invoices: inMemoryDb.invoices.filter((i) => !reqObj!.tenant_id || i.tenant_id === reqObj!.tenant_id),
        payments: inMemoryDb.payments.filter((p) => !reqObj!.tenant_id || p.tenant_id === reqObj!.tenant_id),
        defaultCreditLimit: defaultLimit,
      });
      const matchedParty = partyRecords.find((p) => p.matchIds.includes(partyId));
      const canonicalIdentity = resolveCanonicalPartyIdentityForLedger({
        rawPartyId: matchedParty?.id || partyId,
        users: inMemoryDb.users,
        distributors: inMemoryDb.distributors,
        retailers: inMemoryDb.retailers,
        fallbackName: matchedParty?.name || updatedOrder.retailer_name_raw,
        fallbackKind: matchedParty?.partyKind || 'USER',
        existingUserCode: matchedParty?.code,
        tenantId: reqObj.tenant_id,
      });
      createdPartyEntry = stripUndefined({
        id: `pl_corr_${reqObj.id}`,
        tenant_id: reqObj.tenant_id,
        party_id: canonicalIdentity.partyId || matchedParty?.id || partyId,
        user_code: canonicalIdentity.userCode ?? matchedParty?.code ?? null,
        party_kind: canonicalIdentity.partyKind || matchedParty?.partyKind || 'USER',
        party_name: canonicalIdentity.partyName || matchedParty?.name || updatedOrder.retailer_name_raw,
        entry_type: 'ORDER_AMEND_ADJUSTMENT',
        order_id: updatedOrder.id,
        order_number: updatedOrder.order_number,
        debit_amount: financialDelta > 0 ? financialDelta : 0,
        credit_amount: financialDelta < 0 ? Math.abs(financialDelta) : 0,
        balance_after: matchedParty?.total_liability ?? 0,
        credit_limit_snapshot: matchedParty?.credit_limit ?? 0,
        remaining_credit_after: matchedParty?.remaining_credit ?? 0,
        fund_shortage_after: matchedParty?.fund_shortage ?? 0,
        notes: `Dispatch qty correction approved on #${updatedOrder.order_number} (${reqObj.sku_name}: ${reqObj.original_qty} → ${reqObj.corrected_qty})`,
        created_by_user_id: actorUser.id,
        created_by_name: actorUser.name,
        created_at: now,
      });
      inMemoryDb.partyLedger = [
        createdPartyEntry,
        ...(inMemoryDb.partyLedger || []).filter((e) => e.id !== createdPartyEntry!.id),
      ];
    }

    emittedNotifs.push(
      stripUndefined({
        id: `notif_ord_issued_upd_${reqObj.id}`,
        timestamp: now,
        created_at: now,
        tenant_id: reqObj.tenant_id,
        title: `Issued Qty Updated — #${updatedOrder.order_number}`,
        message: `Admin approved dispatch quantity correction on Order #${updatedOrder.order_number}: ${reqObj.sku_name} updated from ${reqObj.original_qty} to ${reqObj.corrected_qty} units. Updated Order Value: ₹${billingSummary.finalBillableAmount.toLocaleString('en-IN')}.`,
        type: 'ORDER_ISSUED_QTY_UPDATED',
        target_roles: ['COMMISSION_AGENT', 'SALES_EXECUTIVE', 'DISTRIBUTOR', 'BILLING', 'DISPATCHER', 'ADMIN', 'SUB_ADMIN'],
        target_user_id: updatedOrder.created_by_user_id || updatedOrder.commission_agent_id || undefined,
        related_entity_id: updatedOrder.id,
        related_entity_type: 'ORDER',
        order_id: updatedOrder.id,
        order_number: updatedOrder.order_number,
        retailer_name: updatedOrder.retailer_name_raw,
        is_read: false,
        metadata: {
          sku_id: reqObj.sku_id,
          sku_name: reqObj.sku_name,
          original_qty: reqObj.original_qty,
          corrected_qty: reqObj.corrected_qty,
          final_billable_amount: billingSummary.finalBillableAmount,
        },
      })
    );
  }

  emittedNotifs.push(
    stripUndefined({
      id: `notif_scr_approved_${reqObj.id}`,
      timestamp: now,
      created_at: now,
      tenant_id: reqObj.tenant_id,
      title: `Typo Correction Approved — ${reqObj.sku_name || reqObj.sku_id}`,
      message: `${actorUser.name} approved ${reqObj.correction_type} correction (${reqObj.original_qty} → ${reqObj.corrected_qty}) on ${reqObj.reference_doc_number || reqObj.reference_doc_id}.`,
      type: 'STOCK_CORRECTION_APPROVED',
      target_roles: ['DISPATCHER', 'ORDER_PUNCHER', 'BILLING', 'ADMIN', 'SUB_ADMIN'],
      target_user_id: reqObj.requested_by_user_id || undefined,
      related_entity_id: reqObj.id,
      related_entity_type: 'STOCK_CORRECTION_REQUEST',
      order_id: reqObj.order_id || undefined,
      order_number: reqObj.order_number || undefined,
      dispatch_point_id: reqObj.dispatch_point_id,
      is_read: false,
    })
  );

  const approvedReq: StockCorrectionRequest = stripUndefined({
    ...reqObj,
    status: 'APPROVED',
    reviewed_by_user_id: actorUser.id,
    reviewed_by_name: actorUser.name,
    reviewed_by_role: actorUser.role,
    reviewed_at: now,
    resulting_ledger_entry_id: correctionLedgerEntry.id,
    updated_at: now,
  });

  inMemoryDb.stockCorrectionRequests = [
    approvedReq,
    ...(inMemoryDb.stockCorrectionRequests || []).filter((r) => r.id !== approvedReq.id),
  ];
  inMemoryDb.workflowNotifications = [...emittedNotifs, ...(inMemoryDb.workflowNotifications || [])];

  if (db) {
    const writes: Promise<any>[] = [
      setDoc(doc(db, 'stock_correction_requests', approvedReq.id), approvedReq, { merge: true }),
      setDoc(doc(db, 'stock_ledger', correctionLedgerEntry.id), correctionLedgerEntry, { merge: true }),
      ...emittedNotifs.map((n) => setDoc(doc(db, 'workflow_notifications', n.id), n, { merge: true })),
    ];
    if (updatedInwardReceipt) {
      writes.push(setDoc(doc(db, 'inward_receipts', updatedInwardReceipt.id), updatedInwardReceipt, { merge: true }));
    }
    if (updatedOrder) {
      const orderDocId = updatedOrder.firestore_doc_id || updatedOrder.id;
      writes.push(setDoc(doc(db, 'orders', orderDocId), updatedOrder, { merge: true }));
    }
    if (updatedAllocation) {
      writes.push(setDoc(doc(db, 'dispatch_allocations', updatedAllocation.id), updatedAllocation, { merge: true }));
    }
    if (createdRepEntry) {
      writes.push(setDoc(doc(db, 'sales_rep_remittance_ledger', createdRepEntry.id), createdRepEntry, { merge: true }));
    }
    if (updatedRepUser) {
      const repDocId = updatedRepUser.firestore_doc_id || updatedRepUser.id;
      writes.push(setDoc(doc(db, 'users', repDocId), { pending_remittance: updatedRepUser.pending_remittance }, { merge: true }));
    }
    if (createdPartyEntry) {
      writes.push(setDoc(doc(db, 'party_ledger', createdPartyEntry.id), createdPartyEntry, { merge: true }));
    }
    await Promise.all(writes);
  }

  return {
    success: true,
    request: approvedReq,
    ledgerEntry: correctionLedgerEntry,
    updatedOrder,
  };
}

export async function rejectStockCorrectionRequestInDb(params: {
  requestId: string;
  actorUser: User;
  rejectionReason: string;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  request?: StockCorrectionRequest;
}> {
  const { requestId, actorUser, rejectionReason } = params;
  if (!canApproveCreditNoteDiscount(actorUser.role)) {
    return {
      success: false,
      statusCode: 403,
      error: `Access Denied: Role ${actorUser.role} cannot reject Dispatcher typo corrections.`,
    };
  }
  const cleanReason = String(rejectionReason || '').trim();
  if (!cleanReason) {
    return { success: false, statusCode: 400, error: 'Rejection reason is required.' };
  }

  const db = getFirestoreDb();
  let reqObj = (inMemoryDb.stockCorrectionRequests || []).find((r) => r.id === requestId);
  if (!reqObj && db) {
    try {
      const snap = await getDoc(doc(db, 'stock_correction_requests', requestId));
      if (snap.exists()) {
        reqObj = normalizeStockCorrectionRequest(snap.id, snap.data());
      }
    } catch {
      // ignore
    }
  }
  if (!reqObj) {
    return { success: false, statusCode: 404, error: `Stock correction request ${requestId} not found.` };
  }
  if (reqObj.status !== 'PENDING_ADMIN_APPROVAL') {
    return { success: false, statusCode: 409, error: `Correction request is already ${reqObj.status}.` };
  }

  const now = new Date().toISOString();
  const rejectedReq: StockCorrectionRequest = stripUndefined({
    ...reqObj,
    status: 'REJECTED',
    rejection_reason: cleanReason,
    reviewed_by_user_id: actorUser.id,
    reviewed_by_name: actorUser.name,
    reviewed_by_role: actorUser.role,
    reviewed_at: now,
    updated_at: now,
  });

  inMemoryDb.stockCorrectionRequests = [
    rejectedReq,
    ...(inMemoryDb.stockCorrectionRequests || []).filter((r) => r.id !== rejectedReq.id),
  ];

  const notif: WorkflowNotification = stripUndefined({
    id: `notif_scr_rejected_${rejectedReq.id}`,
    timestamp: now,
    created_at: now,
    tenant_id: rejectedReq.tenant_id,
    title: `Typo Correction Rejected — ${rejectedReq.sku_name || rejectedReq.sku_id}`,
    message: `${actorUser.name} rejected your ${rejectedReq.correction_type} correction (${rejectedReq.original_qty} → ${rejectedReq.corrected_qty}). Reason: ${cleanReason}.`,
    type: 'STOCK_CORRECTION_REJECTED',
    target_roles: ['DISPATCHER', 'ADMIN', 'SUB_ADMIN'],
    target_user_id: rejectedReq.requested_by_user_id || undefined,
    related_entity_id: rejectedReq.id,
    related_entity_type: 'STOCK_CORRECTION_REQUEST',
    order_id: rejectedReq.order_id || undefined,
    order_number: rejectedReq.order_number || undefined,
    dispatch_point_id: rejectedReq.dispatch_point_id,
    is_read: false,
  });
  inMemoryDb.workflowNotifications = [notif, ...(inMemoryDb.workflowNotifications || [])];

  if (db) {
    await Promise.all([
      setDoc(doc(db, 'stock_correction_requests', rejectedReq.id), rejectedReq, { merge: true }),
      setDoc(doc(db, 'workflow_notifications', notif.id), notif, { merge: true }),
    ]);
  }

  return { success: true, request: rejectedReq };
}

// ---------------------------------------------------------------------------
// DEDICATED CFS (COMMISSION_AGENT) MARGIN LEDGER & PAYOUT WORKFLOW HELPERS
// ---------------------------------------------------------------------------

function getServerInvoiceNetPayable(inv: Invoice): number {
  if (inv.gross_amount !== undefined) {
    return Math.max(0, round2Margin(Number(inv.total_amount) || 0));
  }
  const cnDiscount = inv.is_credit_note_discount
    ? Math.max(0, Number(inv.credit_note_discount_amount) || 0)
    : 0;
  return Math.max(0, round2Margin((Number(inv.total_amount) || 0) - cnDiscount));
}

function applyVerifiedPaymentToServerInvoices(
  payment: Payment,
  explicitAllocations?: PaymentAllocation[]
): { appliedAllocations: PaymentAllocation[]; updatedInvoices: Invoice[] } {
  if (!payment || payment.payment_purpose === 'SALES_REP_REMITTANCE' || payment.status !== 'VERIFIED') {
    return { appliedAllocations: payment?.allocations || [], updatedInvoices: [] };
  }
  const paymentAmount = round2Margin(Math.max(0, Number(payment.verified_amount ?? payment.amount) || 0));
  if (paymentAmount <= 0) {
    return { appliedAllocations: payment.allocations || [], updatedInvoices: [] };
  }

  const tenantId = payment.tenant_id || 'tenant_ms_enterprises';
  const tenantOrders = inMemoryDb.orders.filter((o) => !tenantId || o.tenant_id === tenantId);
  const ordersById = new Map<string, Order>();
  tenantOrders.forEach((o) => ordersById.set(o.id, o));

  const partyRecords = buildPartyCreditRecords({
    retailers: inMemoryDb.retailers.filter((r) => !tenantId || r.tenant_id === tenantId),
    distributors: inMemoryDb.distributors.filter((d) => !tenantId || d.tenant_id === tenantId),
    users: inMemoryDb.users.filter((u) => !tenantId || u.tenant_id === tenantId),
    orders: tenantOrders,
    invoices: inMemoryDb.invoices.filter((i) => !tenantId || i.tenant_id === tenantId),
    payments: inMemoryDb.payments.filter((p) => !tenantId || p.tenant_id === tenantId),
    defaultCreditLimit: inMemoryDb.tenantSettings[tenantId]?.credit_limit_default ?? 50000,
  });

  const matchedParty = payment.retailer_id
    ? partyRecords.find((p) => p.matchIds.includes(payment.retailer_id!))
    : undefined;
  const matchIdSet = new Set<string>(
    matchedParty ? matchedParty.matchIds : payment.retailer_id ? [payment.retailer_id] : []
  );

  let remainingBudget = paymentAmount;
  const deltaByInvoiceId = new Map<string, number>();
  const finalAllocations: PaymentAllocation[] = [];

  const allocateToInv = (inv: Invoice, requestedAmount: number) => {
    if (remainingBudget <= 0 || requestedAmount <= 0) return;
    if (inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL') return;
    const netTotal = getServerInvoiceNetPayable(inv);
    const alreadyAdded = deltaByInvoiceId.get(inv.id) || 0;
    const currentPaid = (Number(inv.paid_amount) || 0) + alreadyAdded;
    const invDue = Math.max(0, round2Margin(netTotal - currentPaid));
    if (invDue <= 0.005) return;
    const applied = round2Margin(Math.min(remainingBudget, invDue, requestedAmount));
    if (applied <= 0) return;
    deltaByInvoiceId.set(inv.id, round2Margin(alreadyAdded + applied));
    remainingBudget = Math.max(0, round2Margin(remainingBudget - applied));
    const existing = finalAllocations.find((a) => a.invoice_id === inv.id);
    if (existing) {
      existing.amount = round2Margin(existing.amount + applied);
    } else {
      finalAllocations.push({ invoice_id: inv.id, invoice_number: inv.invoice_number, amount: applied });
    }
  };

  if (Array.isArray(explicitAllocations) && explicitAllocations.length > 0) {
    for (const alloc of explicitAllocations) {
      const inv = (inMemoryDb.invoices || []).find((i) => i.id === alloc.invoice_id);
      if (inv) allocateToInv(inv, Math.max(0, Number(alloc.amount) || 0));
    }
  } else {
    if (payment.matched_invoice_id) {
      const matchedInv = (inMemoryDb.invoices || []).find((i) => i.id === payment.matched_invoice_id);
      if (matchedInv) allocateToInv(matchedInv, remainingBudget);
    }
    if (remainingBudget > 0 && matchIdSet.size > 0) {
      const openInvoices = (inMemoryDb.invoices || [])
        .filter((inv) => {
          if (inv.tenant_id && payment.tenant_id && inv.tenant_id !== payment.tenant_id) return false;
          if (inv.status === 'PAID') return false;
          if (inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL') return false;
          const belongs = doesInvoiceBelongToPartySet({
            invoice: inv,
            matchIdSet,
            partyRole: matchedParty?.role,
            ordersById,
          });
          if (!belongs) return false;
          const netTotal = getServerInvoiceNetPayable(inv);
          const alreadyAdded = deltaByInvoiceId.get(inv.id) || 0;
          return netTotal - ((Number(inv.paid_amount) || 0) + alreadyAdded) > 0.005;
        })
        .sort((a, b) => (a.invoice_date || '').localeCompare(b.invoice_date || '') || a.id.localeCompare(b.id));
      for (const inv of openInvoices) {
        if (remainingBudget <= 0) break;
        allocateToInv(inv, remainingBudget);
      }
    }
  }

  const updatedInvoices: Invoice[] = [];
  if (deltaByInvoiceId.size > 0) {
    inMemoryDb.invoices = (inMemoryDb.invoices || []).map((inv) => {
      const added = deltaByInvoiceId.get(inv.id);
      if (!added) return inv;
      const netTotal = getServerInvoiceNetPayable(inv);
      const newPaid = Math.min(netTotal, round2Margin((Number(inv.paid_amount) || 0) + added));
      const newStatus: Invoice['status'] =
        newPaid >= netTotal - 0.005 ? 'PAID' : newPaid > 0 ? 'PARTIAL' : inv.status;
      const nextRetailerId =
        inv.retailer_id ||
        matchedParty?.id ||
        inv.cfs_user_id ||
        payment.retailer_id ||
        '';
      const nextCfsUserId =
        inv.cfs_user_id ||
        (matchedParty?.role === 'COMMISSION_AGENT' || matchedParty?.category === 'CFS'
          ? matchedParty.id
          : null);
      const updated = stripUndefined({
        ...inv,
        retailer_id: nextRetailerId,
        cfs_user_id: nextCfsUserId,
        paid_amount: newPaid,
        status: newStatus,
      });
      updatedInvoices.push(updated);
      return updated;
    });
  }

  return { appliedAllocations: finalAllocations, updatedInvoices };
}

function syncDbCfsMarginLedgerWithInvoices(nowIso: string = new Date().toISOString()): CfsMarginLedgerEntry[] {
  const { nextEntries, changedEntries } = syncCfsMarginLedgerWithInvoices({
    entries: inMemoryDb.cfsMarginLedger || [],
    invoices: inMemoryDb.invoices || [],
    users: inMemoryDb.users || [],
    nowIso,
  });
  if (changedEntries.length > 0) {
    inMemoryDb.cfsMarginLedger = deduplicateCfsMarginLedger(nextEntries);
  }
  return changedEntries;
}

export async function getDbCfsMarginLedger(tenantId?: string, cfsUserId?: string): Promise<CfsMarginLedgerEntry[]> {
  const db = getFirestoreDb();
  if (db) {
    try {
      const snap = await getDocs(collection(db, 'cfs_margin_ledger'));
      const live = deduplicateCfsMarginLedger(
        snap.docs.map((d) => normalizeCfsMarginLedgerEntry(d.id, d.data()))
      );
      inMemoryDb.cfsMarginLedger = live;
    } catch {
      // fall back to cache
    }
  }
  return (inMemoryDb.cfsMarginLedger || []).filter(
    (e) =>
      (!tenantId || !e.tenant_id || e.tenant_id === tenantId) &&
      (!cfsUserId || e.cfs_user_id === cfsUserId)
  );
}

export async function accrueCfsMarginForInvoiceInDb(params: {
  invoice: Invoice;
  actorUser: User;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  entry?: CfsMarginLedgerEntry | null;
}> {
  const { invoice, actorUser } = params;
  if (!invoice || !invoice.id) {
    return { success: false, statusCode: 400, error: 'Valid invoice payload is required.' };
  }

  const invIdx = (inMemoryDb.invoices || []).findIndex((i) => i.id === invoice.id);
  if (invIdx >= 0) {
    inMemoryDb.invoices[invIdx] = { ...inMemoryDb.invoices[invIdx], ...invoice };
  } else {
    inMemoryDb.invoices = [invoice, ...(inMemoryDb.invoices || [])];
  }

  const order = invoice.order_id
    ? (inMemoryDb.orders || []).find((o) => o.id === invoice.order_id)
    : undefined;
  const cfsUser = resolveCfsUserForInvoice(invoice, order || null, inMemoryDb.users, inMemoryDb.distributors);
  if (!cfsUser) {
    return { success: true, entry: null };
  }

  const canonicalAccrualId = getCanonicalCfsMarginAccrualId(invoice.id);
  const legacyAccrualId = `cml_inv_${invoice.id}`;
  const existingEntry = (inMemoryDb.cfsMarginLedger || []).find(
    (e) =>
      e.id === canonicalAccrualId ||
      e.id === legacyAccrualId ||
      (e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.invoice_id === invoice.id)
  );
  const nowIso = new Date().toISOString();
  const entry = stripUndefined(
    buildCfsMarginAccrualEntry({
      invoice: { ...invoice, cfs_user_id: invoice.cfs_user_id || cfsUser.id },
      order: order || null,
      cfsUser,
      companies: inMemoryDb.companies || [],
      existingEntry: existingEntry || null,
      createdByUser: actorUser,
      nowIso,
    })
  );

  inMemoryDb.cfsMarginLedger = deduplicateCfsMarginLedger([
    entry,
    ...(inMemoryDb.cfsMarginLedger || []).filter(
      (e) =>
        e.id !== entry.id &&
        e.id !== legacyAccrualId &&
        !(e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.invoice_id === invoice.id)
    ),
  ]);

  const db = getFirestoreDb();
  if (db) {
    const resolvedRetailerId = invoice.retailer_id || cfsUser.id;
    await Promise.all([
      setDoc(
        doc(db, 'invoices', invoice.id),
        stripUndefined({ ...invoice, retailer_id: resolvedRetailerId, cfs_user_id: cfsUser.id }),
        { merge: true }
      ),
      setDoc(doc(db, 'cfs_margin_ledger', entry.id), entry, { merge: true }),
      existingEntry && existingEntry.id !== entry.id
        ? deleteDoc(doc(db, 'cfs_margin_ledger', existingEntry.id)).catch(() => {})
        : Promise.resolve(),
    ]);
  }

  await publishDbAccountSummaryForUserIds(
    [cfsUser.id, invoice.retailer_id, order?.commission_agent_id],
    invoice.tenant_id || cfsUser.tenant_id,
    nowIso
  );

  return { success: true, entry };
}

export async function createAtomicInvoiceInDb(params: {
  invoice: Invoice;
  inlinePayment?: Partial<Payment> | null;
  actorUser: User;
  lineIssuedQty?: Record<string, number>;
  shortDeliveryReason?: string | null;
  excessDeliveryReason?: string | null;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  invoice?: Invoice;
  order?: Order;
  payment?: Payment | null;
  marginEntry?: CfsMarginLedgerEntry | null;
  creditNoteRequest?: CreditNoteRequest | null;
  stockLedgerEntries?: StockLedgerEntry[];
  pendingApproval?: boolean;
  requestId?: string;
  liveOrder?: Order;
}> {
  const {
    invoice,
    inlinePayment,
    actorUser,
    lineIssuedQty,
    shortDeliveryReason,
    excessDeliveryReason,
  } = params;
  if (!invoice || !invoice.id || !invoice.order_id) {
    return {
      success: false,
      statusCode: 400,
      error: 'Valid invoice payload with id and order_id is required.',
    };
  }

  const orderIdx = (inMemoryDb.orders || []).findIndex(
    (o) => o.id === invoice.order_id || o.firestore_doc_id === invoice.order_id
  );
  const existingOrder = orderIdx >= 0 ? inMemoryDb.orders[orderIdx] : undefined;
  if (!existingOrder) {
    return { success: false, statusCode: 404, error: 'Order not found.' };
  }
  if (existingOrder.tenant_id !== actorUser.tenant_id) {
    return {
      success: false,
      statusCode: 403,
      error: 'Permission denied: Order belongs to another tenant.',
    };
  }

  // Prevent duplicate invoices on already-invoiced orders
  const alreadyInvoiced =
    existingOrder.status === 'INVOICED' ||
    existingOrder.status === 'VERIFIED_AND_INVOICED' ||
    Boolean(existingOrder.invoice_id);
  if (alreadyInvoiced) {
    return {
      success: false,
      statusCode: 409,
      error: `Order #${existingOrder.order_number} has already been invoiced.`,
      liveOrder: existingOrder,
    };
  }
  if (existingOrder.status !== 'DELIVERED') {
    return {
      success: false,
      statusCode: 400,
      error: `Order #${existingOrder.order_number} is in "${existingOrder.status}" status. Mark it DELIVERED before invoicing.`,
    };
  }

  const now = new Date().toISOString();
  const orderDocId = existingOrder.firestore_doc_id || existingOrder.id;

  // Apply optional BE/Admin invoice-time short/excess issued_qty amendment without touching original quantity or verified_quantity
  let hasAmendedLines = false;
  let hasSupplyVarianceFromAmendment = false;
  const effectiveShortReason = shortDeliveryReason?.trim() || null;
  const effectiveExcessReason = excessDeliveryReason?.trim() || null;
  const effectiveOrderLines = (existingOrder.lines || []).map((line) => {
    const rawOverride =
      lineIssuedQty && Object.prototype.hasOwnProperty.call(lineIssuedQty, line.id)
        ? lineIssuedQty[line.id]
        : lineIssuedQty && Object.prototype.hasOwnProperty.call(lineIssuedQty, line.sku_id)
        ? lineIssuedQty[line.sku_id]
        : undefined;
    if (rawOverride === undefined || rawOverride === null || Number.isNaN(Number(rawOverride))) {
      return line;
    }
    const nextIssued = Math.max(0, Math.round(Number(rawOverride) * 100) / 100);
    const orderedQty = Math.max(
      0,
      Number(line.ordered_qty ?? line.verified_quantity ?? line.quantity) || 0
    );
    const prevIssued = Math.max(
      0,
      Number(line.issued_qty ?? line.issued_quantity ?? line.delivered_qty ?? orderedQty) || 0
    );
    if (nextIssued !== prevIssued || nextIssued !== orderedQty) {
      hasAmendedLines = true;
    }
    if (nextIssued !== orderedQty) {
      hasSupplyVarianceFromAmendment = true;
    }
    const undeliveredQty = Math.max(0, orderedQty - nextIssued);
    const lineReason =
      nextIssued < orderedQty
        ? effectiveShortReason || effectiveExcessReason || line.short_delivery_reason || null
        : nextIssued > orderedQty
        ? effectiveExcessReason || effectiveShortReason || line.short_delivery_reason || null
        : null;
    return stripUndefined({
      ...line,
      issued_qty: nextIssued,
      issued_quantity: nextIssued,
      delivered_qty: nextIssued,
      undelivered_qty: undeliveredQty,
      expected_qty: orderedQty,
      short_delivery_reason: lineReason,
    }) as Order['lines'][number];
  });

  if (hasAmendedLines && hasSupplyVarianceFromAmendment) {
    const hasReason =
      Boolean(effectiveShortReason) ||
      Boolean(effectiveExcessReason) ||
      Boolean(existingOrder.short_delivery_reason) ||
      Boolean(existingOrder.excess_delivery_reason);
    if (!hasReason) {
      return {
        success: false,
        statusCode: 400,
        error: 'A Short / Excess Supply Reason is required when amended issued quantity differs from ordered quantity.',
      };
    }
  }

  const orderForBilling = hasAmendedLines
    ? { ...existingOrder, lines: effectiveOrderLines }
    : existingOrder;
  const lockedBilling = computeIssuedQtyBillingSummary(orderForBilling, inMemoryDb.skus || []);

  const cnDiscountAmt = invoice.is_credit_note_discount
    ? Math.max(0, Number(invoice.credit_note_discount_amount) || 0)
    : 0;
  const safeInvoiceTotal = Number(invoice.total_amount) || 0;
  const safeInvoiceGross = Number(invoice.gross_amount);
  const hasValidGross =
    invoice.gross_amount !== undefined &&
    invoice.gross_amount !== null &&
    !Number.isNaN(safeInvoiceGross);
  const baseGross =
    lockedBilling && (lockedBilling.finalBillableAmount > 0 || hasAmendedLines)
      ? lockedBilling.finalBillableAmount
      : cnDiscountAmt > 0
        ? hasValidGross
          ? safeInvoiceGross
          : Math.max(safeInvoiceTotal + cnDiscountAmt, safeInvoiceTotal)
        : hasValidGross
          ? safeInvoiceGross
          : safeInvoiceTotal;
  const proposedNet = Math.max(0, Math.round((baseGross - cnDiscountAmt) * 100) / 100);
  const resolvedInvoiceNumber = isLegacyRandomDocNumber(invoice.invoice_number, 'INV')
    ? await nextSequentialDocNumber({ tenantId: actorUser.tenant_id, docType: 'INV' })
    : String(invoice.invoice_number).trim();
  const rawCnNum = invoice.credit_note_number?.trim() || '';
  const cnNumber =
    cnDiscountAmt > 0
      ? isLegacyRandomDocNumber(rawCnNum, 'CN')
        ? await nextSequentialDocNumber({ tenantId: actorUser.tenant_id, docType: 'CN' })
        : rawCnNum
      : null;
  const cnReason =
    cnDiscountAmt > 0 ? invoice.credit_note_reason || 'Invoice Credit Note Discount' : null;
  const isPendingApproval = cnDiscountAmt > 0;
  const requestId =
    cnDiscountAmt > 0
      ? `cnr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
      : undefined;

  const resolvedCfsUserForInv = resolveCfsUserForInvoice(
    invoice,
    existingOrder,
    inMemoryDb.users || [],
    inMemoryDb.distributors || []
  );

  const resolvedPartyId =
    invoice.retailer_id ||
    existingOrder.retailer_id ||
    resolvedCfsUserForInv?.id ||
    existingOrder.commission_agent_id ||
    existingOrder.party_id ||
    ((existingOrder.order_source_role === 'DISTRIBUTOR' ||
      existingOrder.order_source_role === 'COMMISSION_AGENT' ||
      existingOrder.channel === 'DISTRIBUTOR')
      ? existingOrder.created_by_user_id
      : '') ||
    '';

  const resolvedPartyName = resolveServerPartyName(
    resolvedPartyId || existingOrder.retailer_id || existingOrder.created_by_user_id,
    invoice.retailer_name || existingOrder.retailer_name_raw,
    inMemoryDb.users || [],
    inMemoryDb.distributors || [],
    inMemoryDb.retailers || []
  );

  const isRegisteredGst = (invoice.invoice_type || 'REGISTERED_GST') === 'REGISTERED_GST';
  const lockedTaxFields =
    lockedBilling && (lockedBilling.finalBillableAmount > 0 || hasAmendedLines)
      ? {
          subtotal: isRegisteredGst ? lockedBilling.taxableSubtotal : lockedBilling.finalBillableAmount,
          cgst: isRegisteredGst ? lockedBilling.cgst : 0,
          sgst: isRegisteredGst ? lockedBilling.sgst : 0,
          igst: 0,
        }
      : {};

  // Optional inline payment at invoicing time
  let savedPayment: Payment | null = null;
  const rawPayAmt = inlinePayment ? Number(inlinePayment.amount) || 0 : 0;
  if (inlinePayment && rawPayAmt > 0) {
    const cleanRef = String(inlinePayment.reference_number || '').trim();
    const payMode = inlinePayment.payment_mode || 'CASH';
    if (payMode === 'CASH' || cleanRef) {
      const normalizedPayStatus = normalizePaymentStatusValue(inlinePayment.status || 'PENDING');
      const paymentId = inlinePayment.id || `pmt_${Date.now()}_${Math.floor(Math.random() * 100)}`;
      const resolvedInlinePayNumber = isLegacyRandomDocNumber(inlinePayment.payment_number, 'PAY')
        ? await nextSequentialDocNumber({ tenantId: actorUser.tenant_id, docType: 'PAY' })
        : String(inlinePayment.payment_number).trim();
      savedPayment = stripUndefined({
        id: paymentId,
        tenant_id: actorUser.tenant_id,
        payment_number: resolvedInlinePayNumber,
        retailer_id: resolvedPartyId,
        retailer_name: resolvedPartyName,
        amount: rawPayAmt,
        submitted_amount: Number(inlinePayment.submitted_amount ?? rawPayAmt) || rawPayAmt,
        verified_amount:
          normalizedPayStatus === 'VERIFIED'
            ? Number(inlinePayment.verified_amount ?? rawPayAmt) || rawPayAmt
            : null,
        amount_variance: null,
        discrepancy_status: 'NONE',
        payment_mode: payMode,
        reference_number: cleanRef || 'CASH-ON-INVOICE',
        bank_name: inlinePayment.bank_name ?? null,
        payment_date: inlinePayment.payment_date || now,
        matched_invoice_id: invoice.id,
        status: normalizedPayStatus,
        collector_name: inlinePayment.collector_name || actorUser.name || actorUser.role,
        submitted_by_user_id: actorUser.id,
        submitted_by_name: actorUser.name || actorUser.role,
        cash_status: payMode === 'CASH' ? (inlinePayment.cash_status || 'IN_SAFE') : undefined,
        notes:
          inlinePayment.notes ||
          `Recorded inline during invoicing for ${resolvedInvoiceNumber}`,
      }) as Payment;
    }
  }

  const effectivePaidAmount =
    savedPayment && savedPayment.status === 'VERIFIED' ? savedPayment.amount : 0;
  const balanceDue = Math.max(0, Math.round((baseGross - effectivePaidAmount) * 100) / 100);
  const derivedInvoiceStatus: Invoice['status'] =
    baseGross === 0 || effectivePaidAmount >= baseGross
      ? 'PAID'
      : effectivePaidAmount > 0
        ? 'PARTIAL'
        : 'UNPAID';
  const paymentStatusLabel =
    derivedInvoiceStatus === 'PAID'
      ? 'PAID'
      : derivedInvoiceStatus === 'PARTIAL'
        ? 'PARTIAL'
        : savedPayment
          ? 'PENDING'
          : 'UNPAID';

  const normalizedInvoice: Invoice = stripUndefined({
    ...invoice,
    ...lockedTaxFields,
    tenant_id: actorUser.tenant_id,
    invoice_number: resolvedInvoiceNumber,
    created_at: invoice.created_at || now,
    invoice_date: invoice.invoice_date || now,
    retailer_id: resolvedPartyId,
    retailer_name: resolvedPartyName,
    cfs_user_id: invoice.cfs_user_id ?? resolvedCfsUserForInv?.id ?? null,
    gross_amount: baseGross,
    total_amount: baseGross,
    paid_amount: effectivePaidAmount,
    balance_due: balanceDue,
    payment_status: paymentStatusLabel,
    status: derivedInvoiceStatus,
    verified_by: actorUser.name || actorUser.role,
    verified_at: now,
    ...(isPendingApproval
      ? {
          is_credit_note_discount: false,
          credit_note_discount_amount: 0,
          credit_note_number: null,
          credit_note_reason: null,
          is_locked: true,
          discount_approval_status: 'PENDING_ADMIN_APPROVAL' as const,
          pending_discount_request_id: requestId!,
          pending_discount_amount: cnDiscountAmt,
          pending_credit_note_number: cnNumber,
          pending_discount_reason: cnReason,
          pending_discount_requested_by: actorUser.name || actorUser.role,
          pending_discount_requested_at: now,
        }
      : {
          is_credit_note_discount: false,
          credit_note_discount_amount: 0,
          credit_note_number: null,
          credit_note_reason: null,
          discount_approval_status: invoice.discount_approval_status || null,
        }),
  }) as Invoice;

  const isSalesExecOrder =
    resolveEffectiveOrderSourceRole(
      existingOrder,
      inMemoryDb.users || [],
      inMemoryDb.distributors || []
    ) === 'SALES_EXECUTIVE';

  const orderUpdatePatch: Partial<Order> = stripUndefined({
    status: 'INVOICED',
    invoice_id: normalizedInvoice.id,
    invoiced_at: existingOrder.invoiced_at || now,
    invoiced_by_user_id: actorUser.id,
    invoiced_by_name: actorUser.name || actorUser.role,
    ...(hasAmendedLines
      ? {
          lines: effectiveOrderLines,
          delivery_modified: Boolean(existingOrder.delivery_modified) || lockedBilling.hasSupplyVariance,
          delivery_modified_by: actorUser.name || actorUser.role,
          delivery_modified_at: now,
          ...(effectiveShortReason ? { short_delivery_reason: effectiveShortReason } : {}),
          ...(effectiveExcessReason ? { excess_delivery_reason: effectiveExcessReason } : {}),
        }
      : {}),
    ...(lockedBilling && (lockedBilling.finalBillableAmount > 0 || hasAmendedLines)
      ? {
          final_billable_amount: lockedBilling.finalBillableAmount,
          total_amount: lockedBilling.finalBillableAmount,
          total_payable: lockedBilling.finalBillableAmount,
          tax_amount: lockedBilling.gstAmount,
          gst_amount: lockedBilling.gstAmount,
          taxable_subtotal: lockedBilling.taxableSubtotal,
          gross_subtotal: lockedBilling.taxableSubtotal,
        }
      : {}),
    ...(isSalesExecOrder && !existingOrder.picked_up_at ? { picked_up_at: now } : {}),
  });

  const updatedOrder: Order = stripUndefined({
    ...existingOrder,
    ...orderUpdatePatch,
    firestore_doc_id: orderDocId,
  }) as Order;

  // Reconcile warehouse DISPATCH_OUT stock_ledger entries idempotently for ALL invoiced orders
  // (whether qty was amended or invoiced at original ordered qty) so un-dispatched warehouse-stock
  // orders also get physical stock deducted upon invoicing without duplicates.
  const reconciledStockEntries: StockLedgerEntry[] = [];
  const linesToReconcile =
    effectiveOrderLines.length > 0
      ? effectiveOrderLines
      : updatedOrder.lines || existingOrder.lines || [];
  const orderExplicitDpId =
    updatedOrder.dispatch_point_id && updatedOrder.dispatch_point_id !== UNMAPPED_DISPATCH_POINT_ID
      ? updatedOrder.dispatch_point_id
      : '';

  linesToReconcile.forEach((line) => {
    if (!line.sku_id) return;
    const targetQty = Math.max(
      0,
      Number(
        line.issued_qty ??
          line.issued_quantity ??
          line.delivered_qty ??
          line.verified_quantity ??
          line.quantity
      ) || 0
    );
    const orderedQty = Math.max(
      0,
      Number(line.expected_qty ?? line.ordered_qty ?? line.verified_quantity ?? line.quantity) || 0
    );
    const deterministicId = `stk_out_ord_${updatedOrder.id}_${line.sku_id}`;
    const existingEntries = (inMemoryDb.stockLedger || []).filter(
      (st) =>
        st.entry_type === 'DISPATCH_OUT' &&
        (st.id === deterministicId || (st.linked_order_id === updatedOrder.id && st.sku_id === line.sku_id))
    );

    const varianceQty = Math.round((targetQty - orderedQty) * 100) / 100;
    const varianceReason =
      line.short_delivery_reason || effectiveShortReason || effectiveExcessReason || undefined;

    if (existingEntries.length > 0) {
      const primary = existingEntries[0];
      if (Number(primary.quantity) !== targetQty || Number(primary.variance_quantity || 0) !== varianceQty) {
        reconciledStockEntries.push(
          stripUndefined({
            ...primary,
            quantity: targetQty,
            expected_quantity: orderedQty,
            variance_quantity: varianceQty,
            variance_reason: varianceReason,
            reference_doc_id: normalizedInvoice.invoice_number,
            notes: `Invoice-amended dispatch qty (${normalizedInvoice.invoice_number}): ${targetQty} pcs (ordered ${orderedQty} pcs)${varianceReason ? ` · ${varianceReason}` : ''}`,
          }) as StockLedgerEntry
        );
      }
    } else if (targetQty > 0) {
      const skuObj = (inMemoryDb.skus || []).find((s) => s.id === line.sku_id);
      const compId = line.company_id || skuObj?.company_id || updatedOrder.company_id;
      const dpId =
        orderExplicitDpId ||
        resolveDispatchPointIdForCompany(
          compId,
          inMemoryDb.companies || [],
          inMemoryDb.dispatchPoints || []
        );
      reconciledStockEntries.push(
        stripUndefined({
          id: deterministicId,
          tenant_id: updatedOrder.tenant_id || actorUser.tenant_id,
          dispatch_point_id: dpId,
          company_id: compId,
          sku_id: line.sku_id,
          entry_type: 'DISPATCH_OUT',
          quantity: targetQty,
          expected_quantity: orderedQty,
          variance_quantity: varianceQty,
          variance_reason: varianceReason,
          reference_doc_type: 'ORDER',
          reference_doc_id: normalizedInvoice.invoice_number,
          vehicle_number: 'DEPOT-DISPATCH',
          recipient_type:
            updatedOrder.channel === 'DISTRIBUTOR'
              ? 'SUB_DISTRIBUTOR'
              : updatedOrder.channel === 'INSTITUTIONAL'
              ? 'INSTITUTION'
              : 'COMMISSION_AGENT',
          recipient_id: updatedOrder.retailer_id || undefined,
          recipient_name: updatedOrder.retailer_name_raw,
          linked_order_id: updatedOrder.id,
          timestamp: now,
          performed_by_user_id: actorUser.id,
          dispatcher_name: actorUser.name || actorUser.role,
          notes: `Invoice-adjusted dispatch stock for #${updatedOrder.order_number} (${normalizedInvoice.invoice_number})`,
          ack_status: 'PENDING',
          ack_type: 'DIGITAL_SIGNATURE',
        }) as StockLedgerEntry
      );
    }
  });

  // Build isolated CFS margin accrual entry (0% or configured rate)
  let createdCfsMarginEntry: CfsMarginLedgerEntry | null = null;
  let staleMarginIdToDelete: string | null = null;
  if (resolvedCfsUserForInv) {
    const canonicalAccrualId = getCanonicalCfsMarginAccrualId(normalizedInvoice.id);
    const legacyAccrualId = `cml_inv_${normalizedInvoice.id}`;
    const existingMarginEntry = (inMemoryDb.cfsMarginLedger || []).find(
      (e) =>
        e.id === canonicalAccrualId ||
        e.id === legacyAccrualId ||
        (e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.invoice_id === normalizedInvoice.id)
    );
    createdCfsMarginEntry = stripUndefined(
      buildCfsMarginAccrualEntry({
        invoice: normalizedInvoice,
        order: updatedOrder,
        cfsUser: resolvedCfsUserForInv,
        companies: inMemoryDb.companies || [],
        existingEntry: existingMarginEntry || null,
        createdByUser: actorUser,
        nowIso: now,
      })
    ) as CfsMarginLedgerEntry;
    if (existingMarginEntry && existingMarginEntry.id !== createdCfsMarginEntry.id) {
      staleMarginIdToDelete = existingMarginEntry.id;
    }
  }

  // Optional maker-checker Credit Note Request (never auto-approved)
  let createdCnRequest: CreditNoteRequest | null = null;
  if (isPendingApproval && requestId) {
    createdCnRequest = stripUndefined({
      id: requestId,
      tenant_id: actorUser.tenant_id,
      source_type: 'INVOICE_TIME_DISCOUNT',
      invoice_id: normalizedInvoice.id,
      invoice_number: normalizedInvoice.invoice_number,
      order_id: normalizedInvoice.order_id || null,
      order_number: updatedOrder.order_number || null,
      party_id: normalizedInvoice.retailer_id || '',
      party_name: normalizedInvoice.retailer_name || updatedOrder.retailer_name_raw || 'Customer Account',
      gross_amount: baseGross,
      discount_type:
        normalizedInvoice.discount_type && normalizedInvoice.discount_type !== 'NONE'
          ? normalizedInvoice.discount_type
          : 'FLAT',
      discount_value: Number(normalizedInvoice.discount_value) || cnDiscountAmt,
      discount_amount: cnDiscountAmt,
      requested_discount_amount: cnDiscountAmt,
      proposed_net_amount: proposedNet,
      credit_note_number: cnNumber || (await nextSequentialDocNumber({ tenantId: actorUser.tenant_id, docType: 'CN' })),
      reason: cnReason || 'Invoice Credit Note Discount',
      status: 'PENDING_ADMIN_APPROVAL',
      requested_by_user_id: actorUser.id,
      requested_by_name: actorUser.name || actorUser.role,
      requested_by_role: actorUser.role,
      requested_at: now,
      created_at: now,
      updated_at: now,
    }) as CreditNoteRequest;
  }

  // Atomic Firestore transaction committing invoice, order, optional payment, CFS margin, and CN request together
  const db = getFirestoreDb();
  if (db) {
    const orderRef = doc(db, 'orders', orderDocId);
    const invoiceRef = doc(db, 'invoices', normalizedInvoice.id);
    try {
      const txResult = await runTransaction(db, async (tx) => {
        const orderSnap = await tx.get(orderRef);
        if (orderSnap.exists()) {
          const live = orderSnap.data() as Partial<Order>;
          if (
            live.status === 'INVOICED' ||
            live.status === 'VERIFIED_AND_INVOICED' ||
            Boolean(live.invoice_id)
          ) {
            const mergedLive = stripUndefined({
              ...existingOrder,
              ...live,
              id: existingOrder.id,
              firestore_doc_id: orderDocId,
            }) as Order;
            return {
              conflict: true as const,
              liveOrder: mergedLive,
              error: `Order #${mergedLive.order_number} has already been invoiced concurrently.`,
            };
          }
        }

        tx.set(invoiceRef, normalizedInvoice);
        tx.set(orderRef, orderUpdatePatch, { merge: true });
        if (savedPayment) {
          tx.set(doc(db, 'payments', savedPayment.id), savedPayment);
        }
        if (createdCfsMarginEntry) {
          tx.set(doc(db, 'cfs_margin_ledger', createdCfsMarginEntry.id), createdCfsMarginEntry);
          if (staleMarginIdToDelete) {
            tx.delete(doc(db, 'cfs_margin_ledger', staleMarginIdToDelete));
          }
        }
        if (createdCnRequest) {
          tx.set(doc(db, 'credit_note_requests', createdCnRequest.id), createdCnRequest);
        }
        reconciledStockEntries.forEach((stEntry) => {
          tx.set(doc(db, 'stock_ledger', stEntry.id), stEntry, { merge: true });
        });
        return { conflict: false as const };
      });

      if (txResult.conflict) {
        inMemoryDb.orders[orderIdx] = txResult.liveOrder;
        return {
          success: false,
          statusCode: 409,
          error: txResult.error,
          liveOrder: txResult.liveOrder,
        };
      }
    } catch (err) {
      console.error('[DATABASE] Atomic invoice transaction failed:', err);
      return {
        success: false,
        statusCode: 500,
        error:
          err instanceof Error
            ? `Failed to commit atomic invoice transaction: ${err.message}`
            : 'Failed to commit atomic invoice transaction.',
      };
    }
  }

  // Sync committed state into inMemoryDb only after atomic commit succeeds
  inMemoryDb.invoices = [
    normalizedInvoice,
    ...(inMemoryDb.invoices || []).filter((i) => i.id !== normalizedInvoice.id),
  ];
  inMemoryDb.orders[orderIdx] = updatedOrder;
  if (reconciledStockEntries.length > 0) {
    const reconciledMap = new Map(reconciledStockEntries.map((st) => [st.id, st]));
    const updatedExisting = (inMemoryDb.stockLedger || []).map((st) =>
      reconciledMap.has(st.id) ? reconciledMap.get(st.id)! : st
    );
    const existingIds = new Set(updatedExisting.map((st) => st.id));
    const newlyAdded = reconciledStockEntries.filter((st) => !existingIds.has(st.id));
    inMemoryDb.stockLedger = [...newlyAdded, ...updatedExisting];
  }
  if (savedPayment) {
    inMemoryDb.payments = [
      savedPayment,
      ...(inMemoryDb.payments || []).filter((p) => p.id !== savedPayment!.id),
    ];
  }
  if (createdCfsMarginEntry) {
    const legacyAccrualId = `cml_inv_${normalizedInvoice.id}`;
    inMemoryDb.cfsMarginLedger = deduplicateCfsMarginLedger([
      createdCfsMarginEntry,
      ...(inMemoryDb.cfsMarginLedger || []).filter(
        (e) =>
          e.id !== createdCfsMarginEntry!.id &&
          e.id !== legacyAccrualId &&
          !(e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.invoice_id === normalizedInvoice.id)
      ),
    ]);
  }
  if (createdCnRequest) {
    inMemoryDb.creditNoteRequests = [
      createdCnRequest,
      ...(inMemoryDb.creditNoteRequests || []).filter((r) => r.id !== createdCnRequest!.id),
    ];
  }

  await publishDbAccountSummaryForUserIds(
    [resolvedCfsUserForInv?.id, normalizedInvoice.retailer_id, updatedOrder.commission_agent_id],
    actorUser.tenant_id,
    now
  ).catch(() => {});

  return {
    success: true,
    statusCode: 201,
    invoice: normalizedInvoice,
    order: updatedOrder,
    payment: savedPayment,
    marginEntry: createdCfsMarginEntry,
    creditNoteRequest: createdCnRequest,
    stockLedgerEntries: reconciledStockEntries,
    pendingApproval: isPendingApproval,
    requestId,
  };
}

export async function getDbMarginPayoutRequests(tenantId?: string, cfsUserId?: string): Promise<MarginPayoutRequest[]> {
  const db = getFirestoreDb();
  if (db) {
    try {
      const snap = await getDocs(collection(db, 'margin_payout_requests'));
      inMemoryDb.marginPayoutRequests = snap.docs
        .map((d) => normalizeMarginPayoutRequest(d.id, d.data()))
        .sort((a, b) => new Date(b.requested_at || 0).getTime() - new Date(a.requested_at || 0).getTime());
    } catch {
      // fall back to cache
    }
  }
  return (inMemoryDb.marginPayoutRequests || []).filter(
    (r) =>
      (!tenantId || !r.tenant_id || r.tenant_id === tenantId) &&
      (!cfsUserId || r.cfs_user_id === cfsUserId)
  );
}

export async function createMarginPayoutRequestInDb(params: {
  cfsUserId: string;
  ledgerEntryIds: string[];
  notes?: string | null;
  requestPayload?: Partial<MarginPayoutRequest>;
  actorUser: User;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  request?: MarginPayoutRequest;
}> {
  const { cfsUserId, ledgerEntryIds, notes, requestPayload, actorUser } = params;
  if (!canInitiateMarginPayout(actorUser.role)) {
    return {
      success: false,
      statusCode: 403,
      error: `Access Denied: Role ${actorUser.role} cannot create CFS margin payout requests.`,
    };
  }

  const cfsUser = (inMemoryDb.users || []).find(
    (u) => (u.id === cfsUserId || u.firestore_doc_id === cfsUserId) && u.role === 'COMMISSION_AGENT'
  );
  if (!cfsUser) {
    return { success: false, statusCode: 404, error: 'CFS (COMMISSION_AGENT) partner not found.' };
  }

  const db = getFirestoreDb();
  if (db && (inMemoryDb.cfsMarginLedger || []).length === 0) {
    await getDbCfsMarginLedger(cfsUser.tenant_id);
  }

  const idSet = new Set((ledgerEntryIds || []).filter(Boolean));
  if (idSet.size === 0) {
    return { success: false, statusCode: 400, error: 'At least one eligible CFS margin entry is required.' };
  }

  const selectedEntries = (inMemoryDb.cfsMarginLedger || []).filter((e) => idSet.has(e.id));
  if (selectedEntries.length !== idSet.size) {
    return { success: false, statusCode: 404, error: 'One or more margin ledger entries were not found.' };
  }

  if (selectedEntries.some((e) => e.cfs_user_id !== cfsUser.id)) {
    return { success: false, statusCode: 400, error: 'All selected entries must belong to the same CFS user.' };
  }

  const blockedEntry = selectedEntries.find(
    (e) => e.entry_type !== 'ORDER_MARGIN_ACCRUED' || e.status !== 'ELIGIBLE_FOR_PAYOUT'
  );
  if (blockedEntry) {
    return {
      success: false,
      statusCode: 409,
      error:
        blockedEntry.status === 'LOCKED_UNPAID_INVOICE'
          ? `Invoice #${blockedEntry.invoice_number || blockedEntry.invoice_id} is not fully paid yet.`
          : `Margin entry ${blockedEntry.id} is already in status ${blockedEntry.status}.`,
    };
  }

  const now = new Date().toISOString();
  const tenantId = cfsUser.tenant_id || actorUser.tenant_id || 'tenant_ms_enterprises';
  const rawReqId = String(requestPayload?.id || `mpr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`).trim();
  const requestId = rawReqId.startsWith('mpr_') ? rawReqId : `mpr_${rawReqId}`;
  const requestNumber =
    requestPayload?.request_number || `MPR-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`;
  const totalGross = round2Margin(selectedEntries.reduce((s, e) => s + (Number(e.gross_order_amount) || 0), 0));
  const totalMargin = round2Margin(selectedEntries.reduce((s, e) => s + (Number(e.credit_amount) || 0), 0));
  if (totalMargin <= 0) {
    return { success: false, statusCode: 400, error: 'Total margin amount must exceed zero.' };
  }

  const newReq: MarginPayoutRequest = stripUndefined({
    id: requestId,
    tenant_id: tenantId,
    request_number: requestNumber,
    cfs_user_id: cfsUser.id,
    cfs_user_code: cfsUser.user_code || null,
    cfs_name: cfsUser.name,
    payout_cycle: resolveCfsPayoutCycle(cfsUser, inMemoryDb.tenantSettings[tenantId]),
    ledger_entry_ids: selectedEntries.map((e) => e.id),
    order_ids: Array.from(new Set(selectedEntries.map((e) => e.order_id).filter(Boolean) as string[])),
    invoice_ids: Array.from(new Set(selectedEntries.map((e) => e.invoice_id).filter(Boolean) as string[])),
    total_gross_amount: totalGross,
    total_margin_amount: totalMargin,
    total_payout_amount: totalMargin,
    status: 'PENDING_ADMIN_APPROVAL',
    requested_by_user_id: actorUser.id,
    requested_by_name: actorUser.name,
    requested_by_role: actorUser.role,
    requested_at: now,
    notes: notes?.trim() || requestPayload?.notes?.trim() || null,
    created_at: now,
    updated_at: now,
  });

  const updatedEntries: CfsMarginLedgerEntry[] = [];
  inMemoryDb.cfsMarginLedger = (inMemoryDb.cfsMarginLedger || []).map((e) => {
    if (!idSet.has(e.id)) return e;
    const next = stripUndefined({ ...e, status: 'REQUESTED' as const, payout_request_id: requestId, updated_at: now });
    updatedEntries.push(next);
    return next;
  });
  inMemoryDb.marginPayoutRequests = [
    newReq,
    ...(inMemoryDb.marginPayoutRequests || []).filter((r) => r.id !== requestId),
  ];

  const notif: WorkflowNotification = stripUndefined({
    id: `notif_mpr_req_${requestId}`,
    timestamp: now,
    created_at: now,
    tenant_id: tenantId,
    title: `CFS Margin Payout Approval Needed — ${requestNumber}`,
    message: `${actorUser.name} (${actorUser.role}) requested ₹${totalMargin.toLocaleString('en-IN')} CFS margin payout for ${cfsUser.name}.`,
    type: 'MARGIN_PAYOUT_REQUESTED',
    target_roles: ['ADMIN', 'SUB_ADMIN'],
    related_entity_id: requestId,
    related_entity_type: 'MARGIN_PAYOUT_REQUEST',
    retailer_name: cfsUser.name,
    is_read: false,
  });
  inMemoryDb.workflowNotifications = [notif, ...(inMemoryDb.workflowNotifications || [])];

  if (db) {
    await Promise.all([
      setDoc(doc(db, 'margin_payout_requests', newReq.id), newReq, { merge: true }),
      ...updatedEntries.map((e) => setDoc(doc(db, 'cfs_margin_ledger', e.id), e, { merge: true })),
      setDoc(doc(db, 'workflow_notifications', notif.id), notif, { merge: true }),
    ]);
  }

  await publishDbAccountSummaryForUserIds([cfsUser.id], tenantId, now);

  return { success: true, request: newReq };
}

export async function approveMarginPayoutRequestInDb(params: {
  requestId: string;
  actorUser: User;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  request?: MarginPayoutRequest;
}> {
  const { requestId, actorUser } = params;
  if (!canApproveMarginPayout(actorUser.role)) {
    return {
      success: false,
      statusCode: 403,
      error: `Access Denied: Only ADMIN or SUB_ADMIN may approve CFS margin payouts (found ${actorUser.role}).`,
    };
  }

  const db = getFirestoreDb();
  const canonicalLookupId = requestId.startsWith('mpr_') ? requestId : `mpr_${requestId}`;
  let reqObj = (inMemoryDb.marginPayoutRequests || []).find(
    (r) => r.id === requestId || r.id === canonicalLookupId
  );
  if (!reqObj && db) {
    try {
      const snap = await getDoc(doc(db, 'margin_payout_requests', requestId));
      if (snap.exists()) {
        reqObj = normalizeMarginPayoutRequest(snap.id, snap.data());
      } else if (canonicalLookupId !== requestId) {
        const canonSnap = await getDoc(doc(db, 'margin_payout_requests', canonicalLookupId));
        if (canonSnap.exists()) reqObj = normalizeMarginPayoutRequest(canonSnap.id, canonSnap.data());
      }
    } catch {
      // ignore
    }
  }
  if (!reqObj) {
    return { success: false, statusCode: 404, error: `Margin payout request ${requestId} not found.` };
  }
  if (reqObj.status !== 'PENDING_ADMIN_APPROVAL') {
    return { success: false, statusCode: 409, error: `Margin payout request is already ${reqObj.status}.` };
  }

  const now = new Date().toISOString();
  const approvedReq: MarginPayoutRequest = stripUndefined({
    ...reqObj,
    status: 'APPROVED_FOR_PAYOUT',
    reviewed_by_user_id: actorUser.id,
    reviewed_by_name: actorUser.name,
    reviewed_by_role: actorUser.role,
    reviewed_at: now,
    updated_at: now,
  });

  inMemoryDb.marginPayoutRequests = [
    approvedReq,
    ...(inMemoryDb.marginPayoutRequests || []).filter((r) => r.id !== approvedReq.id),
  ];

  const idSet = new Set(approvedReq.ledger_entry_ids || []);
  const invoiceIdSet = new Set(approvedReq.invoice_ids || []);
  const updatedEntries: CfsMarginLedgerEntry[] = [];
  const staleLedgerDocIds: string[] = [];
  inMemoryDb.cfsMarginLedger = deduplicateCfsMarginLedger(
    (inMemoryDb.cfsMarginLedger || []).map((e) => {
      const matchesReq =
        idSet.has(e.id) ||
        (e.invoice_id ? invoiceIdSet.has(e.invoice_id) : false) ||
        e.payout_request_id === approvedReq.id;
      if (matchesReq && e.entry_type === 'ORDER_MARGIN_ACCRUED') {
        const canonicalId = e.invoice_id ? getCanonicalCfsMarginAccrualId(e.invoice_id) : e.id;
        if (e.id !== canonicalId) staleLedgerDocIds.push(e.id);
        const next = stripUndefined({
          ...e,
          id: canonicalId,
          payout_request_id: approvedReq.id,
          status: 'APPROVED_FOR_PAYOUT' as const,
          updated_at: now,
        });
        updatedEntries.push(next);
        return next;
      }
      return e;
    })
  );

  const notif: WorkflowNotification = stripUndefined({
    id: `notif_mpr_app_${approvedReq.id}`,
    timestamp: now,
    created_at: now,
    tenant_id: approvedReq.tenant_id,
    title: `CFS Margin Payout Approved — ${approvedReq.request_number}`,
    message: `${actorUser.name} approved ₹${approvedReq.total_margin_amount.toLocaleString('en-IN')} CFS margin payout for ${approvedReq.cfs_name}. Ready for UTR release.`,
    type: 'MARGIN_PAYOUT_APPROVED',
    target_roles: ['ACCOUNTANT', 'ADMIN', 'SUB_ADMIN', 'COMMISSION_AGENT'],
    target_user_id: approvedReq.cfs_user_id,
    related_entity_id: approvedReq.id,
    related_entity_type: 'MARGIN_PAYOUT_REQUEST',
    retailer_name: approvedReq.cfs_name,
    is_read: false,
  });
  inMemoryDb.workflowNotifications = [notif, ...(inMemoryDb.workflowNotifications || [])];

  if (db) {
    await Promise.all([
      setDoc(doc(db, 'margin_payout_requests', approvedReq.id), approvedReq, { merge: true }),
      ...updatedEntries.map((e) => setDoc(doc(db, 'cfs_margin_ledger', e.id), e, { merge: true })),
      ...Array.from(new Set(staleLedgerDocIds)).map((dupId) =>
        deleteDoc(doc(db, 'cfs_margin_ledger', dupId)).catch(() => {})
      ),
      setDoc(doc(db, 'workflow_notifications', notif.id), notif, { merge: true }),
    ]);
  }

  await publishDbAccountSummaryForUserIds([approvedReq.cfs_user_id], approvedReq.tenant_id, now);

  return { success: true, request: approvedReq };
}

export async function rejectMarginPayoutRequestInDb(params: {
  requestId: string;
  actorUser: User;
  rejectionReason: string;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  request?: MarginPayoutRequest;
}> {
  const { requestId, actorUser, rejectionReason } = params;
  if (!canApproveMarginPayout(actorUser.role)) {
    return {
      success: false,
      statusCode: 403,
      error: `Access Denied: Only ADMIN or SUB_ADMIN may reject CFS margin payouts.`,
    };
  }
  const cleanReason = String(rejectionReason || '').trim();
  if (!cleanReason) {
    return { success: false, statusCode: 400, error: 'Rejection reason is required.' };
  }

  const db = getFirestoreDb();
  const canonicalLookupId = requestId.startsWith('mpr_') ? requestId : `mpr_${requestId}`;
  let reqObj = (inMemoryDb.marginPayoutRequests || []).find(
    (r) => r.id === requestId || r.id === canonicalLookupId
  );
  if (!reqObj && db) {
    try {
      const snap = await getDoc(doc(db, 'margin_payout_requests', requestId));
      if (snap.exists()) {
        reqObj = normalizeMarginPayoutRequest(snap.id, snap.data());
      } else if (canonicalLookupId !== requestId) {
        const canonSnap = await getDoc(doc(db, 'margin_payout_requests', canonicalLookupId));
        if (canonSnap.exists()) reqObj = normalizeMarginPayoutRequest(canonSnap.id, canonSnap.data());
      }
    } catch {
      // ignore
    }
  }
  if (!reqObj) {
    return { success: false, statusCode: 404, error: `Margin payout request ${requestId} not found.` };
  }
  if (reqObj.status !== 'PENDING_ADMIN_APPROVAL') {
    return { success: false, statusCode: 409, error: `Margin payout request is already ${reqObj.status}.` };
  }

  const now = new Date().toISOString();
  const rejectedReq: MarginPayoutRequest = stripUndefined({
    ...reqObj,
    status: 'REJECTED',
    rejection_reason: cleanReason,
    reviewed_by_user_id: actorUser.id,
    reviewed_by_name: actorUser.name,
    reviewed_by_role: actorUser.role,
    reviewed_at: now,
    updated_at: now,
  });

  inMemoryDb.marginPayoutRequests = [
    rejectedReq,
    ...(inMemoryDb.marginPayoutRequests || []).filter((r) => r.id !== rejectedReq.id),
  ];

  const idSet = new Set(rejectedReq.ledger_entry_ids || []);
  const invoiceIdSet = new Set(rejectedReq.invoice_ids || []);
  const revertedEntries: CfsMarginLedgerEntry[] = [];
  inMemoryDb.cfsMarginLedger = deduplicateCfsMarginLedger(
    (inMemoryDb.cfsMarginLedger || []).map((e) => {
      const matchesReq =
        idSet.has(e.id) ||
        (e.invoice_id ? invoiceIdSet.has(e.invoice_id) : false) ||
        e.payout_request_id === rejectedReq.id;
      if (matchesReq && e.entry_type === 'ORDER_MARGIN_ACCRUED') {
        const canonicalId = e.invoice_id ? getCanonicalCfsMarginAccrualId(e.invoice_id) : e.id;
        const next = stripUndefined({
          ...e,
          id: canonicalId,
          status: 'ELIGIBLE_FOR_PAYOUT' as const,
          payout_request_id: null,
          updated_at: now,
        });
        revertedEntries.push(next);
        return next;
      }
      return e;
    })
  );

  const notif: WorkflowNotification = stripUndefined({
    id: `notif_mpr_rej_${rejectedReq.id}`,
    timestamp: now,
    created_at: now,
    tenant_id: rejectedReq.tenant_id,
    title: `CFS Margin Payout Rejected — ${rejectedReq.request_number}`,
    message: `${actorUser.name} rejected ₹${rejectedReq.total_margin_amount.toLocaleString('en-IN')} CFS margin payout for ${rejectedReq.cfs_name}. Reason: ${cleanReason}.`,
    type: 'MARGIN_PAYOUT_REJECTED',
    target_roles: ['ACCOUNTANT', 'ADMIN', 'SUB_ADMIN'],
    target_user_id: rejectedReq.requested_by_user_id || undefined,
    related_entity_id: rejectedReq.id,
    related_entity_type: 'MARGIN_PAYOUT_REQUEST',
    retailer_name: rejectedReq.cfs_name,
    is_read: false,
  });
  inMemoryDb.workflowNotifications = [notif, ...(inMemoryDb.workflowNotifications || [])];

  if (db) {
    await Promise.all([
      setDoc(doc(db, 'margin_payout_requests', rejectedReq.id), rejectedReq, { merge: true }),
      ...revertedEntries.map((e) => setDoc(doc(db, 'cfs_margin_ledger', e.id), e, { merge: true })),
      setDoc(doc(db, 'workflow_notifications', notif.id), notif, { merge: true }),
    ]);
  }

  await publishDbAccountSummaryForUserIds([rejectedReq.cfs_user_id], rejectedReq.tenant_id, now);

  return { success: true, request: rejectedReq };
}

export async function disburseMarginPayoutRequestInDb(params: {
  requestId: string;
  actorUser: User;
  payoutMode: MarginPayoutMode | string;
  utrNumber: string;
  payoutDate: string;
  notes?: string | null;
}): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  request?: MarginPayoutRequest;
  debitEntry?: CfsMarginLedgerEntry;
}> {
  const { requestId, actorUser, payoutMode, utrNumber, payoutDate, notes } = params;
  if (!canDisburseMarginPayout(actorUser.role)) {
    return {
      success: false,
      statusCode: 403,
      error: `Access Denied: Role ${actorUser.role} cannot disburse CFS margin payouts.`,
    };
  }
  const cleanUtr = String(utrNumber || '').trim();
  if (!cleanUtr) {
    return { success: false, statusCode: 400, error: 'UTR / Bank Reference Number is required.' };
  }

  const db = getFirestoreDb();
  const canonicalLookupId = requestId.startsWith('mpr_') ? requestId : `mpr_${requestId}`;
  let reqObj = (inMemoryDb.marginPayoutRequests || []).find(
    (r) => r.id === requestId || r.id === canonicalLookupId
  );
  if (!reqObj && db) {
    try {
      const snap = await getDoc(doc(db, 'margin_payout_requests', requestId));
      if (snap.exists()) {
        reqObj = normalizeMarginPayoutRequest(snap.id, snap.data());
      } else if (canonicalLookupId !== requestId) {
        const canonSnap = await getDoc(doc(db, 'margin_payout_requests', canonicalLookupId));
        if (canonSnap.exists()) reqObj = normalizeMarginPayoutRequest(canonSnap.id, canonSnap.data());
      }
    } catch {
      // ignore
    }
  }
  if (!reqObj) {
    return { success: false, statusCode: 404, error: `Margin payout request ${requestId} not found.` };
  }
  if (reqObj.status !== 'APPROVED_FOR_PAYOUT') {
    return {
      success: false,
      statusCode: 409,
      error: `Cannot disburse payout until approved by Admin/Sub-Admin (current status: ${reqObj.status}).`,
    };
  }

  const now = new Date().toISOString();
  const mode = normalizeMarginPayoutMode(payoutMode);
  const cleanDate = ensureFullISO(payoutDate, now);

  const paidReq: MarginPayoutRequest = stripUndefined({
    ...reqObj,
    total_payout_amount: reqObj.total_payout_amount ?? reqObj.total_margin_amount,
    status: 'PAID',
    disbursed_by_user_id: actorUser.id,
    disbursed_by_name: actorUser.name,
    payout_mode: mode,
    utr_number: cleanUtr,
    utr_reference: cleanUtr,
    payout_date: cleanDate,
    paid_at: now,
    notes: notes?.trim() || reqObj.notes || null,
    updated_at: now,
  });

  inMemoryDb.marginPayoutRequests = [
    paidReq,
    ...(inMemoryDb.marginPayoutRequests || []).filter((r) => r.id !== paidReq.id),
  ];

  const idSet = new Set(paidReq.ledger_entry_ids || []);
  const invoiceIdSet = new Set(paidReq.invoice_ids || []);
  const paidAccruals: CfsMarginLedgerEntry[] = [];
  const staleLedgerDocIds: string[] = [];
  const updatedLedgerEntries = (inMemoryDb.cfsMarginLedger || []).map((e) => {
    const matchesReq =
      idSet.has(e.id) ||
      (e.invoice_id ? invoiceIdSet.has(e.invoice_id) : false) ||
      e.payout_request_id === paidReq.id;
    if (matchesReq && e.entry_type === 'ORDER_MARGIN_ACCRUED') {
      const canonicalId = e.invoice_id ? getCanonicalCfsMarginAccrualId(e.invoice_id) : e.id;
      if (e.id !== canonicalId) staleLedgerDocIds.push(e.id);
      const next = stripUndefined({
        ...e,
        id: canonicalId,
        payout_request_id: paidReq.id,
        status: 'PAID' as const,
        payout_mode: mode,
        utr_number: cleanUtr,
        utr_reference: cleanUtr,
        payout_date: cleanDate,
        paid_at: now,
        updated_at: now,
      });
      paidAccruals.push(next);
      return next;
    }
    return e;
  });

  const debitEntry = stripUndefined(
    buildCfsMarginPayoutDebitEntry({
      request: paidReq,
      disbursedByUser: actorUser,
      payoutMode: mode,
      utrNumber: cleanUtr,
      payoutDate: cleanDate,
      notes,
      nowIso: now,
    })
  );
  inMemoryDb.cfsMarginLedger = deduplicateCfsMarginLedger([
    debitEntry,
    ...updatedLedgerEntries.filter((e) => e.id !== debitEntry.id),
  ]);

  const notif: WorkflowNotification = stripUndefined({
    id: `notif_mpr_paid_${paidReq.id}`,
    timestamp: now,
    created_at: now,
    tenant_id: paidReq.tenant_id,
    title: `CFS Margin Released — ₹${paidReq.total_margin_amount.toLocaleString('en-IN')}`,
    message: `Your CFS Margin payout ${paidReq.request_number} of ₹${paidReq.total_margin_amount.toLocaleString('en-IN')} was paid via ${mode} (Ref/UTR: ${cleanUtr}) on ${cleanDate}.`,
    type: 'MARGIN_PAYOUT_PAID',
    target_roles: ['COMMISSION_AGENT', 'ACCOUNTANT', 'ADMIN'],
    target_user_id: paidReq.cfs_user_id,
    related_entity_id: paidReq.id,
    related_entity_type: 'MARGIN_PAYOUT_REQUEST',
    retailer_name: paidReq.cfs_name,
    is_read: false,
  });
  inMemoryDb.workflowNotifications = [notif, ...(inMemoryDb.workflowNotifications || [])];

  if (db) {
    await Promise.all([
      setDoc(doc(db, 'margin_payout_requests', paidReq.id), paidReq, { merge: true }),
      ...paidAccruals.map((e) => setDoc(doc(db, 'cfs_margin_ledger', e.id), e, { merge: true })),
      ...Array.from(new Set(staleLedgerDocIds)).map((dupId) =>
        deleteDoc(doc(db, 'cfs_margin_ledger', dupId)).catch(() => {})
      ),
      setDoc(doc(db, 'cfs_margin_ledger', debitEntry.id), debitEntry, { merge: true }),
      setDoc(doc(db, 'workflow_notifications', notif.id), notif, { merge: true }),
    ]);
  }

  await publishDbAccountSummaryForUserIds([paidReq.cfs_user_id], paidReq.tenant_id, now);

  return { success: true, request: paidReq, debitEntry };
}

export async function deduplicateAndSyncCfsMarginLedgerInDb(tenantId?: string): Promise<{
  success: boolean;
  deletedCount: number;
  upsertedCount: number;
  updatedUsersCount: number;
  entries: CfsMarginLedgerEntry[];
}> {
  const db = getFirestoreDb();
  let rawCandidates: Array<{ docId: string; entry: CfsMarginLedgerEntry }> = [];
  if (db) {
    try {
      const snap = await getDocs(collection(db, 'cfs_margin_ledger'));
      rawCandidates = snap.docs
        .map((d) => ({ docId: d.id, entry: normalizeCfsMarginLedgerEntry(d.id, d.data()) }))
        .filter((cand) => !tenantId || !cand.entry.tenant_id || cand.entry.tenant_id === tenantId);
    } catch {
      rawCandidates = (inMemoryDb.cfsMarginLedger || [])
        .filter((e) => !tenantId || !e.tenant_id || e.tenant_id === tenantId)
        .map((entry) => ({ docId: entry.id, entry }));
    }
  } else {
    rawCandidates = (inMemoryDb.cfsMarginLedger || [])
      .filter((e) => !tenantId || !e.tenant_id || e.tenant_id === tenantId)
      .map((entry) => ({ docId: entry.id, entry }));
  }

  const scopedInvoices = tenantId
    ? (inMemoryDb.invoices || []).filter((i) => i.tenant_id === tenantId)
    : inMemoryDb.invoices || [];
  const scopedOrders = tenantId
    ? (inMemoryDb.orders || []).filter((o) => o.tenant_id === tenantId)
    : inMemoryDb.orders || [];
  const scopedUsers = tenantId
    ? (inMemoryDb.users || []).filter((u) => u.tenant_id === tenantId)
    : inMemoryDb.users || [];
  const scopedDists = tenantId
    ? (inMemoryDb.distributors || []).filter((d) => d.tenant_id === tenantId)
    : inMemoryDb.distributors || [];
  const scopedCompanies = tenantId
    ? (inMemoryDb.companies || []).filter((c) => c.tenant_id === tenantId)
    : inMemoryDb.companies || [];

  const reconciled = reconcileAndDeduplicateCfsMarginLedger({
    entries: rawCandidates,
    invoices: scopedInvoices,
    orders: scopedOrders,
    users: scopedUsers,
    distributors: scopedDists,
    companies: scopedCompanies,
  });

  const otherTenantEntries = (inMemoryDb.cfsMarginLedger || []).filter(
    (e) => tenantId && e.tenant_id && e.tenant_id !== tenantId
  );
  inMemoryDb.cfsMarginLedger = deduplicateCfsMarginLedger([
    ...reconciled.deduplicatedEntries,
    ...otherTenantEntries,
  ]);

  if (db) {
    const ops: Array<{ type: 'upsert' | 'delete'; docId: string; payload?: CfsMarginLedgerEntry }> = [];
    reconciled.docsToUpsert.forEach((entry) => ops.push({ type: 'upsert', docId: entry.id, payload: stripUndefined(entry) }));
    reconciled.docIdsToDelete.forEach((docId) => ops.push({ type: 'delete', docId }));
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      ops.slice(i, i + 400).forEach((op) => {
        const ref = doc(db, 'cfs_margin_ledger', op.docId);
        if (op.type === 'upsert' && op.payload) {
          batch.set(ref, op.payload, { merge: true });
        } else if (op.type === 'delete') {
          batch.delete(ref);
        }
      });
      await batch.commit();
    }
  }

  const cfsUserIds = scopedUsers.filter((u) => u.role === 'COMMISSION_AGENT').map((u) => u.id);
  await publishDbAccountSummaryForUserIds(cfsUserIds, tenantId);

  return {
    success: true,
    deletedCount: reconciled.docIdsToDelete.length,
    upsertedCount: reconciled.docsToUpsert.length,
    updatedUsersCount: cfsUserIds.length,
    entries: reconciled.deduplicatedEntries,
  };
}
