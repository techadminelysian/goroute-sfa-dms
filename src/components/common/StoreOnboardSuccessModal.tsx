import React from 'react';
import { Retailer } from '../../types';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import {
  CheckCircle2,
  Store,
  Phone,
  MapPin,
  FileText,
  CreditCard,
  UserCheck,
  ShoppingBag,
  ArrowRight,
  X,
  BadgeCheck,
  Sparkles
} from 'lucide-react';

interface StoreOnboardSuccessModalProps {
  retailer: Retailer | null;
  onClose: () => void;
  onAction?: (action: 'ORDER' | 'PAYMENT' | 'CLOSE') => void;
  actionLabel?: string;
}

export const StoreOnboardSuccessModal: React.FC<StoreOnboardSuccessModalProps> = ({
  retailer,
  onClose,
  onAction,
  actionLabel = 'Punch Order for Store'
}) => {
  if (!retailer) return null;

  return (
    <div className={THEME_CLASSES.modalBackdrop}>
      <div className="modal-panel border-success-border rounded-2xl w-full max-w-md overflow-hidden">
        {/* Top Header */}
        <div className="bg-success-muted border-b border-border p-5 text-center relative">
          <button
            type="button"
            onClick={onClose}
            className="absolute top-4 right-4 p-1.5 text-fg-muted hover:text-fg rounded-lg hover:bg-surface transition cursor-pointer"
            aria-label="Close"
          >
            <X size={18} />
          </button>

          <div className="w-14 h-14 rounded-full bg-success-subtle border-2 border-success-solid flex items-center justify-center mx-auto mb-3 text-success-fg">
            <CheckCircle2 size={30} className="stroke-[2.5]" />
          </div>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-success-subtle border border-success-border text-[10px] font-semibold text-success-fg uppercase tracking-wider mb-1">
            <Sparkles size={11} /> Registration Verified
          </div>

          <h2 className="text-lg font-bold text-fg-emphasized">Store Onboarded Successfully!</h2>
          <p className="text-xs text-fg-muted mt-1 max-w-xs mx-auto">
            The outlet has been registered and is now active for instant order punching and beat distribution.
          </p>
        </div>

        {/* Store Detail Summary Card */}
        <div className="p-5 space-y-3.5">
          <div className="bg-muted border border-border rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2 border-b border-border pb-2.5">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-success-subtle border border-success-border text-success-fg">
                  <Store size={18} />
                </div>
                <div>
                  <h3 className="font-bold text-fg-emphasized text-sm">{retailer.name}</h3>
                  <div className="flex items-center gap-2 text-[10px] text-fg-muted">
                    <span className="font-mono text-success-fg font-semibold">{retailer.code}</span>
                    <span>•</span>
                    <span className="px-1.5 py-0.5 rounded bg-surface border border-border text-fg font-medium">
                      {retailer.channel} Trade
                    </span>
                  </div>
                </div>
              </div>
              <span className={getStatusBadgeClasses('ACTIVE')}>
                <BadgeCheck size={11} /> Active
              </span>
            </div>

            {/* Grid of Attributes */}
            <div className="grid grid-cols-2 gap-2 text-xs pt-1">
              <div className="bg-surface p-2 rounded-lg border border-border">
                <div className="text-[10px] text-fg-muted flex items-center gap-1 mb-0.5">
                  <Phone size={10} className="text-success-fg" /> Contact (Unique ID)
                </div>
                <div className="font-mono tabular-nums font-semibold text-fg text-[11px]">{retailer.phone}</div>
              </div>

              <div className="bg-surface p-2 rounded-lg border border-border">
                <div className="text-[10px] text-fg-muted flex items-center gap-1 mb-0.5">
                  <MapPin size={10} className="text-info-fg" /> Beat Route
                </div>
                <div className="font-medium text-fg text-[11px] truncate">{retailer.beat_name}</div>
              </div>

              <div className="bg-surface p-2 rounded-lg border border-border">
                <div className="text-[10px] text-fg-muted flex items-center gap-1 mb-0.5">
                  <FileText size={10} className="text-warning-fg" /> GSTIN Number
                </div>
                <div className="font-mono text-[11px] text-fg truncate">
                  {retailer.gstin || <span className="text-fg-subtle italic">Unregistered / Composition</span>}
                </div>
              </div>

              <div className="bg-surface p-2 rounded-lg border border-border">
                <div className="text-[10px] text-fg-muted flex items-center gap-1 mb-0.5">
                  <CreditCard size={10} className="text-brand-fg" /> Credit Limit
                </div>
                <div className="font-semibold font-mono tabular-nums text-fg text-[11px]">
                  ₹{retailer.credit_limit.toLocaleString('en-IN')}
                </div>
              </div>
            </div>

            {retailer.contact_person && (
              <div className="text-[11px] text-fg-muted flex items-center gap-1.5 px-1 pt-1">
                <UserCheck size={12} className="text-fg-subtle" />
                <span>Contact Person: <strong className="text-fg">{retailer.contact_person}</strong></span>
              </div>
            )}
          </div>

          {/* Action buttons */}
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                if (onAction) onAction('ORDER');
                onClose();
              }}
              className={`${THEME_CLASSES.buttonSuccess} flex-1 py-2.5`}
            >
              <ShoppingBag size={14} />
              <span>{actionLabel}</span>
              <ArrowRight size={13} />
            </button>

            <button
              type="button"
              onClick={onClose}
              className={`${THEME_CLASSES.buttonSecondary} px-4 py-2.5`}
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
