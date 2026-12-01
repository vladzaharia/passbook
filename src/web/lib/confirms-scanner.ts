import type { ConfirmCopy } from './confirms.ts';

/** Ending a staff device's sign-in: reversible, so not a danger button. */
export function signOutDeviceConfirm(name: string): ConfirmCopy {
  return {
    title: `Sign out ${name}?`,
    confirmLabel: 'Sign out',
    description: 'Requests it claimed reopen for other staff.',
    typed: false,
  };
}
