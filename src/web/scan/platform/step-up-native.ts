import { setStepUpPhase, stepUpState } from '../../lib/step-up.ts';
import { stepUpExit, stepUpHref } from '../../lib/step-up-exit.ts';
import {
  clearStepUpReturn,
  type StepUpNativeBridge,
  setStepUpNativeBridge,
} from '../../lib/step-up-window.ts';
import type { createNativeShell } from './native-shell.ts';

/**
 * "Confirm it's you" in the app: Polaris ID opens in the system sign-in sheet (`signIn` with
 * `stepUp`), and success reloads the page at `next`, so there is nothing to resolve. An app without
 * `nativeSignIn` takes the plain redirect. A sheet the person closed leaves the dialog as it was.
 */
export function createStepUpBridge(
  shell: ReturnType<typeof createNativeShell>,
): StepUpNativeBridge {
  const redirect = (next: string) => stepUpExit.go(stepUpHref(stepUpState().signInUrl, next));
  return {
    signIn(next) {
      if (!shell.has('nativeSignIn')) return redirect(next);
      void shell.signIn(next, { stepUp: true }).then((result) => {
        if (result.outcome === 'unsupported') return redirect(next);
        clearStepUpReturn();
        if (result.outcome !== 'cancelled') setStepUpPhase('failed');
      });
    },
  };
}

export const registerStepUpBridge = (shell: Parameters<typeof createStepUpBridge>[0]) =>
  setStepUpNativeBridge(createStepUpBridge(shell));
export const clearStepUpBridge = () => setStepUpNativeBridge(null);
