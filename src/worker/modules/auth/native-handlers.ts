import type { Context } from 'hono';
import {
  NATIVE_COOKIE,
  NATIVE_UA_PATTERN,
  NativeExchangeFormSchema,
  type NativePlatform,
  NativeReturnQuerySchema,
  NativeStartQuerySchema,
} from '../../../shared/contracts/auth-native.ts';
import { isSignInErrorCode } from '../../../shared/copy/sign-in.ts';
import { SESSION_COOKIE } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { AppError } from '../../platform/errors.ts';
import { clientIp, clientRatePrefix, enforceRateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestTheme } from '../../ssr/head.ts';
import { clearCookie, ipPrefix, readCookie, setSessionCookie } from './cookies.ts';
import { landingFor } from './landing.ts';
import { isNativeRefusal, nativeRefusalPage, nativeReturnPage } from './native-pages.ts';
import { exchangeNativeCode, startNativeFlow } from './native-service.ts';
import { discover } from './oidc-client.ts';
import { beginFlow, type Discovered, nativeRequiredAmr, oidcConfig } from './oidc-handlers.ts';
import { hashSessionCookie, revokeOne } from './sessions.ts';
import { stepUpWrongAccount } from './step-up.ts';

type Ctx = Context<AppBindings>;

function refusalPage(c: Ctx, code: Parameters<typeof nativeRefusalPage>[1]) {
  c.header('Cache-Control', 'no-store');
  const page = nativeRefusalPage(c.var.nonce, code, requestTheme(c));
  return c.html(page.html, page.status);
}

/** GET /auth/native/start: the system browser's first request; a fresh Polaris ID login, always. */
export async function startNative(c: Ctx) {
  await enforceRateLimit(c.env, 'RL_LOGIN', `native:${clientRatePrefix(c)}`);
  const ctx = serviceContext(c);
  // Without the passkey requirement an emailed login code would pass for a passkey (design §8, M2).
  const rp = nativeRequiredAmr(c.env) ? oidcConfig(c.env) : null;
  if (!rp) {
    ctx.log.error('auth.native_unavailable', { code: 'NATIVE_UNAVAILABLE' });
    return refusalPage(c, 'NATIVE_UNAVAILABLE');
  }
  let discovered: Discovered;
  try {
    discovered = await discover(rp, { nowMs: ctx.clock.now(), log: ctx.log });
  } catch (error) {
    ctx.log.error('auth.oidc_discovery_failed', { error });
    return refusalPage(c, 'NATIVE_UNAVAILABLE');
  }
  const { id, next } = await startNativeFlow(ctx, NativeStartQuerySchema.parse(c.req.query()));
  return beginFlow(c, rp, discovered, {
    next,
    prompt: 'login',
    maxAge: 0,
    stepUpStartedAt: ctx.clock.now(),
    nativeId: id,
  });
}

/** GET /auth/native/return: the button that hands the code to the app. Reads nothing and consumes nothing. */
export function returnNative(c: Ctx) {
  const { code, state } = NativeReturnQuerySchema.parse(c.req.query());
  const href = new URL('/auth/native/return', c.env.PUBLIC_BASE_URL);
  href.searchParams.set('code', code);
  href.searchParams.set('state', state);
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Robots-Tag', 'noindex, nofollow');
  return c.html(nativeReturnPage(c.var.nonce, href.toString(), requestTheme(c)));
}

const platformOf = (userAgent: string | undefined): NativePlatform | null => {
  const found = userAgent ? NATIVE_UA_PATTERN.exec(userAgent)?.[1] : undefined;
  return found === 'ios' || found === 'android' ? found : null;
};

/**
 * POST /auth/native/exchange: the WebView trades the one-time code for a session. Not covered by
 * the same-origin check (an app load has no Origin): the guards here take its place. When the
 * header is present it must be `none`; the binding cookie is what ties the code to this WebView.
 */
export async function exchangeNative(c: Ctx) {
  await enforceRateLimit(c.env, 'RL_LOGIN', `native-exchange:${clientRatePrefix(c)}`);
  c.header('Cache-Control', 'no-store');
  const ctx = serviceContext(c);
  const binding = readCookie(c, NATIVE_COOKIE);
  clearCookie(c, NATIVE_COOKIE);
  const origin = c.req.header('origin');
  const platform = platformOf(c.req.header('user-agent'));
  const site = c.req.header('sec-fetch-site');
  const form = NativeExchangeFormSchema.safeParse(await c.req.parseBody().catch(() => ({})));
  if (
    (site !== undefined && site !== 'none') ||
    (origin !== undefined && origin !== 'null') ||
    !platform ||
    !form.success
  ) {
    ctx.log.warn('auth.native_refused', { code: 'NATIVE_GUARD' });
    return refusalPage(c, 'NATIVE_CODE_INVALID');
  }
  if (site === undefined) ctx.log.info('auth.native_site_absent', { platform });
  let sessionHash: string | null = null;
  try {
    const result = await exchangeNativeCode(
      ctx,
      { code: form.data.code, verifier: form.data.verifier, platform, binding },
      {
        ipPrefix: ipPrefix(clientIp(c)),
        userAgent: c.req.header('user-agent') ?? null,
        previousCookie: readCookie(c, SESSION_COOKIE),
      },
    );
    sessionHash = await hashSessionCookie(result.session.cookieValue);
    const to = await landingFor(ctx, result.userId, result.roles, result.next, true);
    setSessionCookie(c, result.session.cookieValue, result.session.maxAgeSeconds);
    return c.redirect(to, 303);
  } catch (cause) {
    // No cookie reaches the app on a failure, so a session made on the way would be an orphan.
    if (sessionHash) await revokeOne(ctx, sessionHash);
    if (!(cause instanceof AppError)) throw cause;
    if (cause.code === 'STEP_UP_WRONG_ACCOUNT') return stepUpWrongAccount(c, ctx, null);
    if (isNativeRefusal(cause.code)) return refusalPage(c, cause.code);
    if (!isSignInErrorCode(cause.code)) throw cause;
    ctx.log.info('auth.native_sign_in_refused', { code: cause.code });
    return refusalPage(c, 'NATIVE_CODE_INVALID');
  }
}
