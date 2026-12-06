/** The step-up dialog (loaded on demand, so kept out of the shared sign-in copy). */
export const STEP_UP_COPY = {
  title: "Confirm it's you",
  cancel: 'Cancel',
  close: 'Close',
  /** The security band, the fact table and the header chip. */
  band: {
    check: 'Security check',
    emergency: 'Emergency sign-in',
    elevated: 'Elevated · 10 min',
    notConfirmed: 'Not confirmed',
    wrongAccount: 'Different account',
    failed: 'Check failed',
    skips: 'Skips Polaris ID',
  },
  facts: {
    action: 'Action',
    account: 'Account',
    opens: 'Opens',
    use: 'Use',
    valid: 'Valid',
    polaris: 'Polaris ID',
    left: (time: string) => `${time} left`,
  },
  /** The Console header chip while the sign-in is fresh: `Elevated 9:41`. */
  chip: { label: 'Elevated', title: 'Recently confirmed: sensitive actions need no new sign-in' },
  /** One per state; `asked` takes the caller's label as `{label} needs a recent sign-in.` */
  states: {
    asked: {
      title: "Confirm it's you",
      line: 'This needs a recent sign-in.',
      labelLine: (label: string) => `${label} needs a recent sign-in.`,
      primary: 'Continue with Polaris ID',
      primaryBreakGlass: 'Continue',
    },
    waiting: {
      title: "Confirm it's you",
      line: 'Finish in the Polaris ID window.',
      primary: 'Open again',
    },
    confirmed: {
      title: 'Confirmed',
      line: 'Good for 10 minutes.',
      primary: 'Done',
    },
    not_confirmed: {
      title: 'Not confirmed',
      line: "Polaris ID didn't ask you to sign in again.",
      primary: 'Try again',
    },
    wrong_account: {
      title: 'Different account',
      line: "Use the Polaris ID account you're signed in with.",
      primary: 'Try again',
    },
    failed: {
      title: "Couldn't check",
      line: "Couldn't check your sign-in. Try again.",
      primary: 'Try again',
    },
  },
} as const;

/** The callback page when Polaris ID answered a step-up without asking the person again. */
export const STEP_UP_NOT_FRESH_COPY = {
  title: 'Not confirmed',
  message: "Polaris ID didn't ask you to sign in again. Try again.",
  retry: 'Try again',
} as const;

/** The callback page when another Polaris ID account answered a step-up. */
export const STEP_UP_WRONG_ACCOUNT_COPY = {
  title: 'Different account',
  message: "Use the Polaris ID account you're signed in with.",
  retry: 'Try again',
} as const;

/** The page the step-up sign-in window lands on once Polaris ID confirmed. */
export const STEP_UP_DONE_COPY = {
  title: 'Confirmed',
  message: 'You can close this window.',
  back: 'Back to PassBook',
} as const;

/** The done page opened without a valid attempt: nothing to report. */
export const STEP_UP_DONE_INVALID_COPY = {
  title: 'Nothing to confirm',
  message: 'Open PassBook and try again.',
  back: 'Back to PassBook',
} as const;
