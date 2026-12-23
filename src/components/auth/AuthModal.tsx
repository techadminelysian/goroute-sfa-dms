import React, { useState } from 'react';
import { useAppStore } from '../../data/store';
import { THEME_CLASSES } from '../../theme/tokens';
import { GroPulseLogo } from '../common/GroPulseLogo';
import {
  Shield,
  Smartphone,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Info,
  Languages
} from 'lucide-react';
import { isValidMobileNumber, sanitizeMobileNumber, isWebPortalAllowedRole } from '../../utils/authClient';

interface AuthModalProps {
  isOpen: boolean;
  onClose?: () => void;
  isForcedAuth?: boolean;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  isForcedAuth = false
}) => {
  const {
    activeTenant,
    currentUser,
    login,
    language,
    setLanguage
  } = useAppStore();

  const isWebUser = currentUser ? isWebPortalAllowedRole(currentUser.role) : true;

  const [mobileNumber, setMobileNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [showPasswordHelp, setShowPasswordHelp] = useState(false);

  if (!isOpen) return null;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const sanitized = sanitizeMobileNumber(mobileNumber);
    if (!sanitized) {
      setErrorMessage('Please enter your registered 10-digit mobile number.');
      return;
    }

    if (!isValidMobileNumber(sanitized)) {
      setErrorMessage('Please enter a valid 10-digit mobile number (e.g. 9810012345).');
      return;
    }

    if (!password) {
      setErrorMessage('Please enter your account password.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await login(sanitized, password, rememberMe);
      if (res.success && res.user) {
        setSuccessMessage(`Welcome back, ${res.user.name} (${res.user.role})!`);
        if (onClose) {
          onClose();
        }
      } else {
        setErrorMessage(res.error || 'Invalid mobile number or password.');
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'An unexpected authentication error occurred.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(9,11,14,0.55)] backdrop-blur-sm">
      <div className="w-full max-w-md modal-panel rounded-2xl overflow-hidden flex flex-col">
        {/* Modal Header */}
        <div className="px-6 py-5 bg-muted border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-3">
            <GroPulseLogo size="lg" />
            <div>
              <h2 className="text-base font-bold text-fg-emphasized flex items-center gap-2">
                GroPulse
              </h2>
              <p className="text-xs text-fg-muted font-medium">
                {activeTenant?.name || 'Organization Workspace'} • Multi-Tenant Access Terminal
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!isWebUser && (
              <div className="flex items-center bg-surface border border-border rounded-lg p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setLanguage('en')}
                  className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer ${
                    language === 'en'
                      ? 'bg-brand-solid text-white'
                      : 'text-fg-muted hover:text-fg'
                  }`}
                >
                  <Languages size={11} />
                  <span>EN</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage('hi')}
                  className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                    language === 'hi'
                      ? 'bg-success-solid text-white'
                      : 'text-fg-muted hover:text-fg'
                  }`}
                >
                  <span>हिंदी</span>
                </button>
              </div>
            )}

            {!isForcedAuth && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="text-fg-muted hover:text-fg p-1 rounded-lg hover:bg-surface transition-colors cursor-pointer"
                title="Close dialog"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Feedback Messages */}
        {(errorMessage || successMessage) && (
          <div className="px-6 pt-4">
            {errorMessage && (
              <div className="p-3 bg-destructive-subtle border border-destructive-border text-destructive-fg text-xs rounded-xl flex items-start gap-2.5">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                <div className="flex-1 font-medium leading-relaxed">{errorMessage}</div>
              </div>
            )}

            {successMessage && (
              <div className="p-3 bg-success-subtle border border-success-border text-success-fg text-xs rounded-xl flex items-start gap-2.5">
                <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
                <div className="flex-1 font-medium leading-relaxed">{successMessage}</div>
              </div>
            )}
          </div>
        )}

        {/* SECURE LOGIN FORM */}
        <form onSubmit={handleLoginSubmit} autoComplete="off" className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-fg mb-1.5">
              Registered Mobile Number <span className="text-destructive-fg">*</span>
            </label>
            <div className="relative flex items-center">
              <div className="absolute left-3 flex items-center gap-1.5 text-fg-muted pointer-events-none">
                <Smartphone size={16} />
                <span className="text-xs font-semibold text-fg-subtle border-r border-border pr-1.5">+91</span>
              </div>
              <input
                type="tel"
                maxLength={10}
                autoComplete="off"
                value={mobileNumber}
                onChange={(e) => {
                  if (errorMessage) setErrorMessage(null);
                  setMobileNumber(e.target.value.replace(/\D/g, ''));
                }}
                placeholder="e.g. 9810012345"
                className={`${THEME_CLASSES.input} w-full pl-20 pr-4 py-2.5 text-sm font-mono tracking-wide`}
                autoFocus
                required
              />
            </div>
            <p className="text-[11px] text-fg-subtle mt-1">
              Enter your 10-digit registered mobile number.
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-fg">
                Account Password <span className="text-destructive-fg">*</span>
              </label>
              <button
                type="button"
                onClick={() => setShowPasswordHelp(!showPasswordHelp)}
                className="text-xs font-medium text-fg-muted hover:text-brand-fg flex items-center gap-1 transition-colors cursor-pointer"
                title="Password recovery policy"
              >
                <Info size={13} />
                <span>Forgot password?</span>
              </button>
            </div>
            <div className="relative flex items-center">
              <div className="absolute left-3 text-fg-muted pointer-events-none">
                <Lock size={16} />
              </div>
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={password}
                onChange={(e) => {
                  if (errorMessage) setErrorMessage(null);
                  setPassword(e.target.value);
                }}
                placeholder="••••••••••••"
                className={`${THEME_CLASSES.input} w-full pl-10 pr-10 py-2.5 text-sm`}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 text-fg-muted hover:text-fg focus:outline-none cursor-pointer"
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>

            {showPasswordHelp && (
              <div className="mt-2 p-2.5 bg-muted border border-border rounded-lg text-[11px] text-fg-muted leading-relaxed">
                <p className="font-semibold text-fg mb-0.5">Password Recovery Policy:</p>
                <ul className="list-disc list-inside space-y-0.5">
                  <li><strong>Staff Members:</strong> Contact your Organization Administrator to reset your password.</li>
                  <li><strong>Administrators:</strong> Admin credentials can only be reset by the Dev Team via backend CLI.</li>
                </ul>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-1">
            <label className="flex items-center gap-2 cursor-pointer text-xs text-fg select-none">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="w-4 h-4 rounded border-border-strong accent-brand-solid cursor-pointer"
              />
              <span>Remember session on this device</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className={`${THEME_CLASSES.buttonPrimary} w-full py-2.5 text-sm`}
          >
            {isLoading ? (
              <>
                <RefreshCw size={16} className="animate-spin" />
                <span>Verifying Credentials with DB...</span>
              </>
            ) : (
              <>
                <span>Sign In to Terminal</span>
                <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>

        {/* Modal Footer Security Banner */}
        <div className="px-6 py-3 bg-muted border-t border-border text-[11px] text-fg-subtle flex items-center justify-between">
          <span className="flex items-center gap-1">
            <Shield size={12} className="text-fg-muted" />
            PBKDF2 SHA-512 Encrypted
          </span>
          <span>GroPulse by Aixper Technologies</span>
        </div>
      </div>
    </div>
  );
};
