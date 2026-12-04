export const ACCOUNT_COPY = {
  addAnotherFirst: 'Add another email first.',
} as const;

export type EmailChange = 'add' | 'primary' | 'remove';

export const EMAIL_CHANGE_SUBJECT = 'Your PassBook email addresses changed';

const EMAIL_CHANGE_LEAD: Record<EmailChange, string> = {
  add: 'Someone asked to add',
  primary: 'Sign-in emails now go to',
  remove: 'Removed from your account:',
};

/** Sent to each other verified address, so a change made from a stolen session is seen. */
export const emailChangeBody = (change: EmailChange, address: string) =>
  `${EMAIL_CHANGE_LEAD[change]} ${address}${change === 'add' ? ' to your account' : ''}. If this wasn't you, remove it, then sign out everywhere in Account.`;
