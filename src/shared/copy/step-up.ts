/** The step-up dialog (loaded on demand, so kept out of the shared sign-in copy). */
export const STEP_UP_COPY = {
  title: "Confirm it's you",
  body: 'This needs a recent sign-in. Continue, then try again.',
  confirm: 'Continue with Polaris ID',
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
