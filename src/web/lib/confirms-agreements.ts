import type { ConfirmCopy } from './confirms.ts';

/** Archiving stops kiosks asking for it; what guests signed stays on record. */
export function archiveAgreementConfirm(title: string): ConfirmCopy {
  return {
    title: `Archive ${title}?`,
    confirmLabel: 'Archive',
    description: 'Kiosks stop asking for it. Signed copies stay on record. You can restore it.',
    typed: false,
  };
}

/** A published version is fixed: the words and the version number never change. */
export function publishAgreementConfirm(title: string, version: number): ConfirmCopy {
  return {
    title: `Publish ${title} version ${version}?`,
    confirmLabel: 'Publish',
    description: `Kiosks ask walk-ins to sign it from the next check-in. A published version cannot be changed afterwards.`,
    typed: false,
  };
}

/** Title and minors belong to the agreement, not a version: kiosks use the change at once. */
export function agreementSettingsConfirm(title: string): ConfirmCopy {
  return {
    title: `Change ${title}?`,
    confirmLabel: 'Save',
    description: 'Kiosks use the change now. It does not wait for a published version.',
    typed: false,
  };
}
