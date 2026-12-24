import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  runTransaction,
  onSnapshot,
  Unsubscribe
} from 'firebase/firestore';
import { getDb, isFirebaseConfigured, getFirebaseConfig, getFirebaseAuth } from './config';
import {
  Tenant,
  TenantSettings,
  Company,
  DispatchPoint,
  SKU,
  Retailer,
  DistributorInstitution,
  Beat,
  Order,
  OrderLine,
  OrderStatus,
  StockLedgerEntry,
  ReturnableAssetLedgerEntry,
  StockCorrectionRequest,
  Invoice,
  Claim,
  Payment,
  PartyLedgerEntry,
  CreditNoteRequest,
  SalesRepRemittanceEntry,
  WorkflowNotification,
  InwardReceipt,
  DispatchAllocation,
  StockTransfer,
  CfsMarginLedgerEntry,
  MarginPayoutRequest,
  AccountSummary,
  User
} from '../types';
import { getPlatformForRole, getSavedSession, sanitizeUserForClient } from '../utils/authClient';
import {
  computeUserAccountSummary,
  computeUserLiveCreditProfile,
  extractPaymentNumberFromText,
  isCreditTrackedUserRole,
  normalizePaymentStatusValue,
  normalizeUserCreditGate,
  PartyCreditProfile,
  reconcileAndDeduplicatePartyLedgerEntries,
  resolveCanonicalPartyIdentityForLedger,
} from '../utils/creditLedger';
import {
  computeCfsMarginSummary,
  deduplicateCfsMarginLedger,
  getCanonicalCfsMarginAccrualId,
  getCanonicalCfsMarginPayoutDebitId,
  normalizeCfsMarginLedgerEntry,
  normalizeCfsPayoutCycle,
  normalizeMarginPayoutRequest,
  reconcileAndDeduplicateCfsMarginLedger,
} from '../utils/cfsMarginLedger';
import {
  calculateInclusiveLineTaxBreakdown,
  reconcileOrderAttribution,
  resolveLineTaxRate,
} from '../utils/caRoutingLogic';
import { deduplicateSalesRepRemittanceLedger } from '../utils/salesRepMetrics';
import {
  formatAlreadyDeliveredConflictMessage,
  getISTDateString,
  getOrderForwardStatusRank,
  normalizeTimestampToISO,
} from '../utils/dispatchBatching';
import { backfillMissingUserCodes, normalizeUserCode } from '../utils/userCode';
import { normalizeDispatchPoint } from '../utils/dispatchRouting';
import {
  normalizeDispatchAllocation,
  normalizeInwardReceipt,
  normalizeStockCorrectionRequest,
  normalizeStockTransfer,
} from '../utils/dispatcherSync';


export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): FirestoreErrorInfo {
  const auth = getFirebaseAuth();
  const rawMsg = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: rawMsg,
    authInfo: {
      userId: auth?.currentUser?.uid || null,
      email: auth?.currentUser?.email || null,
      emailVerified: auth?.currentUser?.emailVerified || null,
      isAnonymous: auth?.currentUser?.isAnonymous || null,
      tenantId: auth?.currentUser?.tenantId || null,
      providerInfo: auth?.currentUser?.providerData?.map((provider) => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || [],
    },
    operationType,
    path,
  };
  console.warn('Firestore Operation Notice:', JSON.stringify(errInfo));
  return errInfo;
}

export interface FirestoreStoreData {
  tenants: Tenant[];
  tenantSettings: Record<string, TenantSettings>;
  companies: Company[];
  dispatchPoints: DispatchPoint[];
  skus: SKU[];
  beats: Beat[];
  retailers: Retailer[];
  distributors: DistributorInstitution[];
  orders: Order[];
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
  workflowNotifications: WorkflowNotification[];
  inwardReceipts: InwardReceipt[];
  dispatchAllocations: DispatchAllocation[];
  stockTransfers: StockTransfer[];
  users: User[];
}

export const COLLECTIONS = {
  TENANTS: 'tenants',
  TENANT_SETTINGS: 'tenant_settings',
  COMPANIES: 'companies',
  DISPATCH_POINTS: 'dispatch_points',
  SKUS: 'skus',
  BEATS: 'beats',
  RETAILERS: 'retailers',
  DISTRIBUTORS: 'distributors',
  ORDERS: 'orders',
  INWARD_RECEIPTS: 'inward_receipts',
  DISPATCH_ALLOCATIONS: 'dispatch_allocations',
  STOCK_TRANSFERS: 'stock_transfers',
  STOCK_LEDGER: 'stock_ledger',
  RETURNABLE_ASSET_LEDGER: 'returnable_asset_ledger',
  STOCK_CORRECTION_REQUESTS: 'stock_correction_requests',
  INVOICES: 'invoices',
  CLAIMS: 'claims',
  PAYMENTS: 'payments',
  PARTY_LEDGER: 'party_ledger',
  CFS_MARGIN_LEDGER: 'cfs_margin_ledger',
  MARGIN_PAYOUT_REQUESTS: 'margin_payout_requests',
  CREDIT_NOTE_REQUESTS: 'credit_note_requests',
  SALES_REP_REMITTANCE_LEDGER: 'sales_rep_remittance_ledger',
  WORKFLOW_NOTIFICATIONS: 'workflow_notifications',
  PAYMENT_AUDIT_LOGS: 'payment_audit_logs',
  USERS: 'users',
  METADATA: '_metadata'
} as const;

let cachedLookupUsers: User[] = [];
let cachedLookupDistributors: DistributorInstitution[] = [];
let cachedLookupRetailers: Retailer[] = [];
let cachedLookupPayments: Payment[] = [];

export const resolvePartyDisplayName = (
  partyId?: string | null,
  existingName?: string | null,
  users: User[] = cachedLookupUsers,
  distributors: DistributorInstitution[] = cachedLookupDistributors,
  retailers: Retailer[] = cachedLookupRetailers
): string => {
  const trimmed = typeof existingName === 'string' ? existingName.trim() : '';
  if (trimmed) return trimmed;
  if (!partyId) return '';
  const u = (users || []).find((x) => x.id === partyId || x.firestore_doc_id === partyId);
  if (u?.name?.trim()) return u.name.trim();
  const d = (distributors || []).find((x) => x.id === partyId);
  if (d?.name?.trim()) return d.name.trim();
  const r = (retailers || []).find((x) => x.id === partyId);
  if (r?.name?.trim()) return r.name.trim();
  return '';
};

export const normalizePaymentModeValue = (rawMode?: string | null): Payment['payment_mode'] => {
  const m = String(rawMode || '').trim().toUpperCase();
  if (m === 'NEFT' || m === 'RTGS' || m === 'NEFT_RTGS') return 'NEFT_RTGS';
  if (m === 'CASH') return 'CASH';
  if (m === 'CHEQUE') return 'CHEQUE';
  return 'UPI';
};

export const normalizeFirestorePayment = (
  docId: string,
  raw: any,
  users: User[] = cachedLookupUsers,
  distributors: DistributorInstitution[] = cachedLookupDistributors,
  retailers: Retailer[] = cachedLookupRetailers
): Payment => {
  const data = (raw || {}) as Payment;
  const isRemit = data.payment_purpose === 'SALES_REP_REMITTANCE';
  const resolvedRetailerId =
    data.retailer_id ??
    (isRemit
      ? data.remitted_by_user_id || data.collector_id || data.party_id || null
      : data.party_id ?? null);
  const resolvedName = resolvePartyDisplayName(
    resolvedRetailerId,
    data.retailer_name || data.remitted_by_name,
    users,
    distributors,
    retailers
  );
  const normalizedMode = normalizePaymentModeValue((data as any).payment_mode);
  const amountVal = Number(data.amount) || 0;
  const submittedAmount = Number(data.submitted_amount ?? amountVal) || 0;
  const verifiedAmount =
    data.verified_amount !== undefined && data.verified_amount !== null
      ? Number(data.verified_amount)
      : null;
  const variance =
    data.amount_variance !== undefined && data.amount_variance !== null
      ? Number(data.amount_variance)
      : verifiedAmount !== null
        ? Math.round((verifiedAmount - submittedAmount) * 100) / 100
        : null;
  return {
    ...data,
    id: data.id || docId,
    tenant_id: data.tenant_id || 'tenant_ms_enterprises',
    retailer_id: resolvedRetailerId,
    retailer_name: resolvedName,
    collector_id: data.collector_id ?? (isRemit ? data.remitted_by_user_id || data.retailer_id || null : null),
    matched_invoice_id: data.matched_invoice_id ?? null,
    payment_mode: normalizedMode,
    bank_name: normalizedMode === 'CASH' ? null : (data.bank_name ?? null),
    reference_number: data.reference_number || data.utr_number || '',
    linked_order_ids: Array.isArray(data.linked_order_ids) ? data.linked_order_ids : undefined,
    amount: amountVal,
    submitted_amount: submittedAmount,
    verified_amount: verifiedAmount,
    amount_variance: variance,
    mismatch_reason: data.mismatch_reason ?? null,
    verification_note: data.verification_note ?? null,
    discrepancy_status: data.discrepancy_status ?? null,
    submitted_by_user_id: data.submitted_by_user_id ?? null,
    short_receipt_requested_by_user_id: data.short_receipt_requested_by_user_id ?? null,
    short_receipt_requested_by_name: data.short_receipt_requested_by_name ?? null,
    short_receipt_requested_at: data.short_receipt_requested_at ?? null,
    verification_audit_log: Array.isArray(data.verification_audit_log) ? data.verification_audit_log : [],
    status: normalizePaymentStatusValue((data as any).status),
  };
};

export const normalizeFirestoreInvoice = (
  docId: string,
  raw: any,
  users: User[] = cachedLookupUsers,
  distributors: DistributorInstitution[] = cachedLookupDistributors,
  retailers: Retailer[] = cachedLookupRetailers
): Invoice => {
  const data = (raw || {}) as Invoice;
  const normalizedPartyId = data.retailer_id || data.cfs_user_id || '';
  const resolvedName = resolvePartyDisplayName(
    normalizedPartyId,
    data.retailer_name,
    users,
    distributors,
    retailers
  );
  return {
    ...data,
    id: data.id || docId,
    tenant_id: data.tenant_id || 'tenant_ms_enterprises',
    retailer_id: normalizedPartyId,
    retailer_name: resolvedName,
    cfs_user_id: data.cfs_user_id ?? null,
    paid_amount: Number(data.paid_amount) || 0,
    total_amount: Number(data.total_amount) || 0,
  };
};

export const normalizeFirestorePartyLedgerEntry = (
  docId: string,
  raw: any,
  users: User[] = cachedLookupUsers,
  distributors: DistributorInstitution[] = cachedLookupDistributors,
  retailers: Retailer[] = cachedLookupRetailers,
  payments: Payment[] = cachedLookupPayments
): PartyLedgerEntry => {
  const data = (raw || {}) as PartyLedgerEntry;
  const resolvedId = data.id || docId;
  const identity = resolveCanonicalPartyIdentityForLedger({
    rawPartyId: data.party_id,
    users,
    distributors,
    retailers,
    fallbackName: data.party_name,
    fallbackKind: data.party_kind,
    existingUserCode: data.user_code,
    tenantId: data.tenant_id || 'tenant_ms_enterprises',
  });
  const idDerivedPayId = resolvedId.startsWith('pl_pay_')
    ? resolvedId.slice('pl_pay_'.length)
    : docId.startsWith('pl_pay_')
      ? docId.slice('pl_pay_'.length)
      : null;
  const matchedPayment =
    (data.payment_id ? payments.find((p) => p.id === data.payment_id) : undefined) ||
    (idDerivedPayId ? payments.find((p) => p.id === idDerivedPayId) : undefined);
  const paymentNumber =
    data.payment_number ||
    matchedPayment?.payment_number ||
    extractPaymentNumberFromText(data.notes) ||
    null;

  return {
    ...data,
    id: resolvedId,
    tenant_id: data.tenant_id || 'tenant_ms_enterprises',
    party_id: identity.partyId || data.party_id,
    user_code: data.user_code ?? identity.userCode ?? null,
    party_name:
      identity.partyName ||
      resolvePartyDisplayName(
        data.party_id,
        data.party_name,
        users,
        distributors,
        retailers
      ),
    payment_id: data.payment_id ?? matchedPayment?.id ?? idDerivedPayId ?? null,
    payment_number: paymentNumber,
  };
};

export const normalizeFirestoreCreditNoteRequest = (
  docId: string,
  raw: any,
  users: User[] = cachedLookupUsers,
  distributors: DistributorInstitution[] = cachedLookupDistributors,
  retailers: Retailer[] = cachedLookupRetailers
): CreditNoteRequest => {
  const data = (raw || {}) as CreditNoteRequest;
  return {
    ...data,
    id: data.id || docId,
    tenant_id: data.tenant_id || 'tenant_ms_enterprises',
    party_name: resolvePartyDisplayName(
      data.party_id,
      data.party_name,
      users,
      distributors,
      retailers
    ),
  };
};

export const normalizeFirestoreCompany = (docId: string, raw: any): Company => {
  const data = (raw || {}) as Partial<Company>;
  const rawLogo = typeof data.logo_url === 'string' ? data.logo_url.trim() : '';
  return {
    ...(data as Company),
    id: data.id || docId,
    tenant_id: data.tenant_id || 'tenant_ms_enterprises',
    name: data.name || '',
    code: data.code || '',
    relationship_type: data.relationship_type || 'CF',
    gstin: data.gstin || '',
    contact_person: data.contact_person || '',
    email: data.email || '',
    phone: data.phone || '',
    dispatch_point_id: data.dispatch_point_id || '',
    logo_url: rawLogo ? rawLogo : null,
  };
};

/**
 * Checks if the Firestore database is empty or has not been seeded yet.
 */
export const checkDatabaseNeedsSeeding = async (): Promise<{ needsSeeding: boolean; error?: string }> => {
  const db = getDb();
  if (!db) return { needsSeeding: false, error: 'Firebase SDK not initialized' };

  try {
    const metaDocRef = doc(db, COLLECTIONS.METADATA, 'initial_seed');
    const metaSnap = await getDoc(metaDocRef);
    if (metaSnap.exists()) {
      return { needsSeeding: false };
    }

    // Also check if tenants collection has any items
    const tenantsSnap = await getDocs(collection(db, COLLECTIONS.TENANTS));
    return { needsSeeding: tenantsSnap.empty };
  } catch (error: any) {
    console.warn('Could not query Firestore metadata for seeding check:', error);
    return { 
      needsSeeding: false, 
      error: error?.code || error?.message || 'Database query error' 
    };
  }
};

export interface SeedProgressCallback {
  (step: string, current: number, total: number): void;
}

/**
 * Seeds all initial static data into Firestore collections with granular batches and progress reporting.
 */
export const seedInitialFirestoreData = async (
  force: boolean = false,
  onProgress?: SeedProgressCallback
): Promise<{ success: boolean; message: string; count: number; error?: string; stepFailed?: string }> => {
  const db = getDb();
  if (!db) {
    return { 
      success: false, 
      message: 'Firestore is not configured or initialized. Verify project ID and credentials.', 
      count: 0,
      error: 'Firebase database instance is null' 
    };
  }

  try {
    if (!force) {
      const checkResult = await checkDatabaseNeedsSeeding();
      if (!checkResult.needsSeeding && !checkResult.error) {
        return { success: true, message: 'Firestore database is already populated with data.', count: 0 };
      }
    }

    let totalRecords = 0;
    let seedSource: any = {};
    try {
      const sessionToken = getSavedSession()?.token;
      const res = await fetch('/api/bootstrap', {
        headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined,
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.database) {
          seedSource = json.database;
        }
      }
    } catch (e) {
      console.warn('Could not fetch bootstrap data from server for Firestore seeding', e);
    }

    const collectionsToSeed = [
      { name: COLLECTIONS.TENANTS, data: seedSource.tenants || [], label: 'Tenants' },
      { 
        name: COLLECTIONS.TENANT_SETTINGS, 
        data: Object.entries(seedSource.tenantSettings || {}).map(([id, val]: [string, any]) => ({ ...val, id })), 
        label: 'Tenant Settings' 
      },
      { name: COLLECTIONS.COMPANIES, data: seedSource.companies || [], label: 'Principal Companies' },
      {
        name: COLLECTIONS.DISPATCH_POINTS,
        data: (seedSource.dispatchPoints || []).map((dp: any) => normalizeDispatchPoint(dp, dp?.id)),
        label: 'Warehouses / Depots',
      },
      { name: COLLECTIONS.SKUS, data: seedSource.skus || [], label: 'SKU Catalog' },
      { name: COLLECTIONS.BEATS, data: seedSource.beats || [], label: 'Beats & Field Routes' },
      { name: COLLECTIONS.RETAILERS, data: seedSource.retailers || [], label: 'Retail Outlets' },
      { name: COLLECTIONS.DISTRIBUTORS, data: seedSource.distributors || [], label: 'Distributors & Institutions' },
      { name: COLLECTIONS.ORDERS, data: seedSource.orders || [], label: 'Sales Orders' },
      { name: COLLECTIONS.STOCK_LEDGER, data: seedSource.stockLedger || [], label: 'Stock Ledger' },
      { name: COLLECTIONS.INVOICES, data: seedSource.invoices || [], label: 'Invoices' },
      { name: COLLECTIONS.CLAIMS, data: seedSource.claims || [], label: 'Claims' },
      { name: COLLECTIONS.PAYMENTS, data: seedSource.payments || [], label: 'Payment Collections' },
      { name: COLLECTIONS.USERS, data: seedSource.users || [], label: 'User Master Accounts' },
    ];

    const totalSteps = collectionsToSeed.length + 1;
    let stepIndex = 0;

    for (const col of collectionsToSeed) {
      stepIndex++;
      if (onProgress) {
        onProgress(`Writing ${col.label} (${col.data.length} records)...`, stepIndex, totalSteps);
      }

      // Chunk into batches of up to 200 items (Firestore limit is 500)
      const chunkSize = 200;
      for (let i = 0; i < col.data.length; i += chunkSize) {
        const chunk = col.data.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        for (const item of chunk) {
          const docId = (item as any).id || `doc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
          const ref = doc(db, col.name, docId);
          batch.set(ref, stripUndefined(item));
          totalRecords++;
        }
        await batch.commit();
      }
    }

    // Write Metadata Marker
    stepIndex++;
    if (onProgress) {
      onProgress('Finalizing seed metadata...', stepIndex, totalSteps);
    }
    const metaRef = doc(db, COLLECTIONS.METADATA, 'initial_seed');
    await setDoc(metaRef, {
      seeded_at: new Date().toISOString(),
      version: 1,
      total_records: totalRecords,
      tenants_count: (seedSource.tenants || []).length,
      companies_count: (seedSource.companies || []).length,
      skus_count: (seedSource.skus || []).length,
      retailers_count: (seedSource.retailers || []).length,
      orders_count: (seedSource.orders || []).length,
    });

    return {
      success: true,
      message: `Successfully seeded ${totalRecords} records across all 12 Firestore collections!`,
      count: totalRecords
    };
  } catch (error: any) {
    handleFirestoreError(error, OperationType.WRITE, 'initial_seed');

    let friendlyMessage = error?.message || 'Failed to seed Firestore data';
    const errorCode = error?.code || '';

    if (errorCode === 'permission-denied' || friendlyMessage.includes('permission-denied') || friendlyMessage.includes('Missing or insufficient permissions')) {
      friendlyMessage = 'PERMISSION DENIED: Your Firebase Firestore Security Rules are blocking writes. Go to Firebase Console > Firestore Database > Rules and set "allow read, write: if true;" for testing.';
    } else if (errorCode === 'not-found' || friendlyMessage.includes('not-found') || friendlyMessage.includes('database does not exist')) {
      friendlyMessage = 'DATABASE NOT FOUND: Cloud Firestore has not been created yet in your Firebase Project. Go to Firebase Console > Build > Firestore Database and click "Create Database".';
    } else if (errorCode === 'unavailable') {
      friendlyMessage = 'FIRESTORE UNAVAILABLE: Unable to reach Firebase servers. Please check your internet connection or project status.';
    }

    return {
      success: false,
      message: friendlyMessage,
      count: 0,
      error: errorCode || error?.message,
    };
  }
};

export interface FetchFirestoreResult {
  success: boolean;
  data: FirestoreStoreData | null;
  isPermissionDenied: boolean;
  errorMessage?: string;
}

/**
 * Recursively strips `undefined` properties from objects and array items
 * because Cloud Firestore rejects any `undefined` field values on writes.
 */
export function stripUndefined<T>(value: T): T {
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

export const normalizeFirestoreStockLedgerEntry = (
  docId: string,
  raw: any
): StockLedgerEntry => {
  const data = (raw || {}) as Record<string, any>;
  return stripUndefined({
    ...(data as StockLedgerEntry),
    id: data.id || docId,
    timestamp:
      normalizeTimestampToISO(data.timestamp) ||
      normalizeTimestampToISO(data.created_at) ||
      '',
    ack_timestamp: normalizeTimestampToISO(data.ack_timestamp) || undefined,
    variance_reviewed_at: normalizeTimestampToISO(data.variance_reviewed_at) ?? null,
    ...(data.created_at !== undefined
      ? { created_at: normalizeTimestampToISO(data.created_at) || undefined }
      : {}),
    ...(data.updated_at !== undefined
      ? { updated_at: normalizeTimestampToISO(data.updated_at) || undefined }
      : {}),
  }) as StockLedgerEntry;
};

/**
 * Normalizes an order document from Firestore on ingestion.
 * Resolves missing tenant_id, maps lines from items, and ensures consistent keys,
 * while strictly preserving the status from Firestore as-is (no CLEARED to VERIFIED conversion).
 */
export const normalizeFirestoreOrder = (
  docId: string,
  raw: any,
  users: User[] = [],
  distributors: DistributorInstitution[] = []
): Order => {
  if (!raw || typeof raw !== 'object') {
    return {
      id: docId,
      tenant_id: 'tenant_ms_enterprises',
      order_number: docId,
      channel: 'GT',
      company_id: '',
      retailer_id: null,
      retailer_name_raw: '',
      beat_name: '',
      dispatch_point_id: '',
      created_by_user_id: '',
      order_date: new Date().toISOString(),
      delivery_date: '',
      status: 'PENDING_VERIFICATION',
      total_amount: 0,
      total_payable: 0,
      tax_amount: 0,
      gst_amount: 0,
      taxable_subtotal: 0,
      gross_subtotal: 0,
      is_tax_inclusive: true,
      lines: [],
      has_below_cost_lines: false,
    };
  }

  const tenantId = raw.tenant_id || 'tenant_ms_enterprises';
  const orderId = raw.id || docId;
  const orderNumber = raw.order_number || docId;

  const rawLines =
    Array.isArray(raw.lines) && raw.lines.length > 0
      ? raw.lines
      : Array.isArray(raw.items) && raw.items.length > 0
        ? raw.items
        : [];

  const lines: OrderLine[] = rawLines.map((it: any, idx: number) => {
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
      principal_discount_slab: it.principal_discount_slab || undefined,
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

  const linesSum = Math.round(lines.reduce((s, l) => s + (Number(l.total) || 0), 0) * 100) / 100;
  const rawTotal =
    raw.total_amount != null && !Number.isNaN(Number(raw.total_amount))
      ? Number(raw.total_amount)
      : raw.total_payable != null && !Number.isNaN(Number(raw.total_payable))
        ? Number(raw.total_payable)
        : linesSum;
  const resolvedTotal = Math.round(Math.max(0, rawTotal || linesSum) * 100) / 100;
  const linesTaxSum = lines.reduce((s, l) => s + (Number(l.gst_amount ?? l.tax_amount) || 0), 0);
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

  const normCreatedAt = normalizeTimestampToISO(raw.created_at);
  const normUpdatedAt = normalizeTimestampToISO(raw.updated_at);
  const normOrderDate =
    normalizeTimestampToISO(raw.order_date) ||
    normCreatedAt ||
    new Date().toISOString();
  const normDeliveryDate = normalizeTimestampToISO(raw.delivery_date) || '';
  const normVerifiedAt = normalizeTimestampToISO(raw.verified_at);
  const normDispatchedAt = normalizeTimestampToISO(raw.dispatched_at);
  const normPickedUpAt = normalizeTimestampToISO(raw.picked_up_at);
  const normDeliveredAt = normalizeTimestampToISO(raw.delivered_at);
  const normInvoicedAt = normalizeTimestampToISO(raw.invoiced_at);
  const normConfirmedAt = normalizeTimestampToISO(raw.confirmed_at);
  const normDispatchDate = raw.dispatch_date
    ? getISTDateString(raw.dispatch_date) || normalizeTimestampToISO(raw.dispatch_date)
    : null;
  const normDeliveryModifiedAt = normalizeTimestampToISO(raw.delivery_modified_at);
  const normVarianceReviewedAt = normalizeTimestampToISO(raw.variance_reviewed_at);

  const baseOrder = stripUndefined({
    ...raw,
    id: orderId,
    tenant_id: tenantId,
    order_number: orderNumber,
    retailer_name_raw: raw.retailer_name_raw || raw.retailer_name || '',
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
    order_date: normOrderDate,
    delivery_date: normDeliveryDate,
    created_at: normCreatedAt || undefined,
    updated_at: normUpdatedAt || undefined,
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
    verified_at: normVerifiedAt,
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
    dispatched_at: normDispatchedAt,
    picked_up_at: normPickedUpAt,
    picked_up_by_user_id: raw.picked_up_by_user_id || null,
    delivered_at: normDeliveredAt,
    delivered_by: raw.delivered_by || null,
    delivery_proof_ref: raw.delivery_proof_ref || null,
    delivery_notes: raw.delivery_notes || null,
    delivery_modified_at: normDeliveryModifiedAt,
    variance_reviewed_at: normVarianceReviewedAt,
    invoiced_at: normInvoicedAt,
    confirmed_at: normConfirmedAt,
    dispatch_date: normDispatchDate,
    dispatch_batch_id: raw.dispatch_batch_id || null,
    firestore_doc_id: docId,
  });

  return stripUndefined(reconcileOrderAttribution(baseOrder, users, distributors));
};

export const ORDER_STATUS_PRIORITY: Record<string, number> = {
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
 * Deduplicates orders by unique ID while preferring the highest workflow state.
 */
export const deduplicateOrders = (orders: Order[]): Order[] => {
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
};

/**
 * Fetches all collections from Firestore to hydrate local memory store.
 */
export const fetchAllFromFirestore = async (): Promise<FetchFirestoreResult> => {
  const db = getDb();
  if (!db) {
    return {
      success: false,
      data: null,
      isPermissionDenied: false,
      errorMessage: 'Firebase database instance is not initialized',
    };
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
      getDocs(collection(db, COLLECTIONS.TENANTS)),
      getDocs(collection(db, COLLECTIONS.TENANT_SETTINGS)),
      getDocs(collection(db, COLLECTIONS.COMPANIES)),
      getDocs(collection(db, COLLECTIONS.DISPATCH_POINTS)),
      getDocs(collection(db, COLLECTIONS.SKUS)),
      getDocs(collection(db, COLLECTIONS.BEATS)),
      getDocs(collection(db, COLLECTIONS.RETAILERS)),
      getDocs(collection(db, COLLECTIONS.DISTRIBUTORS)),
      getDocs(collection(db, COLLECTIONS.ORDERS)),
      getDocs(collection(db, COLLECTIONS.INWARD_RECEIPTS)),
      getDocs(collection(db, COLLECTIONS.DISPATCH_ALLOCATIONS)),
      getDocs(collection(db, COLLECTIONS.STOCK_TRANSFERS)),
      getDocs(collection(db, COLLECTIONS.STOCK_LEDGER)),
      getDocs(collection(db, COLLECTIONS.RETURNABLE_ASSET_LEDGER)),
      getDocs(collection(db, COLLECTIONS.STOCK_CORRECTION_REQUESTS)),
      getDocs(collection(db, COLLECTIONS.INVOICES)),
      getDocs(collection(db, COLLECTIONS.CLAIMS)),
      getDocs(collection(db, COLLECTIONS.PAYMENTS)),
      getDocs(collection(db, COLLECTIONS.PARTY_LEDGER)),
      getDocs(collection(db, COLLECTIONS.CFS_MARGIN_LEDGER)),
      getDocs(collection(db, COLLECTIONS.MARGIN_PAYOUT_REQUESTS)),
      getDocs(collection(db, COLLECTIONS.CREDIT_NOTE_REQUESTS)),
      getDocs(collection(db, COLLECTIONS.SALES_REP_REMITTANCE_LEDGER)),
      getDocs(collection(db, COLLECTIONS.WORKFLOW_NOTIFICATIONS)),
      getDocs(collection(db, COLLECTIONS.USERS)),
    ]);

    const tenantSettings: Record<string, TenantSettings> = {};
    tenantSettingsSnap.docs.forEach((d) => {
      const data = d.data() as TenantSettings;
      tenantSettings[d.id] = data;
    });

    const { users: normalizedUsers } = backfillMissingUserCodes(
      usersSnap.docs.map((d) => normalizeFirestoreUser(d.id, d.data()))
    );
    const normalizedDistributors = distributorsSnap.docs.map((d) => d.data() as DistributorInstitution);
    const normalizedRetailers = retailersSnap.docs.map((d) => d.data() as Retailer);
    cachedLookupUsers = normalizedUsers;
    cachedLookupDistributors = normalizedDistributors;
    cachedLookupRetailers = normalizedRetailers;
    const normalizedPayments = paymentsSnap.docs.map((d) =>
      normalizeFirestorePayment(d.id, d.data(), normalizedUsers, normalizedDistributors, normalizedRetailers)
    );
    cachedLookupPayments = normalizedPayments;

    const normalizedOrders = deduplicateOrders(
      ordersSnap.docs.map((d) =>
        normalizeFirestoreOrder(d.id, d.data(), normalizedUsers, normalizedDistributors)
      )
    );
    const normalizedInvoices = invoicesSnap.docs.map((d) =>
      normalizeFirestoreInvoice(d.id, d.data(), normalizedUsers, normalizedDistributors, normalizedRetailers)
    );

    const reconciledLedger = reconcileAndDeduplicatePartyLedgerEntries({
      entries: partyLedgerSnap.docs.map((d) => ({
        docId: d.id,
        entry: normalizeFirestorePartyLedgerEntry(
          d.id,
          d.data(),
          normalizedUsers,
          normalizedDistributors,
          normalizedRetailers,
          normalizedPayments
        ),
      })),
      payments: normalizedPayments,
      users: normalizedUsers,
      distributors: normalizedDistributors,
      retailers: normalizedRetailers,
      orders: normalizedOrders,
      invoices: normalizedInvoices,
      backfillMissingVerifiedPayments: false,
    });

    const data: FirestoreStoreData = {
      tenants: tenantsSnap.docs.map((d) => d.data() as Tenant),
      tenantSettings,
      companies: companiesSnap.docs.map((d) => normalizeFirestoreCompany(d.id, d.data())),
      dispatchPoints: dispatchPointsSnap.docs.map((d) => {
        const rawDp = d.data();
        const normalizedDp = normalizeDispatchPoint(rawDp, d.id);
        if (typeof rawDp?.is_central_warehouse !== 'boolean') {
          setDoc(
            doc(db, COLLECTIONS.DISPATCH_POINTS, d.id),
            { is_central_warehouse: normalizedDp.is_central_warehouse },
            { merge: true }
          ).catch(() => {});
        }
        return normalizedDp;
      }),
      skus: skusSnap.docs.map((d) => d.data() as SKU),
      beats: beatsSnap.docs.map((d) => d.data() as Beat),
      retailers: normalizedRetailers,
      distributors: normalizedDistributors,
      orders: normalizedOrders,
      inwardReceipts: inwardReceiptsSnap.docs.map((d) => normalizeInwardReceipt(d.id, d.data())),
      dispatchAllocations: dispatchAllocationsSnap.docs.map((d) => normalizeDispatchAllocation(d.id, d.data())),
      stockTransfers: stockTransfersSnap.docs.map((d) => normalizeStockTransfer(d.id, d.data())),
      stockLedger: stockLedgerSnap.docs.map((d) => normalizeFirestoreStockLedgerEntry(d.id, d.data())),
      returnableAssetLedger: returnableAssetLedgerSnap.docs.map((d) => ({
        ...(d.data() as ReturnableAssetLedgerEntry),
        id: (d.data() as any).id || d.id,
      })),
      stockCorrectionRequests: stockCorrectionReqSnap.docs.map((d) =>
        normalizeStockCorrectionRequest(d.id, d.data())
      ),
      invoices: normalizedInvoices,
      claims: claimsSnap.docs.map((d) => d.data() as Claim),
      payments: normalizedPayments,
      partyLedger: reconciledLedger.deduplicatedEntries,
      cfsMarginLedger: deduplicateCfsMarginLedger(
        cfsMarginLedgerSnap.docs.map((d) => normalizeCfsMarginLedgerEntry(d.id, d.data()))
      ),
      marginPayoutRequests: marginPayoutReqSnap.docs.map((d) => normalizeMarginPayoutRequest(d.id, d.data())),
      creditNoteRequests: creditNoteReqSnap.docs.map((d) =>
        normalizeFirestoreCreditNoteRequest(d.id, d.data(), normalizedUsers, normalizedDistributors, normalizedRetailers)
      ),
      salesRepRemittanceLedger: deduplicateSalesRepRemittanceLedger(
        salesRepRemittanceSnap.docs.map((d) => ({
          ...(d.data() as SalesRepRemittanceEntry),
          id: (d.data() as any).id || d.id,
        }))
      ),
      workflowNotifications: workflowNotifSnap.docs.map((d) => ({
        ...(d.data() as WorkflowNotification),
        id: (d.data() as any).id || d.id,
      })),
      users: normalizedUsers,
    };

    return {
      success: true,
      data,
      isPermissionDenied: false,
    };
  } catch (error: any) {
    const errInfo = handleFirestoreError(error, OperationType.GET, 'all_collections');
    const isPermission = 
      error?.code === 'permission-denied' || 
      errInfo.error.includes('Missing or insufficient permissions') ||
      errInfo.error.includes('permission-denied');

    return {
      success: false,
      data: null,
      isPermissionDenied: isPermission,
      errorMessage: errInfo.error,
    };
  }
};

/**
 * Enforces deterministic Firestore document IDs so Path A/B writes and repeated accruals
 * always merge via setDoc(..., { merge: true }) and never create duplicate docs.
 */
export function getCanonicalFirestoreDocId(
  collectionName: string,
  docId: string,
  data?: any
): string {
  const cleanId = String(docId || data?.id || '').trim();
  if (collectionName === COLLECTIONS.USERS) {
    return String(data?.firestore_doc_id || cleanId || docId);
  }
  if (collectionName === COLLECTIONS.ORDERS) {
    if (data?.firestore_doc_id) return String(data.firestore_doc_id);
    if (!cleanId) return docId;
    return cleanId.startsWith('ord_') || cleanId.startsWith('#') ? cleanId : `ord_${cleanId}`;
  }
  if (collectionName === COLLECTIONS.CFS_MARGIN_LEDGER) {
    if (data?.entry_type === 'PAYOUT_RELEASED' && data?.payout_request_id) {
      return getCanonicalCfsMarginPayoutDebitId(String(data.payout_request_id));
    }
    if (data?.invoice_id && data?.entry_type !== 'PAYOUT_RELEASED') {
      return getCanonicalCfsMarginAccrualId(String(data.invoice_id));
    }
    return cleanId.startsWith('cml_') ? cleanId : `cml_${cleanId}`;
  }
  if (collectionName === COLLECTIONS.MARGIN_PAYOUT_REQUESTS) {
    return cleanId.startsWith('mpr_') ? cleanId : `mpr_${cleanId}`;
  }
  if (collectionName === COLLECTIONS.PARTY_LEDGER) {
    return cleanId.startsWith('pl_') ? cleanId : `pl_${cleanId}`;
  }
  if (collectionName === COLLECTIONS.RETURNABLE_ASSET_LEDGER) {
    return cleanId.startsWith('ral_') ? cleanId : `ral_${cleanId}`;
  }
  return cleanId || docId;
}

/**
 * Persists an individual record to Firestore in the background.
 */
export const saveRecordToFirestore = async (collectionName: string, docId: string, data: any): Promise<boolean> => {
  const db = getDb();
  if (!db) return false;

  const targetDocId = getCanonicalFirestoreDocId(collectionName, docId, data);

  try {
    const docRef = doc(db, collectionName, targetDocId);
    const sanitizedData = stripUndefined(data);
    await setDoc(docRef, sanitizedData, { merge: true });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${collectionName}/${targetDocId}`);
    return false;
  }
};

/**
 * Atomically merges the canonical `account_summary` map (and optional credit snapshot fields)
 * onto `users/{userDocId}` in Firestore.
 */
export const publishUserAccountSummaryToFirestore = async (
  userDocId: string,
  accountSummary: AccountSummary,
  extraUserFields?: Partial<User>
): Promise<boolean> => {
  const db = getDb();
  if (!db || !userDocId) return false;

  try {
    const docRef = doc(db, COLLECTIONS.USERS, userDocId);
    const payload = stripUndefined({
      ...(extraUserFields || {}),
      account_summary: accountSummary,
    });
    await updateDoc(docRef, payload);
    return true;
  } catch (error: any) {
    const code = String(error?.code || '').toLowerCase();
    if (code === 'not-found' || String(error?.message || '').includes('No document to update')) {
      return false;
    }
    handleFirestoreError(error, OperationType.WRITE, `${COLLECTIONS.USERS}/${userDocId}`);
    return false;
  }
};

export interface OrderForwardTransitionResult {
  committed: boolean;
  conflict: boolean;
  reason?: string;
  liveOrder?: Partial<Order> | null;
}

/**
 * Atomically applies a forward-only order status transition inside a Firestore transaction.
 * Rejects any stale write whose target status rank is <= the live Firestore order status rank
 * (e.g. prevents Path A DISPATCHED from downgrading Path B DELIVERED, or Path B overwriting Path A DELIVERED).
 */
export const commitOrderForwardTransitionInFirestore = async (
  orderId: string,
  updates: Partial<Order>,
  options?: { firestoreDocId?: string | null; allowSameRankWhenNotDelivered?: boolean }
): Promise<OrderForwardTransitionResult> => {
  const db = getDb();
  if (!db) {
    return { committed: false, conflict: false, reason: 'Firebase not configured' };
  }

  const targetDocId = options?.firestoreDocId || updates.firestore_doc_id || orderId;
  const docRef = doc(db, COLLECTIONS.ORDERS, targetDocId);

  try {
    const result = await runTransaction(db, async (tx): Promise<OrderForwardTransitionResult> => {
      const snap = await tx.get(docRef);
      if (snap.exists()) {
        const liveData = snap.data() as Partial<Order>;
        const liveStatus = String(liveData.status || 'PENDING_VERIFICATION');
        const targetStatus = updates.status ? String(updates.status) : null;

        if (targetStatus) {
          const liveRank = getOrderForwardStatusRank(liveStatus);
          const targetRank = getOrderForwardStatusRank(targetStatus);
          const isStaleOrEqual = options?.allowSameRankWhenNotDelivered
            ? targetRank < liveRank || (targetRank === liveRank && liveRank >= 12)
            : targetRank <= liveRank;

          if (isStaleOrEqual) {
            return {
              committed: false,
              conflict: true,
              reason: formatAlreadyDeliveredConflictMessage(liveData),
              liveOrder: { ...liveData, id: liveData.id || orderId, firestore_doc_id: targetDocId },
            };
          }
        }
      }

      const sanitized = stripUndefined({ ...updates, firestore_doc_id: targetDocId });
      tx.set(docRef, sanitized, { merge: true });
      return { committed: true, conflict: false };
    });

    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${COLLECTIONS.ORDERS}/${targetDocId}`);
    return { committed: false, conflict: false, reason: 'Transaction failed' };
  }
};

/**
 * Deletes an individual record from Firestore in the background.
 */
export const deleteRecordFromFirestore = async (collectionName: string, docId: string): Promise<boolean> => {
  const db = getDb();
  if (!db) return false;

  try {
    const docRef = doc(db, collectionName, docId);
    await deleteDoc(docRef);
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${collectionName}/${docId}`);
    return false;
  }
};

/**
 * Deletes a user record from Firestore across canonical docId, payload userId,
 * and any duplicate documents referencing data.id === userId.
 */
export const deleteUserFromFirestore = async (
  userId: string,
  firestoreDocId?: string
): Promise<{ success: boolean; error?: string }> => {
  const db = getDb();
  if (!db) return { success: true };

  try {
    const docIdsToDelete = new Set<string>();
    if (firestoreDocId) docIdsToDelete.add(firestoreDocId);
    if (userId) docIdsToDelete.add(userId);

    const usersSnap = await getDocs(collection(db, COLLECTIONS.USERS));
    usersSnap.docs.forEach((d) => {
      const data = d.data() as Partial<User>;
      if (d.id === userId || d.id === firestoreDocId || data?.id === userId) {
        docIdsToDelete.add(d.id);
      }
    });

    for (const targetId of docIdsToDelete) {
      await deleteDoc(doc(db, COLLECTIONS.USERS, targetId));
    }

    return { success: true };
  } catch (error: any) {
    const errInfo = handleFirestoreError(error, OperationType.DELETE, `${COLLECTIONS.USERS}/${firestoreDocId || userId}`);
    return { success: false, error: errInfo.error };
  }
};

/**
 * Sets up real-time onSnapshot listeners for changes in Firestore with guarded error callbacks.
 */
export const subscribeToAllCollections = (onDataUpdate: (data: Partial<FirestoreStoreData>) => void): (() => void) => {
  const db = getDb();
  if (!db) return () => {};

  const unsubscribes: Unsubscribe[] = [];
  const createSnapshotGuard = () => {
    let seenInitial = false;
    return (snapshot: { docChanges: () => unknown[] }) => {
      if (seenInitial && snapshot.docChanges().length === 0) return false;
      seenInitial = true;
      return true;
    };
  };

  try {
    // Tenants
    const shouldProcessTenants = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.TENANTS),
        (snapshot) => {
          if (!shouldProcessTenants(snapshot)) return;
          if (!snapshot.empty) {
            onDataUpdate({ tenants: snapshot.docs.map((d) => d.data() as Tenant) });
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.TENANTS);
        }
      )
    );

    // Companies
    const shouldProcessCompanies = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.COMPANIES),
        (snapshot) => {
          if (!shouldProcessCompanies(snapshot)) return;
          if (!snapshot.empty) {
            onDataUpdate({ companies: snapshot.docs.map((d) => normalizeFirestoreCompany(d.id, d.data())) });
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.COMPANIES);
        }
      )
    );

    // Dispatch Points / Hubs
    const shouldProcessDps = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.DISPATCH_POINTS),
        (snapshot) => {
          if (!shouldProcessDps(snapshot)) return;
          if (!snapshot.empty) {
            onDataUpdate({
              dispatchPoints: snapshot.docs.map((d) => normalizeDispatchPoint(d.data(), d.id)),
            });
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.DISPATCH_POINTS);
        }
      )
    );

    // SKUs
    const shouldProcessSkus = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.SKUS),
        (snapshot) => {
          if (!shouldProcessSkus(snapshot)) return;
          if (!snapshot.empty) {
            onDataUpdate({ skus: snapshot.docs.map((d) => d.data() as SKU) });
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.SKUS);
        }
      )
    );

    // Beats
    const shouldProcessBeats = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.BEATS),
        (snapshot) => {
          if (!shouldProcessBeats(snapshot)) return;
          if (!snapshot.empty) {
            onDataUpdate({ beats: snapshot.docs.map((d) => d.data() as Beat) });
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.BEATS);
        }
      )
    );

    // Retailers
    const shouldProcessRetailers = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.RETAILERS),
        (snapshot) => {
          if (!shouldProcessRetailers(snapshot)) return;
          if (!snapshot.empty) {
            const nextRetailers = snapshot.docs.map((d) => d.data() as Retailer);
            cachedLookupRetailers = nextRetailers;
            onDataUpdate({ retailers: nextRetailers });
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.RETAILERS);
        }
      )
    );

    // Distributors & Institutions
    const shouldProcessDistributors = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.DISTRIBUTORS),
        (snapshot) => {
          if (!shouldProcessDistributors(snapshot)) return;
          if (!snapshot.empty) {
            const nextDistributors = snapshot.docs.map((d) => d.data() as DistributorInstitution);
            cachedLookupDistributors = nextDistributors;
            onDataUpdate({ distributors: nextDistributors });
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.DISTRIBUTORS);
        }
      )
    );

    // Orders
    const shouldProcessOrders = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.ORDERS),
        (snapshot) => {
          if (!shouldProcessOrders(snapshot)) return;
          if (!snapshot.empty) {
            onDataUpdate({
              orders: deduplicateOrders(
                snapshot.docs.map((d) =>
                  normalizeFirestoreOrder(d.id, d.data(), cachedLookupUsers, cachedLookupDistributors)
                )
              ),
            });
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.ORDERS);
        }
      )
    );

    // Inward Receipts (PO Inward Manifests)
    const shouldProcessInwardReceipts = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.INWARD_RECEIPTS),
        (snapshot) => {
          if (!shouldProcessInwardReceipts(snapshot)) return;
          onDataUpdate({
            inwardReceipts: snapshot.docs.map((d) => normalizeInwardReceipt(d.id, d.data())),
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.INWARD_RECEIPTS);
        }
      )
    );

    // Dispatch Allocations (D+1 Dispatch Batches)
    const shouldProcessDispatchAllocations = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.DISPATCH_ALLOCATIONS),
        (snapshot) => {
          if (!shouldProcessDispatchAllocations(snapshot)) return;
          onDataUpdate({
            dispatchAllocations: snapshot.docs.map((d) => normalizeDispatchAllocation(d.id, d.data())),
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.DISPATCH_ALLOCATIONS);
        }
      )
    );

    // Closing Stock Transfers (Spoke -> Central Warehouse)
    const shouldProcessStockTransfers = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.STOCK_TRANSFERS),
        (snapshot) => {
          if (!shouldProcessStockTransfers(snapshot)) return;
          onDataUpdate({
            stockTransfers: snapshot.docs.map((d) => normalizeStockTransfer(d.id, d.data())),
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.STOCK_TRANSFERS);
        }
      )
    );

    // Stock Ledger
    const shouldProcessStockLedger = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.STOCK_LEDGER),
        (snapshot) => {
          if (!shouldProcessStockLedger(snapshot)) return;
          onDataUpdate({
            stockLedger: snapshot.docs.map((d) => normalizeFirestoreStockLedgerEntry(d.id, d.data())),
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.STOCK_LEDGER);
        }
      )
    );

    // Returnable Asset Ledger (Crates)
    const shouldProcessAssetLedger = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.RETURNABLE_ASSET_LEDGER),
        (snapshot) => {
          if (!shouldProcessAssetLedger(snapshot)) return;
          onDataUpdate({
            returnableAssetLedger: snapshot.docs.map((d) => ({
              ...(d.data() as ReturnableAssetLedgerEntry),
              id: (d.data() as any).id || d.id,
            })),
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.RETURNABLE_ASSET_LEDGER);
        }
      )
    );

    // Dispatcher Typo Correction Requests
    const shouldProcessStockCorrections = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.STOCK_CORRECTION_REQUESTS),
        (snapshot) => {
          if (!shouldProcessStockCorrections(snapshot)) return;
          onDataUpdate({
            stockCorrectionRequests: snapshot.docs.map((d) =>
              normalizeStockCorrectionRequest(d.id, d.data())
            ),
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.STOCK_CORRECTION_REQUESTS);
        }
      )
    );

    // Invoices
    const shouldProcessInvoices = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.INVOICES),
        (snapshot) => {
          if (!shouldProcessInvoices(snapshot)) return;
          if (!snapshot.empty) {
            onDataUpdate({
              invoices: snapshot.docs.map((d) => normalizeFirestoreInvoice(d.id, d.data())),
            });
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.INVOICES);
        }
      )
    );

    // Claims
    const shouldProcessClaims = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.CLAIMS),
        (snapshot) => {
          if (!shouldProcessClaims(snapshot)) return;
          if (!snapshot.empty) {
            onDataUpdate({ claims: snapshot.docs.map((d) => d.data() as Claim) });
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.CLAIMS);
        }
      )
    );

    // Payments
    const shouldProcessPayments = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.PAYMENTS),
        (snapshot) => {
          if (!shouldProcessPayments(snapshot)) return;
          const nextPayments = snapshot.docs.map((d) => normalizeFirestorePayment(d.id, d.data()));
          cachedLookupPayments = nextPayments;
          onDataUpdate({ payments: nextPayments });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.PAYMENTS);
        }
      )
    );

    // Party Ledger
    const shouldProcessPartyLedger = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.PARTY_LEDGER),
        (snapshot) => {
          if (!shouldProcessPartyLedger(snapshot)) return;
          const reconciled = reconcileAndDeduplicatePartyLedgerEntries({
            entries: snapshot.docs.map((d) => ({
              docId: d.id,
              entry: normalizeFirestorePartyLedgerEntry(d.id, d.data()),
            })),
            payments: cachedLookupPayments,
            users: cachedLookupUsers,
            distributors: cachedLookupDistributors,
            retailers: cachedLookupRetailers,
            backfillMissingVerifiedPayments: false,
          });
          onDataUpdate({
            partyLedger: reconciled.deduplicatedEntries,
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.PARTY_LEDGER);
        }
      )
    );

    // CFS Margin Ledger
    const shouldProcessCfsMarginLedger = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.CFS_MARGIN_LEDGER),
        (snapshot) => {
          if (!shouldProcessCfsMarginLedger(snapshot)) return;
          onDataUpdate({
            cfsMarginLedger: deduplicateCfsMarginLedger(
              snapshot.docs.map((d) => normalizeCfsMarginLedgerEntry(d.id, d.data()))
            ),
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.CFS_MARGIN_LEDGER);
        }
      )
    );

    // CFS Margin Payout Requests
    const shouldProcessMarginPayouts = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.MARGIN_PAYOUT_REQUESTS),
        (snapshot) => {
          if (!shouldProcessMarginPayouts(snapshot)) return;
          onDataUpdate({
            marginPayoutRequests: snapshot.docs.map((d) => normalizeMarginPayoutRequest(d.id, d.data())),
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.MARGIN_PAYOUT_REQUESTS);
        }
      )
    );

    // Credit Note & Discount Approval Requests
    const shouldProcessCreditNotes = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.CREDIT_NOTE_REQUESTS),
        (snapshot) => {
          if (!shouldProcessCreditNotes(snapshot)) return;
          onDataUpdate({
            creditNoteRequests: snapshot.docs.map((d) =>
              normalizeFirestoreCreditNoteRequest(d.id, d.data())
            ),
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.CREDIT_NOTE_REQUESTS);
        }
      )
    );

    // Sales Rep Remittance Ledger
    const shouldProcessRemittances = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.SALES_REP_REMITTANCE_LEDGER),
        (snapshot) => {
          if (!shouldProcessRemittances(snapshot)) return;
          onDataUpdate({
            salesRepRemittanceLedger: deduplicateSalesRepRemittanceLedger(
              snapshot.docs.map((d) => ({
                ...(d.data() as SalesRepRemittanceEntry),
                id: (d.data() as any).id || d.id,
              }))
            ),
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.SALES_REP_REMITTANCE_LEDGER);
        }
      )
    );

    // Workflow Notifications
    const shouldProcessNotifications = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.WORKFLOW_NOTIFICATIONS),
        (snapshot) => {
          if (!shouldProcessNotifications(snapshot)) return;
          if (!snapshot.empty) {
            onDataUpdate({
              workflowNotifications: snapshot.docs.map((d) => ({
                ...(d.data() as WorkflowNotification),
                id: (d.data() as any).id || d.id,
              })),
            });
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.WORKFLOW_NOTIFICATIONS);
        }
      )
    );

    // Users
    const shouldProcessUsers = createSnapshotGuard();
    unsubscribes.push(
      onSnapshot(
        collection(db, COLLECTIONS.USERS),
        (snapshot) => {
          if (!shouldProcessUsers(snapshot)) return;
          const { users: nextUsers } = backfillMissingUserCodes(
            snapshot.docs.map((d) => normalizeFirestoreUser(d.id, d.data()))
          );
          cachedLookupUsers = nextUsers;
          onDataUpdate({ users: nextUsers });
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, COLLECTIONS.USERS);
        }
      )
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'collection_subscriptions');
  }

  return () => {
    unsubscribes.forEach((unsub) => unsub());
  };
};

export interface FirestoreConnectionTestResult {
  success: boolean;
  message: string;
  projectId: string;
  databaseId: string;
  latencyMs: number;
  readStatus: 'SUCCESS' | 'FAILED' | 'PENDING';
  writeStatus: 'SUCCESS' | 'FAILED' | 'SKIPPED';
  tenantsCount: number;
  collectionsFound: string[];
  error?: string;
}

/**
 * Diagnostic utility to test active Firestore connection, perform a read/write roundtrip, and check latency.
 */
export const testFirestoreConnection = async (): Promise<FirestoreConnectionTestResult> => {
  const db = getDb();
  const config = getFirebaseConfig();
  const targetDatabaseId = config.databaseId || '(default)';

  if (!db) {
    return {
      success: false,
      message: 'Firebase SDK is not initialized. Please verify your Project ID and API credentials.',
      projectId: config.projectId || 'None',
      databaseId: targetDatabaseId,
      latencyMs: 0,
      readStatus: 'FAILED',
      writeStatus: 'SKIPPED',
      tenantsCount: 0,
      collectionsFound: [],
      error: 'Firebase database instance is null',
    };
  }

  const startTime = performance.now();
  const collectionsFound: string[] = [];

  try {
    // 1. Test Write with a ping document
    const pingRef = doc(db, COLLECTIONS.METADATA, 'connection_ping');
    await setDoc(pingRef, {
      last_ping: new Date().toISOString(),
      source: 'goroute-web-app',
      database_id: targetDatabaseId,
      status: 'OK',
    }, { merge: true });

    // 2. Test Read
    const tenantsSnap = await getDocs(collection(db, COLLECTIONS.TENANTS));
    if (!tenantsSnap.empty) collectionsFound.push('tenants');

    const skusSnap = await getDocs(collection(db, COLLECTIONS.SKUS));
    if (!skusSnap.empty) collectionsFound.push('skus');

    const ordersSnap = await getDocs(collection(db, COLLECTIONS.ORDERS));
    if (!ordersSnap.empty) collectionsFound.push('orders');

    const endTime = performance.now();
    const latencyMs = Math.round(endTime - startTime);

    return {
      success: true,
      message: `Connected to Cloud Firestore database "${targetDatabaseId}"! Roundtrip latency: ${latencyMs}ms.`,
      projectId: db.app.options.projectId || config.projectId || 'unknown',
      databaseId: targetDatabaseId,
      latencyMs,
      readStatus: 'SUCCESS',
      writeStatus: 'SUCCESS',
      tenantsCount: tenantsSnap.size,
      collectionsFound,
    };
  } catch (error: any) {
    const endTime = performance.now();
    const latencyMs = Math.round(endTime - startTime);
    handleFirestoreError(error, OperationType.GET, 'diagnostic_connection_test');

    let friendlyError = error?.message || 'Network or permissions error';
    if (error?.code === 'permission-denied' || friendlyError.includes('Missing or insufficient permissions')) {
      friendlyError = `PERMISSION DENIED on database "${targetDatabaseId}". Check Firestore Security Rules in Firebase Console for database "${targetDatabaseId}".`;
    } else if (error?.code === 'not-found' || friendlyError.includes('not-found') || friendlyError.includes('database does not exist')) {
      friendlyError = `DATABASE "${targetDatabaseId}" NOT FOUND. Ensure this database exists in Firebase Console > Firestore Database.`;
    }

    return {
      success: false,
      message: `Firestore connection notice: ${friendlyError}`,
      projectId: db.app?.options?.projectId || config.projectId || 'Unknown',
      databaseId: targetDatabaseId,
      latencyMs,
      readStatus: 'FAILED',
      writeStatus: 'FAILED',
      tenantsCount: 0,
      collectionsFound: [],
      error: error?.code || error?.message || 'Unknown Firestore error',
    };
  }
};

/**
 * Directly queries a User document from Firestore by mobile number.
 */
export const findFirestoreUserByMobile = async (sanitizedMobile: string): Promise<User | null> => {
  const db = getDb();
  if (!db) return null;

  try {
    const usersSnap = await getDocs(collection(db, COLLECTIONS.USERS));
    const sanitize = (m: string) => m.replace(/[\s\-\(\)\+]/g, '').slice(-10);
    const target = sanitize(sanitizedMobile);
    
    for (const docSnap of usersSnap.docs) {
      const u = docSnap.data() as User;
      if (u.mobile_number && sanitize(u.mobile_number) === target) {
        return normalizeFirestoreUser(docSnap.id, u);
      }
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, COLLECTIONS.USERS);
    return null;
  }
};

export const normalizeFirestoreUser = (docId: string, rawData: any): User => {
  const data = (rawData || {}) as User;
  const creditTracked = isCreditTrackedUserRole(data.role);
  const normalizedCode = normalizeUserCode(data.user_code, data.role);
  return sanitizeUserForClient({
    ...data,
    id: data.id || docId,
    user_code: normalizedCode || undefined,
    firestore_doc_id: docId,
    platform: getPlatformForRole(data.role),
    company_scope: Array.isArray(data.company_scope) ? data.company_scope : [],
    can_manage_tenant_settings: data.can_manage_tenant_settings === true ? true : undefined,
    can_access_onboarding: data.can_access_onboarding === true ? true : undefined,
    is_platform_admin: data.is_platform_admin === true ? true : undefined,
    credit_limit:
      creditTracked && data.credit_limit !== undefined && data.credit_limit !== null
        ? Number(data.credit_limit)
        : undefined,
    current_outstanding:
      creditTracked && data.current_outstanding !== undefined && data.current_outstanding !== null
        ? Number(data.current_outstanding)
        : undefined,
    utilized_credit:
      creditTracked && data.utilized_credit !== undefined && data.utilized_credit !== null
        ? Number(data.utilized_credit)
        : undefined,
    available_credit:
      creditTracked && data.available_credit !== undefined && data.available_credit !== null
        ? Number(data.available_credit)
        : undefined,
    remaining_credit:
      creditTracked && data.remaining_credit !== undefined && data.remaining_credit !== null
        ? Number(data.remaining_credit)
        : undefined,
    fund_shortage:
      creditTracked && data.fund_shortage !== undefined && data.fund_shortage !== null
        ? Number(data.fund_shortage)
        : undefined,
    credit_gate_enabled: normalizeUserCreditGate(data.role, data.credit_gate_enabled),
    distributor_id: data.distributor_id ?? null,
    monthly_sales_target:
      data.monthly_sales_target !== undefined && data.monthly_sales_target !== null
        ? Number(data.monthly_sales_target)
        : undefined,
    target_month: data.target_month ?? null,
    pending_remittance:
      data.pending_remittance !== undefined && data.pending_remittance !== null
        ? Number(data.pending_remittance)
        : undefined,
    cfs_margin_rate_percent:
      data.role === 'COMMISSION_AGENT' && data.cfs_margin_rate_percent !== undefined && data.cfs_margin_rate_percent !== null
        ? Number(data.cfs_margin_rate_percent)
        : undefined,
    cfs_company_margin_rates:
      data.role === 'COMMISSION_AGENT' && data.cfs_company_margin_rates && typeof data.cfs_company_margin_rates === 'object'
        ? data.cfs_company_margin_rates
        : undefined,
    cfs_payout_cycle:
      data.role === 'COMMISSION_AGENT'
        ? normalizeCfsPayoutCycle(data.cfs_payout_cycle)
        : undefined,
    crate_custody_balance:
      data.crate_custody_balance !== undefined && data.crate_custody_balance !== null
        ? Number(data.crate_custody_balance)
        : undefined,
    last_crate_issue_date: data.last_crate_issue_date ?? null,
    last_crate_return_date: data.last_crate_return_date ?? null,
    account_summary: data.account_summary,
  });
};

/**
 * Fetches all credit-relevant collections directly from Cloud Firestore for Admin Credit Gate sync.
 */
export const fetchCreditGateCollectionsFromFirestore = async (): Promise<{
  success: boolean;
  users?: User[];
  distributors?: DistributorInstitution[];
  retailers?: Retailer[];
  orders?: Order[];
  invoices?: Invoice[];
  payments?: Payment[];
  partyLedger?: PartyLedgerEntry[];
  cfsMarginLedger?: CfsMarginLedgerEntry[];
  marginPayoutRequests?: MarginPayoutRequest[];
  creditNoteRequests?: CreditNoteRequest[];
  salesRepRemittanceLedger?: SalesRepRemittanceEntry[];
}> => {
  const db = getDb();
  if (!db) return { success: false };

  try {
    const [usersSnap, distSnap, retSnap, ordersSnap, invSnap, paySnap, ledgerSnap, cfsMarginSnap, marginReqSnap, creditReqSnap, remittanceSnap] = await Promise.all([
      getDocs(collection(db, COLLECTIONS.USERS)),
      getDocs(collection(db, COLLECTIONS.DISTRIBUTORS)),
      getDocs(collection(db, COLLECTIONS.RETAILERS)),
      getDocs(collection(db, COLLECTIONS.ORDERS)),
      getDocs(collection(db, COLLECTIONS.INVOICES)),
      getDocs(collection(db, COLLECTIONS.PAYMENTS)),
      getDocs(collection(db, COLLECTIONS.PARTY_LEDGER)),
      getDocs(collection(db, COLLECTIONS.CFS_MARGIN_LEDGER)),
      getDocs(collection(db, COLLECTIONS.MARGIN_PAYOUT_REQUESTS)),
      getDocs(collection(db, COLLECTIONS.CREDIT_NOTE_REQUESTS)),
      getDocs(collection(db, COLLECTIONS.SALES_REP_REMITTANCE_LEDGER)),
    ]);

    const normalizedUsers = usersSnap.docs.map((d) => normalizeFirestoreUser(d.id, d.data()));
    const normalizedDistributors = distSnap.docs.map((d) => d.data() as DistributorInstitution);
    const normalizedRetailers = retSnap.docs.map((d) => d.data() as Retailer);
    cachedLookupUsers = normalizedUsers;
    cachedLookupDistributors = normalizedDistributors;
    cachedLookupRetailers = normalizedRetailers;
    const normalizedPayments = paySnap.docs.map((d) =>
      normalizeFirestorePayment(d.id, d.data(), normalizedUsers, normalizedDistributors, normalizedRetailers)
    );
    cachedLookupPayments = normalizedPayments;
    const normalizedOrders = deduplicateOrders(
      ordersSnap.docs.map((d) =>
        normalizeFirestoreOrder(d.id, d.data(), normalizedUsers, normalizedDistributors)
      )
    );
    const normalizedInvoices = invSnap.docs.map((d) =>
      normalizeFirestoreInvoice(d.id, d.data(), normalizedUsers, normalizedDistributors, normalizedRetailers)
    );
    const reconciledLedger = reconcileAndDeduplicatePartyLedgerEntries({
      entries: ledgerSnap.docs.map((d) => ({
        docId: d.id,
        entry: normalizeFirestorePartyLedgerEntry(
          d.id,
          d.data(),
          normalizedUsers,
          normalizedDistributors,
          normalizedRetailers,
          normalizedPayments
        ),
      })),
      payments: normalizedPayments,
      users: normalizedUsers,
      distributors: normalizedDistributors,
      retailers: normalizedRetailers,
      orders: normalizedOrders,
      invoices: normalizedInvoices,
      backfillMissingVerifiedPayments: false,
    });

    return {
      success: true,
      users: normalizedUsers,
      distributors: normalizedDistributors,
      retailers: normalizedRetailers,
      orders: normalizedOrders,
      invoices: normalizedInvoices,
      payments: normalizedPayments,
      partyLedger: reconciledLedger.deduplicatedEntries,
      cfsMarginLedger: deduplicateCfsMarginLedger(
        cfsMarginSnap.docs.map((d) => normalizeCfsMarginLedgerEntry(d.id, d.data()))
      ),
      marginPayoutRequests: marginReqSnap.docs.map((d) => normalizeMarginPayoutRequest(d.id, d.data())),
      creditNoteRequests: creditReqSnap.docs.map((d) =>
        normalizeFirestoreCreditNoteRequest(d.id, d.data(), normalizedUsers, normalizedDistributors, normalizedRetailers)
      ),
      salesRepRemittanceLedger: deduplicateSalesRepRemittanceLedger(
        remittanceSnap.docs.map((d) => ({
          ...(d.data() as SalesRepRemittanceEntry),
          id: (d.data() as any).id || d.id,
        }))
      ),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, COLLECTIONS.USERS);
    return { success: false };
  }
};

let activePartyLedgerCleanupPromise: Promise<{
  success: boolean;
  deletedDocIds: string[];
  upsertedCount: number;
  deduplicatedEntries?: PartyLedgerEntry[];
}> | null = null;

/**
 * Idempotent cleanup helper invoked on sync/bootstrap:
 * Scans Firestore `party_ledger` for duplicate payment rows pointing to the same payment_id
 * or payment_number (e.g., an old random `pl_1796...` doc alongside a `pl_pay_...` doc),
 * deletes duplicate random `pl_*` documents, ensures canonical `pl_pay_${payment.id}` docs
 * carry `payment_number` (PAY-2026-...), `party_id` (user.id), and `user_code` (CFS-0001 / DIST-001),
 * and backfills any missing VERIFIED B2B payment ledger entries.
 */
export const cleanupDuplicatePartyLedgerInFirestore = async (params?: {
  users?: User[];
  distributors?: DistributorInstitution[];
  retailers?: Retailer[];
  payments?: Payment[];
  orders?: Order[];
  invoices?: Invoice[];
  defaultCreditLimit?: number;
}): Promise<{
  success: boolean;
  deletedDocIds: string[];
  upsertedCount: number;
  deduplicatedEntries?: PartyLedgerEntry[];
}> => {
  if (activePartyLedgerCleanupPromise) {
    return activePartyLedgerCleanupPromise;
  }

  activePartyLedgerCleanupPromise = (async () => {
    const db = getDb();
    if (!db) return { success: false, deletedDocIds: [], upsertedCount: 0 };

    try {
      const [ledgerSnap, paySnap, usersSnap, distSnap, retSnap] = await Promise.all([
        getDocs(collection(db, COLLECTIONS.PARTY_LEDGER)),
        params?.payments ? Promise.resolve(null) : getDocs(collection(db, COLLECTIONS.PAYMENTS)),
        params?.users ? Promise.resolve(null) : getDocs(collection(db, COLLECTIONS.USERS)),
        params?.distributors ? Promise.resolve(null) : getDocs(collection(db, COLLECTIONS.DISTRIBUTORS)),
        params?.retailers ? Promise.resolve(null) : getDocs(collection(db, COLLECTIONS.RETAILERS)),
      ]);

      const users =
        params?.users ||
        (usersSnap
          ? backfillMissingUserCodes(usersSnap.docs.map((d) => normalizeFirestoreUser(d.id, d.data()))).users
          : cachedLookupUsers);
      const distributors =
        params?.distributors ||
        (distSnap ? distSnap.docs.map((d) => d.data() as DistributorInstitution) : cachedLookupDistributors);
      const retailers =
        params?.retailers ||
        (retSnap ? retSnap.docs.map((d) => d.data() as Retailer) : cachedLookupRetailers);
      const payments =
        params?.payments ||
        (paySnap
          ? paySnap.docs.map((d) => normalizeFirestorePayment(d.id, d.data(), users, distributors, retailers))
          : cachedLookupPayments);

      cachedLookupUsers = users;
      cachedLookupDistributors = distributors;
      cachedLookupRetailers = retailers;
      cachedLookupPayments = payments;

      const reconciled = reconcileAndDeduplicatePartyLedgerEntries({
        entries: ledgerSnap.docs.map((d) => ({
          docId: d.id,
          entry: normalizeFirestorePartyLedgerEntry(d.id, d.data(), users, distributors, retailers, payments),
        })),
        payments,
        users,
        distributors,
        retailers,
        orders: params?.orders,
        invoices: params?.invoices,
        defaultCreditLimit: params?.defaultCreditLimit,
        backfillMissingVerifiedPayments: true,
      });

      const ops: Array<{ type: 'upsert' | 'delete'; docId: string; payload?: PartyLedgerEntry }> = [];
      reconciled.docsToUpsert.forEach((entry) => {
        ops.push({ type: 'upsert', docId: entry.id, payload: stripUndefined(entry) });
      });
      reconciled.docIdsToDelete.forEach((docId) => {
        ops.push({ type: 'delete', docId });
      });

      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = ops.slice(i, i + 400);
        chunk.forEach((op) => {
          const ref = doc(db, COLLECTIONS.PARTY_LEDGER, op.docId);
          if (op.type === 'upsert' && op.payload) {
            batch.set(ref, op.payload, { merge: true });
          } else if (op.type === 'delete') {
            batch.delete(ref);
          }
        });
        await batch.commit();
      }

      if (reconciled.docIdsToDelete.length > 0 || reconciled.docsToUpsert.length > 0) {
        console.log(
          `[PARTY_LEDGER CLEANUP] Upserted ${reconciled.docsToUpsert.length} canonical pl_pay_* docs, deleted ${reconciled.docIdsToDelete.length} duplicate random docs.`
        );
      }

      return {
        success: true,
        deletedDocIds: reconciled.docIdsToDelete,
        upsertedCount: reconciled.docsToUpsert.length,
        deduplicatedEntries: reconciled.deduplicatedEntries,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, COLLECTIONS.PARTY_LEDGER);
      return { success: false, deletedDocIds: [], upsertedCount: 0 };
    } finally {
      activePartyLedgerCleanupPromise = null;
    }
  })();

  return activePartyLedgerCleanupPromise;
};

/**
 * Dynamically fetches live credit_limit, current_outstanding, and available_credit
 * directly from Cloud Firestore for a logged-in Distributor or CFS user on mobile.
 */
export const fetchLivePartyCreditFromFirestore = async (
  userId: string,
  fallbackUser?: Partial<User>,
  defaultCreditLimit: number = 50000
): Promise<PartyCreditProfile | null> => {
  const db = getDb();
  if (!db || !userId) return null;

  try {
    const [usersSnap, distSnap, ordersSnap, invSnap, paySnap, tenantSettingsSnap, cfsMarginSnap, marginReqSnap] = await Promise.all([
      getDocs(collection(db, COLLECTIONS.USERS)),
      getDocs(collection(db, COLLECTIONS.DISTRIBUTORS)),
      getDocs(collection(db, COLLECTIONS.ORDERS)),
      getDocs(collection(db, COLLECTIONS.INVOICES)),
      getDocs(collection(db, COLLECTIONS.PAYMENTS)),
      getDocs(collection(db, COLLECTIONS.TENANT_SETTINGS)),
      getDocs(collection(db, COLLECTIONS.CFS_MARGIN_LEDGER)),
      getDocs(collection(db, COLLECTIONS.MARGIN_PAYOUT_REQUESTS)),
    ]);

    const sanitize = (m?: string) => (m ? m.replace(/[\s\-\(\)\+]/g, '').slice(-10) : '');
    const targetMobile = sanitize(fallbackUser?.mobile_number);

    const allUsers = usersSnap.docs.map((d) => normalizeFirestoreUser(d.id, d.data()));
    const liveUser =
      allUsers.find((u) => u.id === userId || u.firestore_doc_id === userId) ||
      (targetMobile ? allUsers.find((u) => sanitize(u.mobile_number) === targetMobile) : undefined) ||
      (fallbackUser?.role
        ? ({
            id: userId,
            tenant_id: fallbackUser.tenant_id || 'tenant_ms_enterprises',
            name: fallbackUser.name || 'Field Partner',
            role: fallbackUser.role,
            company_scope: fallbackUser.company_scope || [],
            dispatch_point_id: fallbackUser.dispatch_point_id || null,
            platform: getPlatformForRole(fallbackUser.role),
            ...fallbackUser,
          } as User)
        : undefined);

    if (!liveUser) return null;

    const tenantId = liveUser.tenant_id;
    const distributors = distSnap.docs
      .map((d) => d.data() as DistributorInstitution)
      .filter((d) => !tenantId || d.tenant_id === tenantId);
    const orders = deduplicateOrders(
      ordersSnap.docs.map((d) => normalizeFirestoreOrder(d.id, d.data(), allUsers, distributors))
    ).filter((o) => !tenantId || o.tenant_id === tenantId);
    const invoices = invSnap.docs
      .map((d) => d.data() as Invoice)
      .filter((i) => !tenantId || i.tenant_id === tenantId);
    const payments = paySnap.docs
      .map((d) => normalizeFirestorePayment(d.id, d.data()))
      .filter((p) => !tenantId || p.tenant_id === tenantId);

    const profile = computeUserLiveCreditProfile(liveUser, {
      distributors,
      orders,
      invoices,
      payments,
      defaultCreditLimit,
    });

    if (liveUser.role === 'COMMISSION_AGENT') {
      const tenantSettingsDoc = tenantSettingsSnap.docs.find((d) => d.id === tenantId)?.data() as TenantSettings | undefined;
      const cfsEntries = deduplicateCfsMarginLedger(
        cfsMarginSnap.docs
          .map((d) => normalizeCfsMarginLedgerEntry(d.id, d.data()))
          .filter((e) => (!tenantId || e.tenant_id === tenantId) && e.cfs_user_id === liveUser.id)
      );
      const cfsRequests = marginReqSnap.docs
        .map((d) => normalizeMarginPayoutRequest(d.id, d.data()))
        .filter((r) => (!tenantId || r.tenant_id === tenantId) && r.cfs_user_id === liveUser.id)
        .sort((a, b) => new Date(b.requested_at || 0).getTime() - new Date(a.requested_at || 0).getTime());

      profile.cfs_margin_summary = computeCfsMarginSummary({
        cfsUser: liveUser,
        ledgerEntries: cfsEntries,
        tenantSettings: tenantSettingsDoc,
      });
      profile.cfs_margin_ledger = cfsEntries;
      profile.margin_payout_requests = cfsRequests;
    }

    return profile;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${COLLECTIONS.USERS}/${userId}`);
    return null;
  }
};

let activeCfsMarginCleanupPromise: Promise<{
  success: boolean;
  deletedDocIds: string[];
  upsertedCount: number;
  updatedUsersCount: number;
  deduplicatedEntries?: CfsMarginLedgerEntry[];
  updatedUsers?: User[];
  error?: string;
}> | null = null;

/**
 * One-click & automated reconciliation for `cfs_margin_ledger`:
 * - Scans Firestore `cfs_margin_ledger` for duplicate or legacy non-canonical docs
 *   (e.g., `cml_inv_inv_*` or random IDs) and deletes them.
 * - Rebuilds and upserts clean canonical `cml_${invoice.id}` docs via `setDoc(..., { merge: true })`.
 * - Recomputes and merges `users/{userId}.account_summary` for all CFS (`COMMISSION_AGENT`) accounts.
 */
export const deduplicateAndSyncCfsMarginLedgerInFirestore = async (params?: {
  tenantId?: string;
  users?: User[];
  distributors?: DistributorInstitution[];
  companies?: Company[];
  orders?: Order[];
  invoices?: Invoice[];
  payments?: Payment[];
  salesRepRemittanceLedger?: SalesRepRemittanceEntry[];
  tenantSettings?: TenantSettings | null;
  defaultCreditLimit?: number;
}): Promise<{
  success: boolean;
  deletedDocIds: string[];
  upsertedCount: number;
  updatedUsersCount: number;
  deduplicatedEntries?: CfsMarginLedgerEntry[];
  updatedUsers?: User[];
  error?: string;
}> => {
  if (activeCfsMarginCleanupPromise) {
    return activeCfsMarginCleanupPromise;
  }

  activeCfsMarginCleanupPromise = (async () => {
    const db = getDb();
    if (!db) {
      return {
        success: false,
        deletedDocIds: [],
        upsertedCount: 0,
        updatedUsersCount: 0,
        error: 'Firestore SDK is not initialized',
      };
    }

    try {
      const [
        cfsMarginSnap,
        invoicesSnap,
        ordersSnap,
        usersSnap,
        distSnap,
        companiesSnap,
        paymentsSnap,
        remittanceSnap,
        tenantSettingsSnap,
      ] = await Promise.all([
        getDocs(collection(db, COLLECTIONS.CFS_MARGIN_LEDGER)),
        params?.invoices ? Promise.resolve(null) : getDocs(collection(db, COLLECTIONS.INVOICES)),
        params?.orders ? Promise.resolve(null) : getDocs(collection(db, COLLECTIONS.ORDERS)),
        params?.users ? Promise.resolve(null) : getDocs(collection(db, COLLECTIONS.USERS)),
        params?.distributors ? Promise.resolve(null) : getDocs(collection(db, COLLECTIONS.DISTRIBUTORS)),
        params?.companies ? Promise.resolve(null) : getDocs(collection(db, COLLECTIONS.COMPANIES)),
        params?.payments ? Promise.resolve(null) : getDocs(collection(db, COLLECTIONS.PAYMENTS)),
        params?.salesRepRemittanceLedger
          ? Promise.resolve(null)
          : getDocs(collection(db, COLLECTIONS.SALES_REP_REMITTANCE_LEDGER)),
        params?.tenantSettings ? Promise.resolve(null) : getDocs(collection(db, COLLECTIONS.TENANT_SETTINGS)),
      ]);

      const users =
        params?.users ||
        (usersSnap
          ? backfillMissingUserCodes(usersSnap.docs.map((d) => normalizeFirestoreUser(d.id, d.data()))).users
          : cachedLookupUsers);
      const distributors =
        params?.distributors ||
        (distSnap ? distSnap.docs.map((d) => d.data() as DistributorInstitution) : cachedLookupDistributors);
      const companies =
        params?.companies ||
        (companiesSnap ? companiesSnap.docs.map((d) => normalizeFirestoreCompany(d.id, d.data())) : []);
      const orders =
        params?.orders ||
        (ordersSnap
          ? deduplicateOrders(ordersSnap.docs.map((d) => normalizeFirestoreOrder(d.id, d.data(), users, distributors)))
          : []);
      const invoices =
        params?.invoices ||
        (invoicesSnap
          ? invoicesSnap.docs.map((d) => normalizeFirestoreInvoice(d.id, d.data(), users, distributors, cachedLookupRetailers))
          : []);
      const payments =
        params?.payments ||
        (paymentsSnap
          ? paymentsSnap.docs.map((d) => normalizeFirestorePayment(d.id, d.data(), users, distributors, cachedLookupRetailers))
          : cachedLookupPayments);
      const salesRepRemittanceLedger =
        params?.salesRepRemittanceLedger ||
        (remittanceSnap
          ? deduplicateSalesRepRemittanceLedger(
              remittanceSnap.docs.map((d) => ({
                ...(d.data() as SalesRepRemittanceEntry),
                id: (d.data() as any).id || d.id,
              }))
            )
          : []);

      const tenantId = params?.tenantId;
      const tenantSettings =
        params?.tenantSettings ||
        (tenantSettingsSnap && tenantId
          ? (tenantSettingsSnap.docs.find((d) => d.id === tenantId)?.data() as TenantSettings | undefined)
          : undefined) ||
        null;

      const scopedInvoices = tenantId ? invoices.filter((i) => i.tenant_id === tenantId) : invoices;
      const scopedOrders = tenantId ? orders.filter((o) => o.tenant_id === tenantId) : orders;
      const scopedUsers = tenantId ? users.filter((u) => u.tenant_id === tenantId) : users;
      const scopedCompanies = tenantId ? companies.filter((c) => c.tenant_id === tenantId) : companies;
      const scopedDistributors = tenantId ? distributors.filter((d) => d.tenant_id === tenantId) : distributors;

      const rawCandidates = cfsMarginSnap.docs
        .map((d) => ({
          docId: d.id,
          entry: normalizeCfsMarginLedgerEntry(d.id, d.data()),
        }))
        .filter((cand) => !tenantId || cand.entry.tenant_id === tenantId);

      const reconciled = reconcileAndDeduplicateCfsMarginLedger({
        entries: rawCandidates,
        invoices: scopedInvoices,
        orders: scopedOrders,
        users: scopedUsers,
        distributors: scopedDistributors,
        companies: scopedCompanies,
      });

      const ops: Array<{ type: 'upsert' | 'delete'; docId: string; payload?: CfsMarginLedgerEntry }> = [];
      reconciled.docsToUpsert.forEach((entry) => {
        ops.push({ type: 'upsert', docId: entry.id, payload: stripUndefined(entry) });
      });
      reconciled.docIdsToDelete.forEach((docId) => {
        ops.push({ type: 'delete', docId });
      });

      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = ops.slice(i, i + 400);
        chunk.forEach((op) => {
          const ref = doc(db, COLLECTIONS.CFS_MARGIN_LEDGER, op.docId);
          if (op.type === 'upsert' && op.payload) {
            batch.set(ref, op.payload, { merge: true });
          } else if (op.type === 'delete') {
            batch.delete(ref);
          }
        });
        await batch.commit();
      }

      // Recompute and merge atomic account_summary onto all COMMISSION_AGENT users in scope
      const nowIso = new Date().toISOString();
      const cfsUsers = scopedUsers.filter((u) => u.role === 'COMMISSION_AGENT');
      const updatedUsersMap = new Map<string, User>();
      let updatedUsersCount = 0;

      for (let i = 0; i < cfsUsers.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = cfsUsers.slice(i, i + 400);
        chunk.forEach((cfsUser) => {
          const summary = computeUserAccountSummary(cfsUser, {
            orders: scopedOrders,
            invoices: scopedInvoices,
            payments: tenantId ? payments.filter((p) => p.tenant_id === tenantId) : payments,
            distributors: scopedDistributors,
            cfsMarginLedger: reconciled.deduplicatedEntries,
            salesRepRemittanceLedger,
            tenantSettings,
            allUsers: scopedUsers,
            defaultCreditLimit: params?.defaultCreditLimit,
            nowIso,
          });
          const docId = cfsUser.firestore_doc_id || cfsUser.id;
          const userPatch = {
            account_summary: summary,
            current_outstanding: summary.total_liability,
            utilized_credit: summary.total_liability,
            available_credit: summary.available_credit,
            remaining_credit: summary.available_credit,
            credit_limit: summary.credit_limit,
          };
          batch.update(doc(db, COLLECTIONS.USERS, docId), stripUndefined(userPatch));
          updatedUsersMap.set(cfsUser.id, { ...cfsUser, ...userPatch });
          updatedUsersCount += 1;
        });
        await batch.commit();
      }

      const nextUsers = users.map((u) => updatedUsersMap.get(u.id) || u);

      return {
        success: true,
        deletedDocIds: reconciled.docIdsToDelete,
        upsertedCount: reconciled.docsToUpsert.length,
        updatedUsersCount,
        deduplicatedEntries: reconciled.deduplicatedEntries,
        updatedUsers: nextUsers,
      };
    } catch (error: any) {
      const errInfo = handleFirestoreError(error, OperationType.WRITE, COLLECTIONS.CFS_MARGIN_LEDGER);
      return {
        success: false,
        deletedDocIds: [],
        upsertedCount: 0,
        updatedUsersCount: 0,
        error: errInfo.error,
      };
    } finally {
      activeCfsMarginCleanupPromise = null;
    }
  })();

  return activeCfsMarginCleanupPromise;
};


