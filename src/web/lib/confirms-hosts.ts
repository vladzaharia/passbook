import type { ConfirmCopy } from './confirms.ts';

/** A removed host stops appearing at kiosks; their address is kept and they can be restored. */
export function removeHostConfirm(name: string): ConfirmCopy {
  return {
    title: `Remove ${name}?`,
    confirmLabel: 'Remove',
    description: 'Guests can no longer pick them at a kiosk. You can restore them.',
    typed: false,
  };
}
