import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Check, CheckCheck, ArrowRight } from 'lucide-react';
import { useAppStore } from '../../data/store';
import type { NotificationType, UserRole, WorkflowNotification } from '../../types';
import { formatBestISTDateTime, sortNewestFirst } from '../../utils/dateFormat';

interface NotificationBellProps {
  onNavigate?: (module: string) => void;
}

const NOTIFICATION_CATEGORY_MAP: Record<NotificationType, string> = {
  VERIFIED_PARALLEL_ALERT: 'Order Verified',
  PO_SUBMITTED: 'Purchase Order',
  ORDER_CONFIRMED_PO_SUBMITTED: 'PO Confirmed',
  ORDER_CONFIRMED_DEPOT_STOCK: 'Depot Allocation',
  READY_FOR_PICKUP: 'Ready for Pickup',
  PRINCIPLE_DISPATCH: 'Principal Dispatch',
  INWARD_COMPLETED: 'Stock Inward',
  OUTWARD_ALLOCATED: 'Outward Dispatch',
  ORDER_CANCELLED_CREDIT_LIMIT: 'Credit Hold',
  ORDER_AMENDED_PARTIAL_APPROVAL: 'Order Amended',
  ORDER_VERIFIED_LOCKED: 'Order Locked',
  REMITTANCE_VERIFIED: 'Remittance Verified',
  CREDIT_NOTE_PENDING_APPROVAL: 'Credit Note Pending',
  CREDIT_NOTE_APPROVED: 'Credit Note Approved',
  CREDIT_NOTE_REJECTED: 'Credit Note Rejected',
  PAYMENT_VERIFIED: 'Payment Verified',
  PAYMENT_SHORT_RECEIPT_PENDING: 'Short Receipt Pending',
  PAYMENT_SHORT_RECEIPT_APPROVED: 'Short Receipt Approved',
  PAYMENT_SHORT_RECEIPT_REJECTED: 'Short Receipt Rejected',
  STOCK_CORRECTION_PENDING: 'Stock Correction',
  STOCK_CORRECTION_APPROVED: 'Correction Approved',
  STOCK_CORRECTION_REJECTED: 'Correction Rejected',
  ORDER_ISSUED_QTY_UPDATED: 'Dispatch Qty Updated',
  MARGIN_PAYOUT_REQUESTED: 'Margin Payout',
  MARGIN_PAYOUT_APPROVED: 'Payout Approved',
  MARGIN_PAYOUT_REJECTED: 'Payout Rejected',
  MARGIN_PAYOUT_PAID: 'Payout Released',
  PARTIAL_DELIVERY_LOGGED: 'Partial Delivery',
  INWARD_VARIANCE_LOGGED: 'Inward Variance',
  DELIVERY_QTY_ADJUSTED: 'Delivery Qty Adjusted',
  CLAIM_RAISED: 'Claim Raised',
  CLAIM_SETTLED: 'Claim Settled',
  CLAIM_REJECTED: 'Claim Rejected',
  CLAIM_EXPORTED: 'Claim Exported',
  BE_DELEGATION_UPDATED: 'Desk Delegation',
};

function resolveTargetModule(notif: WorkflowNotification): string | null {
  switch (notif.type) {
    case 'VERIFIED_PARALLEL_ALERT':
    case 'PO_SUBMITTED':
    case 'ORDER_CONFIRMED_PO_SUBMITTED':
    case 'ORDER_CONFIRMED_DEPOT_STOCK':
    case 'ORDER_AMENDED_PARTIAL_APPROVAL':
    case 'ORDER_VERIFIED_LOCKED':
    case 'ORDER_CANCELLED_CREDIT_LIMIT':
      return 'orders';
    case 'PRINCIPLE_DISPATCH':
    case 'INWARD_COMPLETED':
    case 'OUTWARD_ALLOCATED':
    case 'READY_FOR_PICKUP':
    case 'STOCK_CORRECTION_PENDING':
    case 'STOCK_CORRECTION_APPROVED':
    case 'STOCK_CORRECTION_REJECTED':
    case 'ORDER_ISSUED_QTY_UPDATED':
    case 'INWARD_VARIANCE_LOGGED':
      return 'inventory';
    case 'CREDIT_NOTE_PENDING_APPROVAL':
    case 'CREDIT_NOTE_APPROVED':
    case 'CREDIT_NOTE_REJECTED':
    case 'PARTIAL_DELIVERY_LOGGED':
    case 'DELIVERY_QTY_ADJUSTED':
    case 'BE_DELEGATION_UPDATED':
      return 'billing';
    case 'PAYMENT_VERIFIED':
    case 'PAYMENT_SHORT_RECEIPT_PENDING':
    case 'PAYMENT_SHORT_RECEIPT_APPROVED':
    case 'PAYMENT_SHORT_RECEIPT_REJECTED':
    case 'REMITTANCE_VERIFIED':
    case 'MARGIN_PAYOUT_REQUESTED':
    case 'MARGIN_PAYOUT_APPROVED':
    case 'MARGIN_PAYOUT_REJECTED':
    case 'MARGIN_PAYOUT_PAID':
      return 'credit';
    case 'CLAIM_RAISED':
    case 'CLAIM_SETTLED':
    case 'CLAIM_REJECTED':
    case 'CLAIM_EXPORTED':
      return 'claims';
    default:
      return null;
  }
}

export const NotificationBell: React.FC<NotificationBellProps> = ({ onNavigate }) => {
  const {
    workflowNotifications,
    activeTenant,
    currentUser,
    activeRole,
    markNotificationAsRead,
  } = useAppStore();

  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const userAssignedRole = (currentUser?.role || activeRole || 'ADMIN') as UserRole;
  const activeTenantId = activeTenant?.id;

  const visibleNotifications = useMemo(() => {
    const filtered = (workflowNotifications || []).filter((n) => {
      if (activeTenantId && n.tenant_id !== activeTenantId) return false;
      const roles = n.target_roles || [];
      const matchesRole = roles.includes(userAssignedRole) || roles.includes('ALL');
      if (!matchesRole) return false;
      if (n.target_user_id && currentUser?.id && n.target_user_id !== currentUser.id) return false;
      return true;
    });
    return sortNewestFirst(filtered);
  }, [workflowNotifications, activeTenantId, userAssignedRole, currentUser?.id]);

  const unreadNotifications = useMemo(
    () => visibleNotifications.filter((n) => !n.is_read),
    [visibleNotifications]
  );

  const unreadCount = unreadNotifications.length;
  const badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleMarkAllRead = () => {
    unreadNotifications.forEach((n) => markNotificationAsRead(n.id));
  };

  const handleNotificationClick = (notif: WorkflowNotification) => {
    if (!notif.is_read) {
      markNotificationAsRead(notif.id);
    }
    const targetMod = resolveTargetModule(notif);
    if (targetMod && onNavigate) {
      onNavigate(targetMod);
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        title="Notifications"
        className="relative w-9 h-9 rounded-lg bg-surface border border-border-strong text-fg-muted hover:text-fg-emphasized hover:bg-muted transition-colors flex items-center justify-center shrink-0 cursor-pointer"
      >
        <Bell size={16} />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-semibold leading-none flex items-center justify-center tabular-nums ring-2 ring-header-bg">
            {badgeLabel}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 mt-2 w-96 max-w-[calc(100vw-2rem)] bg-elevated border border-border shadow-[var(--shadow-modal)] rounded-xl z-50 overflow-hidden text-xs"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 bg-surface">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-semibold text-fg-emphasized">Notifications</span>
              <span className="px-1.5 py-0.5 rounded-md bg-neutral-subtle border border-neutral-border text-[10px] font-semibold text-fg-muted tabular-nums">
                {unreadCount} unread
              </span>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-fg hover:underline cursor-pointer shrink-0"
              >
                <CheckCheck size={13} />
                Mark All Read
              </button>
            )}
          </div>

          {/* Body */}
          <div className="max-h-[360px] overflow-y-auto divide-y divide-border">
            {visibleNotifications.length === 0 ? (
              <div className="px-5 py-10 text-center space-y-1.5">
                <div className="w-9 h-9 rounded-full bg-muted border border-border mx-auto flex items-center justify-center text-fg-subtle">
                  <Bell size={16} />
                </div>
                <p className="text-xs font-medium text-fg-emphasized">
                  All caught up — no unread notifications
                </p>
                <p className="text-[11px] text-fg-muted">
                  Workflow updates for your role will appear here.
                </p>
              </div>
            ) : (
              visibleNotifications.slice(0, 30).map((notif) => {
                const categoryLabel =
                  NOTIFICATION_CATEGORY_MAP[notif.type] || 'Workflow Update';
                const targetModule = resolveTargetModule(notif);
                const timestampText = formatBestISTDateTime(
                  [notif.created_at, notif.timestamp],
                  'Just now'
                );

                return (
                  <div
                    key={notif.id}
                    className={`px-4 py-3 transition-colors ${
                      notif.is_read ? 'bg-elevated opacity-80' : 'bg-brand-subtle/30'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleNotificationClick(notif)}
                        className="text-left min-w-0 flex-1 cursor-pointer group"
                      >
                        <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                          {!notif.is_read && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-brand-solid shrink-0"
                              aria-label="Unread"
                            />
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-neutral-subtle border border-neutral-border text-[10px] font-medium text-fg-muted">
                            {categoryLabel}
                          </span>
                          {notif.related_entity_id && (
                            <span className="text-[10px] font-mono text-fg-subtle tabular-nums">
                              #{notif.related_entity_id}
                            </span>
                          )}
                        </div>
                        <div className="font-semibold text-fg-emphasized text-xs leading-snug group-hover:text-brand-fg transition-colors">
                          {notif.title}
                        </div>
                        <p className="text-[11px] text-fg-muted mt-0.5 leading-relaxed">
                          {notif.message}
                        </p>
                        <div className="mt-1.5 flex items-center gap-2 text-[10px] text-fg-subtle font-mono tabular-nums">
                          <span>{timestampText}</span>
                          {targetModule && (
                            <span className="inline-flex items-center gap-0.5 font-sans font-medium text-brand-fg opacity-0 group-hover:opacity-100 transition-opacity">
                              Open <ArrowRight size={10} />
                            </span>
                          )}
                        </div>
                      </button>

                      {!notif.is_read && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            markNotificationAsRead(notif.id);
                          }}
                          className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-surface border border-border-strong text-[10px] font-medium text-fg-muted hover:text-fg-emphasized hover:bg-muted transition-colors cursor-pointer"
                          title="Mark Read"
                        >
                          <Check size={11} />
                          Read
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
