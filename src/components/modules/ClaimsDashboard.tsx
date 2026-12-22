import React, { useMemo, useState } from 'react';
import { useAppStore } from '../../data/store';
import { Claim, ClaimStatus, UserRole } from '../../types';
import { KPICard } from '../common/KPICard';
import { PageHeader } from '../common/PageHeader';
import { formatINR } from '../../utils/currency';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import {
  findUnclaimedEligibleInvoiceLines,
  isClaimLeakageFlagged,
} from '../../utils/claimAccrual';
import { getDepotAvailableStockMap } from '../../utils/stockAvailability';
import {
  FileCheck2,
  AlertTriangle,
  Building,
  CheckCircle2,
  Search,
  Filter,
  ShieldAlert,
  Plus,
  Download,
  ChevronDown,
  ChevronRight,
  Trash2,
  X,
  ImagePlus,
  Ban,
} from 'lucide-react';

const CLAIM_MANAGE_ROLES: UserRole[] = ['ADMIN', 'SUB_ADMIN', 'BILLING'];
const CLAIM_CREATE_ROLES: UserRole[] = ['ADMIN', 'SUB_ADMIN', 'BILLING', 'DISPATCHER'];

type ClaimFormOption = 'DAMAGE_EXPIRY' | 'TRANSIT_SHORTAGE' | 'PRICE_DIFFERENCE' | 'PROMOTIONAL';

interface DraftClaimLine {
  id: string;
  sku_id: string;
  quantity: string;
  rate_per_unit: string;
  reason: string;
}

const isSafeImageUrl = (url?: string): boolean =>
  typeof url === 'string' &&
  (url.startsWith('data:image/') || url.startsWith('https://') || url.startsWith('http://'));

const sanitizeCsvCell = (value: string | number | boolean | null | undefined): string => {
  if (value === null || value === undefined) return '""';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
};

const downloadPrincipalAnnexureCsv = (
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
) => {
  const csvContent = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((r) => r.map(sanitizeCsvCell).join(',')),
  ].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const makeDraftLine = (): DraftClaimLine => ({
  id: `dl_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
  sku_id: '',
  quantity: '1',
  rate_per_unit: '',
  reason: '',
});

const getDateSlug = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export const ClaimsDashboard: React.FC = () => {
  const {
    activeTenant,
    activeTenantSettings,
    currentUser,
    activeRole,
    companies,
    dispatchPoints,
    stockLedger,
    claims,
    invoices,
    orders,
    skus,
    createMultiSkuClaim,
    settleOrUpdateClaim,
    logClaimExportAudit,
  } = useAppStore();

  const resolvedRole: UserRole | null = currentUser?.role || activeRole || null;
  const isAuthenticated = Boolean(currentUser && activeTenant && currentUser.tenant_id === activeTenant.id);
  const canCreateClaim = isAuthenticated && resolvedRole !== null && CLAIM_CREATE_ROLES.includes(resolvedRole);
  const canManageClaim = isAuthenticated && resolvedRole !== null && CLAIM_MANAGE_ROLES.includes(resolvedRole);
  const canExportClaims = canManageClaim;
  const isDispatcherOnly = resolvedRole === 'DISPATCHER';

  const [filterCompany, setFilterCompany] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedClaimId, setExpandedClaimId] = useState<string | null>(null);
  const [selectedClaimIds, setSelectedClaimIds] = useState<string[]>([]);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Multi-SKU Claim Modal state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [formCompanyId, setFormCompanyId] = useState<string>('');
  const [formDispatchPointId, setFormDispatchPointId] = useState<string>('');
  const [formOption, setFormOption] = useState<ClaimFormOption>('DAMAGE_EXPIRY');
  const [formSourceRef, setFormSourceRef] = useState<string>('');
  const [formDeductStock, setFormDeductStock] = useState<boolean>(true);
  const [formNotes, setFormNotes] = useState<string>('');
  const [formProofUrls, setFormProofUrls] = useState<string[]>([]);
  const [formLines, setFormLines] = useState<DraftClaimLine[]>([makeDraftLine()]);
  const [formError, setFormError] = useState<string | null>(null);

  // Settlement / Rejection Modal state
  const [actionModal, setActionModal] = useState<{
    mode: 'SETTLE' | 'REJECT';
    claim: Claim;
  } | null>(null);
  const [cnNumber, setCnNumber] = useState('');
  const [cnDate, setCnDate] = useState(getDateSlug());
  const [approvedAmt, setApprovedAmt] = useState('');
  const [settledAmt, setSettledAmt] = useState('');
  const [shortClaimReason, setShortClaimReason] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [actionModalError, setActionModalError] = useState<string | null>(null);

  const recoverableDays = Math.max(1, Number(activeTenantSettings.claim_recoverable_days) || 45);

  const showToast = (type: 'success' | 'error', message: string) => {
    setActionFeedback({ type, message });
    setTimeout(() => setActionFeedback(null), 5000);
  };

  // Evaluate live leakage flag per claim (stored flag OR breached recoverable aging window)
  const enrichedClaims = useMemo(
    () =>
      (claims || []).map((c) => {
        const refDate = c.raised_date || c.submitted_date;
        const elapsedDays = refDate
          ? Math.max(0, Math.floor((Date.now() - new Date(refDate).getTime()) / 86400000))
          : 0;
        const liveLeakage =
          c.status !== 'SETTLED' &&
          c.status !== 'REJECTED' &&
          (Boolean(c.is_leakage_flagged) || isClaimLeakageFlagged(c, recoverableDays));
        return {
          ...c,
          _liveLeakage: liveLeakage,
          _elapsedDays: Number.isFinite(elapsedDays) ? elapsedDays : 0,
        };
      }),
    [claims, recoverableDays]
  );

  // Detect invoiced lines eligible for backend margin / below-landing claims with no matching claim
  const unclaimedMarginItems = useMemo(
    () =>
      findUnclaimedEligibleInvoiceLines(invoices || [], orders || [], skus || [], claims || []).filter(
        (item) => filterCompany === 'ALL' || item.company_id === filterCompany
      ),
    [invoices, orders, skus, claims, filterCompany]
  );

  const unclaimedMarginTotal = unclaimedMarginItems.reduce(
    (sum, item) => sum + item.expected_claim_amount,
    0
  );

  // Filter claims
  const filteredClaims = enrichedClaims.filter((c) => {
    if (filterCompany !== 'ALL' && c.company_id !== filterCompany) return false;
    if (filterStatus !== 'ALL' && c.status !== filterStatus) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        c.claim_number.toLowerCase().includes(q) ||
        c.sku_name.toLowerCase().includes(q) ||
        c.company_name.toLowerCase().includes(q) ||
        (c.credit_note_number || '').toLowerCase().includes(q) ||
        (c.source_reference_ids || []).some((ref) => ref.toLowerCase().includes(q)) ||
        (c.lines || []).some(
          (l) => l.sku_name.toLowerCase().includes(q) || (l.sku_code || '').toLowerCase().includes(q)
        )
      );
    }
    return true;
  });

  // KPI Metrics
  const totalClaimAmount = filteredClaims.reduce((sum, c) => sum + c.claim_amount, 0);
  const settledClaimAmount = filteredClaims
    .filter((c) => c.status === 'SETTLED')
    .reduce((sum, c) => sum + (c.settled_amount ?? c.claim_amount), 0);
  const settledClaimsCount = filteredClaims.filter((c) => c.status === 'SETTLED').length;
  const openClaimsCount = filteredClaims.filter((c) => c.status !== 'SETTLED' && c.status !== 'REJECTED').length;
  const overdueClaimCount = filteredClaims.filter((c) => c._liveLeakage).length;
  const leakageFlaggedCount = overdueClaimCount + unclaimedMarginItems.length;

  // Depot Stock Map for Multi-SKU Modal
  const depotStockMap = useMemo(() => {
    if (!formDispatchPointId) return {};
    return getDepotAvailableStockMap(formDispatchPointId, stockLedger || [], orders || []);
  }, [formDispatchPointId, stockLedger, orders]);

  const companySkus = useMemo(
    () => (skus || []).filter((s) => !formCompanyId || s.company_id === formCompanyId),
    [skus, formCompanyId]
  );

  const selectedSkuIdsInForm = useMemo(
    () => new Set(formLines.map((l) => l.sku_id).filter(Boolean)),
    [formLines]
  );

  const draftClaimTotal = useMemo(
    () =>
      Math.round(
        formLines.reduce((sum, l) => {
          const qty = Number(l.quantity) || 0;
          const rate = Number(l.rate_per_unit) || 0;
          return sum + Math.max(0, qty) * Math.max(0, rate);
        }, 0) * 100
      ) / 100,
    [formLines]
  );

  const openCreateModal = () => {
    const initialCompany = filterCompany !== 'ALL' ? filterCompany : companies[0]?.id || '';
    setFormCompanyId(initialCompany);
    setFormDispatchPointId(dispatchPoints[0]?.id || '');
    setFormOption('DAMAGE_EXPIRY');
    setFormSourceRef('');
    setFormDeductStock(true);
    setFormNotes('');
    setFormProofUrls([]);
    setFormLines([makeDraftLine()]);
    setFormError(null);
    setIsCreateModalOpen(true);
  };

  const resolveDefaultRateForSku = (skuId: string, option: ClaimFormOption): string => {
    const sku = (skus || []).find((s) => s.id === skuId);
    if (!sku) return '';
    if (option === 'DAMAGE_EXPIRY' || option === 'TRANSIT_SHORTAGE') {
      const rate = Number(sku.landing_price ?? sku.pts ?? 0);
      return rate > 0 ? rate.toFixed(2) : '';
    }
    const marginRate = Number(sku.expected_claim_per_unit || 0);
    if (marginRate > 0) return marginRate.toFixed(2);
    const landing = Number(sku.landing_price ?? sku.pts ?? 0);
    return landing > 0 ? landing.toFixed(2) : '';
  };

  const handleProofUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    files.forEach((file) => {
      if (!file.type.startsWith('image/')) {
        setFormError('Only image files (PNG, JPG, WebP) are allowed as photo proof.');
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        setFormError(`"${file.name}" exceeds the 2 MB photo size limit.`);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        if (isSafeImageUrl(result)) {
          setFormProofUrls((prev) => [...prev.slice(0, 4), result]);
        }
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  };

  const handleSubmitMultiSkuClaim = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!formCompanyId) {
      setFormError('Please select a Principal Company.');
      return;
    }

    const mappedClaimType: 'DAMAGE_EXPIRY' | 'PRICE_DIFFERENCE' | 'PROMOTIONAL' =
      formOption === 'TRANSIT_SHORTAGE' ? 'DAMAGE_EXPIRY' : formOption;
    const mappedSourceType: 'DAMAGE_STOCK' | 'INWARD_VARIANCE' | 'MANUAL' =
      formOption === 'DAMAGE_EXPIRY'
        ? 'DAMAGE_STOCK'
        : formOption === 'TRANSIT_SHORTAGE'
        ? 'INWARD_VARIANCE'
        : 'MANUAL';

    const validLines = formLines.filter((l) => l.sku_id);
    if (validLines.length === 0) {
      setFormError('Select at least one SKU line item.');
      return;
    }

    const res = createMultiSkuClaim({
      tenantId: activeTenant?.id,
      companyId: formCompanyId,
      companyName: companies.find((c) => c.id === formCompanyId)?.name,
      dispatchPointId: formDispatchPointId || undefined,
      claimType: mappedClaimType,
      sourceType: mappedSourceType,
      sourceReferenceIds: formSourceRef.trim() ? formSourceRef.split(',').map((s) => s.trim()).filter(Boolean) : [],
      proofImageUrls: formProofUrls,
      notes: formNotes,
      deductFromDepotStock: mappedClaimType === 'DAMAGE_EXPIRY' ? formDeductStock : false,
      performedByUserId: currentUser?.id,
      lines: validLines.map((l) => ({
        sku_id: l.sku_id,
        quantity: Number(l.quantity) || 0,
        rate_per_unit: Number(l.rate_per_unit) || 0,
        reason: l.reason,
      })),
    });

    if (!res.success) {
      setFormError(res.error || 'Could not raise claim.');
      return;
    }

    setIsCreateModalOpen(false);
    showToast(
      'success',
      `Claim ${res.claim?.claim_number} raised (${formatINR(res.claim?.claim_amount || 0)})${
        mappedClaimType === 'DAMAGE_EXPIRY' && formDeductStock ? ' — depot stock deducted.' : '.'
      }`
    );
  };

  const openSettleModal = (claim: Claim) => {
    setCnNumber(claim.credit_note_number || '');
    setCnDate(claim.credit_note_date || getDateSlug());
    setApprovedAmt(String(claim.approved_amount ?? claim.claim_amount));
    setSettledAmt(String(claim.settled_amount ?? claim.claim_amount));
    setShortClaimReason(claim.short_claim_reason || '');
    setRejectionReason('');
    setActionModalError(null);
    setActionModal({ mode: 'SETTLE', claim });
  };

  const openRejectModal = (claim: Claim) => {
    setRejectionReason(claim.rejection_reason || '');
    setActionModalError(null);
    setActionModal({ mode: 'REJECT', claim });
  };

  const handleConfirmActionModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    setActionModalError(null);

    if (actionModal.mode === 'SETTLE') {
      const res = settleOrUpdateClaim({
        claimId: actionModal.claim.id,
        status: 'SETTLED',
        credit_note_number: cnNumber,
        credit_note_date: cnDate,
        approved_amount: Number(approvedAmt),
        settled_amount: Number(settledAmt),
        short_claim_reason: shortClaimReason,
      });
      if (!res.success) {
        setActionModalError(res.error || 'Failed to settle claim.');
        return;
      }
      setActionModal(null);
      showToast('success', `Claim ${actionModal.claim.claim_number} settled via CN #${cnNumber.trim()}.`);
    } else {
      const res = settleOrUpdateClaim({
        claimId: actionModal.claim.id,
        status: 'REJECTED',
        rejection_reason: rejectionReason,
      });
      if (!res.success) {
        setActionModalError(res.error || 'Failed to reject claim.');
        return;
      }
      setActionModal(null);
      showToast('success', `Claim ${actionModal.claim.claim_number} marked as rejected.`);
    }
  };

  const handleStatusStep = (claimId: string, nextStatus: ClaimStatus, claimNumber: string) => {
    const res = settleOrUpdateClaim({ claimId, status: nextStatus });
    if (!res.success) {
      showToast('error', res.error || 'Could not update claim status.');
      return;
    }
    showToast('success', `Claim ${claimNumber} moved to ${nextStatus.replace(/_/g, ' ')}.`);
  };

  const handleToggleSelectClaim = (claimId: string) => {
    setSelectedClaimIds((prev) =>
      prev.includes(claimId) ? prev.filter((id) => id !== claimId) : [...prev, claimId]
    );
  };

  const handleToggleSelectAll = () => {
    const visibleIds = filteredClaims.map((c) => c.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedClaimIds.includes(id));
    if (allSelected) {
      setSelectedClaimIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedClaimIds(Array.from(new Set([...selectedClaimIds, ...visibleIds])));
    }
  };

  const handleExportPrincipalAnnexure = () => {
    if (!canExportClaims) {
      showToast('error', 'You do not have permission to export claim annexures.');
      return;
    }

    const targets =
      selectedClaimIds.length > 0
        ? filteredClaims.filter((c) => selectedClaimIds.includes(c.id))
        : filteredClaims;

    if (targets.length === 0) {
      showToast('error', 'No claims available to export for the current selection.');
      return;
    }

    const skuById = new Map((skus || []).map((s) => [s.id, s]));
    const headers = [
      'Claim No.',
      'Raised Date',
      'Principal Company',
      'Claim Type',
      'Invoice / Challan Ref',
      'SKU Code',
      'SKU Name',
      'Qty',
      'Landing Rate (₹)',
      'Selling Rate (₹)',
      'Backend Margin Rate (₹)',
      'Claim Rate/Unit (₹)',
      'Total Claim Amount (₹)',
      'Status',
      'Credit Note No.',
      'Settled Amount (₹)',
    ];

    const sortedTargets = [...targets].sort((a, b) => a.claim_number.localeCompare(b.claim_number));
    const rows: Array<Array<string | number>> = [];

    sortedTargets.forEach((c) => {
      const refStr = (c.source_reference_ids && c.source_reference_ids.length > 0)
        ? c.source_reference_ids.join('; ')
        : c.invoice_id || '—';
      const raisedStr = c.raised_date ? c.raised_date.slice(0, 10) : '—';
      const lines =
        c.lines && c.lines.length > 0
          ? c.lines
          : [
              {
                sku_id: c.sku_id,
                sku_code: skuById.get(c.sku_id)?.code || '',
                sku_name: c.sku_name,
                quantity: c.quantity,
                landing_price: skuById.get(c.sku_id)?.landing_price ?? 0,
                selling_rate: skuById.get(c.sku_id)?.selling_price ?? 0,
                backend_margin_rate: skuById.get(c.sku_id)?.backend_margin_rate,
                rate_per_unit: c.rate_per_unit,
                line_claim_amount: c.claim_amount,
              },
            ];

      lines.forEach((line, idx) => {
        const masterSku = skuById.get(line.sku_id);
        rows.push([
          c.claim_number,
          raisedStr,
          c.company_name,
          c.claim_type,
          refStr,
          line.sku_code || masterSku?.code || '—',
          line.sku_name,
          line.quantity,
          Number(line.landing_price ?? masterSku?.landing_price ?? 0).toFixed(2),
          Number(line.selling_rate ?? masterSku?.selling_price ?? 0).toFixed(2),
          line.backend_margin_rate !== undefined && line.backend_margin_rate !== null
            ? Number(line.backend_margin_rate).toFixed(2)
            : masterSku?.backend_margin_rate !== undefined
            ? Number(masterSku.backend_margin_rate).toFixed(2)
            : '—',
          Number(line.rate_per_unit || 0).toFixed(2),
          Number(line.line_claim_amount || 0).toFixed(2),
          c.status,
          c.credit_note_number || '—',
          idx === 0 && c.settled_amount !== undefined ? Number(c.settled_amount).toFixed(2) : '',
        ]);
      });
    });

    const uniqueCompIds = Array.from(new Set(sortedTargets.map((c) => c.company_id)));
    const companySlug =
      uniqueCompIds.length === 1
        ? (companies.find((co) => co.id === uniqueCompIds[0])?.code || 'COMPANY').replace(/[^A-Za-z0-9_-]/g, '_')
        : 'All';
    const fileName = `Principal_Claim_Annexure_${companySlug}_${getDateSlug()}.csv`;

    downloadPrincipalAnnexureCsv(fileName, headers, rows);
    logClaimExportAudit({
      companyId: uniqueCompIds.length === 1 ? uniqueCompIds[0] : 'ALL',
      claimCount: sortedTargets.length,
      claimNumbers: sortedTargets.map((c) => c.claim_number),
    });
    showToast('success', `Exported ${sortedTargets.length} claim(s) to ${fileName} (audit logged).`);
  };

  if (!isAuthenticated) {
    return (
      <div className={`${THEME_CLASSES.card} p-8 text-center text-sm text-fg-muted`}>
        Sign in with an authorized account to view Claims &amp; Margin Recovery records.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Unified Module Header */}
      <PageHeader
        icon={FileCheck2}
        title="Principal Company Claims & Scheme Margin Recovery"
        subtitle={`Auto-leakage flag active: open claims older than ${recoverableDays} days and invoiced backend-margin SKUs without a matching claim are flagged automatically.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className={THEME_CLASSES.badgePending}>
              <ShieldAlert size={13} /> Window: {recoverableDays}d
            </span>
            {canExportClaims && (
              <button
                type="button"
                onClick={handleExportPrincipalAnnexure}
                className={THEME_CLASSES.buttonSecondary}
              >
                <Download size={14} /> Export for Principal Company
                {selectedClaimIds.length > 0 ? ` (${selectedClaimIds.length})` : ''}
              </button>
            )}
            {canCreateClaim && (
              <button
                type="button"
                onClick={openCreateModal}
                className={THEME_CLASSES.buttonPrimary}
              >
                <Plus size={14} /> Raise Multi-SKU Claim
              </button>
            )}
          </div>
        }
      />

      {actionFeedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            actionFeedback.type === 'success'
              ? 'bg-success-subtle border-success-border text-success-fg'
              : 'bg-destructive-subtle border-destructive-border text-destructive-fg'
          }`}
        >
          <span>{actionFeedback.message}</span>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Total Claims Receivable"
          value={formatINR(totalClaimAmount)}
          delta={{ value: `${openClaimsCount} open`, isPositive: openClaimsCount === 0, label: 'pending settlement' }}
          icon={FileCheck2}
          subtext="From principal companies"
          accentColor="#f59e0b"
        />
        <KPICard
          title="Settled & Recovered"
          value={formatINR(settledClaimAmount)}
          delta={{ value: `${settledClaimsCount} settled`, isPositive: true, label: 'credit notes received' }}
          icon={CheckCircle2}
          subtext="Bank/credit settled"
          accentColor="#059669"
        />
        <KPICard
          title="Auto-Leakage Risk Flags"
          value={leakageFlaggedCount}
          delta={{
            value: `${overdueClaimCount} overdue · ${unclaimedMarginItems.length} unclaimed`,
            isPositive: leakageFlaggedCount === 0,
            label: 'risk items',
          }}
          icon={AlertTriangle}
          subtext={unclaimedMarginTotal > 0 ? `${formatINR(unclaimedMarginTotal)} unclaimed invoiced` : `Window: ${recoverableDays} days`}
          badge="Audit Flag"
          accentColor="#e11d48"
        />
        <KPICard
          title="Principal Companies Tracked"
          value={companies.length}
          delta={{ value: `${companies.length} active`, isPositive: true, label: 'configured in tenant' }}
          icon={Building}
          subtext="C&F / SS / TCD principals"
        />
      </div>

      {/* Leakage Safeguard Banner */}
      {leakageFlaggedCount > 0 && (
        <div className="p-4 bg-destructive-subtle border border-destructive-border rounded-xl space-y-3 text-xs">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-destructive-emph text-destructive-fg border border-destructive-border flex items-center justify-center shrink-0">
              <AlertTriangle size={20} />
            </div>
            <div>
              <div className="font-bold text-fg-emphasized text-sm">
                Auto-Leakage Safeguard Triggered ({leakageFlaggedCount} Risk Item{leakageFlaggedCount === 1 ? '' : 's'})
              </div>
              <p className="text-fg mt-0.5">
                {overdueClaimCount > 0 && (
                  <span>
                    {overdueClaimCount} open claim(s) exceeded the {recoverableDays}-day recoverable window.{' '}
                  </span>
                )}
                {unclaimedMarginItems.length > 0 && (
                  <span>
                    {unclaimedMarginItems.length} invoiced backend-margin / below-landing line(s) totaling{' '}
                    <strong className="font-mono tabular-nums">{formatINR(unclaimedMarginTotal)}</strong> have no matching claim record.
                  </span>
                )}
              </p>
            </div>
          </div>

          {unclaimedMarginItems.length > 0 && (
            <div className="bg-surface/80 border border-destructive-border/60 rounded-lg p-2.5 max-h-40 overflow-y-auto">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fg-muted mb-1.5">
                Unclaimed Invoiced Margin Lines
              </div>
              <div className="space-y-1">
                {unclaimedMarginItems.slice(0, 10).map((item) => (
                  <div
                    key={`${item.invoice_id}_${item.sku_id}`}
                    className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums border-b border-border/50 last:border-b-0 pb-1 last:pb-0"
                  >
                    <span className="font-sans text-fg-emphasized">
                      <strong>#{item.invoice_number}</strong> • {item.sku_name} ({item.quantity} × ₹{item.rate_per_unit.toFixed(2)})
                    </span>
                    <span className="font-bold text-destructive-fg">{formatINR(item.expected_claim_amount)}</span>
                  </div>
                ))}
                {unclaimedMarginItems.length > 10 && (
                  <div className="text-[10px] text-fg-muted pt-1">
                    +{unclaimedMarginItems.length - 10} more unclaimed invoice line(s)
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className={`${THEME_CLASSES.card} p-3 flex flex-wrap items-center justify-between gap-3 text-xs`}>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5">
            <Filter size={14} className="text-fg-muted" />
            <span className="text-fg-muted font-medium">Principal Company:</span>
            <select
              value={filterCompany}
              onChange={(e) => setFilterCompany(e.target.value)}
              className={THEME_CLASSES.select}
            >
              <option value="ALL">All Principal Companies ({companies.length})</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-fg-muted font-medium">Status:</span>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className={THEME_CLASSES.select}
            >
              <option value="ALL">All Claim Statuses</option>
              <option value="RAISED">RAISED</option>
              <option value="SUBMITTED">SUBMITTED</option>
              <option value="UNDER_REVIEW">UNDER_REVIEW</option>
              <option value="SETTLED">SETTLED</option>
              <option value="REJECTED">REJECTED</option>
            </select>
          </div>
        </div>

        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-2.5 top-2.5 text-fg-subtle" />
          <input
            type="text"
            placeholder="Search claim #, CN #, SKU..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className={`${THEME_CLASSES.input} w-full pl-8`}
          />
        </div>
      </div>

      {/* Claims Table with Expandable Detail Drawer */}
      <div className={THEME_CLASSES.tableWrapper}>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className={THEME_CLASSES.tableHeadRow}>
                <th className="py-3 px-3 w-8">
                  {canExportClaims && (
                    <input
                      type="checkbox"
                      checked={
                        filteredClaims.length > 0 &&
                        filteredClaims.every((c) => selectedClaimIds.includes(c.id))
                      }
                      onChange={handleToggleSelectAll}
                      aria-label="Select all claims for export"
                    />
                  )}
                </th>
                <th className="py-3 px-3">Claim # &amp; Ref</th>
                <th className="py-3 px-3">Principal Company</th>
                <th className="py-3 px-3">Type</th>
                <th className="py-3 px-3">SKU Summary</th>
                <th className="py-3 px-3 text-right">Claimed (₹)</th>
                <th className="py-3 px-3 text-right">Settled (₹)</th>
                <th className="py-3 px-3 text-center">Aging / Risk</th>
                <th className="py-3 px-3">Status</th>
                {canManageClaim && <th className="py-3 px-3 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="text-fg">
              {filteredClaims.length === 0 ? (
                <tr>
                  <td colSpan={canManageClaim ? 10 : 9} className="py-8 text-center text-fg-subtle">
                    No claims entries match selected filters.
                  </td>
                </tr>
              ) : (
                filteredClaims.map((c) => {
                  const isExpanded = expandedClaimId === c.id;
                  const lineCount = c.lines?.length || 1;
                  const firstLineName = c.lines && c.lines.length > 0 ? c.lines[0].sku_name : c.sku_name;
                  const extraCount = lineCount > 1 ? lineCount - 1 : 0;

                  return (
                    <React.Fragment key={c.id}>
                      <tr
                        onClick={() => setExpandedClaimId(isExpanded ? null : c.id)}
                        className={`${THEME_CLASSES.tableRow} cursor-pointer`}
                      >
                        <td
                          className="py-3 px-3"
                          onClick={(e) => {
                            e.stopPropagation();
                          }}
                        >
                          <div className="flex items-center gap-1.5">
                            {canExportClaims && (
                              <input
                                type="checkbox"
                                checked={selectedClaimIds.includes(c.id)}
                                onChange={() => handleToggleSelectClaim(c.id)}
                                aria-label={`Select claim ${c.claim_number}`}
                              />
                            )}
                            {isExpanded ? (
                              <ChevronDown size={14} className="text-fg-muted shrink-0" />
                            ) : (
                              <ChevronRight size={14} className="text-fg-muted shrink-0" />
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono font-semibold text-fg-emphasized whitespace-nowrap">
                          {c.claim_number}
                          <div className="text-[10px] text-fg-subtle font-sans font-normal">
                            Raised: {c.raised_date ? c.raised_date.slice(0, 10) : '—'}
                            {c.source_reference_ids && c.source_reference_ids.length > 0 && (
                              <span> • {c.source_reference_ids[0]}</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-medium text-fg">{c.company_name}</td>
                        <td className="py-3 px-3">
                          <span className={THEME_CLASSES.badgeNeutral}>{c.claim_type.replace(/_/g, ' ')}</span>
                        </td>
                        <td className="py-3 px-3 font-medium text-fg-emphasized">
                          <span>{extraCount > 0 ? firstLineName : c.sku_name}</span>
                          {extraCount > 0 && (
                            <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded bg-muted border border-border text-[10px] font-semibold text-fg-muted">
                              +{extraCount} more
                            </span>
                          )}
                          <div className="text-[10px] text-fg-subtle font-mono font-normal">
                            {c.quantity} unit{c.quantity === 1 ? '' : 's'}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-fg-emphasized">
                          {formatINR(c.claim_amount)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-success-fg">
                          {c.status === 'SETTLED' ? formatINR(c.settled_amount ?? c.claim_amount) : '—'}
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {c._liveLeakage ? (
                            <span className={THEME_CLASSES.badgeAlert}>
                              <AlertTriangle size={10} /> {c._elapsedDays}d Overdue
                            </span>
                          ) : c.status === 'SETTLED' || c.status === 'REJECTED' ? (
                            <span className="text-[10px] text-fg-subtle font-mono">Closed</span>
                          ) : (
                            <span className="text-[10px] text-fg-muted font-mono">{c._elapsedDays}d</span>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <span className={getStatusBadgeClasses(c.status)}>
                            {c.status.replace(/_/g, ' ')}
                          </span>
                        </td>
                        {canManageClaim && (
                          <td
                            className="py-3 px-3 text-right whitespace-nowrap space-x-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {c.status === 'RAISED' && (
                              <button
                                type="button"
                                onClick={() => handleStatusStep(c.id, 'SUBMITTED', c.claim_number)}
                                className={THEME_CLASSES.buttonPrimary}
                              >
                                Submit
                              </button>
                            )}
                            {c.status === 'SUBMITTED' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleStatusStep(c.id, 'UNDER_REVIEW', c.claim_number)}
                                  className={THEME_CLASSES.buttonSecondary}
                                >
                                  Review
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openSettleModal(c)}
                                  className={THEME_CLASSES.buttonSuccess}
                                >
                                  Settle
                                </button>
                              </>
                            )}
                            {c.status === 'UNDER_REVIEW' && (
                              <button
                                type="button"
                                onClick={() => openSettleModal(c)}
                                className={THEME_CLASSES.buttonSuccess}
                              >
                                Settle
                              </button>
                            )}
                            {(c.status === 'RAISED' || c.status === 'SUBMITTED' || c.status === 'UNDER_REVIEW') && (
                              <button
                                type="button"
                                onClick={() => openRejectModal(c)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-destructive-border bg-destructive-subtle text-destructive-fg text-[11px] font-bold hover:opacity-90 cursor-pointer"
                                title="Reject claim"
                              >
                                <Ban size={11} /> Reject
                              </button>
                            )}
                          </td>
                        )}
                      </tr>

                      {isExpanded && (
                        <tr className="bg-muted/40 border-b border-border">
                          <td colSpan={canManageClaim ? 10 : 9} className="p-4 space-y-3">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
                              <div className="bg-surface border border-border rounded-lg p-3 space-y-1">
                                <div className="font-bold uppercase tracking-wider text-[10px] text-fg-muted">
                                  Source &amp; References
                                </div>
                                <div>
                                  <span className="text-fg-muted">Source:</span>{' '}
                                  <strong className="font-mono">{c.source_type || 'INVOICE'}</strong>
                                </div>
                                <div>
                                  <span className="text-fg-muted">Invoice / Challan:</span>{' '}
                                  <strong className="font-mono">
                                    {(c.source_reference_ids && c.source_reference_ids.length > 0)
                                      ? c.source_reference_ids.join(', ')
                                      : c.invoice_id || '—'}
                                  </strong>
                                </div>
                                {c.dispatch_point_id && (
                                  <div>
                                    <span className="text-fg-muted">Depot:</span>{' '}
                                    <strong>
                                      {dispatchPoints.find((dp) => dp.id === c.dispatch_point_id)?.name || c.dispatch_point_id}
                                    </strong>
                                  </div>
                                )}
                                {c.notes && (
                                  <div className="pt-1 text-fg-muted">
                                    Notes: <span className="text-fg">{c.notes}</span>
                                  </div>
                                )}
                              </div>

                              <div className="bg-surface border border-border rounded-lg p-3 space-y-1">
                                <div className="font-bold uppercase tracking-wider text-[10px] text-fg-muted">
                                  Credit Note &amp; Settlement
                                </div>
                                {c.status === 'SETTLED' ? (
                                  <>
                                    <div>
                                      <span className="text-fg-muted">CN #:</span>{' '}
                                      <strong className="font-mono">{c.credit_note_number || '—'}</strong>
                                    </div>
                                    <div>
                                      <span className="text-fg-muted">CN Date:</span>{' '}
                                      <strong className="font-mono">{c.credit_note_date || '—'}</strong>
                                    </div>
                                    <div>
                                      <span className="text-fg-muted">Settled / Claimed:</span>{' '}
                                      <strong className="font-mono text-success-fg">
                                        {formatINR(c.settled_amount ?? c.claim_amount)}
                                      </strong>{' '}
                                      / {formatINR(c.claim_amount)}
                                    </div>
                                    {c.short_claim_reason && (
                                      <div className="text-warning-fg font-medium">
                                        Short-claim variance: {formatINR(c.claim_amount - (c.settled_amount ?? c.claim_amount))} — {c.short_claim_reason}
                                      </div>
                                    )}
                                  </>
                                ) : c.status === 'REJECTED' ? (
                                  <div className="text-destructive-fg font-medium">
                                    Rejected: {c.rejection_reason || 'No reason recorded.'}
                                  </div>
                                ) : (
                                  <div className="text-fg-subtle">Pending principal credit note settlement.</div>
                                )}
                              </div>

                              <div className="bg-surface border border-border rounded-lg p-3 space-y-1.5">
                                <div className="font-bold uppercase tracking-wider text-[10px] text-fg-muted">
                                  Photo Proofs
                                </div>
                                {c.proof_image_urls && c.proof_image_urls.filter(isSafeImageUrl).length > 0 ? (
                                  <div className="flex flex-wrap gap-2">
                                    {c.proof_image_urls.filter(isSafeImageUrl).map((url, idx) => (
                                      <img
                                        key={`${c.id}_proof_${idx}`}
                                        src={url}
                                        alt={`Proof ${idx + 1} for ${c.claim_number}`}
                                        className="w-16 h-16 object-cover rounded-lg border border-border"
                                      />
                                    ))}
                                  </div>
                                ) : (
                                  <div className="text-fg-subtle">No photo proofs attached.</div>
                                )}
                              </div>
                            </div>

                            {/* Line Items Breakdown Table */}
                            <div className="bg-surface border border-border rounded-lg overflow-hidden">
                              <table className="w-full text-left border-collapse text-[11px]">
                                <thead>
                                  <tr className="bg-muted text-fg-muted uppercase text-[10px]">
                                    <th className="py-2 px-3">SKU</th>
                                    <th className="py-2 px-3 text-right">Qty</th>
                                    <th className="py-2 px-3 text-right">Landing ₹</th>
                                    <th className="py-2 px-3 text-right">Claim Rate ₹</th>
                                    <th className="py-2 px-3 text-right">Line Total ₹</th>
                                    <th className="py-2 px-3">Reason / Formula</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {(c.lines && c.lines.length > 0
                                    ? c.lines
                                    : [
                                        {
                                          sku_id: c.sku_id,
                                          sku_name: c.sku_name,
                                          quantity: c.quantity,
                                          rate_per_unit: c.rate_per_unit,
                                          line_claim_amount: c.claim_amount,
                                        },
                                      ]
                                  ).map((ln, idx) => (
                                    <tr key={`${c.id}_ln_${idx}`} className="border-t border-border/60">
                                      <td className="py-2 px-3 font-medium text-fg-emphasized">
                                        {ln.sku_name}
                                        {ln.sku_code && (
                                          <span className="ml-1.5 font-mono text-[10px] text-fg-subtle">{ln.sku_code}</span>
                                        )}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono tabular-nums">{ln.quantity}</td>
                                      <td className="py-2 px-3 text-right font-mono tabular-nums text-fg-muted">
                                        {ln.landing_price !== undefined ? `₹${Number(ln.landing_price).toFixed(2)}` : '—'}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                                        ₹{Number(ln.rate_per_unit || 0).toFixed(2)}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-fg-emphasized">
                                        {formatINR(ln.line_claim_amount)}
                                      </td>
                                      <td className="py-2 px-3 text-fg-muted">{ln.reason || '—'}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MULTI-SKU CLAIM MODAL */}
      {isCreateModalOpen && canCreateClaim && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-surface border border-border rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border sticky top-0 bg-surface z-10">
              <div>
                <h3 className="text-sm font-bold text-fg-emphasized">Raise Multi-SKU Principal Claim</h3>
                <p className="text-[11px] text-fg-muted">
                  Group damaged, expired, transit-shortage, or scheme SKUs into a single claim dossier.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-muted text-fg-muted cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmitMultiSkuClaim} className="p-5 space-y-4 text-xs">
              {formError && (
                <div className="p-3 rounded-lg bg-destructive-subtle border border-destructive-border text-destructive-fg font-medium">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-fg-muted mb-1">Principal Company *</label>
                  <select
                    value={formCompanyId}
                    onChange={(e) => {
                      setFormCompanyId(e.target.value);
                      setFormLines([makeDraftLine()]);
                    }}
                    className={`${THEME_CLASSES.select} w-full font-semibold`}
                    required
                  >
                    <option value="">-- Select Company --</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-fg-muted mb-1">Dispatch Point / Depot</label>
                  <select
                    value={formDispatchPointId}
                    onChange={(e) => setFormDispatchPointId(e.target.value)}
                    className={`${THEME_CLASSES.select} w-full`}
                  >
                    <option value="">-- Select Depot --</option>
                    {dispatchPoints.map((dp) => (
                      <option key={dp.id} value={dp.id}>
                        {dp.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-fg-muted mb-1">Claim Type *</label>
                  <select
                    value={formOption}
                    onChange={(e) => {
                      const nextOpt = e.target.value as ClaimFormOption;
                      setFormOption(nextOpt);
                      setFormDeductStock(nextOpt === 'DAMAGE_EXPIRY');
                    }}
                    className={`${THEME_CLASSES.select} w-full`}
                  >
                    <option value="DAMAGE_EXPIRY">Damage / Expiry</option>
                    <option value="TRANSIT_SHORTAGE">Transit Shortage / Variance</option>
                    {!isDispatcherOnly && <option value="PRICE_DIFFERENCE">Price Difference</option>}
                    {!isDispatcherOnly && <option value="PROMOTIONAL">Promotional</option>}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-fg-muted mb-1">Source Ref / Challan No.</label>
                  <input
                    type="text"
                    placeholder="e.g. CH-AMUL-1042"
                    value={formSourceRef}
                    onChange={(e) => setFormSourceRef(e.target.value)}
                    className={`${THEME_CLASSES.input} w-full font-mono`}
                  />
                </div>
              </div>

              {(formOption === 'DAMAGE_EXPIRY' || formOption === 'TRANSIT_SHORTAGE') && (
                <label className="flex items-center gap-2 p-2.5 bg-warning-subtle border border-warning-border rounded-lg cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formDeductStock}
                    onChange={(e) => setFormDeductStock(e.target.checked)}
                  />
                  <span className="font-semibold text-warning-fg">
                    Deduct Damaged Qty from Depot Stock
                  </span>
                  <span className="text-[11px] text-fg-muted">
                    (Logs ADJUSTMENT_DAMAGE entries in stock ledger automatically)
                  </span>
                </label>
              )}

              {/* Multi-SKU Lines Table */}
              <div className="border border-border rounded-xl overflow-hidden">
                <div className="bg-muted px-3 py-2 flex items-center justify-between">
                  <span className="font-bold text-fg-emphasized text-[11px]">Claim SKU Line Items</span>
                  <button
                    type="button"
                    onClick={() => setFormLines((prev) => [...prev, makeDraftLine()])}
                    className={THEME_CLASSES.buttonSecondary}
                  >
                    <Plus size={12} /> Add SKU
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-surface border-b border-border text-[10px] uppercase text-fg-muted">
                        <th className="py-2 px-3">SKU (Depot Stock)</th>
                        <th className="py-2 px-2 w-24 text-right">Qty</th>
                        <th className="py-2 px-2 w-28 text-right">Claim Rate (₹)</th>
                        <th className="py-2 px-2 w-28 text-right">Line Total</th>
                        <th className="py-2 px-2">Line Reason</th>
                        <th className="py-2 px-2 w-10"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {formLines.map((line) => {
                        const qty = Number(line.quantity) || 0;
                        const rate = Number(line.rate_per_unit) || 0;
                        const lineTotal = Math.max(0, qty) * Math.max(0, rate);
                        const stockInfo = line.sku_id ? depotStockMap[line.sku_id] : undefined;

                        return (
                          <tr key={line.id} className="border-b border-border/60 last:border-b-0">
                            <td className="py-2 px-3">
                              <select
                                value={line.sku_id}
                                onChange={(e) => {
                                  const nextSkuId = e.target.value;
                                  const defaultRate = resolveDefaultRateForSku(nextSkuId, formOption);
                                  setFormLines((prev) =>
                                    prev.map((pl) =>
                                      pl.id === line.id
                                        ? { ...pl, sku_id: nextSkuId, rate_per_unit: defaultRate }
                                        : pl
                                    )
                                  );
                                }}
                                className={`${THEME_CLASSES.select} w-full`}
                              >
                                <option value="">-- Select SKU --</option>
                                {companySkus.map((sku) => {
                                  const alreadyPicked =
                                    selectedSkuIdsInForm.has(sku.id) && line.sku_id !== sku.id;
                                  const avail = depotStockMap[sku.id]?.physicalOnHand ?? 0;
                                  return (
                                    <option key={sku.id} value={sku.id} disabled={alreadyPicked}>
                                      {sku.name} ({sku.code}) — Stock: {avail}
                                    </option>
                                  );
                                })}
                              </select>
                              {line.sku_id && formDispatchPointId && (
                                <div className="text-[10px] text-fg-subtle mt-0.5 font-mono">
                                  On Hand: {stockInfo?.physicalOnHand ?? 0} pcs
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2">
                              <input
                                type="number"
                                min="1"
                                step="1"
                                value={line.quantity}
                                onChange={(e) =>
                                  setFormLines((prev) =>
                                    prev.map((pl) =>
                                      pl.id === line.id ? { ...pl, quantity: e.target.value } : pl
                                    )
                                  )
                                }
                                className={`${THEME_CLASSES.input} w-full text-right font-mono tabular-nums`}
                              />
                            </td>
                            <td className="py-2 px-2">
                              <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                value={line.rate_per_unit}
                                onChange={(e) =>
                                  setFormLines((prev) =>
                                    prev.map((pl) =>
                                      pl.id === line.id ? { ...pl, rate_per_unit: e.target.value } : pl
                                    )
                                  )
                                }
                                className={`${THEME_CLASSES.input} w-full text-right font-mono tabular-nums`}
                              />
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums font-bold text-fg-emphasized">
                              {formatINR(lineTotal)}
                            </td>
                            <td className="py-2 px-2">
                              <input
                                type="text"
                                placeholder="e.g. Expired / Crushed carton"
                                value={line.reason}
                                onChange={(e) =>
                                  setFormLines((prev) =>
                                    prev.map((pl) =>
                                      pl.id === line.id ? { ...pl, reason: e.target.value } : pl
                                    )
                                  )
                                }
                                className={`${THEME_CLASSES.input} w-full`}
                              />
                            </td>
                            <td className="py-2 px-2 text-center">
                              {formLines.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setFormLines((prev) => prev.filter((pl) => pl.id !== line.id))
                                  }
                                  className="p-1 rounded hover:bg-destructive-subtle text-destructive-fg cursor-pointer"
                                  title="Remove SKU"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="bg-muted/60 px-4 py-2.5 flex items-center justify-between border-t border-border">
                  <span className="text-[11px] text-fg-muted">
                    {formLines.filter((l) => l.sku_id).length} SKU line(s)
                  </span>
                  <span className="text-sm font-bold font-mono tabular-nums text-fg-emphasized">
                    Total Claim: {formatINR(draftClaimTotal)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-fg-muted mb-1">Photo Proof Upload (max 5 images, 2 MB each)</label>
                  <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-border bg-muted/50 hover:bg-muted cursor-pointer text-xs font-medium text-fg">
                    <ImagePlus size={14} /> Attach Damage / Challan Photos
                    <input type="file" accept="image/*" multiple className="hidden" onChange={handleProofUpload} />
                  </label>
                  {formProofUrls.length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {formProofUrls.map((url, idx) => (
                        <div key={`new_proof_${idx}`} className="relative">
                          <img
                            src={url}
                            alt={`Upload ${idx + 1}`}
                            className="w-14 h-14 object-cover rounded-lg border border-border"
                          />
                          <button
                            type="button"
                            onClick={() => setFormProofUrls((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-destructive text-white flex items-center justify-center cursor-pointer"
                          >
                            <X size={10} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-fg-muted mb-1">Notes</label>
                  <textarea
                    rows={3}
                    placeholder="Additional batch, expiry date, or transporter remarks..."
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    className={`${THEME_CLASSES.input} w-full`}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button type="submit" className={THEME_CLASSES.buttonPrimary}>
                  <FileCheck2 size={14} /> Raise Claim ({formatINR(draftClaimTotal)})
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SETTLEMENT / REJECTION MODAL */}
      {actionModal && canManageClaim && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-surface border border-border rounded-2xl shadow-xl w-full max-w-md">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              <div>
                <h3 className="text-sm font-bold text-fg-emphasized">
                  {actionModal.mode === 'SETTLE' ? 'Settle Claim via Credit Note' : 'Reject Claim'}
                </h3>
                <p className="text-[11px] text-fg-muted font-mono">
                  {actionModal.claim.claim_number} • {formatINR(actionModal.claim.claim_amount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="p-1.5 rounded-lg hover:bg-muted text-fg-muted cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleConfirmActionModal} className="p-5 space-y-3 text-xs">
              {actionModalError && (
                <div className="p-2.5 rounded-lg bg-destructive-subtle border border-destructive-border text-destructive-fg font-medium">
                  {actionModalError}
                </div>
              )}

              {actionModal.mode === 'SETTLE' ? (
                <>
                  <div>
                    <label className="block text-[10px] font-bold text-fg-muted mb-1">
                      Principal Credit Note No. *
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. CN-AMUL-2026-089"
                      value={cnNumber}
                      onChange={(e) => setCnNumber(e.target.value)}
                      className={`${THEME_CLASSES.input} w-full font-mono`}
                      required
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold text-fg-muted mb-1">
                        Credit Note Date *
                      </label>
                      <input
                        type="date"
                        value={cnDate}
                        onChange={(e) => setCnDate(e.target.value)}
                        className={`${THEME_CLASSES.input} w-full`}
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-fg-muted mb-1">
                        Approved Amount (₹)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={approvedAmt}
                        onChange={(e) => setApprovedAmt(e.target.value)}
                        className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-fg-muted mb-1">
                      Settled Amount (₹) * (edit for partial credit note)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={settledAmt}
                      onChange={(e) => setSettledAmt(e.target.value)}
                      className={`${THEME_CLASSES.input} w-full font-mono tabular-nums font-bold text-success-fg`}
                      required
                    />
                  </div>
                  {Number(settledAmt) < actionModal.claim.claim_amount && (
                    <div>
                      <label className="block text-[10px] font-bold text-warning-fg mb-1">
                        Short-Claim Reason * (Variance: {formatINR(actionModal.claim.claim_amount - (Number(settledAmt) || 0))})
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Explain why the Principal issued a partial credit note..."
                        value={shortClaimReason}
                        onChange={(e) => setShortClaimReason(e.target.value)}
                        className={`${THEME_CLASSES.input} w-full`}
                        required
                      />
                    </div>
                  )}
                </>
              ) : (
                <div>
                  <label className="block text-[10px] font-bold text-destructive-fg mb-1">
                    Rejection Reason *
                  </label>
                  <textarea
                    rows={3}
                    placeholder="e.g. Claim submitted past Principal validity window / damaged photo unclear..."
                    value={rejectionReason}
                    onChange={(e) => setRejectionReason(e.target.value)}
                    className={`${THEME_CLASSES.input} w-full`}
                    required
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setActionModal(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={
                    actionModal.mode === 'SETTLE'
                      ? THEME_CLASSES.buttonSuccess
                      : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-destructive text-white text-xs font-bold hover:opacity-90 cursor-pointer'
                  }
                >
                  {actionModal.mode === 'SETTLE' ? 'Confirm Settlement' : 'Confirm Rejection'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
