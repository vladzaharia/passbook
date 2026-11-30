/** The tone each state implies, and the surface each tone draws. */
/** What it says. Failed is `system` (the only tone that offers Try again); closed is slate, paused amber (staff). */
export type StateKind =
  | 'empty'
  | 'filtered'
  | 'failed'
  | 'not-found'
  | 'no-access'
  | 'loading'
  | 'closed'
  | 'paused';
export type StateTone = 'neutral' | 'system' | 'slate' | 'amber';

export const TONE: Record<StateKind, StateTone> = {
  empty: 'neutral',
  filtered: 'neutral',
  'not-found': 'neutral',
  loading: 'neutral',
  failed: 'system',
  'no-access': 'slate',
  closed: 'slate',
  paused: 'amber',
};

export const SURFACE: Record<StateTone, string> = {
  neutral: 'rounded-lg border border-border',
  system:
    'rounded-lg border border-(--pk-slate-line) bg-(--pk-slate-bg) text-(--pk-slate-fg) shadow-[var(--wl-edge)]',
  slate: 'rounded-lg border border-(--pk-slate-line) bg-(--pk-slate-bg)',
  amber: 'rounded-lg border border-(--pk-warning-border) bg-(--pk-warning-subtle)',
};
