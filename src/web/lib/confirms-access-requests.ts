import type { ConfirmCopy } from './confirms.ts';

/** Declining closes the request; the person is mailed only if the admin says so. */
export function declineRequestConfirm(name: string): ConfirmCopy {
  return {
    title: `Decline ${name}?`,
    confirmLabel: 'Decline',
    description: 'The request closes. You can reopen it.',
    typed: false,
  };
}

/** Deleting removes the row in any state; invitations already sent keep working. */
export function deleteRequestConfirm(name: string): ConfirmCopy {
  return {
    title: `Delete the request from ${name}?`,
    confirmLabel: 'Delete',
    description: 'It is removed from the list. This cannot be undone.',
    typed: false,
  };
}
