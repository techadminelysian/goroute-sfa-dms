import React, { useState } from 'react';
import { useAppStore } from '../../data/store';
import { AccountingSystem, CfsPayoutCycle } from '../../types';
import { validateGSTIN, validateStoreName } from '../../utils/validators';
import { isTenantSettingsAuthorized } from '../../utils/authClient';
import { THEME_CLASSES } from '../../theme/tokens';
import { Settings, Sliders, CheckCircle2, Shield, Palette, Building2, AlertCircle, Sun, Moon, ShieldAlert } from 'lucide-react';

interface TenantSettingsModalProps {
  onClose: () => void;
}

export const TenantSettingsModal: React.FC<TenantSettingsModalProps> = ({ onClose }) => {
  const {
    activeTenant,
    activeTenantSettings,
    currentUser,
    updateTenantBranding,
    updateTenantSettings,
    theme,
    setTheme
  } = useAppStore();

  const isAuthorized = isTenantSettingsAuthorized(currentUser);

  const [tenantName, setTenantName] = useState(activeTenant.name);
  const [accentColor, setAccentColor] = useState(activeTenant.accent_color);
  const [gstin, setGstin] = useState(activeTenant.gstin);

  const [creditLimit, setCreditLimit] = useState(activeTenantSettings.credit_limit_default);
  const [creditDays, setCreditDays] = useState(activeTenantSettings.credit_days_threshold);
  const [claimDays, setClaimDays] = useState(activeTenantSettings.claim_recoverable_days);
  const [stockFreq, setStockFreq] = useState(activeTenantSettings.stock_count_frequency);
  const [defaultCfsCycle, setDefaultCfsCycle] = useState<CfsPayoutCycle>(
    activeTenantSettings.default_cfs_payout_cycle || 'WEEKLY'
  );
  const [accountingSys, setAccountingSys] = useState<AccountingSystem>(activeTenantSettings.accounting_integration);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  if (!isAuthorized) {
    return (
      <div className={THEME_CLASSES.modalBackdrop}>
        <div className="modal-panel border-destructive-border rounded-2xl max-w-md w-full p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-destructive-subtle border border-destructive-border text-destructive-fg flex items-center justify-center mx-auto">
            <ShieldAlert size={24} />
          </div>
          <div>
            <h3 className="font-bold text-fg-emphasized text-base">Backend Team Access Only</h3>
            <p className="text-xs text-fg-muted mt-1">
              Tenant Settings are restricted to backend administrator with User ID <strong>7830260134</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`${THEME_CLASSES.buttonSecondary} w-full py-2`}
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  const gstinStatus = validateGSTIN(gstin, false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const nameVal = validateStoreName(tenantName);
    if (!nameVal.isValid) {
      setFeedback({ type: 'error', text: `Distributor Name Error: ${nameVal.error}` });
      return;
    }

    if (gstin.trim()) {
      const gVal = validateGSTIN(gstin, true);
      if (!gVal.isValid) {
        setFeedback({ type: 'error', text: `GSTIN Registration Error: ${gVal.error}` });
        return;
      }
    }

    updateTenantBranding(activeTenant.id, {
      name: nameVal.formatted!,
      accent_color: accentColor,
      gstin: gstin.trim().toUpperCase(),
    });

    updateTenantSettings(activeTenant.id, {
      credit_limit_default: creditLimit,
      credit_days_threshold: creditDays,
      claim_recoverable_days: claimDays,
      stock_count_frequency: stockFreq,
      default_cfs_payout_cycle: defaultCfsCycle,
      accounting_integration: accountingSys,
    });

    setFeedback({ type: 'success', text: `Settings saved successfully for "${nameVal.formatted}".` });
    setTimeout(() => {
      onClose();
    }, 600);
  };

  return (
    <div className={THEME_CLASSES.modalBackdrop}>
      <div className="modal-panel rounded-2xl w-full max-w-lg p-6 text-fg space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <h2 className="text-base font-bold text-fg-emphasized flex items-center gap-2">
            <Settings size={18} className="text-brand-fg" />
            Tenant Configuration &amp; White-Label Rules
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-fg-muted hover:text-fg text-xs font-bold p-1 rounded-lg hover:bg-muted cursor-pointer"
          >
            ✕
          </button>
        </div>

        {feedback && (
          <div
            className={`px-3 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              feedback.type === 'success'
                ? 'bg-success-subtle border-success-border text-success-fg'
                : 'bg-destructive-subtle border-destructive-border text-destructive-fg'
            }`}
          >
            {feedback.type === 'success' ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
            <span>{feedback.text}</span>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4 text-xs">
          {/* Section 1: Tenant Branding */}
          <div className="p-3 bg-muted border border-border rounded-xl space-y-3">
            <div className="font-semibold text-fg-emphasized flex items-center gap-1.5 text-xs">
              <Building2 size={14} className="text-brand-fg" /> Tenant Branding &amp; Identity
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-fg-muted mb-1 font-medium">Distributor Name</label>
                <input
                  type="text"
                  value={tenantName}
                  onChange={(e) => setTenantName(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full py-1.5`}
                  required
                />
              </div>

              <div>
                <label className="block text-fg-muted mb-1 font-medium flex items-center justify-between">
                  <span>GSTIN Registration</span>
                  {gstin.length > 0 && (
                    <span className="text-[10px]">
                      {gstinStatus.isValid ? (
                        <span className="text-success-fg font-semibold flex items-center gap-0.5">
                          <CheckCircle2 size={11} /> Valid
                        </span>
                      ) : (
                        <span className="text-destructive-fg font-semibold flex items-center gap-0.5">
                          <AlertCircle size={11} /> Invalid
                        </span>
                      )}
                    </span>
                  )}
                </label>
                <input
                  type="text"
                  maxLength={15}
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/[\s-]/g, ''))}
                  className={`${THEME_CLASSES.input} w-full py-1.5 font-mono uppercase ${
                    gstin.length > 0
                      ? gstinStatus.isValid
                        ? 'border-success-solid'
                        : 'border-destructive-solid'
                      : ''
                  }`}
                  placeholder="27AAAAA0000A1Z5"
                />
              </div>
            </div>

            <div>
              <label className="block text-fg-muted mb-1 font-medium">Tenant Accent Color</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="w-8 h-8 rounded border border-border bg-transparent cursor-pointer"
                />
                <span className="font-mono text-fg">{accentColor}</span>
              </div>
            </div>
          </div>

          {/* Section 2: Operational Thresholds */}
          <div className="p-3 bg-muted border border-border rounded-xl space-y-3">
            <div className="font-semibold text-fg-emphasized flex items-center gap-1.5 text-xs">
              <Sliders size={14} className="text-warning-fg" /> Credit &amp; Claims Threshold Rules
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-fg-muted mb-1 font-medium">Credit Limit Threshold (₹)</label>
                <input
                  type="number"
                  value={creditLimit}
                  onChange={(e) => setCreditLimit(Number(e.target.value))}
                  className={`${THEME_CLASSES.input} w-full py-1.5 font-mono tabular-nums`}
                />
              </div>

              <div>
                <label className="block text-fg-muted mb-1 font-medium">Credit Days Threshold</label>
                <input
                  type="number"
                  value={creditDays}
                  onChange={(e) => setCreditDays(Number(e.target.value))}
                  className={`${THEME_CLASSES.input} w-full py-1.5 font-mono tabular-nums`}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-fg-muted mb-1 font-medium">Claim Recoverable Window (Days)</label>
                <input
                  type="number"
                  value={claimDays}
                  onChange={(e) => setClaimDays(Number(e.target.value))}
                  className={`${THEME_CLASSES.input} w-full py-1.5 font-mono tabular-nums`}
                />
              </div>

              <div>
                <label className="block text-fg-muted mb-1 font-medium">Stock Tally Frequency</label>
                <select
                  value={stockFreq}
                  onChange={(e) => setStockFreq(e.target.value as any)}
                  className={`${THEME_CLASSES.select} w-full py-1.5`}
                >
                  <option value="DAILY">DAILY</option>
                  <option value="WEEKLY">WEEKLY</option>
                  <option value="BIWEEKLY">BIWEEKLY</option>
                  <option value="MONTHLY">MONTHLY</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-fg-muted mb-1 font-medium">Default CFS Margin Payout Cycle</label>
              <select
                value={defaultCfsCycle}
                onChange={(e) => setDefaultCfsCycle(e.target.value as CfsPayoutCycle)}
                className={`${THEME_CLASSES.select} w-full py-1.5`}
              >
                <option value="WEEKLY">Weekly Payout Cycle</option>
                <option value="BI_WEEKLY">Bi-Weekly (15 Days) Cycle</option>
                <option value="MONTHLY">Monthly Payout Cycle</option>
              </select>
            </div>
          </div>

          {/* Section 3: Swappable Accounting Integration */}
          <div className="p-3 bg-muted border border-border rounded-xl space-y-2">
            <div className="font-semibold text-fg-emphasized flex items-center gap-1.5 text-xs">
              <Shield size={14} className="text-success-fg" /> Swappable Accounting Module
            </div>
            <select
              value={accountingSys}
              onChange={(e) => setAccountingSys(e.target.value as any)}
              className={`${THEME_CLASSES.select} w-full py-1.5 font-semibold`}
            >
              <option value="ZOHO">Zoho Finance / Books (Reference Tenant)</option>
              <option value="TALLY">Tally Prime ERP</option>
              <option value="SAP">SAP S/4HANA</option>
              <option value="CUSTOM">Custom REST API</option>
              <option value="NONE">None (Manual Reconciliation)</option>
            </select>
          </div>

          {/* Section 4: Application UI Theme Selection */}
          <div className="p-3 bg-muted border border-border rounded-xl space-y-2">
            <div className="font-semibold text-fg-emphasized flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5">
                <Palette size={14} className="text-brand-fg" /> UI Theme Appearance
              </span>
              <span className="text-[10px] text-fg-muted font-normal">
                Unified OKLCH Light &amp; Dark Modes
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`p-3 rounded-xl border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                  theme === 'dark'
                    ? 'bg-brand-subtle border-brand-border text-fg-emphasized'
                    : 'bg-surface border-border text-fg-muted hover:text-fg'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-lg bg-surface border border-border flex items-center justify-center text-brand-fg">
                      <Moon size={13} />
                    </div>
                    <span className="font-bold text-xs text-fg-emphasized">Dark Theme</span>
                  </div>
                  {theme === 'dark' && (
                    <span className={THEME_CLASSES.badgeBrand}>Active</span>
                  )}
                </div>
                <p className="text-[10px] text-fg-muted leading-relaxed">
                  Deep cool-slate palette (#090B0E / #111419) engineered for low-light operations rooms.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`p-3 rounded-xl border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                  theme === 'light'
                    ? 'bg-brand-subtle border-brand-border text-fg-emphasized'
                    : 'bg-surface border-border text-fg-muted hover:text-fg'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-lg bg-surface border border-border flex items-center justify-center text-brand-fg">
                      <Sun size={13} />
                    </div>
                    <span className="font-bold text-xs text-fg-emphasized">Executive Light</span>
                  </div>
                  {theme === 'light' && (
                    <span className={THEME_CLASSES.badgeBrand}>Active</span>
                  )}
                </div>
                <p className="text-[10px] text-fg-muted leading-relaxed">
                  Crisp off-white canvas (#F8FAFC), elevated white surfaces, and Cobalt Royal Blue accents.
                </p>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              className={THEME_CLASSES.buttonSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={THEME_CLASSES.buttonPrimary}
            >
              <CheckCircle2 size={14} /> Save Configuration
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
