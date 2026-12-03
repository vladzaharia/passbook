import { TRY_AGAIN_COPY } from '../../../shared/copy/scan-ended.ts';
import { requestStepUp } from '../../lib/step-up.ts';
import type { Call } from './scan-api-support.ts';

/**
 * An admin's call answered STEP_UP_REQUIRED: the shared sheet opens. A read or PIN (`sensitive`), or a call marked `retry: false`, is never
 * replayed, so the person scans again; any other call is offered once as "Try again" on Confirmed.
 */
export function askStepUp(
  signInUrl: string | undefined,
  call: Call,
  retry: () => Promise<unknown>,
  refresh?: () => Promise<void>,
): void {
  requestStepUp({
    signInUrl,
    ...(call.sensitive || call.retry === false
      ? {}
      : {
          retry: {
            label: TRY_AGAIN_COPY,
            run: async () => {
              // Reload the session first: the sign-in changed the CSRF token the retry must send.
              await refresh?.();
              await retry();
            },
          },
        }),
  });
}
