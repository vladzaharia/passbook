// The sign-in page's `?reason=` lines. Apart from sign-in.ts: the scanner bundles that file.

/** One line on /login for `?reason=`. */
export const LOGIN_REASONS = {
  expired: 'Your session ended. Sign in again.',
  /** From a pass page's "My passes" row (H5). */
  pass: 'Use the email this pass was sent to.',
  /** From a dead pass link. */
  link: 'That pass link does not work. Sign in to see your current passes.',
  /** An email session sent to Admin or Developers. */
  polaris: 'Email links open My passes only. Use Polaris ID.',
} as const;
export type LoginReason = keyof typeof LOGIN_REASONS;
export const LOGIN_REASON_KEYS = Object.keys(LOGIN_REASONS) as [LoginReason, ...LoginReason[]];

/** The one sign-in card's faces (login-card.tsx). */
export const SIGN_IN_CARD_COPY = {
  continue: 'Continue',
  emailLink: 'Email me a sign-in link',
  emailCode: 'Email me a code',
  checking: 'Checking…',
  opening: (provider: string) => `Opening ${provider}…`,
  useEmailInstead: 'Use email instead',
  chooseHeading: 'Choose how to sign in',
  useAnotherEmail: 'Use another email',
  continueWith: (provider: string) => `Continue with ${provider}`,
  /** The default provider's name until the session says otherwise. */
  polaris: 'Polaris ID',
} as const;
