import React from 'react';
import { useAppStore } from '../../data/store';
import { UserRole } from '../../types';
import { THEME_CLASSES } from '../../theme/tokens';
import { ShieldAlert, ArrowLeft } from 'lucide-react';

interface AccessDeniedProps {
  requiredRoles: UserRole[];
  moduleName?: string;
  onNavigateHome?: () => void;
}

export const AccessDenied: React.FC<AccessDeniedProps> = ({
  requiredRoles,
  moduleName = 'Feature',
  onNavigateHome
}) => {
  const { currentUser, activeRole } = useAppStore();

  const currentRole = currentUser?.role || activeRole || 'UNASSIGNED';

  return (
    <div className="flex flex-col items-center justify-center p-8 min-h-[50vh] text-center max-w-lg mx-auto">
      <div className="w-16 h-16 rounded-2xl bg-destructive-subtle border border-destructive-border text-destructive-fg flex items-center justify-center mb-4">
        <ShieldAlert size={32} />
      </div>

      <h2 className="text-xl font-bold text-fg-emphasized tracking-tight mb-1">
        Access Restricted
      </h2>

      <p className="text-xs font-semibold text-destructive-fg uppercase tracking-wider mb-3">
        Role-Based Access Control Enforced
      </p>

      <div className="card-surface rounded-xl p-4 w-full text-xs text-fg space-y-2 mb-6">
        <div className="flex items-center justify-between border-b border-border pb-2">
          <span className="text-fg-muted">Your Assigned Role:</span>
          <span className="font-semibold text-fg-emphasized px-2 py-0.5 rounded bg-muted border border-border">
            {currentRole}
          </span>
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-fg-muted">Permitted Roles for {moduleName}:</span>
          <div className="flex gap-1 flex-wrap justify-end">
            {requiredRoles.map((role) => (
              <span
                key={role}
                className={THEME_CLASSES.badgeInfo}
              >
                {role}
              </span>
            ))}
          </div>
        </div>
      </div>

      <p className="text-xs text-fg-muted mb-6 leading-relaxed">
        You do not have administrative privileges or assignment to access this module. Please use features available to your role or contact your Distributor Admin.
      </p>

      {onNavigateHome && (
        <button
          type="button"
          onClick={onNavigateHome}
          className={THEME_CLASSES.buttonSecondary}
        >
          <ArrowLeft size={14} />
          <span>Return to Role Workspace</span>
        </button>
      )}
    </div>
  );
};
