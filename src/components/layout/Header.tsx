import React, { useState } from 'react';
import { useAppStore } from '../../data/store';
import { UserRole } from '../../types';
import { THEME_CLASSES } from '../../theme/tokens';
import { resolveDisplayUserCode } from '../../utils/userCode';
import { GroPulseLogo } from '../common/GroPulseLogo';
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
  Languages
} from 'lucide-react';
import { isTenantSettingsAuthorized, isOnboardingAuthorized, isMobileOnlyRole } from '../../utils/authClient';

interface HeaderProps {
  onOpenOnboarding: () => void;
  onOpenSettings: () => void;
  onOpenFirebaseModal: () => void;
  onOpenAuth?: () => void;
  activeModule: string;
}

export const Header: React.FC<HeaderProps> = ({
  onOpenOnboarding,
  onOpenSettings,
  onOpenFirebaseModal,
  onOpenAuth,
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
    logout
  } = useAppStore();

  const [confirmingReset, setConfirmingReset] = useState(false);

  const roleLabelMap: Record<UserRole, { label: string; platform: 'WEB' | 'MOBILE' | 'BOTH' }> = {
    ADMIN: { label: 'Admin', platform: 'WEB' },
    SUB_ADMIN: { label: 'Sub-Admin', platform: 'WEB' },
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
  const isMobileUserRole = isMobileOnlyRole(userAssignedRole);

  const isSuperTechAdmin = isTenantSettingsAuthorized(currentUser);
  const isYashSharma = isOnboardingAuthorized(currentUser);

  return (
    <header className={THEME_CLASSES.headerBar}>
      {/* Left: Single Client Branding */}
      <div className="flex items-center gap-3">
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
      <div className="flex items-center gap-2 flex-wrap">
        {/* Authenticated User Profile Badge & Sign In/Out */}
        {isAuthenticated && currentUser ? (
          <div className="flex items-center gap-2 bg-muted border border-border-strong rounded-lg px-2.5 py-1 text-xs">
            <div className="w-5 h-5 rounded-md bg-brand-subtle text-brand-fg border border-brand-border flex items-center justify-center font-bold text-[10px]">
              {currentUser.name.charAt(0)}
            </div>
            <div className="flex flex-col">
              <span className="text-[11px] font-semibold text-fg-emphasized leading-tight">
                {currentUser.name}
              </span>
              <span className="text-[9px] font-mono text-fg-muted tabular-nums">
                {resolveDisplayUserCode(currentUser)} • {currentUser.role}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                logout();
                if (onOpenAuth) onOpenAuth();
              }}
              className="ml-1 px-1.5 py-1 text-fg-muted hover:text-destructive-fg hover:bg-destructive-subtle rounded transition-colors flex items-center gap-1 cursor-pointer"
              title="Sign Out of Session"
            >
              <LogOut size={13} />
              <span className="text-[10px] font-medium">Logout</span>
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

        {/* Logged-in User Role Badge */}
        <div className="flex items-center gap-1.5 bg-muted border border-border-strong rounded-lg px-2.5 py-1 text-xs">
          <Shield size={13} className="text-brand-fg" />
          <span className="text-[11px] text-fg-muted font-medium">Role:</span>
          <span className="font-semibold text-fg-emphasized bg-surface border border-border-strong px-2 py-0.5 rounded text-[11px] flex items-center gap-1">
            <span>{roleInfo.label}</span>
            <span className="text-[9px] font-mono text-fg-muted font-normal">({roleInfo.platform})</span>
          </span>
        </div>

        {/* Theme Selector: Light and Dark Options */}
        <div
          className="flex items-center bg-muted border border-border-strong rounded-lg p-0.5 text-xs"
          role="radiogroup"
          aria-label="UI Theme Options"
        >
          <button
            type="button"
            role="radio"
            aria-checked={theme === 'light'}
            onClick={() => setTheme('light')}
            className={`px-2.5 py-1 rounded-md text-xs flex items-center gap-1.5 transition-colors cursor-pointer ${
              theme === 'light'
                ? 'bg-surface text-brand-fg border border-border-strong font-semibold shadow-xs'
                : 'text-fg-muted hover:text-fg-emphasized border border-transparent font-medium'
            }`}
            title="Switch to Light Theme"
          >
            <Sun size={13} className={theme === 'light' ? 'text-brand-fg' : 'text-fg-muted'} />
            <span className="hidden sm:inline">Light</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={theme === 'dark'}
            onClick={() => setTheme('dark')}
            className={`px-2.5 py-1 rounded-md text-xs flex items-center gap-1.5 transition-colors cursor-pointer ${
              theme === 'dark'
                ? 'bg-surface text-brand-fg border border-border-strong font-semibold shadow-xs'
                : 'text-fg-muted hover:text-fg-emphasized border border-transparent font-medium'
            }`}
            title="Switch to Dark Theme"
          >
            <Moon size={13} className={theme === 'dark' ? 'text-brand-fg' : 'text-fg-muted'} />
            <span className="hidden sm:inline">Dark</span>
          </button>
        </div>

        {/* Language Selector (Mobile-only roles) */}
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

        {/* Technical & Super-Admin Exclusive Controls */}
        {isSuperTechAdmin && (
          <div className="flex items-center gap-1.5 pl-1.5 border-l border-border-strong">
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

            {isYashSharma && (
              <button
                type="button"
                onClick={onOpenOnboarding}
                className={THEME_CLASSES.buttonPrimary}
                title="Run System Setup Wizard"
              >
                <Sparkles size={14} />
                <span>Client Setup</span>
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
    </header>
  );
};
