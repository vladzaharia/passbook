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

/** Pause hides the kiosk's check-in from guests until Resume. */
export function pauseKioskConfirm(name: string): ConfirmCopy {
  return {
    title: `Pause ${name}?`,
    confirmLabel: 'Pause',
    description: 'Guests see a paused screen and cannot check in until you resume it.',
    typed: false,
  };
}

/** Reload restarts the kiosk app; a guest mid check-in loses their place. */
export function reloadKioskConfirm(name: string): ConfirmCopy {
  return {
    title: `Reload ${name}?`,
    confirmLabel: 'Reload',
    description: 'A guest mid check-in loses their place. The kiosk is back in a few seconds.',
    typed: false,
  };
}
