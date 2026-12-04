import { STEP_UP_ATTEMPT_RE, STEP_UP_DONE_PATH } from '../../../shared/step-up-window.ts';

const DONE_FORM = new RegExp(`^${STEP_UP_DONE_PATH}\\?a=([^&#]*)$`);

/** The attempt id of a `next` that is exactly the done page with a valid attempt; null otherwise. */
export function stepUpAttemptOf(next: string | null | undefined): string | null {
  const a = next ? DONE_FORM.exec(next)?.[1] : undefined;
  return a && STEP_UP_ATTEMPT_RE.test(a) ? a : null;
}

/**
 * The one shape of `next` that may point at the done page: `?a=<attempt>` and nothing else. Any other
 * path that starts like it (extra query, fragment, another case) is dropped.
 */
export function allowStepUpNext(path: string | null): string | null {
  if (path === null || !path.toLowerCase().startsWith(STEP_UP_DONE_PATH)) return path;
  return stepUpAttemptOf(path) ? path : null;
}
