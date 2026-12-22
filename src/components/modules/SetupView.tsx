import React, { useState, useMemo, useEffect } from 'react';
import { useAppStore } from '../../data/store';
import { MasterConfigViews } from '../config/MasterConfigViews';
import { BeatManagement } from './BeatManagement';
import { SKU, Retailer, ClaimFormulaMode } from '../../types';
import { StoreOnboardSuccessModal } from '../common/StoreOnboardSuccessModal';
import { PageHeader } from '../common/PageHeader';
import { CompanyLogo } from '../common/CompanyLogo';
import { INITIAL_TRADE_SCHEMES } from '../../data/tradeSchemes';
import {
  calculateExpectedClaimPerUnit,
  getClaimCalculationBreakdown,
  registerSKUMaster,
} from '../../utils/claimAccrual';
import { getAgentAssignedBeats, getBeatsForBE } from '../../utils/caRoutingLogic';
import {
  validateGSTIN,
  validatePhoneNumber,
  validateStoreName,
  validateBeatRoute,
  validateCreditLimit,
  validateSKUPricing
} from '../../utils/validators';
import { isTenantSettingsAuthorized, isOnboardingAuthorized } from '../../utils/authClient';
import { THEME_CLASSES } from '../../theme/tokens';
import {
  Settings,
  Building,
  Boxes,
  Warehouse,
  Users,
  Store,
  MapPin,
  Plus,
  PlayCircle,
  Sliders,
  CheckCircle2,
  Lock,
  Tag,
  Upload,
  Download,
  FileSpreadsheet,
  Edit3,
  Trash2,
  AlertTriangle,
  FileText,
  X,
  Search,
  CheckSquare,
  AlertCircle,
  Percent,
  ToggleLeft,
  ToggleRight,
  ShieldCheck,
  Award,
  Sparkles,
  Coins
} from 'lucide-react';

interface SetupViewProps {
  onOpenOnboarding: () => void;
  onOpenSettings: () => void;
}

export const SetupView: React.FC<SetupViewProps> = ({ onOpenOnboarding, onOpenSettings }) => {
  const {
    activeTenant,
    activeTenantSettings,
    activeRole,
    currentUser,
    skus,
    companies,
    retailers,
    beats,
    users,
    addSKU,
    updateSKU,
    deleteSKU,
    bulkUpsertSKUs,
    addRetailer
  } = useAppStore();

  const isAdmin = currentUser?.role === 'ADMIN' || activeRole === 'ADMIN';
  const isAgent = currentUser?.role === 'COMMISSION_AGENT' || activeRole === 'COMMISSION_AGENT';
  const isBilling = currentUser?.role === 'BILLING' || activeRole === 'BILLING';
  const isTenantSettingsUser = isTenantSettingsAuthorized(currentUser);
  const isOnboardingAdmin = isOnboardingAuthorized(currentUser);

  // Beat visibility for store onboarding:
  // - Admins: All beats
  // - Billing Executive (BE): All beats under Commission Agents mapped to that BE
  // - Commission Agent (CA): Strictly only their assigned beats
  const availableBeatsForOnboarding = useMemo(() => {
    if (isAdmin) {
      return beats;
    }
    if (isAgent) {
      return getAgentAssignedBeats(currentUser, beats);
    }
    if (isBilling) {
      const beBeats = getBeatsForBE(currentUser?.id || '', users, beats);
      return beBeats.length > 0 ? beBeats : beats;
    }
    return beats;
  }, [isAdmin, isAgent, isBilling, currentUser, beats, users]);

  const [activeTab, setActiveTab] = useState<
    'COMPANIES' | 'SKUS' | 'DISPATCH' | 'BEATS' | 'RETAILERS' | 'USERS' | 'SETTINGS' | 'MY_RETAILERS'
  >(activeRole === 'COMMISSION_AGENT' ? 'MY_RETAILERS' : 'COMPANIES');

  // Enforce Tenant Settings visibility: auto-redirect if unauthorized user is on SETTINGS tab
  useEffect(() => {
    if (!isTenantSettingsUser && activeTab === 'SETTINGS') {
      setActiveTab('COMPANIES');
    }
  }, [isTenantSettingsUser, activeTab]);

  // SKU Management State
  const [skuCompanyFilter, setSkuCompanyFilter] = useState<string>('ALL');
  const [skuSearchQuery, setSkuSearchQuery] = useState<string>('');
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(
    companies.length > 0 ? companies[0].id : ''
  );

  // Single SKU Form State
  const [skuName, setSkuName] = useState('');
  const [skuCode, setSkuCode] = useState('');
  const [skuCategory, setSkuCategory] = useState('General Grocery & FMCG');
  const [skuHsn, setSkuHsn] = useState('1905');
  const [skuPack, setSkuPack] = useState('12 Packs/Case');
  const [skuMrp, setSkuMrp] = useState(100);
  const [skuPtr, setSkuPtr] = useState(80);
  const [skuLanding, setSkuLanding] = useState(65);
  const [skuBackendMarginRate, setSkuBackendMarginRate] = useState<string>('');
  const [skuBackendMarginPerUnit, setSkuBackendMarginPerUnit] = useState<string>('');
  const [skuClaimFormulaMode, setSkuClaimFormulaMode] = useState<ClaimFormulaMode | ''>('');
  const [skuGst, setSkuGst] = useState(18);
  const [skuIsClaimEligible, setSkuIsClaimEligible] = useState(false);
  const [skuClaimSchemeId, setSkuClaimSchemeId] = useState('');
  const [skuEffectiveFrom, setSkuEffectiveFrom] = useState(new Date().toISOString().split('T')[0]);
  const [skuEffectiveTo, setSkuEffectiveTo] = useState('2026-12-31');

  // Editing SKU Modal State
  const [editingSku, setEditingSku] = useState<SKU | null>(null);

  // Deleting SKU Modal State
  const [skuToDelete, setSkuToDelete] = useState<SKU | null>(null);
  const [skuFeedback, setSkuFeedback] = useState<string | null>(null);
  const [skuError, setSkuError] = useState<string | null>(null);
  const [retailerError, setRetailerError] = useState<string | null>(null);

  // Bulk Upload Modal State
  const [isBulkImportOpen, setIsBulkImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [parsedPreviewSkus, setParsedPreviewSkus] = useState<
    Array<{
      company_id: string;
      company_code: string;
      company_name: string;
      code: string;
      name: string;
      category: string;
      hsn_code: string;
      pack_size: string;
      mrp: number;
      selling_price: number;
      landing_price: number;
      tax_rate: number;
      below_cost_flag: boolean;
      isValid: boolean;
      validationMsg: string;
    }>
  >([]);

  // Form State for new Retailer
  const [onboardedStoreSuccess, setOnboardedStoreSuccess] = useState<Retailer | null>(null);
  const [duplicateAlertInfo, setDuplicateAlertInfo] = useState<{
    cleanPhone: string;
    existingStore: Retailer;
  } | null>(null);
  const [retName, setRetName] = useState('');
  const [retPhone, setRetPhone] = useState('');
  const [retBeatId, setRetBeatId] = useState<string>(availableBeatsForOnboarding[0]?.id || beats[0]?.id || '');
  const [retGstin, setRetGstin] = useState('');
  const [retOwner, setRetOwner] = useState('');
  const [retChannel, setRetChannel] = useState<'GT' | 'MT' | 'INSTITUTIONAL' | 'ECOMMERCE'>('GT');
  const [retLimit, setRetLimit] = useState(50000);

  const availableBeatIdsKey = availableBeatsForOnboarding.map((b) => b.id).join('|');
  useEffect(() => {
    if (availableBeatsForOnboarding.length > 0) {
      const firstId = availableBeatsForOnboarding[0].id;
      setRetBeatId((prev) =>
        availableBeatsForOnboarding.some((b) => b.id === prev) ? prev : firstId
      );
    } else {
      setRetBeatId((prev) => (prev === '' ? prev : ''));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableBeatIdsKey]);

  const handleAddSku = (e: React.FormEvent) => {
    e.preventDefault();
    setSkuError(null);
    if (!skuName.trim()) {
      setSkuError('SKU Name is required.');
      return;
    }

    const companyObj = companies.find((c) => c.id === selectedCompanyId) || companies[0];

    const pricingVal = validateSKUPricing(
      Number(skuMrp),
      Number(skuPtr),
      Number(skuLanding)
    );
    if (!pricingVal.isValid) {
      setSkuError(`SKU Pricing Validation Error: ${pricingVal.error}`);
      return;
    }

    const parsedBackendRate =
      skuBackendMarginRate.trim() !== '' && Number.isFinite(Number(skuBackendMarginRate))
        ? Number(skuBackendMarginRate)
        : undefined;
    const parsedBackendPerUnit =
      skuBackendMarginPerUnit.trim() !== '' && Number.isFinite(Number(skuBackendMarginPerUnit))
        ? Number(skuBackendMarginPerUnit)
        : undefined;
    const resolvedEligible = Boolean(
      skuIsClaimEligible ||
      (parsedBackendRate !== undefined && parsedBackendRate >= 0) ||
      (parsedBackendPerUnit !== undefined && parsedBackendPerUnit > 0)
    );

    const selectedScheme = resolvedEligible && skuClaimSchemeId
      ? INITIAL_TRADE_SCHEMES.find((s) => s.schemeId === skuClaimSchemeId)
      : undefined;

    const claimInput = {
      landing_price: Number(skuLanding),
      selling_price: Number(skuPtr),
      backend_margin_rate: parsedBackendRate,
      backend_margin_per_unit: parsedBackendPerUnit,
      claim_formula_mode: skuClaimFormulaMode || undefined,
    };

    let breakdown;
    try {
      breakdown = getClaimCalculationBreakdown(claimInput, selectedScheme);
    } catch {
      breakdown = getClaimCalculationBreakdown(claimInput, null);
    }

    const expectedClaimPerUnit =
      resolvedEligible || Number(skuPtr) < Number(skuLanding)
        ? breakdown.expectedClaimPerUnit
        : 0;

    const newSku: SKU = {
      id: `sku_${Date.now()}`,
      tenant_id: activeTenant.id,
      company_id: companyObj.id,
      code: skuCode.trim().toUpperCase() || `SKU-${Date.now().toString().slice(-4)}`,
      name: skuName.trim(),
      category: skuCategory.trim() || 'General FMCG',
      hsn_code: skuHsn.trim() || '1905',
      mrp: Number(skuMrp) || 100,
      landing_price: Number(skuLanding) || 65,
      selling_price: Number(skuPtr) || 80,
      pts: Number(skuLanding) || 65,
      ptr: Number(skuPtr) || 80,
      ...(parsedBackendRate !== undefined ? { backend_margin_rate: parsedBackendRate } : {}),
      ...(parsedBackendPerUnit !== undefined ? { backend_margin_per_unit: parsedBackendPerUnit } : {}),
      ...(skuClaimFormulaMode ? { claim_formula_mode: skuClaimFormulaMode } : {}),
      below_cost_flag: Number(skuPtr) < Number(skuLanding),
      expected_claim_per_unit: expectedClaimPerUnit,
      pack_size: skuPack.trim() || '12 Packs/Case',
      tax_rate: Number.isFinite(Number(skuGst)) ? Number(skuGst) : 18,
      is_claim_eligible: resolvedEligible,
      claim_scheme_id: resolvedEligible ? (skuClaimSchemeId || null) : null,
      effective_from: resolvedEligible ? skuEffectiveFrom : undefined,
      effective_to: resolvedEligible ? skuEffectiveTo : undefined,
    };

    addSKU(newSku);
    registerSKUMaster([...skus, newSku]);

    const addedName = skuName;
    setSkuName('');
    setSkuCode('');
    setSkuBackendMarginRate('');
    setSkuBackendMarginPerUnit('');
    setSkuClaimFormulaMode('');
    setSkuIsClaimEligible(false);
    setSkuClaimSchemeId('');
    setSkuFeedback(
      `SKU "${addedName}" added under ${companyObj.name} (${
        resolvedEligible
          ? `Claim Active: ${selectedScheme?.schemeName || breakdown.formulaMode}, ₹${expectedClaimPerUnit.toFixed(2)}/unit`
          : 'Normal SKU'
      }).`
    );
    setTimeout(() => setSkuFeedback(null), 5000);
  };

  // Download Standard CSV Template
  const handleDownloadSkuTemplate = () => {
    const headers = [
      'Company Code',
      'SKU Code',
      'Product Name',
      'Category',
      'HSN Code',
      'Pack Size',
      'MRP',
      'PTR Selling Price',
      'Landing Cost',
      'GST Rate %'
    ];

    const sampleRows = [
      ['BRIT', 'BRIT-GOODDAY-100', 'Britannia Good Day Butter 100g', 'Biscuits & Cookies', '1905', '24 Packs/Case', '30', '24.50', '21.00', '18'],
      ['BRIT', 'BRIT-MARIE-200', 'Britannia Marie Gold 200g', 'Biscuits & Cookies', '1905', '12 Packs/Case', '45', '37.00', '32.50', '18'],
      ['AMUL', 'AMUL-MILK-500', 'Amul Taaza Toned Milk 500ml Pouch', 'Dairy Fresh', '0401', '30 Pouches/Crate', '27', '24.50', '22.00', '5'],
      ['PARAS', 'PARAS-GHEE-1L', 'Paras Pure Desi Cow Ghee 1L Jar', 'Ghee & Cooking Oils', '0405', '12 Jars/Case', '650', '560.00', '510.00', '12'],
    ];

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...sampleRows.map((e) => e.map(x => `"${x}"`).join(','))].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', 'FMCG_Company_SKU_MRP_Master_Template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Export Current SKU Catalog to CSV
  const handleExportSkuMasterCsv = () => {
    const targetSkus = skuCompanyFilter === 'ALL'
      ? skus
      : skus.filter((s) => s.company_id === skuCompanyFilter);

    if (targetSkus.length === 0) {
      setSkuError('No SKUs available to export.');
      return;
    }

    const headers = [
      'Company Code',
      'Company Name',
      'SKU Code',
      'Product Name',
      'Category',
      'HSN Code',
      'Pack Size',
      'MRP (Rs)',
      'PTR Selling Price (Rs)',
      'Landing Cost (Rs)',
      'Margin (PTR - Landing)',
      'Below Cost Subsidized Flag',
      'GST Rate %'
    ];

    const rows = targetSkus.map((s) => {
      const comp = companies.find((c) => c.id === s.company_id);
      const margin = (s.selling_price - s.landing_price).toFixed(2);
      return [
        comp?.code || 'GENERIC',
        comp?.name || 'General',
        s.code,
        s.name,
        s.category || 'General FMCG',
        s.hsn_code || '1905',
        s.pack_size || '12 Packs/Case',
        s.mrp,
        s.selling_price,
        s.landing_price,
        margin,
        s.below_cost_flag ? 'YES (Subsidized Scheme)' : 'NO',
        s.tax_rate !== undefined && s.tax_rate !== null ? s.tax_rate : 18
      ];
    });

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `SKU_Price_Master_Export_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleParseCsvContent = (content: string) => {
    setSkuError(null);
    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      setSkuError('CSV file must contain a header row and at least one data row.');
      return;
    }

    const parsedRows: typeof parsedPreviewSkus = [];

    // Skip header line
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      // Simple regex parser handling quoted fields
      const cells = line.match(/(".*?"|[^",\t]+)(?=\s*,\s*|\s*$)/g) || line.split(',');
      const cleanCells = cells.map((c) => c.replace(/^"|"$/g, '').trim());

      if (cleanCells.length < 3) continue;

      const compCode = (cleanCells[0] || 'BRIT').toUpperCase();
      const code = (cleanCells[1] || `SKU-${Date.now()}-${i}`).toUpperCase();
      const name = cleanCells[2] || 'Unassigned SKU Name';
      const category = cleanCells[3] || 'General Grocery & FMCG';
      const hsn_code = cleanCells[4] || '1905';
      const pack_size = cleanCells[5] || '12 Packs/Case';
      const mrp = parseFloat(cleanCells[6]) || 100;
      const selling_price = parseFloat(cleanCells[7]) || 80;
      const landing_price = parseFloat(cleanCells[8]) || 65;
      const parsedTax = parseFloat(cleanCells[9]);
      const tax_rate = !isNaN(parsedTax) ? parsedTax : 18;

      // Match company code against system companies
      const comp = companies.find(
        (c) => c.code.toUpperCase() === compCode || c.name.toUpperCase().includes(compCode)
      ) || companies[0];

      const below_cost_flag = selling_price < landing_price;
      const isValid = Boolean(code && name && mrp > 0 && selling_price > 0);
      let validationMsg = 'Valid';
      if (!isValid) validationMsg = 'Invalid code or non-positive price values';
      else if (below_cost_flag) validationMsg = 'Subsidized Scheme (PTR < Landing Cost)';

      parsedRows.push({
        company_id: comp ? comp.id : companies[0]?.id || 'comp_brit',
        company_code: comp ? comp.code : compCode,
        company_name: comp ? comp.name : 'Britannia',
        code,
        name,
        category,
        hsn_code,
        pack_size,
        mrp,
        selling_price,
        landing_price,
        tax_rate,
        below_cost_flag,
        isValid,
        validationMsg
      });
    }

    setParsedPreviewSkus(parsedRows);
  };

  // File Upload Handler
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (text) {
        setCsvText(text);
        handleParseCsvContent(text);
      }
    };
    reader.readAsText(file);
  };

  // Commit Bulk Import
  const handleCommitBulkImport = () => {
    const validRows = parsedPreviewSkus.filter((r) => r.isValid);

    if (validRows.length === 0) {
      setSkuError('No valid SKU rows found to import.');
      return;
    }

    const newSkus: SKU[] = validRows.map((r, idx) => ({
      id: `sku_bulk_${Date.now()}_${idx}`,
      tenant_id: activeTenant.id,
      company_id: r.company_id,
      code: r.code,
      name: r.name,
      category: r.category,
      hsn_code: r.hsn_code,
      mrp: r.mrp,
      selling_price: r.selling_price,
      landing_price: r.landing_price,
      below_cost_flag: r.below_cost_flag,
      expected_claim_per_unit: r.below_cost_flag ? r.landing_price - r.selling_price : 0,
      pack_size: r.pack_size,
      tax_rate: r.tax_rate
    }));

    bulkUpsertSKUs(newSkus);

    setSkuFeedback(`Bulk-imported / updated ${validRows.length} SKU(s) across Company Masters. All pricing is now active.`);
    setTimeout(() => setSkuFeedback(null), 5000);
    setIsBulkImportOpen(false);
    setCsvText('');
    setParsedPreviewSkus([]);
  };

  // Save SKU Edit
  const handleSaveEditSku = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSku) return;

    const pricingVal = validateSKUPricing(
      editingSku.mrp,
      editingSku.selling_price,
      editingSku.landing_price
    );
    if (!pricingVal.isValid) {
      setSkuError(`SKU Pricing Validation Error: ${pricingVal.error}`);
      return;
    }

    const hasBackendRate =
      editingSku.backend_margin_rate !== undefined &&
      editingSku.backend_margin_rate !== null &&
      Number.isFinite(Number(editingSku.backend_margin_rate));
    const hasFixedBackend =
      editingSku.backend_margin_per_unit !== undefined &&
      editingSku.backend_margin_per_unit !== null &&
      Number(editingSku.backend_margin_per_unit) > 0;
    const resolvedEligible = Boolean(
      editingSku.is_claim_eligible || hasBackendRate || hasFixedBackend
    );

    const selectedScheme = resolvedEligible && editingSku.claim_scheme_id
      ? INITIAL_TRADE_SCHEMES.find((s) => s.schemeId === editingSku.claim_scheme_id)
      : undefined;

    const claimInput = {
      landing_price: Number(editingSku.landing_price),
      selling_price: Number(editingSku.selling_price),
      backend_margin_rate: hasBackendRate ? Number(editingSku.backend_margin_rate) : undefined,
      backend_margin_per_unit: hasFixedBackend ? Number(editingSku.backend_margin_per_unit) : undefined,
      claim_formula_mode: editingSku.claim_formula_mode || undefined,
    };

    let expectedClaimPerUnit = 0;
    if (resolvedEligible || editingSku.selling_price < editingSku.landing_price) {
      try {
        expectedClaimPerUnit = calculateExpectedClaimPerUnit(claimInput, selectedScheme);
      } catch {
        expectedClaimPerUnit = calculateExpectedClaimPerUnit(claimInput, null);
      }
    }

    const belowCost = editingSku.selling_price < editingSku.landing_price;
    const updatedSku: SKU = {
      ...editingSku,
      pts: Number(editingSku.landing_price),
      ptr: Number(editingSku.selling_price),
      is_claim_eligible: resolvedEligible,
      below_cost_flag: belowCost,
      expected_claim_per_unit: expectedClaimPerUnit,
    };

    updateSKU(editingSku.id, updatedSku);
    registerSKUMaster(skus.map((s) => (s.id === editingSku.id ? updatedSku : s)));

    setSkuFeedback(`SKU "${editingSku.name}" (${editingSku.code}) updated successfully.`);
    setTimeout(() => setSkuFeedback(null), 5000);
    setEditingSku(null);
  };

  const handleAddRetailer = (e: React.FormEvent) => {
    e.preventDefault();
    setRetailerError(null);

    if (isAgent && availableBeatsForOnboarding.length === 0) {
      setRetailerError(
        'Store Onboarding Blocked: You are not assigned to any territory beats. Please contact an administrator to assign route beats before onboarding new stores.'
      );
      return;
    }

    const nameVal = validateStoreName(retName);
    if (!nameVal.isValid) {
      setRetailerError(`Outlet Name Error: ${nameVal.error}`);
      return;
    }

    const phoneVal = validatePhoneNumber(retPhone);
    if (!phoneVal.isValid) {
      setRetailerError(`Contact Number Error: ${phoneVal.error}`);
      return;
    }

    const cleanPhone = phoneVal.formatted!;
    // Duplicate check on phone number
    const existing = retailers.find((r) => r.phone.trim().replace(/\D/g, '') === cleanPhone);
    if (existing) {
      setDuplicateAlertInfo({ cleanPhone, existingStore: existing });
      return;
    }

    const selectedBeatObj = beats.find((b) => b.id === retBeatId) || beats[0];
    const cleanBeat = selectedBeatObj ? selectedBeatObj.name : 'Central GT Beat';

    const gstinVal = validateGSTIN(retGstin, false);
    if (!gstinVal.isValid) {
      setRetailerError(
        `GSTIN Validation Error: ${gstinVal.error} (Leave GSTIN empty if unregistered under GST or composition dealer.)`
      );
      return;
    }

    const creditLimitVal = validateCreditLimit(retLimit);
    if (!creditLimitVal.isValid) {
      setRetailerError(`Credit Limit Error: ${creditLimitVal.error}`);
      return;
    }

    const cleanName = nameVal.formatted!;
    const cleanGstin = gstinVal.formatted || null;

    const newRet = {
      id: `ret_${Date.now()}`,
      tenant_id: activeTenant.id,
      code: `RET-${Math.floor(100 + Math.random() * 900)}`,
      name: cleanName,
      channel: retChannel,
      beat_name: cleanBeat,
      beat_id: selectedBeatObj?.id,
      gstin: cleanGstin,
      credit_limit: creditLimitVal.value!,
      current_outstanding: 0,
      address: `${cleanBeat} Route`,
      contact_person: retOwner.trim() || 'Store Owner',
      phone: cleanPhone,
      phase_status: 'ACTIVE' as const
    };

    addRetailer(newRet);

    setRetName('');
    setRetPhone('');
    setRetGstin('');
    setRetOwner('');

    // Trigger visual store onboarding success modal
    setOnboardedStoreSuccess(newRet);
  };

  return (
    <div className="space-y-6">
      {/* Unified Module Header */}
      <PageHeader
        icon={Settings}
        title={`${activeTenant.name} Setup Console`}
        subtitle="Configure tenant masters (Companies, SKUs, Dispatch Points, Retailers, Users) and threshold settings."
        actions={
          isOnboardingAdmin ? (
            <button
              type="button"
              onClick={onOpenOnboarding}
              className={THEME_CLASSES.buttonPrimary}
            >
              <PlayCircle size={15} /> Run Onboarding Wizard
            </button>
          ) : undefined
        }
      />

      {/* Tabs */}
      <div className={`flex items-center gap-1.5 ${THEME_CLASSES.card} p-1.5 text-xs overflow-x-auto`}>
        {activeRole === 'COMMISSION_AGENT' ? (
          <button
            type="button"
            onClick={() => setActiveTab('MY_RETAILERS')}
            className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'MY_RETAILERS'
                ? 'bg-brand-solid text-white'
                : 'text-fg-muted hover:text-fg hover:bg-muted'
            }`}
          >
            <Tag size={14} /> My Tagged Retailers
          </button>
        ) : (
          <>
            {[
              { id: 'COMPANIES', label: 'Principal Companies', icon: Building, show: true },
              { id: 'SKUS', label: 'SKU & Price Master', icon: Boxes, show: true },
              { id: 'DISPATCH', label: 'Dispatch Points', icon: Warehouse, show: true },
              { id: 'BEATS', label: 'FMCG Beats', icon: MapPin, show: isAdmin },
              { id: 'RETAILERS', label: 'Retailers Master', icon: Store, show: true },
              { id: 'USERS', label: 'Users & Roles', icon: Users, show: true },
              { id: 'SETTINGS', label: 'Tenant Settings', icon: Sliders, show: isTenantSettingsUser },
            ]
              .filter((t) => t.show)
              .map((tab) => {
                const TabIcon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id as any)}
                    className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'bg-brand-solid text-white'
                        : 'text-fg-muted hover:text-fg hover:bg-muted'
                    }`}
                  >
                    <TabIcon size={14} /> {tab.label}
                  </button>
                );
              })}
          </>
        )}
      </div>

      {/* Tab Contents */}
      {activeTab === 'COMPANIES' && <MasterConfigViews type="COMPANIES" />}
      {activeTab === 'DISPATCH' && <MasterConfigViews type="DISPATCH" />}
      {activeTab === 'USERS' && <MasterConfigViews type="USERS" />}
      {activeTab === 'BEATS' && isAdmin && <BeatManagement />}

      {/* SKUs Master */}
      {activeTab === 'SKUS' && (
        <div className="space-y-4">
          {/* Header Action Banner */}
          <div className={`${THEME_CLASSES.card} p-4 flex flex-wrap items-center justify-between gap-4`}>
            <div>
              <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <Boxes size={18} className="text-brand-fg" /> Company-Wise SKU & Price Master ({skus.length} SKUs)
              </h2>
              <p className={`${THEME_CLASSES.bodyMuted} mt-0.5`}>
                Bulk upload MRPs, PTR (Price to Retailer), and Landing Costs across Principal Companies.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadSkuTemplate}
                className={THEME_CLASSES.buttonSecondary}
                title="Download standard CSV template formatted for Company-wise SKU & MRP bulk upload"
              >
                <Download size={14} className="text-brand-fg" /> Download CSV Template
              </button>

              <button
                type="button"
                onClick={handleExportSkuMasterCsv}
                className={THEME_CLASSES.buttonSecondary}
                title="Export current active SKU catalog into CSV format"
              >
                <FileSpreadsheet size={14} className="text-success-fg" /> Export SKU Master (CSV)
              </button>

              <button
                type="button"
                onClick={() => setIsBulkImportOpen(true)}
                className={THEME_CLASSES.buttonPrimary}
              >
                <Upload size={14} /> Bulk Upload SKU Master
              </button>
            </div>
          </div>

          {skuError && (
            <div className="p-3 bg-destructive-subtle border border-destructive-border text-destructive-fg rounded-xl text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertCircle size={16} className="shrink-0" />
                <span className="font-semibold">{skuError}</span>
              </div>
              <button type="button" onClick={() => setSkuError(null)} className="p-1 rounded hover:bg-surface cursor-pointer">
                <X size={14} />
              </button>
            </div>
          )}

          {/* Filter & Search Toolbar */}
          <div className={`${THEME_CLASSES.card} p-3 flex flex-wrap items-center justify-between gap-3 text-xs`}>
            <div className="flex items-center gap-3">
              <span className="font-bold text-fg">Filter Company:</span>
              <select
                value={skuCompanyFilter}
                onChange={(e) => setSkuCompanyFilter(e.target.value)}
                className={`${THEME_CLASSES.select} font-semibold`}
              >
                <option value="ALL">All Principal Companies ({skus.length} SKUs)</option>
                {companies.map((c) => {
                  const count = skus.filter((s) => s.company_id === c.id).length;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code}) — {count} SKUs
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="relative flex-1 max-w-xs">
              <Search size={14} className="absolute left-2.5 top-2.5 text-fg-subtle" />
              <input
                type="text"
                placeholder="Search SKU name or code..."
                value={skuSearchQuery}
                onChange={(e) => setSkuSearchQuery(e.target.value)}
                className={`${THEME_CLASSES.input} w-full pl-8`}
              />
            </div>
          </div>

          {/* Single SKU Add Bar */}
          <form onSubmit={handleAddSku} className={`${THEME_CLASSES.card} p-3.5 space-y-2.5 text-xs`}>
            <div className="flex items-center justify-between border-b border-border pb-2">
              <span className="font-bold text-fg-emphasized flex items-center gap-2">
                <Plus size={14} className="text-brand-fg" /> Single SKU Entry
              </span>
              <span className="text-[10px] text-fg-muted">Add an individual SKU directly into company master</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-fg-muted mb-1">Company *</label>
                <select
                  value={selectedCompanyId}
                  onChange={(e) => setSelectedCompanyId(e.target.value)}
                  className={`${THEME_CLASSES.select} w-full font-bold`}
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-fg-muted mb-1">SKU Code *</label>
                <input
                  type="text"
                  placeholder="e.g. BRIT-GOODDAY"
                  value={skuCode}
                  onChange={(e) => setSkuCode(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full font-mono uppercase`}
                  required
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[10px] font-bold text-fg-muted mb-1">Product Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Britannia Good Day Butter 100g"
                  value={skuName}
                  onChange={(e) => setSkuName(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full`}
                  required
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-fg-muted mb-1">MRP ₹ *</label>
                <input
                  type="number"
                  step="0.01"
                  value={skuMrp}
                  onChange={(e) => setSkuMrp(Number(e.target.value))}
                  className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                  required
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-fg-muted mb-1">PTR (Selling ₹) *</label>
                <input
                  type="number"
                  step="0.01"
                  value={skuPtr}
                  onChange={(e) => setSkuPtr(Number(e.target.value))}
                  className={`${THEME_CLASSES.input} w-full text-success-fg font-mono font-bold tabular-nums`}
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 pt-1">
              <div>
                <label className="block text-[10px] text-fg-muted mb-1">Landing Cost ₹ (PTS)</label>
                <input
                  type="number"
                  step="0.01"
                  value={skuLanding}
                  onChange={(e) => setSkuLanding(Number(e.target.value))}
                  className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                />
              </div>

              <div>
                <label className="block text-[10px] text-fg-muted mb-1">Backend Margin Rate ₹</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Optional (e.g. 70)"
                  value={skuBackendMarginRate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSkuBackendMarginRate(val);
                    if (val.trim() !== '' && !skuIsClaimEligible) {
                      setSkuIsClaimEligible(true);
                    }
                  }}
                  className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                />
              </div>

              <div>
                <label className="block text-[10px] text-fg-muted mb-1">Category</label>
                <input
                  type="text"
                  placeholder="e.g. Biscuits"
                  value={skuCategory}
                  onChange={(e) => setSkuCategory(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full`}
                />
              </div>

              <div>
                <label className="block text-[10px] text-fg-muted mb-1">HSN Code</label>
                <input
                  type="text"
                  placeholder="e.g. 1905"
                  value={skuHsn}
                  onChange={(e) => setSkuHsn(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full font-mono`}
                />
              </div>

              <div>
                <label className="block text-[10px] text-fg-muted mb-1">Pack / Case Size</label>
                <input
                  type="text"
                  placeholder="e.g. 24 Packs/Case"
                  value={skuPack}
                  onChange={(e) => setSkuPack(e.target.value)}
                  className={`${THEME_CLASSES.input} w-full`}
                />
              </div>

              <div>
                <label className="block text-[10px] text-fg-muted mb-1">GST Rate %</label>
                <select
                  value={skuGst}
                  onChange={(e) => setSkuGst(Number(e.target.value))}
                  className={`${THEME_CLASSES.select} w-full font-mono`}
                >
                  <option value={0}>0% (Exempt)</option>
                  <option value={5}>5% GST</option>
                  <option value={12}>12% GST</option>
                  <option value={18}>18% GST</option>
                  <option value={28}>28% GST</option>
                </select>
              </div>
            </div>

            {/* DEDICATED TRADE SCHEME CLAIM ELIGIBILITY SECTION */}
            <div className="mt-2 p-3 bg-muted border border-border rounded-xl space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Coins size={15} className="text-warning-fg" />
                  <span className="font-bold text-fg-emphasized text-xs">FMCG Trade Scheme Claim Configuration</span>
                  <span className="text-[10px] text-fg-muted">(Automatic distributor claim accrual during billing)</span>
                </div>

                {/* Toggle Switch */}
                <button
                  type="button"
                  id="sku-claim-eligible-toggle"
                  onClick={() => {
                    const next = !skuIsClaimEligible;
                    setSkuIsClaimEligible(next);
                    if (next && !skuClaimSchemeId) {
                      const matched = INITIAL_TRADE_SCHEMES.find((s) => s.companyId === selectedCompanyId) || INITIAL_TRADE_SCHEMES[0];
                      if (matched) setSkuClaimSchemeId(matched.schemeId);
                    }
                  }}
                  className={`flex items-center gap-2 px-3 py-1 rounded-lg text-xs font-bold transition-colors border cursor-pointer ${
                    skuIsClaimEligible
                      ? 'bg-warning-subtle text-warning-fg border-warning-border'
                      : 'bg-surface text-fg-muted border-border'
                  }`}
                >
                  {skuIsClaimEligible ? (
                    <>
                      <ToggleRight size={18} className="text-warning-fg" />
                      <span>Claim Eligible: ON</span>
                    </>
                  ) : (
                    <>
                      <ToggleLeft size={18} className="text-fg-subtle" />
                      <span>Claim Eligible: OFF</span>
                    </>
                  )}
                </button>
              </div>

              {/* Contextual Scheme Selector & Calculation Preview */}
              {skuIsClaimEligible && (
                <div className="space-y-2.5 pt-2 border-t border-border">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-4">
                      <label className="block text-[10px] font-bold text-fg-muted mb-1">Claim Formula Mode</label>
                      <select
                        value={skuClaimFormulaMode}
                        onChange={(e) => setSkuClaimFormulaMode(e.target.value as ClaimFormulaMode | '')}
                        className={`${THEME_CLASSES.select} w-full`}
                      >
                        <option value="">Auto (from Backend Rate / Landing)</option>
                        <option value="SELLING_MINUS_BACKEND_RATE">Selling Price − Backend Rate</option>
                        <option value="BELOW_LANDING">Landing Price − Selling Price</option>
                        <option value="FIXED_BACKEND_MARGIN">Fixed Backend Margin / Unit</option>
                        <option value="SCHEME_ONLY">Trade Scheme Bonus Only</option>
                      </select>
                    </div>

                    {skuClaimFormulaMode === 'FIXED_BACKEND_MARGIN' && (
                      <div className="sm:col-span-3">
                        <label className="block text-[10px] font-bold text-fg-muted mb-1">Fixed Margin / Unit ₹</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="e.g. 10"
                          value={skuBackendMarginPerUnit}
                          onChange={(e) => setSkuBackendMarginPerUnit(e.target.value)}
                          className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                        />
                      </div>
                    )}

                    <div className={skuClaimFormulaMode === 'FIXED_BACKEND_MARGIN' ? 'sm:col-span-5' : 'sm:col-span-5'}>
                      <label className="block text-[10px] font-bold text-warning-fg mb-1 flex items-center gap-1">
                        <Percent size={11} /> Active Trade Scheme (Optional)
                      </label>
                      <select
                        value={skuClaimSchemeId}
                        onChange={(e) => setSkuClaimSchemeId(e.target.value)}
                        className={`${THEME_CLASSES.select} w-full font-medium`}
                      >
                        <option value="">-- None (Backend / Landing Formula Only) --</option>
                        {INITIAL_TRADE_SCHEMES.filter(
                          (s) => s.companyId === selectedCompanyId || s.companyId === 'ALL'
                        ).map((sch) => (
                          <option key={sch.schemeId} value={sch.schemeId}>
                            [{sch.schemeType}] {sch.schemeName} ({sch.schemeId})
                          </option>
                        ))}
                        {INITIAL_TRADE_SCHEMES.filter((s) => s.companyId !== selectedCompanyId).length > 0 && (
                          <optgroup label="Other Available Schemes">
                            {INITIAL_TRADE_SCHEMES.filter((s) => s.companyId !== selectedCompanyId).map((sch) => (
                              <option key={sch.schemeId} value={sch.schemeId}>
                                [{sch.schemeType}] {sch.schemeName}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </div>

                    <div className="sm:col-span-3">
                      <label className="block text-[10px] font-bold text-fg-muted mb-1">Effective Period</label>
                      <div className="flex items-center gap-1">
                        <input
                          type="date"
                          value={skuEffectiveFrom}
                          onChange={(e) => setSkuEffectiveFrom(e.target.value)}
                          className={`${THEME_CLASSES.input} w-1/2 text-[11px]`}
                        />
                        <span className="text-fg-subtle text-[10px]">to</span>
                        <input
                          type="date"
                          value={skuEffectiveTo}
                          onChange={(e) => setSkuEffectiveTo(e.target.value)}
                          className={`${THEME_CLASSES.input} w-1/2 text-[11px]`}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Real-time Calculation Badge */}
                  <div className="bg-warning-subtle border border-warning-border rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    {(() => {
                      const scheme = skuClaimSchemeId
                        ? INITIAL_TRADE_SCHEMES.find((s) => s.schemeId === skuClaimSchemeId)
                        : null;
                      const parsedBackendRate =
                        skuBackendMarginRate.trim() !== '' && Number.isFinite(Number(skuBackendMarginRate))
                          ? Number(skuBackendMarginRate)
                          : undefined;
                      const parsedBackendPerUnit =
                        skuBackendMarginPerUnit.trim() !== '' && Number.isFinite(Number(skuBackendMarginPerUnit))
                          ? Number(skuBackendMarginPerUnit)
                          : undefined;
                      const claimInput = {
                        landing_price: Number(skuLanding) || 0,
                        selling_price: Number(skuPtr) || 0,
                        backend_margin_rate: parsedBackendRate,
                        backend_margin_per_unit: parsedBackendPerUnit,
                        claim_formula_mode: skuClaimFormulaMode || undefined,
                      };
                      let bd;
                      try {
                        bd = getClaimCalculationBreakdown(claimInput, scheme);
                      } catch {
                        bd = getClaimCalculationBreakdown(claimInput, null);
                      }
                      return (
                        <>
                          <div className="text-[11px] text-fg-muted font-mono tabular-nums">
                            Landing ₹{bd.landingPrice.toFixed(2)} | Sell ₹{bd.sellingPrice.toFixed(2)}
                            {bd.backendMarginRate !== null ? ` | Backend Rate ₹${bd.backendMarginRate.toFixed(2)}` : ''}
                            {bd.schemeBonus > 0 ? ` | Scheme +₹${bd.schemeBonus.toFixed(2)}` : ''}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] uppercase tracking-wider text-warning-fg font-bold">
                              {bd.formulaMode.replace(/_/g, ' ')}
                            </span>
                            <span className="text-sm font-bold text-warning-fg font-mono tabular-nums">
                              → ₹{bd.expectedClaimPerUnit.toFixed(2)}/unit Claim
                            </span>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                className={THEME_CLASSES.buttonPrimary}
              >
                <Plus size={14} /> Add SKU to Master
              </button>
            </div>
          </form>

          {/* Deletion / Modification Feedback Banner */}
          {skuFeedback && (
            <div className="p-3 bg-success-subtle border border-success-border text-success-fg rounded-xl text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CheckCircle2 size={16} className="shrink-0" />
                <span className="font-semibold">{skuFeedback}</span>
              </div>
              <button
                type="button"
                onClick={() => setSkuFeedback(null)}
                className="p-1 rounded hover:bg-surface cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {/* SKU Catalog Table */}
          <div className={`${THEME_CLASSES.tableWrapper} text-xs`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="p-3">Company</th>
                    <th className="p-3">SKU Code</th>
                    <th className="p-3">Product Name & Category</th>
                    <th className="p-3 text-right">MRP (₹)</th>
                    <th className="p-3 text-right">PTR (Selling ₹)</th>
                    <th className="p-3 text-right">Landing (PTS ₹)</th>
                    <th className="p-3 text-center">Trade Scheme & Claim</th>
                    <th className="p-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="text-fg">
                  {skus
                    .filter((s) => skuCompanyFilter === 'ALL' || s.company_id === skuCompanyFilter)
                    .filter((s) => {
                      if (!skuSearchQuery.trim()) return true;
                      const q = skuSearchQuery.toLowerCase();
                      return (
                        s.name.toLowerCase().includes(q) ||
                        s.code.toLowerCase().includes(q) ||
                        (s.category && s.category.toLowerCase().includes(q))
                      );
                    })
                    .map((s) => {
                      const comp = companies.find((c) => c.id === s.company_id);
                      const margin = s.selling_price - s.landing_price;
                      const isClaimEligible = Boolean(s.is_claim_eligible || s.expected_claim_per_unit > 0);
                      const linkedScheme = s.claim_scheme_id
                        ? INITIAL_TRADE_SCHEMES.find((sch) => sch.schemeId === s.claim_scheme_id)
                        : undefined;

                      return (
                        <tr key={s.id} className={THEME_CLASSES.tableRow}>
                          <td className="p-3 font-bold text-fg-emphasized">
                            <div className="flex items-center gap-2">
                              <CompanyLogo
                                logoUrl={comp?.logo_url}
                                name={comp?.name || 'Principal'}
                                code={comp?.code || 'GEN'}
                                size="xs"
                              />
                              <div>
                                <span className={THEME_CLASSES.badgeInfo}>
                                  {comp?.code || 'GENERIC'}
                                </span>
                                <span className="block text-[10px] text-fg-muted font-normal mt-0.5">
                                  {comp?.name || 'Principal'}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="p-3 font-mono font-bold text-fg-emphasized">{s.code}</td>
                          <td className="p-3">
                            <div className="font-semibold text-fg-emphasized">{s.name}</div>
                            <div className="text-[10px] text-fg-muted flex flex-wrap items-center gap-2 mt-0.5">
                              <span>{s.category || 'FMCG'}</span>
                              <span>•</span>
                              <span>Pack: {s.pack_size || 'Std'}</span>
                              <span>•</span>
                              <span className="font-mono">HSN: {s.hsn_code || '1905'}</span>
                              <span className={THEME_CLASSES.badgeInfo}>
                                GST: {s.tax_rate !== undefined && s.tax_rate !== null ? s.tax_rate : 18}%
                              </span>
                            </div>
                          </td>
                          <td className="p-3 text-right font-mono tabular-nums font-bold text-fg">₹{s.mrp.toFixed(2)}</td>
                          <td className="p-3 text-right font-mono tabular-nums text-success-fg font-bold">
                            ₹{s.selling_price.toFixed(2)}
                          </td>
                          <td className="p-3 text-right font-mono tabular-nums text-fg-muted">₹{s.landing_price.toFixed(2)}</td>
                          <td className="p-3 text-center">
                            {isClaimEligible ? (
                              <div className="inline-flex flex-col items-center">
                                <span className={THEME_CLASSES.badgePending}>
                                  <ShieldCheck size={11} />
                                  Claim: ₹{s.expected_claim_per_unit.toFixed(2)}/u
                                </span>
                                <span className="text-[9px] text-fg-subtle mt-0.5 max-w-[160px] truncate">
                                  {s.backend_margin_rate !== undefined && s.backend_margin_rate !== null
                                    ? `Backend Rate: ₹${Number(s.backend_margin_rate).toFixed(2)}`
                                    : linkedScheme
                                    ? linkedScheme.schemeName
                                    : 'Active Trade Scheme'}
                                </span>
                              </div>
                            ) : (
                              <span className={THEME_CLASSES.badgeNeutral}>
                                <CheckCircle2 size={11} className="text-success-fg" /> Normal (+₹{margin.toFixed(2)})
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingSku(s)}
                                className={THEME_CLASSES.buttonSecondary}
                                title="Edit SKU & Claim Eligibility"
                              >
                                <Edit3 size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setSkuToDelete(s)}
                                className={THEME_CLASSES.buttonDestructiveSubtle}
                                title={`Delete SKU ${s.name} (${s.code})`}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* BULK SKU CSV UPLOAD MODAL */}
      {isBulkImportOpen && (
        <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-4xl w-full p-5 space-y-4`}>
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <Upload size={18} className="text-brand-fg" />
                <h3 className={THEME_CLASSES.heading3}>Bulk Upload Company-Wise SKU & Price Master (CSV)</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsBulkImportOpen(false)}
                className="text-fg-muted hover:text-fg p-1 rounded-lg hover:bg-muted cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-fg-muted leading-relaxed">
              Upload or paste a CSV file containing company codes, SKU codes, product names, categories, MRPs, PTRs, and Landing Costs. System automatically maps company codes and flags subsidized scheme items.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Drag Drop File Input */}
              <div className="p-4 bg-muted border border-dashed border-border-strong rounded-xl flex flex-col items-center justify-center text-center space-y-2">
                <FileSpreadsheet size={28} className="text-brand-fg" />
                <span className="text-xs font-bold text-fg-emphasized">Choose CSV File</span>
                <span className="text-[10px] text-fg-muted">Drag & drop or click to upload `.csv` spreadsheet</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileUpload}
                  className="mt-2 text-xs text-fg file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-brand-solid file:text-white hover:file:bg-brand-solid-hover cursor-pointer"
                />
              </div>

              {/* Quick CSV Template Helper */}
              <div className="p-4 bg-muted border border-border rounded-xl space-y-2 text-xs">
                <span className="font-bold text-fg-emphasized block">Expected CSV Format:</span>
                <code className="block bg-surface border border-border p-2 rounded text-[10px] text-brand-fg font-mono overflow-x-auto">
                  Company Code, SKU Code, Product Name, Category, HSN, Pack Size, MRP, PTR, Landing Cost, GST Rate %
                </code>
                <div className="pt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadSkuTemplate}
                    className={THEME_CLASSES.buttonSecondary}
                  >
                    <Download size={12} className="text-brand-fg" /> Get Sample CSV Template
                  </button>
                </div>
              </div>
            </div>

            {/* Direct CSV Text Area */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-fg">Or Paste CSV Raw Data:</label>
              <textarea
                rows={4}
                placeholder={`Company Code,SKU Code,Product Name,Category,HSN Code,Pack Size,MRP,PTR Selling Price,Landing Cost,GST Rate %\nBRIT,BRIT-GOODDAY-100,Britannia Good Day Butter 100g,Biscuits & Cookies,1905,24 Packs/Case,30,24.50,21.00,18\nAMUL,AMUL-MILK-500,Amul Taaza Toned Milk 500ml Pouch,Dairy Fresh,0401,30 Pouches/Crate,27,24.50,22.00,5`}
                value={csvText}
                onChange={(e) => {
                  setCsvText(e.target.value);
                  handleParseCsvContent(e.target.value);
                }}
                className={`${THEME_CLASSES.input} w-full font-mono`}
              ></textarea>
            </div>

            {/* Parsed CSV Preview Table */}
            {parsedPreviewSkus.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-fg-emphasized flex items-center gap-1.5">
                    <CheckSquare size={14} className="text-success-fg" /> Validation Preview ({parsedPreviewSkus.filter((r) => r.isValid).length} Valid SKU Rows)
                  </span>
                  <span className="text-[11px] text-warning-fg font-semibold">
                    {parsedPreviewSkus.filter((r) => r.below_cost_flag).length} Subsidized Scheme Items Detected
                  </span>
                </div>

                <div className="max-h-48 overflow-y-auto border border-border rounded-xl bg-surface text-[11px]">
                  <table className="w-full text-left">
                    <thead className={`${THEME_CLASSES.tableHeadRow} sticky top-0`}>
                      <tr>
                        <th className="p-2">Company</th>
                        <th className="p-2">SKU Code</th>
                        <th className="p-2">Name</th>
                        <th className="p-2 text-right">MRP ₹</th>
                        <th className="p-2 text-right">PTR ₹</th>
                        <th className="p-2 text-right">Landing ₹</th>
                        <th className="p-2 text-center">Validation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border text-fg font-mono">
                      {parsedPreviewSkus.map((r, idx) => (
                        <tr key={idx} className={r.isValid ? 'hover:bg-muted/60' : 'bg-destructive-subtle'}>
                          <td className="p-2 font-bold text-brand-fg">{r.company_code}</td>
                          <td className="p-2 font-bold text-fg-emphasized">{r.code}</td>
                          <td className="p-2 font-sans font-medium text-fg">{r.name}</td>
                          <td className="p-2 text-right tabular-nums text-fg-muted">₹{r.mrp}</td>
                          <td className="p-2 text-right tabular-nums text-success-fg font-bold">₹{r.selling_price}</td>
                          <td className="p-2 text-right tabular-nums text-fg-muted">₹{r.landing_price}</td>
                          <td className="p-2 text-center font-sans">
                            {r.below_cost_flag ? (
                              <span className={THEME_CLASSES.badgePending}>
                                Subsidized Scheme
                              </span>
                            ) : r.isValid ? (
                              <span className={THEME_CLASSES.badgeSuccess}>
                                Ready
                              </span>
                            ) : (
                              <span className={THEME_CLASSES.badgeAlert}>
                                {r.validationMsg}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-3 border-t border-border pt-3">
              <button
                type="button"
                onClick={() => setIsBulkImportOpen(false)}
                className={THEME_CLASSES.buttonSecondary}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCommitBulkImport}
                disabled={parsedPreviewSkus.filter((r) => r.isValid).length === 0}
                className={THEME_CLASSES.buttonPrimary}
              >
                <CheckCircle2 size={15} /> Commit Bulk SKU Master Data
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SINGLE SKU EDIT MODAL */}
      {editingSku && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-lg w-full p-5 space-y-4`}>
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <Edit3 size={16} className="text-brand-fg" /> Edit SKU & Master Prices
              </h3>
              <button
                type="button"
                onClick={() => setEditingSku(null)}
                className="text-fg-muted hover:text-fg p-1 rounded-lg hover:bg-muted cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveEditSku} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-fg-muted mb-1">Company</label>
                <select
                  value={editingSku.company_id}
                  onChange={(e) => setEditingSku({ ...editingSku, company_id: e.target.value })}
                  className={`${THEME_CLASSES.select} w-full font-bold`}
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-fg-muted mb-1">SKU Code</label>
                  <input
                    type="text"
                    value={editingSku.code}
                    onChange={(e) => setEditingSku({ ...editingSku, code: e.target.value.toUpperCase() })}
                    className={`${THEME_CLASSES.input} w-full font-mono uppercase`}
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-fg-muted mb-1">Pack Size</label>
                  <input
                    type="text"
                    value={editingSku.pack_size || ''}
                    onChange={(e) => setEditingSku({ ...editingSku, pack_size: e.target.value })}
                    className={`${THEME_CLASSES.input} w-full`}
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-fg-muted mb-1">Product Name</label>
                <input
                  type="text"
                  value={editingSku.name}
                  onChange={(e) => setEditingSku({ ...editingSku, name: e.target.value })}
                  className={`${THEME_CLASSES.input} w-full`}
                  required
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <label className="block font-bold text-fg-muted mb-1">MRP ₹</label>
                  <input
                    type="number"
                    step="0.01"
                    value={editingSku.mrp}
                    onChange={(e) => setEditingSku({ ...editingSku, mrp: Number(e.target.value) })}
                    className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-fg-muted mb-1">PTR (Selling ₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={editingSku.selling_price}
                    onChange={(e) => setEditingSku({ ...editingSku, selling_price: Number(e.target.value) })}
                    className={`${THEME_CLASSES.input} w-full text-success-fg font-mono font-bold tabular-nums`}
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-fg-muted mb-1">Landing Cost ₹</label>
                  <input
                    type="number"
                    step="0.01"
                    value={editingSku.landing_price}
                    onChange={(e) => setEditingSku({ ...editingSku, landing_price: Number(e.target.value) })}
                    className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block font-bold text-fg-muted mb-1">Backend Rate ₹</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Optional"
                    value={editingSku.backend_margin_rate ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setEditingSku({
                        ...editingSku,
                        backend_margin_rate: raw.trim() === '' ? undefined : Number(raw),
                        ...(raw.trim() !== '' ? { is_claim_eligible: true } : {}),
                      });
                    }}
                    className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-bold text-fg-muted mb-1">Category</label>
                  <input
                    type="text"
                    value={editingSku.category || ''}
                    onChange={(e) => setEditingSku({ ...editingSku, category: e.target.value })}
                    className={`${THEME_CLASSES.input} w-full`}
                  />
                </div>
                <div>
                  <label className="block font-bold text-fg-muted mb-1">HSN Code</label>
                  <input
                    type="text"
                    value={editingSku.hsn_code || ''}
                    onChange={(e) => setEditingSku({ ...editingSku, hsn_code: e.target.value })}
                    className={`${THEME_CLASSES.input} w-full font-mono`}
                  />
                </div>
                <div>
                  <label className="block font-bold text-fg-muted mb-1">GST Rate %</label>
                  <select
                    value={editingSku.tax_rate !== undefined && editingSku.tax_rate !== null ? editingSku.tax_rate : 18}
                    onChange={(e) => setEditingSku({ ...editingSku, tax_rate: Number(e.target.value) })}
                    className={`${THEME_CLASSES.select} w-full font-mono`}
                  >
                    <option value={0}>0% (Exempt)</option>
                    <option value={5}>5% GST</option>
                    <option value={12}>12% GST</option>
                    <option value={18}>18% GST</option>
                    <option value={28}>28% GST</option>
                  </select>
                </div>
              </div>

              {/* DEDICATED CLAIM ELIGIBILITY CONTROLS IN EDIT MODAL */}
              <div className="p-3 bg-muted border border-border rounded-xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Coins size={15} className="text-warning-fg" />
                    <div>
                      <span className="font-bold text-fg-emphasized text-xs block">Trade Scheme & Claim Participation</span>
                      <span className="text-[10px] text-fg-muted">Track and accrue claims for this SKU</span>
                    </div>
                  </div>

                  {/* Modal Toggle Switch */}
                  <button
                    type="button"
                    onClick={() => {
                      const next = !editingSku.is_claim_eligible;
                      let nextSchemeId = editingSku.claim_scheme_id;
                      if (next && !nextSchemeId) {
                        const matched = INITIAL_TRADE_SCHEMES.find((s) => s.companyId === editingSku.company_id) || INITIAL_TRADE_SCHEMES[0];
                        nextSchemeId = matched?.schemeId || null;
                      }
                      setEditingSku({
                        ...editingSku,
                        is_claim_eligible: next,
                        claim_scheme_id: next ? nextSchemeId : null,
                      });
                    }}
                    className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-colors border cursor-pointer ${
                      editingSku.is_claim_eligible
                        ? 'bg-warning-subtle text-warning-fg border-warning-border'
                        : 'bg-surface text-fg-muted border-border'
                    }`}
                  >
                    {editingSku.is_claim_eligible ? (
                      <>
                        <ToggleRight size={18} className="text-warning-fg" />
                        <span>Eligible: ON</span>
                      </>
                    ) : (
                      <>
                        <ToggleLeft size={18} className="text-fg-subtle" />
                        <span>Eligible: OFF</span>
                      </>
                    )}
                  </button>
                </div>

                {editingSku.is_claim_eligible && (
                  <div className="space-y-2 pt-2 border-t border-border">
                    <div>
                      <label className="block text-[10px] font-bold text-warning-fg mb-1 flex items-center gap-1">
                        <Percent size={11} /> Linked Trade Scheme *
                      </label>
                      <select
                        value={editingSku.claim_scheme_id || ''}
                        onChange={(e) => setEditingSku({ ...editingSku, claim_scheme_id: e.target.value })}
                        className={`${THEME_CLASSES.select} w-full font-medium`}
                      >
                        <option value="">-- Choose Company Scheme --</option>
                        {INITIAL_TRADE_SCHEMES.filter(
                          (s) => s.companyId === editingSku.company_id || s.companyId === 'ALL'
                        ).map((sch) => (
                          <option key={sch.schemeId} value={sch.schemeId}>
                            [{sch.schemeType}] {sch.schemeName} ({sch.schemeId})
                          </option>
                        ))}
                        {INITIAL_TRADE_SCHEMES.filter((s) => s.companyId !== editingSku.company_id).length > 0 && (
                          <optgroup label="Other Available Schemes">
                            {INITIAL_TRADE_SCHEMES.filter((s) => s.companyId !== editingSku.company_id).map((sch) => (
                              <option key={sch.schemeId} value={sch.schemeId}>
                                [{sch.schemeType}] {sch.schemeName}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-fg-muted mb-1">Effective From</label>
                        <input
                          type="date"
                          value={editingSku.effective_from || '2026-01-01'}
                          onChange={(e) => setEditingSku({ ...editingSku, effective_from: e.target.value })}
                          className={`${THEME_CLASSES.input} w-full`}
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-fg-muted mb-1">Effective To</label>
                        <input
                          type="date"
                          value={editingSku.effective_to || '2026-12-31'}
                          onChange={(e) => setEditingSku({ ...editingSku, effective_to: e.target.value })}
                          className={`${THEME_CLASSES.input} w-full`}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-fg-muted mb-1">Claim Formula Mode</label>
                        <select
                          value={editingSku.claim_formula_mode || ''}
                          onChange={(e) =>
                            setEditingSku({
                              ...editingSku,
                              claim_formula_mode: (e.target.value || undefined) as ClaimFormulaMode | undefined,
                            })
                          }
                          className={`${THEME_CLASSES.select} w-full`}
                        >
                          <option value="">Auto (Backend / Landing)</option>
                          <option value="SELLING_MINUS_BACKEND_RATE">Selling − Backend Rate</option>
                          <option value="BELOW_LANDING">Landing − Selling</option>
                          <option value="FIXED_BACKEND_MARGIN">Fixed Margin / Unit</option>
                          <option value="SCHEME_ONLY">Scheme Bonus Only</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-fg-muted mb-1">Fixed Margin / Unit ₹</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Optional"
                          value={editingSku.backend_margin_per_unit ?? ''}
                          onChange={(e) =>
                            setEditingSku({
                              ...editingSku,
                              backend_margin_per_unit: e.target.value.trim() === '' ? undefined : Number(e.target.value),
                            })
                          }
                          className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                        />
                      </div>
                    </div>

                    {/* Calculation breakdown card */}
                    {(() => {
                      const scheme = editingSku.claim_scheme_id
                        ? INITIAL_TRADE_SCHEMES.find((s) => s.schemeId === editingSku.claim_scheme_id)
                        : null;
                      const claimInput = {
                        landing_price: Number(editingSku.landing_price) || 0,
                        selling_price: Number(editingSku.selling_price) || 0,
                        backend_margin_rate: editingSku.backend_margin_rate,
                        backend_margin_per_unit: editingSku.backend_margin_per_unit,
                        claim_formula_mode: editingSku.claim_formula_mode,
                      };
                      let bd;
                      try {
                        bd = getClaimCalculationBreakdown(claimInput, scheme);
                      } catch {
                        bd = getClaimCalculationBreakdown(claimInput, null);
                      }
                      return (
                        <div className="bg-warning-subtle border border-warning-border rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="text-[10px] uppercase font-bold text-warning-fg block">
                              Expected Claim Rate ({bd.formulaMode.replace(/_/g, ' ')})
                            </span>
                            <span className="text-[10px] text-fg-muted font-mono tabular-nums">
                              Landing ₹{bd.landingPrice.toFixed(2)} | Sell ₹{bd.sellingPrice.toFixed(2)}
                              {bd.backendMarginRate !== null ? ` | Backend ₹${bd.backendMarginRate.toFixed(2)}` : ''}
                              {bd.schemeBonus > 0 ? ` | Scheme +₹${bd.schemeBonus.toFixed(2)}` : ''}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="text-base font-bold text-warning-fg font-mono tabular-nums">
                              → ₹{bd.expectedClaimPerUnit.toFixed(2)} / unit
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => setEditingSku(null)}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={THEME_CLASSES.buttonPrimary}
                >
                  <CheckCircle2 size={15} /> Save SKU Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SKU DELETE CONFIRMATION POPUP MODAL */}
      {skuToDelete && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-md w-full p-5 space-y-4`}>
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-bold text-sm flex items-center gap-2 text-destructive-fg">
                <AlertTriangle size={18} /> Confirm SKU Deletion
              </h3>
              <button
                type="button"
                onClick={() => setSkuToDelete(null)}
                className="text-fg-muted hover:text-fg p-1 rounded-lg hover:bg-muted cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <p className="text-fg">
                Are you sure you want to permanently delete this product SKU from the database and master catalog?
              </p>

              <div className="p-3.5 bg-muted border border-border rounded-xl space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-fg-muted">SKU Code:</span>
                  <span className={THEME_CLASSES.badgeNeutral}>
                    {skuToDelete.code}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-fg-muted">Product Name:</span>
                  <span className="font-semibold text-fg-emphasized text-right max-w-[220px] truncate">{skuToDelete.name}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-fg-muted">Category / Pack:</span>
                  <span className="text-fg">{skuToDelete.category || 'FMCG'} • {skuToDelete.pack_size || 'Std'}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-fg-muted">MRP / PTR / PTS:</span>
                  <span className="font-mono tabular-nums text-success-fg font-bold">
                    ₹{skuToDelete.mrp.toFixed(2)} / ₹{skuToDelete.selling_price.toFixed(2)} / ₹{skuToDelete.landing_price.toFixed(2)}
                  </span>
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-destructive-subtle border border-destructive-border text-destructive-fg flex items-start gap-2">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <span className="text-[11px] leading-relaxed">
                  This SKU will be permanently removed from cloud database, price lists, order punching, and stock tally.
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
              <button
                type="button"
                onClick={() => setSkuToDelete(null)}
                className={THEME_CLASSES.buttonSecondary}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetId = skuToDelete.id;
                  const targetName = skuToDelete.name;
                  const targetCode = skuToDelete.code;
                  deleteSKU(targetId);
                  setSkuToDelete(null);
                  setSkuFeedback(`SKU "${targetName}" (${targetCode}) was successfully deleted from the database.`);
                  setTimeout(() => setSkuFeedback(null), 5000);
                }}
                className={THEME_CLASSES.buttonDestructiveSolid}
              >
                <Trash2 size={14} /> Yes, Delete SKU
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Retailers Master */}
      {(activeTab === 'RETAILERS' || activeTab === 'MY_RETAILERS') && (
        <div className="space-y-4">
          <div className={`${THEME_CLASSES.card} p-4 flex items-center justify-between`}>
            <div>
              <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <Store size={16} className="text-warning-fg" /> GT Beat Retailers Master ({retailers.length} Stores)
              </h2>
              <p className={THEME_CLASSES.bodyMuted}>
                General Trade beat stores, tagged agents, and credit limits.
              </p>
            </div>
          </div>

          {retailerError && (
            <div className="p-3 bg-destructive-subtle border border-destructive-border text-destructive-fg rounded-xl text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertCircle size={16} className="shrink-0" />
                <span className="font-semibold">{retailerError}</span>
              </div>
              <button type="button" onClick={() => setRetailerError(null)} className="p-1 rounded hover:bg-surface cursor-pointer">
                <X size={14} />
              </button>
            </div>
          )}

          {(() => {
            const phoneStatus = validatePhoneNumber(retPhone, false);
            const gstinStatus = validateGSTIN(retGstin, false);
            const cleanPhoneDigits = retPhone.replace(/\D/g, '');
            const existingStoreWithPhone =
              cleanPhoneDigits.length === 10
                ? retailers.find((r) => r.phone.trim().replace(/\D/g, '') === cleanPhoneDigits)
                : undefined;

            return (
              <form onSubmit={handleAddRetailer} className={`${THEME_CLASSES.card} p-3.5 space-y-3 text-xs`}>
                <div className="text-xs font-bold text-fg-emphasized flex items-center justify-between border-b border-border pb-2">
                  <div className="flex items-center gap-2">
                    <Plus size={14} className="text-success-fg" /> Onboard New Store Outlet
                    <span className="text-[10px] text-success-fg font-mono font-normal">Contact Number = Unique Identifier</span>
                  </div>
                </div>

                {isAgent && availableBeatsForOnboarding.length === 0 && (
                  <div className="p-3 rounded-xl bg-warning-subtle border border-warning-border text-warning-fg text-xs space-y-1">
                    <div className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle size={15} /> Store Onboarding Blocked (0 Assigned Beats)
                    </div>
                    <p className="text-[11px] leading-snug">
                      Your agent account does not have any assigned territory beats. Store onboarding is restricted until an administrator assigns a beat route to your profile.
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-bold text-fg mb-1 flex items-center justify-between">
                      <span>Outlet / Store Name *</span>
                      {retName.trim().length >= 2 ? (
                        <span className="text-[9px] text-success-fg font-medium flex items-center gap-0.5">
                          <CheckCircle2 size={10} /> Valid
                        </span>
                      ) : retName.length > 0 ? (
                        <span className="text-[9px] text-warning-fg font-medium flex items-center gap-0.5">
                          <AlertCircle size={10} /> Min 2 chars
                        </span>
                      ) : null}
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Laxmi Provision Store"
                      value={retName}
                      onChange={(e) => setRetName(e.target.value)}
                      className={`${THEME_CLASSES.input} w-full ${
                        retName.length > 0 && retName.trim().length < 2
                          ? 'border-warning-solid'
                          : ''
                      }`}
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-fg mb-1 flex items-center justify-between">
                      <span>Contact Number (10 Digits) *</span>
                      <span className="text-[9px] font-mono">
                        {existingStoreWithPhone ? (
                          <span className="text-destructive-fg font-bold flex items-center gap-0.5">
                            <AlertTriangle size={10} /> Duplicate Contact
                          </span>
                        ) : retPhone.length === 10 && phoneStatus.isValid ? (
                          <span className="text-success-fg flex items-center gap-0.5">
                            <CheckCircle2 size={10} /> 10/10 Digits Valid
                          </span>
                        ) : retPhone.length > 0 ? (
                          <span className="text-warning-fg flex items-center gap-0.5">
                            <AlertCircle size={10} /> {retPhone.length}/10 digits
                          </span>
                        ) : (
                          <span className="text-success-fg">Unique Key</span>
                        )}
                      </span>
                    </label>
                    <input
                      type="tel"
                      placeholder="e.g. 9876543210"
                      maxLength={10}
                      value={retPhone}
                      onChange={(e) => setRetPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      className={`${THEME_CLASSES.input} w-full font-mono ${
                        existingStoreWithPhone
                          ? 'border-destructive-solid'
                          : retPhone.length > 0 && !phoneStatus.isValid
                          ? 'border-warning-solid'
                          : ''
                      }`}
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-fg mb-1 flex items-center justify-between">
                      <span>Assign to Beat *</span>
                      <span className="text-[9px] text-brand-fg font-mono font-normal">
                        {isAdmin
                          ? 'All Beats (Admin)'
                          : isBilling
                          ? 'Beats Under Assigned CAs'
                          : 'Your Assigned Beats'}
                      </span>
                    </label>
                    <select
                      value={retBeatId}
                      onChange={(e) => setRetBeatId(e.target.value)}
                      disabled={isAgent && availableBeatsForOnboarding.length === 0}
                      className={`${THEME_CLASSES.select} w-full disabled:opacity-50 disabled:cursor-not-allowed`}
                      required
                    >
                      {availableBeatsForOnboarding.length === 0 ? (
                        <option value="">-- No Beats Available --</option>
                      ) : (
                        availableBeatsForOnboarding.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({b.code}) {b.assigned_agent_name ? `— Agent: ${b.assigned_agent_name}` : ''}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>

                {/* Prominent Duplicate Contact Number Alert Banner in SetupView */}
                {existingStoreWithPhone && (
                  <div className="p-2.5 rounded-xl bg-destructive-subtle border border-destructive-border text-destructive-fg text-xs space-y-1.5">
                    <div className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle size={14} className="shrink-0" />
                      <span>Store Onboarding Blocked (Duplicate Contact Number):</span>
                    </div>
                    <p className="text-[11px] leading-snug">
                      Each retailer must have a unique 10-digit contact number.
                    </p>
                    <div className="bg-surface p-2 rounded-lg text-[10px] space-y-0.5 border border-destructive-border">
                      <div className="text-fg-emphasized font-semibold">• Store: {existingStoreWithPhone.name} ({existingStoreWithPhone.code})</div>
                      <div className="text-fg-muted">• Beat Route: {existingStoreWithPhone.beat_name}</div>
                      <div className="text-fg-muted">• Registered Phone: <span className="font-mono text-success-fg">{existingStoreWithPhone.phone}</span></div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[10px] text-fg-muted mb-1">Trade Channel</label>
                    <select
                      value={retChannel}
                      onChange={(e) => setRetChannel(e.target.value as any)}
                      className={`${THEME_CLASSES.select} w-full`}
                    >
                      <option value="GT">GT (General Trade)</option>
                      <option value="MT">MT (Modern Trade)</option>
                      <option value="INSTITUTIONAL">Institutional / HoReCa</option>
                      <option value="ECOMMERCE">E-Commerce</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] text-fg-muted mb-1">Owner / Contact</label>
                    <input
                      type="text"
                      placeholder="e.g. Rajesh Sharma"
                      value={retOwner}
                      onChange={(e) => setRetOwner(e.target.value)}
                      className={`${THEME_CLASSES.input} w-full`}
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] text-fg-muted mb-1 flex items-center justify-between">
                      <span>GSTIN Number</span>
                      <span className="text-[9px] text-fg-subtle">Optional</span>
                    </label>
                    <input
                      type="text"
                      maxLength={15}
                      placeholder="e.g. 27AAAAA0000A1Z5"
                      value={retGstin}
                      onChange={(e) => setRetGstin(e.target.value.toUpperCase().replace(/[\s-]/g, ''))}
                      className={`${THEME_CLASSES.input} w-full font-mono uppercase ${
                        retGstin.length > 0
                          ? gstinStatus.isValid
                            ? 'border-success-solid'
                            : 'border-destructive-solid'
                          : ''
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] text-fg-muted mb-1">Credit Limit ₹</label>
                    <input
                      type="number"
                      placeholder="50000"
                      value={retLimit}
                      onChange={(e) => setRetLimit(Number(e.target.value))}
                      className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                    />
                  </div>
                </div>

                {/* Real-time GSTIN validation feedback */}
                {retGstin.length > 0 && (
                  <div
                    className={`p-2 rounded-xl text-[10px] flex items-start gap-1.5 border ${
                      gstinStatus.isValid
                        ? 'bg-success-subtle border-success-border text-success-fg'
                        : 'bg-destructive-subtle border-destructive-border text-destructive-fg'
                    }`}
                  >
                    {gstinStatus.isValid ? (
                      <>
                        <CheckCircle2 size={13} className="shrink-0 mt-0.5" />
                        <div>
                          <strong>Valid 15-character GSTIN:</strong> State {retGstin.slice(0, 2)} | PAN {retGstin.slice(2, 12)} | Checksum {retGstin.slice(12)}
                        </div>
                      </>
                    ) : (
                      <>
                        <AlertCircle size={13} className="shrink-0 mt-0.5" />
                        <div>
                          <strong>GSTIN Validation Notice:</strong> {gstinStatus.error}
                        </div>
                      </>
                    )}
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={(isAgent && availableBeatsForOnboarding.length === 0) || !!existingStoreWithPhone}
                    className={THEME_CLASSES.buttonSuccess}
                  >
                    <CheckCircle2 size={14} />
                    {isAgent && availableBeatsForOnboarding.length === 0 ? 'Onboarding Disabled (0 Beats)' : 'Complete Store Onboarding'}
                  </button>
                </div>
              </form>
            );
          })()}

          <div className={`${THEME_CLASSES.tableWrapper} text-xs`}>
            <table className="w-full text-left">
              <thead>
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="p-3">Store Code</th>
                  <th className="p-3">Retailer Name</th>
                  <th className="p-3">Contact (Unique Key)</th>
                  <th className="p-3">Beat Route</th>
                  <th className="p-3">GSTIN</th>
                  <th className="p-3 text-right">Credit Limit (₹)</th>
                  <th className="p-3 text-right">Outstanding (₹)</th>
                </tr>
              </thead>
              <tbody className="text-fg">
                {retailers.map((r) => (
                  <tr key={r.id} className={THEME_CLASSES.tableRow}>
                    <td className="p-3 font-mono font-bold text-fg-emphasized">{r.code}</td>
                    <td className="p-3 font-semibold text-fg-emphasized">
                      {r.name}
                      <span className={`${THEME_CLASSES.badgeInfo} ml-2`}>
                        {r.channel}
                      </span>
                    </td>
                    <td className="p-3 font-mono text-success-fg">{r.phone}</td>
                    <td className="p-3 text-fg-muted">{r.beat_name}</td>
                    <td className="p-3 font-mono text-fg-subtle">{r.gstin || '—'}</td>
                    <td className="p-3 text-right font-mono tabular-nums">₹{r.credit_limit.toLocaleString('en-IN')}</td>
                    <td className="p-3 text-right font-mono tabular-nums text-destructive-fg font-bold">₹{r.current_outstanding.toLocaleString('en-IN')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tenant Settings Tab - Restricted to authorized platform administrators */}
      {activeTab === 'SETTINGS' && isTenantSettingsUser && (
        <div className={`${THEME_CLASSES.card} p-5 space-y-4 text-xs`}>
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div>
              <h2 className={THEME_CLASSES.heading3}>Tenant Parameters</h2>
              <p className={THEME_CLASSES.bodyMuted}>Configured thresholds and integrations for tenant "{activeTenant.name}"</p>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className={THEME_CLASSES.buttonPrimary}
            >
              Edit Tenant Parameters
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="p-3 bg-muted border border-border rounded-xl space-y-1">
              <span className="text-fg-muted font-medium">Default Credit Limit</span>
              <div className="text-base font-bold text-fg-emphasized font-mono tabular-nums">₹{activeTenantSettings.credit_limit_default.toLocaleString('en-IN')}</div>
            </div>

            <div className="p-3 bg-muted border border-border rounded-xl space-y-1">
              <span className="text-fg-muted font-medium">Credit Days Threshold</span>
              <div className="text-base font-bold text-fg-emphasized font-mono tabular-nums">{activeTenantSettings.credit_days_threshold} Days</div>
            </div>

            <div className="p-3 bg-muted border border-border rounded-xl space-y-1">
              <span className="text-fg-muted font-medium">Claim Window</span>
              <div className="text-base font-bold text-fg-emphasized font-mono tabular-nums">{activeTenantSettings.claim_recoverable_days} Days</div>
            </div>

            <div className="p-3 bg-muted border border-border rounded-xl space-y-1">
              <span className="text-fg-muted font-medium">Accounting Integration</span>
              <div className="text-base font-bold text-success-fg font-mono">{activeTenantSettings.accounting_integration}</div>
            </div>

            <div className="p-3 bg-muted border border-border rounded-xl space-y-1">
              <span className="text-fg-muted font-medium">Tenant Accent Color</span>
              <div className="flex items-center gap-2 mt-1">
                <div className="w-4 h-4 rounded-full border border-border-strong" style={{ backgroundColor: activeTenant.accent_color }} />
                <span className="text-fg-emphasized font-mono uppercase">{activeTenant.accent_color}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DUPLICATE STORE CONTACT NUMBER ALERT MODAL */}
      {duplicateAlertInfo && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} border-destructive-border w-full max-w-md p-6 text-fg space-y-4`}>
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-destructive-subtle border border-destructive-border flex items-center justify-center text-destructive-fg shrink-0">
                <AlertTriangle size={24} />
              </div>
              <div className="space-y-1">
                <span className={THEME_CLASSES.badgeAlert}>
                  Alert
                </span>
                <h3 className={THEME_CLASSES.heading3}>
                  Store Onboarding Blocked (Duplicate Contact Number):
                </h3>
                <p className="text-xs text-destructive-fg font-medium">
                  Each retailer must have a unique 10-digit contact number.
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-muted border border-destructive-border rounded-xl space-y-2 text-xs">
              <div className="text-[12px] font-semibold text-fg">
                A store with contact number <span className="font-mono text-success-fg font-bold">{duplicateAlertInfo.cleanPhone}</span> already exists:
              </div>
              <div className="space-y-1 text-[11px] text-fg-muted pt-1.5 border-t border-border">
                <div>• Store Name: <strong className="text-fg-emphasized font-semibold">{duplicateAlertInfo.existingStore.name}</strong></div>
                <div>• Beat Route: <span className="text-fg">{duplicateAlertInfo.existingStore.beat_name}</span></div>
                <div>• Store Code: <span className="font-mono text-fg">{duplicateAlertInfo.existingStore.code}</span></div>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setDuplicateAlertInfo(null)}
                className={`${THEME_CLASSES.buttonSecondary} w-full`}
              >
                Change Contact Number
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Store Onboard Success Modal */}
      <StoreOnboardSuccessModal
        retailer={onboardedStoreSuccess}
        onClose={() => setOnboardedStoreSuccess(null)}
        actionLabel="Done & Close"
      />
    </div>
  );
};
