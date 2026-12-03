import type { Context } from 'hono';
import { SignInRequestSchema } from '../../../shared/contracts/sign-in.ts';
import { strictEmail } from '../../../shared/email.ts';
import { TURNSTILE_SIGN_IN_ACTION } from '../../../shared/turnstile.ts';
import type { AppBindings } from '../../platform/context.ts';
import { ForbiddenError, UnavailableError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { clientIp, clientRatePrefix, enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { ipPrefix, MAGIC_COOKIE, readCookie, setBindingCookie } from './cookies.ts';
import { discoverSignIn, withinDiscoverCap } from './discover.ts';
import { isEmailSignInEnabled, MAGIC_TTL_MS, processSignInRequest } from './magic-service.ts';
import { safeNext } from './next.ts';
import { verifyTurnstile } from './turnstile.ts';

/**
 * POST /auth/sign-in. Always 200 with `email`, `redirect` or `choose`. Every address that is not an
 * SSO-linked account with a role (unknown, holder-only, disabled, no role, over the cap) gets the
 * identical `email` answer; mail, if any, is decided afterwards exactly as /auth/magic/request does.
 */
export async function signIn(c: Context<AppBindings>) {
  const ctx = serviceContext(c);
  const ip = clientIp(c);
  await enforceRateLimit(c.env, 'RL_MAGIC_LINK', `ip:${clientRatePrefix(c)}`);
  const input = SignInRequestSchema.parse(await c.req.json());
  if (
    !(await verifyTurnstile(
      c.env,
      input.turnstileToken,
      ip,
      ctx.log,
      fetch,
      TURNSTILE_SIGN_IN_ACTION,
    ))
  ) {
    ctx.log.warn('auth.turnstile_failed', { code: 'TURNSTILE_FAILED' });
    throw new ForbiddenError('Verification failed. Try again.', 'TURNSTILE_FAILED');
  }
  const email = strictEmail(input.email);
  const next = safeNext(input.next);
  const withinCap = email ? await withinDiscoverCap(ctx, email, ip) : false;
  if (email && !withinCap)
    ctx.log.warn('auth.sign_in.discover_capped', { code: 'SIGN_IN_DISCOVER_CAPPED' });
  if (email && withinCap) {
    const found = await discoverSignIn(ctx, email, next);
    if (found.method !== 'email') {
      ctx.log.info('auth.sign_in.discovered', {
        method: found.method,
        provider: found.method === 'redirect' ? found.provider.id : 'multiple',
      });
      return c.json(found, 200);
    }
  }
  if (!(await isEmailSignInEnabled(ctx))) {
    throw new UnavailableError('Email sign-in is off.', 'MAGIC_LINK_DISABLED');
  }
  ctx.log.info('auth.sign_in.discovered', { method: 'email', provider: 'none' });
  // Stable per browser, set for every email outcome so the response never depends on the address.
  const existing = readCookie(c, MAGIC_COOKIE);
  const binding = existing && existing.length >= 32 ? existing : ctx.ids.token(32);
  setBindingCookie(c, MAGIC_COOKIE, binding, MAGIC_TTL_MS / 1000);
  if (email) {
    ctx.waitUntil(
      (async () =>
        processSignInRequest(ctx, {
          email,
          bindingHash: await sha256Hex(binding),
          next,
          ipPrefix: ipPrefix(ip),
          prefer: input.prefer ?? 'link',
        }))(),
    );
  }
  return c.json({ method: 'email' as const }, 200);
}
