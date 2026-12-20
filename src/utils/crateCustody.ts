import {
  AssetHolderType,
  AssetMovementType,
  DispatchPoint,
  DistributorInstitution,
  Order,
  Retailer,
  ReturnableAssetLedgerEntry,
  User,
} from '../types';

export type ResolvedOrderCrateHolder =
  | {
      kind: 'RETAILER';
      holderType: 'RETAILER';
      retailer: Retailer;
    }
  | {
      kind: 'USER';
      holderType: 'COMMISSION_AGENT' | 'DISTRIBUTOR';
      user: User;
      linkedDistributor?: DistributorInstitution;
    }
  | {
      kind: 'DISTRIBUTOR_INSTITUTION';
      holderType: 'DISTRIBUTOR';
      distributor: DistributorInstitution;
    };

function matchesUserIdentifier(user: User, candidateId?: string | null): boolean {
  if (!candidateId) return false;
  const target = String(candidateId).trim();
  if (!target) return false;
  return (
    user.id === target ||
    user.firestore_doc_id === target ||
    user.user_code === target
  );
}

/**
 * Resolves the canonical crate holder for a delivered order:
 * 1. If `order.retailer_id` matches a Retailer record -> RETAILER custody.
 * 2. Otherwise (including when `order.retailer_id` is null/""), checks CFS (`COMMISSION_AGENT`)
 *    or `DISTRIBUTOR` on `commission_agent_id`, `cfs_user_id`, `distributor_id`,
 *    `created_by_user_id`, or `retailer_id` (user/distributor ID fallback).
 */
export function resolveOrderCrateHolder(
  order: Order,
  params: {
    retailers: Retailer[];
    users: User[];
    distributors: DistributorInstitution[];
  }
): ResolvedOrderCrateHolder | null {
  const { retailers = [], users = [], distributors = [] } = params;

  // 1. Canonical Retailer match
  if (order.retailer_id) {
    const matchedRetailer = retailers.find((r) => r.id === order.retailer_id);
    if (matchedRetailer) {
      return {
        kind: 'RETAILER',
        holderType: 'RETAILER',
        retailer: matchedRetailer,
      };
    }
  }

  // 2. CFS (COMMISSION_AGENT) resolution
  const cfsCandidateIds = [
    order.commission_agent_id,
    (order as any).cfs_user_id,
    order.created_by_user_id,
    order.retailer_id,
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

  for (const cid of cfsCandidateIds) {
    const matchedCfsUser = users.find(
      (u) => u.role === 'COMMISSION_AGENT' && matchesUserIdentifier(u, cid)
    );
    if (matchedCfsUser) {
      return {
        kind: 'USER',
        holderType: 'COMMISSION_AGENT',
        user: matchedCfsUser,
      };
    }
  }

  // 3. DISTRIBUTOR resolution (User + optional linked DistributorInstitution)
  const distCandidateIds = [
    order.distributor_id,
    order.created_by_user_id,
    order.retailer_id,
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

  for (const did of distCandidateIds) {
    const matchedDistUser = users.find(
      (u) =>
        u.role === 'DISTRIBUTOR' &&
        (matchesUserIdentifier(u, did) || u.distributor_id === did)
    );
    if (matchedDistUser) {
      const linkedDist = distributors.find(
        (d) =>
          d.id === did ||
          (matchedDistUser.distributor_id && d.id === matchedDistUser.distributor_id)
      );
      return {
        kind: 'USER',
        holderType: 'DISTRIBUTOR',
        user: matchedDistUser,
        linkedDistributor: linkedDist,
      };
    }
  }

  for (const did of distCandidateIds) {
    const matchedDist = distributors.find((d) => d.id === did);
    if (matchedDist) {
      const linkedDistUser = users.find(
        (u) => u.role === 'DISTRIBUTOR' && u.distributor_id === matchedDist.id
      );
      if (linkedDistUser) {
        return {
          kind: 'USER',
          holderType: 'DISTRIBUTOR',
          user: linkedDistUser,
          linkedDistributor: matchedDist,
        };
      }
      return {
        kind: 'DISTRIBUTOR_INSTITUTION',
        holderType: 'DISTRIBUTOR',
        distributor: matchedDist,
      };
    }
  }

  return null;
}

export function upsertReturnableAssetLedgerEntries(
  existing: ReturnableAssetLedgerEntry[],
  incoming: ReturnableAssetLedgerEntry[]
): ReturnableAssetLedgerEntry[] {
  if (!incoming || incoming.length === 0) return existing || [];
  const incomingById = new Map<string, ReturnableAssetLedgerEntry>();
  incoming.forEach((entry) => {
    if (entry?.id) incomingById.set(entry.id, entry);
  });
  const remaining = (existing || []).filter((e) => !incomingById.has(e.id));
  return [...incoming, ...remaining];
}

export function buildDeterministicOrderCrateLedgerIds(orderId: string): {
  issueId: string;
  returnId: string;
} {
  return {
    issueId: `ral_iss_${orderId}`,
    returnId: `ral_ret_${orderId}`,
  };
}

export function buildOrderCrateLedgerEntries(params: {
  order: Order;
  holderType: AssetHolderType;
  holderId: string;
  holderName: string;
  currentBalance: number;
  cratesIssued: number;
  cratesReturned: number;
  dispatchPointId: string | null;
  actorUserId: string;
  actorName: string;
  nowIso: string;
  deliveryNotes?: string;
}): {
  newBalance: number;
  entries: ReturnableAssetLedgerEntry[];
} {
  const ci = Math.max(0, Number(params.cratesIssued) || 0);
  const cr = Math.max(0, Number(params.cratesReturned) || 0);
  const currentBal = Math.max(0, Number(params.currentBalance) || 0);
  const afterIssueBal = currentBal + ci;
  const newBalance = Math.max(0, afterIssueBal - cr);
  const { issueId, returnId } = buildDeterministicOrderCrateLedgerIds(params.order.id);
  const tenantId = params.order.tenant_id || 'tenant_ms_enterprises';
  const notesTrimmed = (params.deliveryNotes || '').trim();
  const entries: ReturnableAssetLedgerEntry[] = [];

  if (ci > 0) {
    entries.push({
      id: issueId,
      tenant_id: tenantId,
      asset_sku_id: 'sku_crate_standard',
      asset_name: 'Standard Crate',
      holder_type: params.holderType,
      holder_id: params.holderId,
      holder_name: params.holderName,
      movement_type: 'ISSUED',
      quantity: ci,
      dispatch_point_id: params.dispatchPointId,
      linked_order_id: params.order.id,
      linked_order_number: params.order.order_number,
      timestamp: params.nowIso,
      recorded_by_user_id: params.actorUserId,
      recorded_by_user_name: params.actorName,
      running_balance: afterIssueBal,
      notes: notesTrimmed
        ? `${ci} crates issued · ${notesTrimmed}`
        : `${ci} crates · Order #${params.order.order_number}`,
    });
  }

  if (cr > 0) {
    entries.push({
      id: returnId,
      tenant_id: tenantId,
      asset_sku_id: 'sku_crate_standard',
      asset_name: 'Standard Crate',
      holder_type: params.holderType,
      holder_id: params.holderId,
      holder_name: params.holderName,
      movement_type: 'RETURNED',
      quantity: cr,
      dispatch_point_id: params.dispatchPointId,
      linked_order_id: params.order.id,
      linked_order_number: params.order.order_number,
      timestamp: params.nowIso,
      recorded_by_user_id: params.actorUserId,
      recorded_by_user_name: params.actorName,
      running_balance: newBalance,
      notes: notesTrimmed
        ? `${cr} empty crates returned · ${notesTrimmed}`
        : `${cr} empty crates · Order #${params.order.order_number}`,
    });
  }

  return { newBalance, entries };
}

export type CratePartyType = 'COMMISSION_AGENT' | 'DISTRIBUTOR' | 'RETAILER';

export function resolveCrateParty(params: {
  partyType?: CratePartyType;
  partyId: string;
  retailers: Retailer[];
  users: User[];
  distributors: DistributorInstitution[];
}): ResolvedOrderCrateHolder | null {
  const targetId = String(params.partyId || '').trim();
  if (!targetId) return null;
  const { retailers = [], users = [], distributors = [] } = params;

  const tryRetailer = (): ResolvedOrderCrateHolder | null => {
    const r = retailers.find((item) => item.id === targetId || item.code === targetId);
    return r ? { kind: 'RETAILER', holderType: 'RETAILER', retailer: r } : null;
  };

  const tryCfs = (): ResolvedOrderCrateHolder | null => {
    const u = users.find(
      (item) => item.role === 'COMMISSION_AGENT' && matchesUserIdentifier(item, targetId)
    );
    return u ? { kind: 'USER', holderType: 'COMMISSION_AGENT', user: u } : null;
  };

  const tryDistributor = (): ResolvedOrderCrateHolder | null => {
    const matchedUser = users.find(
      (item) =>
        item.role === 'DISTRIBUTOR' &&
        (matchesUserIdentifier(item, targetId) || item.distributor_id === targetId)
    );
    if (matchedUser) {
      const linkedDist = distributors.find(
        (d) =>
          d.id === targetId ||
          (matchedUser.distributor_id && d.id === matchedUser.distributor_id)
      );
      return {
        kind: 'USER',
        holderType: 'DISTRIBUTOR',
        user: matchedUser,
        linkedDistributor: linkedDist,
      };
    }
    const matchedDist = distributors.find((d) => d.id === targetId || d.code === targetId);
    if (matchedDist) {
      const linkedUser = users.find(
        (u) => u.role === 'DISTRIBUTOR' && u.distributor_id === matchedDist.id
      );
      if (linkedUser) {
        return {
          kind: 'USER',
          holderType: 'DISTRIBUTOR',
          user: linkedUser,
          linkedDistributor: matchedDist,
        };
      }
      return {
        kind: 'DISTRIBUTOR_INSTITUTION',
        holderType: 'DISTRIBUTOR',
        distributor: matchedDist,
      };
    }
    return null;
  };

  if (params.partyType === 'RETAILER') return tryRetailer();
  if (params.partyType === 'COMMISSION_AGENT') return tryCfs();
  if (params.partyType === 'DISTRIBUTOR') return tryDistributor();
  return tryRetailer() || tryCfs() || tryDistributor();
}

export function applyDispatchPointCrateDelta(
  dp: DispatchPoint,
  deltaAvailableCrates: number
): {
  updatedDispatchPoint: DispatchPoint;
  previousAvailable: number;
  newAvailable: number;
} {
  const previousAvailable = Math.max(
    0,
    Math.round(Number(dp.available_crates ?? dp.total_crates ?? 0) || 0)
  );
  const delta = Math.round(Number(deltaAvailableCrates) || 0);
  const newAvailable = Math.max(0, previousAvailable + delta);
  const totalCrates = Math.max(
    0,
    Math.round(Number(dp.total_crates ?? previousAvailable) || 0)
  );
  return {
    previousAvailable,
    newAvailable,
    updatedDispatchPoint: {
      ...dp,
      total_crates: totalCrates,
      available_crates: newAvailable,
    },
  };
}

export function buildDeterministicCrateMovementId(
  movementType: AssetMovementType,
  movementKey: string
): string {
  const prefix =
    movementType === 'ISSUED'
      ? 'ral_iss_'
      : movementType === 'RETURNED'
      ? 'ral_ret_'
      : 'ral_adj_';
  const cleanKey = String(movementKey || '').trim().replace(/^ral_(iss|ret|adj|hub)_/, '');
  return `${prefix}${cleanKey}`;
}

export function buildCrateMovementResult(params: {
  tenantId: string;
  holderType: AssetHolderType;
  holderId: string;
  holderName: string;
  currentBalance: number;
  movementType: AssetMovementType;
  quantity?: number;
  adjustedBalance?: number;
  returnToDepotCrates?: number;
  dispatchPointId: string | null;
  dispatchPointCode?: string | null;
  linkedOrderId?: string | null;
  linkedOrderNumber?: string | null;
  movementKey: string;
  actorUserId: string;
  actorName: string;
  nowIso: string;
  referenceDoc?: string;
  vehicleNumber?: string;
  notes?: string;
}): {
  newPartyBalance: number;
  dispatchPointAvailableDelta: number;
  ledgerEntry: ReturnableAssetLedgerEntry;
} {
  const currentBal = Math.max(0, Math.round(Number(params.currentBalance) || 0));
  const qty = Math.max(0, Math.round(Number(params.quantity) || 0));
  const returnToDepot = Math.max(0, Math.round(Number(params.returnToDepotCrates) || 0));
  const refTrimmed = (params.referenceDoc || '').trim();
  const vehicleTrimmed = (params.vehicleNumber || '').trim();
  const notesTrimmed = (params.notes || '').trim();

  let newPartyBalance = currentBal;
  let dispatchPointAvailableDelta = 0;
  let entryQty = qty;
  let defaultNote = '';

  if (params.movementType === 'ISSUED') {
    newPartyBalance = currentBal + qty;
    dispatchPointAvailableDelta = -qty;
    defaultNote = `${params.dispatchPointCode || 'Depot'} · ${qty} crates issued`;
  } else if (params.movementType === 'RETURNED') {
    newPartyBalance = Math.max(0, currentBal - qty);
    dispatchPointAvailableDelta = qty;
    defaultNote = `${params.dispatchPointCode || 'Depot'} · ${qty} crates returned`;
  } else {
    const targetBal = Math.max(0, Math.round(Number(params.adjustedBalance ?? 0) || 0));
    newPartyBalance = targetBal;
    dispatchPointAvailableDelta = returnToDepot;
    entryQty = Math.abs(currentBal - targetBal) || returnToDepot;
    defaultNote = `Adjusted ${currentBal} → ${targetBal} crates${
      returnToDepot > 0
        ? ` · ${returnToDepot} returned to ${params.dispatchPointCode || 'Depot'}`
        : ''
    }`;
  }

  const noteParts = [
    notesTrimmed || defaultNote,
    refTrimmed ? `Ref: ${refTrimmed}` : '',
    vehicleTrimmed ? `Van: ${vehicleTrimmed}` : '',
  ].filter(Boolean);

  const id = buildDeterministicCrateMovementId(params.movementType, params.movementKey);

  return {
    newPartyBalance,
    dispatchPointAvailableDelta,
    ledgerEntry: {
      id,
      tenant_id: params.tenantId || 'tenant_ms_enterprises',
      asset_sku_id: 'sku_crate_standard',
      asset_name: 'Standard Crate',
      holder_type: params.holderType,
      holder_id: params.holderId,
      holder_name: params.holderName,
      movement_type: params.movementType,
      quantity: entryQty,
      dispatch_point_id: params.dispatchPointId,
      linked_order_id: params.linkedOrderId ?? null,
      linked_order_number: params.linkedOrderNumber ?? null,
      timestamp: params.nowIso,
      recorded_by_user_id: params.actorUserId,
      recorded_by_user_name: params.actorName,
      running_balance: newPartyBalance,
      notes: noteParts.join(' · '),
    },
  };
}

export interface CrateCustodyPartyRow {
  key: string;
  partyId: string;
  partyType: 'RETAILER' | 'COMMISSION_AGENT' | 'DISTRIBUTOR';
  name: string;
  code: string;
  sublabel: string;
  phone: string;
  crate_custody_balance: number;
  last_crate_return_date?: string | null;
  last_crate_issue_date?: string | null;
}

export function buildUnifiedCrateCustodyRows(params: {
  retailers: Retailer[];
  users: User[];
  distributors: DistributorInstitution[];
}): CrateCustodyPartyRow[] {
  const { retailers = [], users = [], distributors = [] } = params;
  const rows: CrateCustodyPartyRow[] = [];

  for (const r of retailers) {
    rows.push({
      key: `ret:${r.id}`,
      partyId: r.id,
      partyType: 'RETAILER',
      name: r.name,
      code: r.code || r.id,
      sublabel: r.beat_name || 'Retail Outlet',
      phone: r.phone || '',
      crate_custody_balance: Math.max(0, Number(r.crate_custody_balance) || 0),
      last_crate_return_date: r.last_crate_return_date ?? null,
      last_crate_issue_date: r.last_crate_issue_date ?? null,
    });
  }

  for (const u of users) {
    if (u.role === 'COMMISSION_AGENT') {
      rows.push({
        key: `cfs:${u.id}`,
        partyId: u.id,
        partyType: 'COMMISSION_AGENT',
        name: u.name,
        code: u.user_code || u.id,
        sublabel: u.beat_name || 'CFS / Commission Agent',
        phone: u.mobile_number || '',
        crate_custody_balance: Math.max(0, Number(u.crate_custody_balance) || 0),
        last_crate_return_date: u.last_crate_return_date ?? null,
        last_crate_issue_date: u.last_crate_issue_date ?? null,
      });
    }
  }

  const linkedDistributorIds = new Set<string>();
  for (const u of users) {
    if (u.role !== 'DISTRIBUTOR') continue;
    const linkedDist = u.distributor_id
      ? distributors.find((d) => d.id === u.distributor_id)
      : undefined;
    if (linkedDist) linkedDistributorIds.add(linkedDist.id);
    const bal = Math.max(
      0,
      Number(
        u.crate_custody_balance !== undefined
          ? u.crate_custody_balance
          : linkedDist?.crate_custody_balance
      ) || 0
    );
    rows.push({
      key: `dist_usr:${u.id}`,
      partyId: u.id,
      partyType: 'DISTRIBUTOR',
      name: u.name || linkedDist?.name || 'Distributor',
      code: u.user_code || linkedDist?.code || u.id,
      sublabel: linkedDist?.beat_name || u.beat_name || 'Direct Distributor',
      phone: u.mobile_number || linkedDist?.phone || '',
      crate_custody_balance: bal,
      last_crate_return_date: u.last_crate_return_date ?? linkedDist?.last_crate_return_date ?? null,
      last_crate_issue_date: u.last_crate_issue_date ?? linkedDist?.last_crate_issue_date ?? null,
    });
  }

  for (const d of distributors) {
    if (linkedDistributorIds.has(d.id)) continue;
    rows.push({
      key: `dist_inst:${d.id}`,
      partyId: d.id,
      partyType: 'DISTRIBUTOR',
      name: d.name,
      code: d.code || d.id,
      sublabel: d.beat_name || 'Direct / Institutional',
      phone: d.phone || '',
      crate_custody_balance: Math.max(0, Number(d.crate_custody_balance) || 0),
      last_crate_return_date: d.last_crate_return_date ?? null,
      last_crate_issue_date: d.last_crate_issue_date ?? null,
    });
  }

  return rows;
}
