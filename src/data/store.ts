import { useSyncExternalStore, useEffect, useState } from 'react';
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
  OrderItemSnapshot,
  OrderAmendmentItem,
  OrderInvoicingType,
  StockLedgerEntry,
  AckType,
  StockCorrectionRequest,
  StockCorrectionType,
  Invoice,
  Claim,
  Payment,
  PaymentAllocation,
  PaymentMode,
  PartyLedgerEntry,
  PartyLedgerEntryType,
  PaymentAuditLogEntry,
  CreditNoteRequest,
  User,
  UserRole,
  PrinciplePurchaseOrder,
  WorkflowNotification,
  AdminResetUserPasswordResponse,
  ReturnableAssetLedgerEntry,
  AssetMovementType,
  SalesRepRemittanceEntry,
  InwardReceipt,
  InwardReceiptItem,
  DispatchAllocation,
  StockTransfer,
  CfsMarginLedgerEntry,
  MarginPayoutRequest,
  MarginPayoutMode,
  CRATE_AGING_WARNING_DAYS,
  CRATE_AGING_CRITICAL_DAYS,
  CRATE_HIGH_DEFICIT_THRESHOLD,
  DEFAULT_CRATE_DEPOSIT_VALUE,
  AppLanguage,
  AppTheme
} from '../types';
import { isFirebaseConfigured } from '../firebase/config';
import {
  COLLECTIONS,
  saveRecordToFirestore,
  deleteRecordFromFirestore,
  deleteUserFromFirestore,
  seedInitialFirestoreData,
  fetchAllFromFirestore,
  checkDatabaseNeedsSeeding,
  subscribeToAllCollections,
  findFirestoreUserByMobile,
  fetchCreditGateCollectionsFromFirestore,
  cleanupDuplicatePartyLedgerInFirestore,
  commitOrderForwardTransitionInFirestore,
  publishUserAccountSummaryToFirestore,
  deduplicateAndSyncCfsMarginLedgerInFirestore
} from '../firebase/firestoreService';
import {
  CreditPartyKind,
  PartyCreditRecord,
  buildPartyCreditRecords,
  calculatePartyLiveOutstanding,
  canApproveCreditNoteDiscount,
  canVerifyB2BPayments,
  computeUserAccountSummary,
  doesInvoiceBelongToPartySet,
  evaluatePaymentVerificationMismatch,
  findDuplicatePaymentReference,
  isCreditTrackedUserRole,
  normalizePaymentStatusValue,
  reconcileAndDeduplicatePartyLedgerEntries,
  DEFAULT_PARTY_CREDIT_LIMIT,
  reconcileUnallocatedVerifiedPayments,
  resolveCanonicalPartyIdentityForLedger,
  resolveOrderCreditExposure
} from '../utils/creditLedger';
import {
  evaluateLineExpectedClaim,
  isClaimLeakageFlagged,
} from '../utils/claimAccrual';
import {
  computeIssuedQtyBillingSummary,
  isFieldScopedRole,
  recalculateOrderInclusiveTax,
  reconcileOrderAttribution,
  resolveEffectiveBEId,
  resolveEffectiveOrderSourceRole,
  resolveMasterInclusivePtr,
  resolveOrderPrePoEditable,
} from '../utils/caRoutingLogic';
import {
  getDepotAvailableStockMap,
  validateDispatchCorrectionAgainstInvoice,
  validateDownwardInwardCorrection,
} from '../utils/stockAvailability';
import {
  splitOrderByDispatchPoint,
  syncDispatchPointsForUsers,
  resolveDispatchPointIdForCompany,
  resolveOrderPrimaryDispatchPointId,
  normalizeDispatchPoint,
  UNMAPPED_DISPATCH_POINT_ID,
} from '../utils/dispatchRouting';
import {
  buildInwardReceiptFromPO,
  buildDispatchAllocationFromOrder,
  isOrderEligibleForDispatchAllocation,
  normalizeStockCorrectionRequest,
  resolveDispatchPointForPO,
} from '../utils/dispatcherSync';
import {
  findDuplicateOrders,
} from '../utils/orderIdempotency';
import {
  CratePartyType,
  applyDispatchPointCrateDelta,
  buildCrateMovementResult,
  resolveCrateParty,
  resolveOrderCrateHolder,
  upsertReturnableAssetLedgerEntries,
} from '../utils/crateCustody';
import {
  ensureFullISO,
  formatCleanPaymentDescription,
  formatISTDateTime,
} from '../utils/dateFormat';
import {
  CAN_VERIFY_REMITTANCE_ROLES,
  canVerifySalesRepRemittance,
  canonicalRemittanceOrderKey,
  computeSalesRepLivePendingRemittance,
  deduplicateSalesRepRemittanceLedger,
  isSalesRepOrderDispatchedForRemittance,
  isSalesRepOrderOwnedBy,
  resolveDispatchPointDetailsForOrder,
} from '../utils/salesRepMetrics';
import {
  buildCfsMarginAccrualEntry,
  buildCfsMarginPayoutDebitEntry,
  canApproveMarginPayout,
  canDisburseMarginPayout,
  canInitiateMarginPayout,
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
} from '../utils/cfsMarginLedger';
import {
  computeNextDayDispatchAssignment,
  formatAlreadyDeliveredConflictMessage,
  getISTDateString,
  getOrderForwardStatusRank,
  getTodayISTDateString,
  getTomorrowISTDateString,
} from '../utils/dispatchBatching';
import {
  sanitizeMobileNumber,
  isValidMobileNumber,
  validatePasswordStrength,
  generateSecurePassword,
  getSavedSession,
  saveSession,
  clearSession,
  checkClientRateLimit,
  recordClientFailedAttempt,
  clearClientRateLimit,
  isMobileOnlyRole,
  getPlatformForRole,
  getWebPortalBlockedMessage,
  sanitizeUserForClient
} from '../utils/authClient';
import {
  backfillMissingUserCodes,
  generateNextUserCode,
  normalizeUserCode,
} from '../utils/userCode';

const LOCAL_STORAGE_KEY = 'decode_fmcg_v1_store';

interface StoreData {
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
  inwardReceipts: InwardReceipt[];
  dispatchAllocations: DispatchAllocation[];
  stockTransfers: StockTransfer[];
  workflowNotifications: WorkflowNotification[];
  stockLedger: StockLedgerEntry[];
  returnableAssetLedger: ReturnableAssetLedgerEntry[];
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
  activeTenantId: string;
  activeRole: UserRole;
  currentUserId: string | null;
  authToken: string | null;
  isMobilePreview: boolean;
  theme: AppTheme;
  language: AppLanguage;
  firebaseStatus: 'CONNECTED' | 'STANDBY' | 'SYNCING' | 'ERROR' | 'PERMISSION_DENIED';
  firebaseErrorMessage: string | null;
  isSeeding: boolean;
  lastSyncedAt: string | null;
}

export const applyThemeToDOM = (theme: AppTheme) => {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);
    if (theme === 'light') {
      document.documentElement.classList.add('theme-light');
      document.documentElement.classList.remove('theme-dark', 'dark');
    } else {
      document.documentElement.classList.add('theme-dark', 'dark');
      document.documentElement.classList.remove('theme-light');
    }
  }
};

const loadStore = (): StoreData => {
  try {
    const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
    const savedSession = getSavedSession();

    if (saved) {
      const parsed = JSON.parse(saved);
      const savedUsers: User[] = Array.isArray(parsed.users) ? parsed.users : [];
      let mergedUsers = savedUsers.map((u) => {
        return u;
      });

      const savedOrders: Order[] = Array.isArray(parsed.orders) ? parsed.orders : [];
      
      // Determine resolved current user & token with priority to active session
      let resolvedUserId = parsed.currentUserId;
      let resolvedToken = parsed.authToken;
      let resolvedRole = parsed.activeRole;
      let resolvedTenantId = parsed.activeTenantId;

      if (savedSession && savedSession.user && savedSession.token) {
        resolvedUserId = savedSession.user.id;
        resolvedToken = savedSession.token;
        resolvedRole = (savedSession.user.role as any) === 'AGENT' ? 'COMMISSION_AGENT' : savedSession.user.role;
        resolvedTenantId = savedSession.user.tenant_id;
      }

      if ((resolvedRole as any) === 'AGENT') {
        resolvedRole = 'COMMISSION_AGENT';
      }

      // Enforce signed server sessions only (reject stale local-only tokens)
      if (resolvedToken && !String(resolvedToken).startsWith('sess_v1.')) {
        resolvedUserId = null;
        resolvedToken = null;
        clearSession();
      }

      // Enforce Web Portal RBAC: never hydrate a cached web session for mobile-only roles
      if (isMobileOnlyRole(resolvedRole)) {
        resolvedUserId = null;
        resolvedToken = null;
        resolvedRole = 'ADMIN';
        clearSession();
      }

      mergedUsers = backfillMissingUserCodes(
        mergedUsers.map((u) => {
          const isAgent = (u.role as any) === 'AGENT' || u.role === 'COMMISSION_AGENT';
          const normalizedRole = isAgent ? ('COMMISSION_AGENT' as UserRole) : u.role;
          return sanitizeUserForClient({
            ...u,
            role: normalizedRole,
            platform: getPlatformForRole(normalizedRole),
            dispatch_point_id: isAgent ? null : u.dispatch_point_id,
          });
        })
      ).users;

      const rawLoadedDps: DispatchPoint[] = Array.isArray(parsed.dispatchPoints) ? parsed.dispatchPoints : [];
      const loadedDps: DispatchPoint[] = syncDispatchPointsForUsers(rawLoadedDps, mergedUsers).updatedDispatchPoints;
      const loadedCompanies: Company[] = Array.isArray(parsed.companies) ? parsed.companies : [];
      const loadedSkus: SKU[] = Array.isArray(parsed.skus) ? parsed.skus : [];
      const validDpIds = new Set(loadedDps.map((dp) => dp.id));

      const normalizedCompanies: Company[] = loadedCompanies.map((c) => {
        const cleanLogo = typeof c.logo_url === 'string' && c.logo_url.trim() ? c.logo_url.trim() : null;
        if (validDpIds.size > 0 && c.dispatch_point_id && !validDpIds.has(c.dispatch_point_id)) {
          return { ...c, dispatch_point_id: null as any, logo_url: cleanLogo };
        }
        return { ...c, logo_url: cleanLogo };
      });

      return {
        tenants: Array.isArray(parsed.tenants) ? parsed.tenants : [],
        tenantSettings: parsed.tenantSettings || {},
        companies: normalizedCompanies,
        dispatchPoints: loadedDps,
        skus: loadedSkus,
        beats: Array.isArray(parsed.beats) ? parsed.beats : [],
        retailers: Array.isArray(parsed.retailers)
          ? parsed.retailers.map((r: any) => ({
              ...r,
              current_outstanding: Number(r.current_outstanding) || 0,
              credit_limit: Number(r.credit_limit) || DEFAULT_PARTY_CREDIT_LIMIT,
            }))
          : [],
        distributors: Array.isArray(parsed.distributors) ? parsed.distributors : [],
        orders: savedOrders.map((o: any) => {
          const rawLines = Array.isArray(o.lines)
            ? o.lines.map((l: any) => ({
                ...l,
                quantity: Number(l?.quantity) || 0,
                unit_price: Number(l?.unit_price) || 0,
                total:
                  l?.total != null && !isNaN(Number(l.total))
                    ? Number(l.total)
                    : (Number(l?.quantity) || 0) * (Number(l?.unit_price) || 0),
              }))
            : [];
          const hasStoredTaxBreakdown =
            o.is_tax_inclusive === true && o.taxable_subtotal != null && o.tax_amount != null;
          const computed = hasStoredTaxBreakdown
            ? null
            : recalculateOrderInclusiveTax(rawLines, loadedSkus, { useVerifiedQty: false });
          const fallbackTotal =
            o.total_amount != null && !isNaN(Number(o.total_amount))
              ? Number(o.total_amount)
              : (computed?.totalAmount ?? rawLines.reduce((s: number, l: any) => s + (Number(l?.total) || 0), 0));
          const resolvedTax = Number(o.gst_amount ?? o.tax_amount ?? computed?.taxAmount) || 0;
          const resolvedTaxable =
            o.taxable_subtotal != null && !isNaN(Number(o.taxable_subtotal))
              ? Number(o.taxable_subtotal)
              : Math.round(Math.max(0, fallbackTotal - resolvedTax) * 100) / 100;

          const baseOrder: Order = {
            ...o,
            total_amount: fallbackTotal,
            total_payable: Number(o.total_payable) || fallbackTotal,
            tax_amount: resolvedTax,
            gst_amount: Number(o.gst_amount ?? resolvedTax),
            taxable_subtotal: resolvedTaxable,
            gross_subtotal: Number(o.gross_subtotal ?? resolvedTaxable),
            is_tax_inclusive: o.is_tax_inclusive !== undefined ? Boolean(o.is_tax_inclusive) : true,
            lines: computed ? computed.lines : rawLines,
          };
          const resolvedDp = resolveOrderPrimaryDispatchPointId(baseOrder, normalizedCompanies, loadedSkus, loadedDps);
          if (resolvedDp !== UNMAPPED_DISPATCH_POINT_ID) {
            baseOrder.dispatch_point_id = resolvedDp;
          } else if (!baseOrder.dispatch_point_id || (validDpIds.size > 0 && !validDpIds.has(baseOrder.dispatch_point_id))) {
            baseOrder.dispatch_point_id = UNMAPPED_DISPATCH_POINT_ID;
          }
          return baseOrder;
        }),
        purchaseOrders: Array.isArray(parsed.purchaseOrders) ? parsed.purchaseOrders : [],
        inwardReceipts: Array.isArray(parsed.inwardReceipts) ? parsed.inwardReceipts : [],
        dispatchAllocations: Array.isArray(parsed.dispatchAllocations) ? parsed.dispatchAllocations : [],
        stockTransfers: Array.isArray(parsed.stockTransfers) ? parsed.stockTransfers : [],
        workflowNotifications: Array.isArray(parsed.workflowNotifications) ? parsed.workflowNotifications : [],
        stockLedger: Array.isArray(parsed.stockLedger) ? parsed.stockLedger : [],
        returnableAssetLedger: Array.isArray(parsed.returnableAssetLedger) ? parsed.returnableAssetLedger : [],
        stockCorrectionRequests: Array.isArray(parsed.stockCorrectionRequests)
          ? parsed.stockCorrectionRequests.map((scr: any) => normalizeStockCorrectionRequest(scr.id || '', scr))
          : [],
        invoices: Array.isArray(parsed.invoices)
          ? parsed.invoices.map((inv: any) => ({
              ...inv,
              total_amount: Number(inv.total_amount) || 0,
              paid_amount: Number(inv.paid_amount) || 0,
              subtotal: Number(inv.subtotal) || 0,
              cgst: Number(inv.cgst) || 0,
              sgst: Number(inv.sgst) || 0,
              igst: Number(inv.igst) || 0,
            }))
          : [],
        claims: Array.isArray(parsed.claims) ? parsed.claims : [],
        payments: Array.isArray(parsed.payments)
          ? parsed.payments.map((p: any) => ({
              ...p,
              amount: Number(p.amount) || 0,
              status: normalizePaymentStatusValue(p.status),
            }))
          : [],
        partyLedger: Array.isArray(parsed.partyLedger) ? parsed.partyLedger : [],
        cfsMarginLedger: Array.isArray(parsed.cfsMarginLedger)
          ? deduplicateCfsMarginLedger(
              parsed.cfsMarginLedger.map((e: any) => normalizeCfsMarginLedgerEntry(e?.id || '', e))
            )
          : [],
        marginPayoutRequests: Array.isArray(parsed.marginPayoutRequests)
          ? parsed.marginPayoutRequests.map((r: any) => normalizeMarginPayoutRequest(r?.id || '', r))
          : [],
        creditNoteRequests: Array.isArray(parsed.creditNoteRequests) ? parsed.creditNoteRequests : [],
        salesRepRemittanceLedger: Array.isArray(parsed.salesRepRemittanceLedger) ? parsed.salesRepRemittanceLedger : [],
        users: mergedUsers,
        activeTenantId: resolvedTenantId || 'tenant_ms_enterprises',
        activeRole: resolvedRole || 'ADMIN',
        currentUserId: resolvedUserId || null,
        authToken: resolvedToken || null,
        isMobilePreview: parsed.isMobilePreview || false,
        theme: (parsed.theme === 'light' || parsed.theme === 'dark') ? (parsed.theme as AppTheme) : 'dark',
        language: (parsed.language === 'en' || parsed.language === 'hi') ? (parsed.language as AppLanguage) : 'en',
        firebaseStatus: isFirebaseConfigured() ? 'SYNCING' : 'STANDBY',
        firebaseErrorMessage: null,
        isSeeding: false,
        lastSyncedAt: parsed.lastSyncedAt || null,
      };
    }
  } catch (e) {
    console.warn('Failed to load store from localStorage', e);
  }

  const savedSession = getSavedSession();
  const isBlockedSession = savedSession?.user ? isMobileOnlyRole(savedSession.user.role) : false;
  if (isBlockedSession) {
    clearSession();
  }
  const initUserId = !isBlockedSession ? (savedSession?.user?.id || null) : null;
  const initToken = !isBlockedSession ? (savedSession?.token || null) : null;
  const initRole = !isBlockedSession ? (savedSession?.user?.role || 'ADMIN') : 'ADMIN';
  const initTenantId = savedSession?.user?.tenant_id || 'tenant_ms_enterprises';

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
    inwardReceipts: [],
    dispatchAllocations: [],
    stockTransfers: [],
    workflowNotifications: [],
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
    activeTenantId: initTenantId,
    activeRole: initRole,
    currentUserId: initUserId,
    authToken: initToken,
    isMobilePreview: false,
    theme: 'dark' as AppTheme,
    language: 'en' as AppLanguage,
    firebaseStatus: isFirebaseConfigured() ? 'SYNCING' : 'STANDBY',
    firebaseErrorMessage: null,
    isSeeding: false,
    lastSyncedAt: null,
  };
};

let memoryStore: StoreData = loadStore();
applyThemeToDOM(memoryStore.theme);
let storeVersion = 0;
const listeners = new Set<() => void>();

const subscribeToStore = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const getStoreSnapshot = () => storeVersion;

const LOCAL_STORAGE_PERSIST_DEBOUNCE_MS = 250;
let notifyScheduled = false;
let localStoragePersistTimer: ReturnType<typeof setTimeout> | null = null;
let hasPendingLocalStoragePersist = false;

const writeLocalStoragePrefsNow = () => {
  hasPendingLocalStoragePersist = false;
  if (localStoragePersistTimer !== null) {
    clearTimeout(localStoragePersistTimer);
    localStoragePersistTimer = null;
  }
  try {
    const safePrefs = {
      activeTenantId: memoryStore.activeTenantId,
      activeRole: memoryStore.activeRole,
      isMobilePreview: memoryStore.isMobilePreview,
      theme: memoryStore.theme,
      language: memoryStore.language,
      lastSyncedAt: memoryStore.lastSyncedAt,
    };
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(safePrefs));
  } catch (e) {
    console.error('Failed to persist store preferences', e);
  }
};

const scheduleLocalStoragePersist = () => {
  hasPendingLocalStoragePersist = true;
  if (localStoragePersistTimer !== null) {
    clearTimeout(localStoragePersistTimer);
  }
  localStoragePersistTimer = setTimeout(() => {
    writeLocalStoragePrefsNow();
  }, LOCAL_STORAGE_PERSIST_DEBOUNCE_MS);
};

const scheduleNotifyListeners = () => {
  if (notifyScheduled) return;
  notifyScheduled = true;
  const flushNotify = () => {
    notifyScheduled = false;
    listeners.forEach((listener) => listener());
  };
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(flushNotify);
  } else {
    Promise.resolve().then(flushNotify);
  }
};

if (typeof window !== 'undefined') {
  const flushPendingPrefs = () => {
    if (hasPendingLocalStoragePersist) {
      writeLocalStoragePrefsNow();
    }
  };
  window.addEventListener('beforeunload', flushPendingPrefs);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushPendingPrefs();
      }
    });
  }
}

const persist = () => {
  storeVersion++;
  scheduleLocalStoragePersist();
  scheduleNotifyListeners();
};

// Background Firestore Initializer & Real-time Live Synchronizer
let hasInitializedFirestore = false;
let hasRunStartupPartyLedgerCleanup = false;
let unsubscribeFromFirestore: (() => void) | null = null;

const runStartupPartyLedgerReconcile = async (force = false) => {
  if (!isFirebaseConfigured()) return;
  if (hasRunStartupPartyLedgerCleanup && !force) return;
  hasRunStartupPartyLedgerCleanup = true;
  const activeTenantId = memoryStore.activeTenantId || 'tenant_ms_enterprises';
  const defaultLimit = memoryStore.tenantSettings?.[activeTenantId]?.credit_limit_default ?? DEFAULT_PARTY_CREDIT_LIMIT;
  try {
    const res = await cleanupDuplicatePartyLedgerInFirestore({
      users: memoryStore.users,
      distributors: memoryStore.distributors,
      retailers: memoryStore.retailers,
      payments: memoryStore.payments,
      orders: memoryStore.orders,
      invoices: memoryStore.invoices,
      defaultCreditLimit: defaultLimit,
    });
    if (res.success && Array.isArray(res.deduplicatedEntries)) {
      memoryStore.partyLedger = res.deduplicatedEntries;
      persist();
    }
  } catch (err) {
    console.warn('[PARTY_LEDGER CLEANUP] Background cleanup warning:', err);
  }
};

export const initFirestoreIntegration = async (forceRefetch = false) => {
  if (hasInitializedFirestore && !forceRefetch) return;
  hasInitializedFirestore = true;

  // 1. Primary: If Cloud Firestore is configured, use it as Single Source of Truth
  if (isFirebaseConfigured()) {
    try {
      memoryStore.firebaseStatus = 'SYNCING';
      memoryStore.firebaseErrorMessage = null;
      persist();

      // Fetch all collections directly from Cloud Firestore
      const fetchResult = await fetchAllFromFirestore();

      if (fetchResult.isPermissionDenied) {
        memoryStore.firebaseStatus = 'PERMISSION_DENIED';
        memoryStore.firebaseErrorMessage = fetchResult.errorMessage || 'Missing or insufficient permissions.';
        persist();
      } else if (fetchResult.success && fetchResult.data) {
        if (Array.isArray(fetchResult.data.tenants) && fetchResult.data.tenants.length > 0) {
          memoryStore.tenants = fetchResult.data.tenants;
        }
        if (fetchResult.data.tenantSettings) {
          memoryStore.tenantSettings = { ...memoryStore.tenantSettings, ...fetchResult.data.tenantSettings };
        }
        if (Array.isArray(fetchResult.data.companies) && fetchResult.data.companies.length > 0) {
          memoryStore.companies = fetchResult.data.companies;
        }
        if (Array.isArray(fetchResult.data.dispatchPoints) && fetchResult.data.dispatchPoints.length > 0) {
          memoryStore.dispatchPoints = fetchResult.data.dispatchPoints;
        }
        if (Array.isArray(fetchResult.data.skus) && fetchResult.data.skus.length > 0) {
          memoryStore.skus = fetchResult.data.skus;
        }
        if (Array.isArray(fetchResult.data.beats) && fetchResult.data.beats.length > 0) {
          memoryStore.beats = fetchResult.data.beats;
        }
        if (Array.isArray(fetchResult.data.retailers) && fetchResult.data.retailers.length > 0) {
          memoryStore.retailers = fetchResult.data.retailers;
        }
        if (Array.isArray(fetchResult.data.distributors) && fetchResult.data.distributors.length > 0) {
          memoryStore.distributors = fetchResult.data.distributors;
        }
        if (Array.isArray(fetchResult.data.orders)) {
          memoryStore.orders = fetchResult.data.orders;
        }
        if (Array.isArray(fetchResult.data.inwardReceipts)) {
          memoryStore.inwardReceipts = fetchResult.data.inwardReceipts;
          reconcileRemoteInwardReceiptsToPOs(fetchResult.data.inwardReceipts);
        }
        if (Array.isArray(fetchResult.data.dispatchAllocations)) {
          memoryStore.dispatchAllocations = fetchResult.data.dispatchAllocations;
        }
        if (Array.isArray(fetchResult.data.stockTransfers)) {
          memoryStore.stockTransfers = fetchResult.data.stockTransfers;
        }
        if (Array.isArray(fetchResult.data.stockLedger)) {
          memoryStore.stockLedger = fetchResult.data.stockLedger;
        }
        if (Array.isArray(fetchResult.data.returnableAssetLedger)) {
          memoryStore.returnableAssetLedger = fetchResult.data.returnableAssetLedger;
        }
        if (Array.isArray(fetchResult.data.stockCorrectionRequests)) {
          memoryStore.stockCorrectionRequests = fetchResult.data.stockCorrectionRequests;
        }
        if (Array.isArray(fetchResult.data.invoices)) {
          memoryStore.invoices = fetchResult.data.invoices;
        }
        if (Array.isArray(fetchResult.data.claims)) {
          memoryStore.claims = fetchResult.data.claims;
        }
        if (Array.isArray(fetchResult.data.payments)) {
          memoryStore.payments = fetchResult.data.payments;
        }
        if (Array.isArray(fetchResult.data.partyLedger)) {
          memoryStore.partyLedger = fetchResult.data.partyLedger;
        }
        if (Array.isArray(fetchResult.data.cfsMarginLedger)) {
          memoryStore.cfsMarginLedger = fetchResult.data.cfsMarginLedger;
        }
        if (Array.isArray(fetchResult.data.marginPayoutRequests)) {
          memoryStore.marginPayoutRequests = fetchResult.data.marginPayoutRequests;
        }
        if (Array.isArray(fetchResult.data.creditNoteRequests)) {
          memoryStore.creditNoteRequests = fetchResult.data.creditNoteRequests;
        }
        if (Array.isArray(fetchResult.data.salesRepRemittanceLedger)) {
          memoryStore.salesRepRemittanceLedger = fetchResult.data.salesRepRemittanceLedger;
        }
        if (Array.isArray(fetchResult.data.workflowNotifications)) {
          const remoteNotifIds = new Set(fetchResult.data.workflowNotifications.map((n) => n.id));
          const localOnly = (memoryStore.workflowNotifications || []).filter((n) => !remoteNotifIds.has(n.id));
          memoryStore.workflowNotifications = [...fetchResult.data.workflowNotifications, ...localOnly]
            .sort((a, b) => new Date(b.timestamp || b.created_at || 0).getTime() - new Date(a.timestamp || a.created_at || 0).getTime())
            .slice(0, 200);
        }
        if (Array.isArray(fetchResult.data.users) && fetchResult.data.users.length > 0) {
          const { users: backfilledUsers, changedUsers: backfilledChangedUsers } = backfillMissingUserCodes(fetchResult.data.users);
          memoryStore.users = backfilledUsers.map((u) => sanitizeUserForClient(u));
          if (backfilledChangedUsers.length > 0 && isFirebaseConfigured()) {
            backfilledChangedUsers.forEach((u) => {
              saveRecordToFirestore(COLLECTIONS.USERS, u.firestore_doc_id || u.id, {
                tenant_id: u.tenant_id || memoryStore.activeTenantId,
                user_code: u.user_code,
              });
            });
          }
        }
        if (memoryStore.dispatchPoints.length > 0) {
          const dpSync = syncDispatchPointsForUsers(memoryStore.dispatchPoints, memoryStore.users);
          memoryStore.dispatchPoints = dpSync.updatedDispatchPoints;
          if (dpSync.changedDispatchPoints.length > 0 && isFirebaseConfigured()) {
            dpSync.changedDispatchPoints.forEach((dp) => {
              saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dp.id, dp);
            });
          }
        }
        const validDpIdsInit = new Set(memoryStore.dispatchPoints.map((dp) => dp.id));
        memoryStore.orders = memoryStore.orders.map((ord) => {
          const resolvedDp = resolveOrderPrimaryDispatchPointId(
            ord,
            memoryStore.companies,
            memoryStore.skus,
            memoryStore.dispatchPoints
          );
          if (resolvedDp !== UNMAPPED_DISPATCH_POINT_ID) {
            return ord.dispatch_point_id === resolvedDp ? ord : { ...ord, dispatch_point_id: resolvedDp };
          }
          if (!ord.dispatch_point_id || (validDpIdsInit.size > 0 && !validDpIdsInit.has(ord.dispatch_point_id))) {
            return { ...ord, dispatch_point_id: UNMAPPED_DISPATCH_POINT_ID };
          }
          return ord;
        });

        memoryStore.firebaseStatus = 'CONNECTED';
        memoryStore.firebaseErrorMessage = null;
        memoryStore.lastSyncedAt = new Date().toISOString();
        syncMissingOrderDebitLedgerEntries();
        reconcileUnallocatedVerifiedPaymentsInStore();
        syncCfsMarginLedgerAndPersist();
        (memoryStore.orders || []).forEach((ord) => {
          if (isSalesRepOrderDispatchedForRemittance(ord)) {
            recordSalesRepStockPickupDebitIfMissing(ord, {
              actorName: ord.delivered_by || 'Dispatcher',
            });
          }
        });
        persist();
        void runStartupPartyLedgerReconcile(forceRefetch);

        // Refresh only an already-authenticated signed server session; clear any stale unauthenticated tokens
        if (memoryStore.authToken && !memoryStore.authToken.startsWith('sess_v1.')) {
          clearSession();
          memoryStore.currentUserId = null;
          memoryStore.authToken = null;
          persist();
        } else if (memoryStore.currentUserId && memoryStore.authToken?.startsWith('sess_v1.')) {
          const activeToken = memoryStore.authToken;
          fetch('/api/auth/sync-session', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-client-platform': 'WEB',
              Authorization: `Bearer ${activeToken}`,
            },
            body: JSON.stringify({ client_platform: 'WEB' })
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((syncData) => {
              if (syncData?.success && syncData?.token && syncData?.user) {
                const safeUser = sanitizeUserForClient(syncData.user);
                memoryStore.authToken = syncData.token;
                const savedSess = getSavedSession();
                saveSession(
                  {
                    token: syncData.token,
                    user: safeUser,
                    expires_at: syncData.expires_at || savedSess?.expires_at || new Date(Date.now() + 24 * 3600 * 1000).toISOString()
                  },
                  true
                );
                persist();
              }
            })
            .catch(() => {});
        }
      }

      // Check if Firestore needs initial seeding
      const checkResult = await checkDatabaseNeedsSeeding();
      if (checkResult.needsSeeding) {
        memoryStore.isSeeding = true;
        persist();
        await seedInitialFirestoreData(false);
        memoryStore.isSeeding = false;
        persist();
      }

      // 2. ALWAYS attach real-time snapshot listeners for instant bidirectional sync
      if (!unsubscribeFromFirestore) {
        unsubscribeFromFirestore = subscribeToAllCollections((liveData) => {
      let changed = false;
      if (liveData.tenants && liveData.tenants.length > 0) {
        memoryStore.tenants = liveData.tenants;
        changed = true;
      }
      if (liveData.companies && liveData.companies.length > 0) {
        memoryStore.companies = liveData.companies;
        changed = true;
      }
      if (liveData.dispatchPoints && liveData.dispatchPoints.length > 0) {
        const dpSync = syncDispatchPointsForUsers(liveData.dispatchPoints, memoryStore.users);
        memoryStore.dispatchPoints = dpSync.updatedDispatchPoints;
        if (dpSync.changedDispatchPoints.length > 0 && isFirebaseConfigured()) {
          dpSync.changedDispatchPoints.forEach((dp) => {
            saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dp.id, dp);
          });
        }
        changed = true;
      }
      if (liveData.skus && liveData.skus.length > 0) {
        memoryStore.skus = liveData.skus;
        changed = true;
      }
      if (liveData.beats && liveData.beats.length > 0) {
        memoryStore.beats = liveData.beats;
        changed = true;
      }
      if (liveData.retailers && liveData.retailers.length > 0) {
        memoryStore.retailers = liveData.retailers;
        changed = true;
      }
      if (liveData.distributors && liveData.distributors.length > 0) {
        memoryStore.distributors = liveData.distributors;
        changed = true;
      }
      if (liveData.orders && liveData.orders.length > 0) {
        memoryStore.orders = liveData.orders;
        changed = true;
      }
      if (liveData.inwardReceipts) {
        memoryStore.inwardReceipts = liveData.inwardReceipts;
        reconcileRemoteInwardReceiptsToPOs(liveData.inwardReceipts);
        changed = true;
      }
      if (liveData.dispatchAllocations) {
        memoryStore.dispatchAllocations = liveData.dispatchAllocations;
        changed = true;
      }
      if (liveData.stockTransfers) {
        memoryStore.stockTransfers = liveData.stockTransfers;
        changed = true;
      }
      if (liveData.stockLedger) {
        memoryStore.stockLedger = liveData.stockLedger;
        changed = true;
      }
      if (liveData.returnableAssetLedger) {
        memoryStore.returnableAssetLedger = liveData.returnableAssetLedger;
        changed = true;
      }
      if (liveData.stockCorrectionRequests) {
        memoryStore.stockCorrectionRequests = liveData.stockCorrectionRequests;
        changed = true;
      }
      if (liveData.invoices && liveData.invoices.length > 0) {
        memoryStore.invoices = liveData.invoices;
        changed = true;
      }
      if (liveData.claims && liveData.claims.length > 0) {
        memoryStore.claims = liveData.claims;
        changed = true;
      }
      if (liveData.payments && liveData.payments.length > 0) {
        memoryStore.payments = liveData.payments;
        changed = true;
      }
      if (liveData.partyLedger || (liveData.payments && liveData.payments.length > 0)) {
        const reconciled = reconcileAndDeduplicatePartyLedgerEntries({
          entries: liveData.partyLedger || memoryStore.partyLedger || [],
          payments: memoryStore.payments,
          users: memoryStore.users,
          distributors: memoryStore.distributors,
          retailers: memoryStore.retailers,
          orders: memoryStore.orders,
          invoices: memoryStore.invoices,
          backfillMissingVerifiedPayments: false,
        });
        memoryStore.partyLedger = reconciled.deduplicatedEntries;
        changed = true;
      }
      if (liveData.cfsMarginLedger) {
        memoryStore.cfsMarginLedger = liveData.cfsMarginLedger;
        changed = true;
      }
      if (liveData.marginPayoutRequests) {
        memoryStore.marginPayoutRequests = liveData.marginPayoutRequests;
        changed = true;
      }
      if (liveData.creditNoteRequests) {
        memoryStore.creditNoteRequests = liveData.creditNoteRequests;
        changed = true;
      }
      if (liveData.salesRepRemittanceLedger) {
        memoryStore.salesRepRemittanceLedger = liveData.salesRepRemittanceLedger;
        changed = true;
      }
      if (liveData.workflowNotifications && liveData.workflowNotifications.length > 0) {
        const remoteIds = new Set(liveData.workflowNotifications.map((n) => n.id));
        const localOnly = (memoryStore.workflowNotifications || []).filter((n) => !remoteIds.has(n.id));
        memoryStore.workflowNotifications = [...liveData.workflowNotifications, ...localOnly]
          .sort((a, b) => new Date(b.timestamp || b.created_at || 0).getTime() - new Date(a.timestamp || a.created_at || 0).getTime())
          .slice(0, 200);
        changed = true;
      }
      if (liveData.users && liveData.users.length > 0) {
        const { users: normalizedLiveUsers } = backfillMissingUserCodes(liveData.users);
        memoryStore.users = normalizedLiveUsers.map((u) => sanitizeUserForClient(u));
        if (memoryStore.dispatchPoints.length > 0) {
          memoryStore.dispatchPoints = syncDispatchPointsForUsers(
            memoryStore.dispatchPoints,
            normalizedLiveUsers
          ).updatedDispatchPoints;
        }
        changed = true;
      }
        if (changed) {
          const validLiveDpIds = new Set(memoryStore.dispatchPoints.map((dp) => dp.id));
          memoryStore.orders = memoryStore.orders.map((ord) => {
            const attributed = reconcileOrderAttribution(
              ord,
              memoryStore.users,
              memoryStore.distributors
            );
            const resolvedDp = resolveOrderPrimaryDispatchPointId(
              attributed,
              memoryStore.companies,
              memoryStore.skus,
              memoryStore.dispatchPoints
            );
            if (resolvedDp !== UNMAPPED_DISPATCH_POINT_ID) {
              return attributed.dispatch_point_id === resolvedDp
                ? attributed
                : { ...attributed, dispatch_point_id: resolvedDp };
            }
            if (!attributed.dispatch_point_id || (validLiveDpIds.size > 0 && !validLiveDpIds.has(attributed.dispatch_point_id))) {
              return { ...attributed, dispatch_point_id: UNMAPPED_DISPATCH_POINT_ID };
            }
            return attributed;
          });
          syncMissingOrderDebitLedgerEntries();
          memoryStore.orders.forEach((ord) => {
            if (isSalesRepOrderDispatchedForRemittance(ord)) {
              recordSalesRepStockPickupDebitIfMissing(ord, {
                actorName: ord.delivered_by || 'Android Dispatcher',
              });
            }
          });
          memoryStore.lastSyncedAt = new Date().toISOString();
          persist();
        }
      });
    }
  } catch (error: any) {
    const isPermission = error?.message?.includes('Missing or insufficient permissions') || error?.code === 'permission-denied';
    memoryStore.firebaseStatus = isPermission ? 'PERMISSION_DENIED' : 'ERROR';
    memoryStore.firebaseErrorMessage = error?.message || 'Failed during Firestore initialization';
    persist();
  }
} else {
  memoryStore.firebaseStatus = 'STANDBY';
  memoryStore.firebaseErrorMessage = null;
  persist();
}
};

// Trigger async initialization
initFirestoreIntegration();

// Unified calculation for retailer/party current outstanding balance across all non-cancelled orders & verified payments
export const calculateRetailerOutstanding = (
  retailer: Retailer,
  allOrders: Order[] = [],
  allInvoices: Invoice[] = [],
  allPayments: Payment[] = []
): number => {
  return calculatePartyLiveOutstanding({
    matchIds: [retailer.id],
    matchNames: [retailer.name],
    fallbackOutstanding: retailer.current_outstanding,
    orders: allOrders,
    invoices: allInvoices,
    payments: allPayments,
  });
};

/**
 * Synchronizes desk ownership (`billing_executive_id` ONLY) across matching
 * User <-> DistributorInstitution records, non-cancelled orders, and dispatchAllocations.
 *
 * STRICT AUDIT IMMUTABILITY: Never mutates historical actor/audit fields
 * (verified_by, verified_by_user_id, approved_by, invoiced_by, created_by_user_id,
 * stockLedger entries, or audit_trail logs).
 */
type SyncPersistenceOutcome = { label: string; ok: boolean; error?: string };

const syncDeskOwnershipForParties = (
  partyIds: string[],
  rawNewBeId: string | null,
  options?: {
    syncUsers?: boolean;
    syncDistributors?: boolean;
    persistUserIds?: Set<string>;
    persistDistIds?: Set<string>;
  }
): Array<Promise<SyncPersistenceOutcome>> => {
  const syncTasks: Array<Promise<SyncPersistenceOutcome>> = [];
  const cleanPartyIds = partyIds.filter((v): v is string => Boolean(v && String(v).trim()));
  if (cleanPartyIds.length === 0) return syncTasks;

  const normalizedBeId = rawNewBeId ? resolveEffectiveBEId(rawNewBeId, memoryStore.users || []) || rawNewBeId : null;
  const partyMatchSet = new Set<string>();
  const upperMatchSet = new Set<string>();
  const addMatchId = (id?: string | null) => {
    if (!id) return;
    const trimmed = String(id).trim();
    if (!trimmed) return;
    partyMatchSet.add(trimmed);
    upperMatchSet.add(trimmed.toUpperCase());
  };
  const matchesPartySet = (id?: string | null): boolean => {
    if (!id) return false;
    const trimmed = String(id).trim();
    return partyMatchSet.has(trimmed) || upperMatchSet.has(trimmed.toUpperCase());
  };

  cleanPartyIds.forEach(addMatchId);

  // Expand match set across linked User <-> DistributorInstitution records
  const linkedUsers = (memoryStore.users || []).filter(
    (u) =>
      matchesPartySet(u.id) ||
      matchesPartySet(u.firestore_doc_id) ||
      matchesPartySet(u.user_code) ||
      matchesPartySet(u.distributor_id)
  );
  linkedUsers.forEach((u) => {
    addMatchId(u.id);
    addMatchId(u.firestore_doc_id);
    addMatchId(u.user_code);
    addMatchId(u.distributor_id);
  });

  const linkedDistributors = (memoryStore.distributors || []).filter(
    (d) => matchesPartySet(d.id) || matchesPartySet(d.code)
  );
  linkedDistributors.forEach((d) => {
    addMatchId(d.id);
    addMatchId(d.code);
  });

  // Also link any DISTRIBUTOR users whose distributor_id matches a linked distributor
  if (linkedDistributors.length > 0) {
    (memoryStore.users || []).forEach((u) => {
      if (u.role === 'DISTRIBUTOR' && u.distributor_id && matchesPartySet(u.distributor_id)) {
        addMatchId(u.id);
        addMatchId(u.firestore_doc_id);
        addMatchId(u.user_code);
      }
    });
  }

  const activeToken = memoryStore.authToken || getSavedSession()?.token || null;

  // 1. Keep matching User records in sync (desk ownership field only)
  if (options?.syncUsers !== false) {
    const updatedUsersForSync: User[] = [];
    memoryStore.users = (memoryStore.users || []).map((u) => {
      const isRaiserRole =
        u.role === 'COMMISSION_AGENT' || u.role === 'SALES_EXECUTIVE' || u.role === 'DISTRIBUTOR';
      if (
        isRaiserRole &&
        (matchesPartySet(u.id) ||
          matchesPartySet(u.firestore_doc_id) ||
          (u.role === 'DISTRIBUTOR' && matchesPartySet(u.distributor_id)))
      ) {
        if ((u.billing_executive_id || null) === normalizedBeId) return u;
        const updatedUser: User = { ...u, billing_executive_id: normalizedBeId };
        if (!options?.persistUserIds || !options.persistUserIds.has(u.id)) {
          updatedUsersForSync.push(updatedUser);
        }
        return updatedUser;
      }
      return u;
    });

    updatedUsersForSync.forEach((updatedUser) => {
      const userTenantId = updatedUser.tenant_id || memoryStore.activeTenantId;
      if (isFirebaseConfigured()) {
        syncTasks.push(
          saveRecordToFirestore(
            COLLECTIONS.USERS,
            updatedUser.firestore_doc_id || updatedUser.id,
            {
              tenant_id: userTenantId,
              billing_executive_id: normalizedBeId,
            }
          ).then((ok) => ({
            label: `Firestore users/${updatedUser.id}`,
            ok,
            error: ok ? undefined : `Failed to update Firestore user ${updatedUser.name || updatedUser.id}.`,
          }))
        );
      }
      if (activeToken) {
        syncTasks.push(
          fetch(`/api/users/${encodeURIComponent(updatedUser.id)}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${activeToken}`,
            },
            body: JSON.stringify({ billing_executive_id: normalizedBeId }),
          })
            .then(async (res) => {
              if (!res.ok) {
                const body = await res.json().catch(() => null);
                const msg = body?.error || `HTTP ${res.status} updating user ${updatedUser.name || updatedUser.id}.`;
                console.warn('[DB SYNC] Failed to sync linked user BE desk:', updatedUser.id, msg);
                return { label: `API users/${updatedUser.id}`, ok: false, error: msg };
              }
              return { label: `API users/${updatedUser.id}`, ok: true };
            })
            .catch((err) => {
              console.warn('[DB SYNC] Failed to sync linked user BE desk:', updatedUser.id, err);
              return {
                label: `API users/${updatedUser.id}`,
                ok: false,
                error: err instanceof Error ? err.message : `Network error updating user ${updatedUser.id}.`,
              };
            })
        );
      }
    });
  }

  // 2. Keep matching DistributorInstitution records in sync (desk ownership field only)
  if (options?.syncDistributors !== false) {
    const updatedDistsForSync: DistributorInstitution[] = [];
    memoryStore.distributors = (memoryStore.distributors || []).map((d) => {
      if (matchesPartySet(d.id) || matchesPartySet(d.code)) {
        if ((d.billing_executive_id || null) === normalizedBeId) return d;
        const updatedDist: DistributorInstitution = { ...d, billing_executive_id: normalizedBeId };
        if (!options?.persistDistIds || !options.persistDistIds.has(d.id)) {
          updatedDistsForSync.push(updatedDist);
        }
        return updatedDist;
      }
      return d;
    });

    updatedDistsForSync.forEach((d) => {
      const distTenantId = d.tenant_id || memoryStore.activeTenantId;
      if (isFirebaseConfigured()) {
        syncTasks.push(
          saveRecordToFirestore(COLLECTIONS.DISTRIBUTORS, d.id, {
            tenant_id: distTenantId,
            billing_executive_id: normalizedBeId,
          }).then((ok) => ({
            label: `Firestore distributors/${d.id}`,
            ok,
            error: ok ? undefined : `Failed to update Firestore distributor ${d.name || d.id}.`,
          }))
        );
      }
      if (activeToken) {
        syncTasks.push(
          fetch(`/api/distributors/${encodeURIComponent(d.id)}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${activeToken}`,
            },
            body: JSON.stringify({ billing_executive_id: normalizedBeId }),
          })
            .then(async (res) => {
              if (!res.ok) {
                const body = await res.json().catch(() => null);
                const msg = body?.error || `HTTP ${res.status} updating distributor ${d.name || d.id}.`;
                console.warn('[DB SYNC] Failed to sync linked distributor BE desk:', d.id, msg);
                return { label: `API distributors/${d.id}`, ok: false, error: msg };
              }
              return { label: `API distributors/${d.id}`, ok: true };
            })
            .catch((err) => {
              console.warn('[DB SYNC] Failed to sync linked distributor BE desk:', d.id, err);
              return {
                label: `API distributors/${d.id}`,
                ok: false,
                error: err instanceof Error ? err.message : `Network error updating distributor ${d.id}.`,
              };
            })
        );
      }
    });
  }

  // 3. Update ONLY `billing_executive_id` on matching non-cancelled orders (audit fields untouched)
  const matchedOrderIds = new Set<string>();
  const changedOrders: Order[] = [];
  memoryStore.orders = (memoryStore.orders || []).map((ord) => {
    if (ord.status === 'CANCELLED') return ord;
    const isMatch =
      matchesPartySet(ord.retailer_id) ||
      matchesPartySet(ord.created_by_user_id) ||
      matchesPartySet(ord.commission_agent_id) ||
      matchesPartySet(ord.cfs_user_id) ||
      matchesPartySet(ord.distributor_id) ||
      matchesPartySet(ord.party_id);
    if (!isMatch) return ord;
    matchedOrderIds.add(ord.id);
    if ((ord.billing_executive_id || null) === normalizedBeId) return ord;
    const nextOrder: Order = { ...ord, billing_executive_id: normalizedBeId };
    changedOrders.push(nextOrder);
    return nextOrder;
  });

  if (isFirebaseConfigured() && changedOrders.length > 0) {
    changedOrders.forEach((ord) => {
      syncTasks.push(
        saveRecordToFirestore(COLLECTIONS.ORDERS, ord.firestore_doc_id || ord.id, {
          tenant_id: ord.tenant_id || memoryStore.activeTenantId,
          billing_executive_id: normalizedBeId,
        }).then((ok) => ({
          label: `Firestore orders/${ord.id}`,
          ok,
          error: ok ? undefined : `Failed to update Firestore order ${ord.order_number || ord.id}.`,
        }))
      );
    });
  }

  // 4. Update ONLY `billing_executive_id` on matching non-cancelled dispatchAllocations
  const changedAllocations: DispatchAllocation[] = [];
  memoryStore.dispatchAllocations = (memoryStore.dispatchAllocations || []).map((alloc) => {
    if (alloc.status === 'CANCELLED') return alloc;
    const isMatch =
      (alloc.order_id && matchedOrderIds.has(alloc.order_id)) ||
      matchesPartySet(alloc.retailer_id) ||
      matchesPartySet(alloc.created_by_user_id) ||
      matchesPartySet(alloc.commission_agent_id);
    if (!isMatch) return alloc;
    if ((alloc.billing_executive_id || null) === normalizedBeId) return alloc;
    const nextAlloc: DispatchAllocation = { ...alloc, billing_executive_id: normalizedBeId };
    changedAllocations.push(nextAlloc);
    return nextAlloc;
  });

  if (isFirebaseConfigured() && changedAllocations.length > 0) {
    changedAllocations.forEach((alloc) => {
      syncTasks.push(
        saveRecordToFirestore(COLLECTIONS.DISPATCH_ALLOCATIONS, alloc.id, {
          tenant_id: alloc.tenant_id || memoryStore.activeTenantId,
          billing_executive_id: normalizedBeId,
        }).then((ok) => ({
          label: `Firestore dispatch_allocations/${alloc.id}`,
          ok,
          error: ok ? undefined : `Failed to update Firestore dispatch allocation ${alloc.id}.`,
        }))
      );
    });
  }

  return syncTasks;
};

const buildAccountSummaryInStore = (user: User, nowIso?: string) => {
  const tId = user.tenant_id || memoryStore.activeTenantId;
  const tenantSettings = memoryStore.tenantSettings?.[tId] || null;
  return computeUserAccountSummary(user, {
    orders: memoryStore.orders || [],
    invoices: memoryStore.invoices || [],
    payments: memoryStore.payments || [],
    distributors: memoryStore.distributors || [],
    cfsMarginLedger: memoryStore.cfsMarginLedger || [],
    salesRepRemittanceLedger: memoryStore.salesRepRemittanceLedger || [],
    tenantSettings,
    allUsers: memoryStore.users || [],
    defaultCreditLimit: tenantSettings?.credit_limit_default ?? DEFAULT_PARTY_CREDIT_LIMIT,
    nowIso,
  });
};

const publishAccountSummaryForUserIds = (
  candidateIds: Array<string | null | undefined>,
  tenantId?: string,
  nowIso?: string
) => {
  const cleanSet = new Set(
    candidateIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  );
  if (cleanSet.size === 0) return;

  const updatedUserIds = new Set<string>();
  const timestamp = nowIso || new Date().toISOString();

  memoryStore.users = (memoryStore.users || []).map((u) => {
    if (tenantId && u.tenant_id !== tenantId) return u;
    if (
      u.role !== 'DISTRIBUTOR' &&
      u.role !== 'COMMISSION_AGENT' &&
      u.role !== 'SALES_EXECUTIVE'
    ) {
      return u;
    }
    const matches =
      cleanSet.has(u.id) ||
      (u.firestore_doc_id && cleanSet.has(u.firestore_doc_id)) ||
      (u.user_code && cleanSet.has(u.user_code)) ||
      (u.distributor_id && cleanSet.has(u.distributor_id));
    if (!matches || updatedUserIds.has(u.id)) return u;
    updatedUserIds.add(u.id);

    const summary = buildAccountSummaryInStore(u, timestamp);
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
    const nextUser: User = {
      ...u,
      ...extraFields,
      account_summary: summary,
    };
    if (isFirebaseConfigured()) {
      publishUserAccountSummaryToFirestore(
        u.firestore_doc_id || u.id,
        summary,
        {
          tenant_id: u.tenant_id || tenantId || memoryStore.activeTenantId,
          ...extraFields,
        }
      );
    }
    return nextUser;
  });
};

// Recalculates live party credit metrics, updates Retailer/Distributor/User docs in memory & Firestore,
// and optionally appends a chronological PartyLedgerEntry to Cloud Firestore `party_ledger`.
const syncPartyCreditAndWriteLedger = (params: {
  tenantId: string;
  partyId?: string | null;
  partyName?: string | null;
  entryType?: PartyLedgerEntryType;
  ledgerId?: string;
  order?: Order | null;
  invoice?: Invoice | null;
  payment?: Payment | null;
  debitAmount?: number;
  creditAmount?: number;
  isCreditNoteDiscount?: boolean;
  creditNoteNumber?: string | null;
  notes?: string;
  actorUserId?: string | null;
  actorName?: string | null;
}): PartyCreditRecord | null => {
  const defaultLimit =
    memoryStore.tenantSettings?.[params.tenantId]?.credit_limit_default ?? DEFAULT_PARTY_CREDIT_LIMIT;

  const tenantRetailers = (memoryStore.retailers || []).filter(
    (r) => r.tenant_id === params.tenantId
  );
  const tenantDistributors = (memoryStore.distributors || []).filter(
    (d) => d.tenant_id === params.tenantId
  );
  const tenantUsers = (memoryStore.users || []).filter(
    (u) => u.tenant_id === params.tenantId
  );
  const tenantOrders = (memoryStore.orders || []).filter(
    (o) => o.tenant_id === params.tenantId
  );
  const tenantInvoices = (memoryStore.invoices || []).filter(
    (i) => i.tenant_id === params.tenantId
  );
  const tenantPayments = (memoryStore.payments || []).filter(
    (p) => p.tenant_id === params.tenantId
  );

  const partyRecords = buildPartyCreditRecords({
    retailers: tenantRetailers,
    distributors: tenantDistributors,
    users: tenantUsers,
    orders: tenantOrders,
    invoices: tenantInvoices,
    payments: tenantPayments,
    defaultCreditLimit: defaultLimit,
  });

  if (params.payment?.payment_purpose === 'SALES_REP_REMITTANCE') {
    return null;
  }

  const targetId =
    params.partyId ||
    params.order?.retailer_id ||
    params.order?.commission_agent_id ||
    params.order?.party_id ||
    params.invoice?.retailer_id ||
    params.invoice?.cfs_user_id ||
    params.payment?.retailer_id;

  if (params.order) {
    const effectiveOrderRole = resolveEffectiveOrderSourceRole(
      params.order,
      tenantUsers,
      tenantDistributors
    );
    if (effectiveOrderRole === 'SALES_EXECUTIVE') {
      const hasRegisteredCreditRetailerOrDist =
        Boolean(
          params.order.retailer_id &&
            (tenantRetailers.some((r) => r.id === params.order!.retailer_id) ||
              tenantDistributors.some((d) => d.id === params.order!.retailer_id))
        );
      if (!hasRegisteredCreditRetailerOrDist) {
        return null;
      }
    }
  }

  let matchedParty = targetId
    ? partyRecords.find((p) => p.matchIds.includes(targetId))
    : undefined;

  if (!matchedParty && params.order) {
    const candidateIds = [
      params.order.commission_agent_id,
      params.order.party_id,
      params.order.created_by_user_id,
    ].filter((v): v is string => Boolean(v));
    const effectiveOrderRole = resolveEffectiveOrderSourceRole(
      params.order,
      tenantUsers,
      tenantDistributors
    );
    if (
      candidateIds.length > 0 &&
      (effectiveOrderRole === 'DISTRIBUTOR' ||
        effectiveOrderRole === 'COMMISSION_AGENT' ||
        params.order.channel === 'DISTRIBUTOR' ||
        params.order.order_source_role === 'DISTRIBUTOR' ||
        params.order.order_source_role === 'COMMISSION_AGENT')
    ) {
      matchedParty = partyRecords.find((p) => candidateIds.some((cid) => p.matchIds.includes(cid)));
    }
  }

  // Payment credits must ALWAYS record an immutable customer ledger entry even if the party has active credit tracking disabled
  let isFallbackPaymentParty = false;
  if (!matchedParty && params.entryType === 'PAYMENT_CREDIT' && targetId) {
    isFallbackPaymentParty = true;
    const matchedDist = tenantDistributors.find((d) => d.id === targetId);
    const matchedRet = tenantRetailers.find((r) => r.id === targetId);
    const matchedUser = tenantUsers.find(
      (u) => u.id === targetId || u.firestore_doc_id === targetId || u.user_code === targetId
    );
    const creditVal = Math.max(0, Number(params.creditAmount) || 0);
    const resolvedName =
      matchedDist?.name ||
      matchedRet?.name ||
      matchedUser?.name ||
      params.partyName ||
      'Customer Account';
    matchedParty = {
      id: matchedDist?.id || matchedRet?.id || matchedUser?.id || targetId,
      partyKind: matchedDist ? 'DISTRIBUTOR_INSTITUTION' : matchedRet ? 'RETAILER' : 'USER',
      category: matchedDist ? 'DISTRIBUTOR' : matchedRet ? 'RETAILER' : matchedUser?.role === 'COMMISSION_AGENT' ? 'CFS' : 'DISTRIBUTOR',
      categoryLabel: matchedDist ? 'Distributor' : matchedRet ? 'Retailer' : 'CFS',
      name: resolvedName,
      code: matchedUser?.user_code || matchedDist?.code || matchedRet?.code || targetId,
      routeOrLocation: 'Account Ledger',
      role: matchedUser?.role,
      credit_limit: 0,
      current_outstanding: -creditVal,
      utilized_credit: -creditVal,
      total_liability: -creditVal,
      available_credit: 0,
      remaining_credit: 0,
      over_limit_amount: 0,
      fund_shortage: 0,
      non_cancelled_orders_total: 0,
      verified_payments_total: creditVal,
      credit_note_discounts_total: 0,
      is_credit_blocked: false,
      matchIds: Array.from(
        new Set(
          [
            targetId,
            matchedDist?.id,
            matchedRet?.id,
            matchedUser?.id,
            matchedUser?.firestore_doc_id,
            matchedUser?.user_code,
          ].filter((v): v is string => Boolean(v))
        )
      ),
      matchNames: [resolvedName.toLowerCase()],
    };
  }

  if (!matchedParty) return null;
  if (!isFallbackPaymentParty && matchedParty.partyKind === 'USER' && !isCreditTrackedUserRole(matchedParty.role)) {
    return null;
  }

  // Sync computed totals & canonical account_summary onto matching Retailer / Distributor / Credit-Tracked User documents
  if (!isFallbackPaymentParty) {
    const matchIdSet = new Set(matchedParty.matchIds);

    memoryStore.retailers = (memoryStore.retailers || []).map((r) => {
      if (r.tenant_id === params.tenantId && matchIdSet.has(r.id)) {
        const updatedRet: Retailer = {
          ...r,
          current_outstanding: matchedParty!.total_liability,
          utilized_credit: matchedParty!.utilized_credit,
          available_credit: matchedParty!.available_credit,
          remaining_credit: matchedParty!.remaining_credit,
          fund_shortage: matchedParty!.fund_shortage,
        };
        if (isFirebaseConfigured()) {
          saveRecordToFirestore(COLLECTIONS.RETAILERS, r.id, updatedRet);
        }
        return updatedRet;
      }
      return r;
    });

    memoryStore.distributors = (memoryStore.distributors || []).map((d) => {
      if (d.tenant_id === params.tenantId && matchIdSet.has(d.id)) {
        const updatedDist: DistributorInstitution = {
          ...d,
          current_outstanding: matchedParty!.total_liability,
          utilized_credit: matchedParty!.utilized_credit,
          available_credit: matchedParty!.available_credit,
          remaining_credit: matchedParty!.remaining_credit,
          fund_shortage: matchedParty!.fund_shortage,
          updated_at: new Date().toISOString(),
        };
        if (isFirebaseConfigured()) {
          saveRecordToFirestore(COLLECTIONS.DISTRIBUTORS, d.id, updatedDist);
        }
        return updatedDist;
      }
      return d;
    });

    const nowIso = new Date().toISOString();
    memoryStore.users = (memoryStore.users || []).map((u) => {
      if (
        u.tenant_id === params.tenantId &&
        (matchIdSet.has(u.id) ||
          (u.firestore_doc_id && matchIdSet.has(u.firestore_doc_id)) ||
          (u.distributor_id && matchIdSet.has(u.distributor_id)))
      ) {
        const accountSummary = buildAccountSummaryInStore(
          {
            ...u,
            current_outstanding: matchedParty!.total_liability,
          },
          nowIso
        );
        const updatedUser: User = {
          ...u,
          current_outstanding: matchedParty!.total_liability,
          utilized_credit: matchedParty!.utilized_credit,
          available_credit: matchedParty!.available_credit,
          remaining_credit: matchedParty!.remaining_credit,
          fund_shortage: matchedParty!.fund_shortage,
          account_summary: accountSummary,
        };
        if (isFirebaseConfigured()) {
          publishUserAccountSummaryToFirestore(
            updatedUser.firestore_doc_id || updatedUser.id,
            accountSummary,
            {
              tenant_id: updatedUser.tenant_id || params.tenantId || memoryStore.activeTenantId,
              current_outstanding: updatedUser.current_outstanding,
              utilized_credit: updatedUser.utilized_credit,
              available_credit: updatedUser.available_credit,
              remaining_credit: updatedUser.remaining_credit,
              fund_shortage: updatedUser.fund_shortage,
            }
          );
        }
        return updatedUser;
      }
      return u;
    });
  } else {
    publishAccountSummaryForUserIds(matchedParty.matchIds, params.tenantId);
  }

  // If the order had a separate CFS (commission_agent_id) not in matchedParty, keep their account_summary synced too
  if (params.order?.commission_agent_id && !matchedParty.matchIds.includes(params.order.commission_agent_id)) {
    publishAccountSummaryForUserIds([params.order.commission_agent_id], params.tenantId);
  }

  // Append chronological audit entry to party_ledger when an explicit event occurred
  const debit = Math.max(0, Number(params.debitAmount) || 0);
  const credit = Math.max(0, Number(params.creditAmount) || 0);
  if (
    params.entryType &&
    (debit > 0 || credit > 0 || params.entryType === 'ORDER_CANCELLATION_REVERSAL')
  ) {
    const normalizeOrderRef = (val?: string | null) => String(val || '').replace(/^#/, '').trim();
    const targetOrdId = params.order?.id || '';
    const targetOrdNum = params.order?.order_number || '';
    const cleanOrdId = normalizeOrderRef(targetOrdId);
    const cleanOrdNum = normalizeOrderRef(targetOrdNum);

    const deterministicOrderDebitId =
      params.entryType === 'ORDER_DEBIT' && targetOrdId
        ? `pl_ord_debit_${targetOrdId}`
        : null;
    const deterministicPaymentCreditId =
      params.entryType === 'PAYMENT_CREDIT' && params.payment?.id
        ? `pl_pay_${params.payment.id}`
        : null;
    const resolvedLedgerId =
      params.ledgerId || deterministicOrderDebitId || deterministicPaymentCreditId || null;

    const duplicateOrderDebit = deterministicOrderDebitId
      ? (memoryStore.partyLedger || []).some((e) => {
          const eType = String(e.entry_type || '').toUpperCase();
          if (e.id === deterministicOrderDebitId) return true;
          if (cleanOrdNum && e.id === `led_ord_${cleanOrdNum}`) return true;
          if (eType !== 'ORDER_DEBIT' && eType !== 'DEBIT') return false;
          const eOrdId = normalizeOrderRef(e.order_id);
          const eOrdNum = normalizeOrderRef(e.order_number);
          return (
            (targetOrdId && e.order_id === targetOrdId) ||
            (cleanOrdId && eOrdId === cleanOrdId) ||
            (cleanOrdNum && (eOrdNum === cleanOrdNum || eOrdId === cleanOrdNum))
          );
        })
      : false;

    const canonicalIdentity = resolveCanonicalPartyIdentityForLedger({
      rawPartyId: targetId || matchedParty.id,
      users: tenantUsers,
      distributors: tenantDistributors,
      retailers: tenantRetailers,
      fallbackName: matchedParty.name,
      fallbackKind: matchedParty.partyKind,
      existingUserCode: matchedParty.code,
      tenantId: params.tenantId,
    });
    const canonicalPartyId = canonicalIdentity.partyId || matchedParty.id;
    const canonicalUserCode = canonicalIdentity.userCode ?? matchedParty.code ?? null;
    const resolvedPayNum = params.payment?.payment_number || null;

    const existingDuplicatePaymentDocs =
      params.entryType === 'PAYMENT_CREDIT' && params.payment?.id
        ? (memoryStore.partyLedger || []).filter((e) => {
            const eType = String(e.entry_type || '').toUpperCase();
            if (e.id === deterministicPaymentCreditId) return true;
            if (eType !== 'PAYMENT_CREDIT' && eType !== 'CREDIT') return false;
            return Boolean(
              (e.payment_id && e.payment_id === params.payment!.id) ||
                (resolvedPayNum &&
                  e.payment_number &&
                  String(e.payment_number).trim().toUpperCase() === String(resolvedPayNum).trim().toUpperCase())
            );
          })
        : [];

    const existingCanonicalPaymentDoc = deterministicPaymentCreditId
      ? existingDuplicatePaymentDocs.find((e) => e.id === deterministicPaymentCreditId)
      : undefined;

    const duplicatePaymentNeedsCleanupOrBackfill =
      params.entryType === 'PAYMENT_CREDIT' &&
      Boolean(deterministicPaymentCreditId) &&
      (existingDuplicatePaymentDocs.some((e) => e.id !== deterministicPaymentCreditId) ||
        (existingCanonicalPaymentDoc &&
          ((resolvedPayNum && existingCanonicalPaymentDoc.payment_number !== resolvedPayNum) ||
            existingCanonicalPaymentDoc.party_id !== canonicalPartyId ||
            (canonicalUserCode && existingCanonicalPaymentDoc.user_code !== canonicalUserCode))));

    const duplicatePaymentCredit =
      params.entryType === 'PAYMENT_CREDIT' && params.payment?.id
        ? existingDuplicatePaymentDocs.length > 0 && !duplicatePaymentNeedsCleanupOrBackfill
        : false;

    const duplicateExplicitId =
      resolvedLedgerId && !deterministicOrderDebitId && !deterministicPaymentCreditId
        ? (memoryStore.partyLedger || []).some((e) => e.id === resolvedLedgerId)
        : false;

    if (!duplicateOrderDebit && !duplicatePaymentCredit && !duplicateExplicitId) {
      const ledgerEntry: PartyLedgerEntry = {
        ...(existingCanonicalPaymentDoc || {}),
        id:
          resolvedLedgerId ||
          `pl_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        tenant_id: params.tenantId,
        party_id: canonicalPartyId,
        user_code: canonicalUserCode,
        party_kind: canonicalIdentity.partyKind || matchedParty.partyKind,
        party_name: canonicalIdentity.partyName || matchedParty.name,
        entry_type: params.entryType,
        order_id: params.order?.id || null,
        order_number: params.order?.order_number || null,
        invoice_id: params.invoice?.id || null,
        invoice_number: params.invoice?.invoice_number || null,
        payment_id: params.payment?.id || null,
        payment_number: resolvedPayNum,
        debit_amount: Math.round(debit * 100) / 100,
        credit_amount: Math.round(credit * 100) / 100,
        balance_after: matchedParty.total_liability,
        credit_limit_snapshot: matchedParty.credit_limit,
        remaining_credit_after: matchedParty.remaining_credit,
        fund_shortage_after: matchedParty.fund_shortage,
        is_credit_note_discount: Boolean(params.isCreditNoteDiscount),
        credit_note_number: params.isCreditNoteDiscount ? params.creditNoteNumber || null : null,
        notes: params.notes || existingCanonicalPaymentDoc?.notes || '',
        created_by_user_id: params.actorUserId || existingCanonicalPaymentDoc?.created_by_user_id || null,
        created_by_name: params.actorName || existingCanonicalPaymentDoc?.created_by_name || null,
        created_at: existingCanonicalPaymentDoc?.created_at || new Date().toISOString(),
      };

      const staleIdsToRemove = new Set(
        existingDuplicatePaymentDocs.filter((e) => e.id !== ledgerEntry.id).map((e) => e.id)
      );
      staleIdsToRemove.add(ledgerEntry.id);

      memoryStore.partyLedger = [
        ledgerEntry,
        ...(memoryStore.partyLedger || []).filter((e) => !staleIdsToRemove.has(e.id)),
      ];

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.PARTY_LEDGER, ledgerEntry.id, ledgerEntry);
        existingDuplicatePaymentDocs
          .filter((e) => e.id !== ledgerEntry.id)
          .forEach((dup) => {
            deleteRecordFromFirestore(COLLECTIONS.PARTY_LEDGER, dup.id);
          });
      }
    }
  }

  return matchedParty;
};

const attemptedOrderDebitBackfillIds = new Set<string>();

const resolvePartyDisplayNameInStore = (partyId?: string | null, fallbackName?: string | null): string => {
  const trimmed = typeof fallbackName === 'string' ? fallbackName.trim() : '';
  if (trimmed) return trimmed;
  if (!partyId) return '';
  const u = (memoryStore.users || []).find((x) => x.id === partyId || x.firestore_doc_id === partyId);
  if (u?.name?.trim()) return u.name.trim();
  const d = (memoryStore.distributors || []).find((x) => x.id === partyId);
  if (d?.name?.trim()) return d.name.trim();
  const r = (memoryStore.retailers || []).find((x) => x.id === partyId);
  if (r?.name?.trim()) return r.name.trim();
  return '';
};

const syncCreditNoteRequestToServer = async (
  request: CreditNoteRequest,
  invoice?: Invoice
): Promise<{ success: boolean; error?: string; request?: CreditNoteRequest; invoice?: Invoice }> => {
  const token = memoryStore.authToken || getSavedSession()?.token || null;
  if (!token || typeof window === 'undefined') {
    return { success: false, error: 'Authentication required. Please sign in again.' };
  }
  try {
    const resp = await fetch('/api/credit-note-requests', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ request, invoice }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || data?.success === false) {
      return {
        success: false,
        error: data?.error || `Failed to save Credit Note request (HTTP ${resp.status}).`,
      };
    }
    return {
      success: true,
      request: data?.request,
      invoice: data?.invoice,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Network error saving Credit Note request.',
    };
  }
};

const getInvoiceNetTotalForStore = (inv: Invoice): number => {
  if (inv.gross_amount !== undefined) {
    return Math.max(0, Number(inv.total_amount) || 0);
  }
  const cn = inv.is_credit_note_discount ? Number(inv.credit_note_discount_amount) || 0 : 0;
  return Math.max(0, (Number(inv.total_amount) || 0) - cn);
};

const applyVerifiedPaymentToInvoices = (
  payment: Payment,
  explicitAllocations?: PaymentAllocation[]
): PaymentAllocation[] => {
  if (!payment || payment.payment_purpose === 'SALES_REP_REMITTANCE' || payment.status !== 'VERIFIED') {
    return payment?.allocations || [];
  }
  const paymentAmount = Math.max(
    0,
    Math.round((Number(payment.verified_amount ?? payment.amount) || 0) * 100) / 100
  );
  if (paymentAmount <= 0) return payment.allocations || [];

  const tenantId = payment.tenant_id || memoryStore.activeTenantId;
  const tenantOrders = (memoryStore.orders || []).filter((o) => !o.tenant_id || o.tenant_id === tenantId);
  const ordersById = new Map<string, Order>();
  tenantOrders.forEach((o) => ordersById.set(o.id, o));

  const partyRecords = buildPartyCreditRecords({
    retailers: (memoryStore.retailers || []).filter((r) => !r.tenant_id || r.tenant_id === tenantId),
    distributors: (memoryStore.distributors || []).filter((d) => !d.tenant_id || d.tenant_id === tenantId),
    users: (memoryStore.users || []).filter((u) => !u.tenant_id || u.tenant_id === tenantId),
    orders: tenantOrders,
    invoices: (memoryStore.invoices || []).filter((i) => !i.tenant_id || i.tenant_id === tenantId),
    payments: (memoryStore.payments || []).filter((p) => !p.tenant_id || p.tenant_id === tenantId),
    defaultCreditLimit: memoryStore.tenantSettings?.[tenantId]?.credit_limit_default ?? DEFAULT_PARTY_CREDIT_LIMIT,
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

  const allocateToInvoice = (inv: Invoice, requestedAmount: number) => {
    if (remainingBudget <= 0 || requestedAmount <= 0) return;
    if (inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL') return;
    const netTotal = getInvoiceNetTotalForStore(inv);
    const alreadyAdded = deltaByInvoiceId.get(inv.id) || 0;
    const currentPaid = (Number(inv.paid_amount) || 0) + alreadyAdded;
    const invDue = Math.max(0, Math.round((netTotal - currentPaid) * 100) / 100);
    if (invDue <= 0.005) return;
    const applied = Math.round(Math.min(remainingBudget, invDue, requestedAmount) * 100) / 100;
    if (applied <= 0) return;
    deltaByInvoiceId.set(inv.id, Math.round((alreadyAdded + applied) * 100) / 100);
    remainingBudget = Math.max(0, Math.round((remainingBudget - applied) * 100) / 100);
    const existingEntry = finalAllocations.find((a) => a.invoice_id === inv.id);
    if (existingEntry) {
      existingEntry.amount = Math.round((existingEntry.amount + applied) * 100) / 100;
    } else {
      finalAllocations.push({
        invoice_id: inv.id,
        invoice_number: inv.invoice_number,
        amount: applied,
      });
    }
  };

  if (Array.isArray(explicitAllocations) && explicitAllocations.length > 0) {
    for (const alloc of explicitAllocations) {
      const inv = (memoryStore.invoices || []).find((i) => i.id === alloc.invoice_id);
      if (!inv) continue;
      allocateToInvoice(inv, Math.max(0, Number(alloc.amount) || 0));
    }
  } else {
    if (payment.matched_invoice_id) {
      const matchedInv = (memoryStore.invoices || []).find((i) => i.id === payment.matched_invoice_id);
      if (matchedInv) {
        allocateToInvoice(matchedInv, remainingBudget);
      }
    }

    if (remainingBudget > 0 && matchIdSet.size > 0) {
      const openPartyInvoices = (memoryStore.invoices || [])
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
          const netTotal = getInvoiceNetTotalForStore(inv);
          const alreadyAdded = deltaByInvoiceId.get(inv.id) || 0;
          return netTotal - ((Number(inv.paid_amount) || 0) + alreadyAdded) > 0.005;
        })
        .sort((a, b) => (a.invoice_date || '').localeCompare(b.invoice_date || '') || a.id.localeCompare(b.id));

      for (const inv of openPartyInvoices) {
        if (remainingBudget <= 0) break;
        allocateToInvoice(inv, remainingBudget);
      }
    }
  }

  if (deltaByInvoiceId.size > 0) {
    const affectedCfsIds = new Set<string>();
    memoryStore.invoices = (memoryStore.invoices || []).map((inv) => {
      const added = deltaByInvoiceId.get(inv.id);
      if (!added) return inv;
      const netTotal = getInvoiceNetTotalForStore(inv);
      const newPaid = Math.min(netTotal, Math.round(((Number(inv.paid_amount) || 0) + added) * 100) / 100);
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
      if (nextCfsUserId) affectedCfsIds.add(nextCfsUserId);
      const updatedInv: Invoice = {
        ...inv,
        retailer_id: nextRetailerId,
        cfs_user_id: nextCfsUserId,
        paid_amount: newPaid,
        status: newStatus,
      };
      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.INVOICES, inv.id, updatedInv);
      }
      return updatedInv;
    });
    syncCfsMarginLedgerAndPersist();
    publishAccountSummaryForUserIds(
      [payment.retailer_id, matchedParty?.id, ...Array.from(affectedCfsIds)],
      tenantId
    );
  }

  return finalAllocations;
};

const syncCfsMarginLedgerAndPersist = (nowIso?: string) => {
  const { nextEntries, changedEntries } = syncCfsMarginLedgerWithInvoices({
    entries: memoryStore.cfsMarginLedger || [],
    invoices: memoryStore.invoices || [],
    users: memoryStore.users || [],
    nowIso,
  });
  const staleDocIds: string[] = [];
  const canonicalizedEntries = nextEntries.map((entry) => {
    if (entry.entry_type === 'ORDER_MARGIN_ACCRUED' && entry.invoice_id) {
      const canonicalId = getCanonicalCfsMarginAccrualId(entry.invoice_id);
      if (entry.id !== canonicalId) {
        staleDocIds.push(entry.id);
        return { ...entry, id: canonicalId };
      }
    }
    return entry;
  });

  if (changedEntries.length > 0 || staleDocIds.length > 0) {
    memoryStore.cfsMarginLedger = deduplicateCfsMarginLedger(canonicalizedEntries);
    if (isFirebaseConfigured()) {
      const staleSet = new Set(staleDocIds);
      staleSet.forEach((dupId) => {
        deleteRecordFromFirestore(COLLECTIONS.CFS_MARGIN_LEDGER, dupId);
      });
      changedEntries.forEach((entry) => {
        const canonicalId =
          entry.entry_type === 'ORDER_MARGIN_ACCRUED' && entry.invoice_id
            ? getCanonicalCfsMarginAccrualId(entry.invoice_id)
            : entry.id;
        saveRecordToFirestore(COLLECTIONS.CFS_MARGIN_LEDGER, canonicalId, {
          ...entry,
          id: canonicalId,
        });
      });
    }
    const affectedCfsUserIds = Array.from(
      new Set(changedEntries.map((e) => e.cfs_user_id).filter(Boolean))
    );
    publishAccountSummaryForUserIds(affectedCfsUserIds, undefined, nowIso);
  }
};

const reconcileUnallocatedVerifiedPaymentsInStore = () => {
  const activeTenantId = memoryStore.activeTenantId || 'tenant_ms_enterprises';
  const defaultLimit = memoryStore.tenantSettings?.[activeTenantId]?.credit_limit_default ?? DEFAULT_PARTY_CREDIT_LIMIT;
  const reconciled = reconcileUnallocatedVerifiedPayments({
    payments: memoryStore.payments || [],
    invoices: memoryStore.invoices || [],
    orders: memoryStore.orders || [],
    users: memoryStore.users || [],
    distributors: memoryStore.distributors || [],
    retailers: memoryStore.retailers || [],
    defaultCreditLimit: defaultLimit,
  });

  if (reconciled.changedPayments.length === 0 && reconciled.changedInvoices.length === 0) {
    return;
  }

  memoryStore.payments = reconciled.payments;
  memoryStore.invoices = reconciled.invoices;

  if (isFirebaseConfigured()) {
    reconciled.changedInvoices.forEach((inv) => {
      saveRecordToFirestore(COLLECTIONS.INVOICES, inv.id, inv);
    });
    reconciled.changedPayments.forEach((pay) => {
      saveRecordToFirestore(COLLECTIONS.PAYMENTS, pay.id, pay);
    });
  }

  syncCfsMarginLedgerAndPersist();
  publishAccountSummaryForUserIds(reconciled.affectedPartyUserIds);
};

// Ensures every credit-tracked Distributor / CFS order (including mobile-originated orders)
// has an idempotent initial ORDER_DEBIT entry in `party_ledger`. Never runs for SALES_EXECUTIVE.
const syncMissingOrderDebitLedgerEntries = () => {
  const orders = memoryStore.orders || [];
  const existingLedger = memoryStore.partyLedger || [];
  const users = memoryStore.users || [];
  const distributors = memoryStore.distributors || [];
  const retailers = memoryStore.retailers || [];

  const normalizeOrdRef = (val?: string | null) => String(val || '').replace(/^#/, '').trim();
  const ordersWithDebit = new Set<string>();
  const ordersWithAmend = new Set<string>();
  existingLedger.forEach((e) => {
    const entryType = String(e.entry_type || '').toUpperCase();
    const isDebit = entryType === 'ORDER_DEBIT' || entryType === 'DEBIT';
    if (isDebit) {
      if (e.id) ordersWithDebit.add(e.id);
      if (e.order_id) {
        ordersWithDebit.add(e.order_id);
        ordersWithDebit.add(normalizeOrdRef(e.order_id));
      }
      if (e.order_number) {
        ordersWithDebit.add(e.order_number);
        ordersWithDebit.add(normalizeOrdRef(e.order_number));
      }
    }
    if (entryType === 'ORDER_AMEND_ADJUSTMENT' && e.order_id) {
      ordersWithAmend.add(e.order_id);
    }
  });

  let createdAny = false;
  orders.forEach((ord) => {
    if (!ord.id || ord.status === 'CANCELLED') return;
    const cleanOrdId = normalizeOrdRef(ord.id);
    const cleanOrdNum = normalizeOrdRef(ord.order_number);
    if (
      ordersWithDebit.has(ord.id) ||
      (cleanOrdId && ordersWithDebit.has(cleanOrdId)) ||
      (ord.order_number && ordersWithDebit.has(ord.order_number)) ||
      (cleanOrdNum && ordersWithDebit.has(cleanOrdNum)) ||
      (cleanOrdNum && ordersWithDebit.has(`led_ord_${cleanOrdNum}`)) ||
      ordersWithDebit.has(`pl_ord_debit_${ord.id}`) ||
      attemptedOrderDebitBackfillIds.has(ord.id)
    ) {
      ordersWithDebit.add(ord.id);
      return;
    }

    const tenantId = ord.tenant_id || memoryStore.activeTenantId;
    const tenantUsers = users.filter((u) => u.tenant_id === tenantId);
    const tenantDists = distributors.filter((d) => d.tenant_id === tenantId);
    const tenantRets = retailers.filter((r) => r.tenant_id === tenantId);

    const effectiveRole = resolveEffectiveOrderSourceRole(ord, tenantUsers, tenantDists);
    if (effectiveRole === 'SALES_EXECUTIVE') {
      attemptedOrderDebitBackfillIds.add(ord.id);
      return;
    }

    const isEligible =
      effectiveRole === 'DISTRIBUTOR' ||
      effectiveRole === 'COMMISSION_AGENT' ||
      Boolean(
        ord.retailer_id &&
          (tenantRets.some((r) => r.id === ord.retailer_id) ||
            tenantDists.some((d) => d.id === ord.retailer_id))
      );

    if (!isEligible) {
      attemptedOrderDebitBackfillIds.add(ord.id);
      return;
    }

    const debitAmt = Math.max(
      0,
      Number(
        ordersWithAmend.has(ord.id)
          ? ord.original_total_amount ?? ord.total_amount
          : ord.total_amount
      ) || 0
    );
    if (debitAmt <= 0) {
      attemptedOrderDebitBackfillIds.add(ord.id);
      return;
    }

    attemptedOrderDebitBackfillIds.add(ord.id);
    const matched = syncPartyCreditAndWriteLedger({
      tenantId,
      partyId: ord.retailer_id || ord.created_by_user_id || ord.commission_agent_id,
      partyName: ord.retailer_name_raw,
      entryType: 'ORDER_DEBIT',
      order: ord,
      debitAmount: debitAmt,
      creditAmount: 0,
      notes: `Order #${ord.order_number} debit (${effectiveRole})`,
      actorUserId: ord.created_by_user_id || null,
      actorName: ord.order_raiser_name || effectiveRole,
    });
    if (matched) {
      createdAny = true;
      ordersWithDebit.add(ord.id);
    }
  });

  if (createdAny) {
    persist();
  }
};

const recordCrateMovementInternal = (params: {
  partyType?: CratePartyType;
  partyId: string;
  dispatchPointId: string;
  movementType: AssetMovementType;
  quantity?: number;
  adjustedBalance?: number;
  returnToDepotCrates?: number;
  referenceDoc?: string;
  vehicleNumber?: string;
  notes?: string;
  linkedOrderId?: string | null;
  linkedOrderNumber?: string | null;
  movementKey?: string;
  actorUserId?: string;
  actorName?: string;
  nowIso?: string;
  skipIfLedgerExists?: boolean;
}): {
  success: boolean;
  message: string;
  newPartyBalance?: number;
  newDepotAvailableCrates?: number;
  ledgerEntry?: ReturnableAssetLedgerEntry;
} => {
  const now = params.nowIso || new Date().toISOString();
  const qty = Math.max(0, Math.round(Number(params.quantity) || 0));
  const returnToDepot = Math.max(0, Math.round(Number(params.returnToDepotCrates) || 0));
  const adjustedBalance = Math.max(0, Math.round(Number(params.adjustedBalance ?? 0) || 0));

  if ((params.movementType === 'ISSUED' || params.movementType === 'RETURNED') && qty <= 0) {
    return { success: false, message: 'Crate movement quantity must be at least 1 crate.' };
  }

  if (params.movementType === 'AUDIT_ADJUSTMENT') {
    const hasReasonOrRef = Boolean((params.referenceDoc || '').trim() || (params.notes || '').trim());
    if (!hasReasonOrRef) {
      return {
        success: false,
        message: 'Sheet reference or settlement reason is required for Audit Adjustment / Close Balance.',
      };
    }
  }

  const resolvedHolder = resolveCrateParty({
    partyType: params.partyType,
    partyId: params.partyId,
    retailers: memoryStore.retailers || [],
    users: memoryStore.users || [],
    distributors: memoryStore.distributors || [],
  });
  if (!resolvedHolder) {
    return { success: false, message: 'Selected party was not found.' };
  }

  const targetDp = (memoryStore.dispatchPoints || []).find(
    (dp) => dp.id === params.dispatchPointId
  );
  const requiresDp =
    params.movementType === 'ISSUED' ||
    params.movementType === 'RETURNED' ||
    returnToDepot > 0;
  if (requiresDp && !targetDp) {
    return { success: false, message: 'Please select a valid Dispatch Point.' };
  }

  const currentUserObj = memoryStore.users.find((u) => u.id === memoryStore.currentUserId);
  const actorUserId = params.actorUserId || memoryStore.currentUserId;
  if (!actorUserId) {
    return { success: false, message: 'Authentication required: Please sign in before recording crate movements.' };
  }
  const actorName = params.actorName || currentUserObj?.name || 'Billing / Dispatcher';

  let holderId = '';
  let holderName = '';
  let holderType = resolvedHolder.holderType;
  let currentBal = 0;
  let tenantId = memoryStore.activeTenantId || 'tenant_ms_enterprises';

  if (resolvedHolder.kind === 'RETAILER') {
    holderId = resolvedHolder.retailer.id;
    holderName = resolvedHolder.retailer.name;
    currentBal = resolvedHolder.retailer.crate_custody_balance || 0;
    tenantId = resolvedHolder.retailer.tenant_id || tenantId;
  } else if (resolvedHolder.kind === 'USER') {
    holderId = resolvedHolder.user.id;
    holderName = resolvedHolder.user.name;
    currentBal =
      resolvedHolder.user.crate_custody_balance !== undefined
        ? resolvedHolder.user.crate_custody_balance
        : resolvedHolder.linkedDistributor?.crate_custody_balance || 0;
    tenantId = resolvedHolder.user.tenant_id || tenantId;
  } else {
    holderId = resolvedHolder.distributor.id;
    holderName = resolvedHolder.distributor.name;
    currentBal = resolvedHolder.distributor.crate_custody_balance || 0;
    tenantId = resolvedHolder.distributor.tenant_id || tenantId;
  }

  const movementKey =
    (params.movementKey || '').trim() ||
    `${holderId}_${targetDp?.id || 'global'}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  const result = buildCrateMovementResult({
    tenantId,
    holderType,
    holderId,
    holderName,
    currentBalance: currentBal,
    movementType: params.movementType,
    quantity: qty,
    adjustedBalance,
    returnToDepotCrates: returnToDepot,
    dispatchPointId: targetDp?.id || null,
    dispatchPointCode: targetDp?.code || targetDp?.name || null,
    linkedOrderId: params.linkedOrderId ?? null,
    linkedOrderNumber: params.linkedOrderNumber ?? null,
    movementKey,
    actorUserId,
    actorName,
    nowIso: now,
    referenceDoc: params.referenceDoc,
    vehicleNumber: params.vehicleNumber,
    notes: params.notes,
  });

  if (
    params.skipIfLedgerExists &&
    (memoryStore.returnableAssetLedger || []).some((e) => e.id === result.ledgerEntry.id)
  ) {
    return {
      success: true,
      message: 'Crate movement already synchronized.',
      newPartyBalance: currentBal,
      newDepotAvailableCrates: targetDp?.available_crates,
      ledgerEntry: result.ledgerEntry,
    };
  }

  let updatedDp: DispatchPoint | null = null;
  if (targetDp && result.dispatchPointAvailableDelta !== 0) {
    const dpRes = applyDispatchPointCrateDelta(targetDp, result.dispatchPointAvailableDelta);
    updatedDp = dpRes.updatedDispatchPoint;
    memoryStore.dispatchPoints = (memoryStore.dispatchPoints || []).map((dp) =>
      dp.id === updatedDp!.id ? updatedDp! : dp
    );
  }

  const isIssueDateUpdate =
    params.movementType === 'ISSUED' ||
    (params.movementType === 'AUDIT_ADJUSTMENT' && result.newPartyBalance > currentBal);
  const isReturnDateUpdate =
    params.movementType === 'RETURNED' ||
    (params.movementType === 'AUDIT_ADJUSTMENT' &&
      (returnToDepot > 0 || result.newPartyBalance <= currentBal));

  if (resolvedHolder.kind === 'RETAILER') {
    const targetRetailer = resolvedHolder.retailer;
    const updatedRetailer: Retailer = {
      ...targetRetailer,
      crate_custody_balance: result.newPartyBalance,
      last_crate_issue_date: isIssueDateUpdate ? now : targetRetailer.last_crate_issue_date ?? null,
      last_crate_return_date: isReturnDateUpdate ? now : targetRetailer.last_crate_return_date ?? null,
    };
    memoryStore.retailers = (memoryStore.retailers || []).map((r) =>
      r.id === targetRetailer.id ? updatedRetailer : r
    );
    if (isFirebaseConfigured()) {
      saveRecordToFirestore(COLLECTIONS.RETAILERS, updatedRetailer.id, updatedRetailer);
    }
  } else if (resolvedHolder.kind === 'USER') {
    const targetUser = resolvedHolder.user;
    const nextIssueDate = isIssueDateUpdate ? now : targetUser.last_crate_issue_date ?? null;
    const nextReturnDate = isReturnDateUpdate ? now : targetUser.last_crate_return_date ?? null;
    const baseSummary = buildAccountSummaryInStore(
      { ...targetUser, crate_custody_balance: result.newPartyBalance },
      now
    );
    const updatedUser: User = {
      ...targetUser,
      crate_custody_balance: result.newPartyBalance,
      last_crate_issue_date: nextIssueDate,
      last_crate_return_date: nextReturnDate,
      account_summary: {
        ...baseSummary,
        crate_custody_balance: result.newPartyBalance,
      },
    };
    memoryStore.users = (memoryStore.users || []).map((u) =>
      u.id === targetUser.id ? updatedUser : u
    );

    let updatedLinkedDistributor: DistributorInstitution | null = null;
    if (resolvedHolder.linkedDistributor) {
      const linked = resolvedHolder.linkedDistributor;
      updatedLinkedDistributor = {
        ...linked,
        crate_custody_balance: result.newPartyBalance,
        last_crate_issue_date: nextIssueDate,
        last_crate_return_date: nextReturnDate,
      };
      memoryStore.distributors = (memoryStore.distributors || []).map((d) =>
        d.id === linked.id ? updatedLinkedDistributor! : d
      );
    }

    if (isFirebaseConfigured()) {
      saveRecordToFirestore(
        COLLECTIONS.USERS,
        updatedUser.firestore_doc_id || updatedUser.id,
        updatedUser
      );
      if (updatedLinkedDistributor) {
        saveRecordToFirestore(
          COLLECTIONS.DISTRIBUTORS,
          updatedLinkedDistributor.id,
          updatedLinkedDistributor
        );
      }
    }
  } else {
    const targetDist = resolvedHolder.distributor;
    const updatedDist: DistributorInstitution = {
      ...targetDist,
      crate_custody_balance: result.newPartyBalance,
      last_crate_issue_date: isIssueDateUpdate ? now : targetDist.last_crate_issue_date ?? null,
      last_crate_return_date: isReturnDateUpdate ? now : targetDist.last_crate_return_date ?? null,
    };
    memoryStore.distributors = (memoryStore.distributors || []).map((d) =>
      d.id === targetDist.id ? updatedDist : d
    );
    if (isFirebaseConfigured()) {
      saveRecordToFirestore(COLLECTIONS.DISTRIBUTORS, updatedDist.id, updatedDist);
    }
  }

  memoryStore.returnableAssetLedger = upsertReturnableAssetLedgerEntries(
    memoryStore.returnableAssetLedger || [],
    [result.ledgerEntry]
  );

  if (updatedDp) {
    fetch(`/api/dispatch-points/${encodeURIComponent(updatedDp.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        total_crates: updatedDp.total_crates,
        available_crates: updatedDp.available_crates,
      }),
    }).catch((err) => console.warn('[DB SYNC] Failed to sync dispatch point crates:', err));

    if (isFirebaseConfigured()) {
      saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, updatedDp.id, updatedDp);
    }
  }

  if (isFirebaseConfigured()) {
    saveRecordToFirestore(
      COLLECTIONS.RETURNABLE_ASSET_LEDGER,
      result.ledgerEntry.id,
      result.ledgerEntry
    );
  }

  const dpLabel = targetDp ? `${targetDp.name} (${targetDp.code})` : 'Depot';
  const summaryMsg =
    params.movementType === 'ISSUED'
      ? `Issued ${qty} crates from ${dpLabel} to ${holderName}. Custody balance: ${result.newPartyBalance}.`
      : params.movementType === 'RETURNED'
      ? `Gated in ${qty} empty crates from ${holderName} at ${dpLabel}. Custody balance: ${result.newPartyBalance}.`
      : `Settled ${holderName} crate custody balance from ${currentBal} → ${result.newPartyBalance} crates${
          returnToDepot > 0 ? ` (+${returnToDepot} empties at ${dpLabel})` : ''
        }.`;

  return {
    success: true,
    message: summaryMsg,
    newPartyBalance: result.newPartyBalance,
    newDepotAvailableCrates: updatedDp?.available_crates ?? targetDp?.available_crates,
    ledgerEntry: result.ledgerEntry,
  };
};

// Automatically deducts stock from stockLedger once per delivered/dispatched/billed order using exact dispatch_point_id and actual delivered/issued qty
const recordDepotStockDispatchOutIfMissing = (
  order: Order,
  params: {
    refDocId: string;
    refDocType: StockLedgerEntry['reference_doc_type'];
    actorName?: string;
    vehicleNumber?: string;
  }
): StockLedgerEntry[] => {
  if (!order) return [];

  const now = new Date().toISOString();
  const createdEntries: StockLedgerEntry[] = [];

  const orderExplicitDpId =
    order.dispatch_point_id && order.dispatch_point_id !== UNMAPPED_DISPATCH_POINT_ID
      ? order.dispatch_point_id
      : '';

  (order.lines || []).forEach((line) => {
    const rawQty =
      line.delivered_qty !== undefined && line.delivered_qty !== null
        ? Number(line.delivered_qty)
        : line.issued_qty !== undefined && line.issued_qty !== null
        ? Number(line.issued_qty)
        : line.issued_quantity !== undefined && line.issued_quantity !== null
        ? Number(line.issued_quantity)
        : line.verified_quantity !== undefined && line.verified_quantity !== null
        ? Number(line.verified_quantity)
        : Number(line.quantity);
    const qty = Number.isFinite(rawQty) ? Math.max(0, rawQty) : 0;
    if (qty <= 0 || !line.sku_id) return;

    const deterministicId = `stk_out_ord_${order.id}_${line.sku_id}`;
    const alreadyDeductedSku = (memoryStore.stockLedger || []).some(
      (st) =>
        st.entry_type === 'DISPATCH_OUT' &&
        (st.id === deterministicId || (st.linked_order_id === order.id && st.sku_id === line.sku_id))
    );
    if (alreadyDeductedSku) return;

    const sku = memoryStore.skus.find((s) => s.id === line.sku_id);
    const compId = line.company_id || sku?.company_id || order.company_id;
    const dpId =
      orderExplicitDpId ||
      resolveDispatchPointIdForCompany(
        compId,
        memoryStore.companies,
        memoryStore.dispatchPoints
      );

    const expectedQtyNum =
      line.expected_qty !== undefined && line.expected_qty !== null
        ? Number(line.expected_qty)
        : line.verified_quantity !== undefined && line.verified_quantity !== null
        ? Number(line.verified_quantity)
        : Number(line.quantity) || qty;
    const computedVariance =
      line.delivered_qty !== undefined && line.delivered_qty !== null
        ? Math.round((qty - expectedQtyNum) * 100) / 100
        : line.undelivered_qty !== undefined && line.undelivered_qty !== null
        ? -Math.max(0, Number(line.undelivered_qty))
        : 0;

    const entry: StockLedgerEntry = {
      id: deterministicId,
      tenant_id: order.tenant_id || memoryStore.activeTenantId,
      dispatch_point_id: dpId,
      company_id: compId,
      sku_id: line.sku_id,
      entry_type: 'DISPATCH_OUT',
      quantity: qty,
      expected_quantity: expectedQtyNum,
      variance_quantity: computedVariance,
      variance_reason: line.short_delivery_reason || undefined,
      reference_doc_type: params.refDocType,
      reference_doc_id: params.refDocId,
      vehicle_number: params.vehicleNumber || 'DEPOT-DISPATCH',
      recipient_type:
        order.channel === 'DISTRIBUTOR'
          ? 'SUB_DISTRIBUTOR'
          : order.channel === 'INSTITUTIONAL'
          ? 'INSTITUTION'
          : 'COMMISSION_AGENT',
      recipient_id: order.retailer_id || undefined,
      recipient_name: order.retailer_name_raw,
      linked_order_id: order.id,
      timestamp: now,
      performed_by_user_id: memoryStore.currentUserId || '',
      dispatcher_name: params.actorName || 'Depot Fulfillment',
      notes: `Auto-adjusted stock (${params.refDocType === 'ORDER' ? 'Billed' : 'Delivered'}) for #${order.order_number} (${params.refDocId})${
        computedVariance < 0
          ? ` · Short delivered ${Math.abs(computedVariance)} units (${line.short_delivery_reason || 'Partial Delivery'})`
          : computedVariance > 0
          ? ` · Excess delivered +${computedVariance} units (${line.short_delivery_reason || 'Excess Delivery'})`
          : ''
      }`,
      ack_status: 'PENDING',
      ack_type: 'DIGITAL_SIGNATURE',
    };

    createdEntries.push(entry);
  });

  if (createdEntries.length > 0) {
    memoryStore.stockLedger = [...createdEntries, ...(memoryStore.stockLedger || [])];
    if (isFirebaseConfigured()) {
      createdEntries.forEach((entry) => {
        saveRecordToFirestore(COLLECTIONS.STOCK_LEDGER, entry.id, entry);
      });
    }
  }

  return createdEntries;
};

const saveWorkflowNotificationsToFirestore = (notifs: WorkflowNotification[]) => {
  if (!isFirebaseConfigured() || !Array.isArray(notifs) || notifs.length === 0) return;
  notifs.forEach((n) => {
    saveRecordToFirestore(COLLECTIONS.WORKFLOW_NOTIFICATIONS, n.id, n);
  });
};

const buildSalesRepPickupNotifications = (
  orders: Order[],
  sourceLabel: 'Depot Stock' | 'Principal PO',
  nowIso: string
): WorkflowNotification[] => {
  const alerts: WorkflowNotification[] = [];
  orders.forEach((ord, idx) => {
    const effRole = resolveEffectiveOrderSourceRole(ord, memoryStore.users, memoryStore.distributors);
    if (effRole !== 'SALES_EXECUTIVE') return;
    const raiserUserId = ord.created_by_user_id || ord.commission_agent_id || undefined;
    if (!raiserUserId) return;

    const dpInfo = resolveDispatchPointDetailsForOrder(
      ord,
      memoryStore.companies,
      memoryStore.dispatchPoints
    );
    const dpLabel = dpInfo.name || 'Mapped Dispatch Point';
    const dpAddrPart = dpInfo.address ? ` (${dpInfo.address})` : '';
    const dpPhonePart = dpInfo.phone ? ` • Contact: ${dpInfo.phone}` : '';

    alerts.push({
      id: `notif_pickup_${ord.id}_${Date.now()}_${idx}`,
      timestamp: nowIso,
      created_at: nowIso,
      tenant_id: ord.tenant_id,
      title: `Stock Ready for Pickup — #${ord.order_number}`,
      message: `Order #${ord.order_number} (${ord.retailer_name_raw}, ₹${Number(ord.total_amount || 0).toLocaleString('en-IN')}) is CONFIRMED (${sourceLabel}). Collect stock from ${dpLabel}${dpAddrPart}${dpPhonePart}.`,
      type: 'READY_FOR_PICKUP',
      target_roles: ['SALES_EXECUTIVE'],
      target_user_id: raiserUserId,
      related_entity_id: ord.id,
      related_entity_type: 'ORDER',
      order_id: ord.id,
      order_number: ord.order_number,
      retailer_name: ord.retailer_name_raw,
      company_name: sourceLabel,
      dispatch_point_id: dpInfo.id,
      dispatch_point_name: dpInfo.name,
      dispatch_point_address: dpInfo.address,
      dispatch_point_phone: dpInfo.phone,
      is_read: false,
    });
  });
  return alerts;
};

const syncSalesRepUserPendingRemittance = (repUserId: string, overrideBalance?: number): number => {
  const repUser = (memoryStore.users || []).find(
    (u) => u.id === repUserId || u.firestore_doc_id === repUserId
  );
  if (!repUser || repUser.role !== 'SALES_EXECUTIVE') return 0;

  const liveBalance =
    overrideBalance !== undefined
      ? Math.max(0, Math.round(overrideBalance * 100) / 100)
      : computeSalesRepLivePendingRemittance({
          rep: repUser,
          orders: memoryStore.orders || [],
          payments: memoryStore.payments || [],
          remittanceLedger: memoryStore.salesRepRemittanceLedger || [],
          users: memoryStore.users || [],
        }).pendingRemittance;

  let updatedUser: User | undefined;
  memoryStore.users = (memoryStore.users || []).map((u) => {
    if (u.id === repUser.id || u.firestore_doc_id === repUser.id) {
      const accountSummary = buildAccountSummaryInStore({
        ...u,
        pending_remittance: liveBalance,
      });
      updatedUser = {
        ...u,
        pending_remittance: liveBalance,
        account_summary: {
          ...accountSummary,
          pending_remittance: liveBalance,
          total_liability: liveBalance,
        },
      };
      return updatedUser;
    }
    return u;
  });

  if (updatedUser) {
    if (typeof window !== 'undefined') {
      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      fetch(`/api/users/${encodeURIComponent(updatedUser.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        },
        body: JSON.stringify({
          pending_remittance: liveBalance,
          account_summary: updatedUser.account_summary,
        }),
      }).catch((err) => console.warn('[DB SYNC] Failed to update sales rep pending_remittance:', err));
    }
    if (isFirebaseConfigured() && updatedUser.account_summary) {
      publishUserAccountSummaryToFirestore(
        updatedUser.firestore_doc_id || updatedUser.id,
        updatedUser.account_summary,
        {
          tenant_id: updatedUser.tenant_id || memoryStore.activeTenantId,
          pending_remittance: liveBalance,
        }
      );
    }
  }

  return liveBalance;
};

const recordSalesRepStockPickupDebitIfMissing = (
  order: Order,
  options?: { actorName?: string; actorUserId?: string }
): SalesRepRemittanceEntry | null => {
  if (!order) return null;
  const effectiveRole = resolveEffectiveOrderSourceRole(
    order,
    memoryStore.users || [],
    memoryStore.distributors || []
  );
  if (effectiveRole !== 'SALES_EXECUTIVE') return null;
  if (!isSalesRepOrderDispatchedForRemittance(order)) return null;

  const repUser = (memoryStore.users || []).find(
    (u) => u.role === 'SALES_EXECUTIVE' && isSalesRepOrderOwnedBy(order, u, memoryStore.users || [])
  );
  const repUserId = repUser?.id || order.created_by_user_id || order.commission_agent_id;
  if (!repUserId) return null;

  const effectiveRep: User = repUser || {
    id: repUserId,
    tenant_id: order.tenant_id || memoryStore.activeTenantId,
    name: order.order_raiser_name || 'Sales Executive',
    email: '',
    role: 'SALES_EXECUTIVE',
    company_scope: [],
    dispatch_point_id: order.dispatch_point_id || null,
    platform: 'MOBILE',
    is_active: true,
  };

  const canonicalOrderId = canonicalRemittanceOrderKey(order.id, order.order_number) || order.id;
  const canonicalEntryId = `srl_pickup_${canonicalOrderId}`;

  const alreadyDebited = (memoryStore.salesRepRemittanceLedger || []).some(
    (entry) =>
      entry.entry_type === 'STOCK_PICKUP_DEBIT' &&
      (entry.id === canonicalEntryId ||
        canonicalRemittanceOrderKey(entry.order_id, entry.order_number) === canonicalOrderId)
  );
  if (alreadyDebited) {
    syncSalesRepUserPendingRemittance(repUserId);
    return null;
  }

  const amount = Math.max(0, Math.round((Number(order.total_amount) || 0) * 100) / 100);
  if (amount <= 0) return null;

  const dpInfo = resolveDispatchPointDetailsForOrder(
    order,
    memoryStore.companies || [],
    memoryStore.dispatchPoints || []
  );
  const now = new Date().toISOString();

  const preliminaryEntry: SalesRepRemittanceEntry = {
    id: canonicalEntryId,
    tenant_id: order.tenant_id || memoryStore.activeTenantId,
    sales_rep_id: repUserId,
    sales_rep_name: effectiveRep.name,
    entry_type: 'STOCK_PICKUP_DEBIT',
    order_id: canonicalOrderId,
    order_number: order.order_number,
    dispatch_point_id: dpInfo.id,
    dispatch_point_name: dpInfo.name,
    debit_amount: amount,
    credit_amount: 0,
    balance_after: 0,
    notes: `Stock dispatched/picked up for #${order.order_number} (${order.retailer_name_raw}) from ${dpInfo.name}`,
    created_by_user_id: options?.actorUserId || memoryStore.currentUserId || null,
    created_by_name: options?.actorName || 'Dispatcher',
    created_at: order.dispatched_at || order.picked_up_at || now,
  };

  const nextLedger = [preliminaryEntry, ...(memoryStore.salesRepRemittanceLedger || [])];
  memoryStore.salesRepRemittanceLedger = nextLedger;

  const liveSummary = computeSalesRepLivePendingRemittance({
    rep: effectiveRep,
    orders: memoryStore.orders || [],
    payments: memoryStore.payments || [],
    remittanceLedger: nextLedger,
    users: memoryStore.users || [],
  });

  const finalizedEntry: SalesRepRemittanceEntry = {
    ...preliminaryEntry,
    balance_after: liveSummary.pendingRemittance,
  };
  memoryStore.salesRepRemittanceLedger = memoryStore.salesRepRemittanceLedger.map((e) =>
    e.id === finalizedEntry.id ? finalizedEntry : e
  );

  if (isFirebaseConfigured()) {
    saveRecordToFirestore(COLLECTIONS.SALES_REP_REMITTANCE_LEDGER, finalizedEntry.id, finalizedEntry);
  }
  syncSalesRepUserPendingRemittance(repUserId, liveSummary.pendingRemittance);
  return finalizedEntry;
};

const syncSalesRepRemittanceCreditIfMissing = (
  payment: Payment,
  options?: { actorUserId?: string | null; actorName?: string | null }
): SalesRepRemittanceEntry | null => {
  if (!payment || payment.payment_purpose !== 'SALES_REP_REMITTANCE' || payment.status !== 'VERIFIED') {
    return null;
  }

  const repUserId = payment.remitted_by_user_id || payment.retailer_id;
  if (!repUserId) return null;
  const repUser = (memoryStore.users || []).find(
    (u) => u.id === repUserId || u.firestore_doc_id === repUserId
  );
  const canonicalRepId = repUser?.id || repUserId;
  const effectiveRep: User = repUser || {
    id: canonicalRepId,
    tenant_id: payment.tenant_id || memoryStore.activeTenantId,
    name: payment.remitted_by_name || payment.retailer_name || 'Sales Executive',
    email: '',
    role: 'SALES_EXECUTIVE',
    company_scope: [],
    dispatch_point_id: null,
    platform: 'MOBILE',
    is_active: true,
  };

  const canonicalCreditId = `srl_remit_${payment.id}`;
  const alreadyCredited = (memoryStore.salesRepRemittanceLedger || []).some(
    (entry) =>
      entry.entry_type === 'REMITTANCE_VERIFIED_CREDIT' &&
      (entry.payment_id === payment.id || entry.id === canonicalCreditId)
  );
  if (alreadyCredited) {
    syncSalesRepUserPendingRemittance(canonicalRepId);
    return null;
  }

  const creditAmount = Math.max(0, Math.round((Number(payment.amount) || 0) * 100) / 100);
  if (creditAmount <= 0) return null;

  const now = new Date().toISOString();
  const preliminaryEntry: SalesRepRemittanceEntry = {
    id: canonicalCreditId,
    tenant_id: payment.tenant_id || memoryStore.activeTenantId,
    sales_rep_id: canonicalRepId,
    sales_rep_name: effectiveRep.name,
    entry_type: 'REMITTANCE_VERIFIED_CREDIT',
    payment_id: payment.id,
    payment_number: payment.payment_number,
    linked_order_ids: Array.isArray(payment.linked_order_ids) ? payment.linked_order_ids : [],
    debit_amount: 0,
    credit_amount: creditAmount,
    balance_after: 0,
    notes: `Remittance #${payment.payment_number} verified (${payment.payment_mode}${payment.reference_number ? ` • Ref: ${payment.reference_number}` : ''})`,
    created_by_user_id: options?.actorUserId || memoryStore.currentUserId || null,
    created_by_name: options?.actorName || 'Accountant',
    created_at: now,
  };

  const nextLedger = [preliminaryEntry, ...(memoryStore.salesRepRemittanceLedger || [])];
  memoryStore.salesRepRemittanceLedger = nextLedger;

  const liveSummary = computeSalesRepLivePendingRemittance({
    rep: effectiveRep,
    orders: memoryStore.orders || [],
    payments: memoryStore.payments || [],
    remittanceLedger: nextLedger,
    users: memoryStore.users || [],
  });

  const finalizedEntry: SalesRepRemittanceEntry = {
    ...preliminaryEntry,
    balance_after: liveSummary.pendingRemittance,
  };
  memoryStore.salesRepRemittanceLedger = memoryStore.salesRepRemittanceLedger.map((e) =>
    e.id === finalizedEntry.id ? finalizedEntry : e
  );

  if (isFirebaseConfigured()) {
    saveRecordToFirestore(COLLECTIONS.SALES_REP_REMITTANCE_LEDGER, finalizedEntry.id, finalizedEntry);
  }
  syncSalesRepUserPendingRemittance(canonicalRepId, liveSummary.pendingRemittance);

  const verifiedNotif: WorkflowNotification = {
    id: `notif_remit_verified_${payment.id}_${Date.now()}`,
    timestamp: now,
    created_at: now,
    tenant_id: payment.tenant_id || memoryStore.activeTenantId,
    title: `Remittance #${payment.payment_number} Verified`,
    message: `Your remittance of ₹${creditAmount.toLocaleString('en-IN')} (${payment.payment_mode}) has been verified. Updated Pending Remittance: ₹${liveSummary.pendingRemittance.toLocaleString('en-IN')}.`,
    type: 'REMITTANCE_VERIFIED',
    target_roles: ['SALES_EXECUTIVE', 'ACCOUNTANT', 'BILLING', 'ADMIN'],
    target_user_id: canonicalRepId,
    related_entity_id: payment.id,
    related_entity_type: 'REMITTANCE',
    retailer_name: finalizedEntry.sales_rep_name,
    is_read: false,
  };
  memoryStore.workflowNotifications = [verifiedNotif, ...(memoryStore.workflowNotifications || [])];
  saveWorkflowNotificationsToFirestore([verifiedNotif]);

  return finalizedEntry;
};

const upsertInwardReceiptFromPO = (
  po: PrinciplePurchaseOrder,
  receivedQtyOverride?: number
): InwardReceipt => {
  const receipt = buildInwardReceiptFromPO(
    po,
    memoryStore.companies || [],
    memoryStore.dispatchPoints || [],
    receivedQtyOverride
  );
  memoryStore.inwardReceipts = [
    receipt,
    ...(memoryStore.inwardReceipts || []).filter((r) => r.id !== receipt.id && r.po_id !== po.id),
  ];
  if (isFirebaseConfigured()) {
    saveRecordToFirestore(COLLECTIONS.INWARD_RECEIPTS, receipt.id, receipt);
  }
  return receipt;
};

const CLAIM_MANAGE_ROLES: UserRole[] = ['ADMIN', 'SUB_ADMIN', 'BILLING'];
const CLAIM_CREATE_ROLES: UserRole[] = ['ADMIN', 'SUB_ADMIN', 'BILLING', 'DISPATCHER'];

const getAuthorizedClaimActor = (
  allowedRoles: UserRole[],
  requestedTenantId?: string
): { ok: true; actor: User; tenantId: string; error?: string } | { ok: false; actor?: User; tenantId?: string; error: string } => {
  if (!memoryStore.currentUserId) {
    return { ok: false, error: 'Authentication required to modify or export claims.' };
  }
  const actor = (memoryStore.users || []).find((u) => u.id === memoryStore.currentUserId);
  if (!actor) {
    return { ok: false, error: 'Authenticated user profile not found.' };
  }
  const activeTenantId = memoryStore.activeTenantId;
  if (!activeTenantId || !actor.tenant_id || actor.tenant_id !== activeTenantId) {
    return { ok: false, error: 'Tenant mismatch: action denied.' };
  }
  if (requestedTenantId && requestedTenantId !== actor.tenant_id) {
    return { ok: false, error: 'Cross-tenant claim operation denied.' };
  }
  if (!allowedRoles.includes(actor.role)) {
    return { ok: false, error: `Role ${actor.role} is not authorized for this claim action.` };
  }
  return { ok: true, actor, tenantId: actor.tenant_id };
};

const formatClaimDateStamp = (isoDate: string): string => {
  const d = new Date(isoDate);
  if (isNaN(d.getTime())) {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yy = String(now.getFullYear()).slice(-2);
    return `${dd}${mm}${yy}`;
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear()).slice(-2);
  return `${dd}${mm}${yy}`;
};

const accrueBackendMarginClaimsForInvoice = (
  invoice: Invoice,
  orderOverride?: Order | null
): Claim[] => {
  if (!invoice || !invoice.id) return [];

  const linkedOrder =
    orderOverride ??
    (invoice.order_id
      ? (memoryStore.orders || []).find((o) => o.id === invoice.order_id) || null
      : null);

  const rawLines =
    ((invoice as any).lines as OrderLine[] | undefined) ||
    ((invoice as any).items as OrderLine[] | undefined) ||
    linkedOrder?.lines ||
    [];

  if (!Array.isArray(rawLines) || rawLines.length === 0) return [];

  const existingClaims = memoryStore.claims || [];
  const createdClaims: Claim[] = [];
  const nowIso = new Date().toISOString();
  const dateStamp = formatClaimDateStamp(invoice.invoice_date || nowIso);
  const seqBase = existingClaims.length + 1;

  rawLines.forEach((line, idx) => {
    const skuId = line.sku_id;
    if (!skuId) return;

    // Idempotency: prevent duplicate claim for the same invoice.id + sku_id
    const alreadyExists = existingClaims.concat(createdClaims).some((c) => {
      const refMatches =
        c.invoice_id === invoice.id ||
        (Boolean(invoice.invoice_number) && (c.invoice_id === invoice.invoice_number || (c.source_reference_ids || []).includes(invoice.invoice_number)));
      const skuMatches =
        c.sku_id === skuId ||
        (c.lines || []).some((cl) => cl.sku_id === skuId);
      return refMatches && skuMatches;
    });
    if (alreadyExists) return;

    const sku = (memoryStore.skus || []).find((s) => s.id === skuId);
    const qty = Math.max(0, Number(line.verified_quantity ?? (line as any).delivered_qty ?? line.quantity ?? 0));
    if (qty <= 0) return;

    const sellingRate = Number(line.unit_price ?? sku?.selling_price ?? 0);
    const landingPrice = Number(sku?.landing_price ?? line.landing_price ?? 0);
    const evaluation = evaluateLineExpectedClaim(sku, qty, sellingRate, undefined, invoice.invoice_date);

    const eligibleByFlags = Boolean(
      sku?.is_claim_eligible ||
      line.is_below_cost ||
      sku?.claim_scheme_id ||
      (sku?.backend_margin_rate !== undefined && sku.backend_margin_rate !== null && sellingRate > Number(sku.backend_margin_rate)) ||
      (sku?.backend_margin_per_unit !== undefined && sku.backend_margin_per_unit !== null && Number(sku.backend_margin_per_unit) > 0) ||
      (landingPrice > 0 && sellingRate < landingPrice)
    );

    if (!eligibleByFlags || evaluation.ratePerUnit <= 0 || evaluation.totalClaim <= 0) return;

    const compId = line.company_id || sku?.company_id || invoice.company_id;
    const comp = (memoryStore.companies || []).find((c) => c.id === compId);
    const seqNum = String(seqBase + idx).padStart(4, '0');
    const claimNumber = `CLM-${dateStamp}-${seqNum}`;
    const claimId = `clm_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`;

    const newClaim: Claim = {
      id: claimId,
      tenant_id: invoice.tenant_id || memoryStore.activeTenantId,
      claim_number: claimNumber,
      company_id: compId,
      company_name: comp?.name || line.company_name || 'Principal Company',
      sku_id: skuId,
      sku_name: line.sku_name || sku?.name || skuId,
      invoice_id: invoice.id,
      claim_type: 'SCHEME_MARGIN',
      quantity: qty,
      rate_per_unit: evaluation.ratePerUnit,
      claim_amount: evaluation.totalClaim,
      status: 'RAISED',
      raised_date: invoice.invoice_date || nowIso,
      submitted_date: null,
      settled_date: null,
      is_leakage_flagged: false,
      source_type: 'INVOICE',
      source_reference_ids: [invoice.invoice_number].filter(Boolean),
      dispatch_point_id: invoice.dispatch_point_id || linkedOrder?.dispatch_point_id || undefined,
      lines: [
        {
          sku_id: skuId,
          sku_code: sku?.code,
          sku_name: line.sku_name || sku?.name || skuId,
          quantity: qty,
          landing_price: landingPrice,
          selling_rate: sellingRate,
          ...(sku?.backend_margin_rate !== undefined ? { backend_margin_rate: sku.backend_margin_rate } : {}),
          rate_per_unit: evaluation.ratePerUnit,
          line_claim_amount: evaluation.totalClaim,
          reason: evaluation.formulaMode,
        },
      ],
    };

    createdClaims.push(newClaim);
  });

  if (createdClaims.length > 0) {
    memoryStore.claims = [...createdClaims, ...(memoryStore.claims || [])];
    if (isFirebaseConfigured()) {
      createdClaims.forEach((clm) => {
        saveRecordToFirestore(COLLECTIONS.CLAIMS, clm.id, clm);
      });
    }
  }

  return createdClaims;
};

const syncDispatchAllocationForOrder = (ord: Order): DispatchAllocation | null => {
  if (!ord) return null;
  const existing = (memoryStore.dispatchAllocations || []).find(
    (da) => da.id === `da_${ord.id}` || da.order_id === ord.id
  );
  if (!isOrderEligibleForDispatchAllocation(ord) && !(ord.status === 'CANCELLED' && existing)) {
    return null;
  }
  const allocation = buildDispatchAllocationFromOrder(
    ord,
    memoryStore.companies || [],
    memoryStore.skus || [],
    memoryStore.dispatchPoints || []
  );
  memoryStore.dispatchAllocations = [
    allocation,
    ...(memoryStore.dispatchAllocations || []).filter(
      (da) => da.id !== allocation.id && da.order_id !== ord.id
    ),
  ];
  if (isFirebaseConfigured()) {
    saveRecordToFirestore(COLLECTIONS.DISPATCH_ALLOCATIONS, allocation.id, allocation);
  }
  return allocation;
};

const reconcileRemoteInwardReceiptsToPOs = (receipts: InwardReceipt[]) => {
  if (!Array.isArray(receipts) || receipts.length === 0) return;
  const existingPOs = Array.isArray(memoryStore.purchaseOrders) ? [...memoryStore.purchaseOrders] : [];
  const poIndexById = new Map<string, number>();
  existingPOs.forEach((po, idx) => {
    if (po?.id) poIndexById.set(po.id, idx);
  });

  const mapReceiptStatusToPoStatus = (st?: InwardReceipt['status'] | string | null): PrinciplePurchaseOrder['status'] => {
    if (st === 'INWARDED') return 'INWARDED_AT_DEPOT';
    if (st === 'IN_TRANSIT') return 'DISPATCHED_BY_PRINCIPLE';
    if (st === 'CANCELLED') return 'CANCELLED';
    return 'SUBMITTED_TO_PRINCIPLE';
  };

  receipts.forEach((receipt) => {
    if (!receipt || !receipt.po_id || !receipt.po_number) return;
    const mappedStatus = mapReceiptStatusToPoStatus(receipt.status);
    const existingIdx = poIndexById.get(receipt.po_id);
    if (existingIdx !== undefined) {
      const existingPo = existingPOs[existingIdx];
      const mergedLinkedIds = Array.from(
        new Set([...(existingPo.linked_order_ids || []), ...(receipt.linked_order_ids || [])])
      );
      existingPOs[existingIdx] = {
        ...existingPo,
        status:
          mappedStatus === 'INWARDED_AT_DEPOT' || existingPo.status !== 'INWARDED_AT_DEPOT'
            ? mappedStatus
            : existingPo.status,
        linked_order_ids: mergedLinkedIds,
        inwarded_at:
          mappedStatus === 'INWARDED_AT_DEPOT'
            ? receipt.updated_at || existingPo.inwarded_at || new Date().toISOString()
            : existingPo.inwarded_at,
        depot_id: existingPo.depot_id || receipt.dispatch_point_id,
      };
    } else {
      const reconstructedItems = (receipt.items || []).map((it) => {
        const expected = Number(it.expected_quantity) || 0;
        const unitPrice = Number(it.purchase_price) || 0;
        return {
          sku_id: it.sku_id,
          sku_code: it.sku_code || '',
          sku_name: it.sku_name,
          pack_size: it.pack_size || '',
          total_quantity: expected,
          demanded_quantity: expected,
          purchase_price: unitPrice,
          master_landing_price: unitPrice,
          total_amount: Number(it.total_amount) || expected * unitPrice,
          verified_rate: true,
          is_rate_verified: true,
        };
      });
      const reconstructed: PrinciplePurchaseOrder = {
        id: receipt.po_id,
        po_number: receipt.po_number,
        tenant_id: receipt.tenant_id || memoryStore.activeTenantId || 'tenant_ms_enterprises',
        company_id: receipt.company_id,
        company_name: receipt.company_name,
        company_code: receipt.company_code || '',
        status: mappedStatus,
        created_at: receipt.created_at || new Date().toISOString(),
        submitted_at: receipt.created_at || new Date().toISOString(),
        inwarded_at: mappedStatus === 'INWARDED_AT_DEPOT' ? receipt.updated_at || new Date().toISOString() : null,
        items: reconstructedItems,
        total_quantity: Number(receipt.total_quantity) || reconstructedItems.reduce((s, i) => s + i.total_quantity, 0),
        total_amount: Number(receipt.total_amount) || reconstructedItems.reduce((s, i) => s + i.total_amount, 0),
        linked_order_ids: Array.isArray(receipt.linked_order_ids) ? [...receipt.linked_order_ids] : [],
        depot_id: receipt.dispatch_point_id,
        transporter_lr_no: receipt.transporter_lr_no || null,
        vehicle_no: receipt.vehicle_no || null,
        challan_photo_url: receipt.challan_photo_url || receipt.proof_image_url || null,
      };
      poIndexById.set(reconstructed.id, existingPOs.length);
      existingPOs.push(reconstructed);
    }
  });

  memoryStore.purchaseOrders = existingPOs;
};

// Module-level Fast-Track Confirmation from Existing Depot Stock (safe to invoke from hook & split fallback)
const confirmOrdersFromDepotStockAction = (
  orderIds: string[],
  confirmedByName: string = 'Order Puncher'
): { success: boolean; confirmedCount: number; message: string } => {
  const targetOrders = memoryStore.orders.filter(
    (o) =>
      orderIds.includes(o.id) &&
      (o.status === 'VERIFIED' || o.status === 'VERIFIED_BY_BILLING') &&
      !(o.po_punched_company_ids && o.po_punched_company_ids.length > 0)
  );
  if (targetOrders.length === 0) {
    return { success: false, confirmedCount: 0, message: 'No eligible VERIFIED orders selected.' };
  }

  // Live Depot Stock Validation per depot
  const remainingByDepot: Record<string, Record<string, number>> = {};
  const validOrders: Order[] = [];
  const rejectedReasons: string[] = [];

  for (const ord of targetOrders) {
    const primaryDpId = resolveOrderPrimaryDispatchPointId(
      ord,
      memoryStore.companies,
      memoryStore.skus,
      memoryStore.dispatchPoints
    );
    const getRemForDp = (targetDpId: string) => {
      const effectiveDp = targetDpId && targetDpId !== UNMAPPED_DISPATCH_POINT_ID ? targetDpId : primaryDpId;
      if (!remainingByDepot[effectiveDp]) {
        const stockMap = getDepotAvailableStockMap(effectiveDp, memoryStore.stockLedger, memoryStore.orders);
        const rem: Record<string, number> = {};
        for (const [skuId, info] of Object.entries(stockMap)) {
          rem[skuId] = info.availableForConfirmation;
        }
        remainingByDepot[effectiveDp] = rem;
      }
      return remainingByDepot[effectiveDp];
    };

    let canFulfillAll = true;
    const tentativeDeductions: Array<{ dpId: string; skuId: string; qty: number }> = [];
    for (const line of ord.lines || []) {
      const reqQty = line.verified_quantity != null ? Number(line.verified_quantity) : Number(line.quantity) || 0;
      const lineCompId =
        line.company_id ||
        memoryStore.skus.find((s) => s.id === line.sku_id)?.company_id ||
        (ord.company_id !== 'MULTI' ? ord.company_id : '');
      const lineDpId = resolveDispatchPointIdForCompany(
        lineCompId || '',
        memoryStore.companies,
        memoryStore.dispatchPoints
      );
      const effectiveLineDpId = lineDpId !== UNMAPPED_DISPATCH_POINT_ID ? lineDpId : primaryDpId;
      const rem = getRemForDp(effectiveLineDpId);
      const avail = rem[line.sku_id] || 0;
      if (reqQty > avail) {
        canFulfillAll = false;
        rejectedReasons.push(`${ord.order_number} (${line.sku_name}: need ${reqQty}, avail ${avail})`);
        break;
      }
      tentativeDeductions.push({ dpId: effectiveLineDpId, skuId: line.sku_id, qty: reqQty });
    }
    if (canFulfillAll) {
      for (const ded of tentativeDeductions) {
        const rem = getRemForDp(ded.dpId);
        rem[ded.skuId] = Math.max(0, (rem[ded.skuId] || 0) - ded.qty);
      }
      validOrders.push(ord);
    }
  }

  if (validOrders.length === 0) {
    return {
      success: false,
      confirmedCount: 0,
      message: `Insufficient live depot stock: ${rejectedReasons.join('; ')}`,
    };
  }

  const now = new Date().toISOString();
  const todayIST = getTodayISTDateString();
  const dispatchBatchId = `BATCH-${todayIST}`;
  const validSet = new Set(validOrders.map((o) => o.id));
  const prevOrdersSnapshot = new Map(validOrders.map((o) => [o.id, o]));
  const updatedOrders: Order[] = [];

  memoryStore.orders = memoryStore.orders.map((o) => {
    if (validSet.has(o.id)) {
      const dpInfo = resolveDispatchPointDetailsForOrder(
        o,
        memoryStore.companies,
        memoryStore.dispatchPoints
      );
      const next: Order = {
        ...o,
        status: 'READY_FOR_DISPATCH',
        fulfillment_source: 'DEPOT_STOCK',
        is_locked: true,
        confirmed_at: now,
        dispatch_date: todayIST,
        dispatch_batch_id: dispatchBatchId,
        dispatch_point_id: dpInfo.id || o.dispatch_point_id,
        dispatch_point_name: dpInfo.name || o.dispatch_point_name || null,
        notes: `${o.notes ? `${o.notes} | ` : ''}Confirmed from Leftover Warehouse Stock by ${confirmedByName} · ${formatISTDateTime(now)}`,
      };
      updatedOrders.push(next);
      return next;
    }
    return o;
  });

  const notifs: WorkflowNotification[] = updatedOrders.map((ord, idx) => {
    const dpInfo = resolveDispatchPointDetailsForOrder(
      ord,
      memoryStore.companies,
      memoryStore.dispatchPoints
    );
    return {
      id: `notif_depot_stk_${Date.now()}_${idx}`,
      timestamp: now,
      created_at: now,
      tenant_id: ord.tenant_id,
      title: `Order #${ord.order_number} Confirmed from Warehouse Stock`,
      message: `Order #${ord.order_number} (${ord.retailer_name_raw}) ready for immediate dispatch from existing Warehouse Stock (${dpInfo.name}). Scheduled for dispatch batch ${todayIST}.`,
      type: 'ORDER_CONFIRMED_DEPOT_STOCK',
      target_roles: ['BILLING', 'DISPATCHER', 'COMMISSION_AGENT', 'SALES_EXECUTIVE', 'DISTRIBUTOR', 'ADMIN'],
      target_user_id: ord.created_by_user_id || ord.commission_agent_id || undefined,
      related_entity_id: ord.id,
      related_entity_type: 'ORDER',
      order_id: ord.id,
      order_number: ord.order_number,
      retailer_name: ord.retailer_name_raw,
      dispatch_point_id: dpInfo.id,
      dispatch_point_name: dpInfo.name,
      dispatch_point_address: dpInfo.address,
      dispatch_point_phone: dpInfo.phone,
      is_read: false,
    };
  });

  const pickupNotifs = buildSalesRepPickupNotifications(updatedOrders, 'Depot Stock', now);
  const allNewNotifs = [...pickupNotifs, ...notifs];

  memoryStore.workflowNotifications = [...allNewNotifs, ...(memoryStore.workflowNotifications || [])];
  saveWorkflowNotificationsToFirestore(allNewNotifs);
  persist();

  if (typeof window !== 'undefined') {
    const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
    updatedOrders.forEach((ord) => {
      const rollbackOrder = (liveOrder?: Partial<Order> | null) => {
        const prevOrder = prevOrdersSnapshot.get(ord.id);
        if (liveOrder) {
          memoryStore.orders = memoryStore.orders.map((o) =>
            o.id === ord.id ? { ...o, ...liveOrder, id: o.id } : o
          );
        } else if (prevOrder) {
          memoryStore.orders = memoryStore.orders.map((o) => (o.id === ord.id ? prevOrder : o));
        }
        const reconciled = memoryStore.orders.find((o) => o.id === ord.id);
        if (reconciled) syncDispatchAllocationForOrder(reconciled);
        persist();
      };

      fetch(`/api/orders/${ord.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        },
        body: JSON.stringify({
          status: 'READY_FOR_DISPATCH',
          fulfillment_source: 'DEPOT_STOCK',
          is_locked: true,
          confirmed_at: ord.confirmed_at,
          dispatch_date: ord.dispatch_date,
          dispatch_batch_id: ord.dispatch_batch_id,
          dispatch_point_id: ord.dispatch_point_id,
          dispatch_point_name: ord.dispatch_point_name,
          notes: ord.notes,
        }),
      })
        .then(async (res) => {
          if (!res.ok) {
            const body = await res.json().catch(() => null);
            console.warn('[DB SYNC] Depot stock confirm rejected by server:', body?.error || res.status);
            rollbackOrder(res.status === 409 ? body?.liveOrder : null);
            return;
          }
          const body = await res.json().catch(() => null);
          const synced = body?.order ? { ...ord, ...body.order, id: ord.id } : ord;
          memoryStore.orders = memoryStore.orders.map((o) => (o.id === ord.id ? synced : o));
          if (isFirebaseConfigured()) {
            saveRecordToFirestore(COLLECTIONS.ORDERS, synced.firestore_doc_id || synced.id, synced);
          }
          syncDispatchAllocationForOrder(synced);
          persist();
        })
        .catch((err) => {
          console.warn('[DB SYNC] Failed to confirm depot stock order on server:', err);
          rollbackOrder(null);
        });

      syncDispatchAllocationForOrder(ord);
    });
  }

  return {
    success: true,
    confirmedCount: updatedOrders.length,
    message: rejectedReasons.length > 0
      ? `Confirmed ${updatedOrders.length} order(s) from Warehouse Stock for today (${todayIST}). Skipped shortage order(s): ${rejectedReasons.join('; ')}`
      : `Confirmed ${updatedOrders.length} order(s) directly from Warehouse Stock for today's dispatch (${todayIST}).`,
  };
};

interface CachedTenantView {
  cacheKey: string;
  allTenants: Tenant[];
  activeTenant: Tenant;
  activeTenantSettings: TenantSettings;
  tenantCompanies: Company[];
  tenantDispatchPoints: DispatchPoint[];
  tenantSkus: SKU[];
  tenantBeats: (Beat & { retailer_count: number })[];
  tenantRetailers: Retailer[];
  tenantDistributors: DistributorInstitution[];
  tenantOrders: Order[];
  tenantPurchaseOrders: PrinciplePurchaseOrder[];
  tenantInwardReceipts: InwardReceipt[];
  tenantDispatchAllocations: DispatchAllocation[];
  tenantStockTransfers: StockTransfer[];
  tenantWorkflowNotifications: WorkflowNotification[];
  tenantStockLedger: StockLedgerEntry[];
  tenantReturnableAssetLedger: ReturnableAssetLedgerEntry[];
  tenantStockCorrectionRequests: StockCorrectionRequest[];
  tenantInvoices: Invoice[];
  tenantClaims: Claim[];
  tenantPayments: Payment[];
  tenantPartyLedger: PartyLedgerEntry[];
  tenantCfsMarginLedger: CfsMarginLedgerEntry[];
  tenantMarginPayoutRequests: MarginPayoutRequest[];
  tenantCreditNoteRequests: CreditNoteRequest[];
  tenantSalesRepRemittanceLedger: SalesRepRemittanceEntry[];
  tenantUsers: User[];
}

let cachedTenantView: CachedTenantView | null = null;

function getMemoizedTenantView(activeTenantId: string): CachedTenantView {
  const cacheKey = `${storeVersion}::${activeTenantId}`;
  if (cachedTenantView && cachedTenantView.cacheKey === cacheKey) {
    return cachedTenantView;
  }

  const allTenants = Array.isArray(memoryStore.tenants) && memoryStore.tenants.length > 0 ? memoryStore.tenants : [];
  const defaultFallbackTenant: Tenant = {
    id: activeTenantId,
    name: 'Decode Enterprises',
    type: 'SUPER_STOCKIST',
    accent_color: '#3B82F6',
    gstin: '',
    address: '',
    phone: '',
    email: '',
    created_at: new Date().toISOString()
  };
  const activeTenant: Tenant = allTenants.find((t) => t.id === activeTenantId) || allTenants[0] || defaultFallbackTenant;
  const activeTenantSettings = (memoryStore.tenantSettings && memoryStore.tenantSettings[activeTenantId]) || {
    tenant_id: activeTenantId,
    credit_limit_default: DEFAULT_PARTY_CREDIT_LIMIT,
    credit_days_threshold: 15,
    claim_recoverable_days: 45,
    stock_count_frequency: 'WEEKLY',
    accounting_integration: 'ZOHO',
    accounting_sync_status: 'SYNCED',
    enabled_channels: ['GT', 'MT', 'INSTITUTIONAL', 'ECOMMERCE', 'DIRECT'],
    require_stock_gate: true,
  };

  const tenantCompanies = (memoryStore.companies || []).filter((c) => c.tenant_id === activeTenantId);
  const tenantDispatchPoints = (memoryStore.dispatchPoints || []).filter((dp) => dp.tenant_id === activeTenantId);
  const tenantSkus = (memoryStore.skus || []).filter((s) => s.tenant_id === activeTenantId);
  const rawTenantBeats = (memoryStore.beats || []).filter((b) => b.tenant_id === activeTenantId);
  const rawTenantRetailers = (memoryStore.retailers || []).filter((r) => r.tenant_id === activeTenantId);
  const rawTenantDistributors = (memoryStore.distributors || []).filter((d) => d.tenant_id === activeTenantId);
  const tenantOrders = (memoryStore.orders || []).filter((o) => o.tenant_id === activeTenantId);
  const tenantPurchaseOrders = (memoryStore.purchaseOrders || []).filter((po) => po.tenant_id === activeTenantId);
  const tenantInwardReceipts = (memoryStore.inwardReceipts || []).filter((r) => !r.tenant_id || r.tenant_id === activeTenantId);
  const tenantDispatchAllocations = (memoryStore.dispatchAllocations || []).filter((da) => !da.tenant_id || da.tenant_id === activeTenantId);
  const tenantStockTransfers = (memoryStore.stockTransfers || []).filter((st) => !st.tenant_id || st.tenant_id === activeTenantId);
  const tenantWorkflowNotifications = (memoryStore.workflowNotifications || []).filter(
    (n) => n.tenant_id === activeTenantId
  );
  const tenantStockLedger = (memoryStore.stockLedger || []).filter((st) => st.tenant_id === activeTenantId);
  const tenantReturnableAssetLedger = (memoryStore.returnableAssetLedger || []).filter((entry) => entry.tenant_id === activeTenantId);
  const tenantStockCorrectionRequests = (memoryStore.stockCorrectionRequests || []).filter(
    (scr) => !scr.tenant_id || scr.tenant_id === activeTenantId
  );
  const tenantInvoices = (memoryStore.invoices || []).filter((inv) => inv.tenant_id === activeTenantId);
  const claimWindowDays = Math.max(1, Number(activeTenantSettings.claim_recoverable_days) || 45);
  const tenantClaims = (memoryStore.claims || [])
    .filter((c) => c.tenant_id === activeTenantId)
    .map((c) => ({
      ...c,
      is_leakage_flagged:
        c.status !== 'SETTLED' &&
        c.status !== 'REJECTED' &&
        (Boolean(c.is_leakage_flagged) || isClaimLeakageFlagged(c, claimWindowDays)),
    }));
  const tenantPayments = (memoryStore.payments || []).filter((p) => !p.tenant_id || p.tenant_id === activeTenantId);
  const tenantPartyLedger = (memoryStore.partyLedger || []).filter((pl) => !pl.tenant_id || pl.tenant_id === activeTenantId);
  const tenantCfsMarginLedger = deduplicateCfsMarginLedger(
    (memoryStore.cfsMarginLedger || []).filter((e) => !e.tenant_id || e.tenant_id === activeTenantId)
  );
  const tenantMarginPayoutRequests = (memoryStore.marginPayoutRequests || [])
    .filter((r) => !r.tenant_id || r.tenant_id === activeTenantId)
    .sort((a, b) => new Date(b.requested_at || 0).getTime() - new Date(a.requested_at || 0).getTime());
  const tenantCreditNoteRequests = (memoryStore.creditNoteRequests || []).filter((cn) => !cn.tenant_id || cn.tenant_id === activeTenantId);
  const tenantSalesRepRemittanceLedger = deduplicateSalesRepRemittanceLedger(
    (memoryStore.salesRepRemittanceLedger || []).filter((srl) => !srl.tenant_id || srl.tenant_id === activeTenantId)
  );
  const tenantUsers = (memoryStore.users || []).filter((u) => u.tenant_id === activeTenantId);

  const defaultCreditLimit = activeTenantSettings.credit_limit_default ?? DEFAULT_PARTY_CREDIT_LIMIT;
  const partyRecords = buildPartyCreditRecords({
    retailers: rawTenantRetailers,
    distributors: rawTenantDistributors,
    users: tenantUsers,
    orders: tenantOrders,
    invoices: tenantInvoices,
    payments: tenantPayments,
    defaultCreditLimit,
  });

  const tenantRetailers = rawTenantRetailers.map((r) => {
    const rec = partyRecords.find((p) => p.partyKind === 'RETAILER' && p.id === r.id);
    const liveOutstanding = rec
      ? rec.total_liability
      : calculateRetailerOutstanding(r, tenantOrders, tenantInvoices, tenantPayments);
    const limit = typeof r.credit_limit === 'number' ? r.credit_limit : defaultCreditLimit;
    const rem = Math.max(0, limit - liveOutstanding);
    const shortage = Math.max(0, liveOutstanding - limit);
    return {
      ...r,
      current_outstanding: liveOutstanding,
      utilized_credit: liveOutstanding,
      available_credit: rem,
      remaining_credit: rem,
      fund_shortage: shortage,
    };
  });

  const tenantDistributors = rawTenantDistributors.map((d) => {
    const rec = partyRecords.find((p) => p.partyKind === 'DISTRIBUTOR_INSTITUTION' && p.id === d.id);
    const liveOutstanding = rec
      ? rec.total_liability
      : calculateRetailerOutstanding(d as any, tenantOrders, tenantInvoices, tenantPayments);
    const limit = typeof d.credit_limit === 'number' ? d.credit_limit : defaultCreditLimit;
    const rem = Math.max(0, limit - liveOutstanding);
    const shortage = Math.max(0, liveOutstanding - limit);
    return {
      ...d,
      current_outstanding: liveOutstanding,
      utilized_credit: liveOutstanding,
      available_credit: rem,
      remaining_credit: rem,
      fund_shortage: shortage,
    };
  });

  const tenantBeats = rawTenantBeats.map((beat) => {
    const beatRetailers = tenantRetailers.filter((r) => r.beat_id === beat.id || r.beat_name === beat.name);
    return {
      ...beat,
      retailer_ids: beatRetailers.map((r) => r.id),
      retailer_count: beatRetailers.length,
    };
  });

  cachedTenantView = {
    cacheKey,
    allTenants,
    activeTenant,
    activeTenantSettings,
    tenantCompanies,
    tenantDispatchPoints,
    tenantSkus,
    tenantBeats,
    tenantRetailers,
    tenantDistributors,
    tenantOrders,
    tenantPurchaseOrders,
    tenantInwardReceipts,
    tenantDispatchAllocations,
    tenantStockTransfers,
    tenantWorkflowNotifications,
    tenantStockLedger,
    tenantReturnableAssetLedger,
    tenantStockCorrectionRequests,
    tenantInvoices,
    tenantClaims,
    tenantPayments,
    tenantPartyLedger,
    tenantCfsMarginLedger,
    tenantMarginPayoutRequests,
    tenantCreditNoteRequests,
    tenantSalesRepRemittanceLedger,
    tenantUsers,
  };

  return cachedTenantView;
}

export const useAppStore = () => {
  useSyncExternalStore(subscribeToStore, getStoreSnapshot);

  const allTenantsRaw = Array.isArray(memoryStore.tenants) && memoryStore.tenants.length > 0 ? memoryStore.tenants : [];
  const activeTenantId = memoryStore.activeTenantId || (allTenantsRaw[0]?.id || 'tenant_ms_enterprises');

  const {
    allTenants,
    activeTenant,
    activeTenantSettings,
    tenantCompanies,
    tenantDispatchPoints,
    tenantSkus,
    tenantBeats,
    tenantRetailers,
    tenantDistributors,
    tenantOrders,
    tenantPurchaseOrders,
    tenantInwardReceipts,
    tenantDispatchAllocations,
    tenantStockTransfers,
    tenantWorkflowNotifications,
    tenantStockLedger,
    tenantReturnableAssetLedger,
    tenantStockCorrectionRequests,
    tenantInvoices,
    tenantClaims,
    tenantPayments,
    tenantPartyLedger,
    tenantCfsMarginLedger,
    tenantMarginPayoutRequests,
    tenantCreditNoteRequests,
    tenantSalesRepRemittanceLedger,
    tenantUsers,
  } = getMemoizedTenantView(activeTenantId);

  const isMobileTerminalRole = (role?: UserRole | string): boolean => {
    return isMobileOnlyRole(role);
  };

  // Current authenticated user resolution (always prefer live memoryStore.users over stale saved session)
  const currentUser: User | null = (() => {
    if (!memoryStore.currentUserId) return null;
    const allUsers = memoryStore.users || [];
    const foundById = allUsers.find(
      (u) => u.id === memoryStore.currentUserId || u.firestore_doc_id === memoryStore.currentUserId
    );
    if (foundById) return foundById;

    const saved = getSavedSession();
    const targetMobile = sanitizeMobileNumber(saved?.user?.mobile_number || memoryStore.currentUserId || '');
    if (targetMobile) {
      const foundByMobile = allUsers.find(
        (u) => u.mobile_number && sanitizeMobileNumber(u.mobile_number) === targetMobile
      );
      if (foundByMobile) return foundByMobile;
    }

    if (
      saved?.user &&
      (saved.user.id === memoryStore.currentUserId ||
        saved.user.firestore_doc_id === memoryStore.currentUserId ||
        sanitizeMobileNumber(saved.user.mobile_number || '') === sanitizeMobileNumber(memoryStore.currentUserId))
    ) {
      return saved.user;
    }

    return null;
  })();

  const isAuthenticated = Boolean(memoryStore.authToken && (currentUser || memoryStore.currentUserId));
  const activeUserRole: UserRole = currentUser ? currentUser.role : (memoryStore.activeRole || 'ADMIN');

  return {
    // Raw state
    allTenants: allTenants,
    activeTenant,
    activeTenantId,
    activeTenantSettings,
    activeRole: activeUserRole,
    currentUser,
    isAuthenticated,
    authToken: memoryStore.authToken,
    isMobilePreview: false,
    theme: memoryStore.theme || ('dark' as AppTheme),
    setTheme: (newTheme: AppTheme) => {
      memoryStore.theme = newTheme;
      applyThemeToDOM(newTheme);
      persist();
    },
    toggleTheme: () => {
      const nextTheme: AppTheme = memoryStore.theme === 'light' ? 'dark' : 'light';
      memoryStore.theme = nextTheme;
      applyThemeToDOM(nextTheme);
      persist();
    },
    language: memoryStore.language || ('en' as AppLanguage),
    setLanguage: (newLang: AppLanguage) => {
      memoryStore.language = newLang;
      persist();
    },
    toggleLanguage: () => {
      const nextLang: AppLanguage = memoryStore.language === 'hi' ? 'en' : 'hi';
      memoryStore.language = nextLang;
      persist();
    },
    firebaseStatus: memoryStore.firebaseStatus,
    firebaseErrorMessage: memoryStore.firebaseErrorMessage,
    isSeeding: memoryStore.isSeeding,
    lastSyncedAt: memoryStore.lastSyncedAt,

    // Tenant-Scoped collections
    companies: tenantCompanies,
    dispatchPoints: tenantDispatchPoints,
    skus: tenantSkus,
    beats: tenantBeats,
    retailers: tenantRetailers,
    distributors: tenantDistributors,
    orders: tenantOrders,
    purchaseOrders: tenantPurchaseOrders,
    inwardReceipts: tenantInwardReceipts,
    dispatchAllocations: tenantDispatchAllocations,
    stockTransfers: tenantStockTransfers,
    workflowNotifications: tenantWorkflowNotifications,
    stockLedger: tenantStockLedger,
    returnableAssetLedger: tenantReturnableAssetLedger,
    stockCorrectionRequests: tenantStockCorrectionRequests,
    invoices: tenantInvoices,
    claims: tenantClaims,
    payments: tenantPayments,
    partyLedger: tenantPartyLedger,
    cfsMarginLedger: tenantCfsMarginLedger,
    marginPayoutRequests: tenantMarginPayoutRequests,
    creditNoteRequests: tenantCreditNoteRequests,
    salesRepRemittanceLedger: tenantSalesRepRemittanceLedger,
    users: tenantUsers,

    // Authentication Actions
    login: async (mobileNumber: string, password: string, rememberMe: boolean = true) => {
      const sanitized = sanitizeMobileNumber(mobileNumber);
      if (!sanitized || !password) {
        return { success: false, error: 'Registered mobile number and password are required.' };
      }

      if (!isValidMobileNumber(sanitized)) {
        return { success: false, error: 'Please enter a valid 10-digit mobile number.' };
      }

      // Check Rate Limit / Lockout
      const rateCheck = checkClientRateLimit(sanitized);
      if (rateCheck.isLocked) {
        return {
          success: false,
          error: `Too many failed attempts. Account temporarily locked for 30 minutes. Try again in ${rateCheck.remainingSeconds}s.`
        };
      }

      // 1. Primary: Authenticate via backend API (PBKDF2 verification + RBAC + signed session token)
      let backendReachable = false;
      try {
        const resp = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-client-platform': 'WEB' },
          body: JSON.stringify({ mobile_number: sanitized, password, client_platform: 'WEB' })
        });
        backendReachable = true;

        const data = await resp.json().catch(() => ({}));
        if (resp.status === 403 || data?.code === 'WEB_PORTAL_ACCESS_DENIED') {
          return {
            success: false,
            error: data?.error || 'Web Portal Access Restricted: This role is restricted strictly to the mobile application.'
          };
        }

        if (resp.ok && data.success && data.user) {
          const safeLoggedInUser = sanitizeUserForClient(data.user);
          if (isMobileTerminalRole(safeLoggedInUser.role)) {
            return { success: false, error: getWebPortalBlockedMessage(safeLoggedInUser.role) };
          }
          clearClientRateLimit(sanitized);
          const currentUsers = memoryStore.users || [];
          const existingIdx = currentUsers.findIndex(
            (u) => u.id === safeLoggedInUser.id || (u.mobile_number && sanitizeMobileNumber(u.mobile_number) === sanitized)
          );
          if (existingIdx >= 0) {
            const updatedUsers = [...currentUsers];
            updatedUsers[existingIdx] = sanitizeUserForClient({ ...updatedUsers[existingIdx], ...safeLoggedInUser });
            memoryStore.users = updatedUsers;
          } else {
            memoryStore.users = [safeLoggedInUser, ...currentUsers];
          }

          memoryStore.currentUserId = safeLoggedInUser.id;
          memoryStore.activeRole = safeLoggedInUser.role;
          memoryStore.activeTenantId = safeLoggedInUser.tenant_id;
          memoryStore.authToken = data.token;
          memoryStore.isMobilePreview = false;

          saveSession({
            token: data.token,
            user: safeLoggedInUser,
            expires_at: data.expires_at || new Date(Date.now() + 24 * 3600 * 1000).toISOString()
          }, rememberMe);

          persist();
          return { success: true, user: safeLoggedInUser };
        }

        // Backend explicitly rejected credentials or rate-limited
        if (!resp.ok) {
          return {
            success: false,
            error: data?.error || 'Invalid mobile number or password.'
          };
        }
      } catch (_networkErr) {
        backendReachable = false;
      }

      if (backendReachable) {
        return { success: false, error: 'Invalid mobile number or password.' };
      }

      return {
        success: false,
        error: 'Authentication server unreachable. Please check your connection and try again.'
      };
    },

    adminResetUserPassword: async (targetUserId: string, customPassword?: string): Promise<AdminResetUserPasswordResponse> => {
      const savedSess = getSavedSession();
      const activeUser =
        memoryStore.users.find((u) => u.id === memoryStore.currentUserId || u.firestore_doc_id === memoryStore.currentUserId) ||
        savedSess?.user ||
        null;
      const isCallerAdmin = activeUser
        ? activeUser.role === 'ADMIN'
        : memoryStore.activeRole === 'ADMIN';

      if (!isCallerAdmin) {
        return {
          success: false,
          error: 'Access Denied: Only administrators have permission to reset user passwords.'
        };
      }

      const targetUser = memoryStore.users.find((u) => u.id === targetUserId || u.firestore_doc_id === targetUserId);
      if (!targetUser) {
        return {
          success: false,
          error: `User account with ID "${targetUserId}" not found.`
        };
      }

      // Security Enforcement: Admin passwords CANNOT be reset from the web console UI
      if (targetUser.role === 'ADMIN') {
        return {
          success: false,
          error: 'Admin account passwords cannot be reset from the web console. For security compliance, Admin password resets can only be performed by the Dev Team via backend maintenance scripts.'
        };
      }

      const passwordToSet = customPassword ? customPassword.trim() : generateSecurePassword(14);
      const strength = validatePasswordStrength(passwordToSet);
      if (!strength.isValid) {
        return {
          success: false,
          error: strength.message || 'Password does not meet minimum security requirements.'
        };
      }

      const token = memoryStore.authToken || savedSess?.token || '';
      if (!token || !token.startsWith('sess_v1.')) {
        return {
          success: false,
          error: 'Active signed server session required. Please sign out and sign in again.'
        };
      }

      try {
        const resp = await fetch(`/api/admin/users/${targetUserId}/reset-password`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ new_password: passwordToSet })
        });

        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data.success) {
          return {
            success: true,
            message: data.message || `Password for ${targetUser.name} has been reset.`,
            new_password: data.new_password || passwordToSet,
            user: sanitizeUserForClient(targetUser)
          };
        }

        return {
          success: false,
          error: data?.error || `Password reset failed (HTTP ${resp.status}).`
        };
      } catch (_networkErr) {
        return {
          success: false,
          error: 'Authentication server unreachable. Password resets require a live backend connection.'
        };
      }
    },

    changeOwnPassword: async (
      currentPassword: string,
      newPassword: string
    ): Promise<{ success: boolean; message?: string; error?: string }> => {
      const savedSess = getSavedSession();
      const token = memoryStore.authToken || savedSess?.token || '';
      if (!token || !token.startsWith('sess_v1.')) {
        return {
          success: false,
          error: 'Active signed session required. Please sign out and sign in again.',
        };
      }

      const trimmedNew = newPassword.trim();
      const strength = validatePasswordStrength(trimmedNew);
      if (!strength.isValid) {
        return {
          success: false,
          error: strength.message || 'Password does not meet security requirements.',
        };
      }

      try {
        const resp = await fetch('/api/auth/change-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            current_password: currentPassword,
            new_password: trimmedNew,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data.success) {
          return {
            success: true,
            message: data.message || 'Password updated successfully.',
          };
        }
        return {
          success: false,
          error: data?.error || `Failed to update password (HTTP ${resp.status}).`,
        };
      } catch {
        return {
          success: false,
          error: 'Authentication server unreachable. Please verify your connection.',
        };
      }
    },

    requestPasswordReset: async (_mobileNumber: string) => {
      return {
        success: false,
        message: 'Self-service password reset is decommissioned. Please contact your Organization Admin.',
        sms_sent: false
      };
    },

    confirmPasswordReset: async (_mobileNumber: string, _token: string, _newPassword: string) => {
      return {
        success: false,
        message: 'Self-service password reset is decommissioned. Please contact your Organization Admin.'
      };
    },

    logout: async () => {
      try {
        if (memoryStore.authToken) {
          await fetch('/api/auth/logout', {
            method: 'POST',
            headers: { Authorization: `Bearer ${memoryStore.authToken}` }
          });
        }
      } catch (e) {
        // Ignore network errors on logout
      }
      memoryStore.currentUserId = null;
      memoryStore.authToken = null;
      clearSession();
      persist();
    },

    // Actions
    setActiveTenantId: (tenantId: string) => {
      memoryStore.activeTenantId = tenantId;
      persist();
    },

    setActiveRole: (role: UserRole) => {
      memoryStore.activeRole = role;
      persist();
    },

    setIsMobilePreview: (val: boolean) => {
      memoryStore.isMobilePreview = val;
      persist();
    },

    // Firestore Integration Controllers
    syncFromFirestore: async () => {
      if (!isFirebaseConfigured()) {
        memoryStore.firebaseStatus = 'STANDBY';
        memoryStore.firebaseErrorMessage = null;
        persist();
        return;
      }

      memoryStore.firebaseStatus = 'SYNCING';
      memoryStore.firebaseErrorMessage = null;
      persist();

      try {
        const fetchResult = await fetchAllFromFirestore();
        if (fetchResult.isPermissionDenied) {
          memoryStore.firebaseStatus = 'PERMISSION_DENIED';
          memoryStore.firebaseErrorMessage = fetchResult.errorMessage || 'Missing or insufficient permissions.';
        } else if (fetchResult.success && fetchResult.data && fetchResult.data.tenants && fetchResult.data.tenants.length > 0) {
          memoryStore.tenants = fetchResult.data.tenants;
          memoryStore.tenantSettings = { ...memoryStore.tenantSettings, ...fetchResult.data.tenantSettings };
          memoryStore.companies = fetchResult.data.companies;
          const dpSync = syncDispatchPointsForUsers(fetchResult.data.dispatchPoints, fetchResult.data.users);
          memoryStore.dispatchPoints = dpSync.updatedDispatchPoints;
          if (dpSync.changedDispatchPoints.length > 0) {
            dpSync.changedDispatchPoints.forEach((dp) => {
              saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dp.id, dp);
            });
          }
          memoryStore.skus = fetchResult.data.skus;
          memoryStore.retailers = fetchResult.data.retailers;
          memoryStore.distributors = fetchResult.data.distributors || [];
          memoryStore.inwardReceipts = fetchResult.data.inwardReceipts || [];
          reconcileRemoteInwardReceiptsToPOs(memoryStore.inwardReceipts);
          memoryStore.dispatchAllocations = fetchResult.data.dispatchAllocations || [];
          memoryStore.stockTransfers = fetchResult.data.stockTransfers || [];
          memoryStore.stockLedger = fetchResult.data.stockLedger;
          memoryStore.invoices = fetchResult.data.invoices;
          memoryStore.claims = fetchResult.data.claims;
          memoryStore.payments = fetchResult.data.payments;
          memoryStore.partyLedger = fetchResult.data.partyLedger || [];
          memoryStore.creditNoteRequests = fetchResult.data.creditNoteRequests || [];
          memoryStore.salesRepRemittanceLedger = fetchResult.data.salesRepRemittanceLedger || [];
          if (Array.isArray(fetchResult.data.workflowNotifications)) {
            const remoteIds = new Set(fetchResult.data.workflowNotifications.map((n) => n.id));
            const localOnly = (memoryStore.workflowNotifications || []).filter((n) => !remoteIds.has(n.id));
            memoryStore.workflowNotifications = [...fetchResult.data.workflowNotifications, ...localOnly]
              .sort((a, b) => new Date(b.timestamp || b.created_at || 0).getTime() - new Date(a.timestamp || a.created_at || 0).getTime())
              .slice(0, 200);
          }
          memoryStore.users = fetchResult.data.users;
          memoryStore.orders = (fetchResult.data.orders || []).map((ord) =>
            reconcileOrderAttribution(ord, memoryStore.users, memoryStore.distributors)
          );
          syncMissingOrderDebitLedgerEntries();
          memoryStore.orders.forEach((ord) => {
            if (isSalesRepOrderDispatchedForRemittance(ord)) {
              recordSalesRepStockPickupDebitIfMissing(ord, {
                actorName: ord.delivered_by || 'Dispatcher',
              });
            }
          });
          memoryStore.firebaseStatus = 'CONNECTED';
          memoryStore.firebaseErrorMessage = null;
          memoryStore.lastSyncedAt = new Date().toISOString();
          void runStartupPartyLedgerReconcile(true);
        } else {
          memoryStore.firebaseStatus = 'CONNECTED';
          memoryStore.firebaseErrorMessage = null;
          memoryStore.lastSyncedAt = new Date().toISOString();
        }
      } catch (e: any) {
        const isPermission = e?.message?.includes('Missing or insufficient permissions') || e?.code === 'permission-denied';
        memoryStore.firebaseStatus = isPermission ? 'PERMISSION_DENIED' : 'ERROR';
        memoryStore.firebaseErrorMessage = e?.message || 'Failed to sync from Firestore';
      }
      persist();
    },

    seedFirestore: async (force: boolean = false, onProgress?: (step: string, current: number, total: number) => void) => {
      if (!isFirebaseConfigured()) {
        return { success: false, message: 'Firebase is not configured yet. Add credentials in Settings or .env', count: 0 };
      }

      memoryStore.isSeeding = true;
      memoryStore.firebaseStatus = 'SYNCING';
      memoryStore.firebaseErrorMessage = null;
      persist();

      try {
        const result = await seedInitialFirestoreData(force, onProgress);
        if (result.success) {
          const fetchResult = await fetchAllFromFirestore();
          if (fetchResult.success && fetchResult.data) {
            memoryStore.tenants = fetchResult.data.tenants;
            memoryStore.tenantSettings = { ...memoryStore.tenantSettings, ...fetchResult.data.tenantSettings };
            memoryStore.companies = fetchResult.data.companies;
            memoryStore.dispatchPoints = fetchResult.data.dispatchPoints;
            memoryStore.skus = fetchResult.data.skus;
            memoryStore.retailers = fetchResult.data.retailers;
            memoryStore.orders = fetchResult.data.orders;
            memoryStore.stockLedger = fetchResult.data.stockLedger;
            memoryStore.invoices = fetchResult.data.invoices;
            memoryStore.claims = fetchResult.data.claims;
            memoryStore.payments = fetchResult.data.payments;
            memoryStore.users = fetchResult.data.users;
          }
          memoryStore.firebaseStatus = 'CONNECTED';
          memoryStore.firebaseErrorMessage = null;
          memoryStore.lastSyncedAt = new Date().toISOString();
        } else {
          const isPermission = result.error?.includes('permission-denied') || result.message.includes('PERMISSION DENIED');
          memoryStore.firebaseStatus = isPermission ? 'PERMISSION_DENIED' : 'ERROR';
          memoryStore.firebaseErrorMessage = result.message;
        }
        memoryStore.isSeeding = false;
        persist();
        return result;
      } catch (e: any) {
        const isPermission = e?.message?.includes('Missing or insufficient permissions') || e?.code === 'permission-denied';
        memoryStore.isSeeding = false;
        memoryStore.firebaseStatus = isPermission ? 'PERMISSION_DENIED' : 'ERROR';
        memoryStore.firebaseErrorMessage = e?.message || 'Seeding failed';
        persist();
        return { success: false, message: e?.message || 'Seeding failed', count: 0 };
      }
    },

    // Onboarding / Tenant Setup Actions
    addTenant: (tenant: Tenant, settings: TenantSettings) => {
      memoryStore.tenants = [tenant, ...memoryStore.tenants];
      memoryStore.tenantSettings[tenant.id] = settings;
      memoryStore.activeTenantId = tenant.id;
      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.TENANTS, tenant.id, tenant);
        saveRecordToFirestore(COLLECTIONS.TENANT_SETTINGS, tenant.id, settings);
      }
    },

    updateTenantBranding: (tenantId: string, updates: Partial<Tenant>) => {
      memoryStore.tenants = memoryStore.tenants.map((t) =>
        t.id === tenantId ? { ...t, ...updates } : t
      );
      persist();

      if (isFirebaseConfigured()) {
        const updated = memoryStore.tenants.find((t) => t.id === tenantId);
        if (updated) saveRecordToFirestore(COLLECTIONS.TENANTS, tenantId, updated);
      }
    },

    updateTenantSettings: (tenantId: string, updates: Partial<TenantSettings>) => {
      const existing = memoryStore.tenantSettings[tenantId] || {
        tenant_id: tenantId,
        credit_limit_default: DEFAULT_PARTY_CREDIT_LIMIT,
        credit_days_threshold: 15,
        claim_recoverable_days: 45,
        stock_count_frequency: 'WEEKLY',
        accounting_integration: 'ZOHO',
        accounting_sync_status: 'SYNCED',
        enabled_channels: ['GT', 'MT', 'INSTITUTIONAL', 'ECOMMERCE', 'DIRECT'],
        require_stock_gate: true,
      };
      const finalSettings = { ...existing, ...updates };
      memoryStore.tenantSettings[tenantId] = finalSettings;
      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.TENANT_SETTINGS, tenantId, finalSettings);
      }
    },

    // Company CRUD
    addCompany: (company: Company) => {
      const normalizedCompany: Company = {
        ...company,
        logo_url: typeof company.logo_url === 'string' && company.logo_url.trim() ? company.logo_url.trim() : null,
      };
      memoryStore.companies = [normalizedCompany, ...memoryStore.companies];
      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.COMPANIES, normalizedCompany.id, normalizedCompany);
      }
    },

    updateCompany: (companyId: string, updates: Partial<Company>) => {
      const sanitizedUpdates: Partial<Company> = { ...updates };
      if ('logo_url' in updates) {
        sanitizedUpdates.logo_url =
          typeof updates.logo_url === 'string' && updates.logo_url.trim()
            ? updates.logo_url.trim()
            : null;
      }
      memoryStore.companies = memoryStore.companies.map((c) =>
        c.id === companyId ? { ...c, ...sanitizedUpdates } : c
      );
      persist();

      if (isFirebaseConfigured()) {
        const updated = memoryStore.companies.find((c) => c.id === companyId);
        if (updated) saveRecordToFirestore(COLLECTIONS.COMPANIES, companyId, updated);
      }
    },

    deleteCompany: (companyId: string) => {
      memoryStore.companies = memoryStore.companies.filter((c) => c.id !== companyId);
      persist();

      if (isFirebaseConfigured()) {
        deleteRecordFromFirestore(COLLECTIONS.COMPANIES, companyId);
      }
    },

    bulkUpsertCompanies: (incomingCompanies: Company[]) => {
      const existingMap = new Map(memoryStore.companies.map((c) => [c.code.toUpperCase(), c]));
      const updatedList: Company[] = [...memoryStore.companies];

      incomingCompanies.forEach((inc) => {
        const key = inc.code.toUpperCase();
        const incomingLogo =
          inc.logo_url !== undefined
            ? (typeof inc.logo_url === 'string' && inc.logo_url.trim() ? inc.logo_url.trim() : null)
            : undefined;
        if (existingMap.has(key)) {
          const idx = updatedList.findIndex((c) => c.code.toUpperCase() === key);
          if (idx !== -1) {
            updatedList[idx] = {
              ...updatedList[idx],
              ...inc,
              id: updatedList[idx].id,
              logo_url: incomingLogo !== undefined ? incomingLogo : (updatedList[idx].logo_url ?? null),
            };
          }
        } else {
          updatedList.unshift({
            ...inc,
            logo_url: incomingLogo ?? null,
          });
        }
      });

      memoryStore.companies = updatedList;
      persist();

      if (isFirebaseConfigured()) {
        incomingCompanies.forEach((inc) => {
          const finalRecord = memoryStore.companies.find(
            (c) => c.code.toUpperCase() === inc.code.toUpperCase()
          );
          if (finalRecord) {
            saveRecordToFirestore(COLLECTIONS.COMPANIES, finalRecord.id, finalRecord);
          }
        });
      }
    },

    // Dispatch Point CRUD
    addDispatchPoint: (dp: DispatchPoint) => {
      const normalizedDp = normalizeDispatchPoint(dp, dp.id);
      const dpSynced =
        syncDispatchPointsForUsers([normalizedDp], memoryStore.users, [normalizedDp.id]).updatedDispatchPoints[0] ||
        normalizedDp;
      memoryStore.dispatchPoints = [dpSynced, ...memoryStore.dispatchPoints];
      persist();

      fetch('/api/dispatch-points', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dpSynced),
      }).catch((err) => console.warn('[DB SYNC] Failed to create dispatch point in backend DB:', err));

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dpSynced.id, dpSynced);
      }
    },

    updateDispatchPoint: (dpId: string, updates: Partial<DispatchPoint>) => {
      let updatedDp: DispatchPoint | undefined;
      memoryStore.dispatchPoints = memoryStore.dispatchPoints.map((dp) => {
        if (dp.id === dpId) {
          updatedDp = normalizeDispatchPoint({ ...dp, ...updates, id: dpId }, dpId);
          return updatedDp;
        }
        return dp;
      });
      persist();

      if (updatedDp) {
        fetch(`/api/dispatch-points/${encodeURIComponent(dpId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updatedDp),
        }).catch((err) => console.warn('[DB SYNC] Failed to update dispatch point in backend DB:', err));

        if (isFirebaseConfigured()) {
          saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dpId, updatedDp);
        }
      }
    },

    deleteDispatchPoint: (dpId: string) => {
      memoryStore.dispatchPoints = memoryStore.dispatchPoints.filter((dp) => dp.id !== dpId);
      persist();

      fetch(`/api/dispatch-points/${encodeURIComponent(dpId)}`, {
        method: 'DELETE',
      }).catch((err) => console.warn('[DB SYNC] Failed to delete dispatch point from backend DB:', err));

      if (isFirebaseConfigured()) {
        deleteRecordFromFirestore(COLLECTIONS.DISPATCH_POINTS, dpId);
      }
    },

    // SKU CRUD
    addSKU: (sku: SKU) => {
      memoryStore.skus = [sku, ...memoryStore.skus];
      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.SKUS, sku.id, sku);
      }
    },

    updateSKU: (skuId: string, updates: Partial<SKU>) => {
      memoryStore.skus = memoryStore.skus.map((s) =>
        s.id === skuId ? { ...s, ...updates } : s
      );
      persist();

      if (isFirebaseConfigured()) {
        const updated = memoryStore.skus.find((s) => s.id === skuId);
        if (updated) saveRecordToFirestore(COLLECTIONS.SKUS, skuId, updated);
      }
    },

    deleteSKU: (skuId: string) => {
      memoryStore.skus = memoryStore.skus.filter((s) => s.id !== skuId);
      persist();

      if (isFirebaseConfigured()) {
        deleteRecordFromFirestore(COLLECTIONS.SKUS, skuId);
      }
    },

    bulkUpsertSKUs: (incomingSkus: SKU[]) => {
      const OPTIONAL_PRESERVED_KEYS: Array<keyof SKU> = [
        'claim_scheme_id',
        'backend_margin_rate',
        'backend_margin_per_unit',
        'claim_formula_mode',
        'effective_from',
        'effective_to',
        'sku_type',
        'is_returnable_asset',
        'asset_deposit_value',
        'is_tax_inclusive',
        'is_claim_eligible',
      ];
      const existingMap = new Map<string, SKU>();
      memoryStore.skus.forEach((s) => {
        existingMap.set(s.code.toUpperCase(), s);
      });

      incomingSkus.forEach((inc) => {
        const key = inc.code.toUpperCase();
        if (existingMap.has(key)) {
          const old = existingMap.get(key)!;
          const merged: SKU = { ...old, id: old.id };
          const mergedRecord = merged as unknown as Record<string, unknown>;
          const incRecord = inc as unknown as Record<string, unknown>;
          (Object.keys(inc) as Array<keyof SKU>).forEach((field) => {
            if (field === 'id') return;
            const value = incRecord[field];
            if (OPTIONAL_PRESERVED_KEYS.includes(field)) {
              if (value !== undefined) {
                mergedRecord[field] = value;
              }
            } else if (value !== undefined) {
              mergedRecord[field] = value;
            }
          });
          existingMap.set(key, merged);
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.SKUS, old.id, merged);
        } else {
          existingMap.set(key, inc);
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.SKUS, inc.id, inc);
        }
      });

      memoryStore.skus = Array.from(existingMap.values());
      persist();
    },

    // Beat CRUD
    addBeat: (beat: Beat) => {
      memoryStore.beats = [beat, ...memoryStore.beats];
      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.BEATS, beat.id, beat);
      }
    },

    updateBeat: (beatId: string, updatedFields: Partial<Beat>) => {
      memoryStore.beats = memoryStore.beats.map((b) =>
        b.id === beatId ? { ...b, ...updatedFields } : b
      );

      // If beat name changed, also update beat_name in all retailers belonging to this beat
      if (updatedFields.name) {
        memoryStore.retailers = memoryStore.retailers.map((r) => {
          if (r.beat_id === beatId) {
            const updatedR = { ...r, beat_name: updatedFields.name! };
            if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.RETAILERS, r.id, updatedR);
            return updatedR;
          }
          return r;
        });
      }

      persist();

      if (isFirebaseConfigured()) {
        const updated = memoryStore.beats.find((b) => b.id === beatId);
        if (updated) saveRecordToFirestore(COLLECTIONS.BEATS, beatId, updated);
      }
    },

    deleteBeat: (beatId: string) => {
      memoryStore.beats = memoryStore.beats.filter((b) => b.id !== beatId);

      // Unassign retailers that were on this beat
      memoryStore.retailers = memoryStore.retailers.map((r) => {
        if (r.beat_id === beatId) {
          const updatedR = { ...r, beat_id: undefined, beat_name: 'Unassigned' };
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.RETAILERS, r.id, updatedR);
          return updatedR;
        }
        return r;
      });

      persist();

      if (isFirebaseConfigured()) {
        deleteRecordFromFirestore(COLLECTIONS.BEATS, beatId);
      }
    },

    // Assign / Reassign Retailer to a Beat (enforces strict 1:1 outlet-to-beat relationship)
    assignRetailerToBeat: (retailerId: string, beatId: string) => {
      const targetBeat = memoryStore.beats.find((b) => b.id === beatId);
      if (!targetBeat) return;

      memoryStore.retailers = memoryStore.retailers.map((r) => {
        if (r.id === retailerId) {
          const updated = {
            ...r,
            beat_id: targetBeat.id,
            beat_name: targetBeat.name,
          };
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.RETAILERS, r.id, updated);
          return updated;
        }
        return r;
      });

      // Update retailer_ids arrays in beats
      memoryStore.beats = memoryStore.beats.map((b) => {
        if (b.id === beatId) {
          const currentIds = new Set(b.retailer_ids || []);
          currentIds.add(retailerId);
          const updatedB = { ...b, retailer_ids: Array.from(currentIds) };
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.BEATS, b.id, updatedB);
          return updatedB;
        } else if (b.retailer_ids && b.retailer_ids.includes(retailerId)) {
          // Remove from previous beat (strict 1:1 FMCG mapping)
          const updatedB = { ...b, retailer_ids: b.retailer_ids.filter((id) => id !== retailerId) };
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.BEATS, b.id, updatedB);
          return updatedB;
        }
        return b;
      });

      persist();
    },

    // Assign or update beats assigned to a Commission Agent (1 Agent -> N Beats)
    assignBeatsToAgent: (agentId: string, beatIds: string[]) => {
      const agent = memoryStore.users.find((u) => u.id === agentId);
      if (!agent) return;

      const agentName = agent.name;

      // 1. Update all beats in the store:
      memoryStore.beats = memoryStore.beats.map((b) => {
        const isSelected = beatIds.includes(b.id);
        const wasAssignedToThisAgent = b.assigned_agent_id === agentId;

        if (isSelected) {
          // Assign to this agent
          const updatedBeat = {
            ...b,
            assigned_agent_id: agentId,
            assigned_agent_name: agentName,
            updated_at: new Date().toISOString(),
          };
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.BEATS, b.id, updatedBeat);
          return updatedBeat;
        } else if (wasAssignedToThisAgent) {
          // Unassign from this agent
          const updatedBeat = {
            ...b,
            assigned_agent_id: undefined,
            assigned_agent_name: undefined,
            updated_at: new Date().toISOString(),
          };
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.BEATS, b.id, updatedBeat);
          return updatedBeat;
        }
        return b;
      });

      // 2. Update user record
      const primaryBeat = memoryStore.beats.find((b) => beatIds.includes(b.id));
      memoryStore.users = memoryStore.users.map((u) => {
        if (u.id === agentId) {
          const updatedUser = {
            ...u,
            assigned_beat_ids: beatIds,
            beat_id: primaryBeat ? primaryBeat.id : null,
            beat_name: primaryBeat ? primaryBeat.name : null,
          };
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.USERS, u.id, updatedUser);
          return updatedUser;
        }
        return u;
      });

      persist();
    },

    // Retailer CRUD
    addRetailer: (retailer: Retailer) => {
      // Sync beat 1:1 relationship if retailer has beat_id
      if (retailer.beat_id) {
        const beat = memoryStore.beats.find((b) => b.id === retailer.beat_id);
        if (beat) {
          retailer.beat_name = beat.name;
          // Add retailer ID to beat
          memoryStore.beats = memoryStore.beats.map((b) => {
            if (b.id === retailer.beat_id) {
              const currentIds = new Set(b.retailer_ids || []);
              currentIds.add(retailer.id);
              const updatedB = { ...b, retailer_ids: Array.from(currentIds) };
              if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.BEATS, b.id, updatedB);
              return updatedB;
            }
            return b;
          });
        }
      }

      memoryStore.retailers = [retailer, ...memoryStore.retailers];
      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.RETAILERS, retailer.id, retailer);
      }
    },

    updateRetailer: (id: string, updatedFields: Partial<Retailer>) => {
      // Handle beat reassignment if beat_id is changed
      if (updatedFields.beat_id !== undefined) {
        const newBeat = memoryStore.beats.find((b) => b.id === updatedFields.beat_id);
        if (newBeat) {
          updatedFields.beat_name = newBeat.name;
        }
        // Remove from old beat, add to new beat
        memoryStore.beats = memoryStore.beats.map((b) => {
          if (b.id === updatedFields.beat_id) {
            const currentIds = new Set(b.retailer_ids || []);
            currentIds.add(id);
            const updatedB = { ...b, retailer_ids: Array.from(currentIds) };
            if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.BEATS, b.id, updatedB);
            return updatedB;
          } else if (b.retailer_ids && b.retailer_ids.includes(id)) {
            const updatedB = { ...b, retailer_ids: b.retailer_ids.filter((rid) => rid !== id) };
            if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.BEATS, b.id, updatedB);
            return updatedB;
          }
          return b;
        });
      }

      memoryStore.retailers = memoryStore.retailers.map((r) =>
        r.id === id ? { ...r, ...updatedFields } : r
      );
      persist();

      if (isFirebaseConfigured()) {
        const updated = memoryStore.retailers.find((r) => r.id === id);
        if (updated) saveRecordToFirestore(COLLECTIONS.RETAILERS, id, updated);
      }
    },

    updateRetailerStatus: (id: string, status: Retailer['phase_status']) => {
      memoryStore.retailers = memoryStore.retailers.map((r) =>
        r.id === id ? { ...r, phase_status: status } : r
      );
      persist();

      if (isFirebaseConfigured()) {
        const updated = memoryStore.retailers.find((r) => r.id === id);
        if (updated) saveRecordToFirestore(COLLECTIONS.RETAILERS, id, updated);
      }
    },

    deleteRetailer: (id: string) => {
      memoryStore.retailers = memoryStore.retailers.filter((r) => r.id !== id);
      memoryStore.beats = (memoryStore.beats || []).map((b) => {
        if (b.retailer_ids && b.retailer_ids.includes(id)) {
          const updatedB = { ...b, retailer_ids: b.retailer_ids.filter((rid) => rid !== id) };
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.BEATS, b.id, updatedB);
          return updatedB;
        }
        return b;
      });
      persist();

      if (isFirebaseConfigured()) {
        deleteRecordFromFirestore(COLLECTIONS.RETAILERS, id);
      }
    },

    // Distributor & Institutional Management
    addDistributor: (distributor: DistributorInstitution) => {
      memoryStore.distributors = [distributor, ...(memoryStore.distributors || [])];
      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.DISTRIBUTORS, distributor.id, distributor);
      }
    },

    updateDistributor: async (
      id: string,
      updatedFields: Partial<DistributorInstitution>
    ): Promise<{ success: boolean; error?: string }> => {
      const previousDistributors = memoryStore.distributors;
      const previousUsers = memoryStore.users;
      const previousOrders = memoryStore.orders;
      const previousAllocations = memoryStore.dispatchAllocations;

      const hasBeChange = Object.prototype.hasOwnProperty.call(updatedFields, 'billing_executive_id');
      const normalizedBeId = hasBeChange
        ? updatedFields.billing_executive_id
          ? resolveEffectiveBEId(updatedFields.billing_executive_id, memoryStore.users || []) ||
            updatedFields.billing_executive_id
          : null
        : undefined;
      const effectiveUpdates: Partial<DistributorInstitution> = hasBeChange
        ? { ...updatedFields, billing_executive_id: normalizedBeId }
        : updatedFields;

      let updatedDistributor: DistributorInstitution | undefined;
      memoryStore.distributors = (memoryStore.distributors || []).map((d) => {
        if (d.id === id) {
          updatedDistributor = { ...d, ...effectiveUpdates };
          return updatedDistributor;
        }
        return d;
      });

      if (!updatedDistributor) {
        return { success: false, error: 'Distributor not found.' };
      }

      const syncTasks: Array<Promise<SyncPersistenceOutcome>> = [];
      if (hasBeChange) {
        syncTasks.push(
          ...syncDeskOwnershipForParties([id], normalizedBeId ?? null, {
            syncUsers: true,
            syncDistributors: false,
            persistDistIds: new Set([id]),
          })
        );
      }

      persist();

      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      const distTenantId = updatedDistributor.tenant_id || memoryStore.activeTenantId;
      const distPayload = { ...updatedDistributor, tenant_id: distTenantId };

      if (activeToken) {
        syncTasks.push(
          fetch(`/api/distributors/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${activeToken}`,
            },
            body: JSON.stringify(effectiveUpdates),
          })
            .then(async (res) => {
              if (!res.ok) {
                const errBody = await res.json().catch(() => null);
                const msg = errBody?.error || `Failed to update distributor (HTTP ${res.status}).`;
                console.warn('[DB SYNC] PATCH /api/distributors rejected:', res.status, msg);
                return { label: `API distributors/${id}`, ok: false, error: msg };
              }
              return { label: `API distributors/${id}`, ok: true };
            })
            .catch((err) => {
              console.warn('[DB SYNC] Failed to update distributor in backend DB:', err);
              return {
                label: `API distributors/${id}`,
                ok: false,
                error: err instanceof Error ? err.message : 'Network error updating distributor.',
              };
            })
        );
      }

      if (isFirebaseConfigured()) {
        syncTasks.push(
          saveRecordToFirestore(COLLECTIONS.DISTRIBUTORS, id, distPayload).then((ok) => ({
            label: `Firestore distributors/${id}`,
            ok,
            error: ok ? undefined : `Failed to persist distributor ${updatedDistributor?.name || id} to Firestore.`,
          }))
        );
      }

      if (syncTasks.length > 0) {
        const results = await Promise.allSettled(syncTasks);
        const failures: string[] = [];
        for (const r of results) {
          if (r.status === 'rejected') {
            failures.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
          } else if (!r.value.ok) {
            failures.push(r.value.error || `Persistence failed: ${r.value.label}`);
          }
        }
        if (failures.length > 0) {
          memoryStore.distributors = previousDistributors;
          memoryStore.users = previousUsers;
          memoryStore.orders = previousOrders;
          memoryStore.dispatchAllocations = previousAllocations;
          persist();
          return { success: false, error: failures[0] };
        }
      }

      return { success: true };
    },

    updateDistributorStatus: (id: string, status: DistributorInstitution['phase_status']) => {
      memoryStore.distributors = (memoryStore.distributors || []).map((d) =>
        d.id === id ? { ...d, phase_status: status } : d
      );
      persist();

      if (isFirebaseConfigured()) {
        const updated = memoryStore.distributors.find((d) => d.id === id);
        if (updated) saveRecordToFirestore(COLLECTIONS.DISTRIBUTORS, id, updated);
      }
    },

    deleteDistributor: (id: string) => {
      memoryStore.distributors = (memoryStore.distributors || []).filter((d) => d.id !== id);
      persist();

      if (isFirebaseConfigured()) {
        deleteRecordFromFirestore(COLLECTIONS.DISTRIBUTORS, id);
      }
    },

    // Order Punching & Editing (with Dynamic Multi-Dispatch Point Splitting)
    addOrder: (order: Order): Order[] => {
      // Strict BE assignment from creator user (CFS, SE, Distributor) or distributor client, routed through active delegate (no hardcoded fallback)
      let assignedBE: string | null | undefined = order.billing_executive_id || null;
      if (!assignedBE) {
        const creator = memoryStore.users.find(
          (u) => u.id === order.created_by_user_id || u.id === order.commission_agent_id
        );
        if (creator?.billing_executive_id) {
          assignedBE = creator.billing_executive_id;
        } else if (order.retailer_id) {
          const dist = (memoryStore.distributors || []).find((d) => d.id === order.retailer_id);
          if (dist?.billing_executive_id) {
            assignedBE = dist.billing_executive_id;
          }
        }
      }
      assignedBE = resolveEffectiveBEId(assignedBE, memoryStore.users);

      const linesWithOrderedQty = (order.lines || []).map((l) => ({
        ...l,
        ordered_qty: l.ordered_qty ?? l.quantity,
      }));
      const inclusiveCalc = recalculateOrderInclusiveTax(linesWithOrderedQty, memoryStore.skus || [], {
        useVerifiedQty: false,
      });

      const originalSnapshots: OrderItemSnapshot[] =
        Array.isArray(order.original_items) && order.original_items.length > 0
          ? order.original_items
          : inclusiveCalc.lines.map((l) => ({
              line_id: l.id,
              sku_id: l.sku_id,
              sku_name: l.sku_name,
              quantity: l.quantity,
              unit_price: l.unit_price,
              total: l.total,
              company_id: l.company_id,
            }));

      const effectiveOrder: Order = reconcileOrderAttribution(
        {
          ...order,
          lines: inclusiveCalc.lines,
          original_items: originalSnapshots,
          total_amount: inclusiveCalc.totalAmount || order.total_amount,
          original_total_amount: order.original_total_amount || inclusiveCalc.totalAmount || order.total_amount,
          total_payable: inclusiveCalc.totalAmount || order.total_payable || order.total_amount,
          tax_amount: inclusiveCalc.taxAmount,
          gst_amount: inclusiveCalc.taxAmount,
          taxable_subtotal: inclusiveCalc.taxableSubtotal,
          gross_subtotal: inclusiveCalc.taxableSubtotal,
          is_tax_inclusive: true,
          billing_executive_id: assignedBE || null,
        },
        memoryStore.users,
        memoryStore.distributors
      );

      const existingDuplicates = findDuplicateOrders(memoryStore.orders, effectiveOrder);
      if (existingDuplicates.length > 0) {
        return existingDuplicates;
      }

      const tenantDps = (memoryStore.dispatchPoints || []).filter((dp) => dp.tenant_id === effectiveOrder.tenant_id);
      const splitOrders = splitOrderByDispatchPoint(
        effectiveOrder,
        memoryStore.companies || [],
        memoryStore.skus || [],
        tenantDps.length > 0 ? tenantDps : (memoryStore.dispatchPoints || [])
      );

      // Enrich each split order with live credit exposure snapshot (zeroed & untracked for SALES_EXECUTIVE non-credit orders)
      const enrichedSplitOrders: Order[] = [];
      for (const rawSplit of splitOrders) {
        const exp = resolveOrderCreditExposure({
          order: rawSplit,
          retailers: memoryStore.retailers,
          distributors: memoryStore.distributors,
          users: memoryStore.users,
          orders: [...enrichedSplitOrders, ...memoryStore.orders],
          invoices: memoryStore.invoices,
          payments: memoryStore.payments,
          defaultCreditLimit: memoryStore.tenantSettings?.[rawSplit.tenant_id]?.credit_limit_default ?? DEFAULT_PARTY_CREDIT_LIMIT,
        });
        enrichedSplitOrders.push({
          ...rawSplit,
          client_request_id: effectiveOrder.client_request_id || rawSplit.client_request_id || null,
          credit_limit_exceeded: exp.creditTracked === false ? false : exp.isExceeded,
          exposure_variance: exp.creditTracked === false ? 0 : exp.fundShortage,
          approved_credit_limit_snapshot: exp.creditTracked === false ? 0 : exp.creditLimit,
          retailer_outstanding_snapshot: exp.creditTracked === false ? 0 : exp.priorUnpaidOrders,
        });
      }

      // Apply optimistic in-memory update synchronously (<20ms) so UI updates & modal closes immediately
      memoryStore.orders = [...enrichedSplitOrders, ...memoryStore.orders];

      // Reserve credit & record ORDER_DEBIT in party_ledger + sync dispatch allocation synchronously in memory
      enrichedSplitOrders.forEach((splitOrd) => {
        syncPartyCreditAndWriteLedger({
          tenantId: splitOrd.tenant_id,
          partyId: splitOrd.retailer_id,
          partyName: splitOrd.retailer_name_raw,
          entryType: 'ORDER_DEBIT',
          order: splitOrd,
          debitAmount: splitOrd.total_amount,
          creditAmount: 0,
          notes: `Order #${splitOrd.order_number} placed (${splitOrd.status}) — credit reserved`,
          actorUserId: splitOrd.created_by_user_id || splitOrd.commission_agent_id,
          actorName: splitOrd.order_raiser_name || splitOrd.commission_agent_name,
        });
        syncDispatchAllocationForOrder(splitOrd);
      });

      persist();

      // Dispatch all remote persistence writes concurrently in the background with failure reconciliation
      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      const firebaseReady = isFirebaseConfigured();
      const writeTasks: Array<{
        kind: 'server' | 'firestore';
        order: Order;
        promise: Promise<{ ok: boolean; status?: number; error?: string; canonicalOrders?: Order[]; duplicate?: boolean }>;
      }> = [];

      enrichedSplitOrders.forEach((splitOrd) => {
        writeTasks.push({
          kind: 'server',
          order: splitOrd,
          promise: fetch('/api/orders', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
            },
            body: JSON.stringify(splitOrd),
          }).then(async (res) => {
            const body = await res.json().catch(() => null);
            if (!res.ok) {
              const errMsg = body?.error || `HTTP ${res.status}`;
              console.warn('[DB SYNC] Server rejected POST /api/orders:', errMsg);
              return { ok: false, status: res.status, error: errMsg };
            }
            return {
              ok: true,
              status: res.status,
              canonicalOrders: Array.isArray(body?.orders) ? (body.orders as Order[]) : undefined,
              duplicate: Boolean(body?.duplicate),
            };
          }),
        });

        if (firebaseReady) {
          writeTasks.push({
            kind: 'firestore',
            order: splitOrd,
            promise: saveRecordToFirestore(COLLECTIONS.ORDERS, splitOrd.id, splitOrd).then((saved) => ({
              ok: saved,
              error: saved ? undefined : 'Firestore write failed or permission denied.',
            })),
          });
        }
      });

      if (writeTasks.length > 0) {
        Promise.allSettled(writeTasks.map((t) => t.promise)).then((results) => {
          const failedServerHard: Array<{ orderId: string; status?: number; error?: string }> = [];
          const failureMessages: string[] = [];
          let reconciledAnyDuplicate = false;

          results.forEach((res, idx) => {
            const task = writeTasks[idx];
            if (res.status === 'rejected') {
              const errText = res.reason?.message || String(res.reason || 'Network error');
              console.warn(`[DB SYNC] Background ${task.kind} write rejected for ${task.order.order_number}:`, errText);
              failureMessages.push(`${task.kind === 'server' ? 'Server' : 'Firestore'} (${task.order.order_number}): ${errText}`);
              return;
            }
            const val = res.value;
            if (!val.ok) {
              failureMessages.push(`${task.kind === 'server' ? 'Server' : 'Firestore'} (${task.order.order_number}): ${val.error || 'Write failed'}`);
              if (task.kind === 'server' && val.status && [400, 403, 409].includes(val.status)) {
                failedServerHard.push({ orderId: task.order.id, status: val.status, error: val.error });
              }
              return;
            }
            if (task.kind === 'server' && val.duplicate && val.canonicalOrders && val.canonicalOrders.length > 0) {
              const canonicalById = new Map(val.canonicalOrders.map((co) => [co.id, co]));
              const optimisticId = task.order.id;
              const nextOrders = memoryStore.orders.filter((o) => o.id !== optimisticId && !canonicalById.has(o.id));
              memoryStore.orders = [...val.canonicalOrders, ...nextOrders];
              reconciledAnyDuplicate = true;
            }
          });

          if (failedServerHard.length > 0) {
            const failedIds = new Set(failedServerHard.map((f) => f.orderId));
            memoryStore.orders = memoryStore.orders.filter((o) => !failedIds.has(o.id));
          }

          if (failureMessages.length > 0) {
            const summary = `Order sync failed — ${failureMessages[0]}`;
            memoryStore.firebaseErrorMessage = summary;
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('gropulse:sync-error', { detail: { message: summary, failures: failureMessages } }));
            }
            persist();
          } else if (reconciledAnyDuplicate) {
            persist();
          }
        });
      }

      return enrichedSplitOrders;
    },

    updateOrder: (orderId: string, updatedOrder: Partial<Order>) => {
      const prevOrder = memoryStore.orders.find((o) => o.id === orderId);
      if (prevOrder) {
        const touchesLineStructure =
          updatedOrder.lines !== undefined ||
          (updatedOrder as any).items !== undefined ||
          updatedOrder.total_amount !== undefined;
        if (
          memoryStore.activeRole === 'BILLING' &&
          touchesLineStructure &&
          !resolveOrderPrePoEditable(prevOrder.status)
        ) {
          console.warn(
            `[STAGE 2 LOCK] Blocked BILLING line/quantity/amount edit on order ${prevOrder.order_number} (${prevOrder.status}).`
          );
          return;
        }
        if (memoryStore.activeRole === 'ORDER_PUNCHER' && touchesLineStructure) {
          console.warn(
            `[STAGE 3 LOCK] Blocked ORDER_PUNCHER line/quantity/rate edit on order ${prevOrder.order_number}.`
          );
          return;
        }
      }

      memoryStore.orders = memoryStore.orders.map((o) =>
        o.id === orderId ? { ...o, ...updatedOrder } : o
      );

      const fullOrder = memoryStore.orders.find((o) => o.id === orderId);
      if (prevOrder && fullOrder) {
        if (prevOrder.status !== 'CANCELLED' && fullOrder.status === 'CANCELLED') {
          syncPartyCreditAndWriteLedger({
            tenantId: fullOrder.tenant_id,
            partyId: fullOrder.retailer_id,
            partyName: fullOrder.retailer_name_raw,
            entryType: 'ORDER_CANCELLATION_REVERSAL',
            ledgerId: `pl_cancel_${fullOrder.id}`,
            order: fullOrder,
            debitAmount: 0,
            creditAmount: prevOrder.total_amount,
            notes: `Order #${fullOrder.order_number} cancelled — reserved credit released`,
          });
        } else if (fullOrder.status !== 'CANCELLED' && updatedOrder.total_amount !== undefined && updatedOrder.total_amount !== prevOrder.total_amount) {
          const delta = Number(fullOrder.total_amount) - Number(prevOrder.total_amount);
          syncPartyCreditAndWriteLedger({
            tenantId: fullOrder.tenant_id,
            partyId: fullOrder.retailer_id,
            partyName: fullOrder.retailer_name_raw,
            entryType: 'ORDER_AMEND_ADJUSTMENT',
            order: fullOrder,
            debitAmount: delta > 0 ? delta : 0,
            creditAmount: delta < 0 ? Math.abs(delta) : 0,
            notes: `Order #${fullOrder.order_number} amended from ₹${prevOrder.total_amount.toLocaleString('en-IN')} to ₹${fullOrder.total_amount.toLocaleString('en-IN')}`,
          });
        } else {
          syncPartyCreditAndWriteLedger({
            tenantId: fullOrder.tenant_id,
            partyId: fullOrder.retailer_id,
            partyName: fullOrder.retailer_name_raw,
            order: fullOrder,
          });
        }
        publishAccountSummaryForUserIds(
          [fullOrder.created_by_user_id, fullOrder.commission_agent_id],
          fullOrder.tenant_id
        );
        if (isSalesRepOrderDispatchedForRemittance(fullOrder)) {
          recordSalesRepStockPickupDebitIfMissing(fullOrder, {
            actorUserId: memoryStore.currentUserId || undefined,
            actorName: 'Order Update',
          });
        }
      }

      persist();

      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        },
        body: JSON.stringify(updatedOrder),
      })
        .then(async (resp) => {
          if (!resp.ok) {
            const body = await resp.json().catch(() => null);
            if (resp.status === 409 && body?.liveOrder) {
              memoryStore.orders = memoryStore.orders.map((o) =>
                o.id === orderId ? { ...o, ...body.liveOrder, id: o.id } : o
              );
            } else if (prevOrder) {
              memoryStore.orders = memoryStore.orders.map((o) => (o.id === orderId ? prevOrder : o));
            }
            const reconciled = memoryStore.orders.find((o) => o.id === orderId);
            if (reconciled) syncDispatchAllocationForOrder(reconciled);
            persist();
            console.warn(`[DB SYNC] updateOrder rejected (HTTP ${resp.status}):`, body?.error || 'Rolled back stale local edit.');
          } else {
            const body = await resp.json().catch(() => null);
            if (body?.order) {
              memoryStore.orders = memoryStore.orders.map((o) => (o.id === orderId ? body.order : o));
              syncDispatchAllocationForOrder(body.order);
              persist();
            }
          }
        })
        .catch((err) => {
          if (prevOrder) {
            memoryStore.orders = memoryStore.orders.map((o) => (o.id === orderId ? prevOrder : o));
            syncDispatchAllocationForOrder(prevOrder);
            persist();
          }
          console.warn('[DB SYNC] Failed to update order in server database (rolled back):', err);
        });

      if (fullOrder) {
        syncDispatchAllocationForOrder(fullOrder);
      }
    },

    setOrderIssuedQuantities: (
      orderId: string,
      issuedQtyBySku: Record<string, number>
    ): Order | null => {
      const target = memoryStore.orders.find((o) => o.id === orderId);
      if (!target) return null;

      const updatedLines: OrderLine[] = (target.lines || []).map((line) => {
        if (issuedQtyBySku[line.sku_id] === undefined) return line;
        const safeIssued = Math.max(0, Math.round(Number(issuedQtyBySku[line.sku_id]) || 0));
        return {
          ...line,
          issued_qty: safeIssued,
          issued_quantity: safeIssued,
        };
      });

      const billingSummary = computeIssuedQtyBillingSummary(
        { lines: updatedLines, total_amount: target.total_amount },
        memoryStore.skus || []
      );

      const updatedOrder: Order = {
        ...target,
        lines: updatedLines,
        final_billable_amount: billingSummary.finalBillableAmount,
      };

      memoryStore.orders = memoryStore.orders.map((o) => (o.id === orderId ? updatedOrder : o));
      persist();

      fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(memoryStore.authToken ? { Authorization: `Bearer ${memoryStore.authToken}` } : {}),
        },
        body: JSON.stringify({
          lines: updatedOrder.lines,
          final_billable_amount: updatedOrder.final_billable_amount,
        }),
      }).catch((err) => console.warn('[DB SYNC] Failed to persist issued_qty:', err));

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.ORDERS, orderId, updatedOrder);
      }
      syncDispatchAllocationForOrder(updatedOrder);
      return updatedOrder;
    },

    updateOrderStatus: (
      orderId: string,
      status: Order['status'],
      options?: {
        skipAutoStockDeduction?: boolean;
        preserveInvoicedStatus?: boolean;
        onConflict?: (msg: string) => void;
      }
    ): { success: boolean; conflict?: boolean; message?: string } => {
      const prevOrder = memoryStore.orders.find((o) => o.id === orderId);
      const now = new Date().toISOString();
      const extraPatch: Partial<Order> = {};
      let resolvedStatus: Order['status'] = status;

      if (prevOrder) {
        if (
          options?.preserveInvoicedStatus &&
          (prevOrder.status === 'INVOICED' || prevOrder.status === 'VERIFIED_AND_INVOICED')
        ) {
          return {
            success: false,
            conflict: true,
            message: formatAlreadyDeliveredConflictMessage(prevOrder),
          };
        }
        const prevRank = getOrderForwardStatusRank(prevOrder.status);
        const targetRank = getOrderForwardStatusRank(resolvedStatus);
        if (
          targetRank <= prevRank &&
          !(resolvedStatus === 'PENDING_VERIFICATION' && prevOrder.status === 'FLAGGED')
        ) {
          const msg = formatAlreadyDeliveredConflictMessage(prevOrder);
          if (options?.onConflict) options.onConflict(msg);
          return { success: false, conflict: true, message: msg };
        }
      }

      if (status === 'CONFIRMED') {
        const dispatchAssignment = computeNextDayDispatchAssignment(now);
        extraPatch.confirmed_at = prevOrder?.confirmed_at || dispatchAssignment.confirmed_at;
        extraPatch.dispatch_date = prevOrder?.dispatch_date || dispatchAssignment.dispatch_date;
        extraPatch.dispatch_batch_id = prevOrder?.dispatch_batch_id || dispatchAssignment.dispatch_batch_id;
        extraPatch.is_locked = true;
      } else if (status === 'DISPATCHED') {
        extraPatch.dispatched_at = prevOrder?.dispatched_at || now;
        extraPatch.picked_up_at = prevOrder?.picked_up_at || now;
        extraPatch.picked_up_by_user_id = prevOrder?.picked_up_by_user_id || memoryStore.currentUserId || null;
        if (!options?.skipAutoStockDeduction && prevOrder) {
          recordDepotStockDispatchOutIfMissing(prevOrder, {
            refDocId: prevOrder.order_number,
            refDocType: 'GATE_PASS',
            actorName: 'Dispatch Finalizer',
          });
        }
      } else if (status === 'DELIVERED') {
        extraPatch.dispatched_at = prevOrder?.dispatched_at || now;
        extraPatch.picked_up_at = prevOrder?.picked_up_at || now;
        extraPatch.picked_up_by_user_id = prevOrder?.picked_up_by_user_id || memoryStore.currentUserId || null;
        extraPatch.delivered_at = prevOrder?.delivered_at || now;
        if (!options?.skipAutoStockDeduction && prevOrder) {
          recordDepotStockDispatchOutIfMissing(prevOrder, {
            refDocId: prevOrder.order_number,
            refDocType: 'GATE_PASS',
            actorName: 'Delivery Confirmation',
          });
        }
      } else if (status === 'INVOICED' || status === 'VERIFIED_AND_INVOICED') {
        extraPatch.invoiced_at = prevOrder?.invoiced_at || now;
      }

      memoryStore.orders = memoryStore.orders.map((o) =>
        o.id === orderId ? { ...o, status: resolvedStatus, ...extraPatch } : o
      );

      const fullOrder = memoryStore.orders.find((o) => o.id === orderId);
      if (prevOrder && fullOrder) {
        if (prevOrder.status !== 'CANCELLED' && resolvedStatus === 'CANCELLED') {
          syncPartyCreditAndWriteLedger({
            tenantId: fullOrder.tenant_id,
            partyId: fullOrder.retailer_id,
            partyName: fullOrder.retailer_name_raw,
            entryType: 'ORDER_CANCELLATION_REVERSAL',
            ledgerId: `pl_cancel_${fullOrder.id}`,
            order: fullOrder,
            debitAmount: 0,
            creditAmount: prevOrder.total_amount,
            notes: `Order #${fullOrder.order_number} cancelled — reserved credit released`,
          });
        } else {
          syncPartyCreditAndWriteLedger({
            tenantId: fullOrder.tenant_id,
            partyId: fullOrder.retailer_id,
            partyName: fullOrder.retailer_name_raw,
            order: fullOrder,
          });
        }
        publishAccountSummaryForUserIds(
          [fullOrder.created_by_user_id, fullOrder.commission_agent_id],
          fullOrder.tenant_id
        );
        if (isSalesRepOrderDispatchedForRemittance(fullOrder)) {
          recordSalesRepStockPickupDebitIfMissing(fullOrder, {
            actorUserId: memoryStore.currentUserId || undefined,
            actorName: 'Dispatch / Status Update',
          });
        }
      }

      persist();

      const applyRemoteConflict = (liveOrder?: Partial<Order> | null, reason?: string) => {
        if (liveOrder && memoryStore.orders.some((o) => o.id === orderId)) {
          memoryStore.orders = memoryStore.orders.map((o) =>
            o.id === orderId ? { ...o, ...liveOrder, id: o.id } : o
          );
          const reconciled = memoryStore.orders.find((o) => o.id === orderId);
          if (reconciled) syncDispatchAllocationForOrder(reconciled);
          persist();
        }
        if (options?.onConflict && reason) {
          options.onConflict(reason);
        }
      };

      const patchPayload: Partial<Order> = { status: resolvedStatus, ...extraPatch };

      fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(memoryStore.authToken ? { Authorization: `Bearer ${memoryStore.authToken}` } : {}),
        },
        body: JSON.stringify(patchPayload),
      })
        .then(async (res) => {
          if (res.status === 409) {
            const body = await res.json().catch(() => null);
            applyRemoteConflict(body?.liveOrder, body?.error);
          }
        })
        .catch((err) => console.warn('[DB SYNC] Failed to patch order status in server database:', err));

      if (isFirebaseConfigured() && fullOrder) {
        commitOrderForwardTransitionInFirestore(orderId, fullOrder, {
          firestoreDocId: fullOrder.firestore_doc_id,
        }).then((txRes) => {
          if (txRes.conflict) {
            applyRemoteConflict(txRes.liveOrder, txRes.reason);
          }
        });
      }
      if (fullOrder) {
        syncDispatchAllocationForOrder(fullOrder);
      }

      return { success: true };
    },

    carryForwardOrdersToDispatchDate: (
      orderIds: string[],
      targetDispatchDate?: string,
      actorName: string = 'Admin / Dispatcher'
    ): { success: boolean; updatedCount: number; targetDate: string; message: string } => {
      const targetDate = targetDispatchDate || getTomorrowISTDateString();
      const batchId = `BATCH-${targetDate}`;
      const now = new Date().toISOString();
      const idSet = new Set(orderIds);
      const updatedOrders: Order[] = [];

      memoryStore.orders = memoryStore.orders.map((o) => {
        if (
          idSet.has(o.id) &&
          getOrderForwardStatusRank(o.status) <= getOrderForwardStatusRank('CONFIRMED') &&
          !o.dispatched_at
        ) {
          const next: Order = {
            ...o,
            dispatch_date: targetDate,
            dispatch_batch_id: batchId,
            confirmed_at: o.confirmed_at || now,
            notes: `${o.notes ? `${o.notes} | ` : ''}Carried forward to ${targetDate} by ${actorName}`,
          };
          updatedOrders.push(next);
          return next;
        }
        return o;
      });

      if (updatedOrders.length === 0) {
        return {
          success: false,
          updatedCount: 0,
          targetDate,
          message: 'No eligible un-dispatched backlog orders found to carry forward.',
        };
      }

      persist();

      updatedOrders.forEach((ord) => {
        fetch(`/api/orders/${ord.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dispatch_date: ord.dispatch_date,
            dispatch_batch_id: ord.dispatch_batch_id,
            confirmed_at: ord.confirmed_at,
            notes: ord.notes,
          }),
        }).catch((err) => console.warn('[DB SYNC] Failed to carry forward order:', err));

        if (isFirebaseConfigured()) {
          saveRecordToFirestore(COLLECTIONS.ORDERS, ord.id, ord);
        }
        syncDispatchAllocationForOrder(ord);
      });

      return {
        success: true,
        updatedCount: updatedOrders.length,
        targetDate,
        message: `Carried forward ${updatedOrders.length} order(s) to Dispatch Batch ${targetDate}.`,
      };
    },

    finalizeDispatchBatch: (
      orderIds: string[],
      actorName: string = 'Dispatch Finalizer',
      onRemoteConflict?: (msg: string) => void
    ): { success: boolean; dispatchedCount: number; message: string } => {
      const now = new Date().toISOString();
      const idSet = new Set(orderIds);
      const updatedOrders: Order[] = [];
      const conflictMessages: string[] = [];
      const dispatchedRank = getOrderForwardStatusRank('DISPATCHED');

      memoryStore.orders = memoryStore.orders.map((o) => {
        if (!idSet.has(o.id)) return o;
        if (getOrderForwardStatusRank(o.status) >= dispatchedRank || o.dispatched_at) {
          conflictMessages.push(formatAlreadyDeliveredConflictMessage(o));
          return o;
        }
        const next: Order = {
          ...o,
          status: 'DISPATCHED',
          dispatched_at: now,
          picked_up_at: o.picked_up_at || now,
          picked_up_by_user_id: o.picked_up_by_user_id || memoryStore.currentUserId || null,
          notes: `${o.notes ? `${o.notes} | ` : ''}Dispatched by ${actorName} · ${formatISTDateTime(now)}`,
        };
        updatedOrders.push(next);
        return next;
      });

      if (updatedOrders.length === 0) {
        return {
          success: false,
          dispatchedCount: 0,
          message: conflictMessages[0] || 'No un-dispatched orders selected to finalize.',
        };
      }

      // Automatically deduct DEPOT_STOCK inventory in stockLedger once dispatched
      // and debit Sales Rep Pending Remittance on pickup/dispatch
      updatedOrders.forEach((ord) => {
        recordDepotStockDispatchOutIfMissing(ord, {
          refDocId: ord.order_number,
          refDocType: 'GATE_PASS',
          actorName,
        });
        recordSalesRepStockPickupDebitIfMissing(ord, {
          actorName,
          actorUserId: memoryStore.currentUserId || undefined,
        });
      });

      persist();

      updatedOrders.forEach((ord) => {
        const reconcileConflict = (liveOrder?: Partial<Order> | null, reason?: string) => {
          if (liveOrder) {
            memoryStore.orders = memoryStore.orders.map((o) =>
              o.id === ord.id ? { ...o, ...liveOrder, id: o.id } : o
            );
            const reconciled = memoryStore.orders.find((o) => o.id === ord.id);
            if (reconciled) syncDispatchAllocationForOrder(reconciled);
            persist();
          }
          if (onRemoteConflict && reason) onRemoteConflict(reason);
        };

        fetch(`/api/orders/${ord.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(memoryStore.authToken ? { Authorization: `Bearer ${memoryStore.authToken}` } : {}),
          },
          body: JSON.stringify({
            status: ord.status,
            dispatched_at: ord.dispatched_at,
            picked_up_at: ord.picked_up_at,
            picked_up_by_user_id: ord.picked_up_by_user_id,
            notes: ord.notes,
          }),
        })
          .then(async (res) => {
            if (res.status === 409) {
              const body = await res.json().catch(() => null);
              reconcileConflict(body?.liveOrder, body?.error);
            }
          })
          .catch((err) => console.warn('[DB SYNC] Failed to finalize dispatch batch order:', err));

        if (isFirebaseConfigured()) {
          commitOrderForwardTransitionInFirestore(ord.id, ord, {
            firestoreDocId: ord.firestore_doc_id,
          }).then((txRes) => {
            if (txRes.conflict) {
              reconcileConflict(txRes.liveOrder, txRes.reason);
            }
          });
        }
        syncDispatchAllocationForOrder(ord);
      });

      return {
        success: true,
        dispatchedCount: updatedOrders.length,
        message: `Finalized batch: ${updatedOrders.length} order(s) marked Dispatched and cleared from pending queue.`,
      };
    },

    // Offline Paper-Sheet (BE/Office) OR Online Mobile Dispatcher Delivery Entry -> unlocks Invoicing
    markOrdersDelivered: (params: {
      orderIds: string[];
      deliveredByName?: string;
      deliveredByCode?: string;
      deliveredByRole?: string;
      deliveredAt?: string;
      proofRef?: string;
      proofPhotoUrl?: string;
      shortDeliveryReason?: string;
      notes?: string;
      cratesIssued?: number;
      cratesReturned?: number;
      lineDeliveries?: Record<string, { deliveredQty: number; reason?: string }>;
      onRemoteConflict?: (msg: string) => void;
    }): { success: boolean; deliveredCount: number; message: string } => {
      const now = params.deliveredAt ? new Date(params.deliveredAt).toISOString() : new Date().toISOString();
      const idSet = new Set(params.orderIds || []);
      const actor = (params.deliveredByName || 'Billing Executive / Dispatcher').trim();
      const actorCode = (params.deliveredByCode || currentUser?.user_code || '').trim();
      const actorRole = (params.deliveredByRole || activeUserRole || 'BILLING').trim();
      const actorDisplayWithCode = actorCode ? `${actor} (${actorCode})` : actor;
      const proofRef = (params.proofRef || '').trim();
      const deliveryNotes = (params.notes || '').trim();
      const shortReasonDefault = (params.shortDeliveryReason || '').trim();
      const deliveredRank = getOrderForwardStatusRank('DELIVERED');
      const eligibleStatuses: Order['status'][] = [
        'CONFIRMED',
        'READY_FOR_DISPATCH',
        'DISPATCHED',
        'PUNCHED_TO_PRINCIPAL',
        'PRINCIPAL_DISPATCHED',
        'APPROVED',
      ];
      const updatedOrders: Order[] = [];
      const prevOrdersSnapshot = new Map<string, Order>(
        memoryStore.orders.filter((o) => idSet.has(o.id)).map((o) => [o.id, o])
      );
      const partialDeliveryNotifs: WorkflowNotification[] = [];
      const conflictMessages: string[] = [];

      memoryStore.orders = memoryStore.orders.map((o) => {
        if (!idSet.has(o.id)) return o;

        const currentRank = getOrderForwardStatusRank(o.status);
        if (currentRank >= deliveredRank) {
          conflictMessages.push(formatAlreadyDeliveredConflictMessage(o));
          return o;
        }
        if (!eligibleStatuses.includes(o.status)) {
          conflictMessages.push(`Order ${o.order_number} is in ${o.status} status and cannot be marked Delivered.`);
          return o;
        }

        const isSingleLineOverride =
          idSet.size === 1 && params.lineDeliveries && Object.keys(params.lineDeliveries).length > 0;

        let totalExpectedUnits = 0;
        let totalDeliveredUnits = 0;
        let totalUndeliveredUnits = 0;
        let totalExcessUnits = 0;
        const collectedReasons = new Set<string>();

        const nextLines: OrderLine[] = isSingleLineOverride
          ? (o.lines || []).map((l) => {
              const expectedQty = Math.max(0, Number(l.verified_quantity ?? l.quantity) || 0);
              const override =
                params.lineDeliveries?.[l.id] ?? params.lineDeliveries?.[l.sku_id];
              const deliveredQty =
                override !== undefined
                  ? Math.max(0, Math.round(Number(override.deliveredQty) || 0))
                  : expectedQty;
              const undeliveredQty = Math.max(0, expectedQty - deliveredQty);
              const excessQty = Math.max(0, deliveredQty - expectedQty);
              const lineReason =
                deliveredQty !== expectedQty
                  ? (
                      override?.reason ||
                      shortReasonDefault ||
                      (excessQty > 0 ? 'Excess delivery' : 'Short delivery')
                    ).trim()
                  : null;
              if (lineReason) collectedReasons.add(lineReason);

              totalExpectedUnits += expectedQty;
              totalDeliveredUnits += deliveredQty;
              totalUndeliveredUnits += undeliveredQty;
              totalExcessUnits += excessQty;

              // NEVER overwrite original `quantity` or `verified_quantity`
              return {
                ...l,
                expected_qty: expectedQty,
                issued_qty: deliveredQty,
                issued_quantity: deliveredQty,
                delivered_qty: deliveredQty,
                undelivered_qty: undeliveredQty,
                short_delivery_reason: lineReason,
              };
            })
          : o.lines;

        const isModified =
          isSingleLineOverride && (totalUndeliveredUnits > 0 || totalExcessUnits > 0);
        const netDeltaUnits = totalDeliveredUnits - totalExpectedUnits;
        const netDeltaLabel =
          netDeltaUnits > 0
            ? `+${netDeltaUnits} units`
            : netDeltaUnits < 0
            ? `${netDeltaUnits} units`
            : `+${totalExcessUnits} / -${totalUndeliveredUnits} units`;
        const combinedReason = isModified
          ? Array.from(collectedReasons).join(', ') ||
            shortReasonDefault ||
            (totalExcessUnits > 0 && totalUndeliveredUnits === 0 ? 'Excess Delivery' : 'Partial Delivery')
          : null;

        const billSummary = isSingleLineOverride
          ? computeIssuedQtyBillingSummary({ lines: nextLines, total_amount: o.total_amount }, memoryStore.skus || [])
          : null;

        const noteSuffix = [
          `Delivered by ${actorDisplayWithCode} · ${formatISTDateTime(now)}`,
          proofRef ? `Challan: ${proofRef}` : '',
          isModified ? `Modified at Delivery (${netDeltaLabel}: ${combinedReason})` : '',
          deliveryNotes || '',
        ]
          .filter(Boolean)
          .join(' · ');

        const isPrimaryDeliveredOrder = updatedOrders.length === 0;
        const next: Order = {
          ...o,
          lines: nextLines,
          status: 'DELIVERED',
          dispatched_at: o.dispatched_at || now,
          picked_up_at: o.picked_up_at || now,
          picked_up_by_user_id: o.picked_up_by_user_id || memoryStore.currentUserId || null,
          delivered_at: now,
          delivered_by: actorDisplayWithCode,
          delivery_proof_ref: proofRef || o.delivery_proof_ref || null,
          delivery_proof_photo_url: params.proofPhotoUrl || o.delivery_proof_photo_url || null,
          delivery_notes: deliveryNotes || o.delivery_notes || null,
          delivery_modified: isModified ? true : o.delivery_modified,
          delivery_modified_by: isModified ? actorDisplayWithCode : o.delivery_modified_by || null,
          delivery_modified_by_role: isModified ? actorRole : o.delivery_modified_by_role || null,
          delivery_modified_at: isModified ? now : o.delivery_modified_at || null,
          short_delivery_reason: isModified ? combinedReason : o.short_delivery_reason || null,
          undelivered_total_qty: isModified ? totalUndeliveredUnits : o.undelivered_total_qty || 0,
          final_billable_amount: billSummary ? billSummary.finalBillableAmount : o.final_billable_amount,
          crates_issued:
            isPrimaryDeliveredOrder && params.cratesIssued !== undefined
              ? Math.max(0, Number(params.cratesIssued) || 0)
              : o.crates_issued,
          crates_returned:
            isPrimaryDeliveredOrder && params.cratesReturned !== undefined
              ? Math.max(0, Number(params.cratesReturned) || 0)
              : o.crates_returned,
          notes: `${o.notes ? `${o.notes} | ` : ''}${noteSuffix}`,
        };

        if (isModified) {
          const varianceBreakdown = [
            totalUndeliveredUnits > 0 ? `${totalUndeliveredUnits} undelivered` : '',
            totalExcessUnits > 0 ? `+${totalExcessUnits} excess` : '',
          ]
            .filter(Boolean)
            .join(', ');
          const tenantScope = o.tenant_id || activeTenantId;
          const billingDisplay = billSummary
            ? ` Revised billed total: ₹${Math.round(billSummary.finalBillableAmount).toLocaleString('en-IN')}.`
            : '';
          partialDeliveryNotifs.push({
            id: `notif_part_${o.id}_${Date.now()}`,
            timestamp: now,
            created_at: now,
            tenant_id: tenantScope,
            title: `Delivery Qty Adjusted (${netDeltaLabel}) · #${o.order_number}`,
            message: `${o.retailer_name_raw || 'Outlet'}: Expected ${totalExpectedUnits} → Delivered ${totalDeliveredUnits} (${varianceBreakdown}) by ${actorDisplayWithCode}. Reason: ${combinedReason}.${billingDisplay}`,
            type: 'DELIVERY_QTY_ADJUSTED',
            target_roles: ['ADMIN', 'SUB_ADMIN', 'ACCOUNTANT'],
            related_entity_id: o.order_number,
            related_entity_type: 'ORDER',
            order_id: o.id,
            order_number: o.order_number,
            retailer_name: o.retailer_name_raw,
            is_read: false,
          });
          const concernedPartyUserId =
            o.retailer_id || o.commission_agent_id || o.created_by_user_id || '';
          if (concernedPartyUserId) {
            partialDeliveryNotifs.push({
              id: `notif_part_party_${o.id}_${Date.now()}`,
              timestamp: now,
              created_at: now,
              tenant_id: tenantScope,
              title: `Delivery Quantity Adjusted (${netDeltaLabel}) · #${o.order_number}`,
              message: `Your order #${o.order_number} was adjusted at delivery: Expected ${totalExpectedUnits} → Delivered ${totalDeliveredUnits} (${varianceBreakdown}). Reason: ${combinedReason}. Updated by ${actorDisplayWithCode}.${billingDisplay}`,
              type: 'DELIVERY_QTY_ADJUSTED',
              target_roles: ['DISTRIBUTOR', 'COMMISSION_AGENT', 'SALES_EXECUTIVE'],
              target_user_id: concernedPartyUserId,
              related_entity_id: o.order_number,
              related_entity_type: 'ORDER',
              order_id: o.id,
              order_number: o.order_number,
              retailer_name: o.retailer_name_raw,
              is_read: false,
            });
          }
        }

        updatedOrders.push(next);
        return next;
      });

      if (updatedOrders.length === 0) {
        return {
          success: false,
          deliveredCount: 0,
          message:
            conflictMessages[0] ||
            'No eligible Confirmed / Dispatched orders found to mark Delivered.',
        };
      }

      if (partialDeliveryNotifs.length > 0) {
        memoryStore.workflowNotifications = [
          ...partialDeliveryNotifs,
          ...(memoryStore.workflowNotifications || []),
        ];
        saveWorkflowNotificationsToFirestore(partialDeliveryNotifs);
      }

      // Deduct ACTUAL delivered qty from stock_ledger once per delivered order (for ALL fulfillment sources)
      // on exact order.dispatch_point_id so undelivered units remain physically in spoke depot stock
      updatedOrders.forEach((ord) => {
        recordDepotStockDispatchOutIfMissing(ord, {
          refDocId: proofRef || ord.order_number,
          refDocType: 'GATE_PASS',
          actorName: actorDisplayWithCode,
        });
        recordSalesRepStockPickupDebitIfMissing(ord, {
          actorName: actorDisplayWithCode,
          actorUserId: memoryStore.currentUserId || undefined,
        });
      });

      // Update crate custody ledger, dispatch_points.available_crates AND persist Retailers / Users / Distributors + ReturnableAssetLedgerEntry to Firestore
      if (
        updatedOrders.length >= 1 &&
        ((Number(params.cratesIssued) || 0) > 0 || (Number(params.cratesReturned) || 0) > 0)
      ) {
        const ord = updatedOrders[0];
        const ci = Math.max(0, Number(params.cratesIssued) || 0);
        const cr = Math.max(0, Number(params.cratesReturned) || 0);
        const resolvedHolder = resolveOrderCrateHolder(ord, {
          retailers: memoryStore.retailers || [],
          users: memoryStore.users || [],
          distributors: memoryStore.distributors || [],
        });

        if (resolvedHolder) {
          const actorUserId = memoryStore.currentUserId || '';
          const candidateDpId =
            (ord.dispatch_point_id && ord.dispatch_point_id !== UNMAPPED_DISPATCH_POINT_ID
              ? ord.dispatch_point_id
              : null) ||
            resolveOrderPrimaryDispatchPointId(
              ord,
              memoryStore.companies,
              memoryStore.skus,
              memoryStore.dispatchPoints
            );
          const resolvedDp =
            memoryStore.dispatchPoints.find((dp) => dp.id === candidateDpId) ||
            memoryStore.dispatchPoints[0];
          const dpId = resolvedDp?.id || '';
          const partyType: CratePartyType =
            resolvedHolder.kind === 'RETAILER' ? 'RETAILER' : resolvedHolder.holderType;
          const partyId =
            resolvedHolder.kind === 'RETAILER'
              ? resolvedHolder.retailer.id
              : resolvedHolder.kind === 'USER'
              ? resolvedHolder.user.id
              : resolvedHolder.distributor.id;

          if (ci > 0) {
            recordCrateMovementInternal({
              partyType,
              partyId,
              dispatchPointId: dpId,
              movementType: 'ISSUED',
              quantity: ci,
              linkedOrderId: ord.id,
              linkedOrderNumber: ord.order_number,
              movementKey: ord.id,
              referenceDoc: proofRef || undefined,
              notes: deliveryNotes || undefined,
              actorUserId,
              actorName: actor,
              nowIso: now,
              skipIfLedgerExists: true,
            });
          }

          if (cr > 0) {
            recordCrateMovementInternal({
              partyType,
              partyId,
              dispatchPointId: dpId,
              movementType: 'RETURNED',
              quantity: cr,
              linkedOrderId: ord.id,
              linkedOrderNumber: ord.order_number,
              movementKey: ord.id,
              referenceDoc: proofRef || undefined,
              notes: deliveryNotes || undefined,
              actorUserId,
              actorName: actor,
              nowIso: now,
              skipIfLedgerExists: true,
            });
          }
        }
      }

      persist();

      updatedOrders.forEach((ord, ordIdx) => {
        const rollbackOrder = (liveOrder?: Partial<Order> | null, reason?: string) => {
          const prevOrder = prevOrdersSnapshot.get(ord.id);
          if (liveOrder) {
            memoryStore.orders = memoryStore.orders.map((o) =>
              o.id === ord.id ? { ...o, ...liveOrder, id: o.id } : o
            );
          } else if (prevOrder) {
            memoryStore.orders = memoryStore.orders.map((o) => (o.id === ord.id ? prevOrder : o));
          }
          const reconciled = memoryStore.orders.find((o) => o.id === ord.id);
          if (reconciled) syncDispatchAllocationForOrder(reconciled);
          persist();
          if (params.onRemoteConflict && reason) {
            params.onRemoteConflict(reason);
          }
        };

        const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
        fetch(`/api/orders/${ord.id}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
          },
          body: JSON.stringify({
            status: 'DELIVERED',
            dispatched_at: ord.dispatched_at,
            picked_up_at: ord.picked_up_at,
            picked_up_by_user_id: ord.picked_up_by_user_id,
            delivered_at: ord.delivered_at,
            delivered_by: ord.delivered_by,
            delivery_proof_ref: ord.delivery_proof_ref,
            delivery_proof_photo_url: ord.delivery_proof_photo_url,
            delivery_notes: ord.delivery_notes,
            delivery_modified: ord.delivery_modified,
            delivery_modified_by: ord.delivery_modified_by,
            delivery_modified_by_role: ord.delivery_modified_by_role,
            delivery_modified_at: ord.delivery_modified_at,
            short_delivery_reason: ord.short_delivery_reason,
            undelivered_total_qty: ord.undelivered_total_qty,
            final_billable_amount: ord.final_billable_amount,
            lines: ord.lines,
            crates_issued: ord.crates_issued,
            crates_returned: ord.crates_returned,
            crates_ledger_synced:
              ordIdx === 0 &&
              ((Number(params.cratesIssued) || 0) > 0 || (Number(params.cratesReturned) || 0) > 0),
            notes: ord.notes,
          }),
        })
          .then(async (res) => {
            if (!res.ok) {
              const body = await res.json().catch(() => null);
              rollbackOrder(
                res.status === 409 ? body?.liveOrder : null,
                body?.error || `Delivery confirmation failed on server (HTTP ${res.status}).`
              );
              return;
            }
            const body = await res.json().catch(() => null);
            if (body?.order) {
              memoryStore.orders = memoryStore.orders.map((o) => (o.id === ord.id ? body.order : o));
              syncDispatchAllocationForOrder(body.order);
              persist();
            }
          })
          .catch((err) => {
            console.warn('[DB SYNC] Failed to mark order delivered on server (rolled back):', err);
            rollbackOrder(
              null,
              err instanceof Error ? err.message : 'Network error confirming delivery.'
            );
          });

        syncDispatchAllocationForOrder(ord);
        const linkedInvoice = (memoryStore.invoices || []).find(
          (inv) => inv.order_id === ord.id || (ord.invoice_id && inv.id === ord.invoice_id)
        );
        if (linkedInvoice) {
          accrueBackendMarginClaimsForInvoice(linkedInvoice, ord);
        }
      });

      return {
        success: true,
        deliveredCount: updatedOrders.length,
        message: `Marked ${updatedOrders.length} order(s) DELIVERED — unlocked for final invoicing.`,
      };
    },

    // Pillar 1 & 2: Verify Order with Parallel Alert broadcast to Order Puncher & Dispatcher
    verifyOrderWithParallelAlert: (orderId: string, verifiedBy: string = 'Billing Executive') => {
      const order = memoryStore.orders.find((o) => o.id === orderId);
      if (!order) return;

      // Update status to VERIFIED
      memoryStore.orders = memoryStore.orders.map((o) =>
        o.id === orderId ? { ...o, status: 'VERIFIED' as const } : o
      );

      // Create parallel workflow notification for Order Puncher and Dispatcher
      const retName = order.retailer_name_raw || 'Retail Outlet';
      const amtStr = `₹${order.total_amount.toLocaleString('en-IN')}`;
      const comp = memoryStore.companies.find((c) => c.id === order.company_id);
      const compName = comp?.name || (order.company_id === 'MULTI' ? 'Multi-Company Order' : 'Principal Company');
      const nowIso = new Date().toISOString();

      const parallelAlert: WorkflowNotification = {
        id: `notif_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        created_at: nowIso,
        tenant_id: order.tenant_id,
        title: `Order Verified by ${verifiedBy}`,
        message: `Order #${order.order_number} (${retName}, ${amtStr}) verified. Ready for Principal PO consolidation & Dispatch demand queue.`,
        type: 'VERIFIED_PARALLEL_ALERT',
        target_roles: ['ORDER_PUNCHER', 'DISPATCHER', 'ADMIN', 'BILLING'],
        related_entity_id: order.order_number,
        related_entity_type: 'ORDER',
        order_id: order.id,
        order_number: order.order_number,
        company_name: compName,
        is_read: false
      };

      memoryStore.workflowNotifications = [parallelAlert, ...(memoryStore.workflowNotifications || [])];
      saveWorkflowNotificationsToFirestore([parallelAlert]);
      persist();

      if (isFirebaseConfigured()) {
        const fullOrder = memoryStore.orders.find((o) => o.id === orderId);
        if (fullOrder) saveRecordToFirestore(COLLECTIONS.ORDERS, orderId, fullOrder);
      }
    },

    // Pillar 3: Purchase Orders (SKU-Wise Consolidation for Principle Company)
    addPurchaseOrder: (po: PrinciplePurchaseOrder) => {
      const resolvedDpForPo = resolveDispatchPointForPO(
        po,
        memoryStore.companies || [],
        memoryStore.dispatchPoints || []
      );
      const normalizedPo: PrinciplePurchaseOrder = {
        ...po,
        tenant_id: po.tenant_id || activeTenantId || 'tenant_ms_enterprises',
        depot_id: po.depot_id || resolvedDpForPo.dispatchPointId,
      };
      memoryStore.purchaseOrders = [normalizedPo, ...(memoryStore.purchaseOrders || [])];
      upsertInwardReceiptFromPO(normalizedPo);
      const now = new Date().toISOString();
      const linkedIds = normalizedPo.linked_order_ids || [];
      const updatedOrders: Order[] = [];

      // Keep single original order intact in PO_GENERATED and record this company in po_punched_company_ids
      // so MULTI-company orders remain visible to un-punched brands and unlock in-place upon next-day inward.
      const eligiblePoTransitionStatuses: Order['status'][] = [
        'VERIFIED',
        'VERIFIED_BY_BILLING',
        'PO_GENERATED',
        'APPROVED',
        'CLEARED',
      ];
      if (linkedIds.length > 0) {
        memoryStore.orders = memoryStore.orders.map((o) => {
          if (linkedIds.includes(o.id) && eligiblePoTransitionStatuses.includes(o.status)) {
            const dpInfo = resolveDispatchPointDetailsForOrder(
              o,
              memoryStore.companies,
              memoryStore.dispatchPoints
            );
            const nextPunchedCompanyIds = Array.from(
              new Set([...(o.po_punched_company_ids || []), normalizedPo.company_id].filter(Boolean))
            );
            const nextPoIdsByCompany: Record<string, string> = {
              ...(o.po_ids_by_company || {}),
              [normalizedPo.company_id]: normalizedPo.id,
            };
            const nextOrder: Order = {
              ...o,
              status: 'PO_GENERATED',
              fulfillment_source: 'PRINCIPAL_PO',
              is_locked: true,
              po_punched_company_ids: nextPunchedCompanyIds,
              po_ids_by_company: nextPoIdsByCompany,
              dispatch_point_id: dpInfo.id || o.dispatch_point_id,
              dispatch_point_name: dpInfo.name || o.dispatch_point_name || null,
            };
            updatedOrders.push(nextOrder);
            return nextOrder;
          }
          return o;
        });
      }

      const confirmNotifs: WorkflowNotification[] = [
        {
          id: `notif_po_${Date.now()}`,
          timestamp: now,
          created_at: now,
          tenant_id: normalizedPo.tenant_id,
          title: `Principal PO ${normalizedPo.po_number} Punched (${normalizedPo.company_name})`,
          message: `Net PO #${normalizedPo.po_number} (${normalizedPo.total_quantity} units, ₹${normalizedPo.total_amount.toLocaleString('en-IN')}) submitted. ${updatedOrders.length} store order(s) moved to PO_GENERATED (awaiting next-day depot inward).`,
          type: 'ORDER_CONFIRMED_PO_SUBMITTED',
          target_roles: ['BILLING', 'DISPATCHER', 'ORDER_PUNCHER', 'ADMIN'],
          related_entity_id: normalizedPo.po_number,
          related_entity_type: 'PURCHASE_ORDER',
          company_name: normalizedPo.company_name,
          is_read: false,
        },
      ];

      updatedOrders.forEach((ord, idx) => {
        const raiserUserId = ord.created_by_user_id || ord.commission_agent_id || undefined;
        const dpInfo = resolveDispatchPointDetailsForOrder(
          ord,
          memoryStore.companies,
          memoryStore.dispatchPoints
        );
        if (raiserUserId) {
          confirmNotifs.push({
            id: `notif_po_raiser_${Date.now()}_${idx}`,
            timestamp: now,
            created_at: now,
            tenant_id: ord.tenant_id,
            title: `Order #${ord.order_number} — Principal PO Generated`,
            message: `Principal PO #${normalizedPo.po_number} (${normalizedPo.company_name}) submitted for order #${ord.order_number} (${ord.retailer_name_raw}) at ${dpInfo.name}. Order will unlock for dispatch upon next-day depot inward.`,
            type: 'ORDER_CONFIRMED_PO_SUBMITTED',
            target_roles: ['COMMISSION_AGENT', 'SALES_EXECUTIVE', 'DISTRIBUTOR'],
            target_user_id: raiserUserId,
            related_entity_id: ord.id,
            related_entity_type: 'ORDER',
            order_id: ord.id,
            order_number: ord.order_number,
            retailer_name: ord.retailer_name_raw,
            company_name: normalizedPo.company_name,
            dispatch_point_id: dpInfo.id,
            dispatch_point_name: dpInfo.name,
            dispatch_point_address: dpInfo.address,
            dispatch_point_phone: dpInfo.phone,
            is_read: false,
          });
        }
        if (ord.billing_executive_id) {
          confirmNotifs.push({
            id: `notif_po_be_${Date.now()}_${idx}`,
            timestamp: now,
            created_at: now,
            tenant_id: ord.tenant_id,
            title: `Order #${ord.order_number} — Principal PO Submitted`,
            message: `Principal PO #${normalizedPo.po_number} (${normalizedPo.company_name}) submitted for #${ord.order_number} (${ord.retailer_name_raw}). Will unlock for dispatch when inward arrives at ${dpInfo.name}.`,
            type: 'ORDER_CONFIRMED_PO_SUBMITTED',
            target_roles: ['BILLING'],
            target_user_id: ord.billing_executive_id,
            related_entity_id: ord.id,
            related_entity_type: 'ORDER',
            order_id: ord.id,
            order_number: ord.order_number,
            retailer_name: ord.retailer_name_raw,
            company_name: normalizedPo.company_name,
            dispatch_point_id: dpInfo.id,
            dispatch_point_name: dpInfo.name,
            is_read: false,
          });
        }
      });

      memoryStore.workflowNotifications = [...confirmNotifs, ...(memoryStore.workflowNotifications || [])];
      saveWorkflowNotificationsToFirestore(confirmNotifs);
      persist();

      if (typeof window !== 'undefined') {
        const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
        updatedOrders.forEach((ord) => {
          fetch(`/api/orders/${ord.id}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
            },
            body: JSON.stringify({
              status: 'PO_GENERATED',
              fulfillment_source: 'PRINCIPAL_PO',
              is_locked: true,
              po_punched_company_ids: ord.po_punched_company_ids,
              po_ids_by_company: ord.po_ids_by_company,
              dispatch_point_id: ord.dispatch_point_id,
              dispatch_point_name: ord.dispatch_point_name,
            }),
          }).catch((err) => console.warn('[DB SYNC] Failed to update PO_GENERATED order on server:', err));

          if (isFirebaseConfigured()) {
            saveRecordToFirestore(COLLECTIONS.ORDERS, ord.id, ord);
          }
          syncDispatchAllocationForOrder(ord);
        });
      }
    },

    // Mark a brand portion on MULTI-company orders as already covered by leftover warehouse stock (netPoQuantity = 0)
    markOrdersCompanyPoCovered: (companyId: string, orderIds: string[]) => {
      if (!companyId || !Array.isArray(orderIds) || orderIds.length === 0) return;
      const targetSet = new Set(orderIds);
      const updatedOrders: Order[] = [];
      const eligibleStatuses: Order['status'][] = ['VERIFIED', 'VERIFIED_BY_BILLING', 'PO_GENERATED', 'APPROVED', 'CLEARED'];

      memoryStore.orders = memoryStore.orders.map((o) => {
        if (!targetSet.has(o.id) || !eligibleStatuses.includes(o.status)) return o;
        const nextPunchedCompanyIds = Array.from(
          new Set([...(o.po_punched_company_ids || []), companyId])
        );
        const nextPoIdsByCompany: Record<string, string> = {
          ...(o.po_ids_by_company || {}),
          [companyId]: o.po_ids_by_company?.[companyId] || 'DEPOT_STOCK_COVERED',
        };
        const nextOrder: Order = {
          ...o,
          status: 'PO_GENERATED',
          fulfillment_source: o.fulfillment_source || 'PRINCIPAL_PO',
          is_locked: true,
          po_punched_company_ids: nextPunchedCompanyIds,
          po_ids_by_company: nextPoIdsByCompany,
        };
        updatedOrders.push(nextOrder);
        return nextOrder;
      });

      if (updatedOrders.length === 0) return;
      persist();
      if (typeof window !== 'undefined') {
        const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
        updatedOrders.forEach((ord) => {
          fetch(`/api/orders/${ord.id}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
            },
            body: JSON.stringify({
              status: 'PO_GENERATED',
              fulfillment_source: ord.fulfillment_source,
              is_locked: true,
              po_punched_company_ids: ord.po_punched_company_ids,
              po_ids_by_company: ord.po_ids_by_company,
            }),
          }).catch((err) => console.warn('[DB SYNC] Failed to update stock-covered company PO marker:', err));

          if (isFirebaseConfigured()) {
            saveRecordToFirestore(COLLECTIONS.ORDERS, ord.id, ord);
          }
          syncDispatchAllocationForOrder(ord);
        });
      }
    },

    // Fast-Track Confirmation from Existing Depot Stock (Full Order Only — no partial -STK splitting)
    confirmOrdersFromDepotStock: confirmOrdersFromDepotStockAction,

    updatePurchaseOrderStatus: (poId: string, status: PrinciplePurchaseOrder['status']) => {
      const now = new Date().toISOString();
      let updatedPo: PrinciplePurchaseOrder | undefined;

      memoryStore.purchaseOrders = (memoryStore.purchaseOrders || []).map((po) => {
        if (po.id === poId) {
          updatedPo = {
            ...po,
            status,
            submitted_at: status === 'SUBMITTED_TO_PRINCIPLE' ? (po.submitted_at || now) : po.submitted_at,
            dispatched_at: status === 'DISPATCHED_BY_PRINCIPLE' ? (po.dispatched_at || now) : po.dispatched_at,
            inwarded_at: status === 'INWARDED_AT_DEPOT' ? (po.inwarded_at || now) : po.inwarded_at,
          };
          return updatedPo;
        }
        return po;
      });

      // If status changed to DISPATCHED_BY_PRINCIPLE, update linked orders to PRINCIPAL_DISPATCHED
      if (status === 'DISPATCHED_BY_PRINCIPLE' && updatedPo?.linked_order_ids) {
        const linkedUpdated: Order[] = [];
        memoryStore.orders = memoryStore.orders.map((o) => {
          if (updatedPo!.linked_order_ids.includes(o.id) && (o.status === 'PO_GENERATED' || o.status === 'PUNCHED_TO_PRINCIPAL')) {
            const nextOrd: Order = { ...o, status: 'PRINCIPAL_DISPATCHED' as const };
            linkedUpdated.push(nextOrd);
            return nextOrd;
          }
          return o;
        });

        linkedUpdated.forEach((ord) => {
          if (isFirebaseConfigured()) {
            saveRecordToFirestore(COLLECTIONS.ORDERS, ord.id, ord);
          }
          syncDispatchAllocationForOrder(ord);
        });

        const dispatchNotif: WorkflowNotification = {
          id: `notif_disp_${Date.now()}`,
          timestamp: now,
          created_at: now,
          tenant_id: updatedPo.tenant_id,
          title: `Principal Company Dispatched Stock (${updatedPo.company_name})`,
          message: `PO #${updatedPo.po_number} dispatched from factory. Dispatchers can now process Inward Dock entry upon vehicle arrival.`,
          type: 'PRINCIPLE_DISPATCH',
          target_roles: ['DISPATCHER', 'ADMIN', 'ORDER_PUNCHER'],
          related_entity_id: updatedPo.po_number,
          related_entity_type: 'PURCHASE_ORDER',
          company_name: updatedPo.company_name,
          is_read: false
        };
        memoryStore.workflowNotifications = [dispatchNotif, ...(memoryStore.workflowNotifications || [])];
        saveWorkflowNotificationsToFirestore([dispatchNotif]);
      }

      if (updatedPo) {
        upsertInwardReceiptFromPO(updatedPo);
      }

      persist();
    },

    verifyPORates: (poId: string, verifiedItemSkuIds?: string[], verifiedBy: string = 'Vikram Singh (Order Puncher)') => {
      memoryStore.purchaseOrders = (memoryStore.purchaseOrders || []).map((po) => {
        if (po.id === poId) {
          const items = po.items.map((it) => ({
            ...it,
            verified_rate: verifiedItemSkuIds ? verifiedItemSkuIds.includes(it.sku_id) : true
          }));
          return {
            ...po,
            items,
            status: 'RATES_VERIFIED' as const,
            gate_verified_by: verifiedBy
          };
        }
        return po;
      });
      persist();
    },

    // Pillar 4: Inward PO Stock into Warehouse Ledger & Auto-Unlock Waiting Orders to READY_FOR_DISPATCH
    inwardPOStock: (
      poId: string,
      dpId: string,
      challanRef: string,
      vehicleNo: string,
      dispatcherName: string,
      actualReceivedQty?: number,
      varianceReason?: string,
      skuActualQtyMap?: Record<string, number>,
      skuVarianceReasonMap?: Record<string, string>,
      challanPhotoUrl?: string
    ): { unlockedCount: number; unlockedOrderNumbers: string[]; shortSupplied: boolean } => {
      const targetPO = (memoryStore.purchaseOrders || []).find((p) => p.id === poId);
      if (!targetPO) return { unlockedCount: 0, unlockedOrderNumbers: [], shortSupplied: false };

      const now = new Date().toISOString();
      const todayIST = getISTDateString(now);
      let computedTotalReceived = 0;
      let inwardVarianceUnits = 0;
      let inwardVarianceSkuCount = 0;
      const inwardVarianceReasons = new Set<string>();
      const shortSuppliedSkuIds = new Set<string>();
      const shortSuppliedDetails: string[] = [];
      const effectiveChallanRef =
        challanRef || `CH-${targetPO.company_code}-${Date.now().toString().slice(-4)}`;

      // Create inward stock ledger entries for each SKU in PO
      targetPO.items.forEach((item) => {
        const itemExpected = item.total_quantity;
        const explicitActual = skuActualQtyMap?.[item.sku_id];
        const itemActual =
          explicitActual !== undefined && Number.isFinite(Number(explicitActual))
            ? Math.max(0, Math.round(Number(explicitActual)))
            : actualReceivedQty !== undefined && targetPO.total_quantity > 0
            ? Math.max(0, Math.round((actualReceivedQty / targetPO.total_quantity) * itemExpected))
            : itemExpected;
        const variance = itemActual - itemExpected;
        const lineReason = skuVarianceReasonMap?.[item.sku_id] || varianceReason;
        computedTotalReceived += itemActual;
        if (variance !== 0) {
          inwardVarianceUnits += variance;
          inwardVarianceSkuCount += 1;
          if (lineReason) inwardVarianceReasons.add(lineReason);
          if (variance < 0) {
            shortSuppliedSkuIds.add(item.sku_id);
            shortSuppliedDetails.push(`${item.sku_name}: rec ${itemActual}/${itemExpected}`);
          }
        }

        const inwardEntry: StockLedgerEntry = {
          id: `stk_inward_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          tenant_id: targetPO.tenant_id,
          dispatch_point_id: dpId,
          company_id: targetPO.company_id,
          sku_id: item.sku_id,
          entry_type: 'INWARD',
          quantity: itemActual,
          expected_quantity: itemExpected,
          variance_quantity: variance,
          variance_reason: variance !== 0 ? (lineReason || 'Dock variance recorded') : undefined,
          reference_doc_type: 'INWARD_CHALLAN',
          reference_doc_id: effectiveChallanRef,
          po_id: targetPO.id,
          vehicle_number: vehicleNo || 'Factory Transit Truck',
          timestamp: now,
          performed_by_user_id: memoryStore.currentUserId || '',
          dispatcher_name: dispatcherName || currentUser?.name || 'Depot Inward Dock',
          notes: `Stock Inward from Principal PO #${targetPO.po_number} (${targetPO.company_name}).${
            variance !== 0 ? ` Variance: ${variance > 0 ? `+${variance}` : variance} units (${lineReason || 'Dock variance'}).` : ''
          }`,
          ack_status: 'RECEIVED',
          ack_type: 'PAPER_PHOTO',
          ack_by_user_name: dispatcherName || currentUser?.name || 'Depot Inward Dock',
          ack_timestamp: now,
          proof_image_url: challanPhotoUrl || undefined,
        };

        memoryStore.stockLedger = [inwardEntry, ...memoryStore.stockLedger];
        if (isFirebaseConfigured()) {
          saveRecordToFirestore(COLLECTIONS.STOCK_LEDGER, inwardEntry.id, inwardEntry);
        }
      });

      // Update PO status to INWARDED_AT_DEPOT and sync mirrored inward_receipts manifest
      let inwardedPo: PrinciplePurchaseOrder = {
        ...targetPO,
        status: 'INWARDED_AT_DEPOT',
        depot_id: dpId || targetPO.depot_id,
        inwarded_at: now,
        vehicle_no: vehicleNo || targetPO.vehicle_no,
        transporter_lr_no: effectiveChallanRef || targetPO.transporter_lr_no,
        challan_photo_url: challanPhotoUrl || targetPO.challan_photo_url || null,
      };
      memoryStore.purchaseOrders = (memoryStore.purchaseOrders || []).map((po) => {
        if (po.id === poId) {
          inwardedPo = {
            ...po,
            status: 'INWARDED_AT_DEPOT' as const,
            depot_id: dpId || po.depot_id,
            inwarded_at: now,
            vehicle_no: vehicleNo || po.vehicle_no,
            transporter_lr_no: effectiveChallanRef || po.transporter_lr_no,
            challan_photo_url: challanPhotoUrl || po.challan_photo_url || null,
          };
          return inwardedPo;
        }
        return po;
      });
      upsertInwardReceiptFromPO(inwardedPo, computedTotalReceived);

      // Auto-unlock waiting single orders in PO_GENERATED / PUNCHED_TO_PRINCIPAL / PRINCIPAL_DISPATCHED at dpId -> READY_FOR_DISPATCH
      const poById = new Map((memoryStore.purchaseOrders || []).map((p) => [p.id, p]));
      const waitingStatuses: Order['status'][] = [
        'PO_GENERATED',
        'PUNCHED_TO_PRINCIPAL',
        'PRINCIPAL_DISPATCHED',
      ];
      const dpObj = (memoryStore.dispatchPoints || []).find((d) => d.id === dpId);
      const linkedSet = new Set(targetPO.linked_order_ids || []);
      const stockMapAfterInward = getDepotAvailableStockMap(dpId, memoryStore.stockLedger, memoryStore.orders);

      // Sort waiting orders FIFO (linked orders first, then oldest first)
      const candidateOrders = (memoryStore.orders || [])
        .filter((o) => waitingStatuses.includes(o.status))
        .filter((o) => {
          const isExplicitlyLinked =
            linkedSet.has(o.id) ||
            Object.values(o.po_ids_by_company || {}).includes(targetPO.id);
          if (isExplicitlyLinked) return true;
          const ordPrimaryDp = resolveOrderPrimaryDispatchPointId(
            o,
            memoryStore.companies,
            memoryStore.skus,
            memoryStore.dispatchPoints
          );
          const effectiveOrdDp =
            o.dispatch_point_id && o.dispatch_point_id !== UNMAPPED_DISPATCH_POINT_ID
              ? o.dispatch_point_id
              : ordPrimaryDp;
          if (effectiveOrdDp !== dpId) return false;
          return (o.lines || []).some((l) => {
            const lc = l.company_id || memoryStore.skus.find((s) => s.id === l.sku_id)?.company_id || o.company_id;
            return lc === targetPO.company_id;
          });
        })
        .sort((a, b) => {
          const aLinked = linkedSet.has(a.id) ? 0 : 1;
          const bLinked = linkedSet.has(b.id) ? 0 : 1;
          if (aLinked !== bLinked) return aLinked - bLinked;
          return new Date(a.created_at || a.order_date).getTime() - new Date(b.created_at || b.order_date).getTime();
        });

      const unlockOrderIds = new Set<string>();
      const partialWarningOrderIds = new Set<string>();

      for (const ord of candidateOrders) {
        const linesByComp = new Map<string, OrderLine[]>();
        for (const l of ord.lines || []) {
          const compId =
            l.company_id ||
            memoryStore.skus.find((s) => s.id === l.sku_id)?.company_id ||
            (ord.company_id !== 'MULTI' ? ord.company_id : '') ||
            targetPO.company_id;
          if (!linesByComp.has(compId)) linesByComp.set(compId, []);
          linesByComp.get(compId)!.push(l);
        }

        let allCompaniesReady = linesByComp.size > 0;
        for (const [compId, compLines] of linesByComp.entries()) {
          const mappedPoId = ord.po_ids_by_company?.[compId];
          if (mappedPoId === 'DEPOT_STOCK_COVERED') {
            continue;
          }
          if (mappedPoId) {
            const linkedPo = poById.get(mappedPoId);
            if (linkedPo?.status === 'INWARDED_AT_DEPOT') {
              continue;
            }
            allCompaniesReady = false;
            break;
          }

          // Fallback when po_ids_by_company wasn't recorded for this company (e.g. FIFO or unpunched stock-covered brand)
          const anyInwardedPoForComp = (memoryStore.purchaseOrders || []).some(
            (p) =>
              p.company_id === compId &&
              p.status === 'INWARDED_AT_DEPOT' &&
              (p.linked_order_ids?.includes(ord.id) || (p.id === targetPO.id && compId === targetPO.company_id))
          );
          if (anyInwardedPoForComp) {
            continue;
          }
          if (compId === targetPO.company_id && linkedSet.has(ord.id)) {
            continue;
          }
          const compCoveredByDepot = compLines.every((cl) => {
            const reqQty = cl.verified_quantity != null ? Number(cl.verified_quantity) : Number(cl.quantity) || 0;
            const avail = (stockMapAfterInward[cl.sku_id]?.physicalOnHand || 0);
            return avail >= reqQty;
          });
          if (!compCoveredByDepot) {
            allCompaniesReady = false;
            break;
          }
        }

        if (allCompaniesReady) {
          unlockOrderIds.add(ord.id);
          const hasShortSku = (ord.lines || []).some((l) => shortSuppliedSkuIds.has(l.sku_id));
          if (hasShortSku) {
            partialWarningOrderIds.add(ord.id);
          }
        }
      }

      const unlockedOrders: Order[] = [];
      if (unlockOrderIds.size > 0) {
        memoryStore.orders = memoryStore.orders.map((o) => {
          if (!unlockOrderIds.has(o.id)) return o;
          const isPartialShort = partialWarningOrderIds.has(o.id);
          const nextPoIds = o.po_ids_by_company || (linkedSet.has(o.id) ? { [targetPO.company_id]: targetPO.id } : undefined);
          const nextPunchedIds = Array.from(
            new Set([...(o.po_punched_company_ids || []), targetPO.company_id])
          );
          const nextOrder: Order = {
            ...o,
            status: 'READY_FOR_DISPATCH',
            confirmed_at: o.confirmed_at || now,
            dispatch_date: o.dispatch_date || todayIST,
            dispatch_batch_id: o.dispatch_batch_id || `BATCH-${o.dispatch_date || todayIST}`,
            dispatch_point_id:
              o.dispatch_point_id && o.dispatch_point_id !== UNMAPPED_DISPATCH_POINT_ID
                ? o.dispatch_point_id
                : dpId,
            dispatch_point_name: o.dispatch_point_name || dpObj?.name || null,
            is_locked: true,
            po_punched_company_ids: nextPunchedIds,
            po_ids_by_company: nextPoIds,
            partial_inward_warning: isPartialShort ? true : o.partial_inward_warning,
            inward_short_supply_notes: isPartialShort
              ? `Factory short supply on PO #${targetPO.po_number}: ${shortSuppliedDetails.join(', ')}`
              : o.inward_short_supply_notes || null,
            notes: `${o.notes ? `${o.notes} | ` : ''}Unlocked READY_FOR_DISPATCH on inward of PO #${targetPO.po_number} (${todayIST})${
              isPartialShort ? ' [Partial Inward Warning]' : ''
            }`,
          };
          unlockedOrders.push(nextOrder);
          return nextOrder;
        });
      }

      // Create notifications
      const inwardNotifs: WorkflowNotification[] = [
        {
          id: `notif_inward_${Date.now()}`,
          timestamp: now,
          created_at: now,
          tenant_id: targetPO.tenant_id,
          title: `Stock Inward Completed (${targetPO.company_name})`,
          message: `PO #${targetPO.po_number} stock received (${computedTotalReceived} / ${targetPO.total_quantity} units) & inwarded into depot inventory by ${dispatcherName || currentUser?.name || 'Depot Staff'}.${
            unlockedOrders.length > 0 ? ` ${unlockedOrders.length} order(s) unlocked to READY FOR DISPATCH.` : ''
          }`,
          type: 'INWARD_COMPLETED',
          target_roles: ['DISPATCHER', 'ORDER_PUNCHER', 'BILLING', 'ADMIN'],
          related_entity_id: targetPO.po_number,
          related_entity_type: 'PURCHASE_ORDER',
          company_name: targetPO.company_name,
          is_read: false,
        },
      ];
      if (inwardVarianceSkuCount > 0) {
        const varLabel =
          inwardVarianceUnits > 0 ? `+${inwardVarianceUnits}` : `${inwardVarianceUnits}`;
        const combinedReason =
          Array.from(inwardVarianceReasons).join(', ') || varianceReason || 'Dock variance recorded';
        inwardNotifs.push({
          id: `notif_inward_var_${targetPO.id}_${Date.now()}`,
          timestamp: now,
          created_at: now,
          tenant_id: targetPO.tenant_id,
          title: `PO Inward Variance (${varLabel} units) · #${targetPO.po_number}`,
          message: `${targetPO.company_name} PO #${targetPO.po_number}: ${inwardVarianceSkuCount} SKU(s) adjusted (${computedTotalReceived} received vs ${targetPO.total_quantity} expected). Reason: ${combinedReason}.`,
          type: 'INWARD_VARIANCE_LOGGED',
          target_roles: ['ADMIN', 'SUB_ADMIN'],
          related_entity_id: targetPO.po_number,
          related_entity_type: 'PURCHASE_ORDER',
          company_name: targetPO.company_name,
          is_read: false,
        });
      }
      const pickupNotifs = buildSalesRepPickupNotifications(unlockedOrders, 'Principal PO', now);
      const allInwardNotifs = [...pickupNotifs, ...inwardNotifs];
      memoryStore.workflowNotifications = [...allInwardNotifs, ...(memoryStore.workflowNotifications || [])];
      saveWorkflowNotificationsToFirestore(allInwardNotifs);

      persist();

      if (typeof window !== 'undefined' && unlockedOrders.length > 0) {
        const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
        unlockedOrders.forEach((ord) => {
          fetch(`/api/orders/${ord.id}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
            },
            body: JSON.stringify({
              status: 'READY_FOR_DISPATCH',
              confirmed_at: ord.confirmed_at,
              dispatch_date: ord.dispatch_date,
              dispatch_batch_id: ord.dispatch_batch_id,
              dispatch_point_id: ord.dispatch_point_id,
              dispatch_point_name: ord.dispatch_point_name,
              is_locked: true,
              po_punched_company_ids: ord.po_punched_company_ids,
              po_ids_by_company: ord.po_ids_by_company,
              partial_inward_warning: ord.partial_inward_warning,
              inward_short_supply_notes: ord.inward_short_supply_notes,
              notes: ord.notes,
            }),
          }).catch((err) => console.warn('[DB SYNC] Failed to unlock READY_FOR_DISPATCH order on server:', err));

          if (isFirebaseConfigured()) {
            saveRecordToFirestore(COLLECTIONS.ORDERS, ord.id, ord);
          }
          syncDispatchAllocationForOrder(ord);
        });
      }

      return {
        unlockedCount: unlockedOrders.length,
        unlockedOrderNumbers: unlockedOrders.map((o) => o.order_number),
        shortSupplied: shortSuppliedSkuIds.size > 0,
      };
    },

    // Pillar 4 (Manual Multi-SKU): Log Unlinked Direct Challan / Return Inward Batch
    recordManualInwardBatch: (params: {
      tenantId?: string;
      dispatchPointId: string;
      dispatchPointName?: string | null;
      companyId: string;
      companyName: string;
      companyCode?: string;
      challanRef: string;
      vehicleNo?: string;
      notes?: string;
      proofImageUrl?: string;
      performedByUserId: string;
      dispatcherName?: string;
      items: Array<{
        skuId: string;
        expectedQty: number;
        actualQty: number;
        varianceReason?: string;
      }>;
    }): {
      success: boolean;
      referenceDocId: string;
      receiptId?: string;
      entriesCreated: number;
      totalExpected: number;
      totalActual: number;
      netVariance: number;
      error?: string;
    } => {
      const effectiveTenantId = params.tenantId || memoryStore.activeTenantId || 'tenant_ms_enterprises';
      const dispatchPointId = (params.dispatchPointId || '').trim();
      const companyId = (params.companyId || '').trim();

      if (!dispatchPointId) {
        return {
          success: false,
          referenceDocId: '',
          entriesCreated: 0,
          totalExpected: 0,
          totalActual: 0,
          netVariance: 0,
          error: 'Target Dispatch Point is required before logging inward stock.',
        };
      }
      if (!companyId) {
        return {
          success: false,
          referenceDocId: '',
          entriesCreated: 0,
          totalExpected: 0,
          totalActual: 0,
          netVariance: 0,
          error: 'Principal Company Supplier is required.',
        };
      }

      const validItems = (params.items || [])
        .map((it) => {
          const rawExp = Number(it.expectedQty);
          const rawAct = Number(it.actualQty);
          return {
            skuId: (it.skuId || '').trim(),
            expectedQty: Number.isFinite(rawExp) ? Math.max(0, Math.round(rawExp)) : 0,
            actualQty: Number.isFinite(rawAct) ? Math.max(0, Math.round(rawAct)) : 0,
            varianceReason: (it.varianceReason || '').trim(),
          };
        })
        .filter((it) => Boolean(it.skuId) && (it.actualQty > 0 || it.expectedQty > 0));

      if (validItems.length === 0) {
        return {
          success: false,
          referenceDocId: '',
          entriesCreated: 0,
          totalExpected: 0,
          totalActual: 0,
          netVariance: 0,
          error: 'Add at least one SKU row with expected or actual quantity greater than 0.',
        };
      }

      const nowMs = Date.now();
      const timestamp = new Date(nowMs).toISOString();
      const companyCode = (params.companyCode || 'MAN').trim() || 'MAN';
      const referenceDocId =
        params.challanRef.trim() || `CH-${companyCode}-${String(nowMs).slice(-4)}`;
      const vehicleNo = (params.vehicleNo || '').trim() || 'Manual Delivery';
      const effectiveActorId =
        (params.performedByUserId || '').trim() ||
        memoryStore.currentUserId ||
        currentUser?.id ||
        'system';
      const effectiveDispatcherName =
        (params.dispatcherName || '').trim() ||
        currentUser?.name ||
        'Depot Inward Dock';
      const customNotes = (params.notes || '').trim();

      const newLedgerEntries: StockLedgerEntry[] = [];
      const receiptItems: InwardReceiptItem[] = [];
      const varianceReasonsSet = new Set<string>();

      let totalExpected = 0;
      let totalActual = 0;
      let totalAmount = 0;
      let varianceSkuCount = 0;

      validItems.forEach((item, idx) => {
        const varianceQty = item.actualQty - item.expectedQty;
        totalExpected += item.expectedQty;
        totalActual += item.actualQty;

        if (varianceQty !== 0) {
          varianceSkuCount += 1;
          if (item.varianceReason) varianceReasonsSet.add(item.varianceReason);
        }

        const matchedSku = (memoryStore.skus || []).find((s) => s.id === item.skuId);
        const unitPurchasePrice =
          Number(matchedSku?.landing_price ?? matchedSku?.pts ?? matchedSku?.ptr ?? 0) || 0;
        const lineAmount = Number((item.actualQty * unitPurchasePrice).toFixed(2));
        totalAmount += lineAmount;

        const varianceNote =
          varianceQty !== 0
            ? ` Variance: ${varianceQty > 0 ? `+${varianceQty}` : varianceQty} units (${
                item.varianceReason || 'Manual inward variance recorded'
              }).`
            : '';
        const entryNotes = `Manual Stock Inward #${referenceDocId} (${params.companyName}).${varianceNote}${
          customNotes ? ` Note: ${customNotes}` : ''
        }`;

        const entry: StockLedgerEntry = {
          id: `stk_inward_${nowMs}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
          tenant_id: effectiveTenantId,
          dispatch_point_id: dispatchPointId,
          company_id: companyId,
          sku_id: item.skuId,
          entry_type: 'INWARD',
          quantity: item.actualQty,
          expected_quantity: item.expectedQty,
          variance_quantity: varianceQty,
          variance_reason:
            varianceQty !== 0
              ? item.varianceReason || 'Manual inward variance recorded'
              : undefined,
          reference_doc_type: 'INWARD_CHALLAN',
          reference_doc_id: referenceDocId,
          vehicle_number: vehicleNo,
          timestamp,
          performed_by_user_id: effectiveActorId,
          dispatcher_name: effectiveDispatcherName,
          notes: entryNotes,
          ack_status: 'RECEIVED',
          ack_type: 'PAPER_PHOTO',
          ack_by_user_name: effectiveDispatcherName,
          ack_timestamp: timestamp,
          proof_image_url: params.proofImageUrl || undefined,
        };
        newLedgerEntries.push(entry);

        receiptItems.push({
          sku_id: item.skuId,
          sku_code: matchedSku?.code || '',
          sku_name: matchedSku?.name || item.skuId,
          pack_size: matchedSku?.pack_size || '',
          expected_quantity: item.expectedQty,
          received_quantity: item.actualQty,
          purchase_price: unitPurchasePrice,
          total_amount: lineAmount,
          variance_reason: varianceQty !== 0 ? (item.varianceReason || null) : null,
        });
      });

      const netVariance = totalActual - totalExpected;

      // Prepend all batch entries and save to Firestore stock_ledger
      memoryStore.stockLedger = [...newLedgerEntries, ...(memoryStore.stockLedger || [])];
      if (isFirebaseConfigured()) {
        newLedgerEntries.forEach((entry) => {
          saveRecordToFirestore(COLLECTIONS.STOCK_LEDGER, entry.id, entry);
        });
      }

      // Write mirrored standalone InwardReceipt manifest
      const resolvedDp = (memoryStore.dispatchPoints || []).find((dp) => dp.id === dispatchPointId);
      const receiptId = `inw_man_${nowMs}`;
      const manualReceipt: InwardReceipt = {
        id: receiptId,
        tenant_id: effectiveTenantId,
        dispatch_point_id: dispatchPointId,
        dispatch_point_name: params.dispatchPointName || resolvedDp?.name || null,
        po_id: '',
        po_number: referenceDocId,
        company_id: companyId,
        company_name: params.companyName,
        company_code: companyCode,
        status: 'INWARDED',
        items: receiptItems,
        total_quantity: totalExpected,
        total_received_quantity: totalActual,
        total_amount: Number(totalAmount.toFixed(2)),
        linked_order_ids: [],
        transporter_lr_no: referenceDocId,
        vehicle_no: params.vehicleNo?.trim() || null,
        challan_photo_url: params.proofImageUrl || null,
        proof_image_url: params.proofImageUrl || null,
        created_at: timestamp,
        updated_at: timestamp,
      };
      memoryStore.inwardReceipts = [manualReceipt, ...(memoryStore.inwardReceipts || [])];
      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.INWARD_RECEIPTS, manualReceipt.id, manualReceipt);
      }

      // Emit workflow notifications
      const inwardNotifs: WorkflowNotification[] = [
        {
          id: `notif_inward_man_${nowMs}`,
          timestamp,
          created_at: timestamp,
          tenant_id: effectiveTenantId,
          title: `Manual Stock Inward Logged (${params.companyName})`,
          message: `Challan #${referenceDocId}: ${validItems.length} SKU(s) inwarded (${totalActual} / ${totalExpected} units) into ${
            manualReceipt.dispatch_point_name || 'depot'
          } inventory by ${effectiveDispatcherName}.`,
          type: 'INWARD_COMPLETED',
          target_roles: ['DISPATCHER', 'ORDER_PUNCHER', 'BILLING', 'ADMIN'],
          related_entity_id: referenceDocId,
          related_entity_type: 'STOCK_LEDGER',
          company_name: params.companyName,
          dispatch_point_id: dispatchPointId,
          is_read: false,
        },
      ];
      if (varianceSkuCount > 0) {
        const varLabel = netVariance > 0 ? `+${netVariance}` : `${netVariance}`;
        const combinedReason =
          Array.from(varianceReasonsSet).join(', ') || 'Manual inward variance recorded';
        inwardNotifs.push({
          id: `notif_inward_man_var_${nowMs}`,
          timestamp,
          created_at: timestamp,
          tenant_id: effectiveTenantId,
          title: `Manual Inward Variance (${varLabel} units) · #${referenceDocId}`,
          message: `${params.companyName} Challan #${referenceDocId}: ${varianceSkuCount} SKU(s) adjusted (${totalActual} received vs ${totalExpected} expected). Reason: ${combinedReason}.`,
          type: 'INWARD_VARIANCE_LOGGED',
          target_roles: ['ADMIN', 'SUB_ADMIN'],
          related_entity_id: referenceDocId,
          related_entity_type: 'STOCK_LEDGER',
          company_name: params.companyName,
          dispatch_point_id: dispatchPointId,
          is_read: false,
        });
      }
      memoryStore.workflowNotifications = [
        ...inwardNotifs,
        ...(memoryStore.workflowNotifications || []),
      ];
      saveWorkflowNotificationsToFirestore(inwardNotifs);

      persist();

      return {
        success: true,
        referenceDocId,
        receiptId,
        entriesCreated: newLedgerEntries.length,
        totalExpected,
        totalActual,
        netVariance,
      };
    },

    // Inter-Depot Closing Stock Transfer (Spoke Depot -> Central Hub OFC-01)
    createInterDepotClosingTransfer: (params: {
      sourceDispatchPointId: string;
      targetDispatchPointId?: string;
      items: Array<{ skuId: string; quantity: number }>;
      notes?: string;
      proofImageUrl?: string;
    }): { success: boolean; message: string; transfer?: StockTransfer } => {
      const allowedRoles: UserRole[] = ['BILLING', 'ADMIN', 'SUB_ADMIN', 'DISPATCHER'];
      const effectiveRole = (currentUser?.role || activeUserRole) as UserRole;
      if (!allowedRoles.includes(effectiveRole)) {
        return {
          success: false,
          message: 'Only Billing Executive, Dispatcher, Admin, or Sub-Admin can initiate inter-depot stock transfers.',
        };
      }

      const sourceDp = (memoryStore.dispatchPoints || []).find(
        (dp) => dp.id === params.sourceDispatchPointId
      );
      if (!sourceDp) {
        return { success: false, message: 'Select a valid source Spoke Depot.' };
      }

      const targetDp =
        (params.targetDispatchPointId
          ? (memoryStore.dispatchPoints || []).find((dp) => dp.id === params.targetDispatchPointId)
          : undefined) ||
        (memoryStore.dispatchPoints || []).find(
          (dp) => dp.is_central_warehouse || dp.code?.toUpperCase() === 'OFC-01'
        );

      if (!targetDp) {
        return { success: false, message: 'Central Hub (OFC-01) dispatch point is not configured.' };
      }
      if (sourceDp.id === targetDp.id) {
        return { success: false, message: 'Source Spoke Depot and target Central Hub must be different locations.' };
      }

      const cleanItems = (params.items || [])
        .map((it) => ({
          skuId: it.skuId,
          quantity: Math.max(0, Math.round(Number(it.quantity) || 0)),
        }))
        .filter((it) => it.skuId && it.quantity > 0);

      if (cleanItems.length === 0) {
        return { success: false, message: 'Enter at least one SKU with transfer quantity greater than 0.' };
      }

      // Validate live physical on-hand stock at source Spoke Depot
      const sourceStockMap = getDepotAvailableStockMap(
        sourceDp.id,
        memoryStore.stockLedger || [],
        memoryStore.orders || []
      );
      for (const item of cleanItems) {
        const availablePhysical = Math.max(0, sourceStockMap[item.skuId]?.physicalOnHand || 0);
        if (item.quantity > availablePhysical) {
          const sku = (memoryStore.skus || []).find((s) => s.id === item.skuId);
          return {
            success: false,
            message: `Cannot transfer ${item.quantity} units of ${sku?.name || item.skuId}: only ${availablePhysical} available at ${sourceDp.name}.`,
          };
        }
      }

      const now = new Date().toISOString();
      const trfId = `trf_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const trfNumber = `TRF-${sourceDp.code || 'DP'}-${targetDp.code || 'HUB'}-${Date.now().toString().slice(-4)}`;
      const actorName = currentUser?.name || effectiveRole;
      const actorId = memoryStore.currentUserId || currentUser?.id;
      if (!actorId) {
        return {
          success: false,
          message: 'Authentication required: Please sign in before initiating a stock transfer.',
        };
      }
      const transferItems = cleanItems.map((it) => {
        const sku = (memoryStore.skus || []).find((s) => s.id === it.skuId);
        return {
          sku_id: it.skuId,
          sku_code: sku?.code,
          sku_name: sku?.name || it.skuId,
          quantity: it.quantity,
          sent_qty: it.quantity,
          received_at_central_qty: it.quantity,
          company_id: sku?.company_id,
        };
      });
      const totalQty = transferItems.reduce((sum, it) => sum + it.quantity, 0);

      const newTransfer: StockTransfer = {
        id: trfId,
        tenant_id: sourceDp.tenant_id || activeTenantId,
        transfer_number: trfNumber,
        source_dispatch_point_id: sourceDp.id,
        source_dispatch_point_name: sourceDp.name,
        target_dispatch_point_id: targetDp.id,
        target_dispatch_point_name: targetDp.name,
        status: 'COMPLETED',
        transfer_date: now,
        items: transferItems,
        total_quantity: totalQty,
        sent_qty: totalQty,
        received_at_central_qty: totalQty,
        initiated_by_user_id: actorId,
        received_by_user_id: actorId,
        proof_image_url: params.proofImageUrl || null,
        notes: params.notes?.trim() || `Closing stock returned from ${sourceDp.name} to ${targetDp.name}.`,
        created_at: now,
        completed_at: now,
        updated_at: now,
      };

      const ledgerEntries: StockLedgerEntry[] = [];
      transferItems.forEach((it) => {
        const outEntry: StockLedgerEntry = {
          id: `stk_trf_out_${trfId}_${it.sku_id}`,
          tenant_id: newTransfer.tenant_id,
          dispatch_point_id: sourceDp.id,
          company_id: it.company_id,
          sku_id: it.sku_id,
          entry_type: 'CLOSING_TRANSFER_OUT',
          quantity: it.quantity,
          expected_quantity: it.quantity,
          variance_quantity: 0,
          reference_doc_type: 'TRANSFER_NOTE',
          reference_doc_id: trfNumber,
          source_dispatch_point_id: sourceDp.id,
          target_dispatch_point_id: targetDp.id,
          transfer_id: trfId,
          timestamp: now,
          performed_by_user_id: actorId,
          dispatcher_name: actorName,
          notes: `Closing transfer out to ${targetDp.name} (${trfNumber})${params.notes ? ` · ${params.notes}` : ''}`,
          ack_status: 'RECEIVED',
          ack_type: 'APP_CONFIRM',
          ack_by_user_name: actorName,
          ack_timestamp: now,
          proof_image_url: params.proofImageUrl || undefined,
        };
        const inEntry: StockLedgerEntry = {
          id: `stk_trf_in_${trfId}_${it.sku_id}`,
          tenant_id: newTransfer.tenant_id,
          dispatch_point_id: targetDp.id,
          company_id: it.company_id,
          sku_id: it.sku_id,
          entry_type: 'CLOSING_TRANSFER_IN',
          quantity: it.quantity,
          expected_quantity: it.quantity,
          variance_quantity: 0,
          reference_doc_type: 'TRANSFER_NOTE',
          reference_doc_id: trfNumber,
          source_dispatch_point_id: sourceDp.id,
          target_dispatch_point_id: targetDp.id,
          transfer_id: trfId,
          timestamp: now,
          performed_by_user_id: actorId,
          dispatcher_name: actorName,
          notes: `Closing transfer received from ${sourceDp.name} (${trfNumber})${params.notes ? ` · ${params.notes}` : ''}`,
          ack_status: 'RECEIVED',
          ack_type: 'APP_CONFIRM',
          ack_by_user_name: actorName,
          ack_timestamp: now,
          proof_image_url: params.proofImageUrl || undefined,
        };
        ledgerEntries.push(outEntry, inEntry);
      });

      memoryStore.stockTransfers = [newTransfer, ...(memoryStore.stockTransfers || [])];
      memoryStore.stockLedger = [...ledgerEntries, ...(memoryStore.stockLedger || [])];

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.STOCK_TRANSFERS, newTransfer.id, newTransfer);
        ledgerEntries.forEach((entry) => {
          saveRecordToFirestore(COLLECTIONS.STOCK_LEDGER, entry.id, entry);
        });
      }

      persist();
      return {
        success: true,
        transfer: newTransfer,
        message: `Transferred ${totalQty} unit(s) across ${transferItems.length} SKU(s) from ${sourceDp.name} to ${targetDp.name} (${trfNumber}).`,
      };
    },

    // Workflow Notifications
    addWorkflowNotification: (notif: WorkflowNotification) => {
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];
      saveWorkflowNotificationsToFirestore([notif]);
      persist();
    },

    markNotificationAsRead: (notifId: string) => {
      let updatedNotif: WorkflowNotification | undefined;
      memoryStore.workflowNotifications = (memoryStore.workflowNotifications || []).map((n) => {
        if (n.id === notifId) {
          updatedNotif = { ...n, is_read: true };
          return updatedNotif;
        }
        return n;
      });
      if (updatedNotif) {
        saveWorkflowNotificationsToFirestore([updatedNotif]);
      }
      persist();
    },

    // Stock Ledger
    addStockLedgerEntry: (entry: StockLedgerEntry) => {
      memoryStore.stockLedger = [entry, ...memoryStore.stockLedger];
      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.STOCK_LEDGER, entry.id, entry);
      }
    },

    updateStockLedgerAck: (
      entryId: string,
      ackStatus: 'PENDING' | 'RECEIVED' | 'DISPUTED',
      ackType?: AckType,
      ackByName?: string,
      proofUrl?: string,
      signatureSvg?: string,
      disputeReason?: string
    ) => {
      const now = new Date().toISOString();
      let updatedEntry: StockLedgerEntry | undefined;

      memoryStore.stockLedger = memoryStore.stockLedger.map((st) => {
        if (st.id === entryId) {
          updatedEntry = {
            ...st,
            ack_status: ackStatus,
            ack_type: ackType || st.ack_type,
            ack_by_user_name: ackByName || st.ack_by_user_name,
            ack_timestamp: now,
            proof_image_url: proofUrl !== undefined ? proofUrl : st.proof_image_url,
            signature_svg: signatureSvg !== undefined ? signatureSvg : st.signature_svg,
            dispute_reason: disputeReason !== undefined ? disputeReason : st.dispute_reason,
          };
          return updatedEntry;
        }
        return st;
      });
      persist();

      if (isFirebaseConfigured() && updatedEntry) {
        saveRecordToFirestore(COLLECTIONS.STOCK_LEDGER, entryId, updatedEntry);
      }
    },

    acknowledgeVarianceAudit: (params: {
      kind: 'PO_INWARD' | 'DELIVERY_ADJUSTMENT';
      refId: string;
      entryIds?: string[];
      orderId?: string;
    }) => {
      const now = new Date().toISOString();
      const actor =
        (memoryStore.users || []).find(
          (u) => u.id === memoryStore.currentUserId || u.firestore_doc_id === memoryStore.currentUserId
        );
      const actorLabel = actor?.name
        ? `${actor.name}${actor.user_code ? ` (${actor.user_code})` : ''}`
        : memoryStore.activeRole;

      const entryIdSet = new Set(params.entryIds || []);
      const touchedLedger: StockLedgerEntry[] = [];
      if (entryIdSet.size > 0) {
        memoryStore.stockLedger = (memoryStore.stockLedger || []).map((st) => {
          if (!entryIdSet.has(st.id)) return st;
          const nextSt: StockLedgerEntry = {
            ...st,
            variance_reviewed_by: actorLabel,
            variance_reviewed_at: now,
          };
          touchedLedger.push(nextSt);
          return nextSt;
        });
      }

      let touchedOrder: Order | undefined;
      if (params.orderId) {
        memoryStore.orders = (memoryStore.orders || []).map((o) => {
          if (o.id !== params.orderId) return o;
          touchedOrder = {
            ...o,
            variance_reviewed_by: actorLabel,
            variance_reviewed_at: now,
          };
          return touchedOrder;
        });
      }

      const updatedNotifs: WorkflowNotification[] = [];
      memoryStore.workflowNotifications = (memoryStore.workflowNotifications || []).map((n) => {
        const isVarianceType =
          n.type === 'INWARD_VARIANCE_LOGGED' ||
          n.type === 'DELIVERY_QTY_ADJUSTED' ||
          n.type === 'PARTIAL_DELIVERY_LOGGED';
        const matchesRef =
          n.related_entity_id === params.refId ||
          n.order_number === params.refId ||
          (params.orderId && n.order_id === params.orderId);
        if (isVarianceType && matchesRef && !n.is_read) {
          const nextN = { ...n, is_read: true };
          updatedNotifs.push(nextN);
          return nextN;
        }
        return n;
      });

      persist();
      if (isFirebaseConfigured()) {
        touchedLedger.forEach((st) =>
          saveRecordToFirestore(COLLECTIONS.STOCK_LEDGER, st.id, st)
        );
        if (touchedOrder) {
          saveRecordToFirestore(COLLECTIONS.ORDERS, touchedOrder.id, touchedOrder);
        }
        if (updatedNotifs.length > 0) {
          saveWorkflowNotificationsToFirestore(updatedNotifs);
        }
      }
    },

    // ==========================================
    // Returnable Asset (Standard Crate) Tracking Module
    // ==========================================

    addReturnableAssetEntry: (entry: ReturnableAssetLedgerEntry) => {
      memoryStore.returnableAssetLedger = [entry, ...(memoryStore.returnableAssetLedger || [])];
      persist();
    },

    recordDeliveryCrates: (params: {
      orderId: string;
      cratesIssued: number;
      cratesReturned: number;
      agentId?: string;
      retailerId?: string;
      notes?: string;
    }) => {
      const now = new Date().toISOString();
      const { orderId, cratesIssued, cratesReturned, agentId, retailerId, notes } = params;

      // 1. Update order record with crate stats
      const targetOrder = memoryStore.orders.find((o) => o.id === orderId);
      if (targetOrder) {
        memoryStore.orders = memoryStore.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                crates_issued: cratesIssued,
                crates_returned: cratesReturned,
              }
            : o
        );
      }

      const effectiveRetailerId = retailerId || targetOrder?.retailer_id;
      const targetRetailer = memoryStore.retailers.find((r) => r.id === effectiveRetailerId);
      const effectiveAgentId = agentId || targetOrder?.commission_agent_id;
      const targetAgent = memoryStore.users.find((u) => u.id === effectiveAgentId);

      const newEntries: ReturnableAssetLedgerEntry[] = [];

      // 2. Retailer custody ledger entry
      if (effectiveRetailerId && targetRetailer) {
        const currentBal = targetRetailer.crate_custody_balance || 0;
        const newBal = Math.max(0, currentBal + cratesIssued - cratesReturned);

        if (cratesIssued > 0) {
          newEntries.push({
            id: `ral_iss_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            tenant_id: activeTenantId,
            asset_sku_id: 'sku_crate_standard',
            asset_name: 'Standard Crate',
            holder_type: 'RETAILER',
            holder_id: effectiveRetailerId,
            holder_name: targetRetailer.name,
            movement_type: 'ISSUED',
            quantity: cratesIssued,
            dispatch_point_id: targetOrder?.dispatch_point_id || null,
            linked_order_id: orderId,
            linked_order_number: targetOrder?.order_number,
            timestamp: now,
            recorded_by_user_id: targetAgent?.id || memoryStore.currentUserId || '',
            recorded_by_user_name: targetAgent?.name || 'Commission Agent',
            running_balance: currentBal + cratesIssued,
            notes: notes ? `${cratesIssued} crates delivered. ${notes}` : `${cratesIssued} standard crates delivered with order`,
          });
        }

        if (cratesReturned > 0) {
          newEntries.push({
            id: `ral_ret_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            tenant_id: activeTenantId,
            asset_sku_id: 'sku_crate_standard',
            asset_name: 'Standard Crate',
            holder_type: 'RETAILER',
            holder_id: effectiveRetailerId,
            holder_name: targetRetailer.name,
            movement_type: 'RETURNED',
            quantity: cratesReturned,
            dispatch_point_id: targetOrder?.dispatch_point_id || null,
            linked_order_id: orderId,
            linked_order_number: targetOrder?.order_number,
            timestamp: now,
            recorded_by_user_id: targetAgent?.id || memoryStore.currentUserId || '',
            recorded_by_user_name: targetAgent?.name || 'Commission Agent',
            running_balance: newBal,
            notes: notes ? `${cratesReturned} empty crates collected. ${notes}` : `${cratesReturned} empty crates collected at store`,
          });
        }

        // Update Retailer in memoryStore
        memoryStore.retailers = memoryStore.retailers.map((r) =>
          r.id === effectiveRetailerId
            ? {
                ...r,
                crate_custody_balance: newBal,
                last_crate_issue_date: cratesIssued > 0 ? now : r.last_crate_issue_date,
                last_crate_return_date: cratesReturned > 0 ? now : r.last_crate_return_date,
              }
            : r
        );
      }

      // 3. Commission Agent van custody update:
      // When CA delivers to store, crates drop off CA's van (-cratesIssued)
      // When CA collects empties, crates enter CA's van (+cratesReturned)
      if (effectiveAgentId && targetAgent) {
        const agentCurrBal = targetAgent.crate_custody_balance || 0;
        const agentNewBal = Math.max(0, agentCurrBal - cratesIssued + cratesReturned);

        memoryStore.users = memoryStore.users.map((u) =>
          u.id === effectiveAgentId
            ? {
                ...u,
                crate_custody_balance: agentNewBal,
                last_crate_return_date: cratesReturned > 0 ? now : u.last_crate_return_date,
              }
            : u
        );
      }

      if (newEntries.length > 0) {
        memoryStore.returnableAssetLedger = [...newEntries, ...(memoryStore.returnableAssetLedger || [])];
      }

      persist();
    },

    // Unified Cross-Dispatch-Point Crate Movement & Ledger Engine (COMMISSION_AGENT, DISTRIBUTOR, RETAILER)
    recordCrateMovement: (params: {
      partyType?: CratePartyType;
      partyId: string;
      dispatchPointId: string;
      movementType: AssetMovementType;
      quantity?: number;
      adjustedBalance?: number;
      returnToDepotCrates?: number;
      referenceDoc?: string;
      vehicleNumber?: string;
      notes?: string;
      linkedOrderId?: string | null;
      linkedOrderNumber?: string | null;
      movementKey?: string;
      actorUserId?: string;
      actorName?: string;
      nowIso?: string;
      skipIfLedgerExists?: boolean;
    }): {
      success: boolean;
      message: string;
      newPartyBalance?: number;
      newDepotAvailableCrates?: number;
      ledgerEntry?: ReturnableAssetLedgerEntry;
    } => {
      const res = recordCrateMovementInternal(params);
      if (res.success) {
        persist();
      }
      return res;
    },

    // Hub-level transfer: Dispatcher/BE issues crates to Commission Agent or logs gate-in return at any depot
    recordHubCrateTransfer: (params: {
      agentId: string;
      dispatchPointId: string;
      movementType: 'ISSUED' | 'RETURNED';
      quantity: number;
      notes?: string;
      dispatcherUserId?: string;
      dispatcherName?: string;
      transferId?: string;
    }) => {
      const res = recordCrateMovementInternal({
        partyType: 'COMMISSION_AGENT',
        partyId: params.agentId,
        dispatchPointId: params.dispatchPointId,
        movementType: params.movementType,
        quantity: params.quantity,
        notes: params.notes,
        actorUserId: params.dispatcherUserId,
        actorName: params.dispatcherName,
        movementKey: params.transferId,
      });
      if (res.success) {
        persist();
      }
      return res;
    },

    // Helper to evaluate crate aging days & leakage risk badge for any holder
    getCrateAgingInfo: (lastReturnDate?: string | null, lastIssueDate?: string | null) => {
      const refDateStr = lastReturnDate || lastIssueDate;
      if (!refDateStr) {
        return { daysHeld: 0, status: 'HEALTHY' as const };
      }
      const refTime = new Date(refDateStr).getTime();
      if (Number.isNaN(refTime)) {
        return { daysHeld: 0, status: 'HEALTHY' as const };
      }
      const nowTime = Date.now();
      const diffDays = Math.max(0, Math.floor((nowTime - refTime) / (1000 * 60 * 60 * 24)));

      if (diffDays >= CRATE_AGING_CRITICAL_DAYS) {
        return { daysHeld: diffDays, status: 'CRITICAL' as const };
      } else if (diffDays >= CRATE_AGING_WARNING_DAYS) {
        return { daysHeld: diffDays, status: 'WARNING' as const };
      }
      return { daysHeld: diffDays, status: 'HEALTHY' as const };
    },

    // Helper to check soft warning triggers for order punch & delivery
    checkRetailerCrateAlert: (retailerId: string) => {
      const retailer = memoryStore.retailers.find((r) => r.id === retailerId);
      if (!retailer) {
        return {
          hasWarning: false,
          isCritical: false,
          balance: 0,
          daysOverdue: 0,
          message: null,
        };
      }

      const balance = retailer.crate_custody_balance || 0;
      const refDateStr = retailer.last_crate_return_date || retailer.last_crate_issue_date;
      let daysOverdue = 0;
      if (refDateStr) {
        const refTime = new Date(refDateStr).getTime();
        if (!Number.isNaN(refTime)) {
          daysOverdue = Math.max(0, Math.floor((Date.now() - refTime) / (1000 * 60 * 60 * 24)));
        }
      }

      const hasHighDeficit = balance >= CRATE_HIGH_DEFICIT_THRESHOLD;
      const isCritical = daysOverdue >= CRATE_AGING_CRITICAL_DAYS || (hasHighDeficit && daysOverdue >= CRATE_AGING_WARNING_DAYS);
      const isWarning = daysOverdue >= CRATE_AGING_WARNING_DAYS || hasHighDeficit;

      let message: string | null = null;
      if (isCritical) {
        message = `High crate deficit & critical leakage risk: ${retailer.name} holds ${balance} unreturned crates (${daysOverdue} days since last return). Please retrieve empty crates!`;
      } else if (isWarning) {
        message = `Soft Warning: ${retailer.name} currently holds ${balance} unreturned crates (${daysOverdue} days since last return).`;
      }

      return {
        hasWarning: isWarning,
        isCritical,
        balance,
        daysOverdue,
        message,
      };
    },

    // Invoice Generation (Strictly gated to post-Delivery DELIVERED orders only)
    // Invoice-time Credit Note / Discounts submitted by BE (non-ADMIN/SUB_ADMIN) enter PENDING_ADMIN_APPROVAL & lock the invoice.
    addInvoice: async (
      invoice: Invoice,
      actorOpts?: { role?: UserRole; userId?: string; userName?: string },
      inlinePayment?: Payment | null,
      amendmentOpts?: {
        lineIssuedQty?: Record<string, number>;
        shortDeliveryReason?: string | null;
        excessDeliveryReason?: string | null;
      }
    ): Promise<{
      success: boolean;
      pendingApproval?: boolean;
      requestId?: string;
      invoice?: Invoice;
      order?: Order;
      payment?: Payment | null;
      marginEntry?: CfsMarginLedgerEntry | null;
      error?: string;
    }> => {
      try {
        const targetOrder = memoryStore.orders.find((o) => o.id === invoice.order_id);
        const invoiceableStatuses: Order['status'][] = ['DELIVERED'];
        if (targetOrder && !invoiceableStatuses.includes(targetOrder.status)) {
          const msg = `[INVOICING GATE] Blocked invoice creation for order ${targetOrder.order_number} in status ${targetOrder.status}. Order must be marked DELIVERED first.`;
          console.warn(msg);
          return { success: false, error: msg };
        }

        const token = memoryStore.authToken || getSavedSession()?.token || null;
        if (!token) {
          return { success: false, error: 'Authentication required. Please sign in again before generating invoices.' };
        }

        const resp = await fetch('/api/invoices', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            invoice,
            inlinePayment: inlinePayment || null,
            ...(amendmentOpts?.lineIssuedQty ? { line_issued_qty: amendmentOpts.lineIssuedQty } : {}),
            ...(amendmentOpts?.shortDeliveryReason ? { short_delivery_reason: amendmentOpts.shortDeliveryReason } : {}),
            ...(amendmentOpts?.excessDeliveryReason ? { excess_delivery_reason: amendmentOpts.excessDeliveryReason } : {}),
          }),
        });

        const data = await resp.json().catch(() => null);
        if (!resp.ok || data?.success === false) {
          if (resp.status === 409 && data?.liveOrder) {
            memoryStore.orders = memoryStore.orders.map((o) =>
              o.id === data.liveOrder.id ? data.liveOrder : o
            );
            persist();
          }
          return {
            success: false,
            error: data?.error || `Failed to generate invoice (HTTP ${resp.status}).`,
          };
        }

        const committedInvoice: Invoice = data.invoice;
        const committedOrder: Order | null = data.order || null;
        const committedPayment: Payment | null = data.payment || null;
        const committedMarginEntry: CfsMarginLedgerEntry | null = data.marginEntry || null;
        const committedCnRequest: CreditNoteRequest | null = data.creditNoteRequest || null;
        const committedStockEntries: StockLedgerEntry[] = Array.isArray(data.stockLedgerEntries)
          ? data.stockLedgerEntries
          : [];
        const isPendingApproval = Boolean(data.pendingApproval);
        const requestId: string | undefined = data.requestId || committedCnRequest?.id;
        const now = committedInvoice.verified_at || committedInvoice.created_at || new Date().toISOString();
        const actingRole = actorOpts?.role || memoryStore.activeRole;
        const actorName = actorOpts?.userName || actingRole || 'Billing Executive';

        // Update memoryStore ONLY after atomic server confirmation
        memoryStore.invoices = [
          committedInvoice,
          ...memoryStore.invoices.filter((i) => i.id !== committedInvoice.id),
        ];

        if (committedOrder) {
          memoryStore.orders = memoryStore.orders.map((o) =>
            o.id === committedOrder.id ? committedOrder : o
          );
        }

        if (committedStockEntries.length > 0) {
          const reconciledMap = new Map(committedStockEntries.map((st) => [st.id, st]));
          const updatedExisting = (memoryStore.stockLedger || []).map((st) =>
            reconciledMap.has(st.id) ? reconciledMap.get(st.id)! : st
          );
          const existingIds = new Set(updatedExisting.map((st) => st.id));
          const newlyAdded = committedStockEntries.filter((st) => !existingIds.has(st.id));
          memoryStore.stockLedger = [...newlyAdded, ...updatedExisting];
        }

        if (committedPayment) {
          memoryStore.payments = [
            committedPayment,
            ...memoryStore.payments.filter((p) => p.id !== committedPayment.id),
          ];
        }

        if (committedMarginEntry) {
          const legacyAccrualId = `cml_inv_${committedInvoice.id}`;
          memoryStore.cfsMarginLedger = deduplicateCfsMarginLedger([
            committedMarginEntry,
            ...(memoryStore.cfsMarginLedger || []).filter(
              (e) =>
                e.id !== committedMarginEntry.id &&
                e.id !== legacyAccrualId &&
                !(e.entry_type === 'ORDER_MARGIN_ACCRUED' && e.invoice_id === committedInvoice.id)
            ),
          ]);
        }

        if (committedCnRequest) {
          memoryStore.creditNoteRequests = [
            committedCnRequest,
            ...(memoryStore.creditNoteRequests || []).filter((r) => r.id !== committedCnRequest.id),
          ];
          if (isPendingApproval) {
            const notif: WorkflowNotification = {
              id: `notif_cn_pending_${committedCnRequest.id}`,
              timestamp: now,
              created_at: now,
              tenant_id: committedInvoice.tenant_id || memoryStore.activeTenantId,
              title: `Discount Approval Needed — ${committedInvoice.invoice_number}`,
              message: `${actorName} (${actingRole}) requested Credit Note #${committedCnRequest.credit_note_number} of ₹${(committedCnRequest.discount_amount || 0).toLocaleString('en-IN')} on Invoice #${committedInvoice.invoice_number} (${committedCnRequest.party_name}). Invoice is locked pending Admin / Sub-Admin approval.`,
              type: 'CREDIT_NOTE_PENDING_APPROVAL',
              target_roles: ['ADMIN', 'SUB_ADMIN'],
              related_entity_id: committedCnRequest.id,
              related_entity_type: 'CREDIT_NOTE_REQUEST',
              order_id: committedInvoice.order_id || undefined,
              order_number: committedOrder?.order_number || undefined,
              retailer_name: committedCnRequest.party_name,
              is_read: false,
            };
            memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];
            try {
              saveWorkflowNotificationsToFirestore([notif]);
            } catch (notifErr) {
              console.warn('[DB SYNC] Failed to save CN approval notification:', notifErr);
            }
          }
        }

        // Local depot stock dispatch ledger & Sales Rep pickup ledger guards
        const effectiveOrderForStock = committedOrder || targetOrder;
        if (effectiveOrderForStock) {
          recordDepotStockDispatchOutIfMissing(effectiveOrderForStock, {
            refDocId: committedInvoice.invoice_number,
            refDocType: 'ORDER',
            actorName,
          });
        }
        if (
          committedOrder &&
          resolveEffectiveOrderSourceRole(committedOrder, memoryStore.users, memoryStore.distributors) === 'SALES_EXECUTIVE'
        ) {
          recordSalesRepStockPickupDebitIfMissing(committedOrder, {
            actorName: committedInvoice.verified_by || actorName,
          });
        }

        // Keep local party credit summary & backend claims synchronized
        syncPartyCreditAndWriteLedger({
          tenantId: committedInvoice.tenant_id,
          partyId: committedInvoice.retailer_id,
          partyName: committedInvoice.retailer_name,
          invoice: committedInvoice,
          order: committedOrder || targetOrder || null,
          entryType: !targetOrder ? 'ORDER_DEBIT' : undefined,
          debitAmount: !targetOrder ? Math.max(0, committedInvoice.total_amount) : 0,
          creditAmount: 0,
          notes: !targetOrder ? `Invoice #${committedInvoice.invoice_number}` : undefined,
        });

        if (committedInvoice.cfs_user_id) {
          publishAccountSummaryForUserIds(
            [committedInvoice.cfs_user_id],
            committedInvoice.tenant_id,
            now
          );
        }

        const accruedClaims = accrueBackendMarginClaimsForInvoice(
          committedInvoice,
          committedOrder || targetOrder || null
        );
        void accruedClaims;

        persist();

        return {
          success: true,
          pendingApproval: isPendingApproval,
          requestId,
          invoice: committedInvoice,
          order: committedOrder || undefined,
          payment: committedPayment,
          marginEntry: committedMarginEntry,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unexpected error while posting invoice.';
        console.error('[INVOICING ERROR] addInvoice failed:', err);
        return { success: false, error: msg };
      }
    },

    // Accrue claims helper exposed on store actions for manual/repair triggers
    accrueBackendMarginClaimsForInvoice: (invoice: Invoice, orderOverride?: Order | null): Claim[] =>
      accrueBackendMarginClaimsForInvoice(invoice, orderOverride),

    // Create consolidated Multi-SKU Claim (with optional atomic ADJUSTMENT_DAMAGE stock deduction)
    createMultiSkuClaim: (params: {
      tenantId?: string;
      companyId: string;
      companyName?: string;
      dispatchPointId?: string;
      claimType: 'DAMAGE_EXPIRY' | 'PRICE_DIFFERENCE' | 'PROMOTIONAL';
      sourceType: 'DAMAGE_STOCK' | 'INWARD_VARIANCE' | 'MANUAL';
      sourceReferenceIds?: string[];
      proofImageUrls?: string[];
      notes?: string;
      deductFromDepotStock: boolean;
      performedByUserId?: string;
      lines: Array<{
        sku_id: string;
        quantity: number;
        rate_per_unit: number;
        reason?: string;
      }>;
    }): { success: boolean; claim?: Claim; error?: string } => {
      const authCheck = getAuthorizedClaimActor(CLAIM_CREATE_ROLES, params.tenantId);
      if (!authCheck.ok) {
        return { success: false, error: authCheck.error };
      }
      const { actor, tenantId } = authCheck;

      // Dispatchers are strictly restricted to damage claim logging only
      if (actor.role === 'DISPATCHER' && params.claimType !== 'DAMAGE_EXPIRY') {
        return {
          success: false,
          error: 'Dispatchers are authorized to log Damage / Expiry claims only.',
        };
      }

      if (!params.companyId) {
        return { success: false, error: 'Principal Company is required.' };
      }
      const comp = (memoryStore.companies || []).find(
        (c) => c.id === params.companyId && c.tenant_id === tenantId
      );
      if (!comp) {
        return { success: false, error: 'Principal Company not found in active tenant.' };
      }

      if (!Array.isArray(params.lines) || params.lines.length === 0) {
        return { success: false, error: 'Add at least one SKU line item.' };
      }

      const seenSkuIds = new Set<string>();
      const builtLines: NonNullable<Claim['lines']> = [];
      let totalQty = 0;
      let totalAmount = 0;

      for (const rawLine of params.lines) {
        if (!rawLine.sku_id) continue;
        if (seenSkuIds.has(rawLine.sku_id)) {
          return { success: false, error: 'Duplicate SKU lines are not allowed in the same claim.' };
        }
        seenSkuIds.add(rawLine.sku_id);

        const qty = Math.max(0, Number(rawLine.quantity) || 0);
        const rate = Math.max(0, Number(rawLine.rate_per_unit) || 0);
        if (qty <= 0) {
          return { success: false, error: 'All SKU claim quantities must be greater than 0.' };
        }
        if (rate <= 0) {
          return { success: false, error: 'All SKU claim rates must be greater than ₹0.' };
        }

        const sku = (memoryStore.skus || []).find(
          (s) => s.id === rawLine.sku_id && s.tenant_id === tenantId
        );
        if (!sku) {
          return { success: false, error: 'One or more selected SKUs were not found in your tenant.' };
        }

        const lineClaimAmount = Math.round(qty * rate * 100) / 100;
        builtLines.push({
          sku_id: sku.id,
          sku_code: sku.code,
          sku_name: sku.name,
          quantity: qty,
          landing_price: Number(sku.landing_price ?? sku.pts ?? 0),
          selling_rate: Number(sku.selling_price ?? sku.ptr ?? 0),
          ...(sku.backend_margin_rate !== undefined ? { backend_margin_rate: sku.backend_margin_rate } : {}),
          rate_per_unit: Math.round(rate * 100) / 100,
          line_claim_amount: lineClaimAmount,
          reason: rawLine.reason?.trim() || undefined,
        });
        totalQty += qty;
        totalAmount += lineClaimAmount;
      }

      if (builtLines.length === 0) {
        return { success: false, error: 'No valid SKU claim lines provided.' };
      }

      totalAmount = Math.round(totalAmount * 100) / 100;
      const shouldDeductStock = Boolean(params.deductFromDepotStock && params.claimType === 'DAMAGE_EXPIRY');
      if (shouldDeductStock && !params.dispatchPointId) {
        return {
          success: false,
          error: 'Select a Dispatch Point / Depot before deducting damaged stock.',
        };
      }
      if (params.dispatchPointId) {
        const dpExists = (memoryStore.dispatchPoints || []).some(
          (dp) => dp.id === params.dispatchPointId && dp.tenant_id === tenantId
        );
        if (!dpExists) {
          return { success: false, error: 'Selected Dispatch Point not found in active tenant.' };
        }
      }

      const nowIso = new Date().toISOString();
      const dateStamp = formatClaimDateStamp(nowIso);
      const tenantExistingClaims = (memoryStore.claims || []).filter((c) => c.tenant_id === tenantId);
      const seqNum = String(tenantExistingClaims.length + 1).padStart(4, '0');
      const claimNumber = `CLM-${dateStamp}-${seqNum}`;
      const claimId = `clm_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const cleanRefs = (params.sourceReferenceIds || []).map((r) => r.trim()).filter(Boolean);
      const safeProofUrls = (params.proofImageUrls || []).filter(
        (u) => typeof u === 'string' && (u.startsWith('data:image/') || u.startsWith('https://') || u.startsWith('http://'))
      );
      const firstLine = builtLines[0];
      const summarySkuName =
        builtLines.length > 1 ? `${firstLine.sku_name} +${builtLines.length - 1} more` : firstLine.sku_name;
      const avgRate = totalQty > 0 ? Math.round((totalAmount / totalQty) * 100) / 100 : firstLine.rate_per_unit;

      const newClaim: Claim = {
        id: claimId,
        tenant_id: tenantId,
        claim_number: claimNumber,
        company_id: comp.id,
        company_name: params.companyName?.trim() || comp.name,
        sku_id: firstLine.sku_id,
        sku_name: summarySkuName,
        invoice_id: cleanRefs[0] || claimNumber,
        claim_type: params.claimType,
        quantity: totalQty,
        rate_per_unit: avgRate,
        claim_amount: totalAmount,
        status: 'RAISED',
        raised_date: nowIso,
        submitted_date: null,
        settled_date: null,
        is_leakage_flagged: false,
        source_type: params.sourceType,
        source_reference_ids: cleanRefs.length > 0 ? cleanRefs : [claimNumber],
        dispatch_point_id: params.dispatchPointId || undefined,
        lines: builtLines,
        proof_image_urls: safeProofUrls.length > 0 ? safeProofUrls : undefined,
        notes: params.notes?.trim() || undefined,
      };

      const stockEntries: StockLedgerEntry[] = [];
      if (shouldDeductStock && params.dispatchPointId) {
        builtLines.forEach((line, idx) => {
          const entry: StockLedgerEntry = {
            id: `stk_dmg_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
            tenant_id: tenantId,
            dispatch_point_id: params.dispatchPointId!,
            company_id: comp.id,
            sku_id: line.sku_id,
            entry_type: 'ADJUSTMENT_DAMAGE',
            quantity: line.quantity,
            reference_doc_type: 'STOCK_CORRECTION',
            reference_doc_id: claimNumber,
            timestamp: nowIso,
            performed_by_user_id: actor.id,
            dispatcher_name: actor.name,
            notes: `Damage/Expiry claim #${claimNumber}${line.reason ? ` — ${line.reason}` : ''}`,
            ack_status: 'RECEIVED',
            ack_type: 'PAPER_PHOTO',
            ack_timestamp: nowIso,
            proof_image_url: safeProofUrls[0] || undefined,
          };
          stockEntries.push(entry);
        });
      }

      const notif: WorkflowNotification = {
        id: `notif_clm_raised_${claimId}`,
        timestamp: nowIso,
        created_at: nowIso,
        tenant_id: tenantId,
        title: `New Claim Raised — ${claimNumber}`,
        message: `${actor.name} (${actor.role}) raised a ${params.claimType.replace(/_/g, ' ')} claim for ${comp.name} (${builtLines.length} SKU(s), ₹${totalAmount.toLocaleString('en-IN')})${shouldDeductStock ? ' with depot stock deducted.' : '.'}`,
        type: 'CLAIM_RAISED',
        target_roles: ['ADMIN', 'SUB_ADMIN', 'BILLING'],
        related_entity_id: claimId,
        related_entity_type: 'CLAIM',
        company_name: comp.name,
        dispatch_point_id: params.dispatchPointId || null,
        is_read: false,
        metadata: {
          claim_number: claimNumber,
          sku_count: builtLines.length,
          claim_amount: totalAmount,
          stock_deducted: shouldDeductStock,
          performed_by_user_id: actor.id,
        },
      };

      memoryStore.claims = [newClaim, ...(memoryStore.claims || [])];
      if (stockEntries.length > 0) {
        memoryStore.stockLedger = [...stockEntries, ...(memoryStore.stockLedger || [])];
      }
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];
      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.CLAIMS, newClaim.id, newClaim);
        stockEntries.forEach((entry) => {
          saveRecordToFirestore(COLLECTIONS.STOCK_LEDGER, entry.id, entry);
        });
        saveWorkflowNotificationsToFirestore([notif]);
      }

      return { success: true, claim: newClaim };
    },

    // Settlement & lifecycle transition action with strict RBAC and validation
    settleOrUpdateClaim: (params: {
      claimId: string;
      status: Claim['status'];
      credit_note_number?: string;
      credit_note_date?: string;
      approved_amount?: number;
      settled_amount?: number;
      short_claim_reason?: string;
      rejection_reason?: string;
      notes?: string;
    }): { success: boolean; claim?: Claim; error?: string } => {
      const authCheck = getAuthorizedClaimActor(CLAIM_MANAGE_ROLES);
      if (!authCheck.ok) {
        return { success: false, error: authCheck.error };
      }
      const { actor, tenantId } = authCheck;

      const existing = (memoryStore.claims || []).find(
        (c) => c.id === params.claimId && c.tenant_id === tenantId
      );
      if (!existing) {
        return { success: false, error: 'Claim record not found in your tenant.' };
      }

      const allowedTransitions: Record<Claim['status'], Claim['status'][]> = {
        RAISED: ['SUBMITTED', 'UNDER_REVIEW', 'SETTLED', 'REJECTED'],
        SUBMITTED: ['UNDER_REVIEW', 'SETTLED', 'REJECTED'],
        UNDER_REVIEW: ['SETTLED', 'REJECTED'],
        SETTLED: [],
        REJECTED: [],
      };

      if (!allowedTransitions[existing.status]?.includes(params.status)) {
        return {
          success: false,
          error: `Invalid claim status transition from ${existing.status} to ${params.status}.`,
        };
      }

      const nowIso = new Date().toISOString();
      let updatedClaim: Claim = {
        ...existing,
        status: params.status,
        submitted_date:
          params.status === 'SUBMITTED' || params.status === 'UNDER_REVIEW'
            ? (existing.submitted_date || nowIso)
            : existing.submitted_date,
        ...(params.notes !== undefined ? { notes: params.notes.trim() || existing.notes } : {}),
      };

      if (params.status === 'SETTLED') {
        const cnNumber = (params.credit_note_number || '').trim();
        const cnDate = (params.credit_note_date || '').trim();
        const settledAmt = Number(params.settled_amount);
        const approvedAmt =
          params.approved_amount !== undefined && Number.isFinite(Number(params.approved_amount))
            ? Math.max(0, Number(params.approved_amount))
            : Math.max(0, settledAmt);

        if (!cnNumber) {
          return { success: false, error: 'Principal Credit Note Number is required to settle a claim.' };
        }
        if (!cnDate) {
          return { success: false, error: 'Credit Note Date is required to settle a claim.' };
        }
        if (!Number.isFinite(settledAmt) || settledAmt < 0) {
          return { success: false, error: 'Enter a valid settled amount (₹).' };
        }
        if (settledAmt < existing.claim_amount && !(params.short_claim_reason || '').trim()) {
          return {
            success: false,
            error: 'Short-claim reason is required when settled amount is less than claimed amount.',
          };
        }

        updatedClaim = {
          ...updatedClaim,
          settled_date: nowIso,
          credit_note_number: cnNumber,
          credit_note_date: cnDate,
          approved_amount: Math.round(approvedAmt * 100) / 100,
          settled_amount: Math.round(settledAmt * 100) / 100,
          ...(settledAmt < existing.claim_amount
            ? { short_claim_reason: (params.short_claim_reason || '').trim() }
            : { short_claim_reason: undefined }),
          is_leakage_flagged: false,
        };
      } else if (params.status === 'REJECTED') {
        const rejReason = (params.rejection_reason || '').trim();
        if (!rejReason) {
          return { success: false, error: 'Rejection reason is required when rejecting a claim.' };
        }
        updatedClaim = {
          ...updatedClaim,
          rejection_reason: rejReason,
          is_leakage_flagged: false,
        };
      }

      memoryStore.claims = (memoryStore.claims || []).map((c) =>
        c.id === existing.id ? updatedClaim : c
      );

      let auditNotif: WorkflowNotification | null = null;
      if (params.status === 'SETTLED' || params.status === 'REJECTED') {
        auditNotif = {
          id: `notif_clm_${params.status.toLowerCase()}_${existing.id}_${Date.now()}`,
          timestamp: nowIso,
          created_at: nowIso,
          tenant_id: tenantId,
          title:
            params.status === 'SETTLED'
              ? `Claim Settled — ${existing.claim_number}`
              : `Claim Rejected — ${existing.claim_number}`,
          message:
            params.status === 'SETTLED'
              ? `${actor.name} settled ${existing.claim_number} (${existing.company_name}) via CN #${updatedClaim.credit_note_number} for ₹${(updatedClaim.settled_amount ?? 0).toLocaleString('en-IN')}.`
              : `${actor.name} rejected ${existing.claim_number} (${existing.company_name}). Reason: ${updatedClaim.rejection_reason}.`,
          type: params.status === 'SETTLED' ? 'CLAIM_SETTLED' : 'CLAIM_REJECTED',
          target_roles: ['ADMIN', 'SUB_ADMIN', 'BILLING'],
          related_entity_id: existing.id,
          related_entity_type: 'CLAIM',
          company_name: existing.company_name,
          is_read: false,
          metadata: {
            claim_number: existing.claim_number,
            acted_by_user_id: actor.id,
            credit_note_number: updatedClaim.credit_note_number || null,
            settled_amount: updatedClaim.settled_amount ?? null,
            rejection_reason: updatedClaim.rejection_reason || null,
          },
        };
        memoryStore.workflowNotifications = [auditNotif, ...(memoryStore.workflowNotifications || [])];
      }

      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.CLAIMS, updatedClaim.id, updatedClaim);
        if (auditNotif) {
          saveWorkflowNotificationsToFirestore([auditNotif]);
        }
      }

      return { success: true, claim: updatedClaim };
    },

    // Audit trail for Principal Company Claim annexure exports
    logClaimExportAudit: (params: {
      companyId: string;
      claimCount: number;
      claimNumbers?: string[];
    }): { success: boolean; error?: string } => {
      const authCheck = getAuthorizedClaimActor(CLAIM_MANAGE_ROLES);
      if (!authCheck.ok) {
        return { success: false, error: authCheck.error };
      }
      const { actor, tenantId } = authCheck;
      const nowIso = new Date().toISOString();
      const compName =
        params.companyId === 'ALL'
          ? 'All Principal Companies'
          : (memoryStore.companies || []).find((c) => c.id === params.companyId && c.tenant_id === tenantId)?.name ||
            params.companyId;

      const auditEntry: WorkflowNotification = {
        id: `notif_clm_export_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        created_at: nowIso,
        tenant_id: tenantId,
        title: `Claim Annexure Exported — ${compName}`,
        message: `${actor.name} (${actor.role}) exported ${params.claimCount} claim(s) for ${compName}.`,
        type: 'CLAIM_EXPORTED',
        target_roles: ['ADMIN', 'SUB_ADMIN'],
        related_entity_type: 'CLAIM',
        company_name: compName,
        is_read: false,
        metadata: {
          exported_by_user_id: actor.id,
          exported_by_name: actor.name,
          exported_at: nowIso,
          company_id: params.companyId,
          claim_count: params.claimCount,
          claim_numbers: (params.claimNumbers || []).slice(0, 50),
        },
      };

      memoryStore.workflowNotifications = [auditEntry, ...(memoryStore.workflowNotifications || [])];
      persist();
      if (isFirebaseConfigured()) {
        saveWorkflowNotificationsToFirestore([auditEntry]);
      }
      return { success: true };
    },

    // Backward-compatible claim status wrapper with strict RBAC + tenant guard
    updateClaimStatus: (claimId: string, status: Claim['status']) => {
      const authCheck = getAuthorizedClaimActor(CLAIM_MANAGE_ROLES);
      if (!authCheck.ok) {
        console.warn('[CLAIMS RBAC]', authCheck.error);
        return;
      }
      const today = new Date().toISOString();
      let updatedClaim: Claim | undefined;

      memoryStore.claims = (memoryStore.claims || []).map((c) => {
        if (c.id === claimId && c.tenant_id === authCheck.tenantId) {
          updatedClaim = {
            ...c,
            status,
            submitted_date: status === 'SUBMITTED' ? (c.submitted_date || today) : c.submitted_date,
            settled_date: status === 'SETTLED' ? today : c.settled_date,
          };
          return updatedClaim;
        }
        return c;
      });
      if (!updatedClaim) return;
      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.CLAIMS, claimId, updatedClaim);
      }
    },

    // Retailer Credit Limit
    updateRetailerCreditLimit: (id: string, limit: number) => {
      const sanitizedLimit = Math.max(0, Number(limit) || 0);
      let updated: Retailer | undefined;
      memoryStore.retailers = memoryStore.retailers.map((r) => {
        if (r.id === id) {
          updated = { ...r, credit_limit: sanitizedLimit };
          return updated;
        }
        return r;
      });
      if (updated) {
        syncPartyCreditAndWriteLedger({
          tenantId: updated.tenant_id || memoryStore.activeTenantId,
          partyId: id,
          partyName: updated.name,
        });
      }
      persist();
    },

    // Unified Party Credit Gate Actions (Retailer, Distributor, CFS User) -> Cloud Firestore + Backend Sync
    syncCreditGateFromFirestore: async (): Promise<boolean> => {
      if (!isFirebaseConfigured()) return false;
      const res = await fetchCreditGateCollectionsFromFirestore();
      if (!res.success) return false;
      if (res.users) memoryStore.users = res.users;
      if (res.distributors) memoryStore.distributors = res.distributors;
      if (res.retailers) memoryStore.retailers = res.retailers;
      if (res.orders) memoryStore.orders = res.orders;
      if (res.invoices) memoryStore.invoices = res.invoices;
      if (res.payments) memoryStore.payments = res.payments;
      if (res.partyLedger) memoryStore.partyLedger = res.partyLedger;
      if (res.creditNoteRequests) memoryStore.creditNoteRequests = res.creditNoteRequests;
      if (res.salesRepRemittanceLedger) memoryStore.salesRepRemittanceLedger = res.salesRepRemittanceLedger;
      syncMissingOrderDebitLedgerEntries();
      reconcileUnallocatedVerifiedPaymentsInStore();
      syncCfsMarginLedgerAndPersist();
      memoryStore.lastSyncedAt = new Date().toISOString();
      persist();
      await runStartupPartyLedgerReconcile(true);
      return true;
    },

    updatePartyCreditLimit: async (
      partyKind: CreditPartyKind,
      id: string,
      newLimit: number,
      linkedIds?: { linkedUserId?: string; linkedDistributorId?: string }
    ): Promise<{ success: boolean; error?: string }> => {
      const sanitizedLimit = Math.max(0, Number(newLimit) || 0);
      const persistWrites: Promise<any>[] = [];
      let partyTenantId = memoryStore.activeTenantId;
      let partyName = '';

      if (partyKind === 'RETAILER') {
        let updatedRet: Retailer | undefined;
        memoryStore.retailers = memoryStore.retailers.map((r) => {
          if (r.id === id) {
            updatedRet = { ...r, credit_limit: sanitizedLimit };
            partyTenantId = r.tenant_id || partyTenantId;
            partyName = r.name;
            return updatedRet;
          }
          return r;
        });
        if (isFirebaseConfigured() && updatedRet) {
          persistWrites.push(saveRecordToFirestore(COLLECTIONS.RETAILERS, id, updatedRet));
        }
      } else if (partyKind === 'DISTRIBUTOR_INSTITUTION' || linkedIds?.linkedDistributorId) {
        const targetDistId = partyKind === 'DISTRIBUTOR_INSTITUTION' ? id : linkedIds!.linkedDistributorId!;
        let updatedDist: DistributorInstitution | undefined;
        memoryStore.distributors = (memoryStore.distributors || []).map((d) => {
          if (d.id === targetDistId) {
            updatedDist = { ...d, credit_limit: sanitizedLimit, updated_at: new Date().toISOString() };
            partyTenantId = d.tenant_id || partyTenantId;
            partyName = d.name;
            return updatedDist;
          }
          return d;
        });
        if (isFirebaseConfigured() && updatedDist) {
          persistWrites.push(saveRecordToFirestore(COLLECTIONS.DISTRIBUTORS, targetDistId, updatedDist));
        }
      }

      const targetUserId = partyKind === 'USER' ? id : linkedIds?.linkedUserId;
      if (targetUserId) {
        let updatedUser: User | undefined;
        memoryStore.users = memoryStore.users.map((u) => {
          if (u.id === targetUserId || u.firestore_doc_id === targetUserId) {
            updatedUser = { ...u, credit_limit: sanitizedLimit, credit_gate_enabled: true };
            partyTenantId = u.tenant_id || partyTenantId;
            if (!partyName) partyName = u.name;
            return updatedUser;
          }
          return u;
        });

        const creditToken = memoryStore.authToken || getSavedSession()?.token || null;
        persistWrites.push(
          fetch(`/api/users/${encodeURIComponent(targetUserId)}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              ...(creditToken ? { Authorization: `Bearer ${creditToken}` } : {}),
            },
            body: JSON.stringify({ credit_limit: sanitizedLimit, credit_gate_enabled: true }),
          }).catch((err) => console.warn('[DB SYNC] Failed to sync user credit limit to backend DB:', err))
        );

        if (isFirebaseConfigured() && updatedUser) {
          persistWrites.push(
            saveRecordToFirestore(COLLECTIONS.USERS, updatedUser.firestore_doc_id || updatedUser.id, updatedUser)
          );
        }
      }

      // Immediately recompute utilized_credit, remaining_credit, and fund_shortage across linked records
      syncPartyCreditAndWriteLedger({
        tenantId: partyTenantId,
        partyId: id,
        partyName,
      });

      persist();
      await Promise.allSettled(persistWrites);
      return { success: true };
    },

    removeCreditParty: async (
      partyKind: CreditPartyKind,
      id: string,
      linkedIds?: { linkedUserId?: string; linkedDistributorId?: string }
    ): Promise<{ success: boolean; error?: string }> => {
      const persistWrites: Promise<any>[] = [];

      if (partyKind === 'RETAILER') {
        memoryStore.retailers = memoryStore.retailers.filter((r) => r.id !== id);
        memoryStore.beats = (memoryStore.beats || []).map((b) => {
          if (b.retailer_ids && b.retailer_ids.includes(id)) {
            const updatedB = { ...b, retailer_ids: b.retailer_ids.filter((rid) => rid !== id) };
            if (isFirebaseConfigured()) {
              persistWrites.push(saveRecordToFirestore(COLLECTIONS.BEATS, b.id, updatedB));
            }
            return updatedB;
          }
          return b;
        });
        if (isFirebaseConfigured()) {
          persistWrites.push(deleteRecordFromFirestore(COLLECTIONS.RETAILERS, id));
        }
      } else if (partyKind === 'DISTRIBUTOR_INSTITUTION') {
        memoryStore.distributors = (memoryStore.distributors || []).filter((d) => d.id !== id);
        if (isFirebaseConfigured()) {
          persistWrites.push(deleteRecordFromFirestore(COLLECTIONS.DISTRIBUTORS, id));
        }
      }

      const targetUserId = partyKind === 'USER' ? id : linkedIds?.linkedUserId;
      if (targetUserId) {
        let updatedUser: User | undefined;
        memoryStore.users = memoryStore.users.map((u) => {
          if (u.id === targetUserId || u.firestore_doc_id === targetUserId) {
            updatedUser = { ...u, credit_gate_enabled: false };
            return updatedUser;
          }
          return u;
        });

        const removeToken = memoryStore.authToken || getSavedSession()?.token || null;
        persistWrites.push(
          fetch(`/api/users/${encodeURIComponent(targetUserId)}`, {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              ...(removeToken ? { Authorization: `Bearer ${removeToken}` } : {}),
            },
            body: JSON.stringify({ credit_gate_enabled: false }),
          }).catch((err) => console.warn('[DB SYNC] Failed to remove user from Credit Gate on backend:', err))
        );

        if (isFirebaseConfigured() && updatedUser) {
          persistWrites.push(
            saveRecordToFirestore(COLLECTIONS.USERS, updatedUser.firestore_doc_id || updatedUser.id, updatedUser)
          );
        }
      }

      persist();
      await Promise.allSettled(persistWrites);
      return { success: true };
    },

    // Payments & Collections Controller Actions
    addPayment: (payment: Payment): { success: boolean; error?: string; payment?: Payment } => {
      const resolvedName = resolvePartyDisplayNameInStore(
        payment.retailer_id,
        payment.retailer_name || payment.remitted_by_name
      );
      const normalizedMode: PaymentMode =
        (payment.payment_mode as string) === 'NEFT' ? 'NEFT_RTGS' : payment.payment_mode;
      const tenantId = payment.tenant_id || memoryStore.activeTenantId;
      const duplicateRef = findDuplicatePaymentReference({
        payments: memoryStore.payments || [],
        paymentMode: normalizedMode,
        referenceNumber: payment.reference_number || payment.utr_number,
        tenantId,
      });
      if (duplicateRef) {
        return {
          success: false,
          error: `Duplicate Reference / UTR "${payment.reference_number || payment.utr_number}" already recorded on Payment #${duplicateRef.payment_number}.`,
        };
      }

      const now = new Date().toISOString();
      const submittedAmount = Math.max(
        0,
        Math.round((Number(payment.submitted_amount ?? payment.amount) || 0) * 100) / 100
      );
      const actorUserId = memoryStore.currentUserId || payment.submitted_by_user_id || payment.collector_id || null;
      const actorUser = actorUserId
        ? (memoryStore.users || []).find((u) => u.id === actorUserId || u.firestore_doc_id === actorUserId)
        : undefined;
      const initialStatus: Payment['status'] =
        payment.payment_purpose !== 'SALES_REP_REMITTANCE' &&
        payment.status === 'VERIFIED' &&
        !canVerifyB2BPayments(memoryStore.activeRole)
          ? 'PENDING'
          : payment.status;

      const submitLog: PaymentAuditLogEntry = {
        id: `pal_sub_${payment.id}_${Date.now()}`,
        payment_id: payment.id,
        tenant_id: tenantId,
        action: initialStatus === 'VERIFIED' ? 'VERIFIED_EXACT' : 'SUBMITTED',
        actor_user_id: actorUserId,
        actor_name: actorUser?.name || payment.collector_name || resolvedName || 'User',
        actor_role: actorUser?.role || memoryStore.activeRole,
        submitted_amount: submittedAmount,
        verified_amount: initialStatus === 'VERIFIED' ? submittedAmount : undefined,
        variance: initialStatus === 'VERIFIED' ? 0 : undefined,
        previous_status: initialStatus,
        next_status: initialStatus,
        created_at: now,
      };

      let storedPayment: Payment = {
        ...payment,
        tenant_id: tenantId,
        retailer_name: resolvedName,
        payment_mode: normalizedMode,
        bank_name: normalizedMode === 'CASH' ? null : (payment.bank_name?.trim() || null),
        amount: submittedAmount,
        submitted_amount: submittedAmount,
        submitted_by_user_id: payment.submitted_by_user_id ?? actorUserId,
        verified_amount: initialStatus === 'VERIFIED' ? submittedAmount : (payment.verified_amount ?? null),
        amount_variance: initialStatus === 'VERIFIED' ? 0 : (payment.amount_variance ?? null),
        discrepancy_status: initialStatus === 'VERIFIED' ? 'NONE' : (payment.discrepancy_status ?? 'NONE'),
        verification_audit_log:
          Array.isArray(payment.verification_audit_log) && payment.verification_audit_log.length > 0
            ? payment.verification_audit_log
            : [submitLog],
        status: initialStatus,
      };

      memoryStore.payments = [storedPayment, ...memoryStore.payments];

      if (storedPayment.payment_purpose === 'SALES_REP_REMITTANCE') {
        if (storedPayment.status === 'VERIFIED') {
          syncSalesRepRemittanceCreditIfMissing(storedPayment, {
            actorUserId: memoryStore.currentUserId || storedPayment.verified_by_user_id || null,
            actorName: storedPayment.collector_name || 'Accountant',
          });
        }
      } else if (storedPayment.status === 'VERIFIED') {
        const appliedAllocs = applyVerifiedPaymentToInvoices(storedPayment, storedPayment.allocations);
        if (appliedAllocs.length > 0) {
          storedPayment = { ...storedPayment, allocations: appliedAllocs };
          memoryStore.payments = memoryStore.payments.map((p) =>
            p.id === storedPayment.id ? storedPayment : p
          );
        }

        syncPartyCreditAndWriteLedger({
          tenantId: storedPayment.tenant_id,
          partyId: storedPayment.retailer_id,
          partyName: storedPayment.retailer_name,
          entryType: 'PAYMENT_CREDIT',
          ledgerId: `pl_pay_${storedPayment.id}`,
          payment: storedPayment,
          debitAmount: 0,
          creditAmount: storedPayment.amount,
          notes: formatCleanPaymentDescription({
            paymentMode: storedPayment.payment_mode,
            referenceNumber: storedPayment.reference_number,
            submittedAmount: storedPayment.submitted_amount ?? storedPayment.amount,
            verifiedAmount: storedPayment.verified_amount ?? storedPayment.amount,
          }),
          actorUserId: storedPayment.verified_by_user_id || actorUserId,
          actorName: storedPayment.collector_name || actorUser?.name || null,
        });
      }

      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.PAYMENTS, storedPayment.id, storedPayment);
        saveRecordToFirestore(COLLECTIONS.PAYMENT_AUDIT_LOGS, submitLog.id, submitLog);
      }

      if (memoryStore.authToken && typeof window !== 'undefined') {
        fetch('/api/payments', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${memoryStore.authToken}`,
          },
          body: JSON.stringify({ payment: storedPayment }),
        }).catch((err) => {
          console.warn('[DB SYNC] Background POST /api/payments failed (local & Firestore saved):', err);
        });
      }

      return { success: true, payment: storedPayment };
    },

    submitSalesRepRemittance: (params: {
      repUserId: string;
      amount: number;
      paymentMode: PaymentMode;
      referenceNumber?: string;
      linkedOrderIds?: string[];
      notes?: string;
      paymentDate?: string;
    }): { success: boolean; payment?: Payment; error?: string } => {
      const repUser = (memoryStore.users || []).find(
        (u) => u.id === params.repUserId || u.firestore_doc_id === params.repUserId
      );
      if (!repUser || repUser.role !== 'SALES_EXECUTIVE') {
        return { success: false, error: 'Remittance can only be submitted for a valid Sales Executive.' };
      }

      const amount = Math.round((Number(params.amount) || 0) * 100) / 100;
      if (amount <= 0) {
        return { success: false, error: 'Remittance amount must be greater than zero.' };
      }

      const now = new Date().toISOString();
      const linkedIds = Array.isArray(params.linkedOrderIds) ? params.linkedOrderIds.filter(Boolean) : [];
      const newRemittance: Payment = {
        id: `pmt_remit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        tenant_id: repUser.tenant_id || memoryStore.activeTenantId,
        payment_number: `RMT-${Math.floor(10000 + Math.random() * 90000)}`,
        retailer_id: repUser.id,
        retailer_name: repUser.name,
        amount,
        payment_mode: params.paymentMode,
        reference_number: (params.referenceNumber || '').trim() || `CASH-${Date.now().toString().slice(-6)}`,
        payment_date: ensureFullISO(params.paymentDate, now),
        status: 'PENDING',
        payment_purpose: 'SALES_REP_REMITTANCE',
        remitted_by_user_id: repUser.id,
        remitted_by_name: repUser.name,
        linked_order_ids: linkedIds,
        matched_invoice_id: null,
        collector_id: repUser.id,
        collector_name: repUser.name,
        notes: (params.notes || '').trim() || (
          linkedIds.length > 0
            ? `Sales Rep Remittance against overall running balance (tagged orders: ${linkedIds.length})`
            : 'Sales Rep Cash/Payment Remittance against running balance'
        ),
        created_at: now,
      };

      memoryStore.payments = [newRemittance, ...(memoryStore.payments || [])];
      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.PAYMENTS, newRemittance.id, newRemittance);
      }
      return { success: true, payment: newRemittance };
    },

    verifySalesRepRemittance: async (
      paymentId: string,
      action: 'VERIFY' | 'FLAG' | 'UNFLAG' = 'VERIFY',
      flagReason?: string
    ): Promise<{ success: boolean; error?: string }> => {
      if (!canVerifySalesRepRemittance(memoryStore.activeRole)) {
        return {
          success: false,
          error: `Permission denied: ${memoryStore.activeRole} has read-only access. Only ${Array.from(CAN_VERIFY_REMITTANCE_ROLES).join(', ')} can verify or flag remittances.`,
        };
      }

      const target = memoryStore.payments.find((p) => p.id === paymentId);
      if (!target) {
        return { success: false, error: 'Remittance record not found.' };
      }
      if (normalizePaymentStatusValue(target.status) === 'VERIFIED' && action !== 'VERIFY') {
        return {
          success: false,
          error: 'Verified remittances are permanently locked and cannot be reverted or flagged.',
        };
      }

      const now = new Date().toISOString();
      const verifierId = memoryStore.currentUserId || 'usr_web_verifier';
      const verifierUser = (memoryStore.users || []).find(
        (u) => u.id === verifierId || u.firestore_doc_id === verifierId
      );
      const verifierName = verifierUser?.name || memoryStore.activeRole;

      const nextStatus: Payment['status'] =
        action === 'VERIFY' ? 'VERIFIED' : action === 'FLAG' ? 'FLAGGED' : 'PENDING';
      const updatedPayment: Payment = {
        ...target,
        payment_purpose: 'SALES_REP_REMITTANCE',
        status: nextStatus,
        flag_reason: action === 'FLAG' ? (flagReason || 'Flagged by Accounts') : null,
        verified_by_user_id: action === 'VERIFY' ? verifierId : target.verified_by_user_id || null,
        verified_at: action === 'VERIFY' ? now : target.verified_at || null,
      };

      memoryStore.payments = memoryStore.payments.map((p) =>
        p.id === paymentId ? updatedPayment : p
      );

      if (action === 'VERIFY') {
        syncSalesRepRemittanceCreditIfMissing(updatedPayment, {
          actorUserId: verifierId,
          actorName: verifierName,
        });
      }

      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.PAYMENTS, paymentId, updatedPayment);
      }

      if (memoryStore.authToken && typeof window !== 'undefined') {
        try {
          const resp = await fetch(`/api/remittances/${encodeURIComponent(paymentId)}/verify`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${memoryStore.authToken}`,
            },
            body: JSON.stringify({
              action,
              status: nextStatus,
              flag_reason: action === 'FLAG' ? flagReason : undefined,
            }),
          });
          if (!resp.ok) {
            const errJson = await resp.json().catch(() => ({}));
            // Revert optimistic local status change if the backend rejected verification
            memoryStore.payments = memoryStore.payments.map((p) =>
              p.id === paymentId ? target : p
            );
            persist();
            if (isFirebaseConfigured()) {
              saveRecordToFirestore(COLLECTIONS.PAYMENTS, paymentId, target);
            }
            return {
              success: false,
              error: errJson?.error || `Server rejected remittance verification (HTTP ${resp.status}).`,
            };
          }
        } catch (err) {
          console.warn('[DB SYNC] Background /api/remittances verify call failed (local & Firestore saved):', err);
        }
      }

      return { success: true };
    },

    updatePaymentStatus: (paymentId: string, status: Payment['status'], flagReason?: string) => {
      const existing = memoryStore.payments.find((p) => p.id === paymentId);
      if (!existing) return;
      if (existing.payment_purpose === 'SALES_REP_REMITTANCE' && !canVerifySalesRepRemittance(memoryStore.activeRole)) {
        console.warn('[RBAC] Blocked unauthorized Sales Rep remittance status change for role:', memoryStore.activeRole);
        return;
      }
      if (normalizePaymentStatusValue(existing.status) === 'VERIFIED' && status !== 'VERIFIED') {
        console.warn('[LOCKED] Verified payments cannot be reverted to PENDING or FLAGGED.');
        return;
      }

      const now = new Date().toISOString();
      let updatedPmt: Payment | undefined;
      memoryStore.payments = memoryStore.payments.map((p) => {
        if (p.id === paymentId) {
          updatedPmt = {
            ...p,
            status,
            flag_reason: flagReason !== undefined ? flagReason : p.flag_reason,
            verified_by_user_id: status === 'VERIFIED' ? (memoryStore.currentUserId || p.verified_by_user_id || null) : p.verified_by_user_id,
            verified_at: status === 'VERIFIED' ? (p.verified_at || now) : p.verified_at,
          };
          return updatedPmt;
        }
        return p;
      });
      if (updatedPmt) {
        if (updatedPmt.payment_purpose === 'SALES_REP_REMITTANCE') {
          if (status === 'VERIFIED') {
            syncSalesRepRemittanceCreditIfMissing(updatedPmt, {
              actorUserId: memoryStore.currentUserId || null,
              actorName: memoryStore.activeRole,
            });
          }
        } else if (status === 'VERIFIED') {
          const appliedAllocs = applyVerifiedPaymentToInvoices(updatedPmt, updatedPmt.allocations);
          if (appliedAllocs.length > 0) {
            updatedPmt = { ...updatedPmt, allocations: appliedAllocs };
            memoryStore.payments = memoryStore.payments.map((p) =>
              p.id === paymentId ? updatedPmt! : p
            );
          }
          const verifiedAmt = Math.max(
            0,
            Math.round((Number(updatedPmt.verified_amount ?? updatedPmt.amount) || 0) * 100) / 100
          );
          syncPartyCreditAndWriteLedger({
            tenantId: updatedPmt.tenant_id,
            partyId: updatedPmt.retailer_id,
            partyName: updatedPmt.retailer_name,
            entryType: 'PAYMENT_CREDIT',
            ledgerId: `pl_pay_${updatedPmt.id}`,
            payment: updatedPmt,
            debitAmount: 0,
            creditAmount: verifiedAmt,
            notes: formatCleanPaymentDescription({
              paymentMode: updatedPmt.payment_mode,
              referenceNumber: updatedPmt.reference_number,
              submittedAmount: updatedPmt.submitted_amount ?? updatedPmt.amount,
              verifiedAmount: updatedPmt.verified_amount ?? updatedPmt.amount,
            }),
            actorUserId: memoryStore.currentUserId || null,
            actorName: memoryStore.activeRole,
          });
        } else {
          syncPartyCreditAndWriteLedger({
            tenantId: updatedPmt.tenant_id,
            partyId: updatedPmt.retailer_id,
            partyName: updatedPmt.retailer_name,
            payment: updatedPmt,
          });
        }
      }
      persist();

      if (isFirebaseConfigured() && updatedPmt) {
        saveRecordToFirestore(COLLECTIONS.PAYMENTS, paymentId, updatedPmt);
      }
    },

    unflagPayment: (paymentId: string) => {
      const existing = memoryStore.payments.find((p) => p.id === paymentId);
      if (!existing) return;
      if (existing.payment_purpose === 'SALES_REP_REMITTANCE' && !canVerifySalesRepRemittance(memoryStore.activeRole)) {
        console.warn('[RBAC] Blocked unauthorized Sales Rep remittance unflag for role:', memoryStore.activeRole);
        return;
      }
      if (normalizePaymentStatusValue(existing.status) === 'VERIFIED') {
        console.warn('[LOCKED] Verified payments cannot be unflagged or reverted.');
        return;
      }

      let updatedPmt: Payment | undefined;
      memoryStore.payments = memoryStore.payments.map((p) => {
        if (p.id === paymentId) {
          updatedPmt = {
            ...p,
            status: 'PENDING' as const,
            flag_reason: null,
          };
          return updatedPmt;
        }
        return p;
      });
      persist();

      if (isFirebaseConfigured() && updatedPmt) {
        saveRecordToFirestore(COLLECTIONS.PAYMENTS, paymentId, updatedPmt);
      }
    },

    verifyPayment: (paymentId: string, allocations?: PaymentAllocation[]) => {
      const targetPayment = memoryStore.payments.find((p) => p.id === paymentId);
      if (!targetPayment) return;
      if (targetPayment.payment_purpose === 'SALES_REP_REMITTANCE') {
        if (!canVerifySalesRepRemittance(memoryStore.activeRole)) {
          console.warn('[RBAC] Blocked unauthorized Sales Rep remittance verification for role:', memoryStore.activeRole);
          return;
        }
      } else if (!canVerifyB2BPayments(memoryStore.activeRole)) {
        console.warn('[RBAC] Blocked unauthorized B2B payment verification for role:', memoryStore.activeRole);
        return;
      }

      const wasAlreadyVerified = targetPayment.status === 'VERIFIED';
      const now = new Date().toISOString();
      const requestedAllocations = allocations && allocations.length > 0 ? allocations : targetPayment.allocations || [];
      const resolvedPartyName = resolvePartyDisplayNameInStore(
        targetPayment.retailer_id,
        targetPayment.retailer_name || targetPayment.remitted_by_name
      );
      const submittedAmount = Number(targetPayment.submitted_amount ?? targetPayment.amount) || 0;
      let verifiedPaymentRecord: Payment = {
        ...targetPayment,
        retailer_name: resolvedPartyName,
        submitted_amount: submittedAmount,
        verified_amount: Number(targetPayment.verified_amount ?? targetPayment.amount) || submittedAmount,
        amount_variance: targetPayment.amount_variance ?? 0,
        discrepancy_status: targetPayment.discrepancy_status || 'NONE',
        status: 'VERIFIED' as const,
        allocations: requestedAllocations,
        flag_reason: null,
        verified_by_user_id: memoryStore.currentUserId || targetPayment.verified_by_user_id || null,
        verified_at: targetPayment.verified_at || now,
      };

      if (verifiedPaymentRecord.payment_purpose === 'SALES_REP_REMITTANCE') {
        memoryStore.payments = memoryStore.payments.map((p) =>
          p.id === paymentId ? verifiedPaymentRecord : p
        );
        if (isFirebaseConfigured()) {
          saveRecordToFirestore(COLLECTIONS.PAYMENTS, paymentId, verifiedPaymentRecord);
        }
        if (!wasAlreadyVerified) {
          const verifierId = memoryStore.currentUserId || verifiedPaymentRecord.verified_by_user_id || null;
          const verifierUser = verifierId
            ? (memoryStore.users || []).find((u) => u.id === verifierId || u.firestore_doc_id === verifierId)
            : undefined;
          syncSalesRepRemittanceCreditIfMissing(verifiedPaymentRecord, {
            actorUserId: verifierId,
            actorName: verifierUser?.name || memoryStore.activeRole,
          });
          if (memoryStore.authToken && typeof window !== 'undefined') {
            fetch(`/api/remittances/${encodeURIComponent(paymentId)}/verify`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${memoryStore.authToken}`,
              },
              body: JSON.stringify({ action: 'VERIFY', status: 'VERIFIED' }),
            }).catch((err) => {
              console.warn('[DB SYNC] Background /api/remittances verify call failed (local & Firestore saved):', err);
            });
          }
        }
      } else {
        if (!wasAlreadyVerified) {
          const appliedAllocs = applyVerifiedPaymentToInvoices(verifiedPaymentRecord, requestedAllocations);
          if (appliedAllocs.length > 0) {
            verifiedPaymentRecord = { ...verifiedPaymentRecord, allocations: appliedAllocs };
          }
        }

        memoryStore.payments = memoryStore.payments.map((p) =>
          p.id === paymentId ? verifiedPaymentRecord : p
        );
        if (isFirebaseConfigured()) {
          saveRecordToFirestore(COLLECTIONS.PAYMENTS, paymentId, verifiedPaymentRecord);
        }

        if (!wasAlreadyVerified) {
          syncPartyCreditAndWriteLedger({
            tenantId: verifiedPaymentRecord.tenant_id,
            partyId: verifiedPaymentRecord.retailer_id,
            partyName: verifiedPaymentRecord.retailer_name,
            entryType: 'PAYMENT_CREDIT',
            ledgerId: `pl_pay_${verifiedPaymentRecord.id}`,
            payment: verifiedPaymentRecord,
            debitAmount: 0,
            creditAmount: verifiedPaymentRecord.amount,
            notes: formatCleanPaymentDescription({
              paymentMode: verifiedPaymentRecord.payment_mode,
              referenceNumber: verifiedPaymentRecord.reference_number,
              submittedAmount: verifiedPaymentRecord.submitted_amount ?? verifiedPaymentRecord.amount,
              verifiedAmount: verifiedPaymentRecord.verified_amount ?? verifiedPaymentRecord.amount,
            }),
            actorUserId: memoryStore.currentUserId || null,
            actorName: verifiedPaymentRecord.collector_name || 'Accounts Executive',
          });
        }
      }

      persist();
    },

    reviewAndVerifyPayment: async (params: {
      paymentId: string;
      verifiedAmount: number;
      mismatchReason?: string | null;
      verificationNote?: string | null;
      allocations?: PaymentAllocation[];
    }): Promise<{
      success: boolean;
      error?: string;
      pendingAdminApproval?: boolean;
      discrepancyStatus?: Payment['discrepancy_status'];
    }> => {
      if (!canVerifyB2BPayments(memoryStore.activeRole)) {
        return {
          success: false,
          error: `Permission denied: ${memoryStore.activeRole} cannot verify payments.`,
        };
      }

      const target = memoryStore.payments.find((p) => p.id === params.paymentId);
      if (!target) {
        return { success: false, error: 'Payment record not found.' };
      }
      if (normalizePaymentStatusValue(target.status) === 'VERIFIED') {
        return { success: false, error: 'This payment is already verified and locked.' };
      }

      if (target.payment_purpose !== 'SALES_REP_REMITTANCE') {
        const duplicateRef = findDuplicatePaymentReference({
          payments: memoryStore.payments || [],
          paymentMode: target.payment_mode,
          referenceNumber: target.reference_number || target.utr_number,
          excludePaymentId: target.id,
          tenantId: target.tenant_id,
        });
        if (duplicateRef) {
          return {
            success: false,
            error: `Duplicate Reference / UTR "${target.reference_number || target.utr_number}" already exists on Payment #${duplicateRef.payment_number}. Flag or resolve the duplicate first.`,
          };
        }
      }

      const submittedAmount = Math.max(
        0,
        Math.round((Number(target.submitted_amount ?? target.amount) || 0) * 100) / 100
      );
      const cleanVerified = Math.round((Number(params.verifiedAmount) || 0) * 100) / 100;
      if (cleanVerified <= 0) {
        return { success: false, error: 'Verified received amount must be greater than zero.' };
      }

      const evaluation = evaluatePaymentVerificationMismatch({
        submittedAmount,
        verifiedAmount: cleanVerified,
        actorRole: memoryStore.activeRole,
      });

      const cleanReason = (params.mismatchReason || target.mismatch_reason || '').trim();
      const cleanNote = (params.verificationNote || target.verification_note || '').trim();
      if (evaluation.hasMismatch && !cleanReason) {
        return {
          success: false,
          error: 'Please select a Mismatch Reason because verified amount differs from user submitted amount.',
        };
      }

      const now = new Date().toISOString();
      const actorUserId = memoryStore.currentUserId || 'usr_web_verifier';
      const actorUser = (memoryStore.users || []).find(
        (u) => u.id === actorUserId || u.firestore_doc_id === actorUserId
      );
      const actorName = actorUser?.name || memoryStore.activeRole;
      const resolvedPartyName = resolvePartyDisplayNameInStore(
        target.retailer_id,
        target.retailer_name || target.remitted_by_name
      );
      const submitterUserId =
        target.submitted_by_user_id ||
        target.collector_id ||
        target.remitted_by_user_id ||
        target.retailer_id ||
        undefined;

      const auditAction: PaymentAuditLogEntry['action'] = evaluation.requiresAdminApproval
        ? 'SUBMITTED_SHORT_RECEIPT_FOR_APPROVAL'
        : evaluation.isShortReceipt
          ? 'ADMIN_APPROVED_SHORT_RECEIPT'
          : evaluation.isOverReceipt
            ? 'VERIFIED_OVER_RECEIPT'
            : 'VERIFIED_EXACT';

      const auditEntry: PaymentAuditLogEntry = {
        id: `pal_${target.id}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        payment_id: target.id,
        tenant_id: target.tenant_id || memoryStore.activeTenantId,
        action: auditAction,
        actor_user_id: actorUserId,
        actor_name: actorName,
        actor_role: memoryStore.activeRole,
        submitted_amount: submittedAmount,
        verified_amount: evaluation.verifiedAmount,
        variance: evaluation.variance,
        mismatch_reason: evaluation.hasMismatch ? cleanReason : null,
        verification_note: cleanNote || null,
        previous_status: target.status,
        next_status: evaluation.nextStatus,
        created_at: now,
      };

      const nextAuditTrail = [...(target.verification_audit_log || []), auditEntry];
      const requestedAllocations =
        params.allocations && params.allocations.length > 0
          ? params.allocations
          : target.allocations || [];

      if (evaluation.requiresAdminApproval) {
        // Asymmetric control: Accountant proposing lower amount CANNOT credit ledger; enters PENDING_ADMIN_APPROVAL
        const pendingApprovalPmt: Payment = {
          ...target,
          retailer_name: resolvedPartyName,
          amount: submittedAmount, // Keep original submitted figure untouched until Admin decides
          submitted_amount: submittedAmount,
          verified_amount: evaluation.verifiedAmount,
          amount_variance: evaluation.variance,
          mismatch_reason: cleanReason,
          verification_note: cleanNote || null,
          discrepancy_status: 'SHORT_RECEIPT_APPROVAL',
          status: 'PENDING_ADMIN_APPROVAL',
          flag_reason: null,
          short_receipt_requested_by_user_id: actorUserId,
          short_receipt_requested_by_name: actorName,
          short_receipt_requested_at: now,
          verification_audit_log: nextAuditTrail,
        };

        let serverHandledPending = false;
        let resolvedPendingPmt: Payment = pendingApprovalPmt;

        if (memoryStore.authToken && typeof window !== 'undefined') {
          try {
            const resp = await fetch(`/api/payments/${encodeURIComponent(target.id)}/verify`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${memoryStore.authToken}`,
              },
              body: JSON.stringify({
                verified_amount: evaluation.verifiedAmount,
                mismatch_reason: cleanReason,
                verification_note: cleanNote || null,
                allocations: requestedAllocations,
              }),
            });
            if (!resp.ok) {
              const errJson = await resp.json().catch(() => ({}));
              return {
                success: false,
                error: errJson?.error || `Server rejected payment verification (HTTP ${resp.status}).`,
              };
            }
            const respJson = await resp.json().catch(() => ({}));
            if (respJson?.payment) {
              resolvedPendingPmt = respJson.payment as Payment;
            }
            serverHandledPending = true;
          } catch (err) {
            console.warn('[DB SYNC] /api/payments verify unreachable — using offline local & Firestore fallback:', err);
          }
        }

        memoryStore.payments = memoryStore.payments.map((p) =>
          p.id === target.id ? resolvedPendingPmt : p
        );

        if (!serverHandledPending) {
          const adminAlert: WorkflowNotification = {
            id: `notif_pay_short_${target.id}_${Date.now()}`,
            timestamp: now,
            created_at: now,
            tenant_id: target.tenant_id,
            title: `Short-Receipt Verification Approval Needed — #${target.payment_number}`,
            message: `${actorName} (${memoryStore.activeRole}) flagged short receipt for ${resolvedPartyName || 'Customer'}: Submitted ₹${submittedAmount.toLocaleString('en-IN')}, Actual Received ₹${evaluation.verifiedAmount.toLocaleString('en-IN')} (${evaluation.variance.toLocaleString('en-IN')}). Reason: ${cleanReason}. Ledger uncredited pending Admin / Sub-Admin approval.`,
            type: 'PAYMENT_SHORT_RECEIPT_PENDING',
            target_roles: ['ADMIN', 'SUB_ADMIN'],
            related_entity_id: target.id,
            related_entity_type: 'PAYMENT',
            retailer_name: resolvedPartyName,
            is_read: false,
          };

          const notifsToSave: WorkflowNotification[] = [adminAlert];
          if (submitterUserId) {
            notifsToSave.push({
              id: `notif_pay_sub_${target.id}_${Date.now()}`,
              timestamp: now,
              created_at: now,
              tenant_id: target.tenant_id,
              title: `Payment Under Admin Review — #${target.payment_number}`,
              message: `Your submitted payment #${target.payment_number} (Submitted ₹${submittedAmount.toLocaleString('en-IN')}) is under Admin review at ₹${evaluation.verifiedAmount.toLocaleString('en-IN')} (${cleanReason}).`,
              type: 'PAYMENT_SHORT_RECEIPT_PENDING',
              target_roles: ['DISTRIBUTOR', 'COMMISSION_AGENT', 'SALES_EXECUTIVE', 'ADMIN'],
              target_user_id: submitterUserId,
              related_entity_id: target.id,
              related_entity_type: 'PAYMENT',
              retailer_name: resolvedPartyName,
              is_read: false,
            });
          }

          memoryStore.workflowNotifications = [
            ...notifsToSave,
            ...(memoryStore.workflowNotifications || []),
          ];

          if (isFirebaseConfigured()) {
            saveRecordToFirestore(COLLECTIONS.PAYMENTS, resolvedPendingPmt.id, resolvedPendingPmt);
            saveRecordToFirestore(COLLECTIONS.PAYMENT_AUDIT_LOGS, auditEntry.id, auditEntry);
            saveWorkflowNotificationsToFirestore(notifsToSave);
          }
        }

        persist();

        return {
          success: true,
          pendingAdminApproval: true,
          discrepancyStatus: 'SHORT_RECEIPT_APPROVAL',
        };
      }

      // Authorized immediate verification (Exact, Over-Receipt, or Admin/Sub-Admin approving Short Receipt)
      let verifiedPaymentRecord: Payment = {
        ...target,
        retailer_name: resolvedPartyName,
        amount: evaluation.verifiedAmount,
        submitted_amount: submittedAmount,
        verified_amount: evaluation.verifiedAmount,
        amount_variance: evaluation.variance,
        mismatch_reason: evaluation.hasMismatch ? cleanReason : null,
        verification_note: cleanNote || null,
        discrepancy_status: evaluation.discrepancyStatus,
        status: 'VERIFIED',
        allocations: requestedAllocations,
        flag_reason: null,
        verified_by_user_id: actorUserId,
        verified_at: now,
        verification_audit_log: nextAuditTrail,
      };

      // Server-first when online with auth token: prevent write-before-fetch self-collision
      // (verifyB2BPaymentInDb re-reads Firestore and rejects status === 'VERIFIED').
      let serverHandledVerify = false;
      let serverLedgerEntry: PartyLedgerEntry | undefined;

      if (memoryStore.authToken && typeof window !== 'undefined') {
        try {
          const resp = await fetch(`/api/payments/${encodeURIComponent(target.id)}/verify`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${memoryStore.authToken}`,
            },
            body: JSON.stringify({
              verified_amount: evaluation.verifiedAmount,
              mismatch_reason: evaluation.hasMismatch ? cleanReason : null,
              verification_note: cleanNote || null,
              allocations: requestedAllocations,
            }),
          });
          if (!resp.ok) {
            const errJson = await resp.json().catch(() => ({}));
            return {
              success: false,
              error: errJson?.error || `Server rejected payment verification (HTTP ${resp.status}).`,
            };
          }
          const respJson = await resp.json().catch(() => ({}));
          if (respJson?.payment) {
            verifiedPaymentRecord = respJson.payment as Payment;
          }
          if (respJson?.ledgerEntry) {
            serverLedgerEntry = respJson.ledgerEntry as PartyLedgerEntry;
          }
          serverHandledVerify = true;
        } catch (err) {
          console.warn('[DB SYNC] /api/payments verify unreachable — using offline local & Firestore fallback:', err);
        }
      }

      if (serverHandledVerify) {
        memoryStore.payments = memoryStore.payments.map((p) =>
          p.id === target.id ? verifiedPaymentRecord : p
        );

        if (verifiedPaymentRecord.payment_purpose === 'SALES_REP_REMITTANCE') {
          syncSalesRepRemittanceCreditIfMissing(verifiedPaymentRecord, {
            actorUserId,
            actorName,
          });
        } else if (serverLedgerEntry) {
          // Idempotent canonical upsert by server ledger ID (pl_pay_${payment.id})
          const canonicalId = serverLedgerEntry.id || `pl_pay_${verifiedPaymentRecord.id}`;
          const upperPayNum = verifiedPaymentRecord.payment_number
            ? String(verifiedPaymentRecord.payment_number).trim().toUpperCase()
            : '';
          memoryStore.partyLedger = [
            serverLedgerEntry,
            ...(memoryStore.partyLedger || []).filter((e) => {
              if (e.id === canonicalId) return false;
              const t = String(e.entry_type || '').toUpperCase();
              if (t !== 'PAYMENT_CREDIT' && t !== 'CREDIT') return true;
              if (e.payment_id === verifiedPaymentRecord.id) return false;
              const ePayNum = String(e.payment_number || '').trim().toUpperCase();
              return !(upperPayNum && ePayNum && ePayNum === upperPayNum);
            }),
          ];
        }
      } else {
        // Explicit offline / no-token fallback when API server is unreachable
        if (verifiedPaymentRecord.payment_purpose === 'SALES_REP_REMITTANCE') {
          memoryStore.payments = memoryStore.payments.map((p) =>
            p.id === target.id ? verifiedPaymentRecord : p
          );
          syncSalesRepRemittanceCreditIfMissing(verifiedPaymentRecord, {
            actorUserId,
            actorName,
          });
        } else {
          const appliedAllocs = applyVerifiedPaymentToInvoices(
            verifiedPaymentRecord,
            requestedAllocations
          );
          if (appliedAllocs.length > 0) {
            verifiedPaymentRecord = { ...verifiedPaymentRecord, allocations: appliedAllocs };
          }
          memoryStore.payments = memoryStore.payments.map((p) =>
            p.id === target.id ? verifiedPaymentRecord : p
          );

          syncPartyCreditAndWriteLedger({
            tenantId: verifiedPaymentRecord.tenant_id,
            partyId: verifiedPaymentRecord.retailer_id,
            partyName: resolvedPartyName,
            entryType: 'PAYMENT_CREDIT',
            ledgerId: `pl_pay_${verifiedPaymentRecord.id}`,
            payment: verifiedPaymentRecord,
            debitAmount: 0,
            creditAmount: evaluation.verifiedAmount,
            notes: formatCleanPaymentDescription({
              paymentMode: verifiedPaymentRecord.payment_mode,
              referenceNumber: verifiedPaymentRecord.reference_number,
              submittedAmount,
              verifiedAmount: evaluation.verifiedAmount,
            }),
            actorUserId,
            actorName,
          });
        }

        if (isFirebaseConfigured()) {
          saveRecordToFirestore(COLLECTIONS.PAYMENTS, verifiedPaymentRecord.id, verifiedPaymentRecord);
          saveRecordToFirestore(COLLECTIONS.PAYMENT_AUDIT_LOGS, auditEntry.id, auditEntry);
        }
      }

      const verifyNotifs: WorkflowNotification[] = [];
      if (evaluation.hasMismatch || target.status === 'PENDING_ADMIN_APPROVAL') {
        verifyNotifs.push({
          id: `notif_pay_ver_${target.id}_${Date.now()}`,
          timestamp: now,
          created_at: now,
          tenant_id: verifiedPaymentRecord.tenant_id,
          title: evaluation.isShortReceipt
            ? `Short Receipt Approved & Credited — #${verifiedPaymentRecord.payment_number}`
            : evaluation.isOverReceipt
              ? `Over-Receipt Verified & Credited — #${verifiedPaymentRecord.payment_number}`
              : `Payment Verified — #${verifiedPaymentRecord.payment_number}`,
          message: `Payment #${verifiedPaymentRecord.payment_number} (${resolvedPartyName || 'Customer'}) verified at ₹${evaluation.verifiedAmount.toLocaleString('en-IN')} (Submitted ₹${submittedAmount.toLocaleString('en-IN')}) by ${actorName}.${cleanReason ? ` Reason: ${cleanReason}.` : ''}`,
          type: evaluation.isShortReceipt ? 'PAYMENT_SHORT_RECEIPT_APPROVED' : 'PAYMENT_VERIFIED',
          target_roles: ['ACCOUNTANT', 'ADMIN', 'SUB_ADMIN'],
          target_user_id: submitterUserId,
          related_entity_id: verifiedPaymentRecord.id,
          related_entity_type: 'PAYMENT',
          retailer_name: resolvedPartyName,
          is_read: false,
        });
      }

      if (verifyNotifs.length > 0) {
        memoryStore.workflowNotifications = [
          ...verifyNotifs,
          ...(memoryStore.workflowNotifications || []),
        ];
        if (isFirebaseConfigured()) {
          saveWorkflowNotificationsToFirestore(verifyNotifs);
        }
      }

      persist();

      return {
        success: true,
        pendingAdminApproval: false,
        discrepancyStatus: evaluation.discrepancyStatus,
      };
    },

    rejectShortReceiptPayment: async (
      paymentId: string,
      rejectionReason: string
    ): Promise<{ success: boolean; error?: string }> => {
      if (!canApproveCreditNoteDiscount(memoryStore.activeRole)) {
        return {
          success: false,
          error: `Permission denied: Only ADMIN or SUB_ADMIN can reject short-receipt approval requests.`,
        };
      }
      const cleanReason = (rejectionReason || '').trim();
      if (!cleanReason) {
        return { success: false, error: 'Rejection reason is required.' };
      }
      const target = memoryStore.payments.find((p) => p.id === paymentId);
      if (!target) {
        return { success: false, error: 'Payment record not found.' };
      }
      if (normalizePaymentStatusValue(target.status) === 'VERIFIED') {
        return { success: false, error: 'Verified payments cannot be rejected.' };
      }

      const now = new Date().toISOString();
      const actorUserId = memoryStore.currentUserId || 'usr_admin_approver';
      const actorUser = (memoryStore.users || []).find(
        (u) => u.id === actorUserId || u.firestore_doc_id === actorUserId
      );
      const actorName = actorUser?.name || memoryStore.activeRole;
      const submittedAmount = Number(target.submitted_amount ?? target.amount) || 0;

      const auditEntry: PaymentAuditLogEntry = {
        id: `pal_rej_${target.id}_${Date.now()}`,
        payment_id: target.id,
        tenant_id: target.tenant_id || memoryStore.activeTenantId,
        action: 'ADMIN_REJECTED_SHORT_RECEIPT',
        actor_user_id: actorUserId,
        actor_name: actorName,
        actor_role: memoryStore.activeRole,
        submitted_amount: submittedAmount,
        verified_amount: target.verified_amount ?? undefined,
        variance: target.amount_variance ?? undefined,
        mismatch_reason: target.mismatch_reason ?? null,
        verification_note: cleanReason,
        previous_status: target.status,
        next_status: 'FLAGGED',
        created_at: now,
      };

      const updatedPmt: Payment = {
        ...target,
        amount: submittedAmount,
        submitted_amount: submittedAmount,
        status: 'FLAGGED',
        discrepancy_status: 'SHORT_RECEIPT_REJECTED',
        flag_reason: `Admin Rejected Short Receipt: ${cleanReason}`,
        verification_audit_log: [...(target.verification_audit_log || []), auditEntry],
      };

      memoryStore.payments = memoryStore.payments.map((p) =>
        p.id === target.id ? updatedPmt : p
      );

      const submitterUserId =
        target.submitted_by_user_id ||
        target.collector_id ||
        target.remitted_by_user_id ||
        target.retailer_id ||
        undefined;

      const notif: WorkflowNotification = {
        id: `notif_pay_rej_${target.id}_${Date.now()}`,
        timestamp: now,
        created_at: now,
        tenant_id: target.tenant_id,
        title: `Short Receipt Request Rejected — #${target.payment_number}`,
        message: `${actorName} rejected short-receipt request for Payment #${target.payment_number} (${target.retailer_name || 'Customer'}). Reason: ${cleanReason}`,
        type: 'PAYMENT_SHORT_RECEIPT_REJECTED',
        target_roles: ['ACCOUNTANT', 'ADMIN', 'SUB_ADMIN'],
        target_user_id: target.short_receipt_requested_by_user_id || submitterUserId,
        related_entity_id: target.id,
        related_entity_type: 'PAYMENT',
        retailer_name: target.retailer_name,
        is_read: false,
      };
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];

      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.PAYMENTS, updatedPmt.id, updatedPmt);
        saveRecordToFirestore(COLLECTIONS.PAYMENT_AUDIT_LOGS, auditEntry.id, auditEntry);
        saveWorkflowNotificationsToFirestore([notif]);
      }

      if (memoryStore.authToken && typeof window !== 'undefined') {
        try {
          await fetch(`/api/payments/${encodeURIComponent(target.id)}/verify`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${memoryStore.authToken}`,
            },
            body: JSON.stringify({
              action: 'REJECT_SHORT_RECEIPT',
              rejection_reason: cleanReason,
            }),
          });
        } catch (err) {
          console.warn('[DB SYNC] Background /api/payments reject call failed:', err);
        }
      }

      return { success: true };
    },

    flagPayment: (paymentId: string, reason: string) => {
      const existing = memoryStore.payments.find((p) => p.id === paymentId);
      if (!existing) return;
      if (existing.payment_purpose === 'SALES_REP_REMITTANCE' && !canVerifySalesRepRemittance(memoryStore.activeRole)) {
        console.warn('[RBAC] Blocked unauthorized Sales Rep remittance flagging for role:', memoryStore.activeRole);
        return;
      }
      if (normalizePaymentStatusValue(existing.status) === 'VERIFIED') {
        console.warn('[LOCKED] Verified payments are permanently locked and cannot be flagged.');
        return;
      }

      let updatedPmt: Payment | undefined;
      memoryStore.payments = memoryStore.payments.map((p) => {
        if (p.id === paymentId) {
          updatedPmt = { ...p, status: 'FLAGGED' as const, flag_reason: reason };
          return updatedPmt;
        }
        return p;
      });
      if (updatedPmt && updatedPmt.payment_purpose !== 'SALES_REP_REMITTANCE') {
        syncPartyCreditAndWriteLedger({
          tenantId: updatedPmt.tenant_id,
          partyId: updatedPmt.retailer_id,
          partyName: updatedPmt.retailer_name,
          payment: updatedPmt,
        });
      }
      persist();

      if (isFirebaseConfigured() && updatedPmt) {
        saveRecordToFirestore(COLLECTIONS.PAYMENTS, paymentId, updatedPmt);
      }
    },

    markCashBanked: (paymentId: string) => {
      let updatedPmt: Payment | undefined;
      memoryStore.payments = memoryStore.payments.map((p) => {
        if (p.id === paymentId) {
          updatedPmt = { ...p, cash_status: 'BANKED' as const };
          return updatedPmt;
        }
        return p;
      });
      persist();

      if (isFirebaseConfigured() && updatedPmt) {
        saveRecordToFirestore(COLLECTIONS.PAYMENTS, paymentId, updatedPmt);
      }
    },

    updatePaymentDetails: (
      paymentId: string,
      updates: Partial<Pick<Payment, 'amount' | 'payment_mode' | 'reference_number' | 'notes' | 'status' | 'matched_invoice_id'>>
    ): { success: boolean; error?: string } => {
      if (!canVerifyB2BPayments(memoryStore.activeRole)) {
        const msg = `Permission denied: ${memoryStore.activeRole} cannot edit payment records. Only ACCOUNTANT, SUB_ADMIN, or ADMIN can modify payments.`;
        console.warn('[RBAC]', msg);
        return { success: false, error: msg };
      }

      const oldPayment = memoryStore.payments.find((p) => p.id === paymentId);
      if (!oldPayment) return { success: false, error: 'Payment record not found.' };

      const normalizedOldStatus = normalizePaymentStatusValue(oldPayment.status);
      if (normalizedOldStatus === 'VERIFIED') {
        const msg = 'Verified payments are permanently locked and cannot be edited.';
        console.warn('[LOCKED]', msg);
        return { success: false, error: msg };
      }

      const newAmount = updates.amount !== undefined ? Math.max(0, Number(updates.amount) || 0) : oldPayment.amount;
      const isNowVerified = updates.status === 'VERIFIED';
      const now = new Date().toISOString();

      let updatedPmt: Payment | undefined;
      memoryStore.payments = memoryStore.payments.map((p) => {
        if (p.id === paymentId) {
          updatedPmt = {
            ...p,
            ...updates,
            amount: newAmount,
            ...(isNowVerified
              ? {
                  flag_reason: null,
                  verified_by_user_id: memoryStore.currentUserId || p.verified_by_user_id || null,
                  verified_at: p.verified_at || now,
                }
              : {}),
          };
          return updatedPmt;
        }
        return p;
      });

      if (updatedPmt && updatedPmt.payment_purpose !== 'SALES_REP_REMITTANCE') {
        if (isNowVerified) {
          const appliedAllocs = applyVerifiedPaymentToInvoices(updatedPmt, updatedPmt.allocations);
          if (appliedAllocs.length > 0) {
            updatedPmt = { ...updatedPmt, allocations: appliedAllocs };
            memoryStore.payments = memoryStore.payments.map((p) =>
              p.id === paymentId ? updatedPmt! : p
            );
          }

          syncPartyCreditAndWriteLedger({
            tenantId: updatedPmt.tenant_id,
            partyId: updatedPmt.retailer_id,
            partyName: updatedPmt.retailer_name,
            entryType: 'PAYMENT_CREDIT',
            ledgerId: `pl_pay_${updatedPmt.id}`,
            payment: updatedPmt,
            debitAmount: 0,
            creditAmount: updatedPmt.amount,
            notes: formatCleanPaymentDescription({
              paymentMode: updatedPmt.payment_mode,
              referenceNumber: updatedPmt.reference_number,
              submittedAmount: updatedPmt.submitted_amount ?? updatedPmt.amount,
              verifiedAmount: updatedPmt.verified_amount ?? updatedPmt.amount,
            }),
            actorUserId: memoryStore.currentUserId || null,
            actorName: memoryStore.activeRole,
          });
        } else if (updates.status && updates.status !== oldPayment.status) {
          syncPartyCreditAndWriteLedger({
            tenantId: updatedPmt.tenant_id,
            partyId: updatedPmt.retailer_id,
            partyName: updatedPmt.retailer_name,
            payment: updatedPmt,
          });
        }
      } else if (updatedPmt && updatedPmt.payment_purpose === 'SALES_REP_REMITTANCE' && isNowVerified) {
        syncSalesRepRemittanceCreditIfMissing(updatedPmt, {
          actorUserId: memoryStore.currentUserId || null,
          actorName: memoryStore.activeRole,
        });
      }

      if (isFirebaseConfigured() && updatedPmt) {
        saveRecordToFirestore(COLLECTIONS.PAYMENTS, paymentId, updatedPmt);
      }

      persist();
      return { success: true };
    },

    updateInvoicePaidAmount: (invoiceId: string, newPaidAmount: number, paymentMode: PaymentMode = 'CASH', referenceNo?: string) => {
      const targetInv = memoryStore.invoices.find((i) => i.id === invoiceId);
      if (!targetInv) return;
      if (targetInv.discount_approval_status === 'PENDING_ADMIN_APPROVAL') {
        console.warn('[APPROVAL GATE] Invoice is locked pending Admin / Sub-Admin discount approval.');
        return;
      }

      const netTotal = getInvoiceNetTotalForStore(targetInv);
      const sanitizedPaid = Math.min(netTotal, Math.max(0, Number(newPaidAmount) || 0));
      const diff = Math.round((sanitizedPaid - (Number(targetInv.paid_amount) || 0)) * 100) / 100;
      if (diff <= 0) return;

      const resolvedPartyName = resolvePartyDisplayNameInStore(targetInv.retailer_id, targetInv.retailer_name);
      const normalizedMode: PaymentMode = (paymentMode as string) === 'NEFT' ? 'NEFT_RTGS' : paymentMode;
      const cleanRef = (referenceNo || '').trim();
      const actorUserId = memoryStore.currentUserId || null;
      const actorUser = actorUserId
        ? (memoryStore.users || []).find((u) => u.id === actorUserId || u.firestore_doc_id === actorUserId)
        : undefined;
      const actorName = actorUser?.name || memoryStore.activeRole;

      // Maker-Checker Gate: BILLING users queue a PENDING collection linked to the invoice without settling inv.paid_amount
      if (!canVerifyB2BPayments(memoryStore.activeRole)) {
        const pendingId = `pmt_partial_${Date.now()}`;
        const pendingPayment: Payment = {
          id: pendingId,
          tenant_id: targetInv.tenant_id || memoryStore.activeTenantId,
          payment_number: `PAY-${Math.floor(10000 + Math.random() * 90000)}`,
          retailer_id: targetInv.retailer_id || '',
          retailer_name: resolvedPartyName,
          amount: diff,
          submitted_amount: diff,
          submitted_by_user_id: actorUserId,
          payment_mode: normalizedMode,
          bank_name: null,
          reference_number: cleanRef,
          payment_date: new Date().toISOString(),
          matched_invoice_id: invoiceId,
          status: 'PENDING',
          discrepancy_status: 'NONE',
          collector_name: actorName,
          cash_status: normalizedMode === 'CASH' ? 'IN_SAFE' : undefined,
          notes: `Invoice #${targetInv.invoice_number} · Pending Verification`,
        };
        memoryStore.payments = [pendingPayment, ...memoryStore.payments];
        if (isFirebaseConfigured()) {
          saveRecordToFirestore(COLLECTIONS.PAYMENTS, pendingPayment.id, pendingPayment);
        }
        persist();
        return;
      }

      const newStatus: Invoice['status'] =
        sanitizedPaid >= netTotal ? 'PAID' : sanitizedPaid > 0 ? 'PARTIAL' : 'UNPAID';

      const resolvedCfsForInv = resolveCfsUserForInvoice(
        targetInv,
        (memoryStore.orders || []).find((o) => o.id === targetInv.order_id) || null,
        memoryStore.users || [],
        memoryStore.distributors || []
      );
      const effectivePartyId =
        targetInv.retailer_id || targetInv.cfs_user_id || resolvedCfsForInv?.id || '';

      let updatedInvRecord: Invoice = targetInv;
      memoryStore.invoices = memoryStore.invoices.map((inv) => {
        if (inv.id === invoiceId) {
          updatedInvRecord = {
            ...inv,
            retailer_id: effectivePartyId || inv.retailer_id,
            retailer_name: resolvedPartyName || inv.retailer_name,
            cfs_user_id: inv.cfs_user_id ?? resolvedCfsForInv?.id ?? null,
            paid_amount: sanitizedPaid,
            status: newStatus,
          };
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.INVOICES, inv.id, updatedInvRecord);
          return updatedInvRecord;
        }
        return inv;
      });
      syncCfsMarginLedgerAndPersist();

      const autoPayment: Payment = {
        id: `pmt_partial_${Date.now()}`,
        tenant_id: targetInv.tenant_id || memoryStore.activeTenantId,
        payment_number: `PAY-${Math.floor(10000 + Math.random() * 90000)}`,
        retailer_id: effectivePartyId,
        retailer_name: resolvedPartyName,
        amount: diff,
        submitted_amount: diff,
        verified_amount: diff,
        amount_variance: 0,
        discrepancy_status: 'NONE',
        submitted_by_user_id: actorUserId,
        payment_mode: normalizedMode,
        bank_name: null,
        reference_number: cleanRef,
        payment_date: new Date().toISOString(),
        matched_invoice_id: invoiceId,
        allocations: [{ invoice_id: invoiceId, invoice_number: targetInv.invoice_number, amount: diff }],
        status: 'VERIFIED',
        verified_by_user_id: actorUserId,
        verified_at: new Date().toISOString(),
        collector_name: actorName,
        cash_status: normalizedMode === 'CASH' ? 'IN_SAFE' : undefined,
        notes: formatCleanPaymentDescription({
          paymentMode: normalizedMode,
          referenceNumber: cleanRef,
        }),
      };
      memoryStore.payments = [autoPayment, ...memoryStore.payments];
      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.PAYMENTS, autoPayment.id, autoPayment);
      }

      syncPartyCreditAndWriteLedger({
        tenantId: targetInv.tenant_id,
        partyId: effectivePartyId,
        partyName: resolvedPartyName,
        entryType: 'PAYMENT_CREDIT',
        ledgerId: `pl_pay_${autoPayment.id}`,
        invoice: updatedInvRecord,
        payment: autoPayment,
        debitAmount: 0,
        creditAmount: diff,
        notes: formatCleanPaymentDescription({
          paymentMode: normalizedMode,
          referenceNumber: cleanRef,
        }),
        actorUserId,
        actorName,
      });

      persist();
    },

    // Explicit Credit Note / Discount issued against an invoice.
    // Non-ADMIN/SUB_ADMIN (e.g. BILLING) submissions enter PENDING_ADMIN_APPROVAL & lock the invoice without posting to party_ledger.
    // ADMIN / SUB_ADMIN submissions auto-approve immediately and post CREDIT_NOTE_DISCOUNT to party_ledger.
    issueCreditNoteDiscount: async (params: {
      invoiceId: string;
      discountAmount: number;
      creditNoteNumber: string;
      reason: string;
      issuedByUserId?: string;
      issuedByName?: string;
      requestedByRole?: UserRole;
    }): Promise<{ success: boolean; pendingApproval?: boolean; requestId?: string; error?: string }> => {
      const targetInv = memoryStore.invoices.find((i) => i.id === params.invoiceId);
      if (!targetInv) {
        return { success: false, error: 'Target invoice not found.' };
      }
      if (targetInv.discount_approval_status === 'PENDING_ADMIN_APPROVAL') {
        return {
          success: false,
          error: 'A discount / Credit Note request is already pending Admin / Sub-Admin approval on this invoice.',
        };
      }
      const cleanDiscount = Math.max(0, Number(params.discountAmount) || 0);
      if (cleanDiscount <= 0) {
        return { success: false, error: 'Credit discount amount must be greater than zero.' };
      }
      const existingCN = Number(targetInv.credit_note_discount_amount) || 0;
      const baseGross = targetInv.gross_amount ?? targetInv.total_amount;
      const currentNetTotal =
        targetInv.gross_amount !== undefined
          ? Math.max(0, targetInv.gross_amount - existingCN)
          : Math.max(0, targetInv.total_amount - existingCN);
      const maxAllowable = Math.max(0, currentNetTotal - targetInv.paid_amount);
      const boundedDiscount = Math.min(cleanDiscount, maxAllowable);
      if (boundedDiscount <= 0) {
        return {
          success: false,
          error: 'Invoice has no remaining unpaid balance eligible for a Credit Note discount.',
        };
      }
      const cnNumber = params.creditNoteNumber.trim() || `CN-${Date.now().toString().slice(-6)}`;
      const now = new Date().toISOString();

      const actingRole = params.requestedByRole || memoryStore.activeRole;
      const actorUser = (memoryStore.users || []).find(
        (u) =>
          u.id === (params.issuedByUserId || memoryStore.currentUserId) ||
          u.firestore_doc_id === (params.issuedByUserId || memoryStore.currentUserId)
      );
      const actorUserId = params.issuedByUserId || memoryStore.currentUserId || actorUser?.id || null;
      const actorName = params.issuedByName || actorUser?.name || actingRole || 'Billing Executive';
      // Zero self-approval: EVERY post-invoice discount or Credit Note ALWAYS requires explicit Admin / Sub-Admin review
      const isAutoApproved = false;
      const reqId = `cnr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const newTotalCN = existingCN + boundedDiscount;
      const nextNetTotal = Math.max(0, baseGross - newTotalCN);

      if (!isAutoApproved) {
        // Route into PENDING_ADMIN_APPROVAL queue & lock invoice without altering totals or party_ledger
        let lockedInv: Invoice = targetInv;
        memoryStore.invoices = memoryStore.invoices.map((inv) => {
          if (inv.id === targetInv.id) {
            lockedInv = {
              ...inv,
              gross_amount: baseGross,
              is_locked: true,
              discount_approval_status: 'PENDING_ADMIN_APPROVAL',
              pending_discount_request_id: reqId,
              pending_discount_amount: boundedDiscount,
              pending_credit_note_number: cnNumber,
              pending_discount_reason: params.reason || 'BE Credit Note Discount',
              pending_discount_requested_by: actorName,
              pending_discount_requested_at: now,
            };
            return lockedInv;
          }
          return inv;
        });

        const relatedOrder = targetInv.order_id
          ? memoryStore.orders.find((o) => o.id === targetInv.order_id) || null
          : null;

        const resolvedCnPartyName = resolvePartyDisplayNameInStore(targetInv.retailer_id, targetInv.retailer_name);

        const cnRequest: CreditNoteRequest = {
          id: reqId,
          tenant_id: targetInv.tenant_id,
          source_type: 'POST_INVOICE_CREDIT_NOTE',
          invoice_id: targetInv.id,
          invoice_number: targetInv.invoice_number,
          order_id: targetInv.order_id || null,
          order_number: relatedOrder?.order_number || null,
          party_id: targetInv.retailer_id || '',
          party_name: resolvedCnPartyName,
          gross_amount: currentNetTotal,
          discount_type: 'FLAT',
          discount_value: boundedDiscount,
          discount_amount: boundedDiscount,
          requested_discount_amount: boundedDiscount,
          proposed_net_amount: nextNetTotal,
          credit_note_number: cnNumber,
          reason: params.reason || 'BE Credit Note Discount',
          status: 'PENDING_ADMIN_APPROVAL',
          requested_by_user_id: actorUserId,
          requested_by_name: actorName,
          requested_by_role: actingRole,
          requested_at: now,
          created_at: now,
          updated_at: now,
        };
        memoryStore.creditNoteRequests = [cnRequest, ...(memoryStore.creditNoteRequests || [])];

        const notif: WorkflowNotification = {
          id: `notif_cn_pending_${reqId}`,
          timestamp: now,
          created_at: now,
          tenant_id: targetInv.tenant_id,
          title: `Credit Note Approval Needed — #${cnNumber}`,
          message: `${actorName} (${actingRole}) submitted Credit Note #${cnNumber} of ₹${boundedDiscount.toLocaleString('en-IN')} against Invoice #${targetInv.invoice_number} (${resolvedCnPartyName || 'Party'}). Invoice locked pending Admin / Sub-Admin approval.`,
          type: 'CREDIT_NOTE_PENDING_APPROVAL',
          target_roles: ['ADMIN', 'SUB_ADMIN'],
          related_entity_id: reqId,
          related_entity_type: 'CREDIT_NOTE_REQUEST',
          order_id: targetInv.order_id || undefined,
          order_number: relatedOrder?.order_number || undefined,
          retailer_name: resolvedCnPartyName,
          is_read: false,
        };
        memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];

        const syncRes = await syncCreditNoteRequestToServer(cnRequest, lockedInv);
        if (!syncRes.success) {
          memoryStore.invoices = memoryStore.invoices.map((inv) =>
            inv.id === targetInv.id ? targetInv : inv
          );
          memoryStore.creditNoteRequests = (memoryStore.creditNoteRequests || []).filter(
            (r) => r.id !== cnRequest.id
          );
          memoryStore.workflowNotifications = (memoryStore.workflowNotifications || []).filter(
            (n) => n.id !== notif.id
          );
          persist();
          return {
            success: false,
            error: syncRes.error || 'Server rejected Credit Note discount request.',
          };
        }

        if (isFirebaseConfigured()) {
          saveWorkflowNotificationsToFirestore([notif]);
        }
        persist();
        return { success: true, pendingApproval: true, requestId: reqId };
      }

      // Direct ADMIN / SUB_ADMIN creation — auto-approve & post immediately
      let updatedInv: Invoice = targetInv;
      const nextStatus: Invoice['status'] =
        targetInv.paid_amount >= nextNetTotal ? 'PAID' : targetInv.paid_amount > 0 ? 'PARTIAL' : targetInv.status;

      memoryStore.invoices = memoryStore.invoices.map((inv) => {
        if (inv.id === targetInv.id) {
          updatedInv = {
            ...inv,
            gross_amount: baseGross,
            total_amount: nextNetTotal,
            is_credit_note_discount: true,
            credit_note_discount_amount: newTotalCN,
            credit_note_number: cnNumber,
            credit_note_reason: params.reason || 'Admin Credit Note Discount',
            status: nextStatus,
            discount_approval_status: 'APPROVED',
            pending_discount_request_id: null,
            pending_discount_amount: null,
            pending_credit_note_number: null,
            pending_discount_reason: null,
            pending_discount_requested_by: null,
            pending_discount_requested_at: null,
          };
          return updatedInv;
        }
        return inv;
      });
      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.INVOICES, updatedInv.id, updatedInv);
      }

      let updatedOrder: Order | undefined;
      if (targetInv.order_id) {
        memoryStore.orders = memoryStore.orders.map((ord) => {
          if (ord.id === targetInv.order_id) {
            updatedOrder = {
              ...ord,
              is_credit_note_discount: true,
              credit_note_discount_amount: (Number(ord.credit_note_discount_amount) || 0) + boundedDiscount,
              credit_note_number: cnNumber,
              credit_note_reason: params.reason || 'Admin Credit Note Discount',
            };
            return updatedOrder;
          }
          return ord;
        });
        if (isFirebaseConfigured() && updatedOrder) {
          saveRecordToFirestore(COLLECTIONS.ORDERS, updatedOrder.id, updatedOrder);
        }
      }

      const resolvedAuditPartyName = resolvePartyDisplayNameInStore(targetInv.retailer_id, targetInv.retailer_name);

      const auditReq: CreditNoteRequest = {
        id: reqId,
        tenant_id: targetInv.tenant_id,
        source_type: 'POST_INVOICE_CREDIT_NOTE',
        invoice_id: targetInv.id,
        invoice_number: targetInv.invoice_number,
        order_id: targetInv.order_id || null,
        order_number: updatedOrder?.order_number || null,
        party_id: targetInv.retailer_id || '',
        party_name: resolvedAuditPartyName,
        gross_amount: currentNetTotal,
        discount_type: 'FLAT',
        discount_value: boundedDiscount,
        discount_amount: boundedDiscount,
        requested_discount_amount: boundedDiscount,
        proposed_net_amount: nextNetTotal,
        credit_note_number: cnNumber,
        reason: params.reason || 'Admin Credit Note Discount',
        status: 'APPROVED',
        requested_by_user_id: actorUserId,
        requested_by_name: actorName,
        requested_by_role: actingRole,
        requested_at: now,
        reviewed_by_user_id: actorUserId,
        reviewed_by_name: actorName,
        reviewed_by_role: actingRole,
        reviewed_at: now,
        created_at: now,
        updated_at: now,
      };
      memoryStore.creditNoteRequests = [auditReq, ...(memoryStore.creditNoteRequests || [])];
      const syncRes = await syncCreditNoteRequestToServer(auditReq, updatedInv);
      if (!syncRes.success) {
        return {
          success: false,
          error: syncRes.error || 'Server rejected Credit Note request.',
        };
      }

      syncPartyCreditAndWriteLedger({
        tenantId: targetInv.tenant_id,
        partyId: targetInv.retailer_id,
        partyName: targetInv.retailer_name,
        entryType: 'CREDIT_NOTE_DISCOUNT',
        invoice: updatedInv,
        order: updatedOrder || null,
        debitAmount: 0,
        creditAmount: boundedDiscount,
        isCreditNoteDiscount: true,
        creditNoteNumber: cnNumber,
        notes: `Credit Note #${cnNumber}${params.reason?.trim() ? ` · ${params.reason.trim()}` : ''}`,
        actorUserId,
        actorName,
      });

      persist();
      return { success: true, pendingApproval: false, requestId: reqId };
    },

    approveCreditNoteRequest: async (
      requestId: string
    ): Promise<{ success: boolean; error?: string }> => {
      if (!canApproveCreditNoteDiscount(memoryStore.activeRole)) {
        return {
          success: false,
          error: `Permission denied: ${memoryStore.activeRole} cannot approve Credit Notes. Only ADMIN or SUB_ADMIN can approve.`,
        };
      }

      const targetReq = (memoryStore.creditNoteRequests || []).find((r) => r.id === requestId);
      if (!targetReq) {
        return { success: false, error: 'Credit Note request not found.' };
      }
      if (targetReq.status !== 'PENDING_ADMIN_APPROVAL') {
        return { success: false, error: `Request is already ${targetReq.status}.` };
      }

      const targetInv = memoryStore.invoices.find((i) => i.id === targetReq.invoice_id);
      if (!targetInv) {
        return { success: false, error: 'Target invoice not found.' };
      }

      const now = new Date().toISOString();
      const reviewerId = memoryStore.currentUserId || 'usr_admin_approver';
      const reviewerUser = (memoryStore.users || []).find(
        (u) => u.id === reviewerId || u.firestore_doc_id === reviewerId
      );
      const reviewerName = reviewerUser?.name || memoryStore.activeRole;

      const baseGross = targetInv.gross_amount ?? targetInv.total_amount;
      const existingCN = Number(targetInv.credit_note_discount_amount) || 0;
      const currentNetTotal =
        targetInv.gross_amount !== undefined
          ? Math.max(0, targetInv.gross_amount - existingCN)
          : Math.max(0, targetInv.total_amount - existingCN);
      const maxAllowable = Math.max(0, currentNetTotal - (Number(targetInv.paid_amount) || 0));
      const appliedDiscount = Math.min(
        Math.max(0, Number(targetReq.requested_discount_amount ?? targetReq.discount_amount) || 0),
        maxAllowable
      );
      if (appliedDiscount <= 0) {
        return {
          success: false,
          error: 'Invoice has no remaining unpaid balance eligible for this Credit Note discount.',
        };
      }
      const newTotalCN = existingCN + appliedDiscount;
      const nextNetTotal = Math.max(0, baseGross - newTotalCN);
      const nextInvStatus: Invoice['status'] =
        (targetInv.paid_amount || 0) >= nextNetTotal
          ? 'PAID'
          : (targetInv.paid_amount || 0) > 0
            ? 'PARTIAL'
            : targetInv.status;

      const prevInvoices = memoryStore.invoices;
      const prevOrders = memoryStore.orders;
      const prevRequests = memoryStore.creditNoteRequests;
      const prevPartyLedger = memoryStore.partyLedger;
      const prevNotifications = memoryStore.workflowNotifications;

      let updatedInv: Invoice = targetInv;
      memoryStore.invoices = memoryStore.invoices.map((inv) => {
        if (inv.id === targetInv.id) {
          updatedInv = {
            ...inv,
            gross_amount: baseGross,
            total_amount: nextNetTotal,
            is_credit_note_discount: newTotalCN > 0,
            credit_note_discount_amount: newTotalCN,
            credit_note_number: targetReq.credit_note_number,
            credit_note_reason: targetReq.reason,
            status: nextInvStatus,
            is_locked: false,
            discount_approval_status: 'APPROVED',
            pending_discount_request_id: null,
            pending_discount_amount: null,
            pending_credit_note_number: null,
            pending_discount_reason: null,
            pending_discount_requested_by: null,
            pending_discount_requested_at: null,
            verified_by: reviewerName,
            verified_at: now,
          };
          return updatedInv;
        }
        return inv;
      });
      syncCfsMarginLedgerAndPersist(now);

      let updatedOrder: Order | undefined;
      const targetOrderId = targetReq.order_id || targetInv.order_id;
      if (targetOrderId) {
        memoryStore.orders = memoryStore.orders.map((ord) => {
          if (ord.id === targetOrderId) {
            updatedOrder = {
              ...ord,
              is_credit_note_discount: true,
              credit_note_discount_amount: (Number(ord.credit_note_discount_amount) || 0) + appliedDiscount,
              credit_note_number: targetReq.credit_note_number,
              credit_note_reason: targetReq.reason,
            };
            return updatedOrder;
          }
          return ord;
        });
      }

      const approvedReq: CreditNoteRequest = {
        ...targetReq,
        status: 'APPROVED',
        reviewed_by_user_id: reviewerId,
        reviewed_by_name: reviewerName,
        reviewed_by_role: memoryStore.activeRole,
        reviewed_at: now,
        updated_at: now,
      };
      memoryStore.creditNoteRequests = (memoryStore.creditNoteRequests || []).map((r) =>
        r.id === requestId ? approvedReq : r
      );

      syncPartyCreditAndWriteLedger({
        tenantId: targetInv.tenant_id,
        partyId: targetInv.retailer_id,
        partyName: targetInv.retailer_name,
        entryType: 'CREDIT_NOTE_DISCOUNT',
        ledgerId: `pl_cn_${requestId}`,
        invoice: updatedInv,
        order: updatedOrder || null,
        debitAmount: 0,
        creditAmount: appliedDiscount,
        isCreditNoteDiscount: true,
        creditNoteNumber: targetReq.credit_note_number,
        notes: `Credit Note #${targetReq.credit_note_number}${targetReq.reason?.trim() ? ` · ${targetReq.reason.trim()}` : ''}`,
        actorUserId: reviewerId,
        actorName: reviewerName,
      });

      const notif: WorkflowNotification = {
        id: `notif_cn_approved_${requestId}`,
        timestamp: now,
        created_at: now,
        tenant_id: targetInv.tenant_id,
        title: `Credit Note Approved — #${targetReq.credit_note_number}`,
        message: `${reviewerName} approved Credit Note #${targetReq.credit_note_number} (₹${appliedDiscount.toLocaleString('en-IN')}) for Invoice #${targetInv.invoice_number} (${targetInv.retailer_name}). Ledger & invoice updated.`,
        type: 'CREDIT_NOTE_APPROVED',
        target_roles: ['BILLING', 'ACCOUNTANT', 'ADMIN', 'SUB_ADMIN'],
        target_user_id: targetReq.requested_by_user_id || undefined,
        related_entity_id: requestId,
        related_entity_type: 'CREDIT_NOTE_REQUEST',
        order_id: targetOrderId || undefined,
        order_number: targetReq.order_number || undefined,
        retailer_name: targetInv.retailer_name,
        is_read: false,
      };
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];
      publishAccountSummaryForUserIds(
        [updatedInv.cfs_user_id, updatedOrder?.commission_agent_id, updatedInv.retailer_id],
        updatedInv.tenant_id,
        now
      );

      const token = memoryStore.authToken || getSavedSession()?.token || null;
      if (!token) {
        memoryStore.invoices = prevInvoices;
        memoryStore.orders = prevOrders;
        memoryStore.creditNoteRequests = prevRequests;
        memoryStore.partyLedger = prevPartyLedger;
        memoryStore.workflowNotifications = prevNotifications;
        return { success: false, error: 'Authentication required. Please sign in again.' };
      }
      try {
        const resp = await fetch(`/api/credit-note-requests/${encodeURIComponent(requestId)}/approve`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
        });
        const errJson = await resp.json().catch(() => ({}));
        if (!resp.ok || errJson?.success === false) {
          memoryStore.invoices = prevInvoices;
          memoryStore.orders = prevOrders;
          memoryStore.creditNoteRequests = prevRequests;
          memoryStore.partyLedger = prevPartyLedger;
          memoryStore.workflowNotifications = prevNotifications;
          persist();
          return {
            success: false,
            error: errJson?.error || `Server rejected Credit Note approval (HTTP ${resp.status}).`,
          };
        }
      } catch (err) {
        memoryStore.invoices = prevInvoices;
        memoryStore.orders = prevOrders;
        memoryStore.creditNoteRequests = prevRequests;
        memoryStore.partyLedger = prevPartyLedger;
        memoryStore.workflowNotifications = prevNotifications;
        persist();
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Network error approving Credit Note request.',
        };
      }

      persist();
      if (isFirebaseConfigured()) {
        saveWorkflowNotificationsToFirestore([notif]);
      }

      return { success: true };
    },

    rejectCreditNoteRequest: async (
      requestId: string,
      rejectionReason: string
    ): Promise<{ success: boolean; error?: string }> => {
      if (!canApproveCreditNoteDiscount(memoryStore.activeRole)) {
        return {
          success: false,
          error: `Permission denied: ${memoryStore.activeRole} cannot reject Credit Notes. Only ADMIN or SUB_ADMIN can reject.`,
        };
      }

      const cleanReason = (rejectionReason || '').trim();
      if (!cleanReason) {
        return { success: false, error: 'Rejection reason is required.' };
      }

      const targetReq = (memoryStore.creditNoteRequests || []).find((r) => r.id === requestId);
      if (!targetReq) {
        return { success: false, error: 'Credit Note request not found.' };
      }
      if (targetReq.status !== 'PENDING_ADMIN_APPROVAL') {
        return { success: false, error: `Request is already ${targetReq.status}.` };
      }

      const now = new Date().toISOString();
      const reviewerId = memoryStore.currentUserId || 'usr_admin_approver';
      const reviewerUser = (memoryStore.users || []).find(
        (u) => u.id === reviewerId || u.firestore_doc_id === reviewerId
      );
      const reviewerName = reviewerUser?.name || memoryStore.activeRole;

      const prevInvoices = memoryStore.invoices;
      const prevRequests = memoryStore.creditNoteRequests;
      const prevNotifications = memoryStore.workflowNotifications;

      const rejectedReq: CreditNoteRequest = {
        ...targetReq,
        status: 'REJECTED',
        rejection_reason: cleanReason,
        reviewed_by_user_id: reviewerId,
        reviewed_by_name: reviewerName,
        reviewed_by_role: memoryStore.activeRole,
        reviewed_at: now,
        updated_at: now,
      };
      memoryStore.creditNoteRequests = (memoryStore.creditNoteRequests || []).map((r) =>
        r.id === requestId ? rejectedReq : r
      );

      let updatedInv: Invoice | undefined;
      memoryStore.invoices = memoryStore.invoices.map((inv) => {
        if (inv.id === targetReq.invoice_id) {
          updatedInv = {
            ...inv,
            is_locked: false,
            discount_approval_status: 'REJECTED',
            pending_discount_request_id: null,
            pending_discount_amount: null,
            pending_credit_note_number: null,
            pending_discount_reason: null,
            pending_discount_requested_by: null,
            pending_discount_requested_at: null,
          };
          return updatedInv;
        }
        return inv;
      });

      const notif: WorkflowNotification = {
        id: `notif_cn_rejected_${requestId}`,
        timestamp: now,
        created_at: now,
        tenant_id: targetReq.tenant_id,
        title: `Credit Note Rejected — #${targetReq.credit_note_number}`,
        message: `${reviewerName} rejected Credit Note #${targetReq.credit_note_number} (₹${targetReq.requested_discount_amount.toLocaleString('en-IN')}) on Invoice #${targetReq.invoice_number} (${targetReq.party_name}). Reason: ${cleanReason}. Invoice unlocked at full amount.`,
        type: 'CREDIT_NOTE_REJECTED',
        target_roles: ['BILLING', 'ACCOUNTANT', 'ADMIN', 'SUB_ADMIN'],
        target_user_id: targetReq.requested_by_user_id || undefined,
        related_entity_id: requestId,
        related_entity_type: 'CREDIT_NOTE_REQUEST',
        order_id: targetReq.order_id || undefined,
        order_number: targetReq.order_number || undefined,
        retailer_name: targetReq.party_name,
        is_read: false,
      };
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];

      const token = memoryStore.authToken || getSavedSession()?.token || null;
      if (!token) {
        memoryStore.invoices = prevInvoices;
        memoryStore.creditNoteRequests = prevRequests;
        memoryStore.workflowNotifications = prevNotifications;
        return { success: false, error: 'Authentication required. Please sign in again.' };
      }
      try {
        const resp = await fetch(`/api/credit-note-requests/${encodeURIComponent(requestId)}/reject`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ rejection_reason: cleanReason }),
        });
        const errJson = await resp.json().catch(() => ({}));
        if (!resp.ok || errJson?.success === false) {
          memoryStore.invoices = prevInvoices;
          memoryStore.creditNoteRequests = prevRequests;
          memoryStore.workflowNotifications = prevNotifications;
          persist();
          return {
            success: false,
            error: errJson?.error || `Server rejected Credit Note rejection (HTTP ${resp.status}).`,
          };
        }
      } catch (err) {
        memoryStore.invoices = prevInvoices;
        memoryStore.creditNoteRequests = prevRequests;
        memoryStore.workflowNotifications = prevNotifications;
        persist();
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Network error rejecting Credit Note request.',
        };
      }

      persist();
      if (isFirebaseConfigured()) {
        saveWorkflowNotificationsToFirestore([notif]);
      }

      return { success: true };
    },

    // =========================================================================
    // CFS MARGIN PAYOUT MAKER-CHECKER WORKFLOW (Accountant -> Admin/Sub-Admin -> Accountant UTR)
    // =========================================================================
    createMarginPayoutRequest: async (params: {
      cfsUserId: string;
      ledgerEntryIds: string[];
      notes?: string | null;
    }): Promise<{ success: boolean; request?: MarginPayoutRequest; error?: string }> => {
      if (!canInitiateMarginPayout(memoryStore.activeRole)) {
        return {
          success: false,
          error: `Permission denied: Role ${memoryStore.activeRole} cannot initiate CFS margin payout requests.`,
        };
      }
      const cfsUser = (memoryStore.users || []).find(
        (u) => (u.id === params.cfsUserId || u.firestore_doc_id === params.cfsUserId) && u.role === 'COMMISSION_AGENT'
      );
      if (!cfsUser) {
        return { success: false, error: 'Selected CFS (COMMISSION_AGENT) partner not found.' };
      }

      const idSet = new Set((params.ledgerEntryIds || []).filter(Boolean));
      if (idSet.size === 0) {
        return { success: false, error: 'Please select at least one Eligible margin entry.' };
      }

      const selectedEntries = (memoryStore.cfsMarginLedger || []).filter((e) => idSet.has(e.id));
      if (selectedEntries.length !== idSet.size) {
        return { success: false, error: 'One or more selected margin entries no longer exist.' };
      }

      const invalidOwner = selectedEntries.find((e) => e.cfs_user_id !== cfsUser.id);
      if (invalidOwner) {
        return { success: false, error: 'All selected margin entries must belong to the same CFS partner.' };
      }

      const lockedOrBusy = selectedEntries.find(
        (e) => e.entry_type !== 'ORDER_MARGIN_ACCRUED' || e.status !== 'ELIGIBLE_FOR_PAYOUT'
      );
      if (lockedOrBusy) {
        return {
          success: false,
          error:
            lockedOrBusy.status === 'LOCKED_UNPAID_INVOICE'
              ? `Blocked: Invoice #${lockedOrBusy.invoice_number || lockedOrBusy.invoice_id} is not yet 100% paid.`
              : `Entry ${lockedOrBusy.id} is already ${lockedOrBusy.status} and cannot be requested again.`,
        };
      }

      const now = new Date().toISOString();
      const actorId = memoryStore.currentUserId || 'usr_accountant';
      const actorUser = (memoryStore.users || []).find((u) => u.id === actorId || u.firestore_doc_id === actorId);
      const actorName = actorUser?.name || memoryStore.activeRole;
      const tenantId = cfsUser.tenant_id || memoryStore.activeTenantId;
      const tenantSettings = memoryStore.tenantSettings?.[tenantId];

      const requestId = `mpr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const requestNumber = `MPR-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`;
      const totalGross = round2Margin(
        selectedEntries.reduce((s, e) => s + (Number(e.gross_order_amount) || 0), 0)
      );
      const totalMargin = round2Margin(
        selectedEntries.reduce((s, e) => s + (Number(e.credit_amount) || 0), 0)
      );
      if (totalMargin <= 0) {
        return { success: false, error: 'Total margin amount for payout must be greater than zero.' };
      }

      const payoutRequest: MarginPayoutRequest = {
        id: requestId,
        tenant_id: tenantId,
        request_number: requestNumber,
        cfs_user_id: cfsUser.id,
        cfs_user_code: cfsUser.user_code || null,
        cfs_name: cfsUser.name,
        payout_cycle: resolveCfsPayoutCycle(cfsUser, tenantSettings),
        ledger_entry_ids: selectedEntries.map((e) => e.id),
        order_ids: Array.from(new Set(selectedEntries.map((e) => e.order_id).filter(Boolean) as string[])),
        invoice_ids: Array.from(new Set(selectedEntries.map((e) => e.invoice_id).filter(Boolean) as string[])),
        total_gross_amount: totalGross,
        total_margin_amount: totalMargin,
        total_payout_amount: totalMargin,
        status: 'PENDING_ADMIN_APPROVAL',
        requested_by_user_id: actorId,
        requested_by_name: actorName,
        requested_by_role: memoryStore.activeRole,
        requested_at: now,
        notes: params.notes?.trim() || null,
        created_at: now,
        updated_at: now,
      };

      const updatedEntries: CfsMarginLedgerEntry[] = [];
      memoryStore.cfsMarginLedger = (memoryStore.cfsMarginLedger || []).map((e) => {
        if (!idSet.has(e.id)) return e;
        const next: CfsMarginLedgerEntry = {
          ...e,
          status: 'REQUESTED',
          payout_request_id: requestId,
          updated_at: now,
        };
        updatedEntries.push(next);
        return next;
      });
      memoryStore.marginPayoutRequests = [payoutRequest, ...(memoryStore.marginPayoutRequests || [])];

      const notif: WorkflowNotification = {
        id: `notif_mpr_req_${requestId}`,
        timestamp: now,
        created_at: now,
        tenant_id: tenantId,
        title: `CFS Margin Payout Approval Needed — ${requestNumber}`,
        message: `${actorName} (${memoryStore.activeRole}) requested ₹${totalMargin.toLocaleString('en-IN')} CFS margin release for ${cfsUser.name} across ${selectedEntries.length} fully paid invoice(s). Pending Admin / Sub-Admin approval.`,
        type: 'MARGIN_PAYOUT_REQUESTED',
        target_roles: ['ADMIN', 'SUB_ADMIN'],
        related_entity_id: requestId,
        related_entity_type: 'MARGIN_PAYOUT_REQUEST',
        retailer_name: cfsUser.name,
        is_read: false,
      };
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];
      publishAccountSummaryForUserIds([cfsUser.id], tenantId, now);

      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.MARGIN_PAYOUT_REQUESTS, payoutRequest.id, payoutRequest);
        updatedEntries.forEach((e) => saveRecordToFirestore(COLLECTIONS.CFS_MARGIN_LEDGER, e.id, e));
        saveWorkflowNotificationsToFirestore([notif]);
      }

      if (memoryStore.authToken && typeof window !== 'undefined') {
        try {
          const resp = await fetch('/api/margin-payout-requests', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${memoryStore.authToken}`,
            },
            body: JSON.stringify({
              request: payoutRequest,
              cfs_user_id: cfsUser.id,
              ledger_entry_ids: payoutRequest.ledger_entry_ids,
              notes: payoutRequest.notes,
            }),
          });
          if (resp.status === 403 || resp.status === 409) {
            const errJson = await resp.json().catch(() => ({}));
            return { success: false, error: errJson?.error || 'Server rejected margin payout request.' };
          }
        } catch (err) {
          console.warn('[DB SYNC] Background POST /api/margin-payout-requests failed (Firestore saved):', err);
        }
      }

      return { success: true, request: payoutRequest };
    },

    approveMarginPayoutRequest: async (requestId: string): Promise<{ success: boolean; error?: string }> => {
      if (!canApproveMarginPayout(memoryStore.activeRole)) {
        return {
          success: false,
          error: `Permission denied: Only ADMIN or SUB_ADMIN can approve CFS margin payout requests.`,
        };
      }
      const canonicalLookupId = requestId.startsWith('mpr_') ? requestId : `mpr_${requestId}`;
      const req = (memoryStore.marginPayoutRequests || []).find(
        (r) => r.id === requestId || r.id === canonicalLookupId
      );
      if (!req) return { success: false, error: 'Margin payout request not found.' };
      if (req.status !== 'PENDING_ADMIN_APPROVAL') {
        return { success: false, error: `Request is already ${req.status}.` };
      }

      const now = new Date().toISOString();
      const actorId = memoryStore.currentUserId || 'usr_admin';
      const actorUser = (memoryStore.users || []).find((u) => u.id === actorId || u.firestore_doc_id === actorId);
      const actorName = actorUser?.name || memoryStore.activeRole;

      const approvedReq: MarginPayoutRequest = {
        ...req,
        status: 'APPROVED_FOR_PAYOUT',
        reviewed_by_user_id: actorId,
        reviewed_by_name: actorName,
        reviewed_by_role: memoryStore.activeRole,
        reviewed_at: now,
        updated_at: now,
      };
      memoryStore.marginPayoutRequests = (memoryStore.marginPayoutRequests || []).map((r) =>
        r.id === req.id ? approvedReq : r
      );

      const idSet = new Set(req.ledger_entry_ids || []);
      const invoiceIdSet = new Set(req.invoice_ids || []);
      const updatedEntries: CfsMarginLedgerEntry[] = [];
      const staleLedgerDocIds: string[] = [];
      memoryStore.cfsMarginLedger = deduplicateCfsMarginLedger(
        (memoryStore.cfsMarginLedger || []).map((e) => {
          const matchesReq =
            idSet.has(e.id) ||
            (e.invoice_id ? invoiceIdSet.has(e.invoice_id) : false) ||
            e.payout_request_id === req.id;
          if (matchesReq && e.entry_type === 'ORDER_MARGIN_ACCRUED') {
            const canonicalId = e.invoice_id ? getCanonicalCfsMarginAccrualId(e.invoice_id) : e.id;
            if (e.id !== canonicalId) staleLedgerDocIds.push(e.id);
            const next: CfsMarginLedgerEntry = {
              ...e,
              id: canonicalId,
              payout_request_id: req.id,
              status: 'APPROVED_FOR_PAYOUT',
              updated_at: now,
            };
            updatedEntries.push(next);
            return next;
          }
          return e;
        })
      );

      const notif: WorkflowNotification = {
        id: `notif_mpr_app_${req.id}`,
        timestamp: now,
        created_at: now,
        tenant_id: req.tenant_id,
        title: `CFS Margin Payout Approved — ${req.request_number}`,
        message: `${actorName} approved ₹${req.total_margin_amount.toLocaleString('en-IN')} CFS margin payout for ${req.cfs_name}. Ready for Accountant UTR disbursement.`,
        type: 'MARGIN_PAYOUT_APPROVED',
        target_roles: ['ACCOUNTANT', 'ADMIN', 'SUB_ADMIN', 'COMMISSION_AGENT'],
        target_user_id: req.cfs_user_id,
        related_entity_id: req.id,
        related_entity_type: 'MARGIN_PAYOUT_REQUEST',
        retailer_name: req.cfs_name,
        is_read: false,
      };
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];
      publishAccountSummaryForUserIds([req.cfs_user_id], req.tenant_id, now);

      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.MARGIN_PAYOUT_REQUESTS, approvedReq.id, approvedReq);
        updatedEntries.forEach((e) => saveRecordToFirestore(COLLECTIONS.CFS_MARGIN_LEDGER, e.id, e));
        Array.from(new Set(staleLedgerDocIds)).forEach((dupId) =>
          deleteRecordFromFirestore(COLLECTIONS.CFS_MARGIN_LEDGER, dupId)
        );
        saveWorkflowNotificationsToFirestore([notif]);
      }

      if (memoryStore.authToken && typeof window !== 'undefined') {
        try {
          const resp = await fetch(`/api/margin-payout-requests/${encodeURIComponent(requestId)}/approve`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${memoryStore.authToken}`,
            },
          });
          if (resp.status === 403) {
            const errJson = await resp.json().catch(() => ({}));
            return { success: false, error: errJson?.error || 'Server RBAC denied margin payout approval.' };
          }
        } catch (err) {
          console.warn('[DB SYNC] Background /api/margin-payout-requests approve failed (Firestore saved):', err);
        }
      }

      return { success: true };
    },

    rejectMarginPayoutRequest: async (
      requestId: string,
      rejectionReason: string
    ): Promise<{ success: boolean; error?: string }> => {
      if (!canApproveMarginPayout(memoryStore.activeRole)) {
        return {
          success: false,
          error: `Permission denied: Only ADMIN or SUB_ADMIN can reject CFS margin payout requests.`,
        };
      }
      const cleanReason = (rejectionReason || '').trim();
      if (!cleanReason) {
        return { success: false, error: 'Rejection reason is required.' };
      }

      const canonicalLookupId = requestId.startsWith('mpr_') ? requestId : `mpr_${requestId}`;
      const req = (memoryStore.marginPayoutRequests || []).find(
        (r) => r.id === requestId || r.id === canonicalLookupId
      );
      if (!req) return { success: false, error: 'Margin payout request not found.' };
      if (req.status !== 'PENDING_ADMIN_APPROVAL') {
        return { success: false, error: `Request is already ${req.status}.` };
      }

      const now = new Date().toISOString();
      const actorId = memoryStore.currentUserId || 'usr_admin';
      const actorUser = (memoryStore.users || []).find((u) => u.id === actorId || u.firestore_doc_id === actorId);
      const actorName = actorUser?.name || memoryStore.activeRole;

      const rejectedReq: MarginPayoutRequest = {
        ...req,
        status: 'REJECTED',
        rejection_reason: cleanReason,
        reviewed_by_user_id: actorId,
        reviewed_by_name: actorName,
        reviewed_by_role: memoryStore.activeRole,
        reviewed_at: now,
        updated_at: now,
      };
      memoryStore.marginPayoutRequests = (memoryStore.marginPayoutRequests || []).map((r) =>
        r.id === req.id ? rejectedReq : r
      );

      // Revert linked accrual entries back to ELIGIBLE_FOR_PAYOUT
      const idSet = new Set(req.ledger_entry_ids || []);
      const invoiceIdSet = new Set(req.invoice_ids || []);
      const revertedEntries: CfsMarginLedgerEntry[] = [];
      memoryStore.cfsMarginLedger = deduplicateCfsMarginLedger(
        (memoryStore.cfsMarginLedger || []).map((e) => {
          const matchesReq =
            idSet.has(e.id) ||
            (e.invoice_id ? invoiceIdSet.has(e.invoice_id) : false) ||
            e.payout_request_id === req.id;
          if (matchesReq && e.entry_type === 'ORDER_MARGIN_ACCRUED') {
            const canonicalId = e.invoice_id ? getCanonicalCfsMarginAccrualId(e.invoice_id) : e.id;
            const next: CfsMarginLedgerEntry = {
              ...e,
              id: canonicalId,
              status: 'ELIGIBLE_FOR_PAYOUT',
              payout_request_id: null,
              updated_at: now,
            };
            revertedEntries.push(next);
            return next;
          }
          return e;
        })
      );

      const notif: WorkflowNotification = {
        id: `notif_mpr_rej_${req.id}`,
        timestamp: now,
        created_at: now,
        tenant_id: req.tenant_id,
        title: `CFS Margin Payout Rejected — ${req.request_number}`,
        message: `${actorName} rejected ₹${req.total_margin_amount.toLocaleString('en-IN')} margin payout for ${req.cfs_name}. Reason: ${cleanReason}. Eligible entries reverted.`,
        type: 'MARGIN_PAYOUT_REJECTED',
        target_roles: ['ACCOUNTANT', 'ADMIN', 'SUB_ADMIN'],
        target_user_id: req.requested_by_user_id || undefined,
        related_entity_id: req.id,
        related_entity_type: 'MARGIN_PAYOUT_REQUEST',
        retailer_name: req.cfs_name,
        is_read: false,
      };
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];
      publishAccountSummaryForUserIds([req.cfs_user_id], req.tenant_id, now);

      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.MARGIN_PAYOUT_REQUESTS, rejectedReq.id, rejectedReq);
        revertedEntries.forEach((e) => saveRecordToFirestore(COLLECTIONS.CFS_MARGIN_LEDGER, e.id, e));
        saveWorkflowNotificationsToFirestore([notif]);
      }

      if (memoryStore.authToken && typeof window !== 'undefined') {
        try {
          const resp = await fetch(`/api/margin-payout-requests/${encodeURIComponent(requestId)}/reject`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${memoryStore.authToken}`,
            },
            body: JSON.stringify({ rejection_reason: cleanReason }),
          });
          if (resp.status === 403) {
            const errJson = await resp.json().catch(() => ({}));
            return { success: false, error: errJson?.error || 'Server RBAC denied margin payout rejection.' };
          }
        } catch (err) {
          console.warn('[DB SYNC] Background /api/margin-payout-requests reject failed (Firestore saved):', err);
        }
      }

      return { success: true };
    },

    disburseMarginPayoutRequest: async (params: {
      requestId: string;
      payoutMode: MarginPayoutMode;
      utrNumber: string;
      payoutDate: string;
      notes?: string | null;
    }): Promise<{ success: boolean; error?: string }> => {
      if (!canDisburseMarginPayout(memoryStore.activeRole)) {
        return {
          success: false,
          error: `Permission denied: Role ${memoryStore.activeRole} cannot disburse CFS margin payouts.`,
        };
      }
      const cleanUtr = (params.utrNumber || '').trim();
      if (!cleanUtr) {
        return { success: false, error: 'UTR / Bank Transfer Reference Number is required.' };
      }

      const canonicalLookupId = params.requestId.startsWith('mpr_')
        ? params.requestId
        : `mpr_${params.requestId}`;
      const req = (memoryStore.marginPayoutRequests || []).find(
        (r) => r.id === params.requestId || r.id === canonicalLookupId
      );
      if (!req) return { success: false, error: 'Margin payout request not found.' };
      if (req.status !== 'APPROVED_FOR_PAYOUT') {
        return {
          success: false,
          error: `Payout blocked: Request must be APPROVED_FOR_PAYOUT before disbursement (current: ${req.status}).`,
        };
      }

      const now = new Date().toISOString();
      const actorId = memoryStore.currentUserId || 'usr_accountant';
      const actorUser = (memoryStore.users || []).find((u) => u.id === actorId || u.firestore_doc_id === actorId);
      const actorName = actorUser?.name || memoryStore.activeRole;
      const mode = normalizeMarginPayoutMode(params.payoutMode);
      const payoutDate = ensureFullISO(params.payoutDate, now);

      const paidReq: MarginPayoutRequest = {
        ...req,
        total_payout_amount: req.total_payout_amount ?? req.total_margin_amount,
        status: 'PAID',
        disbursed_by_user_id: actorId,
        disbursed_by_name: actorName,
        payout_mode: mode,
        utr_number: cleanUtr,
        utr_reference: cleanUtr,
        payout_date: payoutDate,
        paid_at: now,
        notes: params.notes?.trim() || req.notes || null,
        updated_at: now,
      };
      memoryStore.marginPayoutRequests = (memoryStore.marginPayoutRequests || []).map((r) =>
        r.id === req.id ? paidReq : r
      );

      const idSet = new Set(req.ledger_entry_ids || []);
      const invoiceIdSet = new Set(req.invoice_ids || []);
      const paidAccruals: CfsMarginLedgerEntry[] = [];
      const staleLedgerDocIds: string[] = [];
      const updatedMarginEntries = (memoryStore.cfsMarginLedger || []).map((e) => {
        const matchesReq =
          idSet.has(e.id) ||
          (e.invoice_id ? invoiceIdSet.has(e.invoice_id) : false) ||
          e.payout_request_id === req.id;
        if (matchesReq && e.entry_type === 'ORDER_MARGIN_ACCRUED') {
          const canonicalId = e.invoice_id ? getCanonicalCfsMarginAccrualId(e.invoice_id) : e.id;
          if (e.id !== canonicalId) staleLedgerDocIds.push(e.id);
          const next: CfsMarginLedgerEntry = {
            ...e,
            id: canonicalId,
            payout_request_id: req.id,
            status: 'PAID',
            payout_mode: mode,
            utr_number: cleanUtr,
            utr_reference: cleanUtr,
            payout_date: payoutDate,
            paid_at: now,
            updated_at: now,
          };
          paidAccruals.push(next);
          return next;
        }
        return e;
      });

      const debitEntry = buildCfsMarginPayoutDebitEntry({
        request: paidReq,
        disbursedByUser: actorUser || { id: actorId, name: actorName },
        payoutMode: mode,
        utrNumber: cleanUtr,
        payoutDate,
        notes: params.notes,
        nowIso: now,
      });
      memoryStore.cfsMarginLedger = deduplicateCfsMarginLedger([
        debitEntry,
        ...updatedMarginEntries.filter((e) => e.id !== debitEntry.id),
      ]);

      const notif: WorkflowNotification = {
        id: `notif_mpr_paid_${req.id}`,
        timestamp: now,
        created_at: now,
        tenant_id: req.tenant_id,
        title: `CFS Margin Released — ₹${req.total_margin_amount.toLocaleString('en-IN')}`,
        message: `Your CFS Margin payout ${req.request_number} of ₹${req.total_margin_amount.toLocaleString('en-IN')} has been disbursed via ${mode} (Ref/UTR: ${cleanUtr}) on ${payoutDate}.`,
        type: 'MARGIN_PAYOUT_PAID',
        target_roles: ['COMMISSION_AGENT', 'ACCOUNTANT', 'ADMIN'],
        target_user_id: req.cfs_user_id,
        related_entity_id: req.id,
        related_entity_type: 'MARGIN_PAYOUT_REQUEST',
        retailer_name: req.cfs_name,
        is_read: false,
      };
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];
      publishAccountSummaryForUserIds([req.cfs_user_id], req.tenant_id, now);

      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.MARGIN_PAYOUT_REQUESTS, paidReq.id, paidReq);
        paidAccruals.forEach((e) => saveRecordToFirestore(COLLECTIONS.CFS_MARGIN_LEDGER, e.id, e));
        Array.from(new Set(staleLedgerDocIds)).forEach((dupId) =>
          deleteRecordFromFirestore(COLLECTIONS.CFS_MARGIN_LEDGER, dupId)
        );
        saveRecordToFirestore(COLLECTIONS.CFS_MARGIN_LEDGER, debitEntry.id, debitEntry);
        saveWorkflowNotificationsToFirestore([notif]);
      }

      if (memoryStore.authToken && typeof window !== 'undefined') {
        try {
          const resp = await fetch(`/api/margin-payout-requests/${encodeURIComponent(req.id)}/disburse`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${memoryStore.authToken}`,
            },
            body: JSON.stringify({
              payout_mode: mode,
              utr_number: cleanUtr,
              payout_date: payoutDate,
              notes: params.notes?.trim() || null,
            }),
          });
          if (resp.status === 403 || resp.status === 409) {
            const errJson = await resp.json().catch(() => ({}));
            return { success: false, error: errJson?.error || 'Server rejected margin payout disbursement.' };
          }
        } catch (err) {
          console.warn('[DB SYNC] Background /api/margin-payout-requests disburse failed (Firestore saved):', err);
        }
      }

      return { success: true };
    },

    toggleLockInvoice: (invoiceId: string, lockedBy: string) => {
      memoryStore.invoices = memoryStore.invoices.map((inv) => {
        if (inv.id === invoiceId) {
          if (inv.is_locked && inv.discount_approval_status === 'PENDING_ADMIN_APPROVAL') {
            console.warn('[APPROVAL GATE] Cannot unlock invoice while Credit Note / discount is PENDING_ADMIN_APPROVAL.');
            return inv;
          }
          const nextState = !inv.is_locked;
          const updated = {
            ...inv,
            is_locked: nextState,
            verified_by: nextState ? lockedBy : undefined,
            verified_at: nextState ? new Date().toISOString() : undefined,
          };
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.INVOICES, inv.id, updated);
          return updated;
        }
        return inv;
      });
      persist();
    },

    updateInvoiceMetadata: (
      invoiceId: string,
      updates: Partial<Pick<Invoice, 'e_way_bill_no' | 'irn_no' | 'zoho_synced' | 'zoho_exported_at'>>
    ) => {
      memoryStore.invoices = memoryStore.invoices.map((inv) => {
        if (inv.id === invoiceId) {
          const updated = { ...inv, ...updates };
          if (isFirebaseConfigured()) saveRecordToFirestore(COLLECTIONS.INVOICES, inv.id, updated);
          return updated;
        }
        return inv;
      });
      persist();
    },

    // Users
    addUser: (user: User, password?: string): { success: boolean; error?: string } => {
      const actorUser = memoryStore.currentUserId
        ? memoryStore.users.find((u) => u.id === memoryStore.currentUserId)
        : undefined;
      const actorRole = actorUser?.role || memoryStore.activeRole;
      if (actorRole !== 'ADMIN') {
        const msg = `Permission denied: ${actorRole} cannot create new user accounts. Only Admin is authorized.`;
        console.warn('[RBAC]', msg);
        return { success: false, error: msg };
      }

      const plainPassword = password && password.trim() ? password.trim() : generateSecurePassword(14);
      const resolvedUserCode =
        normalizeUserCode(user.user_code, user.role) ||
        generateNextUserCode(user.role, memoryStore.users, user.id);

      const userWithAuth: User = sanitizeUserForClient({
        ...user,
        user_code: resolvedUserCode,
        platform: getPlatformForRole(user.role),
        email: user.email || '',
        credit_gate_enabled: isCreditTrackedUserRole(user.role),
        monthly_sales_target:
          user.role === 'SALES_EXECUTIVE'
            ? (user.monthly_sales_target != null ? Math.max(0, Number(user.monthly_sales_target) || 0) : 0)
            : (user.monthly_sales_target ?? null),
        target_month: user.target_month ?? (user.role === 'SALES_EXECUTIVE' ? new Date().toISOString().slice(0, 7) : null),
        pending_remittance: user.role === 'SALES_EXECUTIVE' ? Math.max(0, Number(user.pending_remittance) || 0) : 0,
        ...(user.role === 'COMMISSION_AGENT'
          ? {
              cfs_margin_rate_percent:
                user.cfs_margin_rate_percent !== undefined ? Math.max(0, Number(user.cfs_margin_rate_percent) || 0) : 0,
              cfs_company_margin_rates: user.cfs_company_margin_rates || undefined,
              cfs_payout_cycle: normalizeCfsPayoutCycle(
                user.cfs_payout_cycle || memoryStore.tenantSettings?.[user.tenant_id]?.default_cfs_payout_cycle
              ),
            }
          : {}),
      });

      const previousUsers = memoryStore.users;
      const previousDispatchPoints = memoryStore.dispatchPoints;

      memoryStore.users = [userWithAuth, ...memoryStore.users];

      // Sync assigned warehouse supervisor when a DISPATCHER is created
      let changedDispatchPoints: DispatchPoint[] = [];
      if (userWithAuth.role === 'DISPATCHER' && userWithAuth.dispatch_point_id) {
        const dpSync = syncDispatchPointsForUsers(
          memoryStore.dispatchPoints,
          memoryStore.users,
          [userWithAuth.dispatch_point_id]
        );
        memoryStore.dispatchPoints = dpSync.updatedDispatchPoints;
        changedDispatchPoints = dpSync.changedDispatchPoints;
      }

      persist();

      // Sync to backend persistent DB (authoritative PBKDF2 hash + Firestore write)
      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      fetch('/api/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        },
        body: JSON.stringify({
          id: userWithAuth.id,
          user_code: userWithAuth.user_code,
          name: user.name,
          email: user.email || '',
          mobile_number: user.mobile_number,
          role: user.role,
          tenant_id: user.tenant_id,
          password: plainPassword,
          dispatch_point_id: user.dispatch_point_id || null,
          billing_executive_id: user.billing_executive_id || null,
          beat_id: user.beat_id || null,
          beat_name: user.beat_name || null,
          company_scope: Array.isArray(user.company_scope) ? user.company_scope : [],
          monthly_sales_target: userWithAuth.monthly_sales_target ?? null,
          target_month: userWithAuth.target_month ?? null,
          pending_remittance: userWithAuth.pending_remittance ?? 0,
          cfs_margin_rate_percent: userWithAuth.cfs_margin_rate_percent,
          cfs_company_margin_rates: userWithAuth.cfs_company_margin_rates,
          cfs_payout_cycle: userWithAuth.cfs_payout_cycle,
        })
      })
        .then(async (res) => {
          if (res.ok) {
            if (isFirebaseConfigured()) {
              changedDispatchPoints.forEach((dp) => {
                saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dp.id, dp);
              });
            }
            return;
          }
          // Do NOT bypass server authorization or validation via direct Firestore write
          if (res.status === 400 || res.status === 401 || res.status === 403) {
            const errBody = await res.json().catch(() => null);
            console.warn('[RBAC] POST /api/users rejected:', res.status, errBody?.error);
            memoryStore.users = previousUsers;
            memoryStore.dispatchPoints = previousDispatchPoints;
            persist();
            return;
          }
          if (isFirebaseConfigured()) {
            saveRecordToFirestore(COLLECTIONS.USERS, userWithAuth.id, userWithAuth);
            changedDispatchPoints.forEach((dp) => {
              saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dp.id, dp);
            });
          }
        })
        .catch((err) => {
          console.warn('[DB SYNC] Failed to register user in backend DB, saving directly to Firestore:', err);
          if (isFirebaseConfigured()) {
            saveRecordToFirestore(COLLECTIONS.USERS, userWithAuth.id, userWithAuth);
            changedDispatchPoints.forEach((dp) => {
              saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dp.id, dp);
            });
          }
        });

      return { success: true };
    },

    updateUser: (userId: string, updates: Partial<User>): { success: boolean; error?: string } => {
      const actorUser = memoryStore.currentUserId
        ? memoryStore.users.find((u) => u.id === memoryStore.currentUserId)
        : undefined;
      const actorRole = actorUser?.role || memoryStore.activeRole;
      if (actorRole !== 'ADMIN') {
        const msg = `Permission denied: ${actorRole} cannot edit existing user accounts. Only Admin is authorized.`;
        console.warn('[RBAC]', msg);
        return { success: false, error: msg };
      }

      const previousUsers = memoryStore.users;
      const previousDispatchPoints = memoryStore.dispatchPoints;
      const prevUser = memoryStore.users.find((u) => u.id === userId || u.firestore_doc_id === userId);
      const prevDpId = prevUser?.dispatch_point_id;
      const prevRole = prevUser?.role;

      const hasBeChange = Object.prototype.hasOwnProperty.call(updates, 'billing_executive_id');
      const normalizedBeId = hasBeChange
        ? updates.billing_executive_id
          ? resolveEffectiveBEId(updates.billing_executive_id, memoryStore.users || []) ||
            updates.billing_executive_id
          : null
        : undefined;
      const effectiveUpdates: Partial<User> = hasBeChange
        ? { ...updates, billing_executive_id: normalizedBeId }
        : updates;

      let updatedUser: User | undefined;
      memoryStore.users = memoryStore.users.map((u) => {
        if (u.id === userId || u.firestore_doc_id === userId) {
          const nextRole = effectiveUpdates.role || u.role;
          const nextCode =
            normalizeUserCode(effectiveUpdates.user_code ?? u.user_code, nextRole) ||
            generateNextUserCode(nextRole, memoryStore.users, u.id);
          updatedUser = {
            ...u,
            ...effectiveUpdates,
            user_code: nextCode,
            platform: getPlatformForRole(nextRole),
          };
          return updatedUser;
        }
        return u;
      });

      if (hasBeChange && updatedUser) {
        syncDeskOwnershipForParties(
          [
            updatedUser.id,
            ...(updatedUser.firestore_doc_id ? [updatedUser.firestore_doc_id] : []),
            ...(updatedUser.distributor_id ? [updatedUser.distributor_id] : []),
          ],
          normalizedBeId ?? null,
          {
            syncUsers: false,
            syncDistributors: true,
            persistUserIds: new Set([updatedUser.id]),
          }
        );
      }

      let changedDispatchPoints: DispatchPoint[] = [];
      if (
        prevRole === 'DISPATCHER' ||
        updatedUser?.role === 'DISPATCHER' ||
        effectiveUpdates.dispatch_point_id !== undefined ||
        effectiveUpdates.name !== undefined ||
        effectiveUpdates.mobile_number !== undefined
      ) {
        const dpSync = syncDispatchPointsForUsers(
          memoryStore.dispatchPoints,
          memoryStore.users,
          [prevDpId, updatedUser?.dispatch_point_id]
        );
        memoryStore.dispatchPoints = dpSync.updatedDispatchPoints;
        changedDispatchPoints = dpSync.changedDispatchPoints;
      }

      persist();

      // Persist user updates to backend persistent DB (e.g. BE mapping, dispatch point, sales target)
      const targetUserId = updatedUser?.id || userId;
      const userTenantId = updatedUser?.tenant_id || memoryStore.activeTenantId;
      const userPayloadForFirestore = updatedUser
        ? { ...updatedUser, tenant_id: userTenantId }
        : undefined;
      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      fetch(`/api/users/${encodeURIComponent(targetUserId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        },
        body: JSON.stringify(effectiveUpdates),
      })
        .then(async (res) => {
          if (res.ok) {
            if (isFirebaseConfigured() && userPayloadForFirestore) {
              saveRecordToFirestore(
                COLLECTIONS.USERS,
                userPayloadForFirestore.firestore_doc_id || userPayloadForFirestore.id,
                userPayloadForFirestore
              );
              changedDispatchPoints.forEach((dp) => {
                saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dp.id, {
                  ...dp,
                  tenant_id: dp.tenant_id || userTenantId,
                });
              });
            }
            return;
          }
          if (res.status === 400 || res.status === 401 || res.status === 403) {
            const errBody = await res.json().catch(() => null);
            console.warn('[RBAC] PATCH /api/users rejected:', res.status, errBody?.error);
            memoryStore.users = previousUsers;
            memoryStore.dispatchPoints = previousDispatchPoints;
            persist();
            return;
          }
          if (isFirebaseConfigured() && userPayloadForFirestore) {
            saveRecordToFirestore(
              COLLECTIONS.USERS,
              userPayloadForFirestore.firestore_doc_id || userPayloadForFirestore.id,
              userPayloadForFirestore
            );
            changedDispatchPoints.forEach((dp) => {
              saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dp.id, {
                ...dp,
                tenant_id: dp.tenant_id || userTenantId,
              });
            });
          }
        })
        .catch((err) => {
          console.warn('[DB SYNC] Failed to update user in backend DB:', err);
          if (isFirebaseConfigured() && userPayloadForFirestore) {
            saveRecordToFirestore(
              COLLECTIONS.USERS,
              userPayloadForFirestore.firestore_doc_id || userPayloadForFirestore.id,
              userPayloadForFirestore
            );
            changedDispatchPoints.forEach((dp) => {
              saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dp.id, {
                ...dp,
                tenant_id: dp.tenant_id || userTenantId,
              });
            });
          }
        });

      return { success: true };
    },

    updateUserCompanyScope: (userId: string, companyScope: string[]): { success: boolean; error?: string } => {
      const actorUser = memoryStore.currentUserId
        ? memoryStore.users.find((u) => u.id === memoryStore.currentUserId)
        : undefined;
      const actorRole = actorUser?.role || memoryStore.activeRole;
      if (actorRole !== 'ADMIN') {
        const msg = `Permission denied: ${actorRole} cannot edit user company access scopes. Only Admin is authorized.`;
        console.warn('[RBAC]', msg);
        return { success: false, error: msg };
      }

      const previousUsers = memoryStore.users;
      let updatedUser: User | undefined;
      memoryStore.users = memoryStore.users.map((u) => {
        if (u.id === userId) {
          updatedUser = { ...u, company_scope: [...companyScope] };
          return updatedUser;
        }
        return u;
      });
      persist();

      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      fetch(`/api/users/${encodeURIComponent(userId)}/company-scope`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        },
        body: JSON.stringify({ company_scope: companyScope })
      })
        .then(async (res) => {
          if (res.ok) {
            if (isFirebaseConfigured() && updatedUser) {
              saveRecordToFirestore(COLLECTIONS.USERS, userId, updatedUser);
            }
            return;
          }
          if (res.status === 400 || res.status === 401 || res.status === 403) {
            const errBody = await res.json().catch(() => null);
            console.warn('[RBAC] PATCH company-scope rejected:', res.status, errBody?.error);
            memoryStore.users = previousUsers;
            persist();
            return;
          }
          if (isFirebaseConfigured() && updatedUser) {
            saveRecordToFirestore(COLLECTIONS.USERS, userId, updatedUser);
          }
        })
        .catch((err) => {
          console.warn('[DB SYNC] Failed to sync user company scope:', err);
          if (isFirebaseConfigured() && updatedUser) {
            saveRecordToFirestore(COLLECTIONS.USERS, userId, updatedUser);
          }
        });

      return { success: true };
    },

    bulkUpdateUserCompanyScopes: (updates: { userId: string; companyIds: string[] }[]): { success: boolean; error?: string } => {
      const actorUser = memoryStore.currentUserId
        ? memoryStore.users.find((u) => u.id === memoryStore.currentUserId)
        : undefined;
      const actorRole = actorUser?.role || memoryStore.activeRole;
      if (actorRole !== 'ADMIN') {
        const msg = `Permission denied: ${actorRole} cannot bulk update user company access scopes. Only Admin is authorized.`;
        console.warn('[RBAC]', msg);
        return { success: false, error: msg };
      }

      const previousUsers = memoryStore.users;
      const updateMap = new Map<string, string[]>();
      updates.forEach((u) => updateMap.set(u.userId, u.companyIds));

      const updatedUsers: User[] = [];
      memoryStore.users = memoryStore.users.map((u) => {
        if (updateMap.has(u.id)) {
          const updated = { ...u, company_scope: [...(updateMap.get(u.id) || [])] };
          updatedUsers.push(updated);
          return updated;
        }
        return u;
      });
      persist();

      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      fetch('/api/users/batch-company-scope', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        },
        body: JSON.stringify({
          updates: updates.map((u) => ({ userId: u.userId, company_scope: u.companyIds }))
        })
      })
        .then(async (res) => {
          if (res.ok) {
            if (isFirebaseConfigured()) {
              updatedUsers.forEach((u) => {
                saveRecordToFirestore(COLLECTIONS.USERS, u.id, u);
              });
            }
            return;
          }
          if (res.status === 400 || res.status === 401 || res.status === 403) {
            const errBody = await res.json().catch(() => null);
            console.warn('[RBAC] POST batch-company-scope rejected:', res.status, errBody?.error);
            memoryStore.users = previousUsers;
            persist();
            return;
          }
          if (isFirebaseConfigured()) {
            updatedUsers.forEach((u) => {
              saveRecordToFirestore(COLLECTIONS.USERS, u.id, u);
            });
          }
        })
        .catch((err) => {
          console.warn('[DB SYNC] Failed to bulk sync user company scopes:', err);
          if (isFirebaseConfigured()) {
            updatedUsers.forEach((u) => {
              saveRecordToFirestore(COLLECTIONS.USERS, u.id, u);
            });
          }
        });

      return { success: true };
    },

    // Temporary BE Leave & Desk Delegation (non-destructive; never overwrites permanent CA/Distributor mappings)
    setBEDelegation: async (params: {
      absentBeId: string;
      delegateBeId: string;
      reason?: string;
      leaveUntil?: string | null;
    }): Promise<{ success: boolean; error?: string }> => {
      const actorUser = memoryStore.currentUserId
        ? memoryStore.users.find((u) => u.id === memoryStore.currentUserId)
        : undefined;
      const actorRole = actorUser?.role || memoryStore.activeRole;
      if (actorRole !== 'ADMIN' && actorRole !== 'SUB_ADMIN') {
        return { success: false, error: 'Permission denied: only Admin or Sub-Admin can delegate a BE desk.' };
      }

      const { absentBeId, delegateBeId, reason, leaveUntil } = params;
      if (!absentBeId || !delegateBeId) {
        return { success: false, error: 'Both absent Billing Executive and cover Billing Executive are required.' };
      }
      if (absentBeId === delegateBeId) {
        return { success: false, error: 'A Billing Executive cannot delegate their desk to themselves.' };
      }

      const absentBe = memoryStore.users.find((u) => u.id === absentBeId && u.role === 'BILLING');
      const delegateBe = memoryStore.users.find((u) => u.id === delegateBeId && u.role === 'BILLING');
      if (!absentBe) {
        return { success: false, error: 'Absent Billing Executive not found.' };
      }
      if (!delegateBe || delegateBe.is_active === false) {
        return { success: false, error: 'Cover Billing Executive must be an active user.' };
      }
      if (delegateBe.leave_status === 'ON_LEAVE') {
        return { success: false, error: `Cannot delegate to ${delegateBe.name} because they are currently on leave.` };
      }

      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      if (!activeToken) {
        return { success: false, error: 'Authentication required. Please sign in again.' };
      }

      const prevUsers = memoryStore.users;
      const prevNotifs = memoryStore.workflowNotifications;
      const now = new Date().toISOString();
      const patch: Partial<User> = {
        leave_status: 'ON_LEAVE',
        delegate_be_id: delegateBeId,
        leave_reason: reason?.trim() || 'Leave / Temporary Absence',
        leave_until: leaveUntil?.trim() || null,
        delegated_at: now,
        delegated_by: actorUser?.name || actorRole || 'ADMIN',
      };

      const updatedUser: User = { ...absentBe, ...patch };
      memoryStore.users = memoryStore.users.map((u) => (u.id === absentBeId ? updatedUser : u));

      const notif: WorkflowNotification = {
        id: `notif_be_delegate_${absentBeId}_${Date.now()}`,
        timestamp: now,
        created_at: now,
        tenant_id: absentBe.tenant_id || memoryStore.activeTenantId,
        title: `BE Desk Handover: ${absentBe.name} → ${delegateBe.name}`,
        message: `${absentBe.name}'s desk has been temporarily delegated to ${delegateBe.name}${patch.leave_until ? ` until ${patch.leave_until}` : ''}. Reason: ${patch.leave_reason}.`,
        type: 'BE_DELEGATION_UPDATED',
        target_roles: ['ADMIN', 'SUB_ADMIN', 'BILLING'],
        target_user_id: delegateBeId,
        is_read: false,
      };
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];
      persist();

      try {
        const resp = await fetch(`/api/users/${encodeURIComponent(absentBe.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${activeToken}`,
          },
          body: JSON.stringify(patch),
        });
        const data = await resp.json().catch(() => null);
        if (!resp.ok || data?.success === false) {
          memoryStore.users = prevUsers;
          memoryStore.workflowNotifications = prevNotifs;
          persist();
          return {
            success: false,
            error: data?.error || `Failed to save BE delegation (HTTP ${resp.status}).`,
          };
        }
        if (data?.user) {
          memoryStore.users = memoryStore.users.map((u) =>
            u.id === absentBeId ? { ...u, ...data.user } : u
          );
          persist();
        }
      } catch (err) {
        memoryStore.users = prevUsers;
        memoryStore.workflowNotifications = prevNotifs;
        persist();
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Network error persisting BE delegation.',
        };
      }

      if (isFirebaseConfigured()) {
        saveWorkflowNotificationsToFirestore([notif]);
      }

      return { success: true };
    },

    // End BE Leave & Restore Desk immediately (restores 100% of original orders & mappings untouched)
    clearBEDelegation: async (absentBeId: string): Promise<{ success: boolean; error?: string }> => {
      const actorUser = memoryStore.currentUserId
        ? memoryStore.users.find((u) => u.id === memoryStore.currentUserId)
        : undefined;
      const actorRole = actorUser?.role || memoryStore.activeRole;
      if (actorRole !== 'ADMIN' && actorRole !== 'SUB_ADMIN') {
        return { success: false, error: 'Permission denied: only Admin or Sub-Admin can restore a BE desk.' };
      }

      const absentBe = memoryStore.users.find((u) => u.id === absentBeId && u.role === 'BILLING');
      if (!absentBe) {
        return { success: false, error: 'Billing Executive not found.' };
      }

      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      if (!activeToken) {
        return { success: false, error: 'Authentication required. Please sign in again.' };
      }

      const previousDelegate = absentBe.delegate_be_id
        ? memoryStore.users.find((u) => u.id === absentBe.delegate_be_id)
        : undefined;
      const prevUsers = memoryStore.users;
      const prevNotifs = memoryStore.workflowNotifications;
      const now = new Date().toISOString();
      const patch: Partial<User> = {
        leave_status: 'ACTIVE',
        delegate_be_id: null,
        leave_reason: null,
        leave_until: null,
        delegated_at: null,
        delegated_by: null,
      };

      const updatedUser: User = { ...absentBe, ...patch };
      memoryStore.users = memoryStore.users.map((u) => (u.id === absentBeId ? updatedUser : u));

      const notif: WorkflowNotification = {
        id: `notif_be_restore_${absentBeId}_${Date.now()}`,
        timestamp: now,
        created_at: now,
        tenant_id: absentBe.tenant_id || memoryStore.activeTenantId,
        title: `BE Desk Restored: ${absentBe.name}`,
        message: `${absentBe.name} is back from leave${previousDelegate ? ` (handover ended from ${previousDelegate.name})` : ''}. Original orders and mappings restored.`,
        type: 'BE_DELEGATION_UPDATED',
        target_roles: ['ADMIN', 'SUB_ADMIN', 'BILLING'],
        target_user_id: absentBeId,
        is_read: false,
      };
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];
      persist();

      try {
        const resp = await fetch(`/api/users/${encodeURIComponent(absentBe.id)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${activeToken}`,
          },
          body: JSON.stringify(patch),
        });
        const data = await resp.json().catch(() => null);
        if (!resp.ok || data?.success === false) {
          memoryStore.users = prevUsers;
          memoryStore.workflowNotifications = prevNotifs;
          persist();
          return {
            success: false,
            error: data?.error || `Failed to restore BE desk (HTTP ${resp.status}).`,
          };
        }
        if (data?.user) {
          memoryStore.users = memoryStore.users.map((u) =>
            u.id === absentBeId ? { ...u, ...data.user } : u
          );
          persist();
        }
      } catch (err) {
        memoryStore.users = prevUsers;
        memoryStore.workflowNotifications = prevNotifs;
        persist();
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Network error restoring BE desk.',
        };
      }

      if (isFirebaseConfigured()) {
        saveWorkflowNotificationsToFirestore([notif]);
      }

      return { success: true };
    },

    // Permanent Roster Re-assignment & Order Raiser (CFS / SE / Distributor) Mapping
    updateCAAssignments: async (
      agentUserIds: string[],
      newBillingExecutiveId?: string | null,
      _newDispatchPointId?: string | null
    ): Promise<{ success: boolean; error?: string }> => {
      const actorUser = memoryStore.currentUserId
        ? memoryStore.users.find((u) => u.id === memoryStore.currentUserId)
        : undefined;
      const actorRole = actorUser?.role || memoryStore.activeRole;
      if (actorRole !== 'ADMIN' && actorRole !== 'SUB_ADMIN') {
        const msg = `Permission denied: ${actorRole} cannot reassign order raisers. Only Admin or Sub-Admin is authorized.`;
        console.warn('[RBAC]', msg);
        return { success: false, error: msg };
      }

      if (newBillingExecutiveId) {
        const targetBe = memoryStore.users.find(
          (u) =>
            (u.id === newBillingExecutiveId || u.firestore_doc_id === newBillingExecutiveId) &&
            u.role === 'BILLING'
        );
        if (!targetBe || targetBe.is_active === false || targetBe.leave_status === 'ON_LEAVE') {
          return {
            success: false,
            error: 'Target Billing Executive must be active and not currently on leave.',
          };
        }
      }

      const normalizedBeId =
        newBillingExecutiveId !== undefined
          ? newBillingExecutiveId
            ? resolveEffectiveBEId(newBillingExecutiveId, memoryStore.users || []) ||
              newBillingExecutiveId
            : null
          : undefined;

      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      if (!activeToken) {
        return { success: false, error: 'Authentication required. Please sign in again.' };
      }

      const previousUsers = memoryStore.users;
      const previousDistributors = memoryStore.distributors;
      const previousOrders = memoryStore.orders;
      const previousAllocations = memoryStore.dispatchAllocations;

      const updatedUserIds = new Set<string>();
      const updatedDistIds = new Set<string>();
      const syncTasks: Array<Promise<SyncPersistenceOutcome>> = [];

      // 1. Update matching users (Commission Agents, Sales Executives, Distributors)
      memoryStore.users = memoryStore.users.map((u) => {
        if (agentUserIds.includes(u.id)) {
          const updated: User = {
            ...u,
            billing_executive_id: normalizedBeId !== undefined ? normalizedBeId : u.billing_executive_id,
            dispatch_point_id: u.role === 'DISPATCHER' ? u.dispatch_point_id : null,
          };
          updatedUserIds.add(u.id);
          const userTenantId = u.tenant_id || memoryStore.activeTenantId;
          if (isFirebaseConfigured()) {
            syncTasks.push(
              saveRecordToFirestore(COLLECTIONS.USERS, u.firestore_doc_id || u.id, {
                tenant_id: userTenantId,
                billing_executive_id: updated.billing_executive_id,
                dispatch_point_id: updated.dispatch_point_id,
              }).then((ok) => ({
                label: `Firestore users/${u.id}`,
                ok,
                error: ok ? undefined : `Failed to persist user ${u.name || u.id} to Firestore.`,
              }))
            );
          }
          syncTasks.push(
            fetch(`/api/users/${encodeURIComponent(u.id)}`, {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${activeToken}`,
              },
              body: JSON.stringify({
                billing_executive_id: updated.billing_executive_id,
                dispatch_point_id: updated.dispatch_point_id,
              }),
            })
              .then(async (res) => {
                if (!res.ok) {
                  const errBody = await res.json().catch(() => null);
                  const msg =
                    errBody?.error || `Failed to reassign user ${u.name || u.id} (HTTP ${res.status}).`;
                  console.warn('[DB SYNC] Failed to sync reassigned BE for user:', u.id, msg);
                  return { label: `API users/${u.id}`, ok: false, error: msg };
                }
                return { label: `API users/${u.id}`, ok: true };
              })
              .catch((err) => {
                console.warn('[DB SYNC] Failed to sync reassigned BE for user:', u.id, err);
                return {
                  label: `API users/${u.id}`,
                  ok: false,
                  error:
                    err instanceof Error
                      ? err.message
                      : `Network error reassigning user ${u.name || u.id}.`,
                };
              })
          );
          return updated;
        }
        return u;
      });

      // 2. Also update any matching distributor client entities
      memoryStore.distributors = (memoryStore.distributors || []).map((d) => {
        if (agentUserIds.includes(d.id)) {
          const updated = {
            ...d,
            billing_executive_id: normalizedBeId !== undefined ? normalizedBeId : d.billing_executive_id,
          };
          updatedDistIds.add(d.id);
          const distTenantId = d.tenant_id || memoryStore.activeTenantId;
          if (isFirebaseConfigured()) {
            syncTasks.push(
              saveRecordToFirestore(COLLECTIONS.DISTRIBUTORS, d.id, {
                tenant_id: distTenantId,
                billing_executive_id: updated.billing_executive_id,
              }).then((ok) => ({
                label: `Firestore distributors/${d.id}`,
                ok,
                error: ok ? undefined : `Failed to persist distributor ${d.name || d.id} to Firestore.`,
              }))
            );
          }
          syncTasks.push(
            fetch(`/api/distributors/${encodeURIComponent(d.id)}`, {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${activeToken}`,
              },
              body: JSON.stringify({
                billing_executive_id: updated.billing_executive_id,
              }),
            })
              .then(async (res) => {
                if (!res.ok) {
                  const errBody = await res.json().catch(() => null);
                  const msg =
                    errBody?.error ||
                    `Failed to reassign distributor ${d.name || d.id} (HTTP ${res.status}).`;
                  console.warn('[DB SYNC] Failed to sync reassigned BE for distributor:', d.id, msg);
                  return { label: `API distributors/${d.id}`, ok: false, error: msg };
                }
                return { label: `API distributors/${d.id}`, ok: true };
              })
              .catch((err) => {
                console.warn('[DB SYNC] Failed to sync reassigned BE for distributor:', d.id, err);
                return {
                  label: `API distributors/${d.id}`,
                  ok: false,
                  error:
                    err instanceof Error
                      ? err.message
                      : `Network error reassigning distributor ${d.name || d.id}.`,
                };
              })
          );
          return updated;
        }
        return d;
      });

      // 3. Sync linked User <-> DistributorInstitution records, non-cancelled orders, and dispatchAllocations (audit fields untouched)
      if (normalizedBeId !== undefined) {
        syncTasks.push(
          ...syncDeskOwnershipForParties(agentUserIds, normalizedBeId, {
            syncUsers: true,
            syncDistributors: true,
            persistUserIds: updatedUserIds,
            persistDistIds: updatedDistIds,
          })
        );
      }

      persist();

      if (syncTasks.length > 0) {
        const results = await Promise.allSettled(syncTasks);
        const failures: string[] = [];
        for (const r of results) {
          if (r.status === 'rejected') {
            failures.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
          } else if (!r.value.ok) {
            failures.push(r.value.error || `Persistence failed: ${r.value.label}`);
          }
        }
        if (failures.length > 0) {
          memoryStore.users = previousUsers;
          memoryStore.distributors = previousDistributors;
          memoryStore.orders = previousOrders;
          memoryStore.dispatchAllocations = previousAllocations;
          persist();
          return {
            success: false,
            error: failures[0],
          };
        }
      }

      return { success: true };
    },

    // Stage 2: Billing Executive Pre-PO Order Verification (Strictly one-time Pre-PO, Read-Only Master PTR, Mandatory Reason on Amendments)
    verifyAndApproveOrderByBilling: async (
      orderId: string,
      approverUserId?: string,
      approvalReason?: string,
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
      }>,
      orderInvoicingType?: OrderInvoicingType
    ): Promise<{ success: boolean; error?: string; order?: Order }> => {
      const effectiveApproverId = approverUserId || memoryStore.currentUserId;
      if (!effectiveApproverId) {
        return { success: false, error: 'Authentication required: Please sign in before verifying an order.' };
      }
      const order = memoryStore.orders.find((o) => o.id === orderId);
      if (!order) {
        return { success: false, error: 'Order not found.' };
      }
      if (!resolveOrderPrePoEditable(order.status)) {
        const msg = `Order #${order.order_number} (${order.status}) has already passed Pre-PO verification and is permanently locked against Billing Executive line-item/quantity edits.`;
        console.warn(`[STAGE 2 LOCK] ${msg}`);
        return { success: false, error: msg };
      }

      const now = new Date().toISOString();
      const approver = memoryStore.users.find((u) => u.id === effectiveApproverId);
      const approverName = approver?.name || 'Billing Executive';
      const cleanReason = String(approvalReason || order.be_approval_reason || '').trim();

      // Default or passed order invoicing type (Unregistered Cash or Registered GST)
      const finalInvoicingType: OrderInvoicingType =
        orderInvoicingType || order.order_invoicing_type || 'REGISTERED_GST';

      const originalItems: OrderItemSnapshot[] =
        Array.isArray(order.original_items) && order.original_items.length > 0
          ? order.original_items
          : (order.lines || []).map((l) => ({
              line_id: l.id,
              sku_id: l.sku_id,
              sku_name: l.sku_name,
              quantity: Number(l.ordered_qty ?? l.quantity) || 0,
              unit_price: resolveMasterInclusivePtr(l, memoryStore.skus),
              total: Number(l.total) || 0,
              company_id: l.company_id || order.company_id,
            }));

      let hasAmendments = false;
      const amendedAuditList: {
        skuName: string;
        originalQty: number;
        verifiedQty: number;
        action: 'MODIFIED' | 'ADDED' | 'REMOVED';
      }[] = [];
      const beAmendedItems: OrderAmendmentItem[] = [];

      let draftLines: OrderLine[];

      if (amendedLines !== undefined) {
        const survivingInputs = amendedLines.filter((item) => Number(item.verified_quantity) > 0);
        // Guard against saving an empty 0-item order
        if (survivingInputs.length === 0) {
          const msg = `Amendment blocked for order ${order.order_number}: At least 1 SKU line item is required.`;
          console.warn(`[GOVERNANCE] ${msg}`);
          return { success: false, error: msg };
        }

        const existingBySku = new Map<string, OrderLine>();
        (order.lines || []).forEach((l) => {
          if (!existingBySku.has(l.sku_id)) {
            existingBySku.set(l.sku_id, l);
          }
        });

        draftLines = survivingInputs.map((item, idx) => {
          const existingLine = existingBySku.get(item.sku_id);
          const skuObj = (memoryStore.skus || []).find((s) => s.id === item.sku_id);
          const verifiedQty = Math.max(1, Math.round(Number(item.verified_quantity) || 1));

          if (existingLine) {
            const masterPtr = resolveMasterInclusivePtr(existingLine, memoryStore.skus || []);
            const origQty = Number(existingLine.ordered_qty ?? existingLine.quantity) || 0;
            const isAmended = verifiedQty !== origQty;
            if (isAmended) {
              hasAmendments = true;
              amendedAuditList.push({
                skuName: existingLine.sku_name,
                originalQty: origQty,
                verifiedQty,
                action: 'MODIFIED',
              });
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

          // Newly added SKU by Billing Executive — rate strictly locked to Admin SKU Master PTR
          hasAmendments = true;
          const compId = item.company_id || skuObj?.company_id || order.company_id;
          const compObj = (memoryStore.companies || []).find((c) => c.id === compId);
          const masterPtr = resolveMasterInclusivePtr(
            { sku_id: item.sku_id, unit_price: Number(item.unit_price ?? 0) },
            memoryStore.skus || []
          );
          const landingPrice = Number(skuObj?.landing_price ?? item.landing_price ?? 0);
          const taxRate = Number(skuObj?.tax_rate ?? item.tax_rate ?? 0);
          const skuName = skuObj?.name || item.sku_name || item.sku_id;
          const originalQty = Number(item.quantity ?? verifiedQty);

          amendedAuditList.push({
            skuName,
            originalQty: 0,
            verifiedQty,
            action: 'ADDED',
          });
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

          const claimEval = evaluateLineExpectedClaim(skuObj, verifiedQty, masterPtr);
          return {
            id: `line_${order.id}_${item.sku_id}_${Date.now()}_${idx}`,
            tenant_id: order.tenant_id,
            order_id: order.id,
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
            is_below_cost: claimEval.isBelowCost,
            expected_claim_total: claimEval.totalClaim,
            tax_rate: taxRate,
            gst_percent: taxRate,
            is_tax_inclusive: true,
            company_id: compId,
            company_name: item.company_name || compObj?.name,
          };
        });

        const survivingSkuIds = new Set(draftLines.map((l) => l.sku_id));
        (order.lines || []).forEach((origLine) => {
          if (!survivingSkuIds.has(origLine.sku_id)) {
            hasAmendments = true;
            const origQty = Number(origLine.ordered_qty ?? origLine.quantity) || 0;
            amendedAuditList.push({
              skuName: origLine.sku_name,
              originalQty: origQty,
              verifiedQty: 0,
              action: 'REMOVED',
            });
            beAmendedItems.push({
              sku_id: origLine.sku_id,
              sku_name: origLine.sku_name,
              action: 'REMOVED',
              original_qty: origQty,
              verified_qty: 0,
              unit_price: resolveMasterInclusivePtr(origLine, memoryStore.skus || []),
              amended_by: approverName,
              amended_at: now,
              amendment_reason: cleanReason,
            });
          }
        });
      } else {
        draftLines = (order.lines || []).map((line) => {
          const masterPtr = resolveMasterInclusivePtr(line, memoryStore.skus || []);
          const origQty = Number(line.ordered_qty ?? line.quantity) || 0;
          const verifiedQty = line.verified_quantity ?? origQty;
          const isAmended = verifiedQty !== origQty;
          if (isAmended) {
            hasAmendments = true;
            amendedAuditList.push({
              skuName: line.sku_name,
              originalQty: origQty,
              verifiedQty,
              action: 'MODIFIED',
            });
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

      if (hasAmendments && !cleanReason) {
        return {
          success: false,
          error: 'Please enter a mandatory Amendment Reason because SKU items or quantities were modified.',
        };
      }

      // Business Rule: PTR (unit_price) is ALWAYS GST-inclusive; back-calculate itemized SKU GST without adding forward tax.
      // Total payable remains 100% identical for REGISTERED_GST and UNREGISTERED_CASH.
      const inclusiveSummary = recalculateOrderInclusiveTax(draftLines, memoryStore.skus, {
        useVerifiedQty: true,
      });
      const updatedLines = inclusiveSummary.lines;
      const newTaxAmount = inclusiveSummary.taxAmount;
      const newTotalWithGst = inclusiveSummary.totalAmount;
      const updatedCompanyIds = Array.from(
        new Set(updatedLines.map((l) => l.company_id).filter((id): id is string => Boolean(id)))
      );

      const updatedOrder: Order = {
        ...order,
        status: 'VERIFIED',
        order_invoicing_type: finalInvoicingType,
        lines: updatedLines,
        ...(Array.isArray((order as any).items) ? { items: updatedLines } : {}),
        original_items: originalItems,
        be_amended_items: beAmendedItems.length > 0 ? beAmendedItems : order.be_amended_items,
        company_ids: updatedCompanyIds.length > 0 ? updatedCompanyIds : order.company_ids,
        has_below_cost_lines: updatedLines.some(
          (l) => Boolean(l.is_below_cost) || Number(l.unit_price) < Number(l.landing_price)
        ),
        total_amount: newTotalWithGst,
        total_payable: newTotalWithGst,
        tax_amount: newTaxAmount,
        gst_amount: newTaxAmount,
        taxable_subtotal: inclusiveSummary.taxableSubtotal,
        gross_subtotal: inclusiveSummary.taxableSubtotal,
        is_tax_inclusive: true,
        original_total_amount: order.original_total_amount || order.total_amount,
        verified_by_user_id: effectiveApproverId,
        verified_at: now,
        be_approval_reason: cleanReason || null,
        is_locked: true, // Immutably lock order from CA edits/deletions and further BE line edits
      };

      const prevOrdersSnapshot = memoryStore.orders;
      const prevPartyLedgerSnapshot = memoryStore.partyLedger;
      const prevNotifsSnapshot = memoryStore.workflowNotifications;

      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      if (!activeToken) {
        return { success: false, error: 'Authentication required. Please sign in again.' };
      }

      memoryStore.orders = memoryStore.orders.map((o) => (o.id === orderId ? updatedOrder : o));
      persist();

      // Await authoritative server-side verification before committing credit/notifications
      let serverOrder: Order = updatedOrder;
      try {
        const resp = await fetch(`/api/orders/${orderId}/verify`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${activeToken}`,
          },
          body: JSON.stringify({
            order_invoicing_type: finalInvoicingType,
            approvalReason: cleanReason || null,
            amendedLines,
          }),
        });
        const data = await resp.json().catch(() => null);
        if (!resp.ok || data?.success === false) {
          memoryStore.orders = prevOrdersSnapshot;
          memoryStore.partyLedger = prevPartyLedgerSnapshot;
          memoryStore.workflowNotifications = prevNotifsSnapshot;
          if (resp.status === 409 && data?.liveOrder) {
            memoryStore.orders = memoryStore.orders.map((o) =>
              o.id === orderId ? data.liveOrder : o
            );
          }
          persist();
          return {
            success: false,
            error: data?.error || `Order verification failed on server (HTTP ${resp.status}).`,
          };
        }
        if (data?.order) {
          serverOrder = data.order as Order;
          memoryStore.orders = memoryStore.orders.map((o) => (o.id === orderId ? serverOrder : o));
        }
      } catch (err) {
        memoryStore.orders = prevOrdersSnapshot;
        memoryStore.partyLedger = prevPartyLedgerSnapshot;
        memoryStore.workflowNotifications = prevNotifsSnapshot;
        persist();
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Network error verifying order on server.',
        };
      }

      // Adjust live utilized credit if BE partially amended order total
      const totalDelta = Math.round((Number(serverOrder.total_amount ?? newTotalWithGst) - Number(order.total_amount || 0)) * 100) / 100;
      const syncedParty = syncPartyCreditAndWriteLedger({
        tenantId: serverOrder.tenant_id,
        partyId: serverOrder.retailer_id,
        partyName: serverOrder.retailer_name_raw,
        entryType: totalDelta !== 0 ? 'ORDER_AMEND_ADJUSTMENT' : undefined,
        order: serverOrder,
        debitAmount: totalDelta > 0 ? totalDelta : 0,
        creditAmount: totalDelta < 0 ? Math.abs(totalDelta) : 0,
        notes:
          totalDelta !== 0
            ? `BE Approval amended #${order.order_number} from ₹${Number(order.total_amount).toLocaleString('en-IN')} to ₹${Number(serverOrder.total_amount ?? newTotalWithGst).toLocaleString('en-IN')}`
            : undefined,
        actorUserId: effectiveApproverId,
        actorName: approverName,
      });

      if (syncedParty) {
        serverOrder.credit_limit_exceeded = syncedParty.is_credit_blocked;
        serverOrder.exposure_variance = syncedParty.fund_shortage;
        serverOrder.approved_credit_limit_snapshot = syncedParty.credit_limit;
        memoryStore.orders = memoryStore.orders.map((o) => (o.id === orderId ? serverOrder : o));
      }
      publishAccountSummaryForUserIds(
        [serverOrder.created_by_user_id, serverOrder.commission_agent_id],
        serverOrder.tenant_id,
        now
      );

      // 1. Parallel alert for Dispatcher and Warehouse
      const comp = memoryStore.companies.find((c) => c.id === order.company_id);
      const compName = comp?.name || 'Principal Company';
      const retName = order.retailer_name_raw || 'Retail Outlet';

      const parallelAlert: WorkflowNotification = {
        id: `notif_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        timestamp: now,
        created_at: now,
        tenant_id: order.tenant_id,
        title: `Order Verified by ${approverName}`,
        message: `Order #${order.order_number} (${retName}, ₹${newTotalWithGst.toLocaleString('en-IN')}) verified as ${finalInvoicingType === 'REGISTERED_GST' ? 'Registered GST' : 'Unregistered Cash'} & locked. Available in DP dispatch bucket.`,
        type: 'VERIFIED_PARALLEL_ALERT',
        target_roles: ['ORDER_PUNCHER', 'DISPATCHER', 'ADMIN', 'BILLING'],
        order_id: order.id,
        order_number: order.order_number,
        retailer_name: retName,
        company_name: compName,
        is_read: false,
      };

      const emittedNotifs: WorkflowNotification[] = [parallelAlert];

      // 2. If lines were amended (Added, Removed, or Qty Changed), trigger explicit push notification to raiser
      if (hasAmendments && amendedAuditList.length > 0) {
        const itemsText = amendedAuditList
          .map((item) => {
            if (item.action === 'ADDED') return `${item.skuName} added (${item.verifiedQty} units)`;
            if (item.action === 'REMOVED') return `${item.skuName} removed (was ${item.originalQty} units)`;
            return `${item.skuName} adjusted from ${item.originalQty} → ${item.verifiedQty} units`;
          })
          .join(', ');

        const amendAlert: WorkflowNotification = {
          id: `notif_amend_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          timestamp: now,
          created_at: now,
          tenant_id: order.tenant_id,
          title: `Order ${order.order_number} Amended & Approved`,
          message: `Order #${order.order_number} for ${retName} has been amended. ${itemsText}. Reason: ${cleanReason}. Updated Total: ₹${newTotalWithGst.toLocaleString('en-IN')}.`,
          type: 'ORDER_AMENDED_PARTIAL_APPROVAL',
          target_roles: ['COMMISSION_AGENT', 'SALES_EXECUTIVE', 'DISTRIBUTOR', 'ADMIN', 'SUB_ADMIN'],
          target_user_id: order.commission_agent_id || order.created_by_user_id,
          related_entity_id: order.id,
          related_entity_type: 'ORDER',
          order_id: order.id,
          order_number: order.order_number,
          retailer_name: retName,
          is_read: false,
          metadata: {
            amended_lines: beAmendedItems,
            reason: cleanReason,
            new_total: newTotalWithGst,
            original_total: updatedOrder.original_total_amount || order.total_amount,
          },
        };
        emittedNotifs.unshift(amendAlert);
      }

      memoryStore.workflowNotifications = [...emittedNotifs, ...(memoryStore.workflowNotifications || [])];
      saveWorkflowNotificationsToFirestore(emittedNotifs);

      persist();
      return { success: true, order: serverOrder };
    },

    // Maker-Checker Dispatcher Typo Correction Requests (INWARD / DISPATCH)
    submitStockCorrectionRequest: async (params: {
      correctionType: StockCorrectionType;
      dispatchPointId: string;
      skuId: string;
      skuName?: string;
      originalQty: number;
      correctedQty: number;
      reason: string;
      referenceDocId: string;
      referenceDocNumber?: string | null;
      originalLedgerEntryId?: string | null;
      orderId?: string | null;
      orderNumber?: string | null;
      inwardReceiptId?: string | null;
      proofImageUrl?: string | null;
    }): Promise<{ success: boolean; error?: string; request?: StockCorrectionRequest }> => {
      const cleanReason = String(params.reason || '').trim();
      if (!cleanReason) {
        return { success: false, error: 'A mandatory reason is required to request a quantity correction.' };
      }
      const origQty = Math.max(0, Number(params.originalQty) || 0);
      const corrQty = Math.max(0, Number(params.correctedQty) || 0);
      if (corrQty === origQty) {
        return { success: false, error: 'Corrected quantity is identical to original posted quantity.' };
      }

      if (params.correctionType === 'INWARD') {
        const inwardGuard = validateDownwardInwardCorrection({
          dispatchPointId: params.dispatchPointId,
          skuId: params.skuId,
          originalInwardQty: origQty,
          correctedInwardQty: corrQty,
          stockLedger: memoryStore.stockLedger || [],
        });
        if (!inwardGuard.allowed) {
          return { success: false, error: inwardGuard.reason };
        }
      } else {
        const targetOrder = params.orderId
          ? memoryStore.orders.find((o) => o.id === params.orderId)
          : undefined;
        const invGuard = validateDispatchCorrectionAgainstInvoice({
          order: targetOrder,
          invoices: memoryStore.invoices || [],
        });
        if (!invGuard.allowed) {
          return { success: false, error: invGuard.reason };
        }
      }

      const now = new Date().toISOString();
      const actorId = memoryStore.currentUserId;
      if (!actorId) {
        return { success: false, error: 'Authentication required: Please sign in before requesting a stock correction.' };
      }
      const actorUser = (memoryStore.users || []).find(
        (u) => u.id === actorId || u.firestore_doc_id === actorId
      );
      const dpObj = (memoryStore.dispatchPoints || []).find((dp) => dp.id === params.dispatchPointId);
      const skuObj = (memoryStore.skus || []).find((s) => s.id === params.skuId);
      const reqId = `scr_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

      const requestObj = normalizeStockCorrectionRequest(reqId, {
        id: reqId,
        tenant_id: memoryStore.activeTenantId,
        dispatch_point_id: params.dispatchPointId,
        dispatch_point_name: dpObj?.name || null,
        correction_type: params.correctionType,
        reference_doc_id: params.referenceDocId,
        reference_doc_number: params.referenceDocNumber || params.orderNumber || null,
        original_ledger_entry_id: params.originalLedgerEntryId || null,
        order_id: params.orderId || null,
        order_number: params.orderNumber || null,
        inward_receipt_id: params.inwardReceiptId || null,
        sku_id: params.skuId,
        sku_name: params.skuName || skuObj?.name || params.skuId,
        original_qty: origQty,
        corrected_qty: corrQty,
        delta_qty: corrQty - origQty,
        reason: cleanReason,
        proof_image_url: params.proofImageUrl || null,
        status: 'PENDING_ADMIN_APPROVAL',
        requested_by_user_id: actorId,
        requested_by_name: actorUser?.name || memoryStore.activeRole,
        requested_by_role: actorUser?.role || memoryStore.activeRole,
        requested_at: now,
        created_at: now,
        updated_at: now,
      });

      memoryStore.stockCorrectionRequests = [
        requestObj,
        ...(memoryStore.stockCorrectionRequests || []),
      ];

      const notif: WorkflowNotification = {
        id: `notif_scr_pending_${reqId}`,
        timestamp: now,
        created_at: now,
        tenant_id: requestObj.tenant_id,
        title: `Typo Correction Approval Needed — ${requestObj.sku_name}`,
        message: `${requestObj.requested_by_name} requested ${requestObj.correction_type} correction (${origQty} → ${corrQty}) on ${requestObj.reference_doc_number || requestObj.reference_doc_id}. Reason: ${cleanReason}.`,
        type: 'STOCK_CORRECTION_PENDING',
        target_roles: ['ADMIN', 'SUB_ADMIN'],
        related_entity_id: reqId,
        related_entity_type: 'STOCK_CORRECTION_REQUEST',
        order_id: requestObj.order_id || undefined,
        order_number: requestObj.order_number || undefined,
        dispatch_point_id: requestObj.dispatch_point_id,
        dispatch_point_name: requestObj.dispatch_point_name || undefined,
        is_read: false,
      };
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];

      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.STOCK_CORRECTION_REQUESTS, reqId, requestObj);
        saveWorkflowNotificationsToFirestore([notif]);
      }

      if (memoryStore.authToken && typeof window !== 'undefined') {
        fetch('/api/stock-correction-requests', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${memoryStore.authToken}`,
          },
          body: JSON.stringify({ request: requestObj }),
        }).catch((err) => console.warn('[DB SYNC] Background /api/stock-correction-requests create note:', err));
      }

      return { success: true, request: requestObj };
    },

    approveStockCorrectionRequest: async (
      requestId: string
    ): Promise<{ success: boolean; error?: string }> => {
      if (!canApproveCreditNoteDiscount(memoryStore.activeRole)) {
        return {
          success: false,
          error: `Permission denied: ${memoryStore.activeRole} cannot approve Dispatcher typo corrections. Only ADMIN or SUB_ADMIN may approve.`,
        };
      }

      const targetReq = (memoryStore.stockCorrectionRequests || []).find((r) => r.id === requestId);
      if (!targetReq) {
        return { success: false, error: 'Stock correction request not found.' };
      }
      if (targetReq.status !== 'PENDING_ADMIN_APPROVAL') {
        return { success: false, error: `Request is already ${targetReq.status}.` };
      }

      const deltaQty = targetReq.corrected_qty - targetReq.original_qty;
      if (targetReq.correction_type === 'INWARD') {
        const guard = validateDownwardInwardCorrection({
          dispatchPointId: targetReq.dispatch_point_id,
          skuId: targetReq.sku_id,
          originalInwardQty: targetReq.original_qty,
          correctedInwardQty: targetReq.corrected_qty,
          stockLedger: memoryStore.stockLedger || [],
        });
        if (!guard.allowed) {
          return { success: false, error: guard.reason };
        }
      }

      const targetOrder =
        targetReq.correction_type === 'DISPATCH' && targetReq.order_id
          ? memoryStore.orders.find((o) => o.id === targetReq.order_id)
          : undefined;
      if (targetReq.correction_type === 'DISPATCH') {
        const invGuard = validateDispatchCorrectionAgainstInvoice({
          order: targetOrder,
          invoices: memoryStore.invoices || [],
        });
        if (!invGuard.allowed) {
          return { success: false, error: invGuard.reason };
        }
      }

      const now = new Date().toISOString();
      const reviewerId = memoryStore.currentUserId || 'usr_admin_approver';
      const reviewerUser = (memoryStore.users || []).find(
        (u) => u.id === reviewerId || u.firestore_doc_id === reviewerId
      );
      const reviewerName = reviewerUser?.name || memoryStore.activeRole;

      // 1. Append immutable signed delta entry to stock_ledger
      const signedStockDelta = targetReq.correction_type === 'INWARD' ? deltaQty : -deltaQty;
      const skuObj = (memoryStore.skus || []).find((s) => s.id === targetReq.sku_id);
      const correctionLedgerEntry: StockLedgerEntry = {
        id: `stk_corr_${targetReq.id}`,
        tenant_id: targetReq.tenant_id,
        dispatch_point_id: targetReq.dispatch_point_id,
        company_id: skuObj?.company_id || targetOrder?.company_id || undefined,
        sku_id: targetReq.sku_id,
        entry_type: targetReq.correction_type === 'INWARD' ? 'INWARD_CORRECTION' : 'DISPATCH_CORRECTION',
        quantity: Math.abs(deltaQty),
        delta_quantity: signedStockDelta,
        expected_quantity: targetReq.original_qty,
        variance_quantity: deltaQty,
        reference_doc_type: 'STOCK_CORRECTION',
        reference_doc_id: targetReq.reference_doc_number || targetReq.reference_doc_id,
        linked_order_id: targetReq.order_id || undefined,
        correction_request_id: targetReq.id,
        original_entry_id: targetReq.original_ledger_entry_id || null,
        timestamp: now,
        performed_by_user_id: reviewerId,
        dispatcher_name: reviewerName,
        notes: `${targetReq.correction_type} typo correction approved by ${reviewerName}: ${targetReq.original_qty} → ${targetReq.corrected_qty} (${targetReq.reason})`,
        ack_status: 'RECEIVED',
      };
      memoryStore.stockLedger = [
        correctionLedgerEntry,
        ...(memoryStore.stockLedger || []).filter((st) => st.id !== correctionLedgerEntry.id),
      ];

      // 2. If INWARD and linked to InwardReceipt, mirror corrected count
      let updatedReceipt: InwardReceipt | undefined;
      if (targetReq.correction_type === 'INWARD' && targetReq.inward_receipt_id) {
        memoryStore.inwardReceipts = (memoryStore.inwardReceipts || []).map((rec) => {
          if (rec.id !== targetReq.inward_receipt_id) return rec;
          const nextItems = (rec.items || []).map((it) =>
            it.sku_id === targetReq.sku_id ? { ...it, received_quantity: targetReq.corrected_qty } : it
          );
          updatedReceipt = {
            ...rec,
            items: nextItems,
            total_received_quantity: nextItems.reduce((s, it) => s + (Number(it.received_quantity) || 0), 0),
            updated_at: now,
          };
          return updatedReceipt;
        });
      }

      // 3. If DISPATCH and linked to pre-invoice Order: cascade to issued_qty, final_billable_amount, dispatchAllocations, SalesRep/Party Ledger & Mobile Alerts
      let updatedOrder: Order | undefined;
      let updatedAllocation: DispatchAllocation | null = null;
      let createdRepEntry: SalesRepRemittanceEntry | undefined;
      const emittedNotifs: WorkflowNotification[] = [];

      if (targetReq.correction_type === 'DISPATCH' && targetOrder) {
        const previousTotal = Math.round(
          (Number(targetOrder.final_billable_amount ?? targetOrder.total_amount) || 0) * 100
        ) / 100;
        const nextLines: OrderLine[] = (targetOrder.lines || []).map((l) => {
          if (l.sku_id !== targetReq.sku_id) return l;
          const orderedQty = Number(l.ordered_qty ?? l.verified_quantity ?? l.quantity) || 0;
          const masterPtr = resolveMasterInclusivePtr(l, memoryStore.skus || []);
          return {
            ...l,
            ordered_qty: orderedQty,
            issued_qty: targetReq.corrected_qty,
            issued_quantity: targetReq.corrected_qty,
            unit_price: masterPtr,
            total: Math.round(targetReq.corrected_qty * masterPtr * 100) / 100,
          };
        });

        const billingSummary = computeIssuedQtyBillingSummary(
          { lines: nextLines, total_amount: targetOrder.total_amount },
          memoryStore.skus || []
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

        updatedOrder = {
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
        };
        memoryStore.orders = memoryStore.orders.map((o) => (o.id === updatedOrder!.id ? updatedOrder! : o));
        updatedAllocation = syncDispatchAllocationForOrder(updatedOrder);

        const financialDelta = Math.round((billingSummary.finalBillableAmount - previousTotal) * 100) / 100;
        const effRole = resolveEffectiveOrderSourceRole(updatedOrder, memoryStore.users, memoryStore.distributors);

        if (financialDelta !== 0 && effRole === 'SALES_EXECUTIVE' && isSalesRepOrderDispatchedForRemittance(updatedOrder)) {
          const repUserId = updatedOrder.created_by_user_id || updatedOrder.commission_agent_id;
          const repUser = repUserId
            ? (memoryStore.users || []).find((u) => u.id === repUserId || u.firestore_doc_id === repUserId)
            : undefined;
          if (repUser) {
            const dpInfo = resolveDispatchPointDetailsForOrder(
              updatedOrder,
              memoryStore.companies || [],
              memoryStore.dispatchPoints || []
            );
            const liveRep = computeSalesRepLivePendingRemittance({
              rep: repUser,
              orders: memoryStore.orders || [],
              payments: memoryStore.payments || [],
              remittanceLedger: memoryStore.salesRepRemittanceLedger || [],
              users: memoryStore.users || [],
            });
            const newPending = Math.max(0, Math.round((liveRep.pendingRemittance + financialDelta) * 100) / 100);
            createdRepEntry = {
              id: `srl_corr_${targetReq.id}`,
              tenant_id: targetReq.tenant_id,
              sales_rep_id: repUser.id,
              sales_rep_name: repUser.name,
              entry_type: 'ADMIN_ADJUSTMENT',
              order_id: updatedOrder.id,
              order_number: updatedOrder.order_number,
              dispatch_point_id: dpInfo.id,
              dispatch_point_name: dpInfo.name,
              debit_amount: financialDelta > 0 ? financialDelta : 0,
              credit_amount: financialDelta < 0 ? Math.abs(financialDelta) : 0,
              balance_after: newPending,
              notes: `Dispatch qty typo correction approved on #${updatedOrder.order_number} (${targetReq.sku_name}: ${targetReq.original_qty} → ${targetReq.corrected_qty})`,
              created_by_user_id: reviewerId,
              created_by_name: reviewerName,
              created_at: now,
            };
            memoryStore.salesRepRemittanceLedger = [
              createdRepEntry,
              ...(memoryStore.salesRepRemittanceLedger || []).filter((e) => e.id !== createdRepEntry!.id),
            ];
            syncSalesRepUserPendingRemittance(repUser.id, newPending);
          }
        } else if (financialDelta !== 0) {
          syncPartyCreditAndWriteLedger({
            tenantId: updatedOrder.tenant_id,
            partyId: updatedOrder.retailer_id,
            partyName: updatedOrder.retailer_name_raw,
            entryType: 'ORDER_AMEND_ADJUSTMENT',
            ledgerId: `pl_corr_${targetReq.id}`,
            order: updatedOrder,
            debitAmount: financialDelta > 0 ? financialDelta : 0,
            creditAmount: financialDelta < 0 ? Math.abs(financialDelta) : 0,
            notes: `Dispatch qty typo correction approved on #${updatedOrder.order_number} (${targetReq.sku_name}: ${targetReq.original_qty} → ${targetReq.corrected_qty})`,
            actorUserId: reviewerId,
            actorName: reviewerName,
          });
        }

        emittedNotifs.push({
          id: `notif_ord_issued_upd_${targetReq.id}`,
          timestamp: now,
          created_at: now,
          tenant_id: targetReq.tenant_id,
          title: `Issued Qty Updated — #${updatedOrder.order_number}`,
          message: `${reviewerName} approved dispatch quantity correction on #${updatedOrder.order_number}: ${targetReq.sku_name} updated (${targetReq.original_qty} → ${targetReq.corrected_qty}). Updated Order Total: ₹${billingSummary.finalBillableAmount.toLocaleString('en-IN')}.`,
          type: 'ORDER_ISSUED_QTY_UPDATED',
          target_roles: ['COMMISSION_AGENT', 'SALES_EXECUTIVE', 'DISTRIBUTOR', 'BILLING', 'DISPATCHER', 'ADMIN', 'SUB_ADMIN'],
          target_user_id: updatedOrder.created_by_user_id || updatedOrder.commission_agent_id || undefined,
          related_entity_id: updatedOrder.id,
          related_entity_type: 'ORDER',
          order_id: updatedOrder.id,
          order_number: updatedOrder.order_number,
          retailer_name: updatedOrder.retailer_name_raw,
          is_read: false,
        });
      }

      emittedNotifs.push({
        id: `notif_scr_approved_${targetReq.id}`,
        timestamp: now,
        created_at: now,
        tenant_id: targetReq.tenant_id,
        title: `Typo Correction Approved — ${targetReq.sku_name}`,
        message: `${reviewerName} approved ${targetReq.correction_type} correction (${targetReq.original_qty} → ${targetReq.corrected_qty}) on ${targetReq.reference_doc_number || targetReq.reference_doc_id}.`,
        type: 'STOCK_CORRECTION_APPROVED',
        target_roles: ['DISPATCHER', 'ORDER_PUNCHER', 'BILLING', 'ADMIN', 'SUB_ADMIN'],
        target_user_id: targetReq.requested_by_user_id || undefined,
        related_entity_id: targetReq.id,
        related_entity_type: 'STOCK_CORRECTION_REQUEST',
        order_id: targetReq.order_id || undefined,
        order_number: targetReq.order_number || undefined,
        dispatch_point_id: targetReq.dispatch_point_id,
        is_read: false,
      });

      const approvedReq: StockCorrectionRequest = {
        ...targetReq,
        status: 'APPROVED',
        reviewed_by_user_id: reviewerId,
        reviewed_by_name: reviewerName,
        reviewed_by_role: memoryStore.activeRole,
        reviewed_at: now,
        resulting_ledger_entry_id: correctionLedgerEntry.id,
        updated_at: now,
      };
      memoryStore.stockCorrectionRequests = (memoryStore.stockCorrectionRequests || []).map((r) =>
        r.id === requestId ? approvedReq : r
      );
      memoryStore.workflowNotifications = [...emittedNotifs, ...(memoryStore.workflowNotifications || [])];

      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.STOCK_CORRECTION_REQUESTS, approvedReq.id, approvedReq);
        saveRecordToFirestore(COLLECTIONS.STOCK_LEDGER, correctionLedgerEntry.id, correctionLedgerEntry);
        if (updatedReceipt) saveRecordToFirestore(COLLECTIONS.INWARD_RECEIPTS, updatedReceipt.id, updatedReceipt);
        if (updatedOrder) saveRecordToFirestore(COLLECTIONS.ORDERS, updatedOrder.id, updatedOrder);
        if (updatedAllocation) saveRecordToFirestore(COLLECTIONS.DISPATCH_ALLOCATIONS, updatedAllocation.id, updatedAllocation);
        if (createdRepEntry) saveRecordToFirestore(COLLECTIONS.SALES_REP_REMITTANCE_LEDGER, createdRepEntry.id, createdRepEntry);
        saveWorkflowNotificationsToFirestore(emittedNotifs);
      }

      if (memoryStore.authToken && typeof window !== 'undefined') {
        try {
          const resp = await fetch(`/api/stock-correction-requests/${encodeURIComponent(requestId)}/approve`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${memoryStore.authToken}`,
            },
          });
          if (resp.status === 403 || resp.status === 400) {
            const errJson = await resp.json().catch(() => ({}));
            if (resp.status === 403) {
              return { success: false, error: errJson?.error || 'Server RBAC denied stock correction approval.' };
            }
          }
        } catch (err) {
          console.warn('[DB SYNC] Background /api/stock-correction-requests approve note:', err);
        }
      }

      return { success: true };
    },

    rejectStockCorrectionRequest: async (
      requestId: string,
      rejectionReason: string
    ): Promise<{ success: boolean; error?: string }> => {
      if (!canApproveCreditNoteDiscount(memoryStore.activeRole)) {
        return {
          success: false,
          error: `Permission denied: ${memoryStore.activeRole} cannot reject Dispatcher typo corrections.`,
        };
      }
      const cleanReason = String(rejectionReason || '').trim();
      if (!cleanReason) {
        return { success: false, error: 'Rejection reason is required.' };
      }

      const targetReq = (memoryStore.stockCorrectionRequests || []).find((r) => r.id === requestId);
      if (!targetReq) {
        return { success: false, error: 'Stock correction request not found.' };
      }
      if (targetReq.status !== 'PENDING_ADMIN_APPROVAL') {
        return { success: false, error: `Request is already ${targetReq.status}.` };
      }

      const now = new Date().toISOString();
      const reviewerId = memoryStore.currentUserId || 'usr_admin_approver';
      const reviewerUser = (memoryStore.users || []).find(
        (u) => u.id === reviewerId || u.firestore_doc_id === reviewerId
      );
      const reviewerName = reviewerUser?.name || memoryStore.activeRole;

      const rejectedReq: StockCorrectionRequest = {
        ...targetReq,
        status: 'REJECTED',
        rejection_reason: cleanReason,
        reviewed_by_user_id: reviewerId,
        reviewed_by_name: reviewerName,
        reviewed_by_role: memoryStore.activeRole,
        reviewed_at: now,
        updated_at: now,
      };
      memoryStore.stockCorrectionRequests = (memoryStore.stockCorrectionRequests || []).map((r) =>
        r.id === requestId ? rejectedReq : r
      );

      const notif: WorkflowNotification = {
        id: `notif_scr_rejected_${requestId}`,
        timestamp: now,
        created_at: now,
        tenant_id: targetReq.tenant_id,
        title: `Typo Correction Rejected — ${targetReq.sku_name}`,
        message: `${reviewerName} rejected your ${targetReq.correction_type} correction (${targetReq.original_qty} → ${targetReq.corrected_qty}). Reason: ${cleanReason}.`,
        type: 'STOCK_CORRECTION_REJECTED',
        target_roles: ['DISPATCHER', 'ADMIN', 'SUB_ADMIN'],
        target_user_id: targetReq.requested_by_user_id || undefined,
        related_entity_id: requestId,
        related_entity_type: 'STOCK_CORRECTION_REQUEST',
        order_id: targetReq.order_id || undefined,
        order_number: targetReq.order_number || undefined,
        dispatch_point_id: targetReq.dispatch_point_id,
        is_read: false,
      };
      memoryStore.workflowNotifications = [notif, ...(memoryStore.workflowNotifications || [])];

      persist();

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.STOCK_CORRECTION_REQUESTS, rejectedReq.id, rejectedReq);
        saveWorkflowNotificationsToFirestore([notif]);
      }

      if (memoryStore.authToken && typeof window !== 'undefined') {
        try {
          const resp = await fetch(`/api/stock-correction-requests/${encodeURIComponent(requestId)}/reject`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${memoryStore.authToken}`,
            },
            body: JSON.stringify({ rejection_reason: cleanReason }),
          });
          if (resp.status === 403) {
            const errJson = await resp.json().catch(() => ({}));
            return { success: false, error: errJson?.error || 'Server RBAC denied rejection.' };
          }
        } catch (err) {
          console.warn('[DB SYNC] Background /api/stock-correction-requests reject note:', err);
        }
      }

      return { success: true };
    },

    setOrderInvoicingType: (orderId: string, invoicingType: OrderInvoicingType) => {
      memoryStore.orders = memoryStore.orders.map((o) =>
        o.id === orderId ? { ...o, order_invoicing_type: invoicingType } : o
      );
      persist();

      if (isFirebaseConfigured()) {
        const fullOrder = memoryStore.orders.find((o) => o.id === orderId);
        if (fullOrder) saveRecordToFirestore(COLLECTIONS.ORDERS, orderId, fullOrder);
      }

      // Sync with server API
      fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_invoicing_type: invoicingType }),
      }).catch((err) => console.warn('[SYNC] Backend order invoicing type update note:', err));
    },

    cancelOrderByBilling: (
      orderId: string,
      cancelledByUserId?: string,
      reason: string = 'Credit limit exposure exceeded'
    ) => {
      const effectiveCancellerId = cancelledByUserId || memoryStore.currentUserId;
      if (!effectiveCancellerId) {
        console.warn('[AUTH] Cancellation rejected: No authenticated user present.');
        return;
      }
      const order = memoryStore.orders.find((o) => o.id === orderId);
      if (!order) return;

      // Governance rule: verified, invoiced, dispatched, or already cancelled orders cannot be cancelled
      const isNonCancellable =
        order.status === 'VERIFIED' ||
        order.status === 'VERIFIED_BY_BILLING' ||
        order.status === 'CONFIRMED' ||
        order.status === 'READY_FOR_DISPATCH' ||
        order.status === 'INVOICED' ||
        order.status === 'DISPATCHED' ||
        order.status === 'DELIVERED' ||
        order.status === 'PO_GENERATED' ||
        order.status === 'PUNCHED_TO_PRINCIPAL' ||
        order.status === 'CANCELLED' ||
        Boolean(order.verified_at);

      if (isNonCancellable) {
        console.warn(`[GOVERNANCE] Cancellation blocked for order ${order.order_number}: Order is already in non-cancellable state (${order.status})`);
        return;
      }

      const now = new Date().toISOString();
      const retName = order.retailer_name_raw || 'Retail Outlet';
      const canceller = memoryStore.users.find((u) => u.id === effectiveCancellerId);

      const updatedOrder: Order = {
        ...order,
        status: 'CANCELLED',
        cancelled_reason: reason,
        is_locked: true,
      };

      memoryStore.orders = memoryStore.orders.map((o) => (o.id === orderId ? updatedOrder : o));

      // Immediately release reserved order value and restore remaining credit + log reversal in Firestore party_ledger
      syncPartyCreditAndWriteLedger({
        tenantId: updatedOrder.tenant_id,
        partyId: updatedOrder.retailer_id,
        partyName: updatedOrder.retailer_name_raw,
        entryType: 'ORDER_CANCELLATION_REVERSAL',
        ledgerId: `pl_cancel_${updatedOrder.id}`,
        order: updatedOrder,
        debitAmount: 0,
        creditAmount: order.total_amount,
        notes: `BE Cancelled Order #${order.order_number}: ${reason} — reserved credit restored`,
        actorUserId: effectiveCancellerId,
        actorName: canceller?.name || 'Billing Executive',
      });

      // Push notification to Commission Agent's mobile app
      const cancelAlert: WorkflowNotification = {
        id: `notif_cancel_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        timestamp: now,
        created_at: now,
        tenant_id: order.tenant_id,
        title: `Order ${order.order_number} Cancelled`,
        message: `Order #${order.order_number} for ${retName} has been cancelled by billing due to credit limit exposure. Reason: ${reason}`,
        type: 'ORDER_CANCELLED_CREDIT_LIMIT',
        target_roles: ['COMMISSION_AGENT', 'SALES_EXECUTIVE', 'DISTRIBUTOR', 'ADMIN'],
        target_user_id: order.commission_agent_id || order.created_by_user_id,
        related_entity_id: order.id,
        related_entity_type: 'ORDER',
        order_id: order.id,
        order_number: order.order_number,
        retailer_name: retName,
        is_read: false,
        metadata: {
          cancelled_reason: reason,
        },
      };

      memoryStore.workflowNotifications = [cancelAlert, ...(memoryStore.workflowNotifications || [])];
      persist();

      fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'CANCELLED',
          cancelled_reason: reason,
          is_locked: true,
        }),
      }).catch((err) => console.warn('[DB SYNC] Failed to persist order cancellation on server:', err));

      if (isFirebaseConfigured()) {
        saveRecordToFirestore(COLLECTIONS.ORDERS, orderId, updatedOrder);
      }
    },

    deleteUser: async (userId: string): Promise<{ success: boolean; error?: string }> => {
      const actorUser = memoryStore.currentUserId
        ? memoryStore.users.find((u) => u.id === memoryStore.currentUserId)
        : undefined;
      const actorRole = actorUser?.role || memoryStore.activeRole;
      if (actorRole !== 'ADMIN') {
        const msg = `Permission denied: ${actorRole} cannot delete existing user accounts. Only Admin is authorized.`;
        console.warn('[RBAC]', msg);
        return { success: false, error: msg };
      }

      if (!userId) {
        return { success: false, error: 'Missing user ID for deletion.' };
      }

      if (memoryStore.currentUserId && userId === memoryStore.currentUserId) {
        return { success: false, error: 'You cannot delete the currently signed-in admin account.' };
      }

      const previousUsers = [...memoryStore.users];
      const previousDps = [...memoryStore.dispatchPoints];
      const targetUser = previousUsers.find(
        (u) => u.id === userId || u.firestore_doc_id === userId
      );

      // Optimistically remove matching user record(s) locally
      memoryStore.users = previousUsers.filter(
        (u) =>
          u.id !== userId &&
          (!targetUser?.firestore_doc_id || u.firestore_doc_id !== targetUser.firestore_doc_id)
      );

      let changedDispatchPoints: DispatchPoint[] = [];
      if (targetUser && (targetUser.role === 'DISPATCHER' || targetUser.dispatch_point_id)) {
        const dpSync = syncDispatchPointsForUsers(
          memoryStore.dispatchPoints,
          memoryStore.users,
          [targetUser.dispatch_point_id]
        );
        memoryStore.dispatchPoints = dpSync.updatedDispatchPoints;
        changedDispatchPoints = dpSync.changedDispatchPoints;
      }

      persist();

      // Persist removal to backend Express DB (which also deletes canonical doc from Firestore)
      let backendError: string | null = null;
      let rejectedByServer = false;
      const activeToken = memoryStore.authToken || getSavedSession()?.token || null;
      try {
        const resp = await fetch(`/api/users/${encodeURIComponent(userId)}`, {
          method: 'DELETE',
          headers: {
            ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
          },
        });
        if (!resp.ok) {
          const payload = await resp.json().catch(() => ({}));
          backendError = payload.error || `Backend responded with status ${resp.status}`;
          if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
            rejectedByServer = true;
          }
        }
      } catch (err) {
        console.warn('[DB SYNC] Backend user delete network error:', err);
      }

      // Never bypass server authorization or validation via direct Firestore delete
      if (rejectedByServer) {
        memoryStore.users = previousUsers;
        memoryStore.dispatchPoints = previousDps;
        persist();
        return { success: false, error: backendError || 'Permission denied.' };
      }

      // Also ensure removal directly from Client Cloud Firestore SDK using canonical firestore_doc_id & userId
      if (isFirebaseConfigured()) {
        const fsRes = await deleteUserFromFirestore(userId, targetUser?.firestore_doc_id);
        if (!fsRes.success) {
          memoryStore.users = previousUsers;
          memoryStore.dispatchPoints = previousDps;
          persist();
          return {
            success: false,
            error: fsRes.error || backendError || 'Failed to remove user from Cloud Firestore.',
          };
        }
        changedDispatchPoints.forEach((dp) => {
          saveRecordToFirestore(COLLECTIONS.DISPATCH_POINTS, dp.id, dp);
        });
      } else if (backendError) {
        memoryStore.users = previousUsers;
        memoryStore.dispatchPoints = previousDps;
        persist();
        return { success: false, error: backendError };
      }

      return { success: true };
    },

    deduplicateAndSyncCfsMarginLedger: async (): Promise<{
      success: boolean;
      deletedCount: number;
      upsertedCount: number;
      updatedUsersCount: number;
      error?: string;
    }> => {
      const tenantId = memoryStore.activeTenantId;
      const tenantSettings = memoryStore.tenantSettings?.[tenantId] || null;
      const defaultLimit = tenantSettings?.credit_limit_default ?? DEFAULT_PARTY_CREDIT_LIMIT;

      if (isFirebaseConfigured()) {
        const res = await deduplicateAndSyncCfsMarginLedgerInFirestore({
          tenantId,
          users: memoryStore.users,
          distributors: memoryStore.distributors,
          companies: memoryStore.companies,
          orders: memoryStore.orders,
          invoices: memoryStore.invoices,
          payments: memoryStore.payments,
          salesRepRemittanceLedger: memoryStore.salesRepRemittanceLedger,
          tenantSettings,
          defaultCreditLimit: defaultLimit,
        });
        if (!res.success) {
          return {
            success: false,
            deletedCount: 0,
            upsertedCount: 0,
            updatedUsersCount: 0,
            error: res.error || 'Failed to deduplicate and sync CFS margin ledger in Firestore.',
          };
        }
        if (res.deduplicatedEntries) {
          const otherTenantEntries = (memoryStore.cfsMarginLedger || []).filter(
            (e) => e.tenant_id && e.tenant_id !== tenantId
          );
          memoryStore.cfsMarginLedger = deduplicateCfsMarginLedger([
            ...res.deduplicatedEntries,
            ...otherTenantEntries,
          ]);
        }
        if (res.updatedUsers) {
          memoryStore.users = res.updatedUsers;
        }
        persist();
        return {
          success: true,
          deletedCount: res.deletedDocIds.length,
          upsertedCount: res.upsertedCount,
          updatedUsersCount: res.updatedUsersCount,
        };
      }

      const reconciled = reconcileAndDeduplicateCfsMarginLedger({
        entries: (memoryStore.cfsMarginLedger || []).filter((e) => e.tenant_id === tenantId),
        invoices: (memoryStore.invoices || []).filter((i) => i.tenant_id === tenantId),
        orders: (memoryStore.orders || []).filter((o) => o.tenant_id === tenantId),
        users: (memoryStore.users || []).filter((u) => u.tenant_id === tenantId),
        distributors: (memoryStore.distributors || []).filter((d) => d.tenant_id === tenantId),
        companies: (memoryStore.companies || []).filter((c) => c.tenant_id === tenantId),
      });
      const otherTenantEntries = (memoryStore.cfsMarginLedger || []).filter(
        (e) => e.tenant_id && e.tenant_id !== tenantId
      );
      memoryStore.cfsMarginLedger = deduplicateCfsMarginLedger([
        ...reconciled.deduplicatedEntries,
        ...otherTenantEntries,
      ]);

      const cfsIds = (memoryStore.users || [])
        .filter((u) => u.tenant_id === tenantId && u.role === 'COMMISSION_AGENT')
        .map((u) => u.id);
      publishAccountSummaryForUserIds(cfsIds, tenantId);
      persist();
      return {
        success: true,
        deletedCount: reconciled.docIdsToDelete.length,
        upsertedCount: reconciled.docsToUpsert.length,
        updatedUsersCount: cfsIds.length,
      };
    },

    // Reset store to clean state and re-sync from server DB
    resetStoreToDefault: () => {
      memoryStore = {
        tenants: [],
        tenantSettings: {},
        companies: [],
        dispatchPoints: [],
        skus: [],
        retailers: [],
        distributors: [],
        beats: [],
        orders: [],
        purchaseOrders: [],
        inwardReceipts: [],
        dispatchAllocations: [],
        stockTransfers: [],
        workflowNotifications: [],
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
        activeTenantId: 'tenant_ms_enterprises',
        activeRole: 'ADMIN',
        currentUserId: null,
        authToken: null,
        isMobilePreview: false,
        theme: 'dark' as AppTheme,
        language: 'en' as AppLanguage,
        firebaseStatus: isFirebaseConfigured() ? 'CONNECTED' : 'STANDBY',
        firebaseErrorMessage: null,
        isSeeding: false,
        lastSyncedAt: new Date().toISOString(),
      };
      applyThemeToDOM('dark');
      persist();
      initFirestoreIntegration(true);
    }
  };
};
