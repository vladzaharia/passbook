import type { ConfirmCopy } from './confirms.ts';

/** Removing one Zap's hook: the Zap stays in Zapier but gets no events. */
export function deleteZapConfirm(event: string): ConfirmCopy {
  return {
    title: `Delete the ${event} hook?`,
    confirmLabel: 'Delete',
    description: 'The Zap stops getting events. This cannot be undone.',
    typed: false,
  };
}

/** Making the first key, or reconnecting: a new key, and the old one stops working. */
export function reconnectZapierConfirm(hasKey: boolean): ConfirmCopy {
  return hasKey
    ? {
        title: 'Make a new key?',
        confirmLabel: 'Make key',
        description:
          'The old key stops working and disabled hooks are removed. Turn each Zap off and on in Zapier to subscribe it again.',
        typed: false,
      }
    : { title: 'Make a key?', confirmLabel: 'Make key', description: 'Shown once.', typed: false };
}

/** Revoking the Zapier key: its Zaps stop getting events at once. */
export function revokeZapierKeyConfirm(): ConfirmCopy {
  return {
    title: 'Revoke the Zapier key?',
    confirmLabel: 'Revoke',
    description: 'Its Zaps stop getting events at once. This cannot be undone.',
    typed: false,
  };
}
