import React from 'react';
import { useAppStore } from '../../data/store';
import { THEME_CLASSES } from '../../theme/tokens';
import { UserRole } from '../../types';
import { buildPartyCreditRecords, canApproveCreditNoteDiscount } from '../../utils/creditLedger';
import {
  Home,
  ShoppingCart,
  Boxes,
  Receipt,
  AlertTriangle,
  FileCheck2,
  BarChart3,
  Settings,
  CheckCircle2
} from 'lucide-react';

interface SidebarProps {
  activeModule: string;
  setActiveModule: (mod: string) => void;
  onOpenOnboarding: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeModule,
  setActiveModule
}) => {
  const {
    activeTenant,
    activeTenantSettings,
    activeRole = 'ADMIN',
    orders = [],
    claims = [],
    retailers = [],
    distributors = [],
    users = [],
    invoices = [],
    payments = [],
    creditNoteRequests = [],
  } = useAppStore();

  const pendingOrdersCount = (orders || []).filter(
    (o) => o.status === 'PENDING_VERIFICATION' || o.status === 'PUNCHED'
  ).length;
  const pendingDeliveryCount = (orders || []).filter(
    (o) => o.status === 'CONFIRMED' || o.status === 'DISPATCHED'
  ).length;
  const flaggedClaimsCount = (claims || []).filter((c) => c.is_leakage_flagged || c.status === 'RAISED').length;
  const partyCreditRecords = buildPartyCreditRecords({
    retailers,
    distributors,
    users,
    orders,
    invoices,
    payments,
    defaultCreditLimit: activeTenantSettings?.credit_limit_default ?? 50000,
  });
  const overLimitPartiesCount = partyCreditRecords.filter(
    (p) => p.is_credit_blocked || p.fund_shortage > 0 || p.total_liability > p.credit_limit
  ).length;
  const pendingCreditNoteCount = canApproveCreditNoteDiscount(activeRole)
    ? (creditNoteRequests || []).filter((r) => r.status === 'PENDING_ADMIN_APPROVAL').length
    : 0;

  const navItems: {
    id: string;
    label: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
    allowedRoles: UserRole[];
    badge?: string | null;
    badgeTone?: string;
  }[] = [
    {
      id: 'home',
      label: 'Home',
      icon: Home,
      allowedRoles: ['ADMIN', 'SUB_ADMIN', 'BILLING', 'ORDER_PUNCHER', 'ACCOUNTANT', 'DISPATCHER'],
      badge: null,
    },
    {
      id: 'orders',
      label: 'Orders',
      icon: ShoppingCart,
      allowedRoles: ['ADMIN', 'SUB_ADMIN', 'BILLING', 'ORDER_PUNCHER'],
      badge: pendingOrdersCount > 0 ? `${pendingOrdersCount}` : null,
      badgeTone: 'bg-[#1E3A8A]/60 text-[#93C5FD] border-[#3B82F6]/40',
    },
    {
      id: 'inventory',
      label: 'Dispatch & Depot',
      icon: Boxes,
      allowedRoles: ['ADMIN', 'SUB_ADMIN', 'BILLING', 'ORDER_PUNCHER', 'DISPATCHER'],
      badge: pendingDeliveryCount > 0 ? `${pendingDeliveryCount}` : null,
      badgeTone: 'bg-[#064E3B]/60 text-[#6EE7B7] border-[#10B981]/40',
    },
    {
      id: 'billing',
      label: 'Billing',
      icon: Receipt,
      allowedRoles: ['ADMIN', 'SUB_ADMIN', 'BILLING', 'ACCOUNTANT'],
      badge: pendingCreditNoteCount > 0 ? `${pendingCreditNoteCount}` : null,
      badgeTone: 'bg-[#78350F]/60 text-[#FCD34D] border-[#F59E0B]/40',
    },
    {
      id: 'credit',
      label: 'Credit',
      icon: AlertTriangle,
      allowedRoles: ['ADMIN', 'SUB_ADMIN', 'ACCOUNTANT'],
      badge: overLimitPartiesCount > 0 ? `${overLimitPartiesCount}` : null,
      badgeTone: 'bg-[#78350F]/60 text-[#FCD34D] border-[#F59E0B]/40',
    },
    {
      id: 'claims',
      label: 'Claims',
      icon: FileCheck2,
      allowedRoles: ['ADMIN', 'SUB_ADMIN'],
      badge: flaggedClaimsCount > 0 ? `${flaggedClaimsCount}` : null,
      badgeTone: 'bg-[#7F1D1D]/60 text-[#FCA5A5] border-[#EF4444]/40',
    },
    {
      id: 'reports',
      label: 'Reports',
      icon: BarChart3,
      allowedRoles: ['ADMIN', 'SUB_ADMIN', 'BILLING', 'ACCOUNTANT'],
      badge: null,
    },
    {
      id: 'setup',
      label: 'Setup',
      icon: Settings,
      allowedRoles: ['ADMIN', 'SUB_ADMIN'],
      badge: null,
    },
  ];

  const visibleNav = navItems.filter((item) => item.allowedRoles.includes(activeRole));

  return (
    <aside className={THEME_CLASSES.sidebarContainer}>
      <div className="space-y-5">
        {/* Tenant Profile Banner */}
        <div className={`${THEME_CLASSES.sidebarCard} flex items-center justify-between gap-2`}>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: activeTenant?.accent_color || '#2563EB' }}
              />
              <span className="truncate">{activeTenant?.name || 'MS Enterprises'}</span>
            </div>
            <div className="text-[11px] text-sidebar-icon flex items-center gap-1.5 mt-1">
              <span className="font-mono text-[10px] text-sidebar-fg bg-sidebar-bg border border-sidebar-border-subtle px-1.5 py-0.5 rounded">
                {activeTenant?.type || 'FMCG_DISTRIBUTOR'}
              </span>
              <span className="truncate">GST: {activeTenant?.gstin || 'N/A'}</span>
            </div>
          </div>
        </div>

        {/* Top-Level Navigation Menu */}
        <div>
          <div className={THEME_CLASSES.sidebarSectionLabel}>
            Navigation Scope
          </div>

          <nav className="space-y-1">
            {visibleNav.map((item) => {
              const isActive = activeModule === item.id;
              const Icon = item.icon;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveModule(item.id)}
                  className={`group w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 cursor-pointer ${
                    isActive ? THEME_CLASSES.navActive : THEME_CLASSES.navInactive
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      size={16}
                      className={`shrink-0 transition-colors ${
                        isActive
                          ? 'text-white'
                          : 'text-sidebar-icon group-hover:text-white'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </div>

                  {item.badge && (
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-mono tabular-nums font-bold rounded-md border ${
                        isActive
                          ? 'bg-white/20 text-white border-white/30'
                          : item.badgeTone || 'bg-sidebar-surface text-sidebar-fg border-sidebar-border-subtle'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Footer Info: Swappable Accounting Status */}
      <div className="pt-3 border-t border-sidebar-border text-xs text-sidebar-icon">
        <div className="p-2.5 rounded-lg bg-sidebar-surface border border-sidebar-border-subtle">
          <div className="flex items-center justify-between text-[11px] font-medium text-sidebar-fg mb-1">
            <span className="text-sidebar-icon">Sync Target:</span>
            <span className="text-[10px] font-mono text-[#34D399] flex items-center gap-1 font-bold">
              <CheckCircle2 size={11} />
              {activeTenantSettings?.accounting_integration || 'ZOHO'}
            </span>
          </div>
          <div className="text-[10px] text-sidebar-muted truncate">
            Swappable accounting integration
          </div>
        </div>
        <div className="mt-2 px-1 text-[10px] text-sidebar-muted text-center font-medium">
          GroPulse by Aixper Technologies
        </div>
      </div>
    </aside>
  );
};
