import type { ConfirmCopy } from '../../lib/confirms.ts';

/** A link removed here is local only; the upstream record stays. */
export function unlinkConfirm(record: string): ConfirmCopy {
  return {
    title: `Unlink ${record}?`,
    confirmLabel: 'Unlink',
    description:
      'The pass stays. Changes to the record stop reaching it, and changes to the pass stop reaching the record. The record is not deleted.',
    typed: false,
  };
}

/** Keeping one side of a conflict. `external` lifts a manual lock. */
export function resolveConflictConfirm(
  field: string,
  keep: 'platform' | 'external',
  other: string,
): ConfirmCopy {
  return {
    title: `Keep ${keep === 'platform' ? 'PassBook' : other} for ${field}?`,
    confirmLabel: keep === 'platform' ? 'Keep PassBook' : `Keep ${other}`,
    description:
      keep === 'platform'
        ? 'The pass value stays and is locked against inbound changes.'
        : `The lock lifts and the next sync applies the ${other} value.`,
    typed: false,
  };
}
