import {
  STEP_UP_NOT_FRESH_COPY,
  STEP_UP_WRONG_ACCOUNT_COPY,
} from '../../../shared/copy/step-up.ts';
import type { StepUpOutcome } from '../../../shared/step-up-window.ts';
import { stepUpStartFor } from '../../platform/sign-in-guard.ts';
import type { PageTheme } from '../../ssr/head.ts';
import { messagePage } from './pages.ts';
import { stepUpAttemptOf } from './step-up-attempt.ts';
import { stepUpReportScript } from './step-up-done.ts';

type StepUpRefusalCopy = { title: string; message: string; retry: string };

/**
 * A step-up that did not count: say why, and offer the same step-up again. In a sign-in window
 * (`next` is the done page with an attempt) it also tells the opener, which shows its own state.
 */
function stepUpRefusalPage(
  nonce: string,
  { retry, ...copy }: StepUpRefusalCopy,
  outcome: Exclude<StepUpOutcome, 'done'>,
  next: string | null,
  theme?: PageTheme,
): string {
  const href = stepUpStartFor({ amr: 'oidc' }, next ?? undefined);
  const attempt = stepUpAttemptOf(next);
  return messagePage(
    nonce,
    {
      ...copy,
      action: { label: retry, href, primary: true },
      art: 'login',
      ...(attempt ? { after: stepUpReportScript(nonce, attempt, outcome) } : {}),
    },
    theme,
  );
}

/** A step-up that came back without a fresh sign-in. */
export const stepUpNotFreshPage = (nonce: string, next: string | null, theme?: PageTheme) =>
  stepUpRefusalPage(nonce, STEP_UP_NOT_FRESH_COPY, 'not_fresh', next, theme);

/** A step-up answered by a different Polaris ID account than the one signed in. */
export const stepUpWrongAccountPage = (nonce: string, next: string | null, theme?: PageTheme) =>
  stepUpRefusalPage(nonce, STEP_UP_WRONG_ACCOUNT_COPY, 'wrong_account', next, theme);
