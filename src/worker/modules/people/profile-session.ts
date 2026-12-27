import type { Context } from 'hono';
import type { SessionAuth } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';

export const PROFILE_READ = { human: true, signIn: 'oidc', orgSso: false } as const;
export const PROFILE_WRITE = { ...PROFILE_READ, stepUp: { maxAgeSec: STEP_UP_SECONDS } } as const;

export function isPersonalSession(session: SessionAuth): boolean {
  return (
    session.amr === 'oidc' &&
    session.client === 'web' &&
    session.scopeOrg == null &&
    !session.workbench &&
    !session.via &&
    session.mode === 'live'
  );
}

export function profileSession(c: Context<AppBindings>): SessionAuth {
  const principal = c.var.auth;
  if (principal?.kind !== 'session' || !isPersonalSession(principal))
    throw new ForbiddenError(
      'Sign in to your personal account in a browser.',
      'PERSONAL_SESSION_REQUIRED',
    );
  const expected = c.req.header('x-passbook-account');
  if (expected !== undefined && expected !== principal.userId)
    throw new ForbiddenError('Your account changed. Sign in again.', 'PROFILE_ACCOUNT_CHANGED');
  return principal;
}
