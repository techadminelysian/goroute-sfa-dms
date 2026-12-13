/**
 * GroPulse Enterprise DMS — Unified Saas-UI / Chakra Perceptual OKLCH Design Tokens
 * Exact OKLCH seeds matching src/index.css for Light & Dark modes.
 */

export const THEME_COLORS = {
  seeds: {
    brand: 'oklch(0.546 0.215 262.881)',
    neutralHue: 208,
    neutralChroma: 0.017,
    infoHue: 255,
    successHue: 148,
    warningHue: 45,
    destructiveHue: 25,
  },
  surface: {
    bg: 'var(--color-bg)',
    surface: 'var(--color-surface)',
    elevated: 'var(--color-elevated)',
    muted: 'var(--color-muted)',
    inverted: 'var(--color-inverted)',
    invertedFg: 'var(--color-inverted-fg)',
    backdrop: 'var(--color-backdrop)',
  },
  text: {
    fg: 'var(--color-fg)',
    emphasized: 'var(--color-fg-emphasized)',
    muted: 'var(--color-fg-muted)',
    subtle: 'var(--color-fg-subtle)',
  },
  border: {
    default: 'var(--color-border)',
    strong: 'var(--color-border-strong)',
  },
  shell: {
    sidebarBg: 'var(--color-sidebar-bg)',
    sidebarSurface: 'var(--color-sidebar-surface)',
    sidebarBorder: 'var(--color-sidebar-border)',
    sidebarBorderSubtle: 'var(--color-sidebar-border-subtle)',
    sidebarFg: 'var(--color-sidebar-fg)',
    sidebarIcon: 'var(--color-sidebar-icon)',
    sidebarMuted: 'var(--color-sidebar-muted)',
    sidebarActive: 'var(--color-sidebar-active)',
    headerBg: 'var(--color-header-bg)',
    headerBorder: 'var(--color-header-border)',
    headerShadow: 'var(--shadow-header)',
  },
  roles: {
    brand: {
      solid: 'var(--color-brand-solid)',
      solidHover: 'var(--color-brand-solid-hover)',
      emph: 'var(--color-brand-emph)',
      subtle: 'var(--color-brand-subtle)',
      muted: 'var(--color-brand-muted)',
      border: 'var(--color-brand-border)',
      fg: 'var(--color-brand-fg)',
    },
    neutral: {
      solid: 'var(--color-neutral-solid)',
      solidHover: 'var(--color-neutral-solid-hover)',
      solidFg: 'var(--color-neutral-solid-fg)',
      emph: 'var(--color-neutral-emph)',
      subtle: 'var(--color-neutral-subtle)',
      muted: 'var(--color-neutral-muted)',
      border: 'var(--color-neutral-border)',
      fg: 'var(--color-neutral-fg)',
    },
    info: {
      solid: 'var(--color-info-solid)',
      solidHover: 'var(--color-info-solid-hover)',
      emph: 'var(--color-info-emph)',
      subtle: 'var(--color-info-subtle)',
      muted: 'var(--color-info-muted)',
      border: 'var(--color-info-border)',
      fg: 'var(--color-info-fg)',
    },
    success: {
      solid: 'var(--color-success-solid)',
      solidHover: 'var(--color-success-solid-hover)',
      emph: 'var(--color-success-emph)',
      subtle: 'var(--color-success-subtle)',
      muted: 'var(--color-success-muted)',
      border: 'var(--color-success-border)',
      fg: 'var(--color-success-fg)',
    },
    warning: {
      solid: 'var(--color-warning-solid)',
      solidHover: 'var(--color-warning-solid-hover)',
      emph: 'var(--color-warning-emph)',
      subtle: 'var(--color-warning-subtle)',
      muted: 'var(--color-warning-muted)',
      border: 'var(--color-warning-border)',
      fg: 'var(--color-warning-fg)',
    },
    destructive: {
      solid: 'var(--color-destructive-solid)',
      solidHover: 'var(--color-destructive-solid-hover)',
      emph: 'var(--color-destructive-emph)',
      subtle: 'var(--color-destructive-subtle)',
      muted: 'var(--color-destructive-muted)',
      border: 'var(--color-destructive-border)',
      fg: 'var(--color-destructive-fg)',
    },
  },
} as const;

export const THEME_CLASSES = {
  // Surfaces & Containers
  pageBg: 'bg-bg text-fg',
  card: 'bg-surface border border-border rounded-xl shadow-[var(--shadow-card)]',
  cardElevated: 'bg-elevated border border-border rounded-xl shadow-[var(--shadow-card)]',
  cardMuted: 'bg-muted border border-border rounded-xl',
  modalBackdrop: 'fixed inset-0 z-50 bg-[rgba(9,11,14,0.55)] backdrop-blur-sm flex items-center justify-center p-4',
  modalPanel: 'bg-elevated border border-border rounded-xl shadow-[var(--shadow-modal)]',

  // Standardized Button Hierarchy
  buttonPrimary:
    'inline-flex items-center justify-center gap-1.5 bg-brand-solid hover:bg-brand-solid-hover text-white font-semibold rounded-lg px-3.5 py-2 text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
  buttonSecondary:
    'inline-flex items-center justify-center gap-1.5 bg-surface hover:bg-muted text-fg border border-border-strong font-medium rounded-lg px-3 py-1.5 text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
  buttonNeutralSolid:
    'inline-flex items-center justify-center gap-1.5 bg-neutral-solid hover:bg-neutral-solid-hover text-neutral-solid-fg font-semibold rounded-lg px-3.5 py-2 text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
  buttonSuccess:
    'inline-flex items-center justify-center gap-1.5 bg-success-solid hover:bg-success-solid-hover text-white font-semibold rounded-lg px-3.5 py-1.5 text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
  buttonDestructiveSubtle:
    'inline-flex items-center justify-center gap-1.5 bg-destructive-subtle hover:bg-destructive-emph text-destructive-fg border border-destructive-border font-semibold rounded-lg px-3 py-1.5 text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
  buttonDestructiveSolid:
    'inline-flex items-center justify-center gap-1.5 bg-destructive-solid hover:bg-destructive-solid-hover text-white font-semibold rounded-lg px-3.5 py-2 text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',

  // Form Controls
  input:
    'bg-surface border border-border-strong focus:border-brand-solid focus:ring-1 focus:ring-brand-solid text-fg placeholder:text-fg-subtle rounded-lg px-3 py-2 text-xs transition-colors outline-none',
  select:
    'bg-surface border border-border-strong focus:border-brand-solid focus:ring-1 focus:ring-brand-solid text-fg rounded-lg px-3 py-2 text-xs transition-colors outline-none',

  // Typography
  heading1: 'text-lg font-bold text-fg-emphasized tracking-tight',
  heading2: 'text-base font-bold text-fg-emphasized tracking-tight',
  heading3: 'text-sm font-semibold text-fg-emphasized tracking-tight',
  body: 'text-xs text-fg leading-relaxed',
  bodyMuted: 'text-xs text-fg-muted leading-relaxed',
  metadata: 'text-[11px] text-fg-subtle tracking-wider',

  // Canonical Semantic Badges (subtle bg + 1px tinted border + readable fg)
  badgeSuccess:
    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-success-subtle text-success-fg border border-success-border whitespace-nowrap',
  badgePending:
    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-warning-subtle text-warning-fg border border-warning-border whitespace-nowrap',
  badgeAlert:
    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-destructive-subtle text-destructive-fg border border-destructive-border whitespace-nowrap',
  badgeInfo:
    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-info-subtle text-info-fg border border-info-border whitespace-nowrap',
  badgeBrand:
    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-brand-subtle text-brand-fg border border-brand-border whitespace-nowrap',
  badgeNeutral:
    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-neutral-subtle text-neutral-fg border border-neutral-border whitespace-nowrap',

  // Shell & Navigation Items (Persistent Deep Navy Sidebar + Crisp Header)
  sidebarContainer:
    'w-64 bg-sidebar-bg border-r border-sidebar-border flex flex-col justify-between p-3 text-sidebar-fg shrink-0 h-full sticky top-0 overflow-y-auto',
  sidebarCard:
    'p-3 rounded-xl border border-sidebar-border-subtle bg-sidebar-surface',
  sidebarSectionLabel:
    'text-[10px] font-bold uppercase tracking-wider text-sidebar-muted px-2.5 mb-2',
  navActive:
    'bg-sidebar-active text-white border border-transparent font-semibold rounded-lg',
  navInactive:
    'text-sidebar-fg hover:text-white hover:bg-sidebar-surface border border-transparent font-medium rounded-lg transition-colors',
  headerBar:
    'sticky top-0 z-40 shrink-0 bg-header-bg border-b border-header-border shadow-[var(--shadow-header)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-fg',

  // Tables
  tableWrapper: 'bg-surface border border-border rounded-xl overflow-hidden shadow-[var(--shadow-card)]',
  tableHeadRow: 'bg-muted border-b border-border text-[11px] font-semibold uppercase tracking-wider text-fg-muted',
  tableRow: 'border-b border-border last:border-b-0 hover:bg-muted/60 transition-colors',
} as const;

/**
 * Canonical status-to-badge mapper across all tables, queues, and detail cards.
 */
export function getStatusBadgeClasses(status: string | undefined | null): string {
  if (!status) return THEME_CLASSES.badgeNeutral;
  const s = status.trim().toUpperCase();

  if (
    [
      'VERIFIED',
      'DELIVERED',
      'PAID',
      'ACTIVE',
      'APPROVED',
      'SETTLED',
      'COMPLETED',
      'FINALIZED',
      'HEALTHY',
      'SUCCESS',
      'DISPATCHED',
      'RECONCILED',
      'ISSUED',
      'AVAILABLE',
      'OPEN_ACTIVE',
    ].includes(s)
  ) {
    return THEME_CLASSES.badgeSuccess;
  }

  if (
    [
      'PENDING',
      'PENDING_VERIFICATION',
      'PENDING_ADMIN_APPROVAL',
      'PARTIAL',
      'PARTIALLY_PAID',
      'IN_TRANSIT',
      'SUBMITTED',
      'RAISED',
      'UNDER_REVIEW',
      'QUEUED',
      'WARNING',
      'AMENDED',
      'PENDING_PICKUP',
      'AWAITING_DISPATCH',
      'HOLD',
    ].includes(s)
  ) {
    return THEME_CLASSES.badgePending;
  }

  if (
    [
      'INVOICED',
      'CONFIRMED',
      'CLEARED',
      'PUNCHED_TO_PRINCIPAL',
      'PUNCHED',
      'INFO',
      'PROCESSING',
      'REGISTERED_GST',
    ].includes(s)
  ) {
    return THEME_CLASSES.badgeInfo;
  }

  if (
    [
      'CANCELLED',
      'UNPAID',
      'OVERDUE',
      'REJECTED',
      'FLAGGED',
      'OVER_LIMIT',
      'BLOCKED',
      'CRITICAL',
      'LEAKAGE',
      'FAILED',
      'ALERT',
      'DANGER',
      'SUSPENDED',
      'INACTIVE',
      'VOID',
    ].includes(s)
  ) {
    return THEME_CLASSES.badgeAlert;
  }

  if (['DRAFT', 'UNSET', 'ARCHIVED', 'NONE', 'N/A', 'CASH_NON_GST', 'UNREGISTERED_CASH'].includes(s)) {
    return THEME_CLASSES.badgeNeutral;
  }

  return THEME_CLASSES.badgeNeutral;
}
