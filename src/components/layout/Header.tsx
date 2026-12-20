import React, { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../../data/store';
import { UserRole } from '../../types';
import { THEME_CLASSES } from '../../theme/tokens';
import { resolveDisplayUserCode } from '../../utils/userCode';
import { GroPulseLogo } from '../common/GroPulseLogo';
import { NotificationBell } from './NotificationBell';
import {
  Shield,
  Settings,
  RefreshCw,
  Sparkles,
  Database,
  LogOut,
  LogIn,
  Sun,
  Moon,
  Languages,
  ChevronDown,
  KeyRound,
} from 'lucide-react';
import {
  isTenantSettingsAuthorized,
  isOnboardingAuthorized,
  isMobileOnlyRole,
} from '../../utils/authClient';

interface HeaderProps {
  onOpenOnboarding: () => void;
  onOpenSettings: () => void;
  onOpenFirebaseModal: () => void;
  onOpenAuth?: () => void;
  onOpenManagePassword?: () => void;
  onNavigate?: (module: string) => void;
  activeModule: string;
}

function getUserInitials(fullName?: string | null): string {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const Header: React.FC<HeaderProps> = ({
  onOpenOnboarding,
  onOpenSettings,
  onOpenFirebaseModal,
  onOpenAuth,
  onOpenManagePassword,
  onNavigate,
}) => {
  const {
    activeRole,
    currentUser,
    isAuthenticated,
    theme,
    setTheme,
    language,
    setLanguage,
    resetStoreToDefault,
    firebaseStatus,
    logout,
  } = useAppStore();

  const [confirmingReset, setConfirmingReset] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const profileDropdownRef = useRef<HTMLDivElement | null>(null);

  const roleLabelMap: Record<UserRole, { label: string; platform: 'WEB' | 'MOBILE' | 'BOTH' }> = {
    ADMIN: { label: 'Admin', platform: 'WEB' },
    SUB_ADMIN: { label: 'Sub Admin', platform: 'WEB' },
    BILLING: { label: 'Billing Executive', platform: 'WEB' },
    ORDER_PUNCHER: { label: 'Order Puncher', platform: 'WEB' },
    DISPATCHER: { label: 'Dispatcher', platform: 'BOTH' },
    ACCOUNTANT: { label: 'Accountant', platform: 'WEB' },
    DISTRIBUTOR: { label: 'Distributor', platform: 'MOBILE' },
    SALES_EXECUTIVE: { label: 'Sales Executive', platform: 'MOBILE' },
    COMMISSION_AGENT: { label: 'Commission Agent', platform: 'MOBILE' },
    DELIVERY_VAN_EXECUTIVE: { label: 'Delivery Van Executive', platform: 'MOBILE' },
  };

  const userAssignedRole = currentUser?.role || activeRole || 'ADMIN';
  const roleInfo = roleLabelMap[userAssignedRole] || { label: userAssignedRole, platform: 'WEB' };
  const isAdminUser = userAssignedRole === 'ADMIN';
  const isMobileUserRole = isMobileOnlyRole(userAssignedRole);

  const isSuperTechAdmin = isTenantSettingsAuthorized(currentUser);
  const isOnboardingAdmin = isOnboardingAuthorized(currentUser);

  // Close non-admin profile dropdown on outside click or Escape key
  useEffect(() => {
    if (!isProfileMenuOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        profileDropdownRef.current &&
        !profileDropdownRef.current.contains(event.target as Node)
      ) {
        setIsProfileMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsProfileMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isProfileMenuOpen]);

  const nextTheme = theme === 'light' ? 'dark' : 'light';
  const toggleTheme = () => setTheme(nextTheme);

  return (
    <header className={THEME_CLASSES.headerBar}>
      {/* Left: Single Client Branding */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="flex items-center gap-2.5">
          <GroPulseLogo size="md" />
          <div>
            <div className="text-sm font-bold tracking-tight text-fg-emphasized leading-none flex items-center gap-2">
              GroPulse
            </div>
            <div className="text-[10px] font-semibold text-fg-muted mt-0.5">
              Enterprise Suite
            </div>
          </div>
        </div>
      </div>

      {/* Right Controls */}
      {isAdminUser ? (
        <div className="flex items-center gap-1.5 min-w-0">
          {/* Authenticated Admin Profile Badge & Sign In/Out */}
          {isAuthenticated && currentUser ? (
            <div className="flex items-center gap-1.5 bg-muted border border-border-strong rounded-lg px-2 py-1 text-xs min-w-0">
              <div className="w-5 h-5 rounded-md bg-brand-subtle text-brand-fg border border-brand-border flex items-center justify-center font-bold text-[10px] shrink-0">
                {currentUser.name.charAt(0)}
              </div>
              <div className="hidden md:flex flex-col min-w-0">
                <span className="text-[11px] font-semibold text-fg-emphasized leading-tight truncate max-w-[130px]">
                  {currentUser.name}
                </span>
                <span className="text-[9px] font-mono text-fg-muted tabular-nums truncate">
                  {resolveDisplayUserCode(currentUser)} • {currentUser.role}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  logout();
                  if (onOpenAuth) onOpenAuth();
                }}
                className="ml-0.5 px-1.5 py-1 text-fg-muted hover:text-destructive-fg hover:bg-destructive-subtle rounded transition-colors flex items-center gap-1 cursor-pointer shrink-0"
                title="Sign Out of Session"
              >
                <LogOut size={13} />
                <span className="hidden lg:inline text-[10px] font-medium">Logout</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className={THEME_CLASSES.buttonPrimary}
            >
              <LogIn size={13} />
              <span>Sign In</span>
            </button>
          )}

          {/* Logged-in Admin Role Badge */}
          <div className="hidden xl:flex items-center gap-1.5 bg-muted border border-border-strong rounded-lg px-2 py-1 text-xs shrink-0">
            <Shield size={13} className="text-brand-fg" />
            <span className="font-semibold text-fg-emphasized bg-surface border border-border-strong px-1.5 py-0.5 rounded text-[11px] flex items-center gap-1">
              <span>{roleInfo.label}</span>
            </span>
          </div>

          {/* Global Role-Scoped Notification Bell */}
          <NotificationBell onNavigate={onNavigate} />

          {/* Compact 36x36 Single-Icon Theme Toggle Button */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'light' ? 'Switch to Dark Theme' : 'Switch to Light Theme'}
            title={theme === 'light' ? 'Switch to Dark Theme' : 'Switch to Light Theme'}
            className="w-9 h-9 rounded-lg bg-surface border border-border-strong text-fg-muted hover:text-fg-emphasized hover:bg-muted transition-colors flex items-center justify-center shrink-0 cursor-pointer"
          >
            {theme === 'light' ? (
              <Moon size={16} className="text-fg-emphasized" />
            ) : (
              <Sun size={16} className="text-warning-fg" />
            )}
          </button>

          {/* Technical & Super-Admin Exclusive Controls */}
          {isSuperTechAdmin && (
            <div className="flex items-center gap-1.5 pl-1.5 border-l border-border-strong shrink-0">
              <button
                type="button"
                onClick={onOpenFirebaseModal}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  firebaseStatus === 'CONNECTED'
                    ? 'bg-success-subtle border-success-border text-success-fg'
                    : firebaseStatus === 'SYNCING'
                    ? 'bg-info-subtle border-info-border text-info-fg'
                    : firebaseStatus === 'PERMISSION_DENIED'
                    ? 'bg-warning-subtle border-warning-border text-warning-fg'
                    : 'bg-surface border-border-strong text-fg hover:bg-muted'
                }`}
                title={
                  firebaseStatus === 'PERMISSION_DENIED'
                    ? 'Firestore permissions blocked. Click to view rules link and resolution.'
                    : 'Cloud Firestore Database Connection & Initial Seeder'
                }
              >
                <Database size={14} />
                <span className="hidden sm:inline">
                  {firebaseStatus === 'CONNECTED'
                    ? 'Firestore'
                    : firebaseStatus === 'SYNCING'
                    ? 'Syncing DB'
                    : firebaseStatus === 'PERMISSION_DENIED'
                    ? 'DB (Rules Needed)'
                    : 'Firestore DB'}
                </span>
                <span
                  className={`w-2 h-2 rounded-full ${
                    firebaseStatus === 'CONNECTED'
                      ? 'bg-success-solid'
                      : firebaseStatus === 'SYNCING'
                      ? 'bg-info-solid'
                      : firebaseStatus === 'PERMISSION_DENIED'
                      ? 'bg-warning-solid'
                      : 'bg-fg-subtle'
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                className="p-1.5 rounded-lg bg-surface border border-border-strong text-fg-muted hover:text-fg hover:bg-muted transition-colors cursor-pointer"
                title="Distributor Settings (Credit limits, Claim window, Accounting integration)"
              >
                <Settings size={16} />
              </button>

              {isOnboardingAdmin && (
                <button
                  type="button"
                  onClick={onOpenOnboarding}
                  className={THEME_CLASSES.buttonPrimary}
                  title="Run System Setup Wizard"
                >
                  <Sparkles size={14} />
                  <span className="hidden lg:inline">Client Setup</span>
                </button>
              )}

              {confirmingReset ? (
                <div className="flex items-center gap-1 bg-destructive-subtle border border-destructive-border rounded-lg px-2 py-1 text-[11px]">
                  <span className="text-destructive-fg font-semibold">Reset?</span>
                  <button
                    type="button"
                    onClick={() => {
                      resetStoreToDefault();
                      setConfirmingReset(false);
                    }}
                    className="px-1.5 py-0.5 rounded bg-destructive-solid text-white font-semibold cursor-pointer"
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingReset(false)}
                    className="px-1.5 py-0.5 rounded bg-surface border border-border text-fg font-medium cursor-pointer"
                  >
                    No
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingReset(true)}
                  className="p-1.5 rounded-lg bg-surface border border-border-strong text-fg-muted hover:text-warning-fg hover:bg-muted transition-colors cursor-pointer"
                  title="Reset Store Data (Backend Admin Only)"
                >
                  <RefreshCw size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Non-Admin Web Portal Users: Clean Enterprise Profile Trigger + Dropdown */
        <div className="flex items-center gap-2">
          {isMobileUserRole && (
            <div
              className="flex items-center bg-muted border border-border-strong rounded-lg p-0.5 text-xs"
              role="radiogroup"
              aria-label="Language Options"
            >
              <button
                type="button"
                role="radio"
                aria-checked={language === 'en'}
                onClick={() => setLanguage('en')}
                className={`px-2 py-1 rounded-md font-bold text-xs flex items-center gap-1 transition-colors cursor-pointer ${
                  language === 'en'
                    ? 'bg-brand-solid text-white'
                    : 'text-fg-muted hover:text-fg'
                }`}
                title="Switch Language to English"
              >
                <Languages size={13} className={language === 'en' ? 'text-white' : 'text-fg-muted'} />
                <span>EN</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={language === 'hi'}
                onClick={() => setLanguage('hi')}
                className={`px-2.5 py-1 rounded-md font-bold text-xs flex items-center gap-1 transition-colors cursor-pointer ${
                  language === 'hi'
                    ? 'bg-success-solid text-white'
                    : 'text-fg-muted hover:text-fg'
                }`}
                title="हिंदी भाषा में बदलें (Switch to Hindi)"
              >
                <span>हिंदी</span>
              </button>
            </div>
          )}

          {/* Global Role-Scoped Notification Bell */}
          <NotificationBell onNavigate={onNavigate} />

          {isAuthenticated && currentUser ? (
            <div ref={profileDropdownRef} className="relative">
              <button
                type="button"
                onClick={() => setIsProfileMenuOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={isProfileMenuOpen}
                className="flex items-center gap-2.5 rounded-xl px-2 py-1 hover:bg-muted transition-colors cursor-pointer"
              >
                <div className="w-9 h-9 rounded-full bg-brand-subtle text-brand-fg border border-brand-border flex items-center justify-center font-bold text-xs tracking-wide shrink-0">
                  {getUserInitials(currentUser.name)}
                </div>
                <div className="flex flex-col text-left">
                  <span className="text-xs font-semibold text-fg-emphasized leading-tight">
                    {currentUser.name}
                  </span>
                  <span className="text-[11px] text-fg-muted leading-tight">
                    {roleInfo.label}
                  </span>
                </div>
                <ChevronDown
                  size={14}
                  className={`text-fg-muted transition-transform duration-150 ${
                    isProfileMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {isProfileMenuOpen && (
                <div
                  role="menu"
                  aria-label="User Account Menu"
                  className="absolute right-0 mt-2 w-52 bg-elevated border border-border rounded-xl shadow-[var(--shadow-modal)] py-1.5 z-50 text-xs"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsProfileMenuOpen(false);
                      onOpenManagePassword?.();
                    }}
                    className="w-full px-3.5 py-2 text-left text-fg hover:bg-muted hover:text-fg-emphasized flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <KeyRound size={14} className="text-brand-fg shrink-0" />
                    <span className="font-medium">Manage Password</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      toggleTheme();
                    }}
                    className="w-full px-3.5 py-2 text-left text-fg hover:bg-muted hover:text-fg-emphasized flex items-center justify-between gap-2 transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      {theme === 'light' ? (
                        <Moon size={14} className="text-fg-muted shrink-0" />
                      ) : (
                        <Sun size={14} className="text-warning-fg shrink-0" />
                      )}
                      <span className="font-medium">Change Theme</span>
                    </span>
                    <span className="text-[10px] font-medium text-fg-muted capitalize">
                      {nextTheme}
                    </span>
                  </button>

                  <div className="my-1 border-t border-border" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsProfileMenuOpen(false);
                      logout();
                      if (onOpenAuth) onOpenAuth();
                    }}
                    className="w-full px-3.5 py-2 text-left text-destructive-fg hover:bg-destructive-subtle flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <LogOut size={14} className="shrink-0" />
                    <span className="font-medium">Logout</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className={THEME_CLASSES.buttonPrimary}
            >
              <LogIn size={13} />
              <span>Sign In</span>
            </button>
          )}
        </div>
      )}
    </header>
  );
};
