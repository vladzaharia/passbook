import type { ConfirmCopy } from './confirms.ts';

/** Discarding every Rehearsal practice item: they are Test items only the person made. */
export function discardPracticeConfirm(n: number): ConfirmCopy {
  return {
    title: `Discard ${n} practice ${n === 1 ? 'item' : 'items'}?`,
    confirmLabel: 'Discard all',
    description: 'What you made in Rehearsal is deleted. Anything you kept stays.',
    typed: false,
  };
}
