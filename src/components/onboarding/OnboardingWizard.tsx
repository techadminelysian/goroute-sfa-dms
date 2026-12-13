import React, { useState } from 'react';
import { useAppStore } from '../../data/store';
import { Tenant, TenantSettings, AccountingSystem } from '../../types';
import { isOnboardingAuthorized } from '../../utils/authClient';
import { THEME_CLASSES } from '../../theme/tokens';
import {
  Sparkles,
  Building2,
  Building,
  Warehouse,
  Boxes,
  Sliders,
  CheckCircle,
  ArrowRight,
  ArrowLeft,
  Plus,
  Trash2,
  ShieldAlert,
  AlertCircle
} from 'lucide-react';

interface OnboardingWizardProps {
  onComplete: () => void;
}

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({ onComplete }) => {
  const { addTenant, addCompany, addDispatchPoint, addSKU, currentUser } = useAppStore();

  const isAuthorized = isOnboardingAuthorized(currentUser);

  const [step, setStep] = useState<number>(1);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const [tenantName, setTenantName] = useState('');
  const [tenantType, setTenantType] = useState<'CF' | 'SUPER_STOCKIST' | 'TCD'>('TCD');
  const [accentColor, setAccentColor] = useState('#1e3a8a');
  const [gstin, setGstin] = useState('');
  const [address] = useState('');
  const [phone] = useState('');
  const [email, setEmail] = useState('');

  const [companies, setCompanies] = useState<any[]>([
    { name: '', code: '', relationship_type: 'CF', gstin: '', contact_person: '' }
  ]);

  const [dispatchPoints, setDispatchPoints] = useState<any[]>([
    { name: 'Central Warehouse', code: 'WH-01', address: '', supervisor_name: '' }
  ]);

  const [skus, setSkus] = useState<any[]>([
    { name: '', code: '', mrp: 100, landing_price: 80, selling_price: 85, below_cost_flag: false, tax_rate: 18 }
  ]);

  const [creditLimit, setCreditLimit] = useState<number>(50000);
  const [creditDays, setCreditDays] = useState<number>(15);
  const [claimDays, setClaimDays] = useState<number>(45);
  const [stockFreq, setStockFreq] = useState<'DAILY' | 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY'>('WEEKLY');
  const [accountingSys, setAccountingSys] = useState<AccountingSystem>('ZOHO');

  if (!isAuthorized) {
    return (
      <div className="modal-panel border-destructive-border rounded-2xl max-w-md w-full p-6 text-center space-y-4 mx-auto my-12">
        <div className="w-12 h-12 rounded-full bg-destructive-subtle border border-destructive-border text-destructive-fg flex items-center justify-center mx-auto">
          <ShieldAlert size={24} />
        </div>
        <div>
          <h3 className="font-bold text-fg-emphasized text-base">Restricted User Access</h3>
          <p className="text-xs text-fg-muted mt-1">
            Tenant Setup and Onboarding Wizard are strictly accessible to current user: <strong>Yash Sharma</strong>.
          </p>
        </div>
        <button
          type="button"
          onClick={onComplete}
          className={`${THEME_CLASSES.buttonSecondary} w-full py-2`}
        >
          Close
        </button>
      </div>
    );
  }

  const colorPresets = ['#1e3a8a', '#0d9488', '#b91c1c', '#4f46e5', '#d97706', '#059669', '#7c3aed'];

  const handleFinishOnboarding = () => {
    setFeedback(null);
    if (!tenantName.trim()) {
      setFeedback({ type: 'error', text: 'Please enter a valid Tenant Name in Step 1.' });
      setStep(1);
      return;
    }

    const tenantId = `tenant_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

    const newTenant: Tenant = {
      id: tenantId,
      name: tenantName,
      type: tenantType,
      accent_color: accentColor,
      gstin: gstin || '07AAAAA0000A1Z5',
      address: address || 'Warehouse Complex, Main Road',
      phone: phone || '+91 99000 11223',
      email: email || 'admin@' + tenantName.toLowerCase().replace(/\s+/g, '') + '.com',
      created_at: new Date().toISOString(),
    };

    const newSettings: TenantSettings = {
      tenant_id: tenantId,
      credit_limit_default: creditLimit,
      credit_days_threshold: creditDays,
      claim_recoverable_days: claimDays,
      stock_count_frequency: stockFreq,
      accounting_integration: accountingSys,
      accounting_sync_status: accountingSys === 'NONE' ? 'DISCONNECTED' : 'SYNCED',
      enabled_channels: ['GT', 'MT', 'INSTITUTIONAL', 'ECOMMERCE', 'DIRECT'],
      require_stock_gate: true,
    };

    addTenant(newTenant, newSettings);

    const primaryDpId = `dp_${Date.now()}_0`;

    companies.forEach((comp, idx) => {
      if (comp.name) {
        const companyId = `comp_${Date.now()}_${idx}`;
        addCompany({
          id: companyId,
          tenant_id: tenantId,
          name: comp.name,
          code: comp.code || comp.name.substring(0, 4).toUpperCase(),
          relationship_type: comp.relationship_type || 'CF',
          gstin: comp.gstin || '07AABCC1234A1Z1',
          contact_person: comp.contact_person || 'Manager',
          email: 'sales@' + (comp.name || 'company').toLowerCase().replace(/\s+/g, '') + '.com',
          phone: '+91 98000 00000',
          dispatch_point_id: primaryDpId,
          logo_url: null,
        });

        skus.forEach((skuItem, sIdx) => {
          if (skuItem.name) {
            addSKU({
              id: `sku_${Date.now()}_${idx}_${sIdx}`,
              tenant_id: tenantId,
              company_id: companyId,
              code: skuItem.code || `${comp.code || 'SKU'}-${sIdx + 1}`,
              name: skuItem.name,
              category: 'General FMCG',
              hsn_code: '19053100',
              mrp: Number(skuItem.mrp) || 100,
              landing_price: Number(skuItem.landing_price) || 80,
              selling_price: Number(skuItem.selling_price) || 85,
              below_cost_flag: Boolean(skuItem.below_cost_flag || (Number(skuItem.selling_price) < Number(skuItem.landing_price))),
              expected_claim_per_unit: Number(skuItem.landing_price) > Number(skuItem.selling_price) ? (Number(skuItem.landing_price) - Number(skuItem.selling_price)) : 0,
              pack_size: '48 pcs/case',
              tax_rate: Number(skuItem.tax_rate) || 18,
            });
          }
        });
      }
    });

    dispatchPoints.forEach((dp, idx) => {
      if (dp.name) {
        addDispatchPoint({
          id: `dp_${Date.now()}_${idx}`,
          tenant_id: tenantId,
          name: dp.name,
          code: dp.code || `DP-0${idx + 1}`,
          address: dp.address || 'Central Depot Premises',
          supervisor_name: dp.supervisor_name?.trim() || 'No Supervisor',
          phone: '+91 98111 00000',
        });
      }
    });

    setFeedback({
      type: 'success',
      text: `Tenant "${tenantName}" successfully onboarded! All core entities are strictly tenant-isolated.`
    });
    setTimeout(() => {
      onComplete();
    }, 800);
  };

  return (
    <div className="max-w-4xl mx-auto my-6 modal-panel rounded-2xl p-6 text-fg">
      {/* Header Banner */}
      <div className="flex items-center justify-between pb-5 border-b border-border">
        <div>
          <div className="flex items-center gap-2 text-brand-fg font-semibold text-xs uppercase tracking-wider mb-1">
            <Sparkles size={16} />
            Module 0 — Self-Service Tenant Onboarding
          </div>
          <h2 className="text-xl font-bold text-fg-emphasized">
            Configure New FMCG Distributor Tenant
          </h2>
          <p className="text-xs text-fg-muted mt-0.5">
            Zero engineering required. Set up branding, companies, dispatch points, SKUs, and settings.
          </p>
        </div>

        <div className="flex items-center gap-1.5 text-xs font-mono tabular-nums text-fg-muted bg-muted px-3 py-1.5 rounded-lg border border-border">
          Step <span className="text-brand-fg font-bold">{step}</span> of 5
        </div>
      </div>

      {feedback && (
        <div
          className={`mt-4 px-4 py-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-success-subtle border-success-border text-success-fg'
              : 'bg-destructive-subtle border-destructive-border text-destructive-fg'
          }`}
        >
          {feedback.type === 'success' ? <CheckCircle size={15} /> : <AlertCircle size={15} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Step Progress Indicators */}
      <div className="grid grid-cols-5 gap-2 my-6">
        {[
          { num: 1, title: 'Branding', icon: Building2 },
          { num: 2, title: 'Companies', icon: Building },
          { num: 3, title: 'Dispatch', icon: Warehouse },
          { num: 4, title: 'SKUs', icon: Boxes },
          { num: 5, title: 'Settings', icon: Sliders },
        ].map((s) => (
          <button
            key={s.num}
            type="button"
            onClick={() => setStep(s.num)}
            className={`p-2.5 rounded-xl border text-left flex flex-col justify-between transition-colors cursor-pointer ${
              step === s.num
                ? 'bg-brand-subtle border-brand-border text-brand-fg font-semibold'
                : step > s.num
                ? 'bg-success-subtle border-success-border text-success-fg'
                : 'bg-muted border-border text-fg-muted'
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span>Step 0{s.num}</span>
              {step > s.num && <CheckCircle size={12} className="text-success-fg" />}
            </div>
            <div className="text-xs font-medium truncate mt-1 flex items-center gap-1.5">
              <s.icon size={14} />
              {s.title}
            </div>
          </button>
        ))}
      </div>

      {/* Step 1: Branding & Account */}
      {step === 1 && (
        <div className="space-y-4">
          <h3 className="text-sm font-semibold text-fg-emphasized flex items-center gap-2">
            <Building2 size={16} className="text-brand-fg" />
            Distributor Account &amp; White-Label Branding
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-fg mb-1">
                Distributor / Tenant Name *
              </label>
              <input
                type="text"
                placeholder="e.g., MS Enterprises or Apex Global Logistics"
                value={tenantName}
                onChange={(e) => setTenantName(e.target.value)}
                className={`${THEME_CLASSES.input} w-full text-sm`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-fg mb-1">
                Distributor Model Type
              </label>
              <select
                value={tenantType}
                onChange={(e) => setTenantType(e.target.value as any)}
                className={`${THEME_CLASSES.select} w-full text-sm`}
              >
                <option value="TCD">Transporter-cum-Distributor (TCD)</option>
                <option value="CF">Clearing &amp; Forwarding Agent (C&amp;F)</option>
                <option value="SUPER_STOCKIST">Super Stockist (SS)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-fg mb-1">
                GSTIN Number
              </label>
              <input
                type="text"
                placeholder="07AAAAA0000A1Z5"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                className={`${THEME_CLASSES.input} w-full text-sm font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-fg mb-1">
                Primary Contact Email
              </label>
              <input
                type="email"
                placeholder="admin@distributor.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={`${THEME_CLASSES.input} w-full text-sm`}
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-fg mb-1">
                Tenant Accent Theme Color
              </label>
              <div className="flex items-center gap-3">
                {colorPresets.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAccentColor(c)}
                    className={`w-8 h-8 rounded-full border-2 transition-transform flex items-center justify-center cursor-pointer ${
                      accentColor === c ? 'border-fg scale-110' : 'border-transparent opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c }}
                  >
                    {accentColor === c && <CheckCircle size={14} className="text-white" />}
                  </button>
                ))}
                <input
                  type="color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="w-8 h-8 rounded border border-border bg-transparent cursor-pointer"
                  title="Choose custom color"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Step 2: Principal Companies */}
      {step === 2 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-fg-emphasized flex items-center gap-2">
              <Building size={16} className="text-brand-fg" />
              Configure Principal Companies (Any N companies)
            </h3>
            <button
              type="button"
              onClick={() =>
                setCompanies([...companies, { name: '', code: '', relationship_type: 'CF', gstin: '' }])
              }
              className={THEME_CLASSES.buttonPrimary}
            >
              <Plus size={14} /> Add Company
            </button>
          </div>

          <div className="space-y-3">
            {companies.map((comp, idx) => (
              <div
                key={idx}
                className="p-3 bg-muted border border-border rounded-xl grid grid-cols-1 sm:grid-cols-4 gap-2 items-center"
              >
                <input
                  type="text"
                  placeholder="Company Name (e.g. Britannia)"
                  value={comp.name}
                  onChange={(e) => {
                    const copy = [...companies];
                    copy[idx].name = e.target.value;
                    setCompanies(copy);
                  }}
                  className={`${THEME_CLASSES.input} py-1.5`}
                />
                <input
                  type="text"
                  placeholder="Code (e.g. BRIT)"
                  value={comp.code}
                  onChange={(e) => {
                    const copy = [...companies];
                    copy[idx].code = e.target.value;
                    setCompanies(copy);
                  }}
                  className={`${THEME_CLASSES.input} py-1.5 uppercase font-mono`}
                />
                <select
                  value={comp.relationship_type}
                  onChange={(e) => {
                    const copy = [...companies];
                    copy[idx].relationship_type = e.target.value;
                    setCompanies(copy);
                  }}
                  className={`${THEME_CLASSES.select} py-1.5`}
                >
                  <option value="CF">C&amp;F Relationship</option>
                  <option value="SS">Super Stockist</option>
                  <option value="TCD">Transporter-Distributor</option>
                </select>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="GSTIN"
                    value={comp.gstin}
                    onChange={(e) => {
                      const copy = [...companies];
                      copy[idx].gstin = e.target.value;
                      setCompanies(copy);
                    }}
                    className={`${THEME_CLASSES.input} py-1.5 font-mono flex-1`}
                  />
                  {companies.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setCompanies(companies.filter((_, i) => i !== idx))}
                      className="p-1.5 text-fg-muted hover:text-destructive-fg cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 3: Dispatch Points */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-fg-emphasized flex items-center gap-2">
              <Warehouse size={16} className="text-brand-fg" />
              Configure Dispatch Points &amp; Warehouses
            </h3>
            <button
              type="button"
              onClick={() =>
                setDispatchPoints([...dispatchPoints, { name: '', code: `WH-0${dispatchPoints.length + 1}` }])
              }
              className={THEME_CLASSES.buttonPrimary}
            >
              <Plus size={14} /> Add Dispatch Point
            </button>
          </div>

          <div className="space-y-3">
            {dispatchPoints.map((dp, idx) => (
              <div
                key={idx}
                className="p-3 bg-muted border border-border rounded-xl grid grid-cols-1 sm:grid-cols-3 gap-2 items-center"
              >
                <input
                  type="text"
                  placeholder="Dispatch Point Name"
                  value={dp.name}
                  onChange={(e) => {
                    const copy = [...dispatchPoints];
                    copy[idx].name = e.target.value;
                    setDispatchPoints(copy);
                  }}
                  className={`${THEME_CLASSES.input} py-1.5`}
                />
                <input
                  type="text"
                  placeholder="Code (e.g. WH-01)"
                  value={dp.code}
                  onChange={(e) => {
                    const copy = [...dispatchPoints];
                    copy[idx].code = e.target.value;
                    setDispatchPoints(copy);
                  }}
                  className={`${THEME_CLASSES.input} py-1.5 font-mono uppercase`}
                />
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="Supervisor Name"
                    value={dp.supervisor_name}
                    onChange={(e) => {
                      const copy = [...dispatchPoints];
                      copy[idx].supervisor_name = e.target.value;
                      setDispatchPoints(copy);
                    }}
                    className={`${THEME_CLASSES.input} py-1.5 flex-1`}
                  />
                  {dispatchPoints.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setDispatchPoints(dispatchPoints.filter((_, i) => i !== idx))}
                      className="p-1.5 text-fg-muted hover:text-destructive-fg cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 4: SKUs */}
      {step === 4 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-fg-emphasized flex items-center gap-2">
              <Boxes size={16} className="text-brand-fg" />
              Configure Product Catalog (SKUs with Below-Cost / Claim Flags)
            </h3>
            <button
              type="button"
              onClick={() =>
                setSkus([
                  ...skus,
                  { name: '', mrp: 100, landing_price: 80, selling_price: 85, below_cost_flag: false, tax_rate: 18 }
                ])
              }
              className={THEME_CLASSES.buttonPrimary}
            >
              <Plus size={14} /> Add SKU
            </button>
          </div>

          <div className="space-y-3">
            {skus.map((sku, idx) => (
              <div
                key={idx}
                className="p-3 bg-muted border border-border rounded-xl grid grid-cols-1 sm:grid-cols-6 gap-2 items-center text-xs"
              >
                <div className="sm:col-span-2">
                  <input
                    type="text"
                    placeholder="SKU Name (e.g., Good Day 75g)"
                    value={sku.name}
                    onChange={(e) => {
                      const copy = [...skus];
                      copy[idx].name = e.target.value;
                      setSkus(copy);
                    }}
                    className={`${THEME_CLASSES.input} w-full py-1.5`}
                  />
                </div>
                <div>
                  <label className="text-[10px] text-fg-muted block">Landing (Cost)</label>
                  <input
                    type="number"
                    value={sku.landing_price}
                    onChange={(e) => {
                      const copy = [...skus];
                      copy[idx].landing_price = Number(e.target.value);
                      copy[idx].below_cost_flag = Number(copy[idx].selling_price) < Number(e.target.value);
                      setSkus(copy);
                    }}
                    className={`${THEME_CLASSES.input} w-full py-1 font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className="text-[10px] text-fg-muted block">Selling Price</label>
                  <input
                    type="number"
                    value={sku.selling_price}
                    onChange={(e) => {
                      const copy = [...skus];
                      copy[idx].selling_price = Number(e.target.value);
                      copy[idx].below_cost_flag = Number(e.target.value) < Number(copy[idx].landing_price);
                      setSkus(copy);
                    }}
                    className={`${THEME_CLASSES.input} w-full py-1 font-mono tabular-nums`}
                  />
                </div>
                <div className="flex items-center gap-1">
                  <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-warning-fg font-medium">
                    <input
                      type="checkbox"
                      checked={Boolean(sku.below_cost_flag)}
                      onChange={(e) => {
                        const copy = [...skus];
                        copy[idx].below_cost_flag = e.target.checked;
                        setSkus(copy);
                      }}
                      className="rounded border-border-strong accent-brand-solid"
                    />
                    Claim-Dep.
                  </label>
                </div>
                <div className="flex items-center justify-end">
                  {skus.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSkus(skus.filter((_, i) => i !== idx))}
                      className="p-1.5 text-fg-muted hover:text-destructive-fg cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 5: Settings & Accounting Integration */}
      {step === 5 && (
        <div className="space-y-4">
          <h3 className="text-sm font-semibold text-fg-emphasized flex items-center gap-2">
            <Sliders size={16} className="text-brand-fg" />
            Tenant Operational Rules &amp; Swappable Accounting Integration
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block text-fg-muted mb-1 font-medium">Default Credit Limit (₹)</label>
              <input
                type="number"
                value={creditLimit}
                onChange={(e) => setCreditLimit(Number(e.target.value))}
                className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className="block text-fg-muted mb-1 font-medium">Credit Days Threshold</label>
              <input
                type="number"
                value={creditDays}
                onChange={(e) => setCreditDays(Number(e.target.value))}
                className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className="block text-fg-muted mb-1 font-medium">Claim Recoverable Window (Days)</label>
              <input
                type="number"
                value={claimDays}
                onChange={(e) => setClaimDays(Number(e.target.value))}
                className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className="block text-fg-muted mb-1 font-medium">Stock Count Frequency</label>
              <select
                value={stockFreq}
                onChange={(e) => setStockFreq(e.target.value as any)}
                className={`${THEME_CLASSES.select} w-full`}
              >
                <option value="DAILY">Daily Audits</option>
                <option value="WEEKLY">Weekly Audits</option>
                <option value="BIWEEKLY">Bi-Weekly Audits</option>
                <option value="MONTHLY">Monthly Audits</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-fg-muted mb-1 font-medium">Swappable Accounting System</label>
              <select
                value={accountingSys}
                onChange={(e) => setAccountingSys(e.target.value as any)}
                className={`${THEME_CLASSES.select} w-full font-semibold`}
              >
                <option value="ZOHO">Zoho Finance / Books (Reference Integration)</option>
                <option value="TALLY">Tally Prime ERP</option>
                <option value="SAP">SAP S/4HANA / Business One</option>
                <option value="CUSTOM">Custom REST Accounting API</option>
                <option value="NONE">None (Manual Reconciliation)</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Footer */}
      <div className="flex items-center justify-between pt-6 mt-6 border-t border-border">
        {step > 1 ? (
          <button
            type="button"
            onClick={() => setStep(step - 1)}
            className={THEME_CLASSES.buttonSecondary}
          >
            <ArrowLeft size={14} /> Back
          </button>
        ) : (
          <div />
        )}

        {step < 5 ? (
          <button
            type="button"
            onClick={() => setStep(step + 1)}
            className={THEME_CLASSES.buttonPrimary}
          >
            Next Step <ArrowRight size={14} />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleFinishOnboarding}
            className={`${THEME_CLASSES.buttonSuccess} py-2.5 px-5`}
          >
            <CheckCircle size={16} /> Complete &amp; Launch Tenant
          </button>
        )}
      </div>
    </div>
  );
};
