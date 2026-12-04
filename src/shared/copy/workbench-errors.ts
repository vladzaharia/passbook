/** Refusals of the Workbench token and the sandbox's Test-only rule (problem `detail`). */
export const WORKBENCH_TEST_ONLY_COPY =
  'The Workbench works in Test only. Open this in console to work in Live.';
export const WORKBENCH_ROUTE_COPY =
  'The Workbench cannot call this operation. Run it from your server with a Test key.';
export const SANDBOX_TEST_ONLY_COPY = 'A sandbox is Test only. Send the request in Test mode.';
export const WORKBENCH_KEY_SCOPE_COPY =
  'A key made in the Workbench holds Test data scopes only. Make it in console for more.';
export const WORKBENCH_KEY_EXPIRY_COPY =
  'A key made in the Workbench expires within 24 hours. Pick an earlier time.';
/** A CLI token asked for a route it may not call (403 `CLI_TOKEN_NOT_ALLOWED`). */
export const CLI_TOKEN_NOT_ALLOWED_COPY = 'A CLI sign-in cannot do this. Use the Workbench.';

/** An app session asked for a route outside what the app may reach (403 `APP_SESSION_SCOPE`). */
export const APP_SESSION_SCOPE_COPY = 'The app cannot do this. Use the web console for this.';

/** An app session called a step-up route without a fresh sign-in (403 `APP_SESSION_STEP_UP`). */
export const APP_SESSION_STEP_UP_COPY = 'This needs a fresh sign-in. Sign in to the app again.';
