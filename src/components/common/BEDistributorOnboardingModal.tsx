import React, { useState, useEffect } from 'react';
import { useAppStore } from '../../data/store';
import { DistributorInstitution } from '../../types';
import { THEME_CLASSES } from '../../theme/tokens';
import { resolveDisplayUserCode } from '../../utils/userCode';
import {
  Building2,
  X,
  CheckCircle2,
  AlertCircle,
  FileText,
  CreditCard,
  Phone,
  Mail,
  Shield,
  ArrowRight,
  Plus,
  UserCheck
} from 'lucide-react';
import { validateGSTIN, validatePhoneNumber } from '../../utils/validators';

interface BEDistributorOnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (onboardedClient: DistributorInstitution, proceedToOrder?: boolean) => void;
}

export const BEDistributorOnboardingModal: React.FC<BEDistributorOnboardingModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { activeTenant, dispatchPoints, retailers, distributors, addDistributor, currentUser, activeRole, users } = useAppStore();

  const [channel, setChannel] = useState<'DISTRIBUTOR' | 'INSTITUTIONAL'>('DISTRIBUTOR');
  const [name, setName] = useState('');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [fssai, setFssai] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('Delhi NCR');
  const [pincode, setPincode] = useState('');
  const [dispatchPointId, setDispatchPointId] = useState<string>(dispatchPoints[0]?.id || '');
  const [billingExecutiveId, setBillingExecutiveId] = useState<string>(
    currentUser?.role === 'BILLING' ? currentUser.id : (users.find(u => u.role === 'BILLING')?.id || 'usr_billing_1')
  );
  const [creditLimit, setCreditLimit] = useState<number>(500000);
  const [creditDays, setCreditDays] = useState<number>(21);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [createdClient, setCreatedClient] = useState<DistributorInstitution | null>(null);

  const handleResetForm = () => {
    setName('');
    setGstin('');
    setPan('');
    setFssai('');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setAddress('');
    setCity('');
    setPincode('');
    setCreditLimit(500000);
    setCreditDays(21);
    setErrors({});
    setCreatedClient(null);
  };

  useEffect(() => {
    if (isOpen) {
      handleResetForm();
    }
  }, [isOpen]);

  const handleModalClose = () => {
    handleResetForm();
    onClose();
  };

  if (!isOpen) return null;

  const handleGstinChange = (val: string) => {
    const clean = val.toUpperCase().trim();
    setGstin(clean);
    if (clean.length === 15 && (!pan || pan.length !== 10)) {
      setPan(clean.substring(2, 12));
    }
  };

  const validate = (): boolean => {
    const errs: Record<string, string> = {};

    if (!name.trim()) errs.name = 'Firm / Entity name is required';
    if (!contactPerson.trim()) errs.contactPerson = 'Contact person / Key representative is required';

    const phoneVal = validatePhoneNumber(phone, true);
    if (!phoneVal.isValid) {
      errs.phone = phoneVal.error || 'Valid 10-digit Indian mobile number is required (starts with 6-9)';
    } else {
      const cleanPhone = phoneVal.formatted || phone.replace(/\D/g, '');
      const existingInDistributors = (distributors || []).find(
        (d) => d.phone && d.phone.replace(/\D/g, '') === cleanPhone
      );
      const existingInRetailers = (retailers || []).find(
        (r) => r.phone && r.phone.replace(/\D/g, '') === cleanPhone
      );
      if (existingInDistributors || existingInRetailers) {
        const clientName = existingInDistributors?.name || existingInRetailers?.name;
        errs.phone = `A client with phone ${cleanPhone} already exists (${clientName})`;
      }
    }

    if (gstin.trim()) {
      const gstinVal = validateGSTIN(gstin.trim());
      if (!gstinVal.isValid) {
        errs.gstin = gstinVal.error || 'Invalid GSTIN format';
      } else {
        const cleanGst = gstin.trim().toUpperCase();
        const existingInDistributors = (distributors || []).find(
          (d) => d.gstin && d.gstin.toUpperCase() === cleanGst
        );
        const existingInRetailers = (retailers || []).find(
          (r) => r.gstin && r.gstin.toUpperCase() === cleanGst
        );
        if (existingInDistributors || existingInRetailers) {
          const clientName = existingInDistributors?.name || existingInRetailers?.name;
          errs.gstin = `A client with GSTIN ${cleanGst} already exists (${clientName})`;
        }
      }
    }

    if (!address.trim()) errs.address = 'Warehouse / Delivery address is required';
    if (!city.trim()) errs.city = 'City is required';

    if (pincode.trim() && pincode.trim().length !== 6) {
      errs.pincode = 'Pincode must be 6 digits';
    }

    if (creditLimit < 0) {
      errs.creditLimit = 'Credit limit cannot be negative';
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    const prefix = channel === 'DISTRIBUTOR' ? 'DST' : 'INS';
    const randomCode = Math.floor(100 + Math.random() * 900);
    const newCode = `${prefix}-${randomCode}`;

    const newClient: DistributorInstitution = {
      id: `dst_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      tenant_id: activeTenant?.id || 'tenant_ms_enterprises',
      name: name.trim(),
      code: newCode,
      channel: channel,
      beat_name: 'Direct / Institutional (No Beat)',
      gstin: gstin.trim().toUpperCase() || null,
      pan_number: pan.trim().toUpperCase() || null,
      fssai_license: fssai.trim() || null,
      email: email.trim().toLowerCase() || null,
      address: address.trim(),
      city: city.trim(),
      state: stateName.trim(),
      pincode: pincode.trim() || null,
      contact_person: contactPerson.trim(),
      phone: phone.replace(/\D/g, ''),
      phase_status: 'ACTIVE',
      credit_limit: Number(creditLimit) || 0,
      credit_days: Number(creditDays) || 0,
      dispatch_point_id: dispatchPointId || null,
      billing_executive_id: billingExecutiveId || currentUser?.id || 'usr_billing_1',
      current_outstanding: 0,
      onboarded_by_role: activeRole || 'BILLING',
      onboarded_by_user_id: currentUser?.id || null,
      created_at: new Date().toISOString(),
    };

    addDistributor(newClient);
    setCreatedClient(newClient);
  };

  return (
    <div className="fixed inset-0 bg-[rgba(9,11,14,0.55)] backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="modal-panel rounded-2xl p-6 max-w-2xl w-full space-y-5 my-6">
        {/* Header */}
        <div className="flex items-start justify-between pb-3 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand-subtle border border-brand-border text-brand-fg flex items-center justify-center shrink-0">
              <Building2 size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-fg-emphasized text-base">
                  Onboard Distributor / Institution
                </h3>
                <span className={THEME_CLASSES.badgeBrand}>
                  BE Direct Client
                </span>
              </div>
              <p className="text-xs text-fg-muted mt-0.5">
                Standard FMCG commercial setup • Direct order punching without Commission Agent or Beat mapping
              </p>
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

        {/* Success Screen */}
        {createdClient ? (
          <div className="p-6 bg-muted rounded-xl border border-success-border text-center space-y-4">
            <div className="w-12 h-12 bg-success-subtle border border-success-border rounded-full flex items-center justify-center mx-auto text-success-fg">
              <CheckCircle2 size={24} />
            </div>
            <div>
              <h4 className="text-sm font-bold text-fg-emphasized">Client Successfully Onboarded!</h4>
              <p className="text-xs text-fg-muted mt-1">
                <strong className="text-success-fg">{createdClient.name}</strong> ({createdClient.code}) is now active as a {createdClient.channel === 'DISTRIBUTOR' ? 'Distributor' : 'Institution'}.
              </p>
            </div>

            <div className="p-3 bg-surface border border-border rounded-lg text-left text-xs space-y-1.5 max-w-md mx-auto font-mono text-fg">
              <div className="flex justify-between">
                <span className="text-fg-muted">Client Code:</span>
                <span className="text-warning-fg font-bold">{createdClient.code}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-fg-muted">Channel:</span>
                <span className="text-brand-fg font-semibold">{createdClient.channel}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-fg-muted">Credit Limit:</span>
                <span className="text-success-fg font-bold tabular-nums">₹{createdClient.credit_limit.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-fg-muted">Payment Terms:</span>
                <span>{createdClient.credit_days || 0} Days</span>
              </div>
              <div className="flex justify-between">
                <span className="text-fg-muted">Beat Management:</span>
                <span className="text-fg-muted">Direct / None (BE Managed)</span>
              </div>
            </div>

            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleResetForm}
                className={THEME_CLASSES.buttonSecondary}
              >
                + Onboard Another
              </button>
              <button
                type="button"
                onClick={() => {
                  const client = createdClient;
                  handleResetForm();
                  if (onSuccess && client) onSuccess(client, true);
                  onClose();
                }}
                className={THEME_CLASSES.buttonPrimary}
              >
                <span>Punch Order for this Client</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Channel Selection */}
            <div>
              <label className="block text-xs font-semibold text-fg mb-1.5">
                Client Classification (FMCG Segment) <span className="text-destructive-fg">*</span>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setChannel('DISTRIBUTOR')}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    channel === 'DISTRIBUTOR'
                      ? 'bg-brand-subtle border-brand-border text-fg-emphasized'
                      : 'bg-muted border-border text-fg-muted hover:text-fg'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <Building2 size={14} className={channel === 'DISTRIBUTOR' ? 'text-brand-fg' : 'text-fg-muted'} />
                    <span>Distributor / Super Stockist</span>
                  </div>
                  <p className="text-[11px] text-fg-muted mt-1">
                    B2B regional stockist, redistribution point, or wholesale agency.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setChannel('INSTITUTIONAL')}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    channel === 'INSTITUTIONAL'
                      ? 'bg-brand-subtle border-brand-border text-fg-emphasized'
                      : 'bg-muted border-border text-fg-muted hover:text-fg'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <Shield size={14} className={channel === 'INSTITUTIONAL' ? 'text-brand-fg' : 'text-fg-muted'} />
                    <span>Institutional Client</span>
                  </div>
                  <p className="text-[11px] text-fg-muted mt-1">
                    Hospitals, corporate canteens, hotels, armed forces mess, or educational bodies.
                  </p>
                </button>
              </div>
            </div>

            {/* Section 1 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-fg mb-1">
                  Firm / Trade Legal Name <span className="text-destructive-fg">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. Apex Super Distributors Pvt Ltd"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full py-1.5 ${errors.name ? 'border-destructive-solid' : ''}`}
                />
                {errors.name && <p className="text-[10px] text-destructive-fg mt-0.5">{errors.name}</p>}
              </div>

              <div>
                <label className="block text-xs font-semibold text-fg mb-1">
                  Contact Person / Authorized Rep <span className="text-destructive-fg">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. Rajesh Khurana (Managing Partner)"
                  value={contactPerson}
                  onChange={(e) => setContactPerson(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full py-1.5 ${errors.contactPerson ? 'border-destructive-solid' : ''}`}
                />
                {errors.contactPerson && <p className="text-[10px] text-destructive-fg mt-0.5">{errors.contactPerson}</p>}
              </div>
            </div>

            {/* Section 2 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-fg mb-1">
                  Mobile / Phone Number <span className="text-destructive-fg">*</span>
                </label>
                <div className="relative">
                  <Phone size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
                  <input
                    type="tel"
                    maxLength={10}
                    placeholder="10-digit mobile (e.g. 9876543210)"
                    value={phone}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 10);
                      setPhone(digits);
                      if (errors.phone) {
                        setErrors((prev) => {
                          const next = { ...prev };
                          delete next.phone;
                          return next;
                        });
                      }
                    }}
                    onBlur={() => {
                      if (phone) {
                        const valRes = validatePhoneNumber(phone, true);
                        if (!valRes.isValid) {
                          setErrors((prev) => ({ ...prev, phone: valRes.error || 'Invalid mobile number' }));
                        }
                      }
                    }}
                    className={`${THEME_CLASSES.input} w-full pl-9 pr-3 py-1.5 font-mono ${errors.phone ? 'border-destructive-solid' : ''}`}
                  />
                </div>
                {errors.phone && (
                  <p className="text-[10px] text-destructive-fg mt-1 flex items-center gap-1">
                    <AlertCircle size={11} className="shrink-0" />
                    <span>{errors.phone}</span>
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-fg mb-1">
                  Official Email Address (Optional)
                </label>
                <div className="relative">
                  <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
                  <input
                    type="email"
                    placeholder="accounts@apexdistributors.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={`${THEME_CLASSES.input} w-full pl-9 pr-3 py-1.5`}
                  />
                </div>
              </div>
            </div>

            {/* Section 3: Tax & Regulatory Compliance */}
            <div className="p-3 bg-muted border border-border rounded-xl space-y-2.5">
              <div className="text-[11px] font-bold text-fg-muted uppercase tracking-wider flex items-center gap-1.5">
                <FileText size={12} className="text-brand-fg" />
                <span>Tax &amp; Statutory Compliance</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] text-fg-muted mb-1">GSTIN (15 Digits)</label>
                  <input
                    type="text"
                    maxLength={15}
                    placeholder="07AAAAA0000A1Z5"
                    value={gstin}
                    onChange={(e) => handleGstinChange(e.target.value)}
                    className={`${THEME_CLASSES.input} w-full py-1 font-mono uppercase ${errors.gstin ? 'border-destructive-solid' : ''}`}
                  />
                  {errors.gstin && <p className="text-[9px] text-destructive-fg mt-0.5">{errors.gstin}</p>}
                </div>

                <div>
                  <label className="block text-[11px] text-fg-muted mb-1">PAN Number (10 Digits)</label>
                  <input
                    type="text"
                    maxLength={10}
                    placeholder="ABCDE1234F"
                    value={pan}
                    onChange={(e) => setPan(e.target.value.toUpperCase().trim())}
                    className={`${THEME_CLASSES.input} w-full py-1 font-mono uppercase`}
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-fg-muted mb-1">FSSAI License No. (14 Digits)</label>
                  <input
                    type="text"
                    maxLength={14}
                    placeholder="10019011000123"
                    value={fssai}
                    onChange={(e) => setFssai(e.target.value.trim())}
                    className={`${THEME_CLASSES.input} w-full py-1 font-mono`}
                  />
                </div>
              </div>
            </div>

            {/* Section 4: Address & Delivery Point */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-fg mb-1">
                  Delivery / Godown Address <span className="text-destructive-fg">*</span>
                </label>
                <input
                  type="text"
                  placeholder="Plot 45, Okhla Industrial Area Phase II"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full py-1.5 ${errors.address ? 'border-destructive-solid' : ''}`}
                />
                {errors.address && <p className="text-[10px] text-destructive-fg mt-0.5">{errors.address}</p>}
              </div>

              <div>
                <label className="block text-xs font-semibold text-fg mb-1">
                  City <span className="text-destructive-fg">*</span>
                </label>
                <input
                  type="text"
                  placeholder="New Delhi"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full py-1.5 ${errors.city ? 'border-destructive-solid' : ''}`}
                />
                {errors.city && <p className="text-[10px] text-destructive-fg mt-0.5">{errors.city}</p>}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-fg-muted mb-1">State / Territory</label>
                <input
                  type="text"
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full py-1.5`}
                />
              </div>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1">Pincode</label>
                <input
                  type="text"
                  maxLength={6}
                  placeholder="110020"
                  value={pincode}
                  onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                  className={`${THEME_CLASSES.input} w-full py-1.5 font-mono`}
                />
                {errors.pincode && <p className="text-[10px] text-destructive-fg mt-0.5">{errors.pincode}</p>}
              </div>

              <div>
                <label className="block text-[11px] text-fg-muted mb-1">Mapped Dispatch Point / Depot</label>
                <select
                  value={dispatchPointId}
                  onChange={(e) => setDispatchPointId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full py-1.5`}
                >
                  {dispatchPoints.map((dp) => (
                    <option key={dp.id} value={dp.id}>
                      {dp.name} ({dp.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Section 5: Commercial Terms */}
            <div className="p-3 bg-info-muted border border-info-border rounded-xl space-y-2">
              <div className="text-[11px] font-bold text-info-fg uppercase tracking-wider flex items-center gap-1.5">
                <CreditCard size={12} />
                <span>Commercial &amp; Credit Terms</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-fg mb-1">
                    Approved Credit Limit (₹) <span className="text-destructive-fg">*</span>
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={10000}
                    value={creditLimit}
                    onChange={(e) => setCreditLimit(Number(e.target.value))}
                    className={`${THEME_CLASSES.input} w-full py-1.5 text-success-fg font-bold font-mono tabular-nums`}
                  />
                  <p className="text-[10px] text-fg-subtle mt-0.5">
                    Orders beyond this will trigger an advisory alert for Billing Executives.
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] text-fg mb-1">
                    Payment Terms / Credit Days
                  </label>
                  <select
                    value={creditDays}
                    onChange={(e) => setCreditDays(Number(e.target.value))}
                    className={`${THEME_CLASSES.select} w-full py-1.5`}
                  >
                    <option value={0}>Immediate Advance / Spot Cash (0 Days)</option>
                    <option value={7}>7 Days Credit</option>
                    <option value={15}>15 Days Credit</option>
                    <option value={21}>21 Days Credit (FMCG Standard)</option>
                    <option value={30}>30 Days Credit</option>
                    <option value={45}>45 Days Credit</option>
                    <option value={60}>60 Days Credit</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Section 6: Mapped Billing Executive */}
            <div className="p-3 bg-brand-muted border border-brand-border rounded-xl space-y-2">
              <div className="text-[11px] font-bold text-brand-fg uppercase tracking-wider flex items-center gap-1.5">
                <UserCheck size={12} />
                <span>Mapped Billing Executive (BE Verification Desk)</span>
              </div>
              <div>
                <label className="block text-[11px] text-fg mb-1">
                  Designated Billing Executive <span className="text-destructive-fg">*</span>
                </label>
                <select
                  value={billingExecutiveId}
                  onChange={(e) => setBillingExecutiveId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full py-1.5`}
                >
                  {users.filter(u => u.role === 'BILLING').map((be) => (
                    <option key={be.id} value={be.id}>
                      {be.name} ({resolveDisplayUserCode(be)}) {be.id === currentUser?.id ? '• (Current User)' : ''}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-fg-subtle mt-1">
                  Orders placed by or for this distributor route directly to this Billing Executive&apos;s desk for order clearance and verification.
                </p>
              </div>
            </div>

            {/* Footer Buttons */}
            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-border">
              <button
                type="button"
                onClick={handleModalClose}
                className={THEME_CLASSES.buttonSecondary}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={THEME_CLASSES.buttonPrimary}
              >
                <Plus size={14} />
                <span>Onboard {channel === 'DISTRIBUTOR' ? 'Distributor' : 'Institution'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
