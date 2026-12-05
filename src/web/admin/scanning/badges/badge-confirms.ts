import type { ConfirmCopy } from '@/web/lib/confirms.ts';

/** A new code where a PIN is set: the PIN is cleared first. */
export function resetForCodeConfirm(name: string): ConfirmCopy {
  return {
    title: `Reset ${name}'s badge PIN?`,
    confirmLabel: 'Reset and new code',
    description: 'Their badge PIN stops working. They set a new one with the code.',
    typed: false,
  };
}

/** Unlinking ends the badge; the pass itself stays. */
export function unlinkBadgeConfirm(name: string): ConfirmCopy {
  return {
    title: `Unlink ${name}'s badge?`,
    confirmLabel: 'Unlink',
    description: 'The badge stops signing in to scanners. The pass stays. This cannot be undone.',
    typed: false,
  };
}

/** Dismissing a Not me report. */
export function dismissReviewConfirm(name: string): ConfirmCopy {
  return {
    title: `Dismiss review for ${name}?`,
    confirmLabel: 'Dismiss review',
    description: 'The Not me report is cleared. The badge PIN stays as it is.',
    typed: false,
  };
}
