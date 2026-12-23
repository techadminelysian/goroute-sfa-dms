import React from 'react';
import type { LucideIcon } from 'lucide-react';

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Unified enterprise page header used across all Web Portal modules.
 * Renders a crisp bordered surface card with title + optional badge/icon on the left
 * and action controls flush-right on the same horizontal row.
 */
export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  subtitle,
  icon: Icon,
  badge,
  actions,
  className = '',
}) => {
  return (
    <div
      className={`bg-surface border border-border rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 shadow-[var(--shadow-card)] ${className}`.trim()}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          {Icon && (
            <span className="shrink-0 w-7 h-7 rounded-lg bg-brand-subtle text-brand-fg flex items-center justify-center">
              <Icon className="w-4 h-4" />
            </span>
          )}
          <h1 className="text-lg font-semibold tracking-tight text-fg-emphasized leading-tight truncate">
            {title}
          </h1>
          {badge && <div className="shrink-0 flex items-center">{badge}</div>}
        </div>
        {subtitle && (
          <p className="text-xs text-fg-muted mt-0.5 leading-relaxed">{subtitle}</p>
        )}
      </div>
      {actions && (
        <div className="shrink-0 flex flex-wrap items-center gap-2 justify-end">
          {actions}
        </div>
      )}
    </div>
  );
};
