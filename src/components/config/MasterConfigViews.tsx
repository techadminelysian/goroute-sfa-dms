import React, { useState, useEffect } from 'react';
import { useAppStore } from '../../data/store';
import { Company, DispatchPoint, User, UserRole, CfsPayoutCycle } from '../../types';
import { validateStoreName, validateGSTIN } from '../../utils/validators';
import { generateSecurePassword, isValidMobileNumber, sanitizeMobileNumber, getPlatformForRole, getSavedSession, isPlatformAdminUser } from '../../utils/authClient';
import {
  resolveDispatchPointSupervisor,
  resolveDefaultIsCentralWarehouse,
  UNMAPPED_DISPATCH_POINT_LABEL,
} from '../../utils/dispatchRouting';
import { generateNextUserCode, resolveDisplayUserCode } from '../../utils/userCode';
import { isCfsMarginRateConfigured } from '../../utils/cfsMarginLedger';
import { CAMappingMatrix } from './CAMappingMatrix';
import { BEAbsenceRemappingTool } from './BEAbsenceRemappingTool';
import { CompanySKUAccessMatrix } from './CompanySKUAccessMatrix';
import {
  Building,
  Warehouse,
  Users,
  Plus,
  Trash2,
  CheckCircle2,
  Shield,
  Database,
  RefreshCw,
  Smartphone,
  Key,
  Lock,
  Copy,
  Check,
  UserPlus,
  AlertCircle,
  AlertTriangle,
  Sparkles,
  Eye,
  EyeOff,
  Info,
  Layers,
  Zap,
  Filter,
  Search,
  MapPin,
  Edit2,
  X,
  Download,
  Upload,
  FileSpreadsheet,
  CheckSquare,
  UserCheck,
  Target,
  Image as ImageIcon,
  Loader2,
  Link2,
  Percent,
  Coins,
  Calendar
} from 'lucide-react';
import { computeSalesRepPerformanceMetrics, getISTMonthStringSafe } from '../../utils/salesRepMetrics';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import { uploadCompanyLogo } from '../../firebase/storageService';
import { CompanyLogo } from '../common/CompanyLogo';

export const MasterConfigViews: React.FC<{ type: 'COMPANIES' | 'DISPATCH' | 'USERS' }> = ({ type }) => {
  const {
    activeTenant,
    activeTenantSettings,
    activeRole,
    currentUser,
    companies,
    dispatchPoints,
    beats,
    users,
    skus,
    orders,
    payments = [],
    salesRepRemittanceLedger = [],
    distributors = [],
    addCompany,
    updateCompany,
    deleteCompany,
    bulkUpsertCompanies,
    addDispatchPoint,
    updateDispatchPoint,
    deleteDispatchPoint,
    addUser,
    updateUser,
    updateBeat,
    assignBeatsToAgent,
    deleteUser,
    adminResetUserPassword
  } = useAppStore();

  const isAdmin = currentUser ? currentUser.role === 'ADMIN' : activeRole === 'ADMIN';
  const isSubAdmin = currentUser ? currentUser.role === 'SUB_ADMIN' : activeRole === 'SUB_ADMIN';
  const isPlatformAdmin = isPlatformAdminUser(currentUser);
  const canManageCompany = isAdmin || isSubAdmin;

  // Company Creation States
  const [compName, setCompName] = useState('');
  const [compCode, setCompCode] = useState('');
  const [compRel, setCompRel] = useState<'CF' | 'SS' | 'TCD'>('CF');
  const [compGstin, setCompGstin] = useState('');
  const [compContact, setCompContact] = useState('');
  const [compPhone, setCompPhone] = useState('');
  const [compEmail, setCompEmail] = useState('');
  const [compDispatchPointId, setCompDispatchPointId] = useState('');
  const [compLogoUrl, setCompLogoUrl] = useState('');
  const [isUploadingAddLogo, setIsUploadingAddLogo] = useState(false);
  const [addLogoUploadError, setAddLogoUploadError] = useState<string | null>(null);
  const [compError, setCompError] = useState<string | null>(null);
  const [compSuccess, setCompSuccess] = useState<string | null>(null);

  // Company Editing Modal States
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [editCompName, setEditCompName] = useState('');
  const [editCompCode, setEditCompCode] = useState('');
  const [editCompRel, setEditCompRel] = useState<'CF' | 'SS' | 'TCD'>('CF');
  const [editCompGstin, setEditCompGstin] = useState('');
  const [editCompContact, setEditCompContact] = useState('');
  const [editCompPhone, setEditCompPhone] = useState('');
  const [editCompEmail, setEditCompEmail] = useState('');
  const [editCompDispatchPointId, setEditCompDispatchPointId] = useState('');
  const [editCompLogoUrl, setEditCompLogoUrl] = useState('');
  const [isUploadingEditLogo, setIsUploadingEditLogo] = useState(false);
  const [editLogoUploadError, setEditLogoUploadError] = useState<string | null>(null);
  const [editCompError, setEditCompError] = useState<string | null>(null);

  // Company Deletion Confirmation Modal State
  const [deletingCompany, setDeletingCompany] = useState<Company | null>(null);

  // Company Bulk Upload States
  const [isCompBulkOpen, setIsCompBulkOpen] = useState(false);
  const [compCsvText, setCompCsvText] = useState('');
  const [parsedPreviewCompanies, setParsedPreviewCompanies] = useState<
    Array<{
      code: string;
      name: string;
      relationship_type: 'CF' | 'SS' | 'TCD';
      gstin: string;
      contact_person?: string;
      phone?: string;
      email?: string;
      logo_url?: string | null;
      isValid: boolean;
      isUpdate: boolean;
      validationMsg: string;
    }>
  >([]);

  const [dpName, setDpName] = useState('');
  const [dpCode, setDpCode] = useState('');
  const [dpIsCentral, setDpIsCentral] = useState(false);
  const [dpIsCentralManual, setDpIsCentralManual] = useState(false);
  const [dpTotalCrates, setDpTotalCrates] = useState<string>('250');
  const [dpAvailableCrates, setDpAvailableCrates] = useState<string>('250');
  const [dpAvailableManual, setDpAvailableManual] = useState(false);
  const [editingCrateDpId, setEditingCrateDpId] = useState<string | null>(null);
  const [editDpTotalCrates, setEditDpTotalCrates] = useState<string>('0');
  const [editDpAvailableCrates, setEditDpAvailableCrates] = useState<string>('0');
  const [deletingDispatchPoint, setDeletingDispatchPoint] = useState<DispatchPoint | null>(null);
  const [dpError, setDpError] = useState<string | null>(null);
  const [dpSuccess, setDpSuccess] = useState<string | null>(null);

  // User Creation States
  const [usrName, setUsrName] = useState('');
  const [usrEmail, setUsrEmail] = useState('');
  const [usrMobile, setUsrMobile] = useState('');
  const [usrRole, setUsrRole] = useState<UserRole>('COMMISSION_AGENT');
  const [usrDispatchPointId, setUsrDispatchPointId] = useState('');
  const [usrBeatId, setUsrBeatId] = useState('');
  const [usrBillingExecutiveId, setUsrBillingExecutiveId] = useState('');
  const [usrMonthlyTarget, setUsrMonthlyTarget] = useState<string>('');
  const [usrCfsMarginRate, setUsrCfsMarginRate] = useState<string>('2.5');
  const [usrCfsPayoutCycle, setUsrCfsPayoutCycle] = useState<CfsPayoutCycle>(
    activeTenantSettings?.default_cfs_payout_cycle || 'WEEKLY'
  );
  const [usrCfsCompanyRates, setUsrCfsCompanyRates] = useState<Record<string, string>>({});
  const [showCreateCompanyRates, setShowCreateCompanyRates] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Sales Rep Monthly Target Edit Modal
  const [editingTargetUser, setEditingTargetUser] = useState<User | null>(null);
  const [editTargetAmountInput, setEditTargetAmountInput] = useState<string>('0');
  const [editTargetMonthInput, setEditTargetMonthInput] = useState<string>(() => getISTMonthStringSafe());

  // CFS Margin & Payout Cycle Edit Modal
  const [editingCfsMarginUser, setEditingCfsMarginUser] = useState<User | null>(null);
  const [editCfsMarginRateInput, setEditCfsMarginRateInput] = useState<string>('0');
  const [editCfsPayoutCycleInput, setEditCfsPayoutCycleInput] = useState<CfsPayoutCycle>('WEEKLY');
  const [editCfsCompanyRatesInput, setEditCfsCompanyRatesInput] = useState<Record<string, string>>({});

  // Success Modal State for showing generated credentials to Admin
  const [createdCredentials, setCreatedCredentials] = useState<{
    user: User;
    rawPassword: string;
    dispatchPointName?: string;
    beatName?: string;
  } | null>(null);
  const [copiedPassword, setCopiedPassword] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);

  // Admin Password Reset Modal State
  const [resetTargetUser, setResetTargetUser] = useState<User | null>(null);
  const [resetMode, setResetMode] = useState<'AUTO' | 'CUSTOM'>('AUTO');
  const [customResetPassword, setCustomResetPassword] = useState('');
  const [showCustomPassword, setShowCustomPassword] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // Reset Success Handover Modal State
  const [resetSuccessData, setResetSuccessData] = useState<{
    user: Partial<User>;
    newPassword: string;
    message: string;
  } | null>(null);
  const [copiedResetPassword, setCopiedResetPassword] = useState(false);
  const [copiedResetHandover, setCopiedResetHandover] = useState(false);

  const [dbStats, setDbStats] = useState<{ total_records?: number; last_seeded_at?: string; users?: number } | null>(null);
  const [isSeedingDb, setIsSeedingDb] = useState(false);
  const [seedSuccessMsg, setSeedSuccessMsg] = useState<string | null>(null);
  const [seedError, setSeedError] = useState<string | null>(null);

  // Sub-tabs in Users & Roles (horizontally aligned): Create User & Roster, CA Mapping Matrix, BE Absence Tool, Field SKU Matrix
  const [userSubTab, setUserSubTab] = useState<'USERS_ROSTER' | 'CA_MATRIX' | 'BE_ABSENCE' | 'FIELD_SKU_MATRIX'>('USERS_ROSTER');
  const [userRosterSearch, setUserRosterSearch] = useState('');
  const [userRosterRoleFilter, setUserRosterRoleFilter] = useState<string>('ALL');

  // User Deletion Modal & Feedback States
  const [userToDelete, setUserToDelete] = useState<User | null>(null);
  const [isDeletingUser, setIsDeletingUser] = useState(false);
  const [deleteUserError, setDeleteUserError] = useState<string | null>(null);
  const [userRosterBanner, setUserRosterBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Commission Agent Beat Assignment Modal State (1 Agent -> Many Beats)
  const [editingAgentBeatsUser, setEditingAgentBeatsUser] = useState<User | null>(null);
  const [selectedBeatIdsForAgent, setSelectedBeatIdsForAgent] = useState<string[]>([]);
  const [beatSearchQuery, setBeatSearchQuery] = useState('');
  const [beatTabFilter, setBeatTabFilter] = useState<'ALL' | 'ASSIGNED' | 'UNASSIGNED'>('ALL');
  const [beatSaveSuccess, setBeatSaveSuccess] = useState<string | null>(null);

  const handleOpenAgentBeatsModal = (user: User) => {
    setEditingAgentBeatsUser(user);
    // Find all beats currently assigned to this user
    const currentlyAssigned = beats
      .filter(
        (b) =>
          b.assigned_agent_id === user.id ||
          (user.assigned_beat_ids && user.assigned_beat_ids.includes(b.id))
      )
      .map((b) => b.id);

    // If none found via assigned_agent_id but user has beat_id, include that
    if (currentlyAssigned.length === 0 && user.beat_id) {
      currentlyAssigned.push(user.beat_id);
    }
    setSelectedBeatIdsForAgent(currentlyAssigned);
    setBeatSearchQuery('');
    setBeatTabFilter('ALL');
    setBeatSaveSuccess(null);
  };

  const handleToggleBeatForAgent = (beatId: string) => {
    setSelectedBeatIdsForAgent((prev) =>
      prev.includes(beatId) ? prev.filter((id) => id !== beatId) : [...prev, beatId]
    );
  };

  const handleSaveAgentBeats = () => {
    if (!editingAgentBeatsUser) return;
    assignBeatsToAgent(editingAgentBeatsUser.id, selectedBeatIdsForAgent);
    setBeatSaveSuccess(`Saved! Assigned ${selectedBeatIdsForAgent.length} beat(s) to ${editingAgentBeatsUser.name}.`);
    setTimeout(() => {
      setEditingAgentBeatsUser(null);
      setBeatSaveSuccess(null);
    }, 1100);
  };

  const effectiveUsrDispatchPointId =
    usrDispatchPointId || (dispatchPoints.length > 0 ? dispatchPoints[0].id : '');

  const fetchDbStats = async () => {
    if (!isPlatformAdmin) return;
    try {
      const token = getSavedSession()?.token || null;
      const res = await fetch('/api/db/stats', {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (res.ok) {
        const data = await res.json();
        if (data.stats) setDbStats(data.stats);
      }
    } catch (e) {
      console.warn('Could not fetch DB stats', e);
    }
  };

  useEffect(() => {
    if (isPlatformAdmin) {
      fetchDbStats();
    } else {
      setDbStats(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlatformAdmin]);

  const handleSeedDatabase = async () => {
    if (!isPlatformAdmin) return;
    setIsSeedingDb(true);
    setSeedSuccessMsg(null);
    try {
      const token = getSavedSession()?.token || null;
      const res = await fetch('/api/db/seed', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ force: true })
      });
      const data = await res.json();
      if (data.success) {
        setSeedSuccessMsg(`Database seeded successfully! (${data.total_records} master records stored in persistent DB)`);
        await fetchDbStats();
      } else {
        setSeedError('Database seeding error: ' + data.error);
      }
    } catch (err: any) {
      setSeedError('Failed to connect to database seeding endpoint: ' + err.message);
    } finally {
      setIsSeedingDb(false);
    }
  };

  const handleAddCompany = (e: React.FormEvent) => {
    e.preventDefault();
    setCompError(null);
    setCompSuccess(null);

    if (!canManageCompany) {
      setCompError('Permission Denied: Only Admin and Sub-Admin accounts are authorized to create or assign Dispatch Points for Principal Companies.');
      return;
    }

    const nameVal = validateStoreName(compName);
    if (!nameVal.isValid) {
      setCompError(`Company Name Error: ${nameVal.error}`);
      return;
    }

    // Mandatory GSTIN validation as per requirement
    const gstinVal = validateGSTIN(compGstin, true);
    if (!gstinVal.isValid) {
      setCompError(`GSTIN Validation Error: ${gstinVal.error}`);
      return;
    }

    // Mandatory Dispatch Point assignment (Requirement 1 & 2)
    const assignedDpId = compDispatchPointId || (dispatchPoints.length > 0 ? dispatchPoints[0].id : '');
    if (!assignedDpId) {
      setCompError('Dispatch Point Error: Every Principal Company must have an associated Dispatch Point. Please select one.');
      return;
    }

    const code = compCode.trim() ? compCode.trim().toUpperCase() : compName.substring(0, 4).toUpperCase();
    if (companies.some((c) => c.name.toLowerCase() === compName.trim().toLowerCase() || c.code === code)) {
      setCompError(`Validation Error: A company with name "${compName}" or code "${code}" already exists.`);
      return;
    }

    const rawLogoInput = compLogoUrl.trim();
    if (
      rawLogoInput &&
      !rawLogoInput.startsWith('data:image/') &&
      !/^https?:\/\/.+/i.test(rawLogoInput)
    ) {
      setCompError('Logo URL must start with http:// or https:// (or upload an image file).');
      return;
    }

    const addedName = nameVal.formatted!;
    const addedGstin = gstinVal.formatted!;
    const linkedDp = dispatchPoints.find((dp) => dp.id === assignedDpId);

    addCompany({
      id: `comp_${Date.now()}`,
      tenant_id: activeTenant.id,
      name: addedName,
      code,
      relationship_type: compRel,
      gstin: addedGstin,
      contact_person: compContact.trim() || 'Manager',
      email: compEmail.trim() || 'sales@company.com',
      phone: compPhone.trim() || '+91 98000 00000',
      dispatch_point_id: assignedDpId,
      dispatch_point_name: linkedDp?.name,
      logo_url: rawLogoInput || null,
    });

    setCompName('');
    setCompCode('');
    setCompGstin('');
    setCompContact('');
    setCompPhone('');
    setCompEmail('');
    setCompLogoUrl('');
    setAddLogoUploadError(null);
    setCompDispatchPointId(dispatchPoints[0]?.id || '');
    setCompSuccess(`Principal Company "${addedName}" successfully created and mapped to Dispatch Point "${linkedDp?.name || assignedDpId}" (GSTIN: ${addedGstin})`);
    setTimeout(() => setCompSuccess(null), 5000);
  };

  const handleAddLogoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAddLogoUploadError(null);
    setIsUploadingAddLogo(true);
    const res = await uploadCompanyLogo(
      file,
      compCode.trim() || compName.trim() || 'company',
      activeTenant.id
    );
    setIsUploadingAddLogo(false);
    if (res.success && res.url) {
      setCompLogoUrl(res.url);
    } else {
      setAddLogoUploadError(res.error || 'Logo upload failed.');
    }
  };

  const handleEditLogoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingCompany) return;
    setEditLogoUploadError(null);
    setIsUploadingEditLogo(true);
    const res = await uploadCompanyLogo(
      file,
      editCompCode.trim() || editCompName.trim() || editingCompany.id,
      activeTenant.id
    );
    setIsUploadingEditLogo(false);
    if (res.success && res.url) {
      setEditCompLogoUrl(res.url);
    } else {
      setEditLogoUploadError(res.error || 'Logo upload failed.');
    }
  };

  const handleStartEditCompany = (company: Company) => {
    if (!canManageCompany) return;
    setEditingCompany(company);
    setEditCompName(company.name);
    setEditCompCode(company.code);
    setEditCompRel(company.relationship_type);
    setEditCompGstin(company.gstin || '');
    setEditCompContact(company.contact_person || '');
    setEditCompPhone(company.phone || '');
    setEditCompEmail(company.email || '');
    setEditCompDispatchPointId(company.dispatch_point_id || (dispatchPoints[0]?.id || ''));
    setEditCompLogoUrl(company.logo_url || '');
    setEditLogoUploadError(null);
    setEditCompError(null);
  };

  const handleSaveEditCompany = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCompany) return;
    if (!canManageCompany) {
      setEditCompError('Permission Denied: Only Admin and Sub-Admin accounts are authorized to modify Principal Companies.');
      return;
    }
    setEditCompError(null);

    const nameVal = validateStoreName(editCompName);
    if (!nameVal.isValid) {
      setEditCompError(`Company Name Error: ${nameVal.error}`);
      return;
    }

    // Mandatory GSTIN validation on edit as well
    const gstinVal = validateGSTIN(editCompGstin, true);
    if (!gstinVal.isValid) {
      setEditCompError(`GSTIN Validation Error: ${gstinVal.error}`);
      return;
    }

    // Mandatory Dispatch Point assignment on edit
    const assignedDpId = editCompDispatchPointId.trim() || (dispatchPoints.length > 0 ? dispatchPoints[0].id : '');
    if (!assignedDpId) {
      setEditCompError('Dispatch Point Error: An associated Dispatch Point is mandatory for every Principal Company.');
      return;
    }

    const code = editCompCode.trim() ? editCompCode.trim().toUpperCase() : editCompName.substring(0, 4).toUpperCase();
    const isDuplicate = companies.some(
      (c) => c.id !== editingCompany.id && (c.name.toLowerCase() === editCompName.trim().toLowerCase() || c.code === code)
    );
    if (isDuplicate) {
      setEditCompError(`A company with name "${editCompName}" or code "${code}" already exists.`);
      return;
    }

    const rawEditLogoInput = editCompLogoUrl.trim();
    if (
      rawEditLogoInput &&
      !rawEditLogoInput.startsWith('data:image/') &&
      !/^https?:\/\/.+/i.test(rawEditLogoInput)
    ) {
      setEditCompError('Logo URL must start with http:// or https:// (or upload an image file).');
      return;
    }

    const updatedName = nameVal.formatted!;
    const updatedGstin = gstinVal.formatted!;
    const linkedDp = dispatchPoints.find((dp) => dp.id === assignedDpId);

    updateCompany(editingCompany.id, {
      name: updatedName,
      code,
      relationship_type: editCompRel,
      gstin: updatedGstin,
      contact_person: editCompContact.trim() || 'Manager',
      email: editCompEmail.trim() || 'sales@company.com',
      phone: editCompPhone.trim() || '+91 98000 00000',
      dispatch_point_id: assignedDpId,
      dispatch_point_name: linkedDp?.name,
      logo_url: rawEditLogoInput || null,
    });

    setEditingCompany(null);
    setCompSuccess(`Principal Company "${updatedName}" updated successfully (Dispatch Point: ${linkedDp?.name || assignedDpId}, GSTIN: ${updatedGstin})`);
    setTimeout(() => setCompSuccess(null), 5000);
  };

  // Delete Principal Company confirmation handler
  const handleConfirmDeleteCompany = () => {
    if (!deletingCompany) return;

    if (!canManageCompany) {
      setCompError('Permission Denied: Only Admin and Sub-Admin accounts are authorized to delete Principal Companies.');
      setDeletingCompany(null);
      return;
    }

    const compName = deletingCompany.name;
    const compCode = deletingCompany.code;

    deleteCompany(deletingCompany.id);
    setDeletingCompany(null);
    setCompSuccess(`Principal Company "${compName}" (${compCode}) has been deleted successfully.`);
    setTimeout(() => setCompSuccess(null), 5000);
  };

  // Download CSV Template for Principal Companies
  const handleDownloadCompanyTemplate = () => {
    const headers = [
      'Company Code',
      'Company Name',
      'Relationship Type',
      'GSTIN',
      'Contact Person',
      'Phone',
      'Email'
    ];

    const sampleRows = [
      ['BRIT', 'Britannia Industries Ltd', 'CF', '07AAACB1234A1Z1', 'Rajesh Sharma', '9810123456', 'orders.delhi@britannia.com'],
      ['AMUL', 'Gujarat Coop Milk Mktg Fed (Amul)', 'SS', '24AAAAG1234A1Z2', 'Vipul Patel', '9824012345', 'dispatch@amul.coop'],
      ['NEST', 'Nestle India Limited', 'CF', '06AAACN1234A1Z3', 'Suresh Verma', '9876543210', 'fmcg.orders@nestle.com'],
      ['PARAS', 'Paras Dairy & FMCG Ltd', 'TCD', '09AAACP1234A1Z4', 'Amit Chaudhary', '9911223344', 'supplies@paras.in']
    ];

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.map((h) => `"${h}"`).join(','), ...sampleRows.map((r) => r.map((c) => `"${c}"`).join(','))].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', 'Principal_Companies_Template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Export Current Principal Companies to CSV
  const handleExportCompaniesCsv = () => {
    if (companies.length === 0) {
      setCompError('No principal companies configured to export.');
      return;
    }

    const headers = [
      'Company Code',
      'Company Name',
      'Relationship Type',
      'GSTIN',
      'Contact Person',
      'Phone',
      'Email',
      'Logo URL'
    ];

    const rows = companies.map((c) => [
      c.code,
      c.name,
      c.relationship_type,
      c.gstin || '',
      c.contact_person || '',
      c.phone || '',
      c.email || '',
      c.logo_url || ''
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.map((h) => `"${h}"`).join(','), ...rows.map((r) => r.map((cell) => `"${String(cell || '').replace(/"/g, '""')}"`).join(','))].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Principal_Companies_Export_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Parse CSV text into preview array for companies
  const handleParseCompCsvContent = (content: string) => {
    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      setParsedPreviewCompanies([]);
      return;
    }

    const parsed: typeof parsedPreviewCompanies = [];
    const seenCodesInCsv = new Set<string>();

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      // Regex parser handling quoted strings with commas
      const cells = line.match(/(".*?"|[^",\t]+)(?=\s*,\s*|\s*$)/g) || line.split(',');
      const cleanCells = cells.map((c) => c.replace(/^"|"$/g, '').trim());

      if (cleanCells.length < 2) continue;

      const rawCode = (cleanCells[0] || '').toUpperCase();
      const rawName = cleanCells[1] || '';
      const rawRel = (cleanCells[2] || 'CF').toUpperCase();
      const rawGstin = (cleanCells[3] || '').toUpperCase();
      const rawContact = cleanCells[4] || '';
      const rawPhone = cleanCells[5] || '';
      const rawEmail = cleanCells[6] || '';
      const rawLogoUrl = cleanCells[7] || '';

      // Normalize relationship
      let rel: 'CF' | 'SS' | 'TCD' = 'CF';
      if (rawRel.includes('SS') || rawRel.includes('SUPER')) rel = 'SS';
      else if (rawRel.includes('TCD') || rawRel.includes('TRANS')) rel = 'TCD';

      // Validation
      let isValid = true;
      let validationMsg = '';

      if (!rawCode) {
        isValid = false;
        validationMsg = 'Company Code is required';
      }

      const nameVal = validateStoreName(rawName);
      if (!nameVal.isValid) {
        isValid = false;
        validationMsg = nameVal.error || 'Invalid Company Name';
      }

      // Mandatory GSTIN validation
      const gstinVal = validateGSTIN(rawGstin, true);
      if (!gstinVal.isValid) {
        isValid = false;
        validationMsg = gstinVal.error || 'Invalid 15-digit GSTIN';
      }

      if (seenCodesInCsv.has(rawCode)) {
        isValid = false;
        validationMsg = `Duplicate code "${rawCode}" in CSV`;
      } else if (rawCode) {
        seenCodesInCsv.add(rawCode);
      }

      const existingComp = companies.find(
        (c) => c.code.toUpperCase() === rawCode || c.name.toLowerCase() === rawName.toLowerCase()
      );

      parsed.push({
        code: rawCode,
        name: nameVal.formatted || rawName,
        relationship_type: rel,
        gstin: gstinVal.formatted || rawGstin,
        contact_person: rawContact || 'Manager',
        phone: rawPhone || '+91 98000 00000',
        email: rawEmail || 'sales@company.com',
        logo_url: rawLogoUrl ? rawLogoUrl : undefined,
        isValid,
        isUpdate: Boolean(existingComp),
        validationMsg
      });
    }

    setParsedPreviewCompanies(parsed);
  };

  const handleCompFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result as string;
      if (text) {
        setCompCsvText(text);
        handleParseCompCsvContent(text);
      }
    };
    reader.readAsText(file);
  };

  const handleCommitCompBulkImport = () => {
    const validRows = parsedPreviewCompanies.filter((r) => r.isValid);
    if (validRows.length === 0) {
      setCompError('No valid company records found to import.');
      return;
    }

    const toCommit: Company[] = validRows.map((r, idx) => {
      const existing = companies.find(
        (c) => c.code.toUpperCase() === r.code.toUpperCase() || c.name.toLowerCase() === r.name.toLowerCase()
      );

      return {
        id: existing ? existing.id : `comp_${Date.now()}_${idx}`,
        tenant_id: activeTenant.id,
        name: r.name,
        code: r.code,
        relationship_type: r.relationship_type,
        gstin: r.gstin,
        contact_person: r.contact_person || 'Manager',
        email: r.email || 'sales@company.com',
        phone: r.phone || '+91 98000 00000',
        dispatch_point_id: existing?.dispatch_point_id || '',
        logo_url: r.logo_url !== undefined ? r.logo_url : (existing?.logo_url ?? null),
      };
    });

    bulkUpsertCompanies(toCommit);
    setIsCompBulkOpen(false);
    setCompCsvText('');
    setParsedPreviewCompanies([]);
    setCompSuccess(`Successfully bulk imported / updated ${validRows.length} principal companies!`);
    setTimeout(() => setCompSuccess(null), 6000);
  };

  const handleAddDispatch = (e: React.FormEvent) => {
    e.preventDefault();
    setDpError(null);
    const nameVal = validateStoreName(dpName);
    if (!nameVal.isValid) {
      setDpError(nameVal.error || 'Please enter a valid Warehouse / Dispatch Point name.');
      return;
    }

    const formattedCode = dpCode.trim().toUpperCase() || `WH-${Math.floor(100 + Math.random() * 900)}`;
    const resolvedHubFlag = dpIsCentralManual
      ? dpIsCentral
      : resolveDefaultIsCentralWarehouse(formattedCode, nameVal.formatted!);
    const parsedTotalCrates = Math.max(0, Math.round(Number(dpTotalCrates) || 0));
    const parsedAvailableCrates = dpAvailableManual
      ? Math.max(0, Math.round(Number(dpAvailableCrates) || 0))
      : parsedTotalCrates;

    addDispatchPoint({
      id: `dp_${Date.now()}`,
      tenant_id: activeTenant.id,
      name: nameVal.formatted!,
      code: formattedCode,
      address: 'Hub Depot Premises',
      supervisor_name: 'No Supervisor',
      phone: '+91 98111 00000',
      is_central_warehouse: resolvedHubFlag,
      total_crates: parsedTotalCrates,
      available_crates: parsedAvailableCrates,
    });

    setDpName('');
    setDpCode('');
    setDpIsCentral(false);
    setDpIsCentralManual(false);
    setDpTotalCrates('250');
    setDpAvailableCrates('250');
    setDpAvailableManual(false);
    setDpSuccess(`Dispatch point "${nameVal.formatted}" added successfully!`);
    setTimeout(() => setDpSuccess(null), 4000);
  };

  // Delete Dispatch Point confirmation handler
  const handleConfirmDeleteDispatchPoint = () => {
    if (!deletingDispatchPoint) return;

    if (!canManageCompany) {
      setDpError('Permission Denied: Only Admin and Sub-Admin accounts are authorized to delete Dispatch Points.');
      setDeletingDispatchPoint(null);
      return;
    }

    if (dispatchPoints.length <= 1) {
      setDpError('Cannot delete: Every tenant must maintain at least one active Dispatch Point configured.');
      setDeletingDispatchPoint(null);
      return;
    }

    const dpNameDeleted = deletingDispatchPoint.name;
    const dpCodeDeleted = deletingDispatchPoint.code;

    deleteDispatchPoint(deletingDispatchPoint.id);
    setDeletingDispatchPoint(null);
    setDpSuccess(`Dispatch Point "${dpNameDeleted}" (${dpCodeDeleted}) has been deleted successfully.`);
    setTimeout(() => setDpSuccess(null), 5000);
  };

  const handleAddUser = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!isAdmin) {
      setFormError('Permission Denied: Only Admin users are authorized to create new user accounts.');
      return;
    }

    // 1. Mandatory Name Validation
    if (!usrName.trim()) {
      setFormError('Full Name is required.');
      return;
    }

    // 2. Mandatory Mobile Number Validation (10-digit Indian standard)
    const cleanMobile = sanitizeMobileNumber(usrMobile);
    if (!cleanMobile || !isValidMobileNumber(cleanMobile)) {
      setFormError('Please enter a valid 10-digit mobile number starting with 6, 7, 8, or 9.');
      return;
    }

    // 3. Optional Email Validation (validated only if provided)
    const trimmedEmail = usrEmail.trim();
    if (trimmedEmail) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(trimmedEmail)) {
        setFormError(`"${trimmedEmail}" is not a valid email address.`);
        return;
      }
      if (users.some((u) => (u.email || '').toLowerCase() === trimmedEmail.toLowerCase())) {
        setFormError(`A user with email "${trimmedEmail}" is already registered.`);
        return;
      }
    }

    // Check duplicate mobile
    if (users.some((u) => sanitizeMobileNumber(u.mobile_number || '') === cleanMobile)) {
      setFormError(`A user with mobile number "+91 ${cleanMobile}" is already registered.`);
      return;
    }

    // 4. Dispatch Point Assignment (Only applicable for DISPATCHER; Commission Agent has NO Dispatch Point association)
    let selectedDpId: string | null = null;
    let selectedDpName: string | undefined = undefined;
    let selectedBeat = usrRole === 'COMMISSION_AGENT' && usrBeatId ? beats.find((b) => b.id === usrBeatId) : null;

    if (usrRole === 'DISPATCHER') {
      if (!effectiveUsrDispatchPointId) {
        setFormError('Please select a Warehouse / Dispatch Point to assign to this Dispatcher.');
        return;
      }
      selectedDpId = effectiveUsrDispatchPointId;
      selectedDpName = dispatchPoints.find((dp) => dp.id === selectedDpId)?.name || UNMAPPED_DISPATCH_POINT_LABEL;
    }

    // 4b. Billing Executive Assignment (For CFS, Sales Executives, and Distributors)
    const isOrderRaiserRole = usrRole === 'COMMISSION_AGENT' || usrRole === 'SALES_EXECUTIVE' || usrRole === 'DISTRIBUTOR';
    const selectedBEId = isOrderRaiserRole ? (usrBillingExecutiveId || (users.find((u) => u.role === 'BILLING')?.id || 'usr_billing_1')) : null;

    // 5. Auto-generate secure password as per current security standards
    const autoGeneratedPassword = generateSecurePassword(14);

    const parsedTarget =
      usrRole === 'SALES_EXECUTIVE' ? Math.max(0, Number(usrMonthlyTarget) || 0) : 0;

    let parsedCfsMarginRate = 0;
    const parsedCompanyMarginRates: Record<string, number> = {};
    if (usrRole === 'COMMISSION_AGENT') {
      const trimmedBaseRate = String(usrCfsMarginRate ?? '').trim();
      const rawRate = trimmedBaseRate === '' ? 0 : Number(trimmedBaseRate);
      if (Number.isNaN(rawRate) || rawRate < 0 || rawRate > 100) {
        setFormError('CFS Margin Rate (%) must be between 0 and 100.');
        return;
      }
      parsedCfsMarginRate = Math.round(rawRate * 100) / 100;
      Object.entries(usrCfsCompanyRates).forEach(([compId, valStr]) => {
        const trimmed = String(valStr || '').trim();
        if (!trimmed) return;
        const n = Number(trimmed);
        if (!Number.isNaN(n) && n >= 0 && n <= 100) {
          parsedCompanyMarginRates[compId] = Math.round(n * 100) / 100;
        }
      });
    }

    const newUser: User = {
      id: `usr_${Date.now()}`,
      user_code: generateNextUserCode(usrRole, users),
      tenant_id: activeTenant.id,
      name: usrName.trim(),
      email: trimmedEmail || '',
      mobile_number: cleanMobile,
      role: usrRole,
      company_scope: [],
      dispatch_point_id: selectedDpId,
      billing_executive_id: selectedBEId,
      beat_id: selectedBeat ? selectedBeat.id : null,
      beat_name: selectedBeat ? selectedBeat.name : null,
      platform: getPlatformForRole(usrRole),
      is_active: true,
      ...(usrRole === 'COMMISSION_AGENT'
        ? {
            credit_gate_enabled: true,
            cfs_margin_rate_percent: parsedCfsMarginRate,
            cfs_payout_cycle: usrCfsPayoutCycle || activeTenantSettings?.default_cfs_payout_cycle || 'WEEKLY',
            ...(Object.keys(parsedCompanyMarginRates).length > 0
              ? { cfs_company_margin_rates: parsedCompanyMarginRates }
              : {}),
          }
        : {}),
      ...(usrRole === 'SALES_EXECUTIVE'
        ? {
            credit_gate_enabled: false,
            monthly_sales_target: parsedTarget,
            target_month: getISTMonthStringSafe(),
            pending_remittance: 0,
          }
        : {}),
    };

    // Save in store & sync to backend database (also syncs Dispatch Point supervisor if role is DISPATCHER)
    const createResult = addUser(newUser, autoGeneratedPassword);
    if (!createResult.success) {
      setFormError(createResult.error || 'Permission Denied: Only Admin users are authorized to create new user accounts.');
      return;
    }

    // If a beat was selected for Commission Agent, assign beat to this new agent
    if (selectedBeat) {
      updateBeat(selectedBeat.id, {
        assigned_agent_id: newUser.id,
        assigned_agent_name: newUser.name,
      });
    }

    // 6. Show the generated password directly to the Admin in the credentials modal
    setCreatedCredentials({
      user: newUser,
      rawPassword: autoGeneratedPassword,
      dispatchPointName: selectedDpName,
      beatName: selectedBeat ? `${selectedBeat.name} (${selectedBeat.code})` : undefined,
    });

    // Reset form fields
    setUsrName('');
    setUsrEmail('');
    setUsrMobile('');
    setUsrRole('COMMISSION_AGENT');
    setUsrDispatchPointId(dispatchPoints.length > 0 ? dispatchPoints[0].id : '');
    setUsrBeatId('');
    setUsrBillingExecutiveId('');
    setUsrMonthlyTarget('');
    setUsrCfsMarginRate('2.5');
    setUsrCfsPayoutCycle(activeTenantSettings?.default_cfs_payout_cycle || 'WEEKLY');
    setUsrCfsCompanyRates({});
    setShowCreateCompanyRates(false);
    fetchDbStats();
  };

  const handleCopyPassword = () => {
    if (!createdCredentials) return;
    navigator.clipboard.writeText(createdCredentials.rawPassword);
    setCopiedPassword(true);
    setTimeout(() => setCopiedPassword(false), 2000);
  };

  const handleCopyAllCredentials = () => {
    if (!createdCredentials) return;
    const credsText = `Decode FMCG User Credentials\n------------------------\nUser Code: ${resolveDisplayUserCode(createdCredentials.user)}\nName: ${createdCredentials.user.name}\nRole: ${createdCredentials.user.role}\nMobile (Login): +91 ${createdCredentials.user.mobile_number}\nPassword: ${createdCredentials.rawPassword}${createdCredentials.user.email ? `\nEmail: ${createdCredentials.user.email}` : ''}${createdCredentials.dispatchPointName ? `\nDispatch Point: ${createdCredentials.dispatchPointName}` : ''}${createdCredentials.beatName ? `\nAssigned Beat: ${createdCredentials.beatName}` : ''}\nLogin at: ${window.location.origin}`;
    navigator.clipboard.writeText(credsText);
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 2000);
  };

  const handleOpenResetModal = (user: User) => {
    if (user.role === 'ADMIN') {
      setUserRosterBanner({
        type: 'error',
        text: 'Security Policy: Admin account passwords cannot be reset from the web console. They can only be reset by the Dev Team via backend CLI script.',
      });
      return;
    }
    setResetTargetUser(user);
    setResetMode('AUTO');
    setCustomResetPassword('');
    setShowCustomPassword(false);
    setResetError(null);
  };

  const handlePerformReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTargetUser) return;
    setResetError(null);

    let passwordToSend: string | undefined = undefined;
    if (resetMode === 'CUSTOM') {
      if (!customResetPassword) {
        setResetError('Please enter a new password.');
        return;
      }
      if (customResetPassword.length < 8) {
        setResetError('Password must be at least 8 characters long.');
        return;
      }
      if (!/[a-zA-Z]/.test(customResetPassword) || !/[0-9]/.test(customResetPassword)) {
        setResetError('Password must contain both letters and numbers.');
        return;
      }
      passwordToSend = customResetPassword;
    }

    setIsResetting(true);
    try {
      const res = await adminResetUserPassword(resetTargetUser.id, passwordToSend);
      if (res.success && res.new_password) {
        const target = resetTargetUser;
        setResetTargetUser(null);
        setResetSuccessData({
          user: target,
          newPassword: res.new_password,
          message: res.message || `Password for ${target.name} has been reset.`
        });
      } else {
        setResetError(res.error || 'Failed to reset user password.');
      }
    } catch (err: any) {
      setResetError(err.message || 'An unexpected error occurred while resetting password.');
    } finally {
      setIsResetting(false);
    }
  };

  const handleCopyResetPassword = () => {
    if (!resetSuccessData) return;
    navigator.clipboard.writeText(resetSuccessData.newPassword);
    setCopiedResetPassword(true);
    setTimeout(() => setCopiedResetPassword(false), 2000);
  };

  const handleCopyResetHandover = () => {
    if (!resetSuccessData) return;
    const handoverText = `Hello ${resetSuccessData.user.name},\nYour Decode FMCG login password has been reset by the Administrator.\n\nUser Code: ${resolveDisplayUserCode(resetSuccessData.user)}\nLogin Mobile: +91 ${resetSuccessData.user.mobile_number}\nTemporary Password: ${resetSuccessData.newPassword}\nPortal Link: ${window.location.origin}\n\nPlease keep your credentials secure.`;
    navigator.clipboard.writeText(handoverText);
    setCopiedResetHandover(true);
    setTimeout(() => setCopiedResetHandover(false), 2000);
  };

  return (
    <div className="space-y-6">
      {/* Companies Management */}
      {type === 'COMPANIES' && (
        <div className="space-y-4">
          <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 ${THEME_CLASSES.card}`}>
            <div>
              <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <Building size={16} className="text-brand-fg" />
                <span>Principal Companies (<span className="tabular-nums">{companies.length}</span> Configured)</span>
              </h2>
              <p className={THEME_CLASSES.bodyMuted}>
                Principal companies associated with tenant "{activeTenant.name}".
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadCompanyTemplate}
                className={THEME_CLASSES.buttonSecondary}
                title="Download standard CSV template with headers & samples"
              >
                <Download size={13} className="text-brand-fg" />
                <span>Template</span>
              </button>
              <button
                type="button"
                onClick={handleExportCompaniesCsv}
                className={THEME_CLASSES.buttonSecondary}
                title="Export all configured principal companies to CSV"
              >
                <FileSpreadsheet size={13} className="text-success-fg" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCompCsvText('');
                  setParsedPreviewCompanies([]);
                  setIsCompBulkOpen(true);
                }}
                className={THEME_CLASSES.buttonPrimary}
                title="Bulk upload or paste CSV data"
              >
                <Upload size={13} />
                <span>Bulk Upload</span>
              </button>
            </div>
          </div>

          {compError && (
            <div className="p-3 bg-destructive-subtle border border-destructive-border text-destructive-fg rounded-xl text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertCircle size={15} className="shrink-0" />
                <span>{compError}</span>
              </div>
              <button
                type="button"
                onClick={() => setCompError(null)}
                className="p-1 rounded hover:bg-muted text-destructive-fg cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {compSuccess && (
            <div className="p-3 bg-success-subtle border border-success-border text-success-fg rounded-xl text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CheckCircle2 size={16} className="shrink-0" />
                <span className="font-semibold">{compSuccess}</span>
              </div>
              <button
                type="button"
                onClick={() => setCompSuccess(null)}
                className="p-1 rounded hover:bg-muted text-success-fg cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {canManageCompany ? (
            <form onSubmit={handleAddCompany} className={`p-3.5 ${THEME_CLASSES.card} space-y-3 text-xs`}>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
                <input
                  type="text"
                  placeholder="Company Name *"
                  value={compName}
                  onChange={(e) => setCompName(e.target.value)}
                  className={THEME_CLASSES.input}
                  required
                />
                <input
                  type="text"
                  placeholder="Code (e.g. BRIT)"
                  value={compCode}
                  onChange={(e) => setCompCode(e.target.value.toUpperCase())}
                  className={`${THEME_CLASSES.input} uppercase font-mono`}
                />
                <input
                  type="text"
                  placeholder="Mandatory GSTIN * (15 chars)"
                  value={compGstin}
                  onChange={(e) => setCompGstin(e.target.value.toUpperCase().replace(/[\s-]/g, ''))}
                  className={`${THEME_CLASSES.input} font-mono uppercase font-semibold`}
                  maxLength={15}
                  required
                />
                <select
                  value={compRel}
                  onChange={(e) => setCompRel(e.target.value as any)}
                  className={THEME_CLASSES.select}
                >
                  <option value="CF">C&F Relationship</option>
                  <option value="SS">Super Stockist</option>
                  <option value="TCD">Transporter-Distributor</option>
                </select>
                <select
                  value={compDispatchPointId || (dispatchPoints.length > 0 ? dispatchPoints[0].id : '')}
                  onChange={(e) => setCompDispatchPointId(e.target.value)}
                  className={THEME_CLASSES.select}
                  required
                >
                  <option value="">Select Dispatch Point *</option>
                  {dispatchPoints.map((dp) => (
                    <option key={dp.id} value={dp.id}>
                      {dp.name} ({dp.code})
                    </option>
                  ))}
                </select>
                <button type="submit" className={THEME_CLASSES.buttonPrimary}>
                  <Plus size={14} /> Add Company
                </button>
              </div>

              <div className="pt-2.5 border-t border-border flex flex-wrap items-center gap-3">
                <CompanyLogo
                  logoUrl={compLogoUrl}
                  name={compName || 'Company'}
                  code={compCode}
                  size="md"
                />
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                  <label
                    className={`${THEME_CLASSES.buttonSecondary} cursor-pointer ${
                      isUploadingAddLogo ? 'opacity-60 pointer-events-none' : ''
                    }`}
                  >
                    {isUploadingAddLogo ? (
                      <Loader2 size={13} className="animate-spin text-brand-fg" />
                    ) : (
                      <Upload size={13} className="text-brand-fg" />
                    )}
                    <span>{isUploadingAddLogo ? 'Uploading Logo...' : 'Upload Logo'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
                      onChange={handleAddLogoFileUpload}
                      disabled={isUploadingAddLogo}
                      className="sr-only"
                    />
                  </label>

                  <div className="relative flex-1 min-w-[220px]">
                    <Link2 size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none" />
                    <input
                      type="text"
                      placeholder={
                        compLogoUrl.startsWith('data:image/')
                          ? 'Uploaded logo attached — or paste https:// URL to replace'
                          : 'Optional Company Logo URL (https://...) — or upload image'
                      }
                      value={compLogoUrl.startsWith('data:image/') ? '' : compLogoUrl}
                      onChange={(e) => {
                        setCompLogoUrl(e.target.value);
                        if (addLogoUploadError) setAddLogoUploadError(null);
                      }}
                      className={`${THEME_CLASSES.input} w-full pl-8`}
                    />
                  </div>

                  {compLogoUrl.startsWith('data:image/') && (
                    <span className={THEME_CLASSES.badgeSuccess}>
                      <CheckCircle2 size={11} /> Image Ready
                    </span>
                  )}

                  {compLogoUrl && (
                    <button
                      type="button"
                      onClick={() => setCompLogoUrl('')}
                      className={THEME_CLASSES.buttonSecondary}
                      title="Remove company logo"
                    >
                      <X size={13} /> Clear
                    </button>
                  )}
                </div>

                {addLogoUploadError && (
                  <div className="w-full text-[11px] text-destructive-fg bg-destructive-subtle border border-destructive-border px-2.5 py-1.5 rounded-lg flex items-center gap-1.5">
                    <AlertCircle size={13} className="shrink-0" />
                    <span>{addLogoUploadError}</span>
                  </div>
                )}
              </div>
            </form>
          ) : (
            <div className={`p-3 ${THEME_CLASSES.cardMuted} text-fg-muted text-xs flex items-center gap-2`}>
              <Shield size={14} className="text-warning-fg shrink-0" />
              <span>Principal Company creation and Dispatch Point assignment is restricted to Admin and Sub-Admin accounts.</span>
            </div>
          )}

          <div className={`${THEME_CLASSES.tableWrapper} text-xs`}>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className={THEME_CLASSES.tableHeadRow}>
                    <th className="p-3 text-center w-36">Actions</th>
                    <th className="p-3">Company Code</th>
                    <th className="p-3">Principal Company</th>
                    <th className="p-3">Type</th>
                    <th className="p-3">Assigned Dispatch Point</th>
                    <th className="p-3">GSTIN (Mandatory)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-fg">
                  {companies.map((c) => (
                    <tr key={c.id} className={THEME_CLASSES.tableRow}>
                      <td className="p-3 text-center">
                        {canManageCompany ? (
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleStartEditCompany(c)}
                              className={THEME_CLASSES.buttonSecondary}
                              title={`Edit Principal Company ${c.name} & Dispatch Point`}
                            >
                              <Edit2 size={12} />
                              <span>Edit</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setDeletingCompany(c)}
                              className={THEME_CLASSES.buttonDestructiveSubtle}
                              title={`Delete Principal Company ${c.name}`}
                            >
                              <Trash2 size={12} />
                              <span>Delete</span>
                            </button>
                          </div>
                        ) : (
                          <span
                            className={THEME_CLASSES.badgeNeutral}
                            title="Admin or Sub-Admin access required to edit or delete"
                          >
                            <Lock size={10} />
                            <span>Locked</span>
                          </span>
                        )}
                      </td>
                      <td className="p-3 font-mono font-bold">
                        <span className={`${THEME_CLASSES.badgeBrand} font-mono`}>{c.code}</span>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-2.5">
                          <CompanyLogo logoUrl={c.logo_url} name={c.name} code={c.code} size="sm" />
                          <div>
                            <div className="font-semibold text-fg-emphasized">{c.name}</div>
                            {c.logo_url && (
                              <div className="text-[10px] text-success-fg font-medium">Logo Synced</div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="p-3">
                        <span className={`${THEME_CLASSES.badgeNeutral} font-mono`}>
                          {c.relationship_type === 'CF' ? 'C&F' : c.relationship_type === 'SS' ? 'Super Stockist' : 'Transporter-Distributor'}
                        </span>
                      </td>
                      <td className="p-3">
                        {(() => {
                          const dp = dispatchPoints.find((d) => d.id === c.dispatch_point_id);
                          return dp ? (
                            <div className="flex items-center gap-2">
                              <span className="p-1 rounded-md bg-brand-subtle border border-brand-border text-brand-fg shrink-0">
                                <Warehouse size={12} />
                              </span>
                              <div>
                                <div className="font-semibold text-fg-emphasized leading-tight">{dp.name}</div>
                                <div className="text-[10px] text-fg-muted font-mono">{dp.code}</div>
                              </div>
                            </div>
                          ) : (
                            <span className={`${THEME_CLASSES.badgePending} font-mono`}>
                              {UNMAPPED_DISPATCH_POINT_LABEL}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="p-3 font-mono font-bold">
                        {c.gstin ? (
                          <span className={`${THEME_CLASSES.badgeSuccess} font-mono`}>{c.gstin}</span>
                        ) : (
                          <span className={THEME_CLASSES.badgeAlert}>Missing GSTIN</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* EDIT PRINCIPAL COMPANY MODAL */}
      {editingCompany && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-lg w-full p-5 space-y-4`}>
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <Edit2 size={16} className="text-brand-fg" /> Edit Principal Company: {editingCompany.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditingCompany(null)}
                className="text-fg-muted hover:text-fg p-1 rounded-lg hover:bg-muted transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveEditCompany} className="space-y-4 text-xs">
              {editCompError && (
                <div className="p-2.5 rounded-lg bg-destructive-subtle border border-destructive-border text-destructive-fg flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{editCompError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-fg font-semibold block">Company Name *</label>
                  <input
                    type="text"
                    value={editCompName}
                    onChange={(e) => setEditCompName(e.target.value)}
                    className={`w-full ${THEME_CLASSES.input}`}
                    placeholder="e.g. Britannia Industries"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-fg font-semibold block">Company Code *</label>
                  <input
                    type="text"
                    value={editCompCode}
                    onChange={(e) => setEditCompCode(e.target.value.toUpperCase())}
                    className={`w-full ${THEME_CLASSES.input} font-mono uppercase`}
                    placeholder="e.g. BRIT"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-fg font-semibold block">Relationship Type *</label>
                  <select
                    value={editCompRel}
                    onChange={(e) => setEditCompRel(e.target.value as any)}
                    className={`w-full ${THEME_CLASSES.select}`}
                  >
                    <option value="CF">C&F Relationship</option>
                    <option value="SS">Super Stockist</option>
                    <option value="TCD">Transporter-Distributor</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-fg font-semibold flex items-center gap-1">
                    <span>Mandatory GSTIN *</span>
                    <span className="text-[10px] text-warning-fg font-normal">(15 digits)</span>
                  </label>
                  <input
                    type="text"
                    value={editCompGstin}
                    onChange={(e) => setEditCompGstin(e.target.value.toUpperCase().replace(/[\s-]/g, ''))}
                    className={`w-full ${THEME_CLASSES.input} font-mono uppercase font-bold`}
                    placeholder="07AAAAA0000A1Z5"
                    maxLength={15}
                    required
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-fg font-semibold flex items-center gap-1.5">
                  <Warehouse size={13} className="text-brand-fg" />
                  <span>Associated Dispatch Point * (Admin / Sub-Admin Only)</span>
                </label>
                <select
                  value={editCompDispatchPointId}
                  onChange={(e) => setEditCompDispatchPointId(e.target.value)}
                  className={`w-full ${THEME_CLASSES.select} font-medium`}
                  required
                >
                  <option value="">-- Select Dispatch Point --</option>
                  {dispatchPoints.map((dp) => (
                    <option key={dp.id} value={dp.id}>
                      {dp.name} ({dp.code})
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-fg-muted">
                  Every Principal Company must have an assigned Dispatch Point. Only Admin or Sub-Admin can edit this mapping.
                </p>
              </div>

              <div className="p-3 rounded-xl bg-muted border border-border space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-fg font-semibold flex items-center gap-1.5">
                    <ImageIcon size={13} className="text-brand-fg" />
                    <span>Company Logo (Web &amp; Mobile App)</span>
                  </label>
                  {editCompLogoUrl && (
                    <button
                      type="button"
                      onClick={() => setEditCompLogoUrl('')}
                      className="text-[11px] font-semibold text-destructive-fg hover:underline cursor-pointer"
                    >
                      Remove Logo
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <CompanyLogo
                    logoUrl={editCompLogoUrl}
                    name={editCompName || editingCompany.name}
                    code={editCompCode || editingCompany.code}
                    size="lg"
                  />
                  <div className="flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        className={`${THEME_CLASSES.buttonSecondary} cursor-pointer ${
                          isUploadingEditLogo ? 'opacity-60 pointer-events-none' : ''
                        }`}
                      >
                        {isUploadingEditLogo ? (
                          <Loader2 size={13} className="animate-spin text-brand-fg" />
                        ) : (
                          <Upload size={13} className="text-brand-fg" />
                        )}
                        <span>{isUploadingEditLogo ? 'Uploading to Storage...' : 'Upload Image File'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif"
                          onChange={handleEditLogoFileUpload}
                          disabled={isUploadingEditLogo}
                          className="sr-only"
                        />
                      </label>
                      <span className="text-[10px] text-fg-muted">
                        PNG, JPG, WEBP or SVG (max 5 MB)
                      </span>
                      {editCompLogoUrl.startsWith('data:image/') && (
                        <span className={THEME_CLASSES.badgeSuccess}>
                          <CheckCircle2 size={11} /> Image Ready
                        </span>
                      )}
                    </div>

                    <div className="relative">
                      <Link2 size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none" />
                      <input
                        type="text"
                        value={editCompLogoUrl.startsWith('data:image/') ? '' : editCompLogoUrl}
                        onChange={(e) => {
                          setEditCompLogoUrl(e.target.value);
                          if (editLogoUploadError) setEditLogoUploadError(null);
                        }}
                        className={`w-full ${THEME_CLASSES.input} pl-8`}
                        placeholder={
                          editCompLogoUrl.startsWith('data:image/')
                            ? 'Uploaded logo attached — or paste https:// URL to replace'
                            : 'Or paste direct image URL (https://...)'
                        }
                      />
                    </div>
                  </div>
                </div>

                {editLogoUploadError && (
                  <div className="text-[11px] text-destructive-fg bg-destructive-subtle border border-destructive-border px-2.5 py-1.5 rounded-lg flex items-center gap-1.5">
                    <AlertCircle size={13} className="shrink-0" />
                    <span>{editLogoUploadError}</span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-fg font-semibold block">Contact Person</label>
                  <input
                    type="text"
                    value={editCompContact}
                    onChange={(e) => setEditCompContact(e.target.value)}
                    className={`w-full ${THEME_CLASSES.input}`}
                    placeholder="Key Account Mgr"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-fg font-semibold block">Phone Number</label>
                  <input
                    type="text"
                    value={editCompPhone}
                    onChange={(e) => setEditCompPhone(e.target.value)}
                    className={`w-full ${THEME_CLASSES.input}`}
                    placeholder="+91 98000 00000"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-fg font-semibold block">Email Address</label>
                  <input
                    type="email"
                    value={editCompEmail}
                    onChange={(e) => setEditCompEmail(e.target.value)}
                    className={`w-full ${THEME_CLASSES.input}`}
                    placeholder="sales@company.com"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
                <button type="button" onClick={() => setEditingCompany(null)} className={THEME_CLASSES.buttonSecondary}>
                  Cancel
                </button>
                <button type="submit" className={THEME_CLASSES.buttonPrimary} disabled={isUploadingEditLogo}>
                  <CheckCircle2 size={14} /> Save Company Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE PRINCIPAL COMPANY CONFIRMATION MODAL POPUP */}
      {deletingCompany && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} border-destructive-border max-w-md w-full p-6 space-y-4 text-fg`}>
            <div className="flex items-start justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-destructive-subtle text-destructive-fg border border-destructive-border">
                  <AlertTriangle size={22} />
                </div>
                <div>
                  <h3 className={THEME_CLASSES.heading2}>Delete Principal Company?</h3>
                  <p className={THEME_CLASSES.bodyMuted}>Confirmation required to prevent accidental removal</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeletingCompany(null)}
                className="p-1.5 text-fg-muted hover:text-fg hover:bg-muted rounded-lg transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className={`${THEME_CLASSES.cardMuted} p-3.5 space-y-2 text-xs`}>
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-fg-muted">Company Name:</span>
                <div className="flex items-center gap-2">
                  <CompanyLogo
                    logoUrl={deletingCompany.logo_url}
                    name={deletingCompany.name}
                    code={deletingCompany.code}
                    size="sm"
                  />
                  <span className="font-bold text-fg-emphasized text-sm">{deletingCompany.name}</span>
                </div>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-fg-muted">Company Code:</span>
                <span className={`${THEME_CLASSES.badgeBrand} font-mono`}>{deletingCompany.code}</span>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-fg-muted">Relationship Type:</span>
                <span className={`${THEME_CLASSES.badgeNeutral} font-mono`}>
                  {deletingCompany.relationship_type === 'CF' ? 'C&F' : deletingCompany.relationship_type === 'SS' ? 'Super Stockist' : 'Transporter-Distributor'}
                </span>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-fg-muted">Assigned Dispatch Point:</span>
                <span className="font-semibold text-fg-emphasized flex items-center gap-1 text-[11px]">
                  <Warehouse size={12} className="text-brand-fg" />
                  {dispatchPoints.find((dp) => dp.id === deletingCompany.dispatch_point_id)?.name || UNMAPPED_DISPATCH_POINT_LABEL}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-fg-muted">GSTIN:</span>
                <span className="font-mono text-success-fg font-semibold text-xs">
                  {deletingCompany.gstin || 'None'}
                </span>
              </div>
            </div>

            {(() => {
              const linkedSkusCount = (skus || []).filter((s) => s.company_id === deletingCompany.id).length;
              const linkedOrdersCount = (orders || []).filter(
                (o) => o.company_id === deletingCompany.id || (o.company_ids && o.company_ids.includes(deletingCompany.id))
              ).length;

              return (
                <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl space-y-1.5 text-xs text-destructive-fg">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertCircle size={14} className="shrink-0" />
                    <span>Permanent Deletion Warning</span>
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    Deleting this company will permanently remove it from your principal company registry.
                    {linkedSkusCount > 0 && ` Note: ${linkedSkusCount} SKU(s) in catalog currently belong to this manufacturer.`}
                    {linkedOrdersCount > 0 && ` ${linkedOrdersCount} order(s) currently reference this company.`}
                  </p>
                </div>
              );
            })()}

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
              <button type="button" onClick={() => setDeletingCompany(null)} className={THEME_CLASSES.buttonSecondary}>
                Cancel
              </button>
              <button type="button" onClick={handleConfirmDeleteCompany} className={THEME_CLASSES.buttonDestructiveSolid}>
                <Trash2 size={14} />
                <span>Yes, Delete Company</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BULK UPLOAD PRINCIPAL COMPANIES MODAL */}
      {isCompBulkOpen && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-4xl w-full p-5 space-y-4 max-h-[90vh] flex flex-col`}>
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-brand-subtle border border-brand-border flex items-center justify-center text-brand-fg">
                  <Upload size={16} />
                </div>
                <div>
                  <h3 className={THEME_CLASSES.heading3}>Bulk Import Principal Companies</h3>
                  <p className={THEME_CLASSES.bodyMuted}>
                    Upload a CSV file or paste raw table data to register or update manufacturing partners.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCompBulkOpen(false)}
                className="text-fg-muted hover:text-fg p-1 rounded-lg hover:bg-muted transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto flex-1 pr-1">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className={`p-4 ${THEME_CLASSES.cardMuted} flex flex-col justify-center space-y-2`}>
                  <div className="flex items-center gap-2 text-xs font-semibold text-fg-emphasized">
                    <FileSpreadsheet size={15} className="text-brand-fg" />
                    <span>Select CSV File from Computer:</span>
                  </div>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleCompFileUpload}
                    className="mt-1 text-xs text-fg-muted file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-brand-solid file:text-white hover:file:bg-brand-solid-hover cursor-pointer"
                  />
                  <span className="text-[11px] text-fg-subtle">Supports standard comma-delimited (.csv) files.</span>
                </div>

                <div className={`p-4 ${THEME_CLASSES.cardMuted} space-y-2 text-xs flex flex-col justify-between`}>
                  <div>
                    <span className="font-bold text-fg-emphasized block mb-1">Expected CSV Format (Mandatory GSTIN):</span>
                    <code className="block bg-surface border border-border p-2 rounded text-[10px] text-brand-fg font-mono overflow-x-auto whitespace-nowrap">
                      Company Code, Company Name, Relationship Type, GSTIN, Contact Person, Phone, Email
                    </code>
                  </div>
                  <div className="pt-2 flex items-center gap-2">
                    <button type="button" onClick={handleDownloadCompanyTemplate} className={THEME_CLASSES.buttonSecondary}>
                      <Download size={13} /> Download Sample Template
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-fg flex items-center justify-between">
                  <span>Or Paste CSV Raw Data Below:</span>
                  {compCsvText && (
                    <button
                      type="button"
                      onClick={() => {
                        setCompCsvText('');
                        setParsedPreviewCompanies([]);
                      }}
                      className="text-[11px] text-destructive-fg hover:underline cursor-pointer"
                    >
                      Clear Data
                    </button>
                  )}
                </label>
                <textarea
                  rows={4}
                  placeholder={`Company Code,Company Name,Relationship Type,GSTIN,Contact Person,Phone,Email\nBRIT,Britannia Industries Ltd,CF,07AAACB1234A1Z1,Rajesh Sharma,9810123456,orders.delhi@britannia.com\nAMUL,Gujarat Coop Milk Mktg Fed,SS,24AAAAG1234A1Z2,Vipul Patel,9824012345,dispatch@amul.coop`}
                  value={compCsvText}
                  onChange={(e) => {
                    setCompCsvText(e.target.value);
                    handleParseCompCsvContent(e.target.value);
                  }}
                  className={`w-full ${THEME_CLASSES.input} font-mono`}
                />
              </div>

              {parsedPreviewCompanies.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-fg-emphasized flex items-center gap-1.5">
                      <CheckSquare size={14} className="text-success-fg" /> Validation Preview (<span className="tabular-nums">{parsedPreviewCompanies.filter((r) => r.isValid).length}</span> Valid of <span className="tabular-nums">{parsedPreviewCompanies.length}</span> Rows)
                    </span>
                    <div className="flex items-center gap-3 text-[11px] tabular-nums">
                      <span className="text-success-fg font-semibold">
                        {parsedPreviewCompanies.filter((r) => r.isValid && !r.isUpdate).length} New
                      </span>
                      <span className="text-warning-fg font-semibold">
                        {parsedPreviewCompanies.filter((r) => r.isValid && r.isUpdate).length} Updates
                      </span>
                      {parsedPreviewCompanies.filter((r) => !r.isValid).length > 0 && (
                        <span className="text-destructive-fg font-bold">
                          {parsedPreviewCompanies.filter((r) => !r.isValid).length} Errors
                        </span>
                      )}
                    </div>
                  </div>

                  <div className={`max-h-56 overflow-y-auto ${THEME_CLASSES.tableWrapper} text-[11px]`}>
                    <table className="w-full text-left">
                      <thead className={`${THEME_CLASSES.tableHeadRow} sticky top-0`}>
                        <tr>
                          <th className="p-2">Code</th>
                          <th className="p-2">Company Name</th>
                          <th className="p-2">Relationship</th>
                          <th className="p-2">Mandatory GSTIN</th>
                          <th className="p-2">Contact</th>
                          <th className="p-2 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border text-fg font-mono">
                        {parsedPreviewCompanies.map((r, idx) => (
                          <tr key={idx} className={r.isValid ? THEME_CLASSES.tableRow : 'bg-destructive-subtle/40'}>
                            <td className="p-2 font-bold text-fg-emphasized">{r.code}</td>
                            <td className="p-2 font-sans font-medium">{r.name}</td>
                            <td className="p-2 font-sans">
                              <span className={THEME_CLASSES.badgeNeutral}>
                                {r.relationship_type === 'CF' ? 'C&F' : r.relationship_type === 'SS' ? 'Super Stockist' : 'Transporter'}
                              </span>
                            </td>
                            <td className="p-2 text-success-fg">
                              {r.gstin || <span className="text-destructive-fg italic font-sans">Missing</span>}
                            </td>
                            <td className="p-2 font-sans text-fg-muted">
                              {r.contact_person || '—'} {r.phone ? `(${r.phone})` : ''}
                            </td>
                            <td className="p-2 text-center font-sans">
                              {r.isValid ? (
                                r.isUpdate ? (
                                  <span className={THEME_CLASSES.badgePending}>Update Existing</span>
                                ) : (
                                  <span className={THEME_CLASSES.badgeSuccess}>Ready (New)</span>
                                )
                              ) : (
                                <span className={THEME_CLASSES.badgeAlert} title={r.validationMsg}>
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
            </div>

            <div className="flex items-center justify-between border-t border-border pt-3">
              <span className="text-xs text-fg-muted">
                {parsedPreviewCompanies.filter((r) => r.isValid).length > 0 && (
                  <span>
                    Ready to commit <strong className="text-fg-emphasized tabular-nums">{parsedPreviewCompanies.filter((r) => r.isValid).length}</strong> companies.
                  </span>
                )}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setIsCompBulkOpen(false)} className={THEME_CLASSES.buttonSecondary}>
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleCommitCompBulkImport}
                  disabled={parsedPreviewCompanies.filter((r) => r.isValid).length === 0}
                  className={THEME_CLASSES.buttonPrimary}
                >
                  <CheckCircle2 size={15} /> Commit Bulk Companies
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Dispatch Points Management */}
      {type === 'DISPATCH' && (
        <div className="space-y-4">
          <div className={`flex flex-col sm:flex-row sm:items-center justify-between p-4 gap-3 ${THEME_CLASSES.card}`}>
            <div>
              <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <Warehouse size={16} className="text-success-fg" />
                <span>Dispatch Points (<span className="tabular-nums">{dispatchPoints.length}</span> Configured)</span>
              </h2>
              <p className={THEME_CLASSES.bodyMuted}>
                Warehouses & depots linked to tenant "{activeTenant.name}".
              </p>
            </div>
            {!canManageCompany && (
              <span className={THEME_CLASSES.badgePending}>
                View Only (Admin / Sub-Admin access required to modify)
              </span>
            )}
          </div>

          {dpSuccess && (
            <div className="p-3 bg-success-subtle border border-success-border rounded-xl text-success-fg text-xs flex items-center gap-2">
              <CheckCircle2 size={15} className="shrink-0" />
              <span>{dpSuccess}</span>
            </div>
          )}

          {dpError && (
            <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl text-destructive-fg text-xs flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" />
              <span>{dpError}</span>
            </div>
          )}

          {canManageCompany && (
            <form onSubmit={handleAddDispatch} className={`p-3 ${THEME_CLASSES.card} grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs items-end`}>
              <div>
                <label className="block text-[10px] font-semibold text-fg-muted mb-1">Warehouse / Depot Name</label>
                <input
                  type="text"
                  placeholder="Warehouse / Depot Name"
                  value={dpName}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setDpName(nextName);
                    if (!dpIsCentralManual) {
                      setDpIsCentral(resolveDefaultIsCentralWarehouse(dpCode, nextName));
                    }
                  }}
                  className={`${THEME_CLASSES.input} w-full`}
                  required
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-fg-muted mb-1">Code</label>
                <input
                  type="text"
                  placeholder="e.g. OFC-01, KNP-02"
                  value={dpCode}
                  onChange={(e) => {
                    const nextCode = e.target.value;
                    setDpCode(nextCode);
                    if (!dpIsCentralManual) {
                      setDpIsCentral(resolveDefaultIsCentralWarehouse(nextCode, dpName));
                    }
                  }}
                  className={`${THEME_CLASSES.input} w-full font-mono uppercase`}
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-fg-muted mb-1">Total Crate Pool</label>
                <input
                  type="number"
                  min={0}
                  value={dpTotalCrates}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setDpTotalCrates(nextVal);
                    if (!dpAvailableManual) {
                      setDpAvailableCrates(nextVal);
                    }
                  }}
                  placeholder="Total crates"
                  className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-fg-muted mb-1">Available at Depot</label>
                <input
                  type="number"
                  min={0}
                  value={dpAvailableCrates}
                  onChange={(e) => {
                    setDpAvailableManual(true);
                    setDpAvailableCrates(e.target.value);
                  }}
                  placeholder="Available crates"
                  className={`${THEME_CLASSES.input} w-full font-mono tabular-nums`}
                />
              </div>
              <label className="flex items-center gap-2 px-3 py-2 rounded-lg bg-muted border border-border cursor-pointer select-none h-[34px]">
                <input
                  type="checkbox"
                  checked={dpIsCentral}
                  onChange={(e) => {
                    setDpIsCentralManual(true);
                    setDpIsCentral(e.target.checked);
                  }}
                  className="rounded border-border text-brand-solid focus:ring-brand-solid"
                />
                <span className="text-fg font-medium truncate">Central Warehouse Hub</span>
              </label>
              <button type="submit" className={`${THEME_CLASSES.buttonSuccess} h-[34px] justify-center`}>
                <Plus size={14} /> Add Dispatch Point
              </button>
            </form>
          )}

          <div className={`${THEME_CLASSES.tableWrapper} text-xs`}>
            <table className="w-full text-left">
              <thead>
                <tr className={THEME_CLASSES.tableHeadRow}>
                  <th className="p-3">Hub Code</th>
                  <th className="p-3">Name</th>
                  <th className="p-3">Hub Topology</th>
                  <th className="p-3">Crate Pool (Avail / Total)</th>
                  <th className="p-3">Supervisor</th>
                  <th className="p-3">Linked Principal Companies</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-fg">
                {dispatchPoints.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-6 text-center text-fg-muted">
                      No Dispatch Points found.
                    </td>
                  </tr>
                ) : (
                  dispatchPoints.map((dp) => {
                    const linkedComps = companies.filter((c) => c.dispatch_point_id === dp.id);
                    const supervisorInfo = resolveDispatchPointSupervisor(dp, users);
                    const isHub = Boolean(dp.is_central_warehouse);
                    const availCrates = Math.max(0, Number(dp.available_crates ?? dp.total_crates ?? 0));
                    const totalCrates = Math.max(0, Number(dp.total_crates ?? dp.available_crates ?? 0));
                    const isEditingCrates = editingCrateDpId === dp.id;
                    return (
                      <tr key={dp.id} className={THEME_CLASSES.tableRow}>
                        <td className="p-3 font-mono font-bold text-fg-emphasized">{dp.code}</td>
                        <td className="p-3 font-semibold text-fg-emphasized">{dp.name}</td>
                        <td className="p-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={isHub ? THEME_CLASSES.badgeSuccess : THEME_CLASSES.badgeNeutral}>
                              {isHub ? 'Central Warehouse (Hub)' : 'Spoke Depot'}
                            </span>
                            {canManageCompany && (
                              <button
                                type="button"
                                onClick={() => {
                                  const nextHub = !isHub;
                                  updateDispatchPoint(dp.id, { is_central_warehouse: nextHub });
                                  setDpSuccess(
                                    `${dp.name} (${dp.code}) updated to ${nextHub ? 'Central Warehouse Hub' : 'Spoke Depot'}.`
                                  );
                                  setTimeout(() => setDpSuccess(null), 3500);
                                }}
                                className="text-[11px] font-semibold text-brand-fg hover:underline cursor-pointer"
                                title="Toggle Central Warehouse Hub role for closing stock transfers"
                              >
                                {isHub ? 'Mark Spoke' : 'Set as Hub'}
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="p-3">
                          {isEditingCrates ? (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <div className="flex flex-col">
                                <span className="text-[9px] text-fg-subtle">Avail</span>
                                <input
                                  type="number"
                                  min={0}
                                  aria-label={`Available crates for ${dp.name}`}
                                  value={editDpAvailableCrates}
                                  onChange={(e) => setEditDpAvailableCrates(e.target.value)}
                                  className={`${THEME_CLASSES.input} w-20 !py-1 !px-1.5 font-mono tabular-nums`}
                                />
                              </div>
                              <div className="flex flex-col">
                                <span className="text-[9px] text-fg-subtle">Total Pool</span>
                                <input
                                  type="number"
                                  min={0}
                                  aria-label={`Total crates for ${dp.name}`}
                                  value={editDpTotalCrates}
                                  onChange={(e) => setEditDpTotalCrates(e.target.value)}
                                  className={`${THEME_CLASSES.input} w-20 !py-1 !px-1.5 font-mono tabular-nums`}
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  const nextAvail = Math.max(0, Math.round(Number(editDpAvailableCrates) || 0));
                                  const nextTotal = Math.max(0, Math.round(Number(editDpTotalCrates) || 0));
                                  updateDispatchPoint(dp.id, {
                                    available_crates: nextAvail,
                                    total_crates: nextTotal,
                                  });
                                  setEditingCrateDpId(null);
                                  setDpSuccess(
                                    `${dp.name} (${dp.code}) crate pool updated to ${nextAvail} available / ${nextTotal} total.`
                                  );
                                  setTimeout(() => setDpSuccess(null), 3500);
                                }}
                                className={`${THEME_CLASSES.buttonSuccess} !px-2 !py-1 !text-[10px] mt-3`}
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCrateDpId(null)}
                                className={`${THEME_CLASSES.buttonSecondary} !px-2 !py-1 !text-[10px] mt-3`}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="font-mono tabular-nums font-bold text-fg-emphasized">
                                <span className="text-brand-fg">{availCrates}</span> / {totalCrates}
                              </span>
                              {canManageCompany && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCrateDpId(dp.id);
                                    setEditDpAvailableCrates(String(availCrates));
                                    setEditDpTotalCrates(String(totalCrates));
                                  }}
                                  className="text-[11px] font-semibold text-brand-fg hover:underline cursor-pointer"
                                >
                                  Edit Crates
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="p-3">
                          {supervisorInfo.supervisorName === 'No Supervisor' ? (
                            <span className="text-fg-subtle italic">No Supervisor</span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-fg font-medium">
                              <UserCheck size={13} className="text-success-fg shrink-0" />
                              <span>{supervisorInfo.supervisorName}</span>
                              {supervisorInfo.isAssignedDispatcher && (
                                <span className={`${THEME_CLASSES.badgeSuccess} font-mono`}>DISPATCHER</span>
                              )}
                            </span>
                          )}
                        </td>
                        <td className="p-3">
                          <span className={linkedComps.length > 0 ? THEME_CLASSES.badgeInfo : THEME_CLASSES.badgeNeutral}>
                            <span className="tabular-nums">{linkedComps.length}</span> {linkedComps.length === 1 ? 'Company' : 'Companies'}
                          </span>
                        </td>
                        <td className="p-3 text-right">
                          {canManageCompany ? (
                            <button
                              type="button"
                              onClick={() => setDeletingDispatchPoint(dp)}
                              className={THEME_CLASSES.buttonDestructiveSubtle}
                              title={`Delete Dispatch Point "${dp.name}"`}
                            >
                              <Trash2 size={13} />
                              <span>Delete</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-fg-subtle italic">View Only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {deletingDispatchPoint && (
            <div className={THEME_CLASSES.modalBackdrop}>
              <div className={`${THEME_CLASSES.modalPanel} border-destructive-border max-w-md w-full p-6 space-y-4 text-fg`}>
                <div className="flex items-start justify-between pb-3 border-b border-border">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-destructive-subtle text-destructive-fg border border-destructive-border">
                      <AlertTriangle size={22} />
                    </div>
                    <div>
                      <h3 className={THEME_CLASSES.heading2}>Delete Dispatch Point?</h3>
                      <p className={THEME_CLASSES.bodyMuted}>Confirmation required to prevent accidental removal</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeletingDispatchPoint(null)}
                    className="p-1.5 text-fg-muted hover:text-fg hover:bg-muted rounded-lg transition-colors cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>

                <div className={`${THEME_CLASSES.cardMuted} p-3.5 space-y-2 text-xs`}>
                  <div className="flex items-center justify-between pb-2 border-b border-border">
                    <span className="text-fg-muted">Hub / Depot Name:</span>
                    <span className="font-bold text-fg-emphasized text-sm">{deletingDispatchPoint.name}</span>
                  </div>
                  <div className="flex items-center justify-between pb-2 border-b border-border">
                    <span className="text-fg-muted">Hub Code:</span>
                    <span className={`${THEME_CLASSES.badgeSuccess} font-mono`}>{deletingDispatchPoint.code}</span>
                  </div>
                  <div className="flex items-center justify-between pb-2 border-b border-border">
                    <span className="text-fg-muted">Supervisor:</span>
                    <span className="text-fg font-medium">
                      {resolveDispatchPointSupervisor(deletingDispatchPoint, users).supervisorName}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-fg-muted">Address / Location:</span>
                    <span className="text-fg font-medium truncate max-w-[200px]" title={deletingDispatchPoint.address}>
                      {deletingDispatchPoint.address || 'Standard Hub Depot'}
                    </span>
                  </div>
                </div>

                {(() => {
                  const linkedCompanies = (companies || []).filter((c) => c.dispatch_point_id === deletingDispatchPoint.id);
                  const linkedUsers = (users || []).filter((u) => u.dispatch_point_id === deletingDispatchPoint.id);
                  const isOnlyDispatchPoint = dispatchPoints.length <= 1;

                  if (isOnlyDispatchPoint) {
                    return (
                      <div className="p-3.5 bg-destructive-subtle border border-destructive-border rounded-xl space-y-1.5 text-xs text-destructive-fg">
                        <div className="font-bold flex items-center gap-1.5">
                          <AlertCircle size={15} className="shrink-0" />
                          <span>Deletion Blocked: Only Active Dispatch Point</span>
                        </div>
                        <p className="text-[11px] leading-relaxed">
                          Every tenant must maintain at least one active Dispatch Point for supply chain operations and Principal Company associations. You cannot delete the only remaining dispatch point.
                        </p>
                      </div>
                    );
                  }

                  return (
                    <div className="p-3.5 bg-destructive-subtle border border-destructive-border rounded-xl space-y-2 text-xs text-destructive-fg">
                      <div className="font-bold flex items-center gap-1.5">
                        <AlertCircle size={15} className="shrink-0" />
                        <span>Permanent Deletion Warning</span>
                      </div>
                      <p className="text-[11px] leading-relaxed">
                        Deleting this dispatch point will permanently remove this warehouse hub from your organization.
                      </p>
                      {(linkedCompanies.length > 0 || linkedUsers.length > 0) && (
                        <div className="pt-1.5 border-t border-destructive-border text-[11px] space-y-1.5 text-warning-fg">
                          {linkedCompanies.length > 0 && (
                            <div className="flex items-start gap-1.5">
                              <Building size={13} className="shrink-0 mt-0.5" />
                              <span>
                                <strong>{linkedCompanies.length}</strong> Principal Company(s) currently mapped to this dispatch point ({linkedCompanies.map((c) => c.name).slice(0, 2).join(', ')}{linkedCompanies.length > 2 ? '...' : ''}).
                              </span>
                            </div>
                          )}
                          {linkedUsers.length > 0 && (
                            <div className="flex items-center gap-1.5">
                              <Users size={13} className="shrink-0" />
                              <span>
                                <strong>{linkedUsers.length}</strong> User account(s) currently stationed at this hub.
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
                  <button type="button" onClick={() => setDeletingDispatchPoint(null)} className={THEME_CLASSES.buttonSecondary}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmDeleteDispatchPoint}
                    disabled={dispatchPoints.length <= 1}
                    className={THEME_CLASSES.buttonDestructiveSolid}
                  >
                    <Trash2 size={14} />
                    <span>Yes, Delete Dispatch Point</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Users Management */}
      {type === 'USERS' && (
        <div className="space-y-4">
          <div className={`flex flex-col sm:flex-row sm:items-center justify-between p-4 gap-3 ${THEME_CLASSES.card}`}>
            <div>
              <h2 className={`${THEME_CLASSES.heading3} flex items-center gap-2`}>
                <Users size={16} className="text-brand-fg" />
                <span>Tenant Users, Mappings & Role Provisioning (<span className="tabular-nums">{users.length}</span> Users)</span>
              </h2>
              <p className={THEME_CLASSES.bodyMuted}>
                Manage accounts, many-to-one CA-to-BE routing, and absence failover within tenant "{activeTenant.name}".
              </p>
            </div>

            {isPlatformAdmin && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSeedDatabase}
                  disabled={isSeedingDb}
                  className={THEME_CLASSES.buttonSecondary}
                >
                  <Database size={13} className={isSeedingDb ? 'animate-spin' : ''} />
                  <span>{isSeedingDb ? 'Seeding Database...' : 'Seed Master Data in DB'}</span>
                </button>
              </div>
            )}
          </div>

          {isPlatformAdmin && seedSuccessMsg && (
            <div className="p-3 bg-success-subtle border border-success-border rounded-xl text-success-fg text-xs flex items-center gap-2">
              <CheckCircle2 size={15} className="shrink-0" />
              <span>{seedSuccessMsg}</span>
            </div>
          )}

          {isPlatformAdmin && seedError && (
            <div className="p-3 bg-destructive-subtle border border-destructive-border rounded-xl text-destructive-fg text-xs flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle size={15} className="shrink-0" />
                <span>{seedError}</span>
              </div>
              <button type="button" onClick={() => setSeedError(null)} className="p-1 rounded hover:bg-muted cursor-pointer">
                <X size={14} />
              </button>
            </div>
          )}

          {isPlatformAdmin && dbStats && (
            <div className={`p-2.5 ${THEME_CLASSES.cardMuted} flex flex-wrap items-center justify-between text-[11px] text-fg-muted gap-2`}>
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1 text-fg">
                  <Database size={12} className="text-brand-fg" />
                  DB Records: <strong className="text-fg-emphasized font-mono tabular-nums">{dbStats.total_records || users.length}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  DB Users: <strong className="text-brand-fg font-mono tabular-nums">{dbStats.users || users.length}</strong>
                </span>
              </div>
              {dbStats.last_seeded_at && (
                <span className="text-fg-subtle tabular-nums">
                  Last Seeded: {new Date(dbStats.last_seeded_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
          )}

          <div className={`flex flex-wrap items-center gap-1.5 p-1.5 ${THEME_CLASSES.cardMuted}`}>
            <button
              type="button"
              onClick={() => setUserSubTab('USERS_ROSTER')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                userSubTab === 'USERS_ROSTER'
                  ? 'bg-brand-solid text-white'
                  : 'text-fg-muted hover:text-fg hover:bg-surface'
              }`}
            >
              <UserPlus size={14} />
              <span>{isAdmin ? 'Create New User & User Accounts' : 'User Accounts'}</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold tabular-nums ${
                  userSubTab === 'USERS_ROSTER'
                    ? 'bg-white/20 text-white'
                    : 'bg-surface text-fg-muted border border-border'
                }`}
              >
                {users.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setUserSubTab('CA_MATRIX')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                userSubTab === 'CA_MATRIX'
                  ? 'bg-brand-solid text-white'
                  : 'text-fg-muted hover:text-fg hover:bg-surface'
              }`}
            >
              <Layers size={14} />
              <span>Raiser to BE Mapping Matrix (CFS · SE · Distributor)</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold tabular-nums ${
                  userSubTab === 'CA_MATRIX'
                    ? 'bg-white/20 text-white'
                    : 'bg-surface text-fg-muted border border-border'
                }`}
              >
                {users.filter((u) => u.role === 'COMMISSION_AGENT' || u.role === 'SALES_EXECUTIVE' || u.role === 'DISTRIBUTOR').length} Raisers
              </span>
            </button>

            <button
              type="button"
              onClick={() => setUserSubTab('BE_ABSENCE')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                userSubTab === 'BE_ABSENCE'
                  ? 'bg-brand-solid text-white'
                  : 'text-fg-muted hover:text-fg hover:bg-surface'
              }`}
            >
              <Zap size={14} />
              <span>BE Absence Quick Re-mapping Tool</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold ${
                  userSubTab === 'BE_ABSENCE'
                    ? 'bg-white/20 text-white'
                    : 'bg-surface text-fg-muted border border-border'
                }`}
              >
                Failover
              </span>
            </button>

            <button
              type="button"
              onClick={() => setUserSubTab('FIELD_SKU_MATRIX')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer ${
                userSubTab === 'FIELD_SKU_MATRIX'
                  ? 'bg-brand-solid text-white'
                  : 'text-fg-muted hover:text-fg hover:bg-surface'
              }`}
            >
              <Shield size={14} />
              <span>Field SKU Access Matrix</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold tabular-nums ${
                  userSubTab === 'FIELD_SKU_MATRIX'
                    ? 'bg-white/20 text-white'
                    : 'bg-surface text-fg-muted border border-border'
                }`}
              >
                {companies.length} Brands
              </span>
            </button>
          </div>

          {userSubTab === 'USERS_ROSTER' && (
            <div className="space-y-4">
              {isAdmin ? (
                <div className={`${THEME_CLASSES.card} p-4 space-y-4`}>
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <div className="flex items-center gap-2.5">
                      <div className="p-1.5 bg-brand-subtle text-brand-fg rounded-lg border border-brand-border">
                        <UserPlus size={16} />
                      </div>
                      <div>
                        <h3 className="text-xs font-bold text-fg-emphasized uppercase tracking-wider flex items-center gap-2">
                          <span>Create New User</span>
                          <span className={THEME_CLASSES.badgeBrand}>Admin Only</span>
                        </h3>
                        <p className="text-[11px] text-fg-muted">
                          Auto-generates a secure password as per security standards and displays credentials upon creation.
                        </p>
                      </div>
                    </div>
                  </div>

                  {formError && (
                    <div className="p-2.5 bg-destructive-subtle border border-destructive-border rounded-xl text-destructive-fg text-xs flex items-center gap-2">
                      <AlertCircle size={14} className="shrink-0" />
                      <span>{formError}</span>
                    </div>
                  )}

                  <form onSubmit={handleAddUser} className="space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-fg mb-1">
                          Full Name <span className="text-destructive-fg">*</span>
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. Ramesh Patil"
                          value={usrName}
                          onChange={(e) => setUsrName(e.target.value)}
                          className={`w-full ${THEME_CLASSES.input}`}
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-fg mb-1">
                          Role <span className="text-destructive-fg">*</span>
                        </label>
                        <select
                          value={usrRole}
                          onChange={(e) => setUsrRole(e.target.value as UserRole)}
                          className={`w-full ${THEME_CLASSES.select}`}
                          required
                        >
                          <option value="COMMISSION_AGENT">Commission Agent</option>
                          <option value="ADMIN">Admin</option>
                          <option value="SUB_ADMIN">Sub-Admin</option>
                          <option value="BILLING">Billing Executive</option>
                          <option value="ORDER_PUNCHER">Order Puncher</option>
                          <option value="DISPATCHER">Dispatcher</option>
                          <option value="ACCOUNTANT">Accountant</option>
                          <option value="DISTRIBUTOR">Distributor</option>
                          <option value="SALES_EXECUTIVE">Sales Executive</option>
                          <option value="DELIVERY_VAN_EXECUTIVE">Delivery Van Executive</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-fg mb-1">
                          Mobile Number <span className="text-destructive-fg">*</span> <span className="text-fg-muted text-[10px] font-normal">(Login ID)</span>
                        </label>
                        <div className="relative">
                          <span className="absolute left-2.5 top-2 text-fg-muted font-mono text-xs">+91</span>
                          <input
                            type="tel"
                            placeholder="9810012345"
                            value={usrMobile}
                            onChange={(e) => setUsrMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                            className={`w-full ${THEME_CLASSES.input} pl-10 font-mono`}
                            maxLength={10}
                            required
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-fg mb-1">
                          Email Address <span className="text-fg-muted text-[10px] font-normal">(Optional)</span>
                        </label>
                        <input
                          type="email"
                          placeholder="user@example.com (optional)"
                          value={usrEmail}
                          onChange={(e) => setUsrEmail(e.target.value)}
                          className={`w-full ${THEME_CLASSES.input}`}
                        />
                      </div>
                    </div>

                    {usrRole === 'DISPATCHER' && (
                      <div className="bg-info-subtle border border-info-border rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                        <div>
                          <label className="text-xs font-semibold text-info-fg mb-1 flex items-center gap-1.5">
                            <Warehouse size={13} />
                            <span>Assigned Warehouse / Depot</span>
                            <span className="text-destructive-fg">*</span>
                          </label>
                          <p className="text-[10px] text-fg-muted">
                            Dispatchers oversee inventory inwarding, gate passes, and outward stock at their designated depot.
                          </p>
                        </div>

                        <div>
                          <select
                            value={effectiveUsrDispatchPointId}
                            onChange={(e) => setUsrDispatchPointId(e.target.value)}
                            className={`w-full ${THEME_CLASSES.select} font-medium`}
                            required
                          >
                            {dispatchPoints.length === 0 ? (
                              <option value="">No dispatch points configured</option>
                            ) : (
                              dispatchPoints.map((dp) => (
                                <option key={dp.id} value={dp.id}>
                                  {dp.name} ({dp.code})
                                </option>
                              ))
                            )}
                          </select>
                        </div>
                      </div>
                    )}

                    {usrRole === 'COMMISSION_AGENT' && (
                      <div className="space-y-3">
                        <div className="bg-warning-subtle border border-warning-border rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                          <div>
                            <label className="text-xs font-semibold text-warning-fg mb-1 flex items-center gap-1.5">
                              <MapPin size={13} />
                              <span>Beat Selection &amp; Territory Assignment</span>
                              <span className="font-normal text-[10px]">(Primary Beat)</span>
                            </label>
                            <p className="text-[10px] text-fg-muted">
                              Assign an FMCG sales beat territory to this Commission Agent for daily retailer visits and field order booking.
                            </p>
                          </div>

                          <div>
                            <select
                              value={usrBeatId}
                              onChange={(e) => setUsrBeatId(e.target.value)}
                              className={`w-full ${THEME_CLASSES.select} font-medium`}
                            >
                              <option value="">-- Select Beat Route (Optional / Assign Later) --</option>
                              {beats.map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.name} ({b.code}) {b.assigned_agent_name ? `· Current: ${b.assigned_agent_name}` : '· [Available]'}
                                </option>
                              ))}
                            </select>
                            {usrBeatId && (
                              (() => {
                                const b = beats.find((item) => item.id === usrBeatId);
                                if (!b) return null;
                                return (
                                  <div className="mt-1.5 flex items-center justify-between text-[10px] text-fg bg-surface px-2.5 py-1 rounded-md border border-border">
                                    <span className="tabular-nums">{b.retailer_ids?.length || 0} Outlets Mapped</span>
                                    {b.assigned_agent_name ? (
                                      <span className="text-warning-fg font-semibold">Reassigns from: {b.assigned_agent_name}</span>
                                    ) : (
                                      <span className="text-success-fg font-semibold">Currently Unassigned</span>
                                    )}
                                  </div>
                                );
                              })()
                            )}
                          </div>
                        </div>

                        <div className="bg-success-subtle border border-success-border rounded-xl p-3 space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                            <div>
                              <label className="text-xs font-semibold text-success-fg mb-1 flex items-center gap-1.5">
                                <Coins size={13} />
                                <span>CFS Margin Rate (%) &amp; Payout Cycle</span>
                              </label>
                              <p className="text-[10px] text-fg-muted">
                                Accrued strictly in the isolated CFS Margin Ledger upon invoice generation and unlocked only when 100% gross invoice payment is verified.
                              </p>
                            </div>

                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[10px] font-semibold text-fg-muted mb-1">Default Margin %</label>
                                <div className="relative">
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    step={0.1}
                                    value={usrCfsMarginRate}
                                    onChange={(e) => setUsrCfsMarginRate(e.target.value)}
                                    className={`w-full ${THEME_CLASSES.input} pr-7 font-mono font-bold tabular-nums`}
                                    placeholder="2.5"
                                  />
                                  <Percent size={12} className="absolute right-2.5 top-2.5 text-fg-muted" />
                                </div>
                              </div>

                              <div>
                                <label className="block text-[10px] font-semibold text-fg-muted mb-1">Payout Cycle</label>
                                <select
                                  value={usrCfsPayoutCycle}
                                  onChange={(e) => setUsrCfsPayoutCycle(e.target.value as CfsPayoutCycle)}
                                  className={`w-full ${THEME_CLASSES.select} font-medium`}
                                >
                                  <option value="WEEKLY">Weekly</option>
                                  <option value="BI_WEEKLY">Bi-Weekly</option>
                                  <option value="MONTHLY">Monthly</option>
                                </select>
                              </div>
                            </div>
                          </div>

                          {companies.length > 0 && (
                            <div className="pt-1 border-t border-success-border/50">
                              <button
                                type="button"
                                onClick={() => setShowCreateCompanyRates((v) => !v)}
                                className="text-[11px] font-semibold text-success-fg hover:underline cursor-pointer"
                              >
                                {showCreateCompanyRates ? 'Hide' : 'Configure'} Optional Per-Company Margin Overrides ({companies.length} Companies)
                              </button>
                              {showCreateCompanyRates && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                                  {companies.map((c) => (
                                    <div key={c.id} className="flex items-center justify-between gap-2 bg-surface px-2.5 py-1.5 rounded-lg border border-border">
                                      <span className="text-[11px] text-fg truncate">{c.name}</span>
                                      <input
                                        type="number"
                                        min={0}
                                        max={100}
                                        step={0.1}
                                        placeholder={usrCfsMarginRate || '0'}
                                        value={usrCfsCompanyRates[c.id] ?? ''}
                                        onChange={(e) =>
                                          setUsrCfsCompanyRates((prev) => ({
                                            ...prev,
                                            [c.id]: e.target.value,
                                          }))
                                        }
                                        className={`w-20 ${THEME_CLASSES.input} py-1 text-right font-mono text-[11px] tabular-nums`}
                                      />
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {(usrRole === 'COMMISSION_AGENT' || usrRole === 'SALES_EXECUTIVE' || usrRole === 'DISTRIBUTOR') && (
                      <div className="bg-brand-subtle border border-brand-border rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                        <div>
                          <label className="text-xs font-semibold text-brand-fg mb-1 flex items-center gap-1.5">
                            <UserCheck size={13} />
                            <span>Mapped Billing Executive (BE)</span>
                            <span className="font-normal text-[10px]">(Mandatory for Order Verification)</span>
                          </label>
                          <p className="text-[10px] text-fg-muted">
                            Orders raised by this {usrRole === 'COMMISSION_AGENT' ? 'Commission Agent' : usrRole === 'SALES_EXECUTIVE' ? 'Sales Executive' : 'Distributor'} will route directly to this Billing Executive's desk for verification and approval.
                          </p>
                        </div>

                        <div>
                          <select
                            value={usrBillingExecutiveId}
                            onChange={(e) => setUsrBillingExecutiveId(e.target.value)}
                            className={`w-full ${THEME_CLASSES.select} font-medium`}
                          >
                            <option value="">-- Select Billing Executive (Auto-Default if blank) --</option>
                            {users.filter((u) => u.role === 'BILLING').map((be) => (
                              <option key={be.id} value={be.id}>
                                {be.name} ({resolveDisplayUserCode(be)})
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}

                    {usrRole === 'SALES_EXECUTIVE' && (
                      <div className="bg-info-subtle border border-info-border rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                        <div>
                          <label className="text-xs font-semibold text-info-fg mb-1 flex items-center gap-1.5">
                            <Target size={13} />
                            <span>Monthly Sales Target (₹)</span>
                            <span className="font-normal text-[10px]">({getISTMonthStringSafe()})</span>
                          </label>
                          <p className="text-[10px] text-fg-muted">
                            Sales Reps have zero credit limit; MTD Target vs. Sales counts Confirmed, Dispatched &amp; Delivered orders only.
                          </p>
                        </div>

                        <div>
                          <input
                            type="number"
                            min={0}
                            step={500}
                            placeholder="e.g. 250000"
                            value={usrMonthlyTarget}
                            onChange={(e) => setUsrMonthlyTarget(e.target.value)}
                            className={`w-full ${THEME_CLASSES.input} font-mono font-bold tabular-nums`}
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                      <div className={`flex items-center gap-2 text-[11px] text-fg-muted ${THEME_CLASSES.cardMuted} px-3 py-2`}>
                        <Lock size={13} className="text-warning-fg shrink-0" />
                        <span>
                          <strong className="text-fg">Auto-Generated Password:</strong> 14-char secure random password with upper, lower, numbers & symbols will be generated and shown upon creation.
                        </span>
                      </div>

                      <button type="submit" className={`${THEME_CLASSES.buttonPrimary} shrink-0 py-2.5 px-5`}>
                        <UserPlus size={14} />
                        <span>Create User & Generate Credentials</span>
                      </button>
                    </div>
                  </form>
                </div>
              ) : (
                <div className={`${THEME_CLASSES.cardMuted} p-4 flex items-center gap-3 text-fg-muted text-xs`}>
                  <Shield size={18} className="text-brand-fg shrink-0" />
                  <div>
                    <span className="font-semibold text-fg-emphasized">User Provisioning Restricted:</span> New user creation and credential issuance are restricted exclusively to Admin accounts. You are viewing the tenant user roster in read-only mode.
                  </div>
                </div>
              )}

              <div className={`${THEME_CLASSES.card} p-3 flex flex-wrap items-center justify-between gap-3 text-xs`}>
                <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[280px]">
                  <div className="relative flex-1 min-w-[180px] max-w-xs">
                    <Search size={14} className="absolute left-2.5 top-2.5 text-fg-subtle" />
                    <input
                      type="text"
                      placeholder="Search user code, name, mobile, email..."
                      value={userRosterSearch}
                      onChange={(e) => setUserRosterSearch(e.target.value)}
                      className={`w-full ${THEME_CLASSES.input} pl-8`}
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-fg-muted text-[11px] font-semibold">Filter Role:</span>
                    <select
                      value={userRosterRoleFilter}
                      onChange={(e) => setUserRosterRoleFilter(e.target.value)}
                      className={THEME_CLASSES.select}
                    >
                      <option value="ALL">All Roles ({users.length})</option>
                      <option value="COMMISSION_AGENT">Commission Agents ({users.filter((u) => u.role === 'COMMISSION_AGENT').length})</option>
                      <option value="SALES_EXECUTIVE">Sales Executives ({users.filter((u) => u.role === 'SALES_EXECUTIVE').length})</option>
                      <option value="DISTRIBUTOR">Distributors ({users.filter((u) => u.role === 'DISTRIBUTOR').length})</option>
                      <option value="BILLING">Billing Executives ({users.filter((u) => u.role === 'BILLING').length})</option>
                      <option value="ADMIN">Administrators ({users.filter((u) => u.role === 'ADMIN').length})</option>
                      <option value="DISPATCHER">Dispatchers ({users.filter((u) => u.role === 'DISPATCHER').length})</option>
                      <option value="ORDER_PUNCHER">Order Punchers ({users.filter((u) => u.role === 'ORDER_PUNCHER').length})</option>
                      <option value="ACCOUNTANT">Accountants ({users.filter((u) => u.role === 'ACCOUNTANT').length})</option>
                    </select>
                  </div>
                </div>

                <div className="text-[11px] text-fg-muted font-medium tabular-nums">
                  {users.length} Active Accounts Configured
                </div>
              </div>

              {userRosterBanner && (
                <div
                  className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                    userRosterBanner.type === 'success'
                      ? 'bg-success-subtle border-success-border text-success-fg'
                      : 'bg-destructive-subtle border-destructive-border text-destructive-fg'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {userRosterBanner.type === 'success' ? (
                      <CheckCircle2 size={15} className="shrink-0" />
                    ) : (
                      <AlertCircle size={15} className="shrink-0" />
                    )}
                    <span className="font-medium">{userRosterBanner.text}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUserRosterBanner(null)}
                    className="p-1 rounded hover:bg-muted cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}

              <div className={`${THEME_CLASSES.tableWrapper} text-xs`}>
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className={THEME_CLASSES.tableHeadRow}>
                        <th className="px-2.5 py-3 min-w-[130px] max-w-[180px]">User Name</th>
                        <th className="px-2.5 py-3 whitespace-nowrap">Mobile (Login)</th>
                        <th className="px-2.5 py-3 min-w-[120px] max-w-[175px]">Email</th>
                        <th className="px-2.5 py-3 min-w-[100px] max-w-[130px]">Role</th>
                        <th className="px-2.5 py-3 min-w-[110px] max-w-[140px]">Mapped BE</th>
                        <th className="px-2.5 py-3 min-w-[135px] max-w-[170px]">Dispatch Point</th>
                        <th className="px-2.5 py-3 min-w-[155px] max-w-[210px]">Assigned Beat / Monthly Target</th>
                        <th className="px-2.5 py-3 text-right whitespace-nowrap">Password &amp; Access</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border text-fg">
                      {users
                        .filter((u) => {
                          const q = userRosterSearch.toLowerCase();
                          const matchesSearch =
                            u.name.toLowerCase().includes(q) ||
                            resolveDisplayUserCode(u, '').toLowerCase().includes(q) ||
                            (u.mobile_number && u.mobile_number.includes(userRosterSearch)) ||
                            (u.email && u.email.toLowerCase().includes(q));
                          const matchesRole =
                            userRosterRoleFilter === 'ALL' || u.role === userRosterRoleFilter;
                          return matchesSearch && matchesRole;
                        })
                        .map((u) => {
                          const linkedDp = dispatchPoints.find((dp) => dp.id === u.dispatch_point_id);
                          const agentAssignedBeats = beats.filter(
                            (b) =>
                              b.assigned_agent_id === u.id ||
                              (u.assigned_beat_ids && u.assigned_beat_ids.includes(b.id)) ||
                              (u.beat_id && b.id === u.beat_id && (!b.assigned_agent_id || b.assigned_agent_id === u.id))
                          );
                          const isUserAdmin = u.role === 'ADMIN';
                          const roleLabel =
                            u.role === 'COMMISSION_AGENT'
                              ? 'COMMISSION AGENT'
                              : u.role.replace(/_/g, ' ');

                          const roleBadgeClass =
                            u.role === 'ADMIN' || u.role === 'SUB_ADMIN' || u.role === 'DISTRIBUTOR'
                              ? THEME_CLASSES.badgeBrand
                              : u.role === 'COMMISSION_AGENT'
                              ? THEME_CLASSES.badgePending
                              : u.role === 'SALES_EXECUTIVE'
                              ? THEME_CLASSES.badgeInfo
                              : u.role === 'DISPATCHER'
                              ? THEME_CLASSES.badgeSuccess
                              : THEME_CLASSES.badgeNeutral;

                          return (
                            <tr key={u.id} className={`${THEME_CLASSES.tableRow} align-top`}>
                              <td className="px-2.5 py-2.5 font-semibold text-fg-emphasized max-w-[180px] whitespace-normal break-words">
                                <div className="flex items-center gap-2 min-w-0">
                                  <div className="w-6 h-6 rounded-md bg-brand-subtle text-brand-fg border border-brand-border flex items-center justify-center font-bold text-[10px] shrink-0">
                                    {u.name.charAt(0)}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="break-words leading-snug">{u.name}</div>
                                    <div className="text-[10px] font-mono font-bold text-brand-fg leading-tight">
                                      {resolveDisplayUserCode(u)}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-2.5 py-2.5 text-success-fg font-mono font-medium whitespace-nowrap tabular-nums">
                                +91 {u.mobile_number || '9810012345'}
                              </td>
                              <td className="px-2.5 py-2.5 text-fg-muted font-mono max-w-[175px] whitespace-normal break-all leading-snug">
                                {u.email || <span className="text-fg-subtle italic">None</span>}
                              </td>
                              <td className="px-2.5 py-2.5 max-w-[130px] whitespace-normal">
                                <span className={`${roleBadgeClass} whitespace-normal break-words`}>{roleLabel}</span>
                              </td>
                              <td className="px-2.5 py-2.5 max-w-[140px] whitespace-normal">
                                {u.role === 'COMMISSION_AGENT' || u.role === 'SALES_EXECUTIVE' || u.role === 'DISTRIBUTOR' ? (
                                  (() => {
                                    const mappedBE = users.find((be) => be.id === u.billing_executive_id);
                                    return mappedBE ? (
                                      <span className={`${THEME_CLASSES.badgeBrand} whitespace-normal break-words max-w-full`}>
                                        <UserCheck size={10} className="shrink-0" />
                                        <span className="break-words">
                                          {mappedBE.name} ({resolveDisplayUserCode(mappedBE)})
                                        </span>
                                      </span>
                                    ) : (
                                      <span className={THEME_CLASSES.badgeAlert}>Unassigned BE</span>
                                    );
                                  })()
                                ) : (
                                  <span className="text-fg-subtle font-mono text-[11px]">N/A</span>
                                )}
                              </td>
                              <td className="px-2.5 py-2.5 max-w-[170px] whitespace-normal">
                                {u.role === 'COMMISSION_AGENT' ? (
                                  <span className="text-fg-subtle font-mono text-[11px] whitespace-normal break-words block">
                                    N/A (Beats Only)
                                  </span>
                                ) : u.role === 'DISPATCHER' && isAdmin ? (
                                  <select
                                    value={u.dispatch_point_id || ''}
                                    onChange={(e) => {
                                      const nextDpId = e.target.value || null;
                                      updateUser(u.id, { dispatch_point_id: nextDpId });
                                      const nextDp = dispatchPoints.find((dp) => dp.id === nextDpId);
                                      setUserRosterBanner({
                                        type: 'success',
                                        text: nextDp
                                          ? `Assigned ${u.name} as supervisor for ${nextDp.name} (${nextDp.code}).`
                                          : `Unassigned warehouse from ${u.name}.`,
                                      });
                                    }}
                                    className={`w-full max-w-[160px] truncate ${THEME_CLASSES.select} py-1 px-2 text-[11px] font-medium cursor-pointer`}
                                    aria-label={`Warehouse assignment for ${u.name}`}
                                  >
                                    <option value="">-- Unassigned --</option>
                                    {dispatchPoints.map((dp) => (
                                      <option key={dp.id} value={dp.id}>
                                        {dp.name} ({dp.code})
                                      </option>
                                    ))}
                                  </select>
                                ) : linkedDp ? (
                                  <span className="text-[11px] text-fg font-medium flex items-start gap-1 whitespace-normal break-words leading-snug">
                                    <Warehouse size={12} className="text-success-fg shrink-0 mt-0.5" />
                                    <span className="break-words">{linkedDp.name}</span>
                                  </span>
                                ) : (
                                  <span className="text-fg-subtle font-mono text-[11px] whitespace-normal break-words block">
                                    All Hubs / N/A
                                  </span>
                                )}
                              </td>
                              <td className="px-2.5 py-2.5 max-w-[210px] whitespace-normal">
                                {u.role === 'COMMISSION_AGENT' ? (
                                  <div className="space-y-1.5">
                                    <div className="flex items-start gap-1.5 flex-wrap">
                                      {agentAssignedBeats.length === 0 ? (
                                        <span className="text-fg-subtle font-mono text-[11px] flex items-center gap-1">
                                          <MapPin size={12} className="shrink-0" />
                                          <span>Unassigned</span>
                                        </span>
                                      ) : (
                                        <div className="flex items-center gap-1 flex-wrap max-w-[165px]">
                                          <span className={THEME_CLASSES.badgePending}>
                                            <MapPin size={10} />
                                            <span className="tabular-nums">{agentAssignedBeats.length}</span> {agentAssignedBeats.length === 1 ? 'Beat' : 'Beats'}
                                          </span>
                                          {agentAssignedBeats.map((b) => (
                                            <span
                                              key={b.id}
                                              className="text-[10px] text-fg bg-muted px-1.5 py-0.5 rounded-md border border-border font-medium whitespace-normal break-words leading-tight"
                                              title={`${b.name} (${b.code})`}
                                            >
                                              {b.name} <span className="text-fg-subtle font-mono text-[9px]">({b.code})</span>
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                      {isAdmin && (
                                        <button
                                          type="button"
                                          onClick={() => handleOpenAgentBeatsModal(u)}
                                          className="p-1.5 text-fg-muted hover:text-warning-fg hover:bg-warning-subtle rounded-md border border-border hover:border-warning-border transition-colors cursor-pointer shrink-0"
                                          title={`Assign or edit beats for ${u.name}`}
                                        >
                                          <Edit2 size={12} />
                                        </button>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-border/60">
                                      {isCfsMarginRateConfigured(u) ||
                                      (u.cfs_company_margin_rates &&
                                        Object.values(u.cfs_company_margin_rates).some(
                                          (r) => r !== undefined && r !== null && !Number.isNaN(Number(r)) && Number(r) >= 0
                                        )) ? (
                                        <span className={THEME_CLASSES.badgeSuccess}>
                                          <Coins size={10} />
                                          <span className="font-mono tabular-nums">
                                            {Number(u.cfs_margin_rate_percent ?? 0).toFixed(2).replace(/\.00$/, '')}%
                                          </span>
                                          <span>• {(u.cfs_payout_cycle || activeTenantSettings?.default_cfs_payout_cycle || 'WEEKLY').replace('_', '-')}</span>
                                        </span>
                                      ) : (
                                        <span
                                          className={THEME_CLASSES.badgePending}
                                          title="CFS margin rate is unconfigured. Configure in Setup > Users (0% is valid)."
                                        >
                                          <AlertTriangle size={10} />
                                          <span>Rate Unconfigured</span>
                                        </span>
                                      )}
                                      {u.cfs_company_margin_rates && Object.keys(u.cfs_company_margin_rates).length > 0 && (
                                        <span className="text-[10px] font-mono text-fg-muted">
                                          +{Object.keys(u.cfs_company_margin_rates).length} co.
                                        </span>
                                      )}
                                      {isAdmin && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingCfsMarginUser(u);
                                            setEditCfsMarginRateInput(String(u.cfs_margin_rate_percent ?? 0));
                                            setEditCfsPayoutCycleInput(
                                              u.cfs_payout_cycle || activeTenantSettings?.default_cfs_payout_cycle || 'WEEKLY'
                                            );
                                            const initialCoRates: Record<string, string> = {};
                                            Object.entries(u.cfs_company_margin_rates || {}).forEach(([cid, r]) => {
                                              initialCoRates[cid] = String(r);
                                            });
                                            setEditCfsCompanyRatesInput(initialCoRates);
                                          }}
                                          className="px-1.5 py-0.5 rounded-md bg-success-subtle hover:bg-success-emph text-success-fg border border-success-border text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                          title={`Edit Margin & Cycle for ${u.name}`}
                                        >
                                          <Edit2 size={10} /> Edit Margin &amp; Cycle
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                ) : u.role === 'SALES_EXECUTIVE' ? (
                                  (() => {
                                    const perf = computeSalesRepPerformanceMetrics({
                                      rep: u,
                                      orders,
                                      payments,
                                      remittanceLedger: salesRepRemittanceLedger,
                                      users,
                                      companies,
                                      dispatchPoints,
                                    });
                                    return (
                                      <div className="space-y-1 min-w-[155px]">
                                        <div className="flex items-center justify-between gap-1.5">
                                          <span className="text-[10px] text-info-fg font-mono font-bold flex items-center gap-1 tabular-nums">
                                            <Target size={11} className="shrink-0" />
                                            ₹{perf.monthlyTarget.toLocaleString('en-IN')}
                                          </span>
                                          {isAdmin && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingTargetUser(u);
                                                setEditTargetAmountInput(String(u.monthly_sales_target || 0));
                                                setEditTargetMonthInput(u.target_month || getISTMonthStringSafe());
                                              }}
                                              className="px-1.5 py-0.5 rounded-md bg-info-subtle hover:bg-info-emph text-info-fg border border-info-border text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                              title={`Set monthly sales target for ${u.name}`}
                                            >
                                              <Edit2 size={10} /> Target
                                            </button>
                                          )}
                                        </div>
                                        <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                                          <div
                                            className={`h-full rounded-full ${
                                              perf.targetAchievementPct >= 100 ? 'bg-success-solid' : 'bg-info-solid'
                                            }`}
                                            style={{ width: `${Math.min(100, perf.targetAchievementPct)}%` }}
                                          />
                                        </div>
                                        <div className="text-[10px] text-fg-muted font-mono flex items-center justify-between tabular-nums">
                                          <span>MTD: ₹{perf.mtdSales.toLocaleString('en-IN')}</span>
                                          <span className="text-info-fg font-bold">{perf.targetAchievementPct}%</span>
                                        </div>
                                      </div>
                                    );
                                  })()
                                ) : (
                                  <span className="text-fg-subtle font-mono text-[11px]">N/A</span>
                                )}
                              </td>
                              <td className="px-2.5 py-2.5 text-right whitespace-nowrap">
                                <div className="flex items-center justify-end gap-1.5 flex-nowrap">
                                  {isUserAdmin ? (
                                    <span
                                      className={`${THEME_CLASSES.badgeNeutral} font-mono select-none shrink-0`}
                                      title="Admin passwords can only be reset by the Dev Team via backend CLI script"
                                    >
                                      <Shield size={12} className="text-brand-fg shrink-0" />
                                      <span>Backend Dev Only</span>
                                    </span>
                                  ) : isAdmin ? (
                                    <>
                                      {u.role === 'BILLING' && (
                                        <button
                                          type="button"
                                          disabled={u.id === currentUser?.id}
                                          onClick={() => {
                                            const nextActive = u.is_active === false;
                                            const res = updateUser(u.id, { is_active: nextActive });
                                            if (res && !res.success) {
                                              setUserRosterBanner({
                                                type: 'error',
                                                text: res.error || 'Failed to update BE status.',
                                              });
                                              return;
                                            }
                                            setUserRosterBanner({
                                              type: 'success',
                                              text: `${u.name} marked ${nextActive ? 'Active' : 'Inactive'}.`,
                                            });
                                          }}
                                          className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer shrink-0 ${
                                            u.is_active === false
                                              ? 'bg-muted border-border text-fg-muted hover:text-fg-emphasized'
                                              : 'bg-success-subtle border-success-border text-success-fg hover:opacity-90'
                                          }`}
                                          title={
                                            u.is_active === false
                                              ? `Activate Billing Executive ${u.name}`
                                              : `Deactivate Billing Executive ${u.name}`
                                          }
                                        >
                                          {u.is_active === false ? 'Inactive' : 'Active'}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => handleOpenResetModal(u)}
                                        className={THEME_CLASSES.buttonSecondary}
                                        title={`Reset password for ${u.name}`}
                                      >
                                        <Key size={12} className="text-warning-fg shrink-0" />
                                        <span>Reset Password</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={u.id === currentUser?.id}
                                        onClick={() => {
                                          if (u.id === currentUser?.id) return;
                                          setDeleteUserError(null);
                                          setUserToDelete(u);
                                        }}
                                        className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                                          u.id === currentUser?.id
                                            ? 'text-fg-subtle opacity-40 cursor-not-allowed'
                                            : 'text-fg-muted hover:text-destructive-fg hover:bg-destructive-subtle cursor-pointer'
                                        }`}
                                        title={
                                          u.id === currentUser?.id
                                            ? 'Cannot delete currently signed-in account'
                                            : `Delete user ${u.name}`
                                        }
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                    </>
                                  ) : (
                                    <span className="text-fg-subtle font-mono text-[11px]">Admin Only</span>
                                  )}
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

          {/* SUB-VIEW 2: CA BE & DP MAPPING MATRIX */}
          {userSubTab === 'CA_MATRIX' && (
            <div className="animate-fadeIn">
              <CAMappingMatrix />
            </div>
          )}

          {/* SUB-VIEW 3: BE ABSENCE QUICK RE-MAPPING TOOL */}
          {userSubTab === 'BE_ABSENCE' && (
            <div className="animate-fadeIn">
              <BEAbsenceRemappingTool />
            </div>
          )}

          {/* SUB-VIEW 4: FIELD SKU ACCESS MATRIX */}
          {userSubTab === 'FIELD_SKU_MATRIX' && (
            <div className="animate-fadeIn">
              <CompanySKUAccessMatrix currentUser={currentUser} />
            </div>
          )}
        </div>
      )}

      {/* ADMIN-DRIVEN PASSWORD RESET MODAL */}
      {resetTargetUser && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-md w-full p-6 space-y-5 text-fg`}>
            <div className="flex items-start justify-between border-b border-border pb-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-warning-subtle text-warning-fg border border-warning-border">
                  <Key size={22} />
                </div>
                <div>
                  <h3 className={THEME_CLASSES.heading2}>Reset Staff Password</h3>
                  <p className={THEME_CLASSES.bodyMuted}>Administrator Credential Override</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setResetTargetUser(null)}
                className="text-fg-muted hover:text-fg p-1 rounded-lg hover:bg-muted transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className={`${THEME_CLASSES.cardMuted} p-3.5 space-y-2 text-xs`}>
              <div className="flex items-center justify-between">
                <span className="text-fg-muted">User Code:</span>
                <span className="font-mono font-bold text-brand-fg">{resolveDisplayUserCode(resetTargetUser)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-fg-muted">Target Staff:</span>
                <span className="font-bold text-fg-emphasized">{resetTargetUser.name}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-fg-muted">Assigned Role:</span>
                <span className={THEME_CLASSES.badgeBrand}>
                  {resetTargetUser.role === 'COMMISSION_AGENT' ? 'COMMISSION AGENT' : resetTargetUser.role}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-fg-muted">Registered Mobile:</span>
                <span className="font-mono text-success-fg font-bold tabular-nums">+91 {resetTargetUser.mobile_number}</span>
              </div>
            </div>

            {resetError && (
              <div className="p-3 bg-destructive-subtle border border-destructive-border text-destructive-fg text-xs rounded-xl flex items-start gap-2">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <span>{resetError}</span>
              </div>
            )}

            <form onSubmit={handlePerformReset} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-fg mb-2">
                  Password Generation Method:
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setResetMode('AUTO')}
                    className={`py-2 px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      resetMode === 'AUTO'
                        ? 'bg-brand-subtle border-brand-border text-brand-fg'
                        : 'bg-surface border-border text-fg-muted hover:text-fg'
                    }`}
                  >
                    <Sparkles size={13} />
                    <span>Auto-Generate (Strong)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setResetMode('CUSTOM')}
                    className={`py-2 px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      resetMode === 'CUSTOM'
                        ? 'bg-brand-subtle border-brand-border text-brand-fg'
                        : 'bg-surface border-border text-fg-muted hover:text-fg'
                    }`}
                  >
                    <Lock size={13} />
                    <span>Custom Password</span>
                  </button>
                </div>
              </div>

              {resetMode === 'AUTO' ? (
                <div className="p-3 bg-warning-subtle border border-warning-border rounded-xl text-xs text-warning-fg leading-relaxed flex items-start gap-2">
                  <Info size={14} className="shrink-0 mt-0.5" />
                  <span>
                    A cryptographically strong 14-character password will be generated and displayed to you immediately upon confirmation.
                  </span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-fg">
                    New Custom Password <span className="text-destructive-fg">*</span>
                  </label>
                  <div className="relative flex items-center">
                    <div className="absolute left-3 text-fg-muted pointer-events-none">
                      <Lock size={15} />
                    </div>
                    <input
                      type={showCustomPassword ? 'text' : 'password'}
                      value={customResetPassword}
                      onChange={(e) => setCustomResetPassword(e.target.value)}
                      placeholder="Min 8 chars (letters & numbers)"
                      className={`w-full ${THEME_CLASSES.input} pl-9 pr-10 py-2.5 font-mono`}
                      required
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => setShowCustomPassword(!showCustomPassword)}
                      className="absolute right-3 text-fg-muted hover:text-fg cursor-pointer"
                    >
                      {showCustomPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  <p className="text-[10px] text-fg-subtle">
                    Must contain minimum 8 characters with letters and numbers.
                  </p>
                </div>
              )}

              <div className={`p-2.5 ${THEME_CLASSES.cardMuted} text-[11px] text-fg-muted flex items-start gap-2`}>
                <Shield size={13} className="text-brand-fg shrink-0 mt-0.5" />
                <span>
                  <strong className="text-fg">Session Revocation:</strong> Resetting this password will immediately terminate all active sessions for this user on all devices.
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <button type="button" onClick={() => setResetTargetUser(null)} className={THEME_CLASSES.buttonSecondary}>
                  Cancel
                </button>

                <button type="submit" disabled={isResetting} className={THEME_CLASSES.buttonPrimary}>
                  {isResetting ? (
                    <>
                      <RefreshCw size={13} className="animate-spin" />
                      <span>Updating Database...</span>
                    </>
                  ) : (
                    <>
                      <Check size={13} />
                      <span>Confirm & Reset Password</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RESET SUCCESS & CREDENTIALS HANDOVER MODAL */}
      {resetSuccessData && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} border-success-border max-w-lg w-full p-6 space-y-5 text-fg`}>
            <div className="flex items-start justify-between border-b border-border pb-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-success-subtle text-success-fg border border-success-border">
                  <CheckCircle2 size={24} />
                </div>
                <div>
                  <h3 className={THEME_CLASSES.heading2}>Password Reset Successfully!</h3>
                  <p className={THEME_CLASSES.bodyMuted}>Handover credentials for {resetSuccessData.user.name}</p>
                </div>
              </div>
            </div>

            <div className={`${THEME_CLASSES.cardMuted} p-4 space-y-2.5 text-xs`}>
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-fg-muted">User Code:</span>
                <span className="font-mono font-bold text-brand-fg text-sm">{resolveDisplayUserCode(resetSuccessData.user)}</span>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-fg-muted">Staff Name:</span>
                <span className="font-bold text-fg-emphasized text-sm">{resetSuccessData.user.name}</span>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-fg-muted">Assigned Role:</span>
                <span className={THEME_CLASSES.badgeBrand}>
                  {resetSuccessData.user.role === 'COMMISSION_AGENT' ? 'COMMISSION AGENT' : resetSuccessData.user.role}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-fg-muted">Login Mobile:</span>
                <span className="font-mono font-bold text-success-fg text-sm tabular-nums">
                  +91 {resetSuccessData.user.mobile_number}
                </span>
              </div>
            </div>

            <div className="bg-success-subtle border border-success-border rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-success-fg">
                  <Lock size={14} />
                  <span>New Password (Active in DB):</span>
                </div>
                <span className={`${THEME_CLASSES.badgeSuccess} font-mono`}>PBKDF2 SHA-512 Hashed</span>
              </div>

              <div className="flex items-center justify-between bg-surface border border-border rounded-lg p-3">
                <span className="font-mono font-bold text-fg-emphasized text-sm tracking-wider select-all">
                  {resetSuccessData.newPassword}
                </span>
                <button type="button" onClick={handleCopyResetPassword} className={THEME_CLASSES.buttonSuccess}>
                  {copiedResetPassword ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedResetPassword ? 'Copied!' : 'Copy Password'}</span>
                </button>
              </div>
            </div>

            <div className="p-3 bg-warning-subtle border border-warning-border rounded-xl text-warning-fg text-xs flex items-start gap-2">
              <Info size={15} className="shrink-0 mt-0.5" />
              <span>
                <strong>Handover Notice:</strong> Please share this password with {resetSuccessData.user.name}. All existing user sessions have been terminated.
              </span>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-border">
              <button type="button" onClick={handleCopyResetHandover} className={`${THEME_CLASSES.buttonSecondary} w-full sm:w-auto`}>
                {copiedResetHandover ? <Check size={14} className="text-success-fg" /> : <Copy size={14} />}
                <span>{copiedResetHandover ? 'Handover Message Copied!' : 'Copy Handover Message (WhatsApp / SMS)'}</span>
              </button>

              <button type="button" onClick={() => setResetSuccessData(null)} className={`${THEME_CLASSES.buttonSuccess} w-full sm:w-auto px-6 py-2`}>
                Done & Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CREDENTIALS SUCCESS MODAL SHOWN JUST AFTER USER CREATION (TO ADMIN) */}
      {createdCredentials && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} max-w-lg w-full p-6 space-y-5 text-fg`}>
            <div className="flex items-start justify-between border-b border-border pb-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-success-subtle text-success-fg border border-success-border">
                  <CheckCircle2 size={24} />
                </div>
                <div>
                  <h3 className={THEME_CLASSES.heading2}>User Created Successfully!</h3>
                  <p className={THEME_CLASSES.bodyMuted}>Auto-generated security credentials for the new account</p>
                </div>
              </div>
            </div>

            <div className={`${THEME_CLASSES.cardMuted} p-4 space-y-2.5 text-xs`}>
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-fg-muted">User Code:</span>
                <span className="font-mono font-bold text-brand-fg text-sm">
                  {resolveDisplayUserCode(createdCredentials.user)}
                </span>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-fg-muted">User Name:</span>
                <span className="font-bold text-fg-emphasized text-sm">{createdCredentials.user.name}</span>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-fg-muted">Assigned Role:</span>
                <span className={THEME_CLASSES.badgeBrand}>
                  {createdCredentials.user.role === 'COMMISSION_AGENT' ? 'Commission Agent' : createdCredentials.user.role}
                </span>
              </div>
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-fg-muted">Mobile Number (Login ID):</span>
                <span className="font-mono font-bold text-success-fg text-sm tabular-nums">
                  +91 {createdCredentials.user.mobile_number}
                </span>
              </div>
              {createdCredentials.user.email ? (
                <div className="flex items-center justify-between pb-2 border-b border-border">
                  <span className="text-fg-muted">Email Address:</span>
                  <span className="font-mono text-fg">{createdCredentials.user.email}</span>
                </div>
              ) : null}
              {createdCredentials.user.role !== 'COMMISSION_AGENT' && createdCredentials.dispatchPointName ? (
                <div className="flex items-center justify-between pb-2 border-b border-border">
                  <span className="text-fg-muted">Dispatch Point:</span>
                  <span className="font-semibold text-fg-emphasized flex items-center gap-1">
                    <Warehouse size={13} className="text-success-fg" />
                    {createdCredentials.dispatchPointName}
                  </span>
                </div>
              ) : null}
              {createdCredentials.beatName ? (
                <div className="flex items-center justify-between pb-2 border-b border-border">
                  <span className="text-fg-muted">Assigned Beat:</span>
                  <span className="font-semibold text-warning-fg flex items-center gap-1">
                    <MapPin size={13} />
                    {createdCredentials.beatName}
                  </span>
                </div>
              ) : null}
              {createdCredentials.user.billing_executive_id ? (
                <div className="flex items-center justify-between">
                  <span className="text-fg-muted">Mapped BE:</span>
                  <span className="font-semibold text-brand-fg flex items-center gap-1">
                    <UserCheck size={13} />
                    {(() => {
                      const mappedBe = users.find((u) => u.id === createdCredentials.user.billing_executive_id);
                      return mappedBe
                        ? `${mappedBe.name} (${resolveDisplayUserCode(mappedBe)})`
                        : 'Assigned Billing Executive';
                    })()}
                  </span>
                </div>
              ) : null}
            </div>

            <div className="bg-brand-subtle border border-brand-border rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-brand-fg">
                  <Lock size={14} />
                  <span>Auto-Generated Password:</span>
                </div>
                <span className={`${THEME_CLASSES.badgeBrand} font-mono`}>Current Security Standard (14-char)</span>
              </div>

              <div className="flex items-center justify-between bg-surface border border-border rounded-lg p-3">
                <span className="font-mono font-bold text-fg-emphasized text-sm tracking-wider select-all">
                  {createdCredentials.rawPassword}
                </span>
                <button type="button" onClick={handleCopyPassword} className={THEME_CLASSES.buttonPrimary}>
                  {copiedPassword ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedPassword ? 'Copied!' : 'Copy Password'}</span>
                </button>
              </div>
            </div>

            <div className="p-3 bg-warning-subtle border border-warning-border rounded-xl text-warning-fg text-xs flex items-start gap-2">
              <Info size={15} className="shrink-0 mt-0.5" />
              <span>
                <strong>Admin Security Notice:</strong> Please share this auto-generated password with the user now. For strict security reasons, this plain-text password is only shown once and cannot be retrieved again after closing.
              </span>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-border">
              <button type="button" onClick={handleCopyAllCredentials} className={`${THEME_CLASSES.buttonSecondary} w-full sm:w-auto`}>
                {copiedAll ? <Check size={14} className="text-success-fg" /> : <Copy size={14} />}
                <span>{copiedAll ? 'Full Credentials Copied!' : 'Copy Full Details (SMS / WhatsApp)'}</span>
              </button>

              <button type="button" onClick={() => setCreatedCredentials(null)} className={`${THEME_CLASSES.buttonPrimary} w-full sm:w-auto px-6 py-2`}>
                Done & Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Commission Agent Beat Assignment Modal (1 Agent -> Many Beats) */}
      {editingAgentBeatsUser && (
        <div className={`${THEME_CLASSES.modalBackdrop} overflow-y-auto`}>
          <div className={`${THEME_CLASSES.modalPanel} p-6 max-w-2xl w-full space-y-4 my-8`}>
            <div className="flex items-start justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-warning-subtle border border-warning-border text-warning-fg flex items-center justify-center shrink-0">
                  <MapPin size={20} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className={THEME_CLASSES.heading2}>Assign & Manage Beats</h3>
                    <span className={THEME_CLASSES.badgePending}>1 Agent : Multi-Beat Coverage</span>
                  </div>
                  <p className={`${THEME_CLASSES.bodyMuted} mt-0.5`}>
                    Commission Agent: <strong className="text-fg-emphasized">{editingAgentBeatsUser.name}</strong> · <span className="tabular-nums">+91 {editingAgentBeatsUser.mobile_number}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingAgentBeatsUser(null)}
                className="p-1.5 text-fg-muted hover:text-fg hover:bg-muted rounded-lg transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3 bg-warning-subtle border border-warning-border rounded-xl text-xs text-warning-fg flex items-start gap-2.5">
              <Info size={16} className="shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Multiple Beat Assignment & Absence Coverage:</p>
                <p className="text-[11px] leading-relaxed text-fg">
                  Admins can assign multiple beats to one commission agent as per business operational needs (such as covering for an absent agent or expanding route territory). Select beats to assign or deselect to remove.
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle" />
                <input
                  type="text"
                  placeholder="Search beat name or code..."
                  value={beatSearchQuery}
                  onChange={(e) => setBeatSearchQuery(e.target.value)}
                  className={`w-full ${THEME_CLASSES.input} pl-9`}
                />
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setBeatTabFilter('ALL')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    beatTabFilter === 'ALL'
                      ? 'bg-brand-solid text-white'
                      : 'bg-surface text-fg-muted hover:text-fg border border-border'
                  }`}
                >
                  All (<span className="tabular-nums">{beats.length}</span>)
                </button>
                <button
                  type="button"
                  onClick={() => setBeatTabFilter('ASSIGNED')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    beatTabFilter === 'ASSIGNED'
                      ? 'bg-brand-solid text-white'
                      : 'bg-surface text-fg-muted hover:text-fg border border-border'
                  }`}
                >
                  Selected (<span className="tabular-nums">{selectedBeatIdsForAgent.length}</span>)
                </button>
                <button
                  type="button"
                  onClick={() => setBeatTabFilter('UNASSIGNED')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    beatTabFilter === 'UNASSIGNED'
                      ? 'bg-brand-solid text-white'
                      : 'bg-surface text-fg-muted hover:text-fg border border-border'
                  }`}
                >
                  Unassigned (<span className="tabular-nums">{beats.filter((b) => !b.assigned_agent_id).length}</span>)
                </button>
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
              {beats
                .filter((beat) => {
                  const matchesSearch =
                    beat.name.toLowerCase().includes(beatSearchQuery.toLowerCase()) ||
                    beat.code.toLowerCase().includes(beatSearchQuery.toLowerCase());
                  if (!matchesSearch) return false;

                  if (beatTabFilter === 'ASSIGNED') {
                    return selectedBeatIdsForAgent.includes(beat.id);
                  }
                  if (beatTabFilter === 'UNASSIGNED') {
                    return !beat.assigned_agent_id;
                  }
                  return true;
                })
                .map((beat) => {
                  const isChecked = selectedBeatIdsForAgent.includes(beat.id);
                  const isAssignedToOther =
                    beat.assigned_agent_id &&
                    beat.assigned_agent_id !== editingAgentBeatsUser.id;
                  const otherAgent = isAssignedToOther
                    ? users.find((u) => u.id === beat.assigned_agent_id)
                    : null;

                  return (
                    <div
                      key={beat.id}
                      onClick={() => handleToggleBeatForAgent(beat.id)}
                      className={`p-3 rounded-xl border transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                        isChecked
                          ? 'bg-brand-subtle border-brand-border'
                          : 'bg-surface border-border hover:bg-muted'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-5 h-5 rounded flex items-center justify-center transition-colors shrink-0 ${
                            isChecked
                              ? 'bg-brand-solid text-white'
                              : 'border border-border-strong bg-surface'
                          }`}
                        >
                          {isChecked && <Check size={14} className="stroke-[3]" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-xs truncate text-fg-emphasized">
                              {beat.name}
                            </span>
                            <span className={`${THEME_CLASSES.badgeNeutral} font-mono`}>{beat.code}</span>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-fg-muted mt-0.5 tabular-nums">
                            <span>{beat.retailer_ids?.length || 0} Outlets Mapped</span>
                            {beat.description && <span>· {beat.description}</span>}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 flex flex-col items-end gap-1">
                        {isChecked ? (
                          <span className={THEME_CLASSES.badgeBrand}>
                            <CheckCircle2 size={10} />
                            Assigned to this Agent
                          </span>
                        ) : isAssignedToOther ? (
                          <span className={THEME_CLASSES.badgeInfo}>
                            Currently: {beat.assigned_agent_name || otherAgent?.name || 'Other Agent'}
                          </span>
                        ) : (
                          <span className={THEME_CLASSES.badgeSuccess}>Available (Unassigned)</span>
                        )}
                        {isAssignedToOther && isChecked && (
                          <span className="text-[9px] text-warning-fg font-medium">
                            Will reassign coverage to this Agent
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>

            {beatSaveSuccess && (
              <div className="p-3 bg-success-subtle border border-success-border rounded-xl text-success-fg text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 size={15} className="shrink-0" />
                <span>{beatSaveSuccess}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-border">
              <div className="text-xs text-fg-muted">
                Selected: <strong className="text-fg-emphasized font-semibold tabular-nums">{selectedBeatIdsForAgent.length} Beats</strong> for {editingAgentBeatsUser.name}
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button type="button" onClick={() => setEditingAgentBeatsUser(null)} className={`${THEME_CLASSES.buttonSecondary} flex-1 sm:flex-initial`}>
                  Cancel
                </button>
                <button type="button" onClick={handleSaveAgentBeats} className={`${THEME_CLASSES.buttonPrimary} flex-1 sm:flex-initial`}>
                  <Check size={14} />
                  <span>Save Beat Assignments</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP USER DELETE CONFIRMATION MODAL */}
      {userToDelete && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} border-destructive-border max-w-md w-full p-5 space-y-4`}>
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className={`${THEME_CLASSES.heading3} flex items-center gap-2 text-destructive-fg`}>
                <AlertTriangle size={18} />
                <span>Confirm User Removal</span>
              </h3>
              <button
                type="button"
                disabled={isDeletingUser}
                onClick={() => {
                  setUserToDelete(null);
                  setDeleteUserError(null);
                }}
                className="text-fg-muted hover:text-fg p-1 rounded-lg hover:bg-muted transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <p className="text-fg leading-relaxed">
                Are you sure you want to permanently remove this user account from both the backend directory and Cloud Firestore?
              </p>

              <div className={`${THEME_CLASSES.cardMuted} p-3.5 space-y-2`}>
                <div className="flex justify-between items-center">
                  <span className="text-fg-muted">User Code:</span>
                  <span className="font-mono font-bold text-brand-fg">{resolveDisplayUserCode(userToDelete)}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-fg-muted">User Name:</span>
                  <span className="font-bold text-fg-emphasized">{userToDelete.name}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-fg-muted">Mobile (Login):</span>
                  <span className="font-mono text-success-fg tabular-nums">+91 {userToDelete.mobile_number || 'N/A'}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-fg-muted">Role:</span>
                  <span className="font-mono text-fg">{userToDelete.role}</span>
                </div>
              </div>

              {deleteUserError && (
                <div className="p-2.5 rounded-lg bg-destructive-subtle border border-destructive-border text-destructive-fg flex items-start gap-2">
                  <AlertCircle size={15} className="shrink-0 mt-0.5" />
                  <span>{deleteUserError}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
              <button
                type="button"
                disabled={isDeletingUser}
                onClick={() => {
                  setUserToDelete(null);
                  setDeleteUserError(null);
                }}
                className={THEME_CLASSES.buttonSecondary}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingUser}
                onClick={async () => {
                  if (!userToDelete) return;
                  setIsDeletingUser(true);
                  setDeleteUserError(null);
                  const result = await deleteUser(userToDelete.id);
                  setIsDeletingUser(false);
                  if (result && result.success === false) {
                    setDeleteUserError(result.error || 'Failed to delete user.');
                    return;
                  }
                  const removedName = userToDelete.name;
                  setUserToDelete(null);
                  setUserRosterBanner({
                    type: 'success',
                    text: `User "${removedName}" has been removed from the database.`,
                  });
                  setTimeout(() => setUserRosterBanner(null), 5000);
                }}
                className={THEME_CLASSES.buttonDestructiveSolid}
              >
                <Trash2 size={14} />
                <span>{isDeletingUser ? 'Removing...' : 'Yes, Remove User'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sales Rep Monthly Target Edit Modal (Admin Only) */}
      {editingTargetUser && isAdmin && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-md p-6 text-fg space-y-4`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <span className="text-[10px] font-mono text-info-fg uppercase font-bold">
                  Sales Executive Monthly Target • {resolveDisplayUserCode(editingTargetUser)}
                </span>
                <h3 className={`${THEME_CLASSES.heading2} flex items-center gap-2`}>
                  <Target size={18} className="text-info-fg" />
                  <span>{editingTargetUser.name}</span>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingTargetUser(null)}
                className="text-fg-muted hover:text-fg p-1 rounded-lg hover:bg-muted cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!editingTargetUser) return;
                const parsed = Math.max(0, Math.round((Number(editTargetAmountInput) || 0) * 100) / 100);
                const updateRes = updateUser(editingTargetUser.id, {
                  monthly_sales_target: parsed,
                  target_month: editTargetMonthInput || getISTMonthStringSafe(),
                });
                if (!updateRes.success) {
                  setUserRosterBanner({
                    type: 'error',
                    text: updateRes.error || 'Only Admin users can edit existing users.',
                  });
                  setEditingTargetUser(null);
                  return;
                }
                setUserRosterBanner({
                  type: 'success',
                  text: `Monthly target for ${editingTargetUser.name} (${editTargetMonthInput || getISTMonthStringSafe()}) updated to ₹${parsed.toLocaleString('en-IN')}.`,
                });
                setEditingTargetUser(null);
                setTimeout(() => setUserRosterBanner(null), 5000);
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block text-[11px] font-semibold text-fg mb-1">
                  Target Month (YYYY-MM)
                </label>
                <input
                  type="month"
                  value={editTargetMonthInput}
                  onChange={(e) => setEditTargetMonthInput(e.target.value)}
                  className={`w-full ${THEME_CLASSES.input} font-mono`}
                  required
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-fg mb-1">
                  Monthly Sales Target (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={editTargetAmountInput}
                  onChange={(e) => setEditTargetAmountInput(e.target.value)}
                  className={`w-full ${THEME_CLASSES.input} font-mono font-bold text-sm tabular-nums`}
                  required
                />
                <p className="text-[10px] text-fg-muted mt-1">
                  Only orders that have reached CONFIRMED, DISPATCHED, or DELIVERED count towards target achievement.
                </p>
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-border">
                <button type="button" onClick={() => setEditingTargetUser(null)} className={THEME_CLASSES.buttonSecondary}>
                  Cancel
                </button>
                <button type="submit" className={THEME_CLASSES.buttonPrimary}>
                  Save Target
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CFS Margin Rate & Payout Cycle Edit Modal (Admin Only) */}
      {editingCfsMarginUser && isAdmin && (
        <div className={THEME_CLASSES.modalBackdrop}>
          <div className={`${THEME_CLASSES.modalPanel} w-full max-w-lg p-6 text-fg space-y-4 max-h-[90vh] overflow-y-auto`}>
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <span className="text-[10px] font-mono text-success-fg uppercase font-bold">
                  CFS Margin Configuration • {resolveDisplayUserCode(editingCfsMarginUser)}
                </span>
                <h3 className={`${THEME_CLASSES.heading2} flex items-center gap-2`}>
                  <Coins size={18} className="text-success-fg" />
                  <span>{editingCfsMarginUser.name}</span>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingCfsMarginUser(null)}
                className="text-fg-muted hover:text-fg p-1 rounded-lg hover:bg-muted cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!editingCfsMarginUser) return;
                const rawInput = String(editCfsMarginRateInput ?? '').trim();
                const numericRate = rawInput === '' ? 0 : Number(rawInput);
                if (Number.isNaN(numericRate) || numericRate < 0 || numericRate > 100) {
                  setUserRosterBanner({
                    type: 'error',
                    text: `Please enter a valid CFS Margin Rate between 0% and 100% for ${editingCfsMarginUser.name}.`,
                  });
                  return;
                }
                const parsedRate = Math.round(numericRate * 100) / 100;
                const nextCompanyRates: Record<string, number> = {};
                Object.entries(editCfsCompanyRatesInput).forEach(([cid, valStr]) => {
                  const trimmed = String(valStr || '').trim();
                  if (!trimmed) return;
                  const n = Number(trimmed);
                  if (!Number.isNaN(n) && n >= 0 && n <= 100) {
                    nextCompanyRates[cid] = Math.round(n * 100) / 100;
                  }
                });
                const updateRes = updateUser(editingCfsMarginUser.id, {
                  cfs_margin_rate_percent: parsedRate,
                  cfs_payout_cycle: editCfsPayoutCycleInput,
                  cfs_company_margin_rates: nextCompanyRates,
                });
                if (!updateRes.success) {
                  setUserRosterBanner({
                    type: 'error',
                    text: updateRes.error || 'Only Admin users can edit existing users.',
                  });
                  setEditingCfsMarginUser(null);
                  return;
                }
                setUserRosterBanner({
                  type: 'success',
                  text: `CFS Margin for ${editingCfsMarginUser.name} updated to ${parsedRate}% (${editCfsPayoutCycleInput.replace('_', '-')} payout cycle).`,
                });
                setEditingCfsMarginUser(null);
                setTimeout(() => setUserRosterBanner(null), 5000);
              }}
              className="space-y-4 text-xs"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-fg mb-1">
                    Master Margin Rate (%)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.1}
                      value={editCfsMarginRateInput}
                      onChange={(e) => setEditCfsMarginRateInput(e.target.value)}
                      className={`w-full ${THEME_CLASSES.input} pr-7 font-mono font-bold text-sm tabular-nums`}
                      required
                    />
                    <Percent size={13} className="absolute right-2.5 top-2.5 text-fg-muted" />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-fg mb-1">
                    Payout Release Cycle
                  </label>
                  <div className="relative">
                    <select
                      value={editCfsPayoutCycleInput}
                      onChange={(e) => setEditCfsPayoutCycleInput(e.target.value as CfsPayoutCycle)}
                      className={`w-full ${THEME_CLASSES.select} font-medium`}
                    >
                      <option value="WEEKLY">Weekly</option>
                      <option value="BI_WEEKLY">Bi-Weekly (15 Days)</option>
                      <option value="MONTHLY">Monthly</option>
                    </select>
                  </div>
                </div>
              </div>

              {companies.length > 0 && (
                <div className="bg-muted border border-border rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-fg-emphasized">
                      Optional Per-Company Margin Overrides (%)
                    </span>
                    <span className="text-[10px] text-fg-muted">Leave blank to use Master {editCfsMarginRateInput || 0}%</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                    {companies.map((c) => (
                      <div key={c.id} className="flex items-center justify-between gap-2 bg-surface px-2.5 py-1.5 rounded-lg border border-border">
                        <span className="text-[11px] text-fg truncate" title={c.name}>{c.name}</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.1}
                          placeholder={editCfsMarginRateInput || '0'}
                          value={editCfsCompanyRatesInput[c.id] ?? ''}
                          onChange={(e) =>
                            setEditCfsCompanyRatesInput((prev) => ({
                              ...prev,
                              [c.id]: e.target.value,
                            }))
                          }
                          className={`w-20 ${THEME_CLASSES.input} py-1 text-right font-mono text-[11px] tabular-nums`}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <p className="text-[10px] text-fg-muted leading-relaxed">
                Changes apply prospectively to newly generated invoices. Customer party ledger receivables remain at 100% gross billed value.
              </p>

              <div className="pt-2 flex justify-end gap-2 border-t border-border">
                <button type="button" onClick={() => setEditingCfsMarginUser(null)} className={THEME_CLASSES.buttonSecondary}>
                  Cancel
                </button>
                <button type="submit" className={THEME_CLASSES.buttonPrimary}>
                  <Calendar size={13} /> Save Margin &amp; Cycle
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
