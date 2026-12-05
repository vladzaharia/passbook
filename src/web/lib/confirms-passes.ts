import type { ConfirmCopy } from './confirms.ts';

/** Voiding passes: holders see them as void at once, and Unvoid brings them back. */
export function voidConfirm(count = 1): ConfirmCopy {
  const one = count === 1;
  return {
    title: one ? 'Void pass?' : `Void ${count} passes?`,
    confirmLabel: 'Void',
    description: one
      ? "Wallet shows it as void on the holder's device. You can unvoid it later."
      : "Wallet shows them as void on every holder's device. You can unvoid them later.",
    typed: false,
  };
}

/** Unvoiding passes: sync voids one again only when it next reports its record missing. */
export function unvoidConfirm(count = 1): ConfirmCopy {
  return {
    title: count === 1 ? 'Unvoid pass?' : `Unvoid ${count} passes?`,
    confirmLabel: 'Unvoid',
    description:
      'Sync voids a pass again only when it next reports the record missing. Prints stay void.',
    typed: false,
  };
}
