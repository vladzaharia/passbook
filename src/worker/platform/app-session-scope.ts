import type { Context } from 'hono';
import { appSessionVerdict } from '../../shared/contracts/app-session-scope.ts';
import { isRecentSignIn, STEP_UP_SECONDS } from '../../shared/sign-in.ts';
import type { AuthStores, SessionAuth } from './auth-types.ts';
import { routeKeysOf } from './browser-signals.ts';
import type { AppBindings } from './context.ts';
import { reportDenied } from './denied.ts';
import { ForbiddenError } from './errors.ts';
import { appSessionScope, appSessionStepUp } from './errors-denial.ts';
import { serviceContext } from './service-context.ts';

/** Requests whose out-of-scope refusal is not audited: a public page the app only loads, not an attempt. */
const quiet = new WeakSet<object>();

/**
 * Refuses a session made by the native app on any route outside `APP_ALLOWED_ROUTES`, and on a step-up
 * route (`APP_STEP_UP_ROUTES`) unless its sign-in is fresh (`auth_time` within `STEP_UP_SECONDS`, the
 * window `assertStepUp` uses). Runs where the session is resolved, before any role or web step-up check,
 * so a denied route answers `APP_SESSION_SCOPE`. A web session and every other principal pass untouched.
 */
export function assertAppSessionScope(c: Context<AppBindings>, session: SessionAuth): void {
  if (session.client !== 'app') return;
  const verdict = appSessionVerdict(routeKeysOf(c));
  if (verdict === 'allow') return;
  if (verdict === 'step-up') {
    if (isRecentSignIn(session.authTime, serviceContext(c).clock.now(), STEP_UP_SECONDS)) return;
    reportDenied(c, 'APP_SESSION_STEP_UP', session);
    throw appSessionStepUp();
  }
  if (!quiet.has(c)) reportDenied(c, 'APP_SESSION_SCOPE', session);
  throw appSessionScope();
}

/**
 * The session store with the scope check built in. `requestContext` installs this on every request, so
 * no route, guard or handler that resolves a session can skip it.
 */
export function scopeAppSessions(c: Context<AppBindings>, stores: AuthStores): AuthStores {
  return {
    ...stores,
    sessions: {
      resolve: async (cookieValue) => {
        const session = await stores.sessions.resolve(cookieValue);
        if (session) assertAppSessionScope(c, session);
        return session;
      },
    },
  };
}

/**
 * For a route that works without a session (the OpenAPI document, the marketing home): a session the
 * app may not use here counts as no session, so the page loads as it does for a signed-out visitor.
 * Routes that require a session keep the 403 `APP_SESSION_SCOPE`.
 */
export async function resolveSessionIfInScope(
  c: Context<AppBindings>,
  cookieValue: string,
): Promise<SessionAuth | null> {
  quiet.add(c);
  try {
    return await c.var.stores.sessions.resolve(cookieValue);
  } catch (error) {
    if (
      error instanceof ForbiddenError &&
      (error.code === 'APP_SESSION_SCOPE' || error.code === 'ORG_SSO_SCOPE')
    )
      return null;
    throw error;
  } finally {
    quiet.delete(c);
  }
}
