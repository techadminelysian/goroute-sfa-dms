import "dotenv/config";
import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import {
  checkRateLimit,
  recordFailedAttempt,
  recordSuccessfulAttempt,
  clearRateLimit,
  createSession,
  getSession,
  invalidateSession,
  invalidateAllUserSessions,
  hashPassword,
  verifyPassword,
  generateStrongPassword
} from "./server/authService.js";
import {
  initDatabase,
  getDatabase,
  getFirestoreMode,
  seedDatabase,
  getDbUsers,
  findDbUserByMobile,
  findDbUserByMobileLive,
  findDbUserById,
  findDbUserByIdLive,
  upsertDbUser,
  addDbUser,
  updateDbUser,
  updateDbUserPassword,
  getDbUserCredentialsLive,
  updateDbUserCompanyScope,
  batchUpdateDbUserCompanyScopes,
  deleteDbUser,
  findDbDistributorByIdLive,
  updateDbDistributor,
  getDbOrders,
  findDbOrderById,
  upsertDbOrder,
  updateDbOrder,
  transitionDbOrderForward,
  verifyAndApproveDbOrder,
  upsertDbDispatchPoint,
  updateDbDispatchPoint,
  deleteDbDispatchPoint,
  getLivePartyCreditProfileFromDb,
  getLiveSalesRepProfileFromDb,
  verifySalesRepRemittanceInDb,
  getDbCreditNoteRequests,
  createCreditNoteRequestInDb,
  approveCreditNoteRequestInDb,
  rejectCreditNoteRequestInDb,
  verifyB2BPaymentInDb,
  createB2BPaymentInDb,
  getDbStockCorrectionRequests,
  createStockCorrectionRequestInDb,
  approveStockCorrectionRequestInDb,
  rejectStockCorrectionRequestInDb,
  getDbCfsMarginLedger,
  accrueCfsMarginForInvoiceInDb,
  deduplicateAndSyncCfsMarginLedgerInDb,
  getDbMarginPayoutRequests,
  createMarginPayoutRequestInDb,
  approveMarginPayoutRequestInDb,
  rejectMarginPayoutRequestInDb,
  disburseMarginPayoutRequestInDb,
  createAtomicInvoiceInDb,
  nextSequentialDocNumber,
  isLegacyRandomDocNumber
} from "./server/dbService.js";
import { splitOrderByDispatchPoint } from "./src/utils/dispatchRouting.js";
import { findDuplicateOrders } from "./src/utils/orderIdempotency.js";
import { isMobileOnlyRole, getWebPortalBlockedMessage, getPlatformForRole, sanitizeUserForClient, isPlatformAdminUser } from "./src/utils/authClient.js";
import { isCreditTrackedUserRole, normalizeUserCreditGate, canApproveCreditNoteDiscount } from "./src/utils/creditLedger.js";
import { normalizeCfsPayoutCycle } from "./src/utils/cfsMarginLedger.js";
import {
  reconcileOrderAttribution,
  resolveOrderPrePoEditable,
  getMappedOrdersForBE,
  getMappedPartyIdsForBE,
  getMappedInvoicesForBE,
  getMappedPaymentsForBE,
  isOrderAssignedToBE
} from "./src/utils/caRoutingLogic.js";

async function startServer() {
  const app = express();
  // In Google AI Studio, container proxy routes exclusively to port 3000.
  // In Cloud Run / Firebase App Hosting deployments, Cloud Run assigns PORT (usually 8080) via process.env.PORT.
  const isAIStudio = Boolean(process.env.APPLET_ID || process.env.CONTROL_PLANE_PORT);
  const PORT = isAIStudio ? 3000 : (Number(process.env.PORT) || 8080);

  app.use(express.json());

  // Initialize and hydrate single source of truth from Cloud Firestore on startup
  await initDatabase();

  // Helper to sanitize mobile
  const sanitizeMobile = (input: string) => {
    if (!input) return "";
    let cleaned = input.replace(/[\s\-\(\)]/g, "");
    if (cleaned.startsWith("+91")) cleaned = cleaned.substring(3);
    else if (cleaned.startsWith("91") && cleaned.length === 12) cleaned = cleaned.substring(2);
    else if (cleaned.startsWith("0") && cleaned.length === 11) cleaned = cleaned.substring(1);
    return cleaned;
  };

  // Helper to strictly authenticate requests via Bearer session token
  const requireAuthenticatedActor = async (req: express.Request, res: express.Response) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
      return null;
    }
    const token = authHeader.substring(7).trim();
    if (!token) {
      res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
      return null;
    }
    const session = getSession(token);
    if (!session) {
      res.status(401).json({ success: false, error: "Session expired or invalid." });
      return null;
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      res.status(401).json({ success: false, error: "User session no longer exists." });
      return null;
    }
    return actorUser;
  };

  // Health check API
  app.get("/api/health", (_req, res) => {
    const db = getDatabase();
    res.json({
      status: "ok",
      platform: "Decode FMCG",
      version: "1.0.0",
      architecture: "Multi-Tenant SaaS (C&F, Super Stockist, TCD)",
      database: {
        status: "ONLINE",
        mode: getFirestoreMode(),
        users_count: db.users.length,
        skus_count: db.skus.length,
        orders_count: db.orders.length,
        total_records: db.metadata.totalRecords,
        last_seeded_at: db.metadata.lastSeededAt
      }
    });
  });

  // ---------------------------------------------------------------------------
  // DATABASE SEEDING & MANAGEMENT ROUTES
  // ---------------------------------------------------------------------------

  // POST /api/db/seed - Re-seed the persistent database (strictly Platform Admin only)
  app.post("/api/db/seed", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    if (!isPlatformAdminUser(actorUser)) {
      return res.status(403).json({
        success: false,
        error: "Permission denied: Database seeding is restricted strictly to the Platform Admin."
      });
    }

    const force = req.body?.force === true;
    const result = seedDatabase(force);
    console.log(`[DATABASE] Seeding executed by platform admin ${actorUser.name} (${actorUser.mobile_number}). Total records in DB: ${result.totalRecords}`);
    res.json({
      success: true,
      message: result.message,
      total_records: result.totalRecords,
      timestamp: new Date().toISOString()
    });
  });

  // GET /api/db/stats - Get document counts in database (strictly Platform Admin only)
  app.get("/api/db/stats", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    if (!isPlatformAdminUser(actorUser)) {
      return res.status(403).json({
        success: false,
        error: "Permission denied: Database stats are restricted strictly to the Platform Admin."
      });
    }

    const db = getDatabase();
    res.json({
      success: true,
      stats: {
        users: db.users.length,
        tenants: db.tenants.length,
        companies: db.companies.length,
        dispatch_points: db.dispatchPoints.length,
        inward_receipts: db.inwardReceipts.length,
        dispatch_allocations: db.dispatchAllocations.length,
        stock_transfers: db.stockTransfers.length,
        skus: db.skus.length,
        retailers: db.retailers.length,
        orders: db.orders.length,
        invoices: db.invoices.length,
        claims: db.claims.length,
        payments: db.payments.length,
        total_records: db.metadata.totalRecords,
        last_seeded_at: db.metadata.lastSeededAt
      }
    });
  });

  // GET /api/bootstrap - Tenant-scoped (and BE desk-scoped for BILLING) database state
  app.get("/api/bootstrap", async (req, res) => {
    const actorUser = await requireAuthenticatedActor(req, res);
    if (!actorUser) return;

    const tenantId = actorUser.tenant_id;
    const db = getDatabase();
    const byTenant = <T extends { tenant_id?: string | null }>(arr: T[] | undefined): T[] =>
      (arr || []).filter((item) => item && item.tenant_id === tenantId);

    const tenantUsers = byTenant(db.users).map((u) => sanitizeUserForClient(u));
    const tenantDistributors = byTenant(db.distributors);
    let scopedOrders = byTenant(db.orders);
    let scopedInvoices = byTenant(db.invoices);
    let scopedPayments = byTenant(db.payments);

    if (actorUser.role === "BILLING") {
      scopedOrders = getMappedOrdersForBE(actorUser.id, scopedOrders, tenantUsers, tenantDistributors);
      const mappedPartyIds = getMappedPartyIdsForBE(actorUser.id, scopedOrders, tenantUsers, tenantDistributors);
      scopedInvoices = getMappedInvoicesForBE(scopedInvoices, scopedOrders, mappedPartyIds);
      scopedPayments = getMappedPaymentsForBE(scopedPayments, scopedInvoices, mappedPartyIds);
    }

    const tenantSettings = db.tenantSettings?.[tenantId]
      ? { [tenantId]: db.tenantSettings[tenantId] }
      : {};

    res.json({
      success: true,
      database: {
        ...db,
        tenants: (db.tenants || []).filter((t) => t.id === tenantId),
        tenantSettings,
        companies: byTenant(db.companies),
        dispatchPoints: byTenant(db.dispatchPoints),
        skus: byTenant(db.skus),
        beats: byTenant(db.beats),
        retailers: byTenant(db.retailers),
        distributors: tenantDistributors,
        orders: scopedOrders,
        purchaseOrders: byTenant(db.purchaseOrders),
        inwardReceipts: byTenant(db.inwardReceipts),
        dispatchAllocations: byTenant(db.dispatchAllocations),
        stockTransfers: byTenant(db.stockTransfers),
        workflowNotifications: byTenant(db.workflowNotifications),
        stockLedger: byTenant(db.stockLedger),
        returnableAssetLedger: byTenant(db.returnableAssetLedger),
        stockCorrectionRequests: byTenant(db.stockCorrectionRequests),
        invoices: scopedInvoices,
        claims: byTenant(db.claims),
        payments: scopedPayments,
        partyLedger: byTenant(db.partyLedger),
        cfsMarginLedger: byTenant(db.cfsMarginLedger),
        marginPayoutRequests: byTenant(db.marginPayoutRequests),
        creditNoteRequests: byTenant(db.creditNoteRequests),
        salesRepRemittanceLedger: byTenant(db.salesRepRemittanceLedger),
        users: tenantUsers,
      },
    });
  });

  // GET /api/users - List tenant-scoped users from DB (credentials strictly stripped)
  app.get("/api/users", async (req, res) => {
    const actorUser = await requireAuthenticatedActor(req, res);
    if (!actorUser) return;

    const users = getDbUsers()
      .filter((u) => u.tenant_id === actorUser.tenant_id)
      .map((u) => {
        const creditTracked = isCreditTrackedUserRole(u.role);
        return sanitizeUserForClient({
          id: u.id,
          user_code: u.user_code || '',
          firestore_doc_id: u.firestore_doc_id,
          tenant_id: u.tenant_id,
          name: u.name,
          email: u.email,
          mobile_number: u.mobile_number,
          role: u.role,
          company_scope: Array.isArray(u.company_scope) ? u.company_scope : [],
          dispatch_point_id: u.dispatch_point_id,
          billing_executive_id: u.billing_executive_id,
          beat_id: u.beat_id,
          beat_name: u.beat_name,
          platform: u.platform,
          is_active: u.is_active,
          can_manage_tenant_settings: u.can_manage_tenant_settings === true ? true : undefined,
          can_access_onboarding: u.can_access_onboarding === true ? true : undefined,
          is_platform_admin: u.is_platform_admin === true ? true : undefined,
          credit_limit: creditTracked ? u.credit_limit : undefined,
          current_outstanding: creditTracked ? u.current_outstanding : undefined,
          credit_gate_enabled: normalizeUserCreditGate(u.role, u.credit_gate_enabled),
          distributor_id: u.distributor_id ?? null,
          monthly_sales_target: u.monthly_sales_target,
          target_month: u.target_month ?? null,
          pending_remittance: u.role === "SALES_EXECUTIVE" ? (u.pending_remittance ?? 0) : undefined
        });
      });
    res.json({ success: true, users });
  });

  // POST /api/users - Create new user in DB (strictly ADMIN only)
  app.post("/api/users", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        error: "Authentication required. Bearer token missing."
      });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({
        success: false,
        error: "Session expired or invalid."
      });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({
        success: false,
        error: "User session no longer exists."
      });
    }
    if (actorUser.role !== "ADMIN") {
      return res.status(403).json({
        success: false,
        error: "Permission denied: Only Admin users are authorized to create new user accounts."
      });
    }

    const {
      id,
      user_code,
      name,
      email,
      mobile_number,
      role,
      tenant_id,
      password,
      dispatch_point_id,
      beat_id,
      billing_executive_id,
      company_scope,
      monthly_sales_target,
      target_month,
      cfs_margin_rate_percent,
      cfs_company_margin_rates,
      cfs_payout_cycle,
    } = req.body;
    if (!name || !mobile_number || !role) {
      return res.status(400).json({
        success: false,
        error: "Name, mobile number, and role are required."
      });
    }

    const result = addDbUser({
      id: id || undefined,
      user_code: typeof user_code === "string" ? user_code.trim() : undefined,
      name,
      email: email || "",
      mobile_number,
      role,
      tenant_id: tenant_id || "tenant_ms_enterprises",
      password:
        typeof password === "string" && password.trim()
          ? password.trim()
          : generateStrongPassword(14),
      dispatch_point_id: dispatch_point_id || null,
      beat_id: beat_id || null,
      billing_executive_id: billing_executive_id || null,
      company_scope: Array.isArray(company_scope) ? company_scope : [],
      monthly_sales_target:
        monthly_sales_target !== undefined && monthly_sales_target !== null
          ? Number(monthly_sales_target)
          : undefined,
      target_month: target_month || null,
      cfs_margin_rate_percent:
        cfs_margin_rate_percent !== undefined && cfs_margin_rate_percent !== null
          ? Number(cfs_margin_rate_percent)
          : undefined,
      cfs_company_margin_rates:
        cfs_company_margin_rates && typeof cfs_company_margin_rates === "object"
          ? cfs_company_margin_rates
          : undefined,
      cfs_payout_cycle: typeof cfs_payout_cycle === "string" ? normalizeCfsPayoutCycle(cfs_payout_cycle) : undefined,
    });

    if (!result.success || !result.user) {
      return res.status(400).json({ success: false, error: result.error || "Failed to create user." });
    }

    console.log(`[DATABASE] Added new user into DB: ${result.user.name} (${result.user.user_code || result.user.mobile_number}) as ${result.user.role} with BE: ${result.user.billing_executive_id || 'none'}`);
    res.status(201).json({
      success: true,
      message: `User ${result.user.name} successfully registered in database.`,
      user: sanitizeUserForClient({
        id: result.user.id,
        user_code: result.user.user_code,
        firestore_doc_id: result.user.firestore_doc_id,
        tenant_id: result.user.tenant_id,
        name: result.user.name,
        email: result.user.email,
        mobile_number: result.user.mobile_number,
        role: result.user.role,
        company_scope: result.user.company_scope,
        dispatch_point_id: result.user.dispatch_point_id,
        billing_executive_id: result.user.billing_executive_id,
        monthly_sales_target: result.user.monthly_sales_target,
        target_month: result.user.target_month ?? null,
        pending_remittance: result.user.pending_remittance,
        cfs_margin_rate_percent: result.user.cfs_margin_rate_percent,
        cfs_company_margin_rates: result.user.cfs_company_margin_rates,
        cfs_payout_cycle: result.user.cfs_payout_cycle,
        platform: result.user.platform
      })
    });
  });

  // PATCH /api/users/:id - Update user properties (strictly ADMIN only, except scoped credit/remittance balance sync)
  app.patch("/api/users/:id", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        error: "Authentication required. Bearer token missing."
      });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({
        success: false,
        error: "Session expired or invalid."
      });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({
        success: false,
        error: "User session no longer exists."
      });
    }

    const userId = req.params.id;
    const {
      password_hash: _ph,
      salt: _salt,
      password: _pwd,
      can_manage_tenant_settings: _cmts,
      can_access_onboarding: _cao,
      is_platform_admin: _ipa,
      ...safeUpdates
    } = (req.body || {}) as Record<string, any>;

    const updateKeys = Object.keys(safeUpdates);
    const creditAndRemittanceFields = new Set([
      "pending_remittance",
      "account_summary",
      "credit_limit",
      "credit_gate_enabled",
    ]);
    const isCreditOrRemittanceOnly =
      updateKeys.length > 0 && updateKeys.every((k) => creditAndRemittanceFields.has(k));

    const delegationFields = new Set([
      "leave_status",
      "delegate_be_id",
      "leave_reason",
      "leave_until",
      "delegated_at",
      "delegated_by",
    ]);
    const isDelegationOnly =
      updateKeys.length > 0 && updateKeys.every((k) => delegationFields.has(k));

    const deskAssignmentFields = new Set([
      "billing_executive_id",
      "dispatch_point_id",
    ]);
    const isDeskAssignmentOnly =
      updateKeys.length > 0 && updateKeys.every((k) => deskAssignmentFields.has(k));

    if (isCreditOrRemittanceOnly) {
      const allowedSyncRoles = new Set(["ADMIN", "SUB_ADMIN", "ACCOUNTANT", "BILLING", "DISPATCHER"]);
      if (!allowedSyncRoles.has(actorUser.role)) {
        return res.status(403).json({
          success: false,
          error: "Permission denied: Not authorized to update user credit or remittance balances."
        });
      }
    } else if (isDelegationOnly || isDeskAssignmentOnly) {
      if (actorUser.role !== "ADMIN" && actorUser.role !== "SUB_ADMIN") {
        return res.status(403).json({
          success: false,
          error: isDelegationOnly
            ? "Permission denied: Only Admin or Sub-Admin users can manage BE leave delegation."
            : "Permission denied: Only Admin or Sub-Admin users can manage desk BE assignments."
        });
      }
    } else if (actorUser.role !== "ADMIN") {
      return res.status(403).json({
        success: false,
        error: "Permission denied: Only Admin users are authorized to edit existing user accounts."
      });
    }

    const targetUser = findDbUserById(userId) || (await findDbUserByIdLive(userId));
    if (!targetUser) {
      return res.status(404).json({ success: false, error: "User not found." });
    }
    if (targetUser.tenant_id !== actorUser.tenant_id) {
      return res.status(403).json({
        success: false,
        error: "Permission denied: Cannot modify users belonging to another tenant."
      });
    }

    try {
      const updated = await updateDbUser(userId, { ...safeUpdates, tenant_id: targetUser.tenant_id });
      if (!updated) {
        return res.status(404).json({ success: false, error: "User not found." });
      }
      res.json({ success: true, user: sanitizeUserForClient(updated) });
    } catch (err: any) {
      console.error("[API] PATCH /api/users/:id Firestore persistence error:", err);
      res.status(500).json({
        success: false,
        error: err?.message || "Failed to persist user update to Firestore."
      });
    }
  });

  // PATCH /api/distributors/:id - Update distributor institution properties (ADMIN and SUB_ADMIN within same tenant)
  app.patch("/api/distributors/:id", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        error: "Authentication required. Bearer token missing."
      });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({
        success: false,
        error: "Session expired or invalid."
      });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({
        success: false,
        error: "User session no longer exists."
      });
    }
    if (actorUser.role !== "ADMIN" && actorUser.role !== "SUB_ADMIN") {
      return res.status(403).json({
        success: false,
        error: "Permission denied: Only Admin or Sub-Admin users can update distributor records."
      });
    }

    const distributorId = req.params.id;
    const {
      id: _ignoredId,
      tenant_id: _ignoredTenantId,
      ...safeUpdates
    } = (req.body || {}) as Record<string, any>;

    const targetDistributor = await findDbDistributorByIdLive(distributorId);
    if (!targetDistributor) {
      return res.status(404).json({ success: false, error: "Distributor not found." });
    }
    if (targetDistributor.tenant_id !== actorUser.tenant_id) {
      return res.status(403).json({
        success: false,
        error: "Permission denied: Cannot modify distributors belonging to another tenant."
      });
    }

    try {
      const updated = await updateDbDistributor(distributorId, {
        ...safeUpdates,
        tenant_id: targetDistributor.tenant_id,
      });
      if (!updated) {
        return res.status(404).json({ success: false, error: "Distributor not found." });
      }
      res.json({ success: true, distributor: updated });
    } catch (err: any) {
      console.error("[API] PATCH /api/distributors/:id Firestore persistence error:", err);
      res.status(500).json({
        success: false,
        error: err?.message || "Failed to persist distributor update to Firestore."
      });
    }
  });

  // DELETE /api/users/:id - Delete user from DB and Cloud Firestore (strictly ADMIN only)
  app.delete("/api/users/:id", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        error: "Authentication required. Bearer token missing."
      });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({
        success: false,
        error: "Session expired or invalid."
      });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({
        success: false,
        error: "User session no longer exists."
      });
    }
    if (actorUser.role !== "ADMIN") {
      return res.status(403).json({
        success: false,
        error: "Permission denied: Only Admin users are authorized to delete user accounts."
      });
    }

    const userId = req.params.id;
    if (!userId) {
      return res.status(400).json({ success: false, error: "User ID is required." });
    }
    if (userId === actorUser.id) {
      return res.status(400).json({
        success: false,
        error: "You cannot delete the currently signed-in Admin account."
      });
    }

    const result = await deleteDbUser(userId);
    if (!result.success) {
      return res.status(500).json({
        success: false,
        error: result.error || "Failed to delete user from database."
      });
    }

    invalidateAllUserSessions(userId);
    console.log(`[DATABASE] Deleted user ${result.deletedUser?.name || userId} (${userId}) and revoked sessions.`);
    return res.json({
      success: true,
      message: `User ${result.deletedUser?.name || userId} deleted successfully.`
    });
  });

  // DISPATCH POINTS API ROUTES
  app.post("/api/dispatch-points", (req, res) => {
    const dp = req.body;
    if (!dp || !dp.id) {
      return res.status(400).json({ success: false, error: "Valid dispatch point object with id is required." });
    }
    const saved = upsertDbDispatchPoint(dp);
    return res.status(201).json({ success: true, dispatchPoint: saved });
  });

  app.patch("/api/dispatch-points/:id", (req, res) => {
    const updated = updateDbDispatchPoint(req.params.id, req.body || {});
    if (!updated) {
      return res.status(404).json({ success: false, error: "Dispatch point not found." });
    }
    return res.json({ success: true, dispatchPoint: updated });
  });

  app.delete("/api/dispatch-points/:id", async (req, res) => {
    const ok = await deleteDbDispatchPoint(req.params.id);
    if (!ok) {
      return res.status(500).json({ success: false, error: "Failed to delete dispatch point." });
    }
    return res.json({ success: true });
  });

  // ---------------------------------------------------------------------------
  // ORDERS API ROUTES (Syncing Client & Server with order_invoicing_type)
  // ---------------------------------------------------------------------------

  // GET /api/orders - List tenant-scoped (and BE desk-scoped for BILLING) orders from database
  app.get("/api/orders", async (req, res) => {
    const actorUser = await requireAuthenticatedActor(req, res);
    if (!actorUser) return;

    const db = getDatabase();
    let orders = getDbOrders().filter((o) => o.tenant_id === actorUser.tenant_id);
    if (actorUser.role === "BILLING") {
      const tenantUsers = (db.users || []).filter((u) => u.tenant_id === actorUser.tenant_id);
      const tenantDistributors = (db.distributors || []).filter((d) => d.tenant_id === actorUser.tenant_id);
      orders = getMappedOrdersForBE(actorUser.id, orders, tenantUsers, tenantDistributors);
    }

    const { status, billing_executive_id } = req.query;
    if (status && typeof status === "string") {
      orders = orders.filter((o) => o.status === status);
    }
    if (billing_executive_id && typeof billing_executive_id === "string") {
      orders = orders.filter((o) => o.billing_executive_id === billing_executive_id);
    }

    res.json({
      success: true,
      count: orders.length,
      orders
    });
  });

  // GET /api/orders/:id - Get single tenant-scoped order by ID
  app.get("/api/orders/:id", async (req, res) => {
    const actorUser = await requireAuthenticatedActor(req, res);
    if (!actorUser) return;

    const order = findDbOrderById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, error: "Order not found." });
    }
    if (order.tenant_id !== actorUser.tenant_id) {
      return res.status(403).json({ success: false, error: "Permission denied: Order belongs to another tenant." });
    }
    if (actorUser.role === "BILLING") {
      const db = getDatabase();
      const tenantUsers = (db.users || []).filter((u) => u.tenant_id === actorUser.tenant_id);
      const tenantDistributors = (db.distributors || []).filter((d) => d.tenant_id === actorUser.tenant_id);
      if (!isOrderAssignedToBE(order, actorUser.id, tenantUsers, tenantDistributors)) {
        return res.status(403).json({ success: false, error: "Permission denied: Order is not assigned to your billing desk." });
      }
    }
    res.json({ success: true, order });
  });

  // POST /api/orders - Create or upsert order into database (strictly scoped to caller's tenant)
  app.post("/api/orders", async (req, res) => {
    const actorUser = await requireAuthenticatedActor(req, res);
    if (!actorUser) return;

    const order = req.body;
    if (!order || !order.id) {
      return res.status(400).json({ success: false, error: "Valid order object with id is required." });
    }
    if (order.tenant_id && order.tenant_id !== actorUser.tenant_id) {
      return res.status(403).json({ success: false, error: "Permission denied: Cannot create orders in another tenant." });
    }

    const db = getDatabase();
    const resolvedOrderNumber = isLegacyRandomDocNumber(order.order_number, 'ORD')
      ? await nextSequentialDocNumber({ tenantId: actorUser.tenant_id, docType: 'ORD' })
      : String(order.order_number).trim();
    const scopedOrder = {
      ...order,
      order_number: resolvedOrderNumber,
      tenant_id: actorUser.tenant_id,
      created_by_user_id: order.created_by_user_id || actorUser.id,
    };
    const reconciledOrder = reconcileOrderAttribution(
      scopedOrder,
      (db.users || []).filter((u) => u.tenant_id === actorUser.tenant_id),
      (db.distributors || []).filter((d) => d.tenant_id === actorUser.tenant_id)
    );
    const tenantOrders = (db.orders || []).filter((o) => o.tenant_id === actorUser.tenant_id);
    const duplicateOrders = findDuplicateOrders(tenantOrders, reconciledOrder);
    if (duplicateOrders.length > 0 && !tenantOrders.some((o) => o.id === reconciledOrder.id)) {
      return res.json({
        success: true,
        duplicate: true,
        order: duplicateOrders[0],
        orders: duplicateOrders,
        splitCount: duplicateOrders.length,
      });
    }
    const splitOrders = splitOrderByDispatchPoint(
      reconciledOrder,
      (db.companies || []).filter((c) => c.tenant_id === actorUser.tenant_id),
      (db.skus || []).filter((s) => s.tenant_id === actorUser.tenant_id),
      (db.dispatchPoints || []).filter((dp) => dp.tenant_id === actorUser.tenant_id)
    );
    const savedOrders = splitOrders.map((splitOrd) => upsertDbOrder(splitOrd));
    res.json({
      success: true,
      order: savedOrders[0],
      orders: savedOrders,
      splitCount: savedOrders.length,
    });
  });

  // PATCH /api/orders/:id/verify - BE Order Verification with mandatory Bearer auth, tenant & desk checks
  app.patch("/api/orders/:id/verify", async (req, res) => {
    const actorUser = await requireAuthenticatedActor(req, res);
    if (!actorUser) return;

    if (actorUser.role !== "BILLING" && actorUser.role !== "ADMIN" && actorUser.role !== "SUB_ADMIN") {
      return res.status(403).json({
        success: false,
        error: `Access Denied: Role ${actorUser.role} cannot perform Stage 2 Billing Executive order verification.`,
      });
    }

    const orderId = req.params.id;
    const existing = findDbOrderById(orderId);
    if (!existing) {
      return res.status(404).json({ success: false, error: "Order not found." });
    }
    if (existing.tenant_id !== actorUser.tenant_id) {
      return res.status(403).json({ success: false, error: "Permission denied: Order belongs to another tenant." });
    }
    if (actorUser.role === "BILLING") {
      const db = getDatabase();
      const tenantUsers = (db.users || []).filter((u) => u.tenant_id === actorUser.tenant_id);
      const tenantDistributors = (db.distributors || []).filter((d) => d.tenant_id === actorUser.tenant_id);
      if (!isOrderAssignedToBE(existing, actorUser.id, tenantUsers, tenantDistributors)) {
        return res.status(403).json({ success: false, error: "Permission denied: Order is not assigned to your billing desk." });
      }
    }

    const { order_invoicing_type, approvalReason, amendedLines } = req.body || {};

    // Business Requirement: BE must mark type of the order ("Unregistered Cash" or "Registered GST") before approving
    if (!order_invoicing_type || (order_invoicing_type !== "UNREGISTERED_CASH" && order_invoicing_type !== "REGISTERED_GST")) {
      return res.status(400).json({
        success: false,
        error: "Billing Executive must mark 'order_invoicing_type' as either 'UNREGISTERED_CASH' or 'REGISTERED_GST' before approving this order."
      });
    }

    const result = verifyAndApproveDbOrder(orderId, {
      order_invoicing_type,
      approverUserId: actorUser.id,
      approvalReason,
      amendedLines
    });

    if (!result.success || !result.order) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error || "Failed to verify order." });
    }

    console.log(`[ORDER VERIFICATION AUDIT] Order #${result.order.order_number} verified by ${actorUser.role} (${actorUser.id}) as ${result.order.order_invoicing_type}`);

    res.json({
      success: true,
      message: `Order #${result.order.order_number} successfully verified with invoicing type: ${result.order.order_invoicing_type}`,
      order: result.order
    });
  });

  // PATCH /api/orders/:id - General update for an order (mandatory Bearer auth, tenant scope & Stage 2/3 role locks)
  app.patch("/api/orders/:id", async (req, res) => {
    const actorUser = await requireAuthenticatedActor(req, res);
    if (!actorUser) return;

    const orderId = req.params.id;
    const existing = findDbOrderById(orderId);
    if (!existing) {
      return res.status(404).json({ success: false, error: "Order not found." });
    }
    if (existing.tenant_id !== actorUser.tenant_id) {
      return res.status(403).json({ success: false, error: "Permission denied: Order belongs to another tenant." });
    }

    const { tenant_id: _ignoredTenantId, ...updates } = req.body || {};
    const touchesLineStructure =
      updates.lines !== undefined ||
      updates.items !== undefined ||
      updates.total_amount !== undefined ||
      updates.unit_price !== undefined;

    if (actorUser.role === "BILLING") {
      const db = getDatabase();
      const tenantUsers = (db.users || []).filter((u) => u.tenant_id === actorUser.tenant_id);
      const tenantDistributors = (db.distributors || []).filter((d) => d.tenant_id === actorUser.tenant_id);
      if (!isOrderAssignedToBE(existing, actorUser.id, tenantUsers, tenantDistributors)) {
        return res.status(403).json({ success: false, error: "Permission denied: Order is not assigned to your billing desk." });
      }
      if (touchesLineStructure && !resolveOrderPrePoEditable(existing.status)) {
        return res.status(403).json({
          success: false,
          error: `Billing Executive cannot modify SKU lines, quantities, or totals on Order #${existing.order_number} once it is in ${existing.status}.`,
        });
      }
    }
    if (actorUser.role === "ORDER_PUNCHER" && touchesLineStructure) {
      return res.status(403).json({
        success: false,
        error: "Order Puncher is strictly PO-Only and cannot modify SKU line items, quantities, or rates.",
      });
    }

    const transitionResult = await transitionDbOrderForward(orderId, {
      ...updates,
      tenant_id: existing.tenant_id,
    });
    if (transitionResult.conflict) {
      return res.status(409).json({
        success: false,
        conflict: true,
        liveOrder: transitionResult.liveOrder,
        error: transitionResult.error || 'Order has already moved past this stage.',
      });
    }
    if (!transitionResult.success || !transitionResult.order) {
      return res.status(404).json({ success: false, error: transitionResult.error || "Order not found." });
    }
    res.json({ success: true, order: transitionResult.order });
  });

  // ---------------------------------------------------------------------------
  // AUTHENTICATION API ROUTES (Checking from persistent DB)
  // ---------------------------------------------------------------------------

  // 1. POST /api/auth/login
  app.post("/api/auth/login", async (req, res) => {
    const { mobile_number, password } = req.body;
    const clientIp = req.ip || req.socket.remoteAddress || "unknown_ip";
    const sanitizedMobile = sanitizeMobile(mobile_number);

    // Validation
    if (!sanitizedMobile || !password) {
      return res.status(400).json({
        success: false,
        error: "Mobile number and password are required."
      });
    }

    if (!/^[6-9]\d{9}$/.test(sanitizedMobile)) {
      return res.status(400).json({
        success: false,
        error: "Invalid mobile number format. Must be a valid 10-digit mobile number."
      });
    }

    // Rate Limiting & Account Lockout Check
    const rateCheck = checkRateLimit(sanitizedMobile);
    if (rateCheck.isLocked) {
      return res.status(429).json({
        success: false,
        error: `Too many failed login attempts. Account temporarily locked for security. Please try again in ${rateCheck.remainingLockSeconds} seconds.`
      });
    }

    // Lookup user dynamically from persistent Database (with live Firestore fallback)
    const user = await findDbUserByMobileLive(sanitizedMobile);

    // Generic error to prevent mobile number enumeration
    const genericAuthError = "Invalid mobile number or password.";

    if (!user) {
      const lockStatus = recordFailedAttempt(sanitizedMobile);
      console.info(`[AUTH AUDIT] Login rejected for unregistered mobile ${sanitizedMobile} from IP ${clientIp}`);
      return res.status(401).json({
        success: false,
        error: lockStatus.isNowLocked
          ? `Account locked out for ${lockStatus.lockDurationMinutes || 30} minutes due to repeated failed attempts.`
          : genericAuthError
      });
    }

    // Check password strictly against isolated server-only credentials store (auto-migrates legacy users docs)
    const userCreds = await getDbUserCredentialsLive(user);
    let passwordMatches = false;
    if (userCreds?.password_hash && userCreds?.salt) {
      const trimmedPassword = typeof password === "string" ? password.trim() : "";
      passwordMatches =
        verifyPassword(password, userCreds.password_hash, userCreds.salt) ||
        (Boolean(trimmedPassword) &&
          trimmedPassword !== password &&
          verifyPassword(trimmedPassword, userCreds.password_hash, userCreds.salt));
    }

    if (!passwordMatches) {
      const lockStatus = recordFailedAttempt(sanitizedMobile);
      console.info(`[AUTH AUDIT] Credential mismatch for user ${user.name} (${sanitizedMobile}) from IP ${clientIp}`);
      return res.status(401).json({
        success: false,
        error: lockStatus.isNowLocked
          ? `Too many failed attempts. Account locked out for ${lockStatus.lockDurationMinutes || 30} minutes.`
          : genericAuthError
      });
    }

    // Success: Reset rate limit counter
    recordSuccessfulAttempt(sanitizedMobile);

    // Enforce RBAC: Block mobile-only roles from accessing the Web Portal
    const clientPlatform = String(req.body?.client_platform || req.headers["x-client-platform"] || "WEB").toUpperCase();
    if (clientPlatform !== "MOBILE_APP" && isMobileOnlyRole(user.role)) {
      console.warn(`[AUTH AUDIT] Blocked Web Portal login attempt for mobile-only role ${user.role} (${user.name}, +91-${sanitizedMobile}) from IP ${clientIp}`);
      return res.status(403).json({
        success: false,
        code: "WEB_PORTAL_ACCESS_DENIED",
        error: getWebPortalBlockedMessage(user.role)
      });
    }

    // Establish secure session with user role attached
    const session = createSession(user);

    // Safe user object (omit password_hash and salt; strictly disable credit for non-credit roles like SALES_EXECUTIVE)
    const creditTracked = isCreditTrackedUserRole(user.role) && user.credit_gate_enabled !== false;
    const liveCredit = creditTracked
      ? await getLivePartyCreditProfileFromDb(user.id).catch(() => null)
      : null;
    const safeUser = sanitizeUserForClient({
      id: user.id,
      user_code: user.user_code || '',
      tenant_id: user.tenant_id,
      name: user.name,
      email: user.email,
      mobile_number: user.mobile_number,
      role: user.role,
      company_scope: user.company_scope,
      dispatch_point_id: user.dispatch_point_id,
      billing_executive_id: user.billing_executive_id,
      platform: getPlatformForRole(user.role),
      can_manage_tenant_settings: user.can_manage_tenant_settings === true ? true : undefined,
      can_access_onboarding: user.can_access_onboarding === true ? true : undefined,
      is_platform_admin: user.is_platform_admin === true ? true : undefined,
      credit_limit: creditTracked ? (liveCredit?.credit_limit ?? user.credit_limit) : undefined,
      current_outstanding: creditTracked ? (liveCredit?.current_outstanding ?? user.current_outstanding) : undefined,
      utilized_credit: creditTracked ? (liveCredit?.utilized_credit ?? user.utilized_credit) : undefined,
      available_credit: creditTracked ? liveCredit?.available_credit : undefined,
      remaining_credit: creditTracked ? liveCredit?.remaining_credit : undefined,
      fund_shortage: creditTracked ? (liveCredit?.fund_shortage ?? 0) : undefined,
      credit_gate_enabled: normalizeUserCreditGate(user.role, user.credit_gate_enabled),
      monthly_sales_target: user.monthly_sales_target,
      target_month: user.target_month ?? null,
      pending_remittance: user.role === "SALES_EXECUTIVE" ? (user.pending_remittance ?? 0) : undefined,
    });

    console.log(`[AUTH AUDIT] Successful DB login: ${user.name} (${user.role}) via mobile +91-${sanitizedMobile}`);

    return res.json({
      success: true,
      message: "Login successful.",
      token: session.token,
      user: safeUser,
      expires_at: new Date(session.expires_at).toISOString()
    });
  });

  // 2. Decommissioned Public Password Reset Endpoints (Scrapped as per management security policy)
  app.all(["/api/auth/password-reset/request", "/api/auth/password-reset/confirm", "/api/auth/forgot-password"], (_req, res) => {
    return res.status(403).json({
      success: false,
      error: "Self-service password recovery is disabled. Password resets can only be initiated by the Super Administrator from User Management or by the Backend Dev Team for Admin accounts."
    });
  });

  // 2b. POST /api/auth/change-password - Authenticated Self-Service Password Update (Non-Admin Staff)
  app.post("/api/auth/change-password", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }

    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid. Please sign in again." });
    }

    const callerUser = await findDbUserByIdLive(session.userId);
    if (!callerUser) {
      return res.status(404).json({ success: false, error: "Authenticated user account not found." });
    }

    if (callerUser.role === "ADMIN") {
      return res.status(403).json({
        success: false,
        error: "Admin account passwords cannot be changed from the web console UI."
      });
    }

    const currentPassword = typeof req.body?.current_password === "string" ? req.body.current_password : "";
    const newPassword = typeof req.body?.new_password === "string" ? req.body.new_password.trim() : "";

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        error: "Current password and new password are required."
      });
    }

    if (newPassword.length < 8 || !/[a-zA-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      return res.status(400).json({
        success: false,
        error: "New password must be at least 8 characters and contain both letters and numbers."
      });
    }

    if (currentPassword === newPassword) {
      return res.status(400).json({
        success: false,
        error: "New password must be different from your current password."
      });
    }

    const callerCreds = await getDbUserCredentialsLive(callerUser);
    const trimmedCurrent = currentPassword.trim();
    const currentMatches =
      Boolean(callerCreds?.password_hash && callerCreds?.salt) &&
      (verifyPassword(currentPassword, callerCreds!.password_hash, callerCreds!.salt) ||
        (Boolean(trimmedCurrent) &&
          trimmedCurrent !== currentPassword &&
          verifyPassword(trimmedCurrent, callerCreds!.password_hash, callerCreds!.salt)));

    if (!currentMatches) {
      return res.status(401).json({
        success: false,
        error: "Current password is incorrect."
      });
    }

    const { hash, salt } = hashPassword(newPassword);
    const updated = await updateDbUserPassword(callerUser.id, hash, salt);
    if (!updated) {
      return res.status(500).json({
        success: false,
        error: "Failed to persist updated password to database."
      });
    }

    console.log(`[AUTH AUDIT] User "${callerUser.name}" (${callerUser.role}, +91-${callerUser.mobile_number}) updated their own password.`);

    return res.json({
      success: true,
      message: "Password updated successfully."
    });
  });

  // 3. POST /api/admin/users/:id/reset-password - Admin-Only Password Reset for Non-Admin Staff
  app.post("/api/admin/users/:id/reset-password", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }

    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid. Please re-login." });
    }

    // Verify caller identity and ADMIN role against authoritative user store
    const callerUser = await findDbUserByIdLive(session.userId);
    if (!callerUser) {
      return res.status(401).json({
        success: false,
        error: "User session no longer exists."
      });
    }
    if (callerUser.role !== "ADMIN") {
      console.warn(`[SECURITY AUDIT] Unauthorized password reset attempt by user ${callerUser.name} (${callerUser.id}, role: ${callerUser.role})`);
      return res.status(403).json({
        success: false,
        error: "Access Denied: Only administrators have permission to reset user passwords."
      });
    }

    const targetUserId = req.params.id;
    const targetUser = await findDbUserByIdLive(targetUserId);

    if (!targetUser) {
      return res.status(404).json({
        success: false,
        error: `User with ID "${targetUserId}" not found in database.`
      });
    }

    // Strict Security Guard: Admin passwords CANNOT be reset from UI
    if (targetUser.role === "ADMIN") {
      console.warn(`[SECURITY AUDIT] Attempted UI reset on Admin account "${targetUser.name}" (+91-${targetUser.mobile_number}) by ${session.name}. BLOCKED.`);
      return res.status(403).json({
        success: false,
        error: "Admin account passwords cannot be reset from the web console. For security compliance, Admin password resets can only be performed by the Dev Team via backend maintenance scripts."
      });
    }

    // Determine new password (either custom provided or auto-generated strong 14-char password)
    const customPassword = typeof req.body?.new_password === "string" ? req.body.new_password.trim() : "";
    let newPasswordToSet = customPassword;

    if (newPasswordToSet) {
      if (newPasswordToSet.length < 8) {
        return res.status(400).json({
          success: false,
          error: "New password must be at least 8 characters long."
        });
      }
      if (!/[a-zA-Z]/.test(newPasswordToSet) || !/[0-9]/.test(newPasswordToSet)) {
        return res.status(400).json({
          success: false,
          error: "New password must contain both alphabet letters and numbers."
        });
      }
    } else {
      newPasswordToSet = generateStrongPassword(14);
    }

    // Hash with PBKDF2-SHA512 + unique salt and await DB/Firestore persistence
    const { hash, salt } = hashPassword(newPasswordToSet);
    const updated = await updateDbUserPassword(targetUser.id, hash, salt);

    if (!updated) {
      return res.status(500).json({
        success: false,
        error: "Failed to persist updated password to database."
      });
    }

    // Clear any active rate-limit lockout and invalidate target user's old sessions
    clearRateLimit(sanitizeMobile(targetUser.mobile_number));
    if (targetUser.id !== session.userId) {
      invalidateAllUserSessions(targetUser.id);
    }

    console.log(`[ADMIN SECURITY AUDIT] Admin "${session.name}" successfully reset password for ${targetUser.role} "${targetUser.name}" (+91-${targetUser.mobile_number}). Target user sessions revoked.`);

    return res.json({
      success: true,
      message: `Password for ${targetUser.name} (${targetUser.role}) has been reset successfully.`,
      new_password: newPasswordToSet,
      user: {
        id: targetUser.id,
        user_code: targetUser.user_code || '',
        name: targetUser.name,
        mobile_number: targetUser.mobile_number,
        role: targetUser.role
      }
    });
  });

  // PATCH /api/users/:id/company-scope - Update individual user's allowed Principal Companies (strictly ADMIN only)
  app.patch("/api/users/:id/company-scope", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    if (actorUser.role !== "ADMIN") {
      return res.status(403).json({
        success: false,
        error: "Permission denied: Only Admin users are authorized to modify user company access scopes."
      });
    }

    const userId = req.params.id;
    const { company_scope } = req.body;

    if (!Array.isArray(company_scope)) {
      return res.status(400).json({ success: false, error: "'company_scope' must be an array of company ID strings." });
    }

    const success = updateDbUserCompanyScope(userId, company_scope);
    if (!success) {
      return res.status(404).json({ success: false, error: `User with ID '${userId}' not found in database.` });
    }

    const updatedUser = findDbUserById(userId);
    console.log(`[USER SCOPE AUDIT] Updated company scope for ${updatedUser?.name} (${userId}): [${company_scope.join(", ")}]`);

    return res.json({
      success: true,
      message: `Updated Principal Company scope for user ${updatedUser?.name}.`,
      user: sanitizeUserForClient(updatedUser)
    });
  });

  // POST /api/users/batch-company-scope - Bulk update multiple field users' company scopes (strictly ADMIN only)
  app.post("/api/users/batch-company-scope", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    if (actorUser.role !== "ADMIN") {
      return res.status(403).json({
        success: false,
        error: "Permission denied: Only Admin users are authorized to bulk update user company access scopes."
      });
    }

    const { updates } = req.body;

    if (!Array.isArray(updates)) {
      return res.status(400).json({ success: false, error: "'updates' must be an array of { userId, company_scope } objects." });
    }

    const result = batchUpdateDbUserCompanyScopes(updates);
    console.log(`[USER SCOPE AUDIT] Bulk updated company scopes for ${result.count} users in DB.`);

    return res.json({
      success: true,
      message: `Successfully updated Principal Company scopes for ${result.count} field users.`,
      count: result.count
    });
  });

  // 4. POST /api/auth/sync-session - Refresh an already-authenticated session token
  app.post("/api/auth/sync-session", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        error: "Authentication required. Valid Bearer session token missing."
      });
    }

    const token = authHeader.substring(7).trim();
    const existingSession = getSession(token);
    if (!existingSession) {
      return res.status(401).json({
        success: false,
        error: "Session expired or invalid. Please re-login."
      });
    }

    // Resolve authoritative user strictly from verified session userId (never from request body)
    const authoritative = await findDbUserByIdLive(existingSession.userId);
    if (!authoritative) {
      return res.status(404).json({
        success: false,
        error: "User account not found in database. Please re-login."
      });
    }

    const clientPlatform = String(req.body?.client_platform || req.headers["x-client-platform"] || "WEB").toUpperCase();
    if (clientPlatform !== "MOBILE_APP" && isMobileOnlyRole(authoritative.role)) {
      return res.status(403).json({
        success: false,
        code: "WEB_PORTAL_ACCESS_DENIED",
        error: getWebPortalBlockedMessage(authoritative.role)
      });
    }

    const session = createSession(authoritative);

    console.log(`[AUTH AUDIT] Refreshed signed session for ${authoritative.name} (${authoritative.role}) - ID: ${authoritative.id}`);

    const syncCreditTracked = isCreditTrackedUserRole(authoritative.role) && authoritative.credit_gate_enabled !== false;
    const liveCredit = syncCreditTracked
      ? await getLivePartyCreditProfileFromDb(authoritative.id).catch(() => null)
      : null;

    return res.json({
      success: true,
      token: session.token,
      expires_at: new Date(session.expires_at).toISOString(),
      user: sanitizeUserForClient({
        id: authoritative.id,
        user_code: authoritative.user_code || '',
        tenant_id: authoritative.tenant_id,
        name: authoritative.name,
        email: authoritative.email,
        mobile_number: authoritative.mobile_number,
        role: authoritative.role,
        company_scope: authoritative.company_scope,
        dispatch_point_id: authoritative.dispatch_point_id,
        billing_executive_id: (authoritative as any).billing_executive_id,
        platform: getPlatformForRole(authoritative.role),
        can_manage_tenant_settings: authoritative.can_manage_tenant_settings === true ? true : undefined,
        can_access_onboarding: authoritative.can_access_onboarding === true ? true : undefined,
        is_platform_admin: authoritative.is_platform_admin === true ? true : undefined,
        credit_limit: syncCreditTracked ? (liveCredit?.credit_limit ?? authoritative.credit_limit) : undefined,
        current_outstanding: syncCreditTracked ? (liveCredit?.current_outstanding ?? authoritative.current_outstanding) : undefined,
        utilized_credit: syncCreditTracked ? (liveCredit?.utilized_credit ?? authoritative.utilized_credit) : undefined,
        available_credit: syncCreditTracked ? liveCredit?.available_credit : undefined,
        remaining_credit: syncCreditTracked ? liveCredit?.remaining_credit : undefined,
        fund_shortage: syncCreditTracked ? (liveCredit?.fund_shortage ?? 0) : undefined,
        credit_gate_enabled: normalizeUserCreditGate(authoritative.role, authoritative.credit_gate_enabled),
        monthly_sales_target: authoritative.monthly_sales_target,
        target_month: authoritative.target_month ?? null,
        pending_remittance: authoritative.role === "SALES_EXECUTIVE" ? (authoritative.pending_remittance ?? 0) : undefined,
      })
    });
  });

  // 5. GET /api/auth/me
  app.get("/api/auth/me", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "No authorization token provided." });
    }

    const token = authHeader.substring(7).trim();
    const session = getSession(token);

    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }

    const user = await findDbUserByIdLive(session.userId);
    if (!user) {
      return res.status(404).json({ success: false, error: "User no longer exists in database." });
    }

    const clientPlatform = String(req.headers["x-client-platform"] || "WEB").toUpperCase();
    if (clientPlatform !== "MOBILE_APP" && isMobileOnlyRole(user.role)) {
      return res.status(403).json({
        success: false,
        code: "WEB_PORTAL_ACCESS_DENIED",
        error: getWebPortalBlockedMessage(user.role)
      });
    }

    const meCreditTracked = isCreditTrackedUserRole(user.role) && user.credit_gate_enabled !== false;
    const liveCredit = meCreditTracked
      ? await getLivePartyCreditProfileFromDb(user.id).catch(() => null)
      : null;

    return res.json({
      success: true,
      user: sanitizeUserForClient({
        id: user.id,
        user_code: user.user_code || '',
        tenant_id: user.tenant_id,
        name: user.name,
        email: user.email,
        mobile_number: user.mobile_number,
        role: user.role,
        company_scope: user.company_scope,
        dispatch_point_id: user.dispatch_point_id,
        billing_executive_id: (user as any).billing_executive_id,
        platform: getPlatformForRole(user.role),
        can_manage_tenant_settings: user.can_manage_tenant_settings === true ? true : undefined,
        can_access_onboarding: user.can_access_onboarding === true ? true : undefined,
        is_platform_admin: user.is_platform_admin === true ? true : undefined,
        credit_limit: meCreditTracked ? (liveCredit?.credit_limit ?? user.credit_limit) : undefined,
        current_outstanding: meCreditTracked ? (liveCredit?.current_outstanding ?? user.current_outstanding) : undefined,
        utilized_credit: meCreditTracked
          ? (liveCredit?.utilized_credit ?? liveCredit?.current_outstanding ?? user.current_outstanding)
          : undefined,
        available_credit: meCreditTracked ? liveCredit?.available_credit : undefined,
        remaining_credit: meCreditTracked ? (liveCredit?.remaining_credit ?? liveCredit?.available_credit) : undefined,
        fund_shortage: meCreditTracked ? (liveCredit?.fund_shortage ?? liveCredit?.over_limit_amount ?? 0) : undefined,
        credit_gate_enabled: normalizeUserCreditGate(user.role, user.credit_gate_enabled),
        monthly_sales_target: user.monthly_sales_target,
        target_month: user.target_month ?? null,
        pending_remittance: user.role === "SALES_EXECUTIVE" ? (user.pending_remittance ?? 0) : undefined,
      })
    });
  });

  // GET /api/mobile/credit-profile/:userId - Live Firestore credit limit, outstanding & available credit for Mobile App
  app.get("/api/mobile/credit-profile/:userId", async (req, res) => {
    const userId = req.params.userId;
    if (!userId) {
      return res.status(400).json({ success: false, error: "User ID is required." });
    }

    const user = await findDbUserByIdLive(userId);
    if (!user) {
      return res.status(404).json({ success: false, error: "Party profile not found." });
    }

    if (!isCreditTrackedUserRole(user.role) || user.credit_gate_enabled === false) {
      return res.json({
        success: true,
        credit_enabled: false,
        profile: null,
        message: `Credit limit and ledger tracking are disabled for role ${user.role}.`
      });
    }

    const profile = await getLivePartyCreditProfileFromDb(userId);
    if (!profile) {
      return res.status(404).json({ success: false, error: "Party profile not found." });
    }

    return res.json({ success: true, credit_enabled: true, profile });
  });

  // GET /api/mobile/sales-rep-profile/:userId - Live Today's Sales, Target vs Sales, Ready-for-Pickup & Pending Remittance
  app.get("/api/mobile/sales-rep-profile/:userId", async (req, res) => {
    const userId = req.params.userId;
    if (!userId) {
      return res.status(400).json({ success: false, error: "User ID is required." });
    }

    const profileData = await getLiveSalesRepProfileFromDb(userId);
    if (!profileData) {
      return res.status(404).json({ success: false, error: "Sales Rep profile not found." });
    }

    if (profileData.user.role !== "SALES_EXECUTIVE") {
      return res.status(400).json({
        success: false,
        error: `Sales Rep workflow metrics only apply to SALES_EXECUTIVE accounts (found ${profileData.user.role}).`,
      });
    }

    return res.json({
      success: true,
      credit_enabled: false,
      metrics: profileData.metrics,
      remittance_ledger: profileData.remittanceLedger,
      remittance_payments: profileData.remittancePayments,
      pickup_notifications: profileData.pickupNotifications,
    });
  });

  // POST /api/remittances/:paymentId/verify - RBAC guarded remittance verification/flagging (Accountant, Admin, Sub-Admin)
  app.post("/api/remittances/:paymentId/verify", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }

    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid. Please re-login." });
    }

    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }

    const rawAction = String(req.body?.action || "").toUpperCase();
    const mappedActionStatus =
      rawAction === "VERIFY"
        ? "VERIFIED"
        : rawAction === "FLAG"
          ? "FLAGGED"
          : rawAction === "UNFLAG"
            ? "PENDING"
            : "";
    const status = String(req.body?.status || mappedActionStatus || "").toUpperCase();
    if (status !== "VERIFIED" && status !== "FLAGGED" && status !== "REJECTED" && status !== "PENDING") {
      return res.status(400).json({
        success: false,
        error: "Invalid remittance verification status. Must be VERIFIED, FLAGGED, REJECTED, or PENDING.",
      });
    }

    const result = await verifySalesRepRemittanceInDb({
      paymentId: req.params.paymentId,
      status: status as "VERIFIED" | "FLAGGED" | "REJECTED" | "PENDING",
      actorUser,
      flagReason: typeof req.body?.flag_reason === "string" ? req.body.flag_reason : undefined,
    });

    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }

    return res.json(result);
  });

  // GET /api/credit-note-requests - Fetch Discount & Credit Note approval queue (ADMIN / SUB_ADMIN / BILLING read)
  app.get("/api/credit-note-requests", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    if (!canApproveCreditNoteDiscount(actorUser.role) && actorUser.role !== "BILLING" && actorUser.role !== "ACCOUNTANT") {
      return res.status(403).json({ success: false, error: "Access Denied: Insufficient permissions." });
    }
    const tenantId = typeof req.query?.tenant_id === "string" ? req.query.tenant_id : actorUser.tenant_id;
    const requests = await getDbCreditNoteRequests(tenantId);
    return res.json({ success: true, requests });
  });

  // POST /api/credit-note-requests - Persist Credit Note / Discount request with server-enforced maker-checker RBAC
  app.post("/api/credit-note-requests", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    const requestPayload = req.body?.request || req.body;
    const invoicePayload = req.body?.invoice || null;
    if (!requestPayload || typeof requestPayload !== "object") {
      return res.status(400).json({ success: false, error: "Request payload missing." });
    }
    const result = await createCreditNoteRequestInDb({
      request: requestPayload,
      invoice: invoicePayload,
      actorUser,
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  // POST /api/credit-note-requests/:requestId/approve - Strict ADMIN / SUB_ADMIN approval
  app.post("/api/credit-note-requests/:requestId/approve", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    const result = await approveCreditNoteRequestInDb({
      requestId: req.params.requestId,
      actorUser,
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  // POST /api/credit-note-requests/:requestId/reject - Strict ADMIN / SUB_ADMIN rejection
  app.post("/api/credit-note-requests/:requestId/reject", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    const result = await rejectCreditNoteRequestInDb({
      requestId: req.params.requestId,
      actorUser,
      rejectionReason: typeof req.body?.rejection_reason === "string" ? req.body.rejection_reason : "",
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  // POST /api/invoices - Atomic invoice creation (invoice + order INVOICED + optional inline payment + CFS margin + CN request)
  // POST /api/counters/next - Allocate sequential per-tenant, per-FY document number
  app.post("/api/counters/next", async (req, res) => {
    const actorUser = await requireAuthenticatedActor(req, res);
    if (!actorUser) return;

    const rawDocType = String(req.body?.docType || "").trim().toUpperCase();
    if (rawDocType !== "INV" && rawDocType !== "CN" && rawDocType !== "ORD" && rawDocType !== "PAY") {
      return res.status(400).json({
        success: false,
        error: "Invalid docType. Must be one of: INV, CN, ORD, PAY.",
      });
    }

    try {
      const number = await nextSequentialDocNumber({
        tenantId: actorUser.tenant_id,
        docType: rawDocType,
      });
      return res.json({ success: true, docType: rawDocType, number });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : "Failed to allocate sequential document number.",
      });
    }
  });

  app.post("/api/invoices", async (req, res) => {
    const actorUser = await requireAuthenticatedActor(req, res);
    if (!actorUser) return;

    if (actorUser.role !== "ADMIN" && actorUser.role !== "SUB_ADMIN" && actorUser.role !== "BILLING") {
      return res.status(403).json({
        success: false,
        error: `Access Denied: Role ${actorUser.role} is not authorized to generate invoices.`,
      });
    }

    const invoicePayload = req.body?.invoice || req.body;
    const inlinePaymentPayload = req.body?.inlinePayment || null;
    if (!invoicePayload || typeof invoicePayload !== "object" || !invoicePayload.id || !invoicePayload.order_id) {
      return res.status(400).json({
        success: false,
        error: "Valid invoice payload with id and order_id is required.",
      });
    }

    const existingOrder = findDbOrderById(invoicePayload.order_id);
    if (!existingOrder) {
      return res.status(404).json({ success: false, error: "Order not found." });
    }
    if (existingOrder.tenant_id !== actorUser.tenant_id) {
      return res.status(403).json({
        success: false,
        error: "Permission denied: Order belongs to another tenant.",
      });
    }
    if (actorUser.role === "BILLING") {
      const db = getDatabase();
      const tenantUsers = (db.users || []).filter((u) => u.tenant_id === actorUser.tenant_id);
      const tenantDistributors = (db.distributors || []).filter((d) => d.tenant_id === actorUser.tenant_id);
      if (!isOrderAssignedToBE(existingOrder, actorUser.id, tenantUsers, tenantDistributors)) {
        return res.status(403).json({
          success: false,
          error: "Permission denied: Order is not assigned to your billing desk (or an actively delegated absent BE desk).",
        });
      }
    }

    const lineIssuedQty =
      req.body?.line_issued_qty && typeof req.body.line_issued_qty === "object"
        ? (req.body.line_issued_qty as Record<string, number>)
        : undefined;
    const shortDeliveryReason =
      typeof req.body?.short_delivery_reason === "string"
        ? req.body.short_delivery_reason.trim() || null
        : null;
    const excessDeliveryReason =
      typeof req.body?.excess_delivery_reason === "string"
        ? req.body.excess_delivery_reason.trim() || null
        : null;

    const result = await createAtomicInvoiceInDb({
      invoice: invoicePayload,
      inlinePayment: inlinePaymentPayload,
      actorUser,
      lineIssuedQty,
      shortDeliveryReason,
      excessDeliveryReason,
    });

    if (!result.success) {
      return res.status(result.statusCode || 400).json({
        success: false,
        error: result.error,
        liveOrder: result.liveOrder,
      });
    }

    return res.status(201).json({
      success: true,
      invoice: result.invoice,
      order: result.order,
      payment: result.payment ?? null,
      marginEntry: result.marginEntry ?? null,
      creditNoteRequest: result.creditNoteRequest ?? null,
      stockLedgerEntries: result.stockLedgerEntries ?? [],
      pendingApproval: result.pendingApproval ?? false,
      requestId: result.requestId,
    });
  });

  // POST /api/payments - Persist newly created B2B payment & canonical party_ledger entry (if VERIFIED)
  app.post("/api/payments", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    const paymentPayload = req.body?.payment || req.body;
    if (!paymentPayload || typeof paymentPayload !== "object") {
      return res.status(400).json({ success: false, error: "Payment payload missing." });
    }
    const result = await createB2BPaymentInDb({ payment: paymentPayload, actorUser });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  // POST /api/payments/:paymentId/verify - Tamper-proof B2B payment verification & short-receipt Admin gate
  app.post("/api/payments/:paymentId/verify", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }

    const rawAction = String(req.body?.action || "VERIFY").toUpperCase();
    const action = rawAction === "REJECT_SHORT_RECEIPT" ? "REJECT_SHORT_RECEIPT" : "VERIFY";
    const result = await verifyB2BPaymentInDb({
      paymentId: req.params.paymentId,
      actorUser,
      action,
      verifiedAmount: req.body?.verified_amount !== undefined ? Number(req.body.verified_amount) : undefined,
      mismatchReason: typeof req.body?.mismatch_reason === "string" ? req.body.mismatch_reason : null,
      verificationNote: typeof req.body?.verification_note === "string" ? req.body.verification_note : null,
      rejectionReason: typeof req.body?.rejection_reason === "string" ? req.body.rejection_reason : null,
      allocations: Array.isArray(req.body?.allocations) ? req.body.allocations : undefined,
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  // GET /api/stock-correction-requests - Fetch Dispatcher Typo Correction approval queue
  app.get("/api/stock-correction-requests", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    const allowedRoles = new Set(["ADMIN", "SUB_ADMIN", "DISPATCHER", "BILLING", "ORDER_PUNCHER"]);
    if (!allowedRoles.has(actorUser.role)) {
      return res.status(403).json({ success: false, error: "Access Denied: Insufficient permissions." });
    }
    const tenantId = typeof req.query?.tenant_id === "string" ? req.query.tenant_id : actorUser.tenant_id;
    const requests = await getDbStockCorrectionRequests(tenantId);
    return res.json({ success: true, requests });
  });

  // POST /api/stock-correction-requests - Submit Dispatcher Typo Correction request
  app.post("/api/stock-correction-requests", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    if (actorUser.role !== "DISPATCHER" && !canApproveCreditNoteDiscount(actorUser.role)) {
      return res.status(403).json({
        success: false,
        error: "Access Denied: Only Dispatcher, Admin, or Sub-Admin may submit stock typo correction requests.",
      });
    }
    const requestPayload = req.body?.request || req.body;
    if (!requestPayload || typeof requestPayload !== "object") {
      return res.status(400).json({ success: false, error: "Correction request payload missing." });
    }
    const result = await createStockCorrectionRequestInDb({
      request: requestPayload,
      actorUser,
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  // POST /api/stock-correction-requests/:requestId/approve - Strict ADMIN / SUB_ADMIN atomic cascade approval
  app.post("/api/stock-correction-requests/:requestId/approve", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    const result = await approveStockCorrectionRequestInDb({
      requestId: req.params.requestId,
      actorUser,
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  // POST /api/stock-correction-requests/:requestId/reject - Strict ADMIN / SUB_ADMIN rejection
  app.post("/api/stock-correction-requests/:requestId/reject", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const token = authHeader.substring(7).trim();
    const session = getSession(token);
    if (!session) {
      return res.status(401).json({ success: false, error: "Session expired or invalid." });
    }
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) {
      return res.status(401).json({ success: false, error: "User session no longer exists." });
    }
    const result = await rejectStockCorrectionRequestInDb({
      requestId: req.params.requestId,
      actorUser,
      rejectionReason: typeof req.body?.rejection_reason === "string" ? req.body.rejection_reason : "",
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  // ---------------------------------------------------------------------------
  // CFS (COMMISSION_AGENT) MARGIN LEDGER & MAKER-CHECKER PAYOUT APIs
  // ---------------------------------------------------------------------------

  app.get("/api/cfs-margin-ledger", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const session = getSession(authHeader.substring(7).trim());
    if (!session) return res.status(401).json({ success: false, error: "Session expired or invalid." });
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) return res.status(401).json({ success: false, error: "User session no longer exists." });

    const allowedRoles = new Set(["ADMIN", "SUB_ADMIN", "ACCOUNTANT", "COMMISSION_AGENT"]);
    if (!allowedRoles.has(actorUser.role)) {
      return res.status(403).json({ success: false, error: "Access Denied: Insufficient permissions." });
    }
    const cfsUserId =
      actorUser.role === "COMMISSION_AGENT"
        ? actorUser.id
        : typeof req.query?.cfs_user_id === "string"
          ? req.query.cfs_user_id
          : undefined;
    const entries = await getDbCfsMarginLedger(actorUser.tenant_id, cfsUserId);
    return res.json({ success: true, entries });
  });

  app.post("/api/cfs-margin-ledger/accrue", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const session = getSession(authHeader.substring(7).trim());
    if (!session) return res.status(401).json({ success: false, error: "Session expired or invalid." });
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) return res.status(401).json({ success: false, error: "User session no longer exists." });

    const allowedRoles = new Set(["ADMIN", "SUB_ADMIN", "BILLING", "ACCOUNTANT"]);
    if (!allowedRoles.has(actorUser.role)) {
      return res.status(403).json({ success: false, error: "Access Denied: Only Billing/Admin/Accountant can accrue invoice margins." });
    }
    const invoicePayload = req.body?.invoice;
    if (!invoicePayload || typeof invoicePayload !== "object") {
      return res.status(400).json({ success: false, error: "Invoice payload is required." });
    }
    const result = await accrueCfsMarginForInvoiceInDb({ invoice: invoicePayload, actorUser });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  app.post("/api/cfs-margin-ledger/deduplicate", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const session = getSession(authHeader.substring(7).trim());
    if (!session) return res.status(401).json({ success: false, error: "Session expired or invalid." });
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) return res.status(401).json({ success: false, error: "User session no longer exists." });

    const allowedRoles = new Set(["ADMIN", "SUB_ADMIN", "ACCOUNTANT"]);
    if (!allowedRoles.has(actorUser.role)) {
      return res.status(403).json({ success: false, error: "Access Denied: Only Admin, Sub-Admin, or Accountant may deduplicate CFS margin ledger." });
    }
    const tenantId = typeof req.body?.tenant_id === "string" ? req.body.tenant_id : actorUser.tenant_id;
    const result = await deduplicateAndSyncCfsMarginLedgerInDb(tenantId);
    return res.json(result);
  });

  app.get("/api/margin-payout-requests", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const session = getSession(authHeader.substring(7).trim());
    if (!session) return res.status(401).json({ success: false, error: "Session expired or invalid." });
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) return res.status(401).json({ success: false, error: "User session no longer exists." });

    const allowedRoles = new Set(["ADMIN", "SUB_ADMIN", "ACCOUNTANT", "COMMISSION_AGENT"]);
    if (!allowedRoles.has(actorUser.role)) {
      return res.status(403).json({ success: false, error: "Access Denied: Insufficient permissions." });
    }
    const cfsUserId =
      actorUser.role === "COMMISSION_AGENT"
        ? actorUser.id
        : typeof req.query?.cfs_user_id === "string"
          ? req.query.cfs_user_id
          : undefined;
    const requests = await getDbMarginPayoutRequests(actorUser.tenant_id, cfsUserId);
    return res.json({ success: true, requests });
  });

  app.post("/api/margin-payout-requests", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const session = getSession(authHeader.substring(7).trim());
    if (!session) return res.status(401).json({ success: false, error: "Session expired or invalid." });
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) return res.status(401).json({ success: false, error: "User session no longer exists." });

    const cfsUserId = typeof req.body?.cfs_user_id === "string" ? req.body.cfs_user_id : req.body?.request?.cfs_user_id;
    const ledgerEntryIds = Array.isArray(req.body?.ledger_entry_ids)
      ? req.body.ledger_entry_ids
      : Array.isArray(req.body?.request?.ledger_entry_ids)
        ? req.body.request.ledger_entry_ids
        : [];
    const result = await createMarginPayoutRequestInDb({
      cfsUserId: cfsUserId || "",
      ledgerEntryIds,
      notes: typeof req.body?.notes === "string" ? req.body.notes : null,
      requestPayload: req.body?.request,
      actorUser,
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.status(201).json(result);
  });

  app.post("/api/margin-payout-requests/:requestId/approve", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const session = getSession(authHeader.substring(7).trim());
    if (!session) return res.status(401).json({ success: false, error: "Session expired or invalid." });
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) return res.status(401).json({ success: false, error: "User session no longer exists." });

    const result = await approveMarginPayoutRequestInDb({
      requestId: req.params.requestId,
      actorUser,
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  app.post("/api/margin-payout-requests/:requestId/reject", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const session = getSession(authHeader.substring(7).trim());
    if (!session) return res.status(401).json({ success: false, error: "Session expired or invalid." });
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) return res.status(401).json({ success: false, error: "User session no longer exists." });

    const result = await rejectMarginPayoutRequestInDb({
      requestId: req.params.requestId,
      actorUser,
      rejectionReason: typeof req.body?.rejection_reason === "string" ? req.body.rejection_reason : "",
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  app.post("/api/margin-payout-requests/:requestId/disburse", async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, error: "Authentication required. Bearer token missing." });
    }
    const session = getSession(authHeader.substring(7).trim());
    if (!session) return res.status(401).json({ success: false, error: "Session expired or invalid." });
    const actorUser = await findDbUserByIdLive(session.userId);
    if (!actorUser) return res.status(401).json({ success: false, error: "User session no longer exists." });

    const result = await disburseMarginPayoutRequestInDb({
      requestId: req.params.requestId,
      actorUser,
      payoutMode: typeof req.body?.payout_mode === "string" ? req.body.payout_mode : "NEFT_RTGS",
      utrNumber: typeof req.body?.utr_number === "string" ? req.body.utr_number : "",
      payoutDate: typeof req.body?.payout_date === "string" ? req.body.payout_date : new Date().toISOString().split("T")[0],
      notes: typeof req.body?.notes === "string" ? req.body.notes : null,
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json(result);
  });

  // 6. POST /api/auth/logout
  app.post("/api/auth/logout", (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.substring(7);
      invalidateSession(token);
    }
    return res.json({ success: true, message: "Logged out successfully." });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist', 'public');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Decode FMCG SaaS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();

