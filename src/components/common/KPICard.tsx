import React from 'react';
import { LucideIcon, TrendingUp, TrendingDown } from 'lucide-react';

interface KPICardProps {
  title: string;
  value: string | number;
  delta?: {
    value: string;
    isPositive?: boolean;
    label?: string;
  };
  icon: LucideIcon;
  subtext?: string;
  subtitle?: string;
  status?: 'info' | 'success' | 'warning' | 'danger' | 'neutral' | string;
  badge?: string;
  accentColor?: string;
  id?: string;
}

export const KPICard: React.FC<KPICardProps> = ({
  title,
  value,
  delta,
  icon: Icon,
  subtext,
  subtitle,
  status,
  badge,
  accentColor,
  id,
}) => {
  const deltaValue = delta?.value || '';
  const isUp = deltaValue.startsWith('+');
  const isDown = deltaValue.startsWith('-');
  const displaySubtext = subtext || subtitle;

  const iconToneMap: Record<string, string> = {
    info: 'bg-info-subtle text-info-fg border-info-border',
    success: 'bg-success-subtle text-success-fg border-success-border',
    warning: 'bg-warning-subtle text-warning-fg border-warning-border',
    danger: 'bg-destructive-subtle text-destructive-fg border-destructive-border',
    neutral: 'bg-neutral-subtle text-neutral-fg border-neutral-border',
  };

  const iconClasses =
    !accentColor && status && status in iconToneMap
      ? iconToneMap[status]
      : !accentColor
        ? 'bg-brand-subtle text-brand-fg border-brand-border'
        : 'border-border';

  return (
    <div
      id={id}
      className="card-surface rounded-xl p-4 flex flex-col justify-between transition-colors hover:border-border-strong"
    >
      <div>
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-xs font-medium text-fg-muted uppercase tracking-wider">
            {title}
          </span>
          <div
            className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${iconClasses}`}
            style={
              accentColor
                ? { color: accentColor, backgroundColor: 'var(--color-muted)' }
                : undefined
            }
          >
            <Icon size={16} />
          </div>
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <div className="text-2xl font-bold tracking-tight text-fg-emphasized font-mono tabular-nums">
            {value}
          </div>
          {badge && (
            <span className="px-2 py-0.5 text-[10px] font-semibold rounded-md bg-neutral-subtle text-neutral-fg border border-neutral-border shrink-0">
              {badge}
            </span>
          )}
        </div>
      </div>

      <div className="mt-3 pt-2.5 border-t border-border flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs min-w-0">
        {delta ? (
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-medium min-w-0">
            {isUp ? (
              <span
                className={`inline-flex items-center gap-0.5 tabular-nums shrink-0 ${
                  delta.isPositive === false ? 'text-destructive-fg' : 'text-success-fg'
                }`}
              >
                <TrendingUp size={13} />
                {delta.value}
              </span>
            ) : isDown ? (
              <span
                className={`inline-flex items-center gap-0.5 tabular-nums shrink-0 ${
                  delta.isPositive === true ? 'text-success-fg' : 'text-destructive-fg'
                }`}
              >
                <TrendingDown size={13} />
                {delta.value}
              </span>
            ) : (
              <span className="inline-flex items-center text-fg-muted tabular-nums shrink-0">
                {delta.value}
              </span>
            )}
            {delta.label && (
              <span className="text-[11px] font-normal text-fg-subtle leading-tight">
                {delta.label}
              </span>
            )}
          </div>
        ) : (
          <div className="text-fg-muted text-[11px] min-w-0">
            {displaySubtext || 'Operational metric'}
          </div>
        )}

        {subtext && delta && (
          <span className="text-[11px] text-fg-muted text-right min-w-0">
            {subtext}
          </span>
        )}
      </div>
    </div>
  );
};
