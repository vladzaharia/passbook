// What the step-up sign-in window tells the page that opened it. The server's done page
// (`/auth/step-up/done`) posts it, the SPA listens (`web/lib/step-up-window.ts`). It only prompts a
// session refetch; it proves nothing, and carries no token, code or user data.
export const STEP_UP_CHANNEL = 'passbook:step-up';
export const STEP_UP_DONE_PATH = '/auth/step-up/done';
/** The attempt id: 16 random bytes, base64url. */
export const STEP_UP_ATTEMPT_RE = /^[A-Za-z0-9_-]{22}$/;

export type StepUpOutcome = 'done' | 'not_fresh' | 'wrong_account';

export interface StepUpMessage {
  type: 'step-up';
  /** The attempt id from `/auth/step-up/done?a=<attempt>`. */
  a: string;
  outcome: StepUpOutcome;
}

const OUTCOMES: readonly string[] = ['done', 'not_fresh', 'wrong_account'];

export function isStepUpMessage(data: unknown): data is StepUpMessage {
  if (typeof data !== 'object' || data === null) return false;
  const m = data as Record<string, unknown>;
  return (
    m.type === 'step-up' &&
    typeof m.a === 'string' &&
    STEP_UP_ATTEMPT_RE.test(m.a) &&
    typeof m.outcome === 'string' &&
    OUTCOMES.includes(m.outcome)
  );
}
