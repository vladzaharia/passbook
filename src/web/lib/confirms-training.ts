import type { ConfirmCopy } from './confirms.ts';

/** Undoing a sign-off: reversible by signing off again, so a plain confirm. */
export function undoSignOffConfirm(name: string): ConfirmCopy {
  return {
    title: `Undo ${name}'s sign-off?`,
    confirmLabel: 'Undo sign-off',
    description: 'Every signed-off round goes back to not signed off. Practice stays.',
    typed: false,
  };
}

/** Resetting practice: the person does the rounds again. */
export function resetPracticeConfirm(name: string): ConfirmCopy {
  return {
    title: `Reset ${name}'s practice?`,
    confirmLabel: 'Reset practice',
    description: 'Their practice progress starts over. Sign-offs stay.',
    typed: false,
  };
}
