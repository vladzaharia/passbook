import type { Context } from 'hono';
import { SameOriginAuthPath } from '../../../shared/contracts/sign-in.ts';
import { SESSION_COOKIE } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { readCookie } from './cookies.ts';
import { loginPath, safeNext } from './next.ts';
import { providerForSession } from './sign-in-providers/index.ts';

/** GET /auth/sign-in/continue?next=. Signed in: on to the session's own provider. Signed out: the sign-in page. */
export async function continueSignIn(c: Context<AppBindings>) {
  const next = safeNext(c.req.query('next'));
  const cookie = readCookie(c, SESSION_COOKIE);
  const auth = cookie ? await c.var.stores.sessions.resolve(cookie) : null;
  if (!auth) return c.redirect(loginPath(next), 302);
  const path = (await providerForSession(serviceContext(c), auth)).startPath(next);
  if (!SameOriginAuthPath.safeParse(path).success) return c.redirect(loginPath(next), 302);
  return c.redirect(path, 302);
}
