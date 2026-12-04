import { isNativeApp } from './native-app.ts';
import { stepUpExit, stepUpHref } from './step-up-exit.ts';
import { setStepUpNativeBridge } from './step-up-window.ts';

/** Ignores the server's `signInUrl`: app sessions are never break-glass, so the OIDC start is always right.
 * In the native app the dialog's Sign in navigates the main frame; the shell turns that into its passkey step-up. */
export function installNativeStepUp(ua?: string): void {
  if (!isNativeApp(ua)) return;
  setStepUpNativeBridge({ signIn: (next) => stepUpExit.go(stepUpHref(undefined, next)) });
}
