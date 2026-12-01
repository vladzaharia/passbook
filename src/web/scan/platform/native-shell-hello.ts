import { logNativeCode } from './native-shell-log.ts';

const RETRY_MS = [1000, 2000];

/** Resends the hello while no `ready` has arrived: about 1 s and 3 s after the first, then gives up. */
export function retryHello(
  resend: () => void,
  heard: () => boolean,
  timer: (fn: () => void, ms: number) => unknown,
) {
  const step = (i: number) => {
    const ms = RETRY_MS[i];
    if (ms === undefined) {
      if (!heard()) logNativeCode('scan.native_shell_no_ready');
      return;
    }
    timer(() => {
      if (heard()) return;
      resend();
      step(i + 1);
    }, ms);
  };
  step(0);
}
