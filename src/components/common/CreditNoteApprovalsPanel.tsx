import React, { useMemo, useState } from 'react';
import { useAppStore } from '../../data/store';
import { CreditNoteRequest, MarginPayoutRequest, StockCorrectionRequest } from '../../types';
import { canApproveCreditNoteDiscount } from '../../utils/creditLedger';
import { canApproveMarginPayout } from '../../utils/cfsMarginLedger';
import {
  validateDownwardInwardCorrection,
  validateDispatchCorrectionAgainstInvoice,
} from '../../utils/stockAvailability';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import {
  CheckCircle2,
  XCircle,
  Clock,
  ShieldCheck,
  ShieldAlert,
  FileText,
  Lock,
  Percent,
  UserCheck,
  ArrowRightLeft,
  PackageCheck,
  Truck,
  AlertTriangle,
  Image as ImageIcon,
  X,
  Wallet,
} from 'lucide-react';

interface CreditNoteApprovalsPanelProps {
  onActionComplete?: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const CreditNoteApprovalsPanel: React.FC<CreditNoteApprovalsPanelProps> = ({
  onActionComplete,
}) => {
  const {
    activeRole,
    creditNoteRequests = [],
    stockCorrectionRequests = [],
    marginPayoutRequests = [],
    cfsMarginLedger = [],
    stockLedger = [],
    orders = [],
    invoices = [],
    dispatchPoints = [],
    approveCreditNoteRequest,
    rejectCreditNoteRequest,
    approveStockCorrectionRequest,
    rejectStockCorrectionRequest,
    approveMarginPayoutRequest,
    rejectMarginPayoutRequest,
  } = useAppStore();

  const [queueSection, setQueueSection] = useState<'CREDIT_NOTES' | 'STOCK_CORRECTIONS' | 'MARGIN_PAYOUTS'>(() => {
    const pendingCN = (creditNoteRequests || []).filter((r) => r.status === 'PENDING_ADMIN_APPROVAL').length;
    const pendingSC = (stockCorrectionRequests || []).filter((r) => r.status === 'PENDING_ADMIN_APPROVAL').length;
    const pendingMP = (marginPayoutRequests || []).filter((r) => r.status === 'PENDING_ADMIN_APPROVAL').length;
    if (pendingCN > 0) return 'CREDIT_NOTES';
    if (pendingSC > 0) return 'STOCK_CORRECTIONS';
    if (pendingMP > 0) return 'MARGIN_PAYOUTS';
    return 'CREDIT_NOTES';
  });
  const [statusFilter, setStatusFilter] = useState<
    'PENDING_ADMIN_APPROVAL' | 'APPROVED' | 'REJECTED' | 'ALL'
  >('PENDING_ADMIN_APPROVAL');
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState<string>('');
  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);
  const [localBanner, setLocalBanner] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  const isApprover = canApproveCreditNoteDiscount(activeRole);
  const isMarginApprover = canApproveMarginPayout(activeRole);

  const notify = (type: 'success' | 'error' | 'info', message: string) => {
    setLocalBanner({ type, message });
    if (onActionComplete) onActionComplete(type, message);
    setTimeout(() => {
      setLocalBanner((prev) => (prev?.message === message ? null : prev));
    }, 5500);
  };

  const cnCounts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    creditNoteRequests.forEach((r) => {
      if (r.status === 'PENDING_ADMIN_APPROVAL') pending += 1;
      else if (r.status === 'APPROVED') approved += 1;
      else if (r.status === 'REJECTED') rejected += 1;
    });
    return { pending, approved, rejected, total: creditNoteRequests.length };
  }, [creditNoteRequests]);

  const scCounts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    stockCorrectionRequests.forEach((r) => {
      if (r.status === 'PENDING_ADMIN_APPROVAL') pending += 1;
      else if (r.status === 'APPROVED') approved += 1;
      else if (r.status === 'REJECTED') rejected += 1;
    });
    return { pending, approved, rejected, total: stockCorrectionRequests.length };
  }, [stockCorrectionRequests]);

  const mpCounts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    marginPayoutRequests.forEach((r) => {
      if (r.status === 'PENDING_ADMIN_APPROVAL') pending += 1;
      else if (r.status === 'APPROVED_FOR_PAYOUT' || r.status === 'PAID') approved += 1;
      else if (r.status === 'REJECTED') rejected += 1;
    });
    return { pending, approved, rejected, total: marginPayoutRequests.length };
  }, [marginPayoutRequests]);

  const activeCounts =
    queueSection === 'CREDIT_NOTES'
      ? cnCounts
      : queueSection === 'STOCK_CORRECTIONS'
        ? scCounts
        : mpCounts;

  const filteredRequests = useMemo(() => {
    return [...creditNoteRequests]
      .filter((r) => (statusFilter === 'ALL' ? true : r.status === statusFilter))
      .sort((a, b) => new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime());
  }, [creditNoteRequests, statusFilter]);

  const filteredStockCorrections = useMemo(() => {
    return [...stockCorrectionRequests]
      .filter((r) => (statusFilter === 'ALL' ? true : r.status === statusFilter))
      .sort((a, b) => new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime());
  }, [stockCorrectionRequests, statusFilter]);

  const filteredMarginPayouts = useMemo(() => {
    return [...marginPayoutRequests]
      .filter((r) => {
        if (statusFilter === 'ALL') return true;
        if (statusFilter === 'APPROVED') {
          return r.status === 'APPROVED_FOR_PAYOUT' || r.status === 'PAID';
        }
        return r.status === statusFilter;
      })
      .sort((a, b) => new Date(b.requested_at).getTime() - new Date(a.requested_at).getTime());
  }, [marginPayoutRequests, statusFilter]);

  if (!isApprover) {
    return (
      <div className="card-surface rounded-2xl p-6 text-center space-y-2 text-xs border-destructive-border">
        <Lock size={28} className="mx-auto text-destructive-fg" />
        <h3 className="text-sm font-bold text-fg-emphasized">Restricted: Admin &amp; Sub-Admin Only</h3>
        <p className="text-fg-muted max-w-md mx-auto">
          Discount, Credit Note, Dispatcher Typo, and CFS Margin Payout Approvals can only be accessed and acted upon by Organization Admins or Sub-Admins.
        </p>
      </div>
    );
  }

  const handleApprove = async (req: CreditNoteRequest) => {
    setProcessingId(req.id);
    try {
      const res = await approveCreditNoteRequest(req.id);
      if (!res.success) {
        notify('error', res.error || 'Failed to approve Credit Note request.');
        return;
      }
      const dispAmt = Number(req.requested_discount_amount ?? req.discount_amount ?? 0);
      notify(
        'success',
        `Approved Credit Note #${req.credit_note_number} (-₹${dispAmt.toLocaleString('en-IN')}) on Invoice #${req.invoice_number}. Invoice unlocked & Party Ledger updated.`
      );
    } finally {
      setProcessingId(null);
    }
  };

  const handleConfirmReject = async (req: CreditNoteRequest) => {
    const cleanReason = rejectionReasonInput.trim();
    if (!cleanReason) {
      notify('error', 'Please enter a rejection reason before rejecting.');
      return;
    }
    setProcessingId(req.id);
    try {
      const res = await rejectCreditNoteRequest(req.id, cleanReason);
      if (!res.success) {
        notify('error', res.error || 'Failed to reject Credit Note request.');
        return;
      }
      setRejectingId(null);
      setRejectionReasonInput('');
      notify(
        'info',
        `Rejected Credit Note #${req.credit_note_number} on Invoice #${req.invoice_number}. Invoice unlocked at full gross amount (zero ledger deduction).`
      );
    } finally {
      setProcessingId(null);
    }
  };

  const handleApproveStockCorrection = async (req: StockCorrectionRequest) => {
    setProcessingId(req.id);
    try {
      const res = await approveStockCorrectionRequest(req.id);
      if (!res.success) {
        notify('error', res.error || 'Failed to approve Dispatcher typo correction.');
        return;
      }
      notify(
        'success',
        `Approved ${req.correction_type} correction on ${req.sku_name} (${req.original_qty} → ${req.corrected_qty}). Stock ledger${req.correction_type === 'DISPATCH' ? ' & post-dispatch billable order values' : ''} updated.`
      );
    } finally {
      setProcessingId(null);
    }
  };

  const handleConfirmRejectStockCorrection = async (req: StockCorrectionRequest) => {
    const cleanReason = rejectionReasonInput.trim();
    if (!cleanReason) {
      notify('error', 'Please enter a rejection reason before rejecting.');
      return;
    }
    setProcessingId(req.id);
    try {
      const res = await rejectStockCorrectionRequest(req.id, cleanReason);
      if (!res.success) {
        notify('error', res.error || 'Failed to reject Dispatcher typo correction.');
        return;
      }
      setRejectingId(null);
      setRejectionReasonInput('');
      notify(
        'info',
        `Rejected ${req.correction_type} typo correction for ${req.sku_name} on ${req.reference_doc_number || req.reference_doc_id}.`
      );
    } finally {
      setProcessingId(null);
    }
  };

  const handleApproveMarginPayout = async (req: MarginPayoutRequest) => {
    if (!isMarginApprover) return;
    setProcessingId(req.id);
    try {
      const res = await approveMarginPayoutRequest(req.id);
      if (!res.success) {
        notify('error', res.error || 'Failed to approve CFS Margin Payout Request.');
        return;
      }
      notify(
        'success',
        `Approved CFS Margin Payout ${req.request_number} (₹${Number(req.total_margin_amount || 0).toLocaleString('en-IN')}) for ${req.cfs_name}. Ready for Accountant UTR disbursement.`
      );
    } finally {
      setProcessingId(null);
    }
  };

  const handleConfirmRejectMarginPayout = async (req: MarginPayoutRequest) => {
    if (!isMarginApprover) return;
    const cleanReason = rejectionReasonInput.trim();
    if (!cleanReason) {
      notify('error', 'Please enter a rejection reason before rejecting.');
      return;
    }
    setProcessingId(req.id);
    try {
      const res = await rejectMarginPayoutRequest(req.id, cleanReason);
      if (!res.success) {
        notify('error', res.error || 'Failed to reject CFS Margin Payout Request.');
        return;
      }
      setRejectingId(null);
      setRejectionReasonInput('');
      notify(
        'info',
        `Rejected CFS Margin Payout ${req.request_number}. Linked accruals reverted to ELIGIBLE_FOR_PAYOUT.`
      );
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {localBanner && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            localBanner.type === 'success'
              ? 'bg-success-subtle border-success-border text-success-fg'
              : localBanner.type === 'error'
                ? 'bg-destructive-subtle border-destructive-border text-destructive-fg'
                : 'bg-info-subtle border-info-border text-info-fg'
          }`}
        >
          <span>{localBanner.message}</span>
          <button
            type="button"
            onClick={() => setLocalBanner(null)}
            className="text-xs font-bold opacity-80 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Queue Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setQueueSection('CREDIT_NOTES');
            setRejectingId(null);
            setRejectionReasonInput('');
          }}
          className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer ${
            queueSection === 'CREDIT_NOTES'
              ? 'bg-brand-solid text-white border-brand-solid'
              : 'bg-surface border-border text-fg-muted hover:text-fg'
          }`}
        >
          <Percent size={14} />
          Discounts &amp; Credit Notes
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
              queueSection === 'CREDIT_NOTES'
                ? 'bg-white/20 text-white'
                : cnCounts.pending > 0
                  ? 'bg-warning-subtle text-warning-fg'
                  : 'bg-muted text-fg-muted'
            }`}
          >
            {cnCounts.pending}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            setQueueSection('STOCK_CORRECTIONS');
            setRejectingId(null);
            setRejectionReasonInput('');
          }}
          className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer ${
            queueSection === 'STOCK_CORRECTIONS'
              ? 'bg-brand-solid text-white border-brand-solid'
              : 'bg-surface border-border text-fg-muted hover:text-fg'
          }`}
        >
          <ArrowRightLeft size={14} />
          Dispatcher Typo Corrections
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
              queueSection === 'STOCK_CORRECTIONS'
                ? 'bg-white/20 text-white'
                : scCounts.pending > 0
                  ? 'bg-warning-subtle text-warning-fg'
                  : 'bg-muted text-fg-muted'
            }`}
          >
            {scCounts.pending}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            setQueueSection('MARGIN_PAYOUTS');
            setRejectingId(null);
            setRejectionReasonInput('');
          }}
          className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer ${
            queueSection === 'MARGIN_PAYOUTS'
              ? 'bg-brand-solid text-white border-brand-solid'
              : 'bg-surface border-border text-fg-muted hover:text-fg'
          }`}
        >
          <Wallet size={14} />
          CFS Margin Payouts
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
              queueSection === 'MARGIN_PAYOUTS'
                ? 'bg-white/20 text-white'
                : mpCounts.pending > 0
                  ? 'bg-warning-subtle text-warning-fg'
                  : 'bg-muted text-fg-muted'
            }`}
          >
            {mpCounts.pending}
          </span>
        </button>
      </div>

      {/* Header */}
      <div className="card-surface rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-brand-subtle border border-brand-border text-brand-fg">
            <ShieldCheck size={20} />
          </div>
          <div>
            <h2 className="text-sm font-bold text-fg-emphasized flex items-center gap-2 flex-wrap">
              {queueSection === 'CREDIT_NOTES'
                ? 'Discount & Credit Note Approvals'
                : queueSection === 'STOCK_CORRECTIONS'
                  ? 'Dispatcher Typo Correction Approvals (Maker-Checker)'
                  : 'CFS Margin Payout Release Approvals (Maker-Checker)'}
              {activeCounts.pending > 0 && (
                <span className={getStatusBadgeClasses('PENDING_ADMIN_APPROVAL')}>
                  {activeCounts.pending} Pending Review
                </span>
              )}
            </h2>
            <p className="text-xs text-fg-muted mt-0.5 max-w-3xl">
              {queueSection === 'CREDIT_NOTES' ? (
                <>
                  Every invoice-time discount and post-invoice Credit Note (regardless of creator role) enters{' '}
                  <strong className="text-warning-fg">Pending Admin Approval</strong> without modifying invoice totals or Customer Account Ledger balances until explicitly approved by an Admin or Sub-Admin.
                </>
              ) : queueSection === 'STOCK_CORRECTIONS' ? (
                <>
                  Dispatcher inward GRN or dispatch allocation typo corrections never mutate historical stock ledger rows directly. Approving appends an immutable signed correction delta and automatically cascades pre-invoice{' '}
                  <strong className="text-fg">issued_qty × Master PTR</strong> order values and ledgers.
                </>
              ) : (
                <>
                  Verify that all linked CFS invoices are 100% gross-settled before approving payout release. Approved requests return to the Accountant to record Bank/UPI UTR settlement; rejecting reverts accruals to{' '}
                  <strong className="text-success-fg">ELIGIBLE_FOR_PAYOUT</strong>.
                </>
              )}
            </p>
          </div>
        </div>

        {/* Status Filter Switcher */}
        <div className="flex items-center gap-1 bg-muted p-1 rounded-xl border border-border text-xs">
          {(
            [
              { id: 'PENDING_ADMIN_APPROVAL', label: `Pending (${activeCounts.pending})` },
              { id: 'APPROVED', label: `Approved (${activeCounts.approved})` },
              { id: 'REJECTED', label: `Rejected (${activeCounts.rejected})` },
              { id: 'ALL', label: `All (${activeCounts.total})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-brand-solid text-white'
                  : 'text-fg-muted hover:text-fg'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* CREDIT NOTES QUEUE */}
      {queueSection === 'CREDIT_NOTES' &&
        (filteredRequests.length === 0 ? (
          <div className="p-10 text-center card-surface border-dashed rounded-2xl text-xs text-fg-muted space-y-2">
            <Percent size={26} className="mx-auto text-fg-subtle" />
            <div className="text-sm font-bold text-fg-emphasized">
              No {statusFilter === 'ALL' ? '' : statusFilter.replace(/_/g, ' ').toLowerCase()} discount or Credit Note requests
            </div>
            <p className="max-w-md mx-auto">
              Discount and Credit Note requests raised during invoicing or from All Invoices will appear here for independent Admin / Sub-Admin review.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredRequests.map((req) => {
              const isPending = req.status === 'PENDING_ADMIN_APPROVAL';
              const isApproved = req.status === 'APPROVED';
              const isRejecting = rejectingId === req.id;
              const isBusy = processingId === req.id;

              return (
                <div
                  key={req.id}
                  className={`card-surface rounded-2xl p-4 space-y-3 transition-colors ${
                    isPending
                      ? 'border-warning-border'
                      : isApproved
                        ? 'border-success-border'
                        : 'border-destructive-border'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-sm text-fg-emphasized tabular-nums">
                          {req.credit_note_number}
                        </span>
                        <span
                          className={
                            req.source_type === 'INVOICE_TIME_DISCOUNT'
                              ? THEME_CLASSES.badgeInfo
                              : THEME_CLASSES.badgeBrand
                          }
                        >
                          {req.source_type === 'INVOICE_TIME_DISCOUNT'
                            ? 'Invoice-Time Discount'
                            : 'Post-Invoice Credit Note'}
                        </span>
                        <span className={getStatusBadgeClasses(req.status)}>
                          {isPending && <Clock size={11} />}
                          {isApproved && <CheckCircle2 size={11} />}
                          {!isPending && !isApproved && <XCircle size={11} />}
                          {req.status}
                        </span>
                      </div>

                      <div className="text-xs text-fg flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-bold text-fg-emphasized">{req.party_name}</span>
                        <span className="text-fg-subtle">•</span>
                        <span className="font-mono text-info-fg flex items-center gap-1">
                          <FileText size={12} /> Invoice #{req.invoice_number}
                        </span>
                        {req.order_number && (
                          <>
                            <span className="text-fg-subtle">•</span>
                            <span className="font-mono text-fg-muted">Order #{req.order_number}</span>
                          </>
                        )}
                      </div>

                      <div className="text-[11px] text-fg-muted flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1">
                          <UserCheck size={12} className="text-fg-subtle" />
                          Requested by <strong className="text-fg">{req.requested_by_name}</strong> ({req.requested_by_role})
                        </span>
                        <span>•</span>
                        <span className="font-mono tabular-nums">{req.requested_at.replace('T', ' ').slice(0, 16)}</span>
                      </div>
                    </div>

                    {/* Financial Impact Summary */}
                    <div className="grid grid-cols-3 gap-3 bg-muted border border-border rounded-xl px-3.5 py-2 text-right font-mono tabular-nums text-xs">
                      <div>
                        <span className="block text-[9px] text-fg-muted font-sans uppercase">Gross / Base</span>
                        <span className="font-bold text-fg-emphasized">
                          ₹{Number(req.gross_amount || 0).toLocaleString('en-IN')}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9px] text-brand-fg font-sans uppercase">CN Discount</span>
                        <span className="font-bold text-brand-fg">
                          -₹{Number(req.requested_discount_amount ?? req.discount_amount ?? 0).toLocaleString('en-IN')}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9px] text-success-fg font-sans uppercase">Proposed Net</span>
                        <span className="font-bold text-success-fg">
                          ₹{Number(req.proposed_net_amount || 0).toLocaleString('en-IN')}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Reason */}
                  <div className="p-2.5 bg-muted border border-border rounded-xl text-xs text-fg">
                    <span className="text-[10px] font-bold uppercase text-fg-subtle mr-2">Reason:</span>
                    {req.reason}
                  </div>

                  {/* Review Metadata or Pending Actions */}
                  {isPending ? (
                    isRejecting ? (
                      <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl space-y-2.5 text-xs">
                        <label className="block font-bold text-destructive-fg">
                          Mandatory Rejection Reason (Invoice #{req.invoice_number} will unlock at full gross amount):
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={rejectionReasonInput}
                            onChange={(e) => setRejectionReasonInput(e.target.value)}
                            placeholder="e.g. Discount exceeds approved trade scheme limit"
                            className={`${THEME_CLASSES.input} flex-1 min-w-[220px]`}
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleConfirmReject(req)}
                            className={THEME_CLASSES.buttonDestructiveSolid}
                          >
                            {isBusy ? 'Rejecting...' : 'Confirm Reject'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectingId(null);
                              setRejectionReasonInput('');
                            }}
                            className={THEME_CLASSES.buttonSecondary}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div className="text-[11px] text-warning-fg flex items-center gap-1.5">
                          <ShieldAlert size={14} className="shrink-0" />
                          Invoice #{req.invoice_number} is currently locked and unposted to the Customer Account Ledger until reviewed.
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectingId(req.id);
                              setRejectionReasonInput('');
                            }}
                            className={THEME_CLASSES.buttonDestructiveSubtle}
                          >
                            <XCircle size={14} /> Reject
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleApprove(req)}
                            className={THEME_CLASSES.buttonSuccess}
                          >
                            <CheckCircle2 size={14} />
                            {isBusy ? 'Posting to Ledger...' : 'Approve & Post to Ledger'}
                          </button>
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="text-[11px] text-fg-muted flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                      <span>
                        {isApproved ? 'Approved' : 'Rejected'} by{' '}
                        <strong className="text-fg">{req.reviewed_by_name || 'Admin'}</strong> (
                        {req.reviewed_by_role || 'ADMIN'}) on{' '}
                        <span className="font-mono tabular-nums">{(req.reviewed_at || req.updated_at || req.requested_at).replace('T', ' ').slice(0, 16)}</span>
                      </span>
                      {req.rejection_reason && (
                        <span className="text-destructive-fg font-semibold">
                          Rejection Reason: {req.rejection_reason}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}

      {/* DISPATCHER TYPO CORRECTIONS QUEUE */}
      {queueSection === 'STOCK_CORRECTIONS' &&
        (filteredStockCorrections.length === 0 ? (
          <div className="p-10 text-center card-surface border-dashed rounded-2xl text-xs text-fg-muted space-y-2">
            <ArrowRightLeft size={26} className="mx-auto text-fg-subtle" />
            <div className="text-sm font-bold text-fg-emphasized">
              No {statusFilter === 'ALL' ? '' : statusFilter.replace(/_/g, ' ').toLowerCase()} Dispatcher typo correction requests
            </div>
            <p className="max-w-md mx-auto">
              When a Depot Dispatcher requests a post-entry quantity correction for an Inward GRN or Dispatch Allocation, it enters this Maker-Checker approval queue.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredStockCorrections.map((req) => {
              const isPending = req.status === 'PENDING_ADMIN_APPROVAL';
              const isApproved = req.status === 'APPROVED';
              const isRejecting = rejectingId === req.id;
              const isBusy = processingId === req.id;
              const dpObj = dispatchPoints.find((d) => d.id === req.dispatch_point_id);
              const dpLabel = req.dispatch_point_name || dpObj?.name || req.dispatch_point_id;
              const delta = Number(req.delta_qty ?? (req.corrected_qty - req.original_qty)) || 0;
              const targetOrder =
                req.correction_type === 'DISPATCH' && req.order_id
                  ? orders.find((o) => o.id === req.order_id)
                  : undefined;

              const guardResult =
                isPending && req.correction_type === 'INWARD'
                  ? validateDownwardInwardCorrection({
                      dispatchPointId: req.dispatch_point_id,
                      skuId: req.sku_id,
                      originalInwardQty: req.original_qty,
                      correctedInwardQty: req.corrected_qty,
                      stockLedger,
                    })
                  : isPending && req.correction_type === 'DISPATCH'
                    ? validateDispatchCorrectionAgainstInvoice({
                        order: targetOrder,
                        invoices,
                      })
                    : { allowed: true as const };

              return (
                <div
                  key={req.id}
                  className={`card-surface rounded-2xl p-4 space-y-3 transition-colors ${
                    isPending
                      ? 'border-warning-border'
                      : isApproved
                        ? 'border-success-border'
                        : 'border-destructive-border'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-sm text-fg-emphasized tabular-nums">
                          {req.reference_doc_number || req.reference_doc_id}
                        </span>
                        <span
                          className={
                            req.correction_type === 'INWARD'
                              ? THEME_CLASSES.badgeInfo
                              : THEME_CLASSES.badgeBrand
                          }
                        >
                          {req.correction_type === 'INWARD' ? (
                            <span className="inline-flex items-center gap-1">
                              <PackageCheck size={11} /> Inward GRN Typo
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <Truck size={11} /> Dispatch Allocation Typo
                            </span>
                          )}
                        </span>
                        <span className={getStatusBadgeClasses(req.status)}>
                          {isPending && <Clock size={11} />}
                          {isApproved && <CheckCircle2 size={11} />}
                          {!isPending && !isApproved && <XCircle size={11} />}
                          {req.status}
                        </span>
                      </div>

                      <div className="text-xs text-fg flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-bold text-fg-emphasized">{req.sku_name}</span>
                        <span className="text-fg-subtle">•</span>
                        <span className="text-fg-muted font-semibold">{dpLabel}</span>
                        {req.order_number && (
                          <>
                            <span className="text-fg-subtle">•</span>
                            <span className="font-mono text-info-fg">Order #{req.order_number}</span>
                          </>
                        )}
                      </div>

                      <div className="text-[11px] text-fg-muted flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1">
                          <UserCheck size={12} className="text-fg-subtle" />
                          Requested by <strong className="text-fg">{req.requested_by_name}</strong> ({req.requested_by_role || 'DISPATCHER'})
                        </span>
                        <span>•</span>
                        <span className="font-mono tabular-nums">{req.requested_at.replace('T', ' ').slice(0, 16)}</span>
                      </div>
                    </div>

                    {/* Quantity Delta Summary */}
                    <div className="grid grid-cols-3 gap-3 bg-muted border border-border rounded-xl px-3.5 py-2 text-right font-mono tabular-nums text-xs">
                      <div>
                        <span className="block text-[9px] text-fg-muted font-sans uppercase">Original Qty</span>
                        <span className="font-bold text-fg-emphasized">{req.original_qty} pcs</span>
                      </div>
                      <div>
                        <span className="block text-[9px] text-info-fg font-sans uppercase">Corrected Qty</span>
                        <span className="font-bold text-info-fg">{req.corrected_qty} pcs</span>
                      </div>
                      <div>
                        <span className="block text-[9px] text-fg-muted font-sans uppercase">Net Delta</span>
                        <span className={`font-bold ${delta >= 0 ? 'text-success-fg' : 'text-warning-fg'}`}>
                          {delta >= 0 ? `+${delta}` : delta} pcs
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Reason & Optional Proof Photo */}
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-muted border border-border rounded-xl text-xs text-fg">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-fg-subtle mr-2">Dispatcher Reason:</span>
                      {req.reason}
                    </div>
                    {req.proof_image_url && (
                      <button
                        type="button"
                        onClick={() => setPreviewProofUrl(req.proof_image_url || null)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface border border-border text-info-fg text-[11px] font-semibold hover:bg-muted cursor-pointer shrink-0"
                      >
                        <ImageIcon size={12} /> View Proof Photo
                      </button>
                    )}
                  </div>

                  {/* Live Safety Guard Warning */}
                  {isPending && !guardResult.allowed && (
                    <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl text-xs text-destructive-fg flex items-start gap-2">
                      <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">Safety Guard Blocked Approval</div>
                        <p className="mt-0.5">{guardResult.reason}</p>
                      </div>
                    </div>
                  )}

                  {/* Review Metadata or Pending Actions */}
                  {isPending ? (
                    isRejecting ? (
                      <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl space-y-2.5 text-xs">
                        <label className="block font-bold text-destructive-fg">
                          Mandatory Rejection Reason (No stock or order quantities will change):
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={rejectionReasonInput}
                            onChange={(e) => setRejectionReasonInput(e.target.value)}
                            placeholder="e.g. Physical challan photo does not match claimed count"
                            className={`${THEME_CLASSES.input} flex-1 min-w-[220px]`}
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleConfirmRejectStockCorrection(req)}
                            className={THEME_CLASSES.buttonDestructiveSolid}
                          >
                            {isBusy ? 'Rejecting...' : 'Confirm Reject'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectingId(null);
                              setRejectionReasonInput('');
                            }}
                            className={THEME_CLASSES.buttonSecondary}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div className="text-[11px] text-warning-fg flex items-center gap-1.5">
                          <ShieldAlert size={14} className="shrink-0" />
                          {req.correction_type === 'DISPATCH'
                            ? 'Approving updates depot stock ledger, pre-invoice issued_qty × Master PTR, and Party/Sales Rep balances.'
                            : 'Approving posts an immutable INWARD_CORRECTION delta and updates the linked inward receipt.'}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectingId(req.id);
                              setRejectionReasonInput('');
                            }}
                            className={THEME_CLASSES.buttonDestructiveSubtle}
                          >
                            <XCircle size={14} /> Reject
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || !guardResult.allowed}
                            onClick={() => handleApproveStockCorrection(req)}
                            className={`${THEME_CLASSES.buttonSuccess} disabled:opacity-50 disabled:cursor-not-allowed`}
                          >
                            <CheckCircle2 size={14} />
                            {isBusy ? 'Cascading...' : 'Approve & Cascade'}
                          </button>
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="text-[11px] text-fg-muted flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                      <span>
                        {isApproved ? 'Approved' : 'Rejected'} by{' '}
                        <strong className="text-fg">{req.reviewed_by_name || 'Admin'}</strong> (
                        {req.reviewed_by_role || 'ADMIN'}) on{' '}
                        <span className="font-mono tabular-nums">{(req.reviewed_at || req.updated_at || req.requested_at).replace('T', ' ').slice(0, 16)}</span>
                      </span>
                      {req.rejection_reason && (
                        <span className="text-destructive-fg font-semibold">
                          Rejection Reason: {req.rejection_reason}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}

      {/* CFS MARGIN PAYOUTS QUEUE */}
      {queueSection === 'MARGIN_PAYOUTS' &&
        (filteredMarginPayouts.length === 0 ? (
          <div className="p-10 text-center card-surface border-dashed rounded-2xl text-xs text-fg-muted space-y-2">
            <Wallet size={26} className="mx-auto text-fg-subtle" />
            <div className="text-sm font-bold text-fg-emphasized">
              No {statusFilter === 'ALL' ? '' : statusFilter.replace(/_/g, ' ').toLowerCase()} CFS Margin Payout requests
            </div>
            <p className="max-w-md mx-auto">
              When the Accountant submits eligible unlocked CFS margin accruals for payout release, they appear here for Admin / Sub-Admin authorization.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredMarginPayouts.map((req) => {
              const isPending = req.status === 'PENDING_ADMIN_APPROVAL';
              const isApproved = req.status === 'APPROVED_FOR_PAYOUT' || req.status === 'PAID';
              const isRejecting = rejectingId === req.id;
              const isBusy = processingId === req.id;
              const linkedEntries = (req.ledger_entry_ids || [])
                .map((eid) => cfsMarginLedger.find((e) => e.id === eid))
                .filter((e): e is NonNullable<typeof e> => Boolean(e));

              return (
                <div
                  key={req.id}
                  className={`card-surface rounded-2xl p-4 space-y-3 transition-colors ${
                    isPending
                      ? 'border-warning-border'
                      : isApproved
                        ? 'border-success-border'
                        : 'border-destructive-border'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-sm text-fg-emphasized tabular-nums">
                          {req.request_number}
                        </span>
                        <span className={THEME_CLASSES.badgeBrand}>
                          {req.payout_cycle} Cycle
                        </span>
                        <span className={getStatusBadgeClasses(req.status)}>
                          {isPending && <Clock size={11} />}
                          {isApproved && <CheckCircle2 size={11} />}
                          {!isPending && !isApproved && <XCircle size={11} />}
                          {req.status}
                        </span>
                      </div>

                      <div className="text-xs text-fg flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="font-bold text-fg-emphasized">{req.cfs_name}</span>
                        {req.cfs_user_code && (
                          <span className="font-mono text-brand-fg font-bold">{req.cfs_user_code}</span>
                        )}
                        <span className="text-fg-subtle">•</span>
                        <span>{req.ledger_entry_ids.length} linked invoice accrual(s)</span>
                      </div>

                      <div className="text-[11px] text-fg-muted flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1">
                          <UserCheck size={12} className="text-fg-subtle" />
                          Initiated by <strong className="text-fg">{req.requested_by_name}</strong> ({req.requested_by_role || 'ACCOUNTANT'})
                        </span>
                        <span>•</span>
                        <span className="font-mono tabular-nums">{req.requested_at.replace('T', ' ').slice(0, 16)}</span>
                      </div>
                    </div>

                    <div className="bg-muted border border-border rounded-xl px-4 py-2 text-right font-mono tabular-nums text-xs">
                      <span className="block text-[9px] text-fg-muted font-sans uppercase">Total Payout Release</span>
                      <span className="text-base font-bold text-success-fg">
                        ₹{Number(req.total_margin_amount || 0).toLocaleString('en-IN')}
                      </span>
                    </div>
                  </div>

                  {/* Itemized Linked Invoice Accruals */}
                  {linkedEntries.length > 0 && (
                    <div className="bg-muted border border-border rounded-xl p-2.5 space-y-1.5 text-[11px]">
                      <div className="text-[10px] font-bold uppercase text-fg-muted">
                        Linked Fully-Paid Invoices &amp; Margin Breakdown
                      </div>
                      <div className="divide-y divide-border">
                        {linkedEntries.map((ent) => {
                          const linkedInv = ent.invoice_id
                            ? invoices.find((i) => i.id === ent.invoice_id)
                            : undefined;
                          const isPaidOk = !linkedInv || linkedInv.status === 'PAID';
                          return (
                            <div key={ent.id} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-bold text-info-fg">{ent.invoice_number}</span>
                                <span className="text-fg-muted">{ent.retailer_name || 'Outlet'}</span>
                                <span
                                  className={
                                    isPaidOk ? THEME_CLASSES.badgeSuccess : THEME_CLASSES.badgePending
                                  }
                                >
                                  {linkedInv ? `${linkedInv.status} (100% Verified)` : 'Settled'}
                                </span>
                              </div>
                              <div className="font-mono tabular-nums text-fg">
                                Gross ₹{Number(ent.gross_order_amount || 0).toLocaleString('en-IN')} @ {ent.margin_rate_percent}% ={' '}
                                <strong className="text-success-fg">
                                  ₹{Number(ent.credit_amount || 0).toLocaleString('en-IN')}
                                </strong>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {req.notes && (
                    <div className="p-2.5 bg-muted border border-border rounded-xl text-xs text-fg">
                      <span className="text-[10px] font-bold uppercase text-fg-subtle mr-2">Notes:</span>
                      {req.notes}
                    </div>
                  )}

                  {isPending ? (
                    isRejecting ? (
                      <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl space-y-2.5 text-xs">
                        <label className="block font-bold text-destructive-fg">
                          Mandatory Rejection Reason (Accruals will revert to ELIGIBLE_FOR_PAYOUT):
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={rejectionReasonInput}
                            onChange={(e) => setRejectionReasonInput(e.target.value)}
                            placeholder="e.g. Hold payout until weekly reconciliation closes"
                            className={`${THEME_CLASSES.input} flex-1 min-w-[220px]`}
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleConfirmRejectMarginPayout(req)}
                            className={THEME_CLASSES.buttonDestructiveSolid}
                          >
                            {isBusy ? 'Rejecting...' : 'Confirm Reject'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectingId(null);
                              setRejectionReasonInput('');
                            }}
                            className={THEME_CLASSES.buttonSecondary}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div className="text-[11px] text-warning-fg flex items-center gap-1.5">
                          <ShieldAlert size={14} className="shrink-0" />
                          Accountant cannot record UTR disbursement until an Admin / Sub-Admin approves this payout release.
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectingId(req.id);
                              setRejectionReasonInput('');
                            }}
                            className={THEME_CLASSES.buttonDestructiveSubtle}
                          >
                            <XCircle size={14} /> Reject
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleApproveMarginPayout(req)}
                            className={THEME_CLASSES.buttonSuccess}
                          >
                            <CheckCircle2 size={14} />
                            {isBusy ? 'Approving...' : 'Approve Payout Release'}
                          </button>
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="text-[11px] text-fg-muted flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                      <span>
                        {req.status === 'REJECTED' ? 'Rejected' : 'Approved'} by{' '}
                        <strong className="text-fg">{req.reviewed_by_name || 'Admin'}</strong> (
                        {req.reviewed_by_role || 'ADMIN'})
                        {req.reviewed_at ? ` on ${req.reviewed_at.replace('T', ' ').slice(0, 16)}` : ''}
                      </span>
                      {req.status === 'PAID' && (
                        <span className="font-mono font-semibold text-success-fg">
                          Disbursed via {req.payout_mode} • UTR: {req.utr_number} ({req.payout_date})
                        </span>
                      )}
                      {req.rejection_reason && (
                        <span className="text-destructive-fg font-semibold">
                          Rejection Reason: {req.rejection_reason}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}

      {/* Proof Image Lightbox Modal */}
      {previewProofUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setPreviewProofUrl(null)}
        >
          <div
            className="card-surface rounded-2xl p-4 max-w-2xl w-full space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-fg-emphasized">Dispatcher Proof Attachment</h3>
              <button
                type="button"
                onClick={() => setPreviewProofUrl(null)}
                className={THEME_CLASSES.buttonSecondary}
              >
                <X size={14} /> Close
              </button>
            </div>
            <img
              src={previewProofUrl}
              alt="Dispatcher Proof"
              className="w-full max-h-[70vh] object-contain rounded-xl border border-border bg-muted"
            />
          </div>
        </div>
      )}
    </div>
  );
};
