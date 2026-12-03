import {
  STEP_UP_NOT_FRESH_COPY,
  STEP_UP_WRONG_ACCOUNT_COPY,
} from '../../../shared/copy/step-up.ts';
import type { PageTheme } from '../../ssr/head.ts';
import { messagePage } from './pages.ts';

type StepUpRefusalCopy = { title: string; message: string; retry: string };

/** A step-up that did not count: say why, and offer the same step-up again. */
function stepUpRefusalPage(
  nonce: string,
  { retry, ...copy }: StepUpRefusalCopy,
  next: string | null,
  theme?: PageTheme,
): string {
  const query = next ? `&next=${encodeURIComponent(next)}` : '';
  const href = `/auth/oidc/start?prompt=login&max_age=0${query}`;
  return messagePage(
    nonce,
    { ...copy, action: { label: retry, href, primary: true }, art: 'login' },
    theme,
  );
}

/** A step-up that came back without a fresh sign-in. */
export const stepUpNotFreshPage = (nonce: string, next: string | null, theme?: PageTheme) =>
  stepUpRefusalPage(nonce, STEP_UP_NOT_FRESH_COPY, next, theme);

/** A step-up answered by a different Polaris ID account than the one signed in. */
export const stepUpWrongAccountPage = (nonce: string, next: string | null, theme?: PageTheme) =>
  stepUpRefusalPage(nonce, STEP_UP_WRONG_ACCOUNT_COPY, next, theme);
