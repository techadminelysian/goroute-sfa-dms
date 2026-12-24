import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useAppStore } from '../../data/store';
import { DistributorInstitution, SKU, Order, OrderLine, User } from '../../types';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import {
  calculateInclusiveLineTaxBreakdown,
  getAllowedCompaniesForUser,
  getAllowedSkusForUser,
  isFieldScopedRole,
  isFieldUserAccessLocked,
  resolveEffectiveBEId,
  resolveLineTaxRate,
} from '../../utils/caRoutingLogic';
import {
  getDispatchPickupBreakdown,
  resolveDispatchPointIdForCompany,
  SplitDispatchBreakdown,
} from '../../utils/dispatchRouting';
import { isCreditTrackedUserRole, resolveOrderCreditExposure, sanitizeCreditPhone } from '../../utils/creditLedger';
import { fetchNextSequentialDocNumber } from '../../utils/authClient';
import { generateClientRequestId } from '../../utils/orderIdempotency';
import { resolveDisplayUserCode } from '../../utils/userCode';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Search,
  ShoppingCart,
  Plus,
  Trash2,
  Layers,
  Users,
  ChevronDown,
  ShieldCheck,
} from 'lucide-react';

interface BEDistributorOrderPunchModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialClientId?: string;
  onOpenOnboarding?: () => void;
  onOrderGenerated?: (order: Order) => void;
}

interface DraftLine {
  id: string;
  sku_id: string;
  quantity: number | string;
  unit_price: number | string;
}

interface EligiblePartyOption {
  id: string;
  firestoreDocId?: string | null;
  kind: 'USER' | 'DISTRIBUTOR_ENTITY';
  name: string;
  role: string;
  mobileNumber?: string | null;
  code: string;
  beatName?: string | null;
  billingExecutiveId?: string | null;
  creditGateEnabled: boolean;
  user?: User;
  distributor?: DistributorInstitution;
}

const ORDER_ELIGIBLE_USER_ROLES = new Set<string>([
  'SALES_EXECUTIVE',
  'COMMISSION_AGENT',
  'DISTRIBUTOR',
  'RETAILER',
]);

const getRoleDisplayLabel = (role: string): string => {
  if (role === 'SALES_EXECUTIVE') return 'Sales Rep';
  if (role === 'COMMISSION_AGENT') return 'CFS';
  if (role === 'DISTRIBUTOR') return 'Distributor';
  if (role === 'RETAILER') return 'Retailer';
  return role;
};

const getTodayLocalDate = (): string => {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().split('T')[0];
};

export const BEDistributorOrderPunchModal: React.FC<BEDistributorOrderPunchModalProps> = ({
  isOpen,
  onClose,
  initialClientId,
  onOrderGenerated,
}) => {
  const {
    activeTenant,
    activeTenantSettings,
    activeRole,
    companies,
    skus,
    retailers,
    distributors = [],
    users = [],
    dispatchPoints = [],
    orders,
    invoices = [],
    payments = [],
    currentUser,
    addOrder,
  } = useAppStore();

  const tenantId = activeTenant?.id || 'tenant_ms_enterprises';
  const effectiveRole = activeRole || currentUser?.role;
  const isBillingScoped = effectiveRole === 'BILLING';
  const isDirectBeAutoVerified = ['BILLING', 'ADMIN', 'SUB_ADMIN'].includes(
    String(effectiveRole || '').toUpperCase()
  );
  const currentBeId = currentUser?.id || '';

  const getLinkedDistributorForUser = (user: User | undefined) => {
    if (!user || user.role !== 'DISTRIBUTOR') return undefined;
    const phone = sanitizeCreditPhone(user.mobile_number);
    const normName = (user.name || '').trim().toLowerCase();
    return (
      distributors.find((d) => user.distributor_id && d.id === user.distributor_id) ||
      distributors.find((d) => phone && sanitizeCreditPhone(d.phone) === phone) ||
      distributors.find((d) => normName && d.name.trim().toLowerCase() === normName)
    );
  };

  // Populate Party Selector from eligible Users + standalone DistributorInstitution records.
  // When activeRole === 'BILLING', strictly restrict to parties whose BE resolves to currentUser.id.
  const eligibleParties = useMemo<EligiblePartyOption[]>(() => {
    const rolePriority: Record<string, number> = {
      DISTRIBUTOR: 1,
      COMMISSION_AGENT: 2,
      SALES_EXECUTIVE: 3,
      RETAILER: 4,
    };

    const options: EligiblePartyOption[] = [];
    const representedDistributorIds = new Set<string>();
    const representedPhones = new Set<string>();
    const representedNames = new Set<string>();

    (users || []).forEach((u) => {
      if (u.is_active === false) return;
      if (u.tenant_id && u.tenant_id !== tenantId) return;
      const normalizedRole = String(u.role || '').toUpperCase();
      if (!ORDER_ELIGIBLE_USER_ROLES.has(normalizedRole)) return;

      const linkedDist = normalizedRole === 'DISTRIBUTOR' ? getLinkedDistributorForUser(u) : undefined;
      const rawBeId = u.billing_executive_id || linkedDist?.billing_executive_id || null;
      const resolvedBeId = resolveEffectiveBEId(rawBeId, users);

      if (isBillingScoped && (!currentBeId || resolvedBeId !== currentBeId)) {
        return;
      }

      if (u.distributor_id) representedDistributorIds.add(u.distributor_id);
      if (linkedDist?.id) representedDistributorIds.add(linkedDist.id);
      const cleanUserPhone = sanitizeCreditPhone(u.mobile_number);
      if (cleanUserPhone) representedPhones.add(cleanUserPhone);
      const normUserName = (u.name || '').trim().toLowerCase();
      if (normUserName) representedNames.add(normUserName);

      options.push({
        id: u.id,
        firestoreDocId: u.firestore_doc_id || null,
        kind: 'USER',
        name: u.name,
        role: normalizedRole,
        mobileNumber: u.mobile_number || linkedDist?.phone || null,
        code: resolveDisplayUserCode(u, linkedDist?.code || '—'),
        beatName: u.beat_name || linkedDist?.beat_name || null,
        billingExecutiveId: rawBeId,
        creditGateEnabled: u.credit_gate_enabled !== false,
        user: u,
        distributor: linkedDist,
      });
    });

    (distributors || []).forEach((d) => {
      if (d.phase_status === 'BLOCKED') return;
      if (d.tenant_id && d.tenant_id !== tenantId) return;
      const cleanDistPhone = sanitizeCreditPhone(d.phone);
      const normDistName = (d.name || '').trim().toLowerCase();
      if (
        representedDistributorIds.has(d.id) ||
        (cleanDistPhone && representedPhones.has(cleanDistPhone)) ||
        (normDistName && representedNames.has(normDistName))
      ) {
        return;
      }

      const resolvedBeId = resolveEffectiveBEId(d.billing_executive_id, users);
      if (isBillingScoped && (!currentBeId || resolvedBeId !== currentBeId)) {
        return;
      }

      options.push({
        id: d.id,
        kind: 'DISTRIBUTOR_ENTITY',
        name: d.name,
        role: 'DISTRIBUTOR',
        mobileNumber: d.phone || null,
        code: d.code || '—',
        beatName: d.beat_name || 'Direct / Institutional (No Beat)',
        billingExecutiveId: d.billing_executive_id || null,
        creditGateEnabled: true,
        distributor: d,
      });
    });

    return options.sort((a, b) => {
      const ra = rolePriority[a.role] ?? 9;
      const rb = rolePriority[b.role] ?? 9;
      if (ra !== rb) return ra - rb;
      return (a.name || '').localeCompare(b.name || '');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [users, distributors, tenantId, isBillingScoped, currentBeId]);

  const resolveInitialUserId = (targetId?: string): string => {
    if (targetId) {
      const directMatch = eligibleParties.find(
        (p) =>
          p.id === targetId ||
          p.firestoreDocId === targetId ||
          p.user?.distributor_id === targetId ||
          p.distributor?.id === targetId
      );
      if (directMatch) return directMatch.id;

      const distRec = distributors.find((d) => d.id === targetId);
      if (distRec) {
        const distPhone = sanitizeCreditPhone(distRec.phone);
        const distName = distRec.name.trim().toLowerCase();
        const linked = eligibleParties.find(
          (p) =>
            (distPhone && sanitizeCreditPhone(p.mobileNumber) === distPhone) ||
            (distName && p.name.trim().toLowerCase() === distName)
        );
        if (linked) return linked.id;
      }
    }
    return eligibleParties[0]?.id || '';
  };

  const [selectedUserId, setSelectedUserId] = useState<string>(() => resolveInitialUserId(initialClientId));
  const [partySearchQuery, setPartySearchQuery] = useState<string>('');
  const [isPartyDropdownOpen, setIsPartyDropdownOpen] = useState<boolean>(false);
  const partyPickerRef = useRef<HTMLDivElement | null>(null);

  const [orderDate, setOrderDate] = useState<string>(() => getTodayLocalDate());
  const [orderNotes, setOrderNotes] = useState<string>('');

  const isFieldUser = isFieldScopedRole(currentUser?.role);
  const allowedCompanies = useMemo(() => {
    const tenantScoped = (companies || []).filter((c) => !c.tenant_id || c.tenant_id === tenantId);
    return getAllowedCompaniesForUser(currentUser, tenantScoped);
  }, [companies, tenantId, currentUser]);

  const accessibleSkus = useMemo(() => {
    return getAllowedSkusForUser(currentUser, allowedCompanies, skus);
  }, [currentUser, allowedCompanies, skus]);

  const isAccessLocked = useMemo(() => {
    return isFieldUserAccessLocked(currentUser);
  }, [currentUser]);

  const [draftLines, setDraftLines] = useState<DraftLine[]>([]);

  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState<string>('ALL');
  const [skuSearchTerm, setSkuSearchTerm] = useState('');
  const [isSearchingSku, setIsSearchingSku] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uiError, setUiError] = useState<string | null>(null);
  const submitLockRef = useRef(false);
  const clientRequestIdRef = useRef<string>(generateClientRequestId('ord_be'));

  const [submittedOrder, setSubmittedOrder] = useState<Order | null>(null);
  const [submittedSplitOrders, setSubmittedSplitOrders] = useState<Order[]>([]);
  const [submittedPickups, setSubmittedPickups] = useState<SplitDispatchBreakdown[]>([]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (partyPickerRef.current && !partyPickerRef.current.contains(event.target as Node)) {
        setIsPartyDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (isOpen) {
      submitLockRef.current = false;
      setIsSubmitting(false);
      clientRequestIdRef.current = generateClientRequestId('ord_be');
      setSubmittedOrder(null);
      setSubmittedSplitOrders([]);
      setSubmittedPickups([]);
      setUiError(null);
      setOrderDate(getTodayLocalDate());
      setOrderNotes('');
      setPartySearchQuery('');
      setIsPartyDropdownOpen(false);
      setSelectedCompanyFilter('ALL');
      setSkuSearchTerm('');
      setIsSearchingSku(false);
      setSelectedUserId(resolveInitialUserId(initialClientId));
      setDraftLines([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialClientId]);

  const handleModalClose = () => {
    submitLockRef.current = false;
    setIsSubmitting(false);
    clientRequestIdRef.current = generateClientRequestId('ord_be');
    setSubmittedOrder(null);
    setSubmittedSplitOrders([]);
    setSubmittedPickups([]);
    setUiError(null);
    onClose();
  };

  const selectedUser = useMemo(() => {
    return eligibleParties.find((p) => p.id === selectedUserId) || eligibleParties[0];
  }, [eligibleParties, selectedUserId]);

  const filteredEligibleUsers = useMemo(() => {
    const q = partySearchQuery.trim().toLowerCase();
    if (!q) return eligibleParties;
    return eligibleParties.filter((p) => {
      const roleLabel = getRoleDisplayLabel(p.role).toLowerCase();
      return (
        (p.name || '').toLowerCase().includes(q) ||
        roleLabel.includes(q) ||
        (p.role || '').toLowerCase().includes(q) ||
        (p.mobileNumber || '').toLowerCase().includes(q) ||
        (p.code || '').toLowerCase().includes(q)
      );
    });
  }, [eligibleParties, partySearchQuery]);

  // Auto-resolve mapped Billing Executive (`billing_executive_id`) strictly from selected party/raiser (no fallback to unrelated or hardcoded BE)
  const resolvedBillingExecutiveId = useMemo(() => {
    if (!selectedUser) return null;
    const rawBeId =
      selectedUser.billingExecutiveId ||
      selectedUser.user?.billing_executive_id ||
      selectedUser.distributor?.billing_executive_id ||
      null;
    return resolveEffectiveBEId(rawBeId, users);
  }, [selectedUser, users]);

  const resolvedBillingExecutive = useMemo(() => {
    return users.find(
      (u) => u.id === resolvedBillingExecutiveId || u.firestore_doc_id === resolvedBillingExecutiveId
    );
  }, [users, resolvedBillingExecutiveId]);

  const isCreditTrackedParty = useMemo(() => {
    if (!selectedUser) return false;
    if (!selectedUser.creditGateEnabled) return false;
    if (selectedUser.kind === 'DISTRIBUTOR_ENTITY') return true;
    return selectedUser.user
      ? isCreditTrackedUserRole(selectedUser.user.role)
      : selectedUser.role === 'COMMISSION_AGENT' || selectedUser.role === 'DISTRIBUTOR';
  }, [selectedUser]);

  const involvedCompanies = useMemo(() => {
    const compMap = new Map<string, (typeof companies)[number]>();
    draftLines.forEach((l) => {
      const skuObj = skus.find((s) => s.id === l.sku_id);
      if (skuObj) {
        const comp = companies.find((c) => c.id === skuObj.company_id);
        if (comp) compMap.set(comp.id, comp);
      }
    });
    return Array.from(compMap.values());
  }, [draftLines, skus, companies]);

  const companySkus = useMemo(() => {
    if (selectedCompanyFilter === 'ALL') return accessibleSkus;
    return accessibleSkus.filter((s) => s.company_id === selectedCompanyFilter);
  }, [accessibleSkus, selectedCompanyFilter]);

  const filteredSkus = useMemo(() => {
    if (!skuSearchTerm.trim()) return companySkus;
    const term = skuSearchTerm.toLowerCase();
    return companySkus.filter(
      (s) =>
        s.name.toLowerCase().includes(term) ||
        s.code.toLowerCase().includes(term) ||
        s.category.toLowerCase().includes(term) ||
        (s.pack_size && s.pack_size.toLowerCase().includes(term))
    );
  }, [companySkus, skuSearchTerm]);

  const handleAddProductLine = () => {
    const addedSkuIds = new Set(draftLines.map((l) => l.sku_id));
    const nextSku =
      filteredSkus.find((s) => !addedSkuIds.has(s.id)) || filteredSkus[0] || accessibleSkus[0];
    if (!nextSku) {
      setUiError('No authorized products available under the selected Principal Company filter.');
      return;
    }
    handleAddSku(nextSku);
  };

  const handleAddSku = (sku: SKU) => {
    const existingIndex = draftLines.findIndex((l) => l.sku_id === sku.id);
    if (existingIndex >= 0) {
      setDraftLines((prev) =>
        prev.map((line, idx) =>
          idx === existingIndex
            ? { ...line, quantity: (Number(line.quantity) || 0) + 10 }
            : line
        )
      );
    } else {
      setDraftLines((prev) => [
        ...prev,
        {
          id: `line_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
          sku_id: sku.id,
          quantity: 10,
          unit_price: sku.selling_price || 0,
        },
      ]);
    }
    setSkuSearchTerm('');
    setIsSearchingSku(false);
    setUiError(null);
  };

  const handleRemoveLine = (lineId: string) => {
    setDraftLines((prev) => {
      const remaining = prev.filter((l) => l.id !== lineId);
      if (remaining.length === 0) {
        setUiError('Notice: All products removed. Please add at least one product before submitting.');
      }
      return remaining;
    });
  };

  const handleUpdateLine = (lineId: string, updates: Partial<DraftLine>) => {
    setDraftLines((prev) =>
      prev.map((l) => (l.id === lineId ? { ...l, ...updates } : l))
    );
    if (uiError) setUiError(null);
  };

  // Strict GST-Inclusive PTR calculation using each SKU's actual tax_rate
  const calculatedLines = useMemo(() => {
    return draftLines.map((line) => {
      const skuObj = skus.find((s) => s.id === line.sku_id);
      const comp = companies.find((c) => c.id === skuObj?.company_id);

      const qty = Math.max(0, Number(line.quantity) || 0);
      const rate = Math.max(0, Number(skuObj?.selling_price ?? line.unit_price) || 0);
      const grossLineTotal = Math.round(qty * rate * 100) / 100;

      const taxRate = resolveLineTaxRate({}, skuObj) ?? 0;
      const taxBreakdown = calculateInclusiveLineTaxBreakdown(grossLineTotal, taxRate);

      const isBelowCost = Boolean(skuObj?.landing_price && rate < skuObj.landing_price);

      return {
        ...line,
        unit_price: rate,
        sku: skuObj,
        company: comp,
        grossLineTotal,
        taxRate,
        gstAmount: taxBreakdown.gstAmount,
        taxableSubtotal: taxBreakdown.taxableSubtotal,
        isBelowCost,
      };
    });
  }, [draftLines, skus, companies]);

  const finalGrandTotal = Math.round(
    calculatedLines.reduce((sum, l) => sum + l.grossLineTotal, 0) * 100
  ) / 100;
  const estimatedTax = Math.round(
    Math.min(finalGrandTotal, calculatedLines.reduce((sum, l) => sum + l.gstAmount, 0)) * 100
  ) / 100;
  const taxableSubtotal = Math.round(Math.max(0, finalGrandTotal - estimatedTax) * 100) / 100;

  // Live Credit Summary strictly for CFS (COMMISSION_AGENT) & DISTRIBUTOR; bypassed for SALES_EXECUTIVE
  const liveExposure = useMemo(() => {
    if (!selectedUser || !isCreditTrackedParty) {
      return {
        partyId: selectedUser?.id || null,
        partyKind: 'UNLINKED' as const,
        partyName: selectedUser?.name || '',
        creditTracked: false,
        creditLimit: 0,
        priorUnpaidOrders: 0,
        newOrderValue: finalGrandTotal,
        totalLiability: 0,
        remainingCredit: 0,
        fundShortage: 0,
        isExceeded: false,
        recommendation: 'APPROVE' as const,
      };
    }

    const effectiveChannel =
      selectedUser.role === 'COMMISSION_AGENT' ? 'GT' : 'DISTRIBUTOR';

    return resolveOrderCreditExposure({
      order: {
        id: '__draft_be_order__',
        retailer_id: selectedUser.id,
        retailer_name_raw: selectedUser.name,
        created_by_user_id: selectedUser.user?.id || currentUser?.id || selectedUser.id,
        channel: effectiveChannel,
        order_source_role: selectedUser.role as Order['order_source_role'],
        total_amount: finalGrandTotal,
        status: 'PENDING_VERIFICATION',
      },
      retailers,
      distributors,
      users,
      orders,
      invoices,
      payments,
      defaultCreditLimit: activeTenantSettings?.credit_limit_default,
    });
  }, [
    selectedUser,
    isCreditTrackedParty,
    finalGrandTotal,
    retailers,
    distributors,
    users,
    orders,
    invoices,
    payments,
    activeTenantSettings?.credit_limit_default,
  ]);

  if (!isOpen) return null;

  const handleGenerateOrder = async () => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setIsSubmitting(true);

    try {
      if (isAccessLocked || allowedCompanies.length === 0) {
        setUiError('Zero-Trust Security: No Principal Companies are assigned to your profile.');
        return;
      }
      if (!selectedUser) {
        setUiError('Please select an active Sales Rep, CFS, or Distributor user.');
        return;
      }
      if (draftLines.length === 0) {
        setUiError('Cannot submit order: Please add at least one product SKU to the order.');
        return;
      }
      if (isFieldUser) {
        const accessibleSkuIds = new Set(accessibleSkus.map((s) => s.id));
        const hasUnauthorized = draftLines.some((l) => !accessibleSkuIds.has(l.sku_id));
        if (hasUnauthorized) {
          setUiError('Order Blocked: One or more selected products belong to an unauthorized Principal Company.');
          return;
        }
      }
      const totalQty = draftLines.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
      if (totalQty <= 0) {
        setUiError('Cannot submit order: Please ensure at least one product SKU has a quantity greater than 0.');
        return;
      }
      setUiError(null);

      const orderNumber = await fetchNextSequentialDocNumber('ORD');
      const primaryCompanyId = involvedCompanies[0]?.id || companies[0]?.id || '';
      const allCompanyIds = Array.from(new Set(involvedCompanies.map((c) => c.id)));

      const orderLines: OrderLine[] = calculatedLines.map((cl) => {
        const numQty = Math.max(0, Number(cl.quantity) || 0);
        const numRate = Math.max(0, Number(cl.unit_price) || 0);
        const landing = cl.sku?.landing_price || numRate * 0.85;
        return {
          id: `ord_line_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          tenant_id: tenantId,
          order_id: orderNumber,
          sku_id: cl.sku_id,
          sku_name: cl.sku?.name || 'Item',
          quantity: numQty,
          verified_quantity: numQty,
          unit_price: numRate,
          landing_price: landing,
          total: cl.grossLineTotal,
          discount_percentage: 0,
          discount_amount: 0,
          is_below_cost: cl.isBelowCost,
          expected_claim_total: cl.isBelowCost ? Math.max(0, (landing - numRate) * numQty) : 0,
          company_id: cl.sku?.company_id || primaryCompanyId,
          company_name: cl.company?.name || 'Principal Company',
          tax_rate: cl.taxRate,
          gst_percent: cl.taxRate,
          tax_amount: cl.gstAmount,
          gst_amount: cl.gstAmount,
          taxable_subtotal: cl.taxableSubtotal,
          is_tax_inclusive: true,
        };
      });

      // Resolve Dispatch Point automatically from Principal Company -> Dispatch Point mapping
      const firstCompanyId = allCompanyIds[0] || primaryCompanyId;
      const autoResolvedDp = resolveDispatchPointIdForCompany(
        firstCompanyId,
        companies,
        dispatchPoints
      );

      const isSalesRep = selectedUser.role === 'SALES_EXECUTIVE';
      const isCFS = selectedUser.role === 'COMMISSION_AGENT';
      const isDist = selectedUser.role === 'DISTRIBUTOR';
      const now = new Date();
      const nowFormatted: string = new Intl.DateTimeFormat('en-IN', {
                                      timeZone: 'Asia/Kolkata',
                                      dateStyle: 'medium',
                                      timeStyle: 'short',
                                      }).format(now);
      const partyGstin =
        selectedUser.distributor?.gstin ||
        retailers.find((r) => r.id === selectedUser.id)?.gstin ||
        '';

      const newOrder: Order = {
        id: `ord_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        tenant_id: tenantId,
        order_number: orderNumber,
        client_request_id: clientRequestIdRef.current,
        channel: isDist
          ? selectedUser.distributor?.channel === 'INSTITUTIONAL'
            ? 'INSTITUTIONAL'
            : 'DISTRIBUTOR'
          : 'GT',
        company_id: allCompanyIds.length === 1 ? allCompanyIds[0] : 'MULTI',
        company_ids: allCompanyIds,
        retailer_id: selectedUser.id,
        retailer_name_raw: selectedUser.name,
        beat_name:
          selectedUser.beatName ||
          (isSalesRep
            ? 'Field Sales Beat'
            : isCFS
              ? 'CFS Territory'
              : 'Direct / Institutional (No Beat)'),
        dispatch_point_id: autoResolvedDp,
        billing_executive_id: resolvedBillingExecutiveId,
        order_source_role: selectedUser.role as Order['order_source_role'],
        order_raiser_name: selectedUser.name,
        created_by_user_id: selectedUser.user?.id || currentUser?.id || selectedUser.id,
        commission_agent_id: isCFS ? selectedUser.id : null,
        commission_agent_name: isCFS ? selectedUser.name : undefined,
        order_date: orderDate || getTodayLocalDate(),
        delivery_date: orderDate || getTodayLocalDate(),
        status: isDirectBeAutoVerified ? 'VERIFIED' : 'PENDING_VERIFICATION',
        total_amount: finalGrandTotal,
        total_payable: finalGrandTotal,
        original_total_amount: finalGrandTotal,
        tax_amount: estimatedTax,
        gst_amount: estimatedTax,
        taxable_subtotal: taxableSubtotal,
        gross_subtotal: taxableSubtotal,
        is_tax_inclusive: true,
        lines: orderLines,
        has_below_cost_lines: orderLines.some((l) => l.is_below_cost),
        credit_limit_exceeded: isCreditTrackedParty ? liveExposure.isExceeded : false,
        exposure_variance: isCreditTrackedParty ? liveExposure.fundShortage : 0,
        approved_credit_limit_snapshot: isCreditTrackedParty ? liveExposure.creditLimit : 0,
        retailer_outstanding_snapshot: isCreditTrackedParty ? liveExposure.priorUnpaidOrders : 0,
        be_approval_reason: isDirectBeAutoVerified ? 'Direct BE Order' : null,
        verified_by_user_id: isDirectBeAutoVerified ? currentUser?.id || null : null,
        verified_by_name: isDirectBeAutoVerified
          ? currentUser?.name || String(effectiveRole || 'Billing Executive')
          : null,
        verified_at: isDirectBeAutoVerified ? nowFormatted : null,
        order_invoicing_type: isDirectBeAutoVerified
          ? partyGstin
            ? 'REGISTERED_GST'
            : 'UNREGISTERED_CASH'
          : undefined,
        is_locked: isDirectBeAutoVerified,
        source_type: 'BE_DIRECT',
        is_direct_be_order: true,
        notes: orderNotes.trim(),
      };

      const createdOrders = addOrder(newOrder);
      clientRequestIdRef.current = generateClientRequestId('ord_be');
      const primaryCreated = createdOrders[0] || newOrder;
      setSubmittedSplitOrders(createdOrders);
      setSubmittedPickups(getDispatchPickupBreakdown(createdOrders, companies, skus, dispatchPoints));
      setSubmittedOrder(primaryCreated);
      if (onOrderGenerated) createdOrders.forEach((o) => onOrderGenerated(o));
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div className={THEME_CLASSES.modalBackdrop}>
      <div className={`${THEME_CLASSES.modalPanel} p-6 max-w-4xl w-full space-y-5 my-6 max-h-[92vh] flex flex-col`}>
        {/* Header */}
        <div className="flex items-start justify-between pb-3 border-b border-border shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand-subtle border border-brand-border text-brand-fg flex items-center justify-center shrink-0">
              <ShoppingCart size={20} />
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className={THEME_CLASSES.heading2}>
                New Direct Order
              </h3>
              <span
                className={getStatusBadgeClasses(
                  submittedOrder?.status || (isDirectBeAutoVerified ? 'VERIFIED' : 'PENDING_VERIFICATION')
                )}
              >
                {submittedOrder?.status || (isDirectBeAutoVerified ? 'VERIFIED' : 'PENDING_VERIFICATION')}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleModalClose}
            className="p-1.5 text-fg-muted hover:text-fg hover:bg-muted rounded-lg transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {submittedOrder ? (
          <div className="p-6 bg-muted rounded-xl border border-success-border text-center space-y-4 my-auto">
            <div className="w-14 h-14 bg-success-subtle border border-success-border rounded-full flex items-center justify-center mx-auto text-success-fg">
              <CheckCircle2 size={32} />
            </div>
            <div>
              <span className={getStatusBadgeClasses(submittedOrder.status)}>
                Status: {submittedOrder.status || 'PENDING_VERIFICATION'}
              </span>
              <h4 className="text-base font-bold text-fg-emphasized mt-2">
                {submittedSplitOrders.length > 1
                  ? `${submittedSplitOrders.length} Split Orders Created Across ${submittedPickups.length} Dispatch Points`
                  : `Order ${submittedOrder.order_number} Submitted`}
              </h4>
              <p className="text-xs text-fg-muted mt-1">
                Order for <strong className="text-fg-emphasized">{selectedUser?.name}</strong> routed automatically to mapped Dispatch Point(s).
              </p>
            </div>

            <div className="p-4 bg-surface border border-border rounded-xl text-left text-xs space-y-2.5 max-w-lg mx-auto font-mono text-fg">
              {submittedPickups.length > 0 && (
                <div className="space-y-1.5 pb-2 border-b border-border">
                  <div className="text-[11px] font-bold text-info-fg font-sans">
                    Auto-Resolved Dispatch Point Breakdown:
                  </div>
                  {submittedPickups.map((loc) => (
                    <div
                      key={`${loc.dispatchPointId}_${loc.orderId}`}
                      className="p-2 rounded-lg bg-muted border border-border flex items-center justify-between text-[11px]"
                    >
                      <div>
                        <div className="font-bold text-fg-emphasized font-sans">
                          {loc.dispatchPointName} ({loc.dispatchPointCode})
                        </div>
                        <div className="text-[10px] text-fg-muted font-sans">
                          {loc.companies.map((c) => c.name).join(', ')} • {loc.skuCount} SKUs ({loc.unitsCount} pcs)
                        </div>
                      </div>
                      <div className="text-right tabular-nums">
                        <div className="text-warning-fg font-bold">{loc.orderNumber}</div>
                        <div className="text-success-fg font-bold">₹{loc.totalAmount.toLocaleString('en-IN')}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-fg-muted font-sans">Order Reference:</span>
                <span className="text-warning-fg font-bold">
                  {submittedSplitOrders.map((o) => o.order_number).join(', ') || submittedOrder.order_number}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-fg-muted font-sans">Total Payable (Incl. GST):</span>
                <span className="text-success-fg font-bold text-sm tabular-nums">
                  ₹{submittedSplitOrders.reduce((s, o) => s + (o.total_amount || 0), 0).toLocaleString('en-IN')}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-center gap-3 pt-3">
              <button
                type="button"
                onClick={handleModalClose}
                className={THEME_CLASSES.buttonSecondary}
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setSubmittedOrder(null);
                  setDraftLines([]);
                }}
                className={THEME_CLASSES.buttonPrimary}
              >
                <Plus size={14} />
                <span>New Direct Order</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto space-y-4 pr-1">
            {isAccessLocked && (
              <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl text-destructive-fg text-xs space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertCircle size={15} />
                  <span>Zero-Trust Security: No Principal Companies Assigned</span>
                </div>
                <p className="text-[11px]">
                  Your profile has 0 authorized Principal Companies. Contact your Organization Administrator to assign brand permissions.
                </p>
              </div>
            )}

            {/* 1. Party / User Selector (Active Firestore Users: SALES_EXECUTIVE, COMMISSION_AGENT, DISTRIBUTOR) */}
            <div className="bg-muted border border-border rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <Users size={16} className="text-brand-fg shrink-0" />
                  <span className="text-xs font-bold text-fg-emphasized uppercase tracking-wider">
                    Party / Field User Selection
                  </span>
                </div>
                <span className="text-[11px] text-fg-muted">
                  {eligibleParties.length} {isBillingScoped ? 'mapped buyer' : 'active registered buyer'}{eligibleParties.length === 1 ? '' : 's'}
                </span>
              </div>

              {isBillingScoped && eligibleParties.length === 0 ? (
                <div className="p-3 bg-warning-subtle border border-warning-border rounded-lg text-xs text-warning-fg flex items-center gap-2">
                  <AlertTriangle size={15} className="shrink-0" />
                  <span>No parties or field users mapped to your BE desk yet. Contact Admin.</span>
                </div>
              ) : null}

              <div ref={partyPickerRef} className="relative">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none" />
                  <input
                    type="text"
                    disabled={isBillingScoped && eligibleParties.length === 0}
                    value={
                      isPartyDropdownOpen
                        ? partySearchQuery
                        : selectedUser
                          ? `${selectedUser.name} • ${getRoleDisplayLabel(selectedUser.role)} • ${selectedUser.code}`
                          : ''
                    }
                    onFocus={() => {
                      setPartySearchQuery('');
                      setIsPartyDropdownOpen(true);
                    }}
                    onChange={(e) => {
                      setPartySearchQuery(e.target.value);
                      setIsPartyDropdownOpen(true);
                    }}
                    placeholder={
                      isBillingScoped && eligibleParties.length === 0
                        ? 'No parties or field users mapped to your BE desk yet. Contact Admin.'
                        : 'Search mapped Sales Rep, CFS, Retailer, or Distributor...'
                    }
                    className={`${THEME_CLASSES.input} w-full pl-9 pr-9 py-2 text-xs font-medium disabled:opacity-60`}
                  />
                  <button
                    type="button"
                    disabled={isBillingScoped && eligibleParties.length === 0}
                    onClick={() => {
                      if (!isPartyDropdownOpen) setPartySearchQuery('');
                      setIsPartyDropdownOpen((prev) => !prev);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg p-0.5 cursor-pointer disabled:opacity-40"
                    aria-label="Toggle party dropdown"
                  >
                    <ChevronDown size={15} />
                  </button>
                </div>

                {isPartyDropdownOpen && (
                  <div className="absolute left-0 right-0 top-full mt-1 modal-panel rounded-xl p-1.5 z-40 max-h-64 overflow-y-auto space-y-1 shadow-lg">
                    {filteredEligibleUsers.length === 0 ? (
                      <div className="p-3 text-center text-xs text-fg-muted">
                        {isBillingScoped && eligibleParties.length === 0
                          ? 'No parties or field users mapped to your BE desk yet. Contact Admin.'
                          : 'No matching mapped parties or field users found.'}
                      </div>
                    ) : (
                      filteredEligibleUsers.map((p) => {
                        const isSelected = p.id === selectedUser?.id;
                        const roleLabel = getRoleDisplayLabel(p.role);
                        const cleanMobile = p.mobileNumber ? `+91 ${sanitizeCreditPhone(p.mobileNumber) || p.mobileNumber}` : '';
                        return (
                          <button
                            key={`${p.kind}_${p.id}`}
                            type="button"
                            onClick={() => {
                              setSelectedUserId(p.id);
                              setPartySearchQuery('');
                              setIsPartyDropdownOpen(false);
                              if (uiError) setUiError(null);
                            }}
                            className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-brand-subtle border border-brand-border text-fg-emphasized'
                                : 'hover:bg-muted border border-transparent text-fg'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-fg-emphasized truncate">
                                {p.name} <span className="text-fg-muted font-normal">• {roleLabel} • <span className="font-mono font-bold text-brand-fg">{p.code}</span></span>
                              </div>
                              {cleanMobile && (
                                <div className="text-[10px] font-mono text-fg-subtle mt-0.5 tabular-nums">
                                  {cleanMobile}
                                </div>
                              )}
                            </div>
                            <span
                              className={
                                p.role === 'SALES_EXECUTIVE'
                                  ? THEME_CLASSES.badgeInfo
                                  : p.role === 'COMMISSION_AGENT'
                                    ? THEME_CLASSES.badgeBrand
                                    : THEME_CLASSES.badgeSuccess
                              }
                            >
                              {roleLabel}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* Selected Party Metadata & Mapped Billing Executive */}
              {selectedUser && (
                <div className="p-3 bg-surface rounded-lg border border-border text-xs grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <span className="text-fg-subtle block text-[10px]">Selected User &amp; Role</span>
                    <span className="font-semibold text-fg-emphasized">
                      {selectedUser.name}
                    </span>
                    <span className="block text-[10px] text-brand-fg font-medium">
                      {getRoleDisplayLabel(selectedUser.role)} ({selectedUser.role})
                    </span>
                  </div>
                  <div>
                    <span className="text-fg-subtle block text-[10px]">User Code &amp; Contact</span>
                    <span className="font-mono font-bold text-brand-fg text-[11px] block">
                      {selectedUser.code}
                    </span>
                    <span className="font-mono text-fg-muted text-[10px] tabular-nums">
                      {selectedUser.mobileNumber ? `+91 ${sanitizeCreditPhone(selectedUser.mobileNumber) || selectedUser.mobileNumber}` : 'No mobile'}
                    </span>
                  </div>
                  <div>
                    <span className="text-fg-subtle block text-[10px]">Mapped Billing Executive</span>
                    <span className="font-semibold text-fg-emphasized block">
                      {resolvedBillingExecutive?.name || 'Unassigned'}
                    </span>
                    <span className="font-mono font-bold text-[10px] text-brand-fg">
                      {resolvedBillingExecutive ? resolveDisplayUserCode(resolvedBillingExecutive, 'BE') : 'No BE mapped'}
                    </span>
                  </div>
                  <div>
                    <span className="text-fg-subtle block text-[10px]">Credit Governance</span>
                    {isCreditTrackedParty ? (
                      <span className={`${THEME_CLASSES.badgeBrand} mt-0.5`}>
                        <ShieldCheck size={11} /> Credit Gate Active
                      </span>
                    ) : (
                      <span className={`${THEME_CLASSES.badgeNeutral} mt-0.5`}>
                        Sales Rep • No Credit Limit
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* 2. Live Credit Summary (Strictly for CFS & Distributors only) */}
              {selectedUser && isCreditTrackedParty && (
                <div className="space-y-2.5">
                  <div className="p-3 bg-surface rounded-lg border border-border text-xs grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div>
                      <span className="text-fg-subtle block text-[10px]">Credit Limit</span>
                      <span className="text-fg-emphasized font-mono tabular-nums font-bold">
                        ₹{liveExposure.creditLimit.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div>
                      <span className="text-fg-subtle block text-[10px]">Prior Unpaid Orders</span>
                      <span className="text-warning-fg font-mono tabular-nums font-semibold">
                        ₹{liveExposure.priorUnpaidOrders.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div>
                      <span className="text-fg-subtle block text-[10px]">Projected Liability</span>
                      <span className={`font-mono tabular-nums font-bold ${liveExposure.isExceeded ? 'text-destructive-fg' : 'text-info-fg'}`}>
                        ₹{liveExposure.totalLiability.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div>
                      <span className="text-fg-subtle block text-[10px]">Remaining Credit</span>
                      <span className={`font-mono tabular-nums font-bold ${liveExposure.remainingCredit === 0 && liveExposure.totalLiability > 0 ? 'text-destructive-fg' : 'text-success-fg'}`}>
                        ₹{liveExposure.remainingCredit.toLocaleString('en-IN')}
                      </span>
                    </div>
                  </div>

                  {liveExposure.isExceeded && (
                    <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-lg text-xs text-destructive-fg flex items-start gap-2.5">
                      <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="font-bold flex items-center gap-2 flex-wrap">
                          <span>Credit Limit Exceeded by ₹{liveExposure.fundShortage.toLocaleString('en-IN')}</span>
                          <span className={getStatusBadgeClasses('PENDING')}>Non-Blocking Warning</span>
                        </div>
                        <p className="text-[11px] opacity-90">
                          Projected Liability ₹{liveExposure.totalLiability.toLocaleString('en-IN')} exceeds Credit Limit ₹{liveExposure.creditLimit.toLocaleString('en-IN')}. Order will flag for BE review.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 3. Order Date & Notes */}
            <div className="bg-muted border border-border rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-fg-muted mb-1 font-medium">
                  Order Date
                </label>
                <input
                  type="date"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full py-1.5 px-2.5`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-fg-muted mb-1 font-medium">
                  Order Notes
                </label>
                <input
                  type="text"
                  placeholder="Optional delivery or reference notes..."
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full py-1.5 px-2.5`}
                />
              </div>
            </div>

            {/* 4. SKU Search & Quantity Grid (GST-Inclusive PTR + SKU-wise tax_rate) */}
            <div
              className={`bg-muted border ${
                uiError && draftLines.length === 0 ? 'border-destructive-solid' : 'border-border'
              } rounded-xl p-3.5 space-y-3`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-1.5">
                    <Layers size={15} className="text-brand-fg" />
                    <span>SKU Search &amp; Quantity Grid ({draftLines.length} Items)</span>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-1">
                  <div className="sm:col-span-4">
                    <label className="block text-[10px] text-fg-muted mb-1 font-medium">
                      Filter by Principal Company
                    </label>
                    <select
                      value={selectedCompanyFilter}
                      onChange={(e) => {
                        setSelectedCompanyFilter(e.target.value);
                        setSkuSearchTerm('');
                        setIsSearchingSku(false);
                        setUiError(null);
                      }}
                      className={`${THEME_CLASSES.select} w-full py-1.5`}
                    >
                      <option value="ALL">All Companies ({accessibleSkus.length} SKUs)</option>
                      {allowedCompanies.map((c) => {
                        const count = accessibleSkus.filter((s) => s.company_id === c.id).length;
                        return (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.code}) — {count} SKUs
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="sm:col-span-5 relative">
                    <label className="block text-[10px] text-fg-muted mb-1 font-medium">
                      Search SKU (Name / Code / Pack)
                    </label>
                    <div className="relative">
                      <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle" />
                      <input
                        type="text"
                        placeholder={
                          selectedCompanyFilter !== 'ALL'
                            ? `Search ${allowedCompanies.find((c) => c.id === selectedCompanyFilter)?.code || 'Company'} SKUs...`
                            : 'Search products by name, code...'
                        }
                        value={skuSearchTerm}
                        onChange={(e) => {
                          setSkuSearchTerm(e.target.value);
                          setIsSearchingSku(true);
                          setUiError(null);
                        }}
                        onFocus={() => setIsSearchingSku(true)}
                        className={`${THEME_CLASSES.input} w-full pl-8 pr-7 py-1.5`}
                      />
                      {skuSearchTerm && (
                        <button
                          type="button"
                          onClick={() => {
                            setSkuSearchTerm('');
                            setIsSearchingSku(false);
                          }}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg cursor-pointer"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>

                    {isSearchingSku && (
                      <div className="absolute left-0 right-0 top-full mt-1 modal-panel rounded-xl p-1.5 z-30 max-h-60 overflow-y-auto space-y-1 shadow-lg">
                        <div className="flex items-center justify-between px-2 py-1 text-[10px] text-fg-muted border-b border-border">
                          <span>
                            {filteredSkus.length} product{filteredSkus.length === 1 ? '' : 's'} available
                          </span>
                          <button
                            type="button"
                            onClick={() => setIsSearchingSku(false)}
                            className="text-fg-muted hover:text-fg text-[10px] cursor-pointer"
                          >
                            Close
                          </button>
                        </div>
                        {filteredSkus.length === 0 ? (
                          <div className="p-3 text-center text-xs text-fg-muted">
                            No matching products found.
                          </div>
                        ) : (
                          filteredSkus.map((sku) => {
                            const comp = companies.find((c) => c.id === sku.company_id);
                            const skuTaxRate = resolveLineTaxRate({}, sku) ?? 0;
                            return (
                              <div
                                key={sku.id}
                                onClick={() => handleAddSku(sku)}
                                className="p-2 hover:bg-brand-muted rounded-lg cursor-pointer text-xs flex items-center justify-between transition-colors border border-transparent hover:border-brand-border"
                              >
                                <div>
                                  <div className="font-semibold text-fg-emphasized flex items-center gap-1.5 flex-wrap">
                                    <span>{sku.name}</span>
                                    <span className={THEME_CLASSES.badgeBrand}>{comp?.code || 'COMP'}</span>
                                    <span className={THEME_CLASSES.badgeInfo}>GST {skuTaxRate}%</span>
                                  </div>
                                  <div className="text-[10px] text-fg-muted font-mono mt-0.5">
                                    {sku.code} • Pack: {sku.pack_size || 'Std'} • MRP ₹{sku.mrp}
                                  </div>
                                </div>
                                <div className="text-right pl-2 shrink-0">
                                  <div className="text-success-fg font-bold tabular-nums">₹{sku.selling_price}</div>
                                  <span className="text-[10px] text-brand-fg font-semibold inline-flex items-center gap-0.5">
                                    <Plus size={10} /> Add
                                  </span>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>

                  <div className="sm:col-span-3 flex items-end">
                    <button
                      type="button"
                      onClick={handleAddProductLine}
                      className={`${THEME_CLASSES.buttonPrimary} w-full h-[34px]`}
                    >
                      <Plus size={14} />
                      <span>Add Product</span>
                    </button>
                  </div>
                </div>
              </div>

              {draftLines.length === 0 ? (
                <div className="p-8 text-center bg-surface border border-dashed border-border rounded-xl space-y-2">
                  <ShoppingCart size={28} className="mx-auto text-fg-subtle" />
                  <p className="text-xs font-semibold text-fg-emphasized">No products added to this order yet</p>
                </div>
              ) : (
                <div className="overflow-x-auto bg-surface border border-border rounded-xl p-2 space-y-2">
                  <table className="w-full text-left text-xs text-fg">
                    <thead className="bg-muted text-fg-muted text-[11px] font-semibold uppercase">
                      <tr>
                        <th className="p-2.5 min-w-[240px]">SKU Product</th>
                        <th className="p-2.5 w-24 text-center">Quantity</th>
                        <th className="p-2.5 w-28 text-right">PTR Rate (₹)</th>
                        <th className="p-2.5 w-20 text-center">GST %</th>
                        <th className="p-2.5 w-32 text-right">Line Total (₹)</th>
                        <th className="p-2.5 w-14 text-center">Remove</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {calculatedLines.map((line) => (
                        <tr key={line.id} className="hover:bg-muted/50">
                          <td className="p-2.5">
                            <div className="space-y-0.5">
                              <div className="font-semibold text-fg-emphasized flex items-center gap-1.5 flex-wrap text-xs">
                                <span>{line.sku?.name || 'Selected Product'}</span>
                                <span className={THEME_CLASSES.badgeBrand}>
                                  {line.company?.code || 'COMP'}
                                </span>
                              </div>
                              <div className="text-[10px] text-fg-muted flex flex-wrap items-center gap-1.5 font-mono">
                                <span>{line.sku?.code}</span>
                                <span>•</span>
                                <span>Pack: {line.sku?.pack_size || 'Std'}</span>
                                <span>•</span>
                                <span>MRP ₹{line.sku?.mrp}</span>
                              </div>
                            </div>
                          </td>

                          <td className="p-2.5 text-center">
                            <input
                              type="number"
                              min={1}
                              value={line.quantity === '' ? '' : line.quantity}
                              onChange={(e) => {
                                const raw = e.target.value;
                                handleUpdateLine(line.id, {
                                  quantity: raw === '' ? '' : Math.max(1, Number(raw) || 1),
                                });
                              }}
                              className={`${THEME_CLASSES.input} w-20 py-1 px-2 text-center font-bold font-mono tabular-nums`}
                            />
                          </td>

                          <td className="p-2.5 text-right font-mono tabular-nums">
                            <span className="font-semibold text-fg-emphasized">
                              ₹{Number(line.unit_price).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                            </span>
                          </td>

                          <td className="p-2.5 text-center">
                            <span className={THEME_CLASSES.badgeInfo}>{line.taxRate}%</span>
                          </td>

                          <td className="p-2.5 text-right font-mono tabular-nums">
                            <div className="font-bold text-fg-emphasized">
                              ₹{line.grossLineTotal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                            </div>
                            <div className="text-[10px] text-fg-muted">
                              Incl. ₹{line.gstAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })} GST
                            </div>
                          </td>

                          <td className="p-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveLine(line.id)}
                              className="p-1.5 text-fg-muted hover:text-destructive-fg hover:bg-destructive-subtle rounded-lg transition-colors cursor-pointer"
                              title="Remove product from order"
                            >
                              <Trash2 size={15} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 px-2 border-t border-border text-xs">
                    <span className="text-fg-muted font-mono tabular-nums text-[11px]">
                      {draftLines.length} SKU{draftLines.length === 1 ? '' : 's'} •{' '}
                      {draftLines.reduce((s, l) => s + (Number(l.quantity) || 0), 0)} Total Units
                    </span>
                    <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-[11px]">
                      <span className="text-fg-muted">
                        Taxable Subtotal: <strong className="text-fg">₹{taxableSubtotal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
                      </span>
                      <span className="text-fg-muted">
                        Included GST: <strong className="text-fg">₹{estimatedTax.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
                      </span>
                      <span className="text-fg-emphasized text-xs font-bold">
                        Total Payable (Incl. GST): <span className="text-success-fg">₹{finalGrandTotal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Modal Actions Footer */}
        {!submittedOrder && (
          <div className="space-y-2 pt-3 border-t border-border shrink-0">
            {uiError && (
              <div className="bg-destructive-subtle border border-destructive-border rounded-xl p-2.5 px-3 flex items-center justify-between text-destructive-fg text-xs">
                <div className="flex items-center gap-2">
                  <AlertCircle size={15} className="shrink-0" />
                  <span className="font-semibold">{uiError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setUiError(null)}
                  className="text-xs font-bold opacity-80 hover:opacity-100 px-1 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="text-xs text-fg-muted">
                Entered by: <strong className="text-fg-emphasized">{currentUser?.name || 'Billing Executive'}</strong>
                {selectedUser && (
                  <>
                    {' '}• On behalf of: <strong className="text-fg-emphasized">{selectedUser.name}</strong>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2.5 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={handleModalClose}
                  className={`${THEME_CLASSES.buttonSecondary} flex-1 sm:flex-initial py-2`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleGenerateOrder}
                  disabled={isSubmitting || isAccessLocked || allowedCompanies.length === 0 || !selectedUser}
                  className={`${THEME_CLASSES.buttonPrimary} flex-1 sm:flex-initial py-2`}
                >
                  <CheckCircle2 size={14} />
                  <span>
                    {isSubmitting
                      ? 'Submitting...'
                      : isAccessLocked
                        ? 'Access Restricted (0 Brands)'
                        : 'Submit Order'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
