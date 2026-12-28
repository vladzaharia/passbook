import type { Context } from 'hono';
import type { SessionResponse } from '../../../shared/contracts/index.ts';
import { knownEmail } from '../../../shared/email.ts';
import { isStrongAmr } from '../../../shared/sign-in.ts';
import { SESSION_COOKIE } from '../../platform/auth.ts';
import { allowOrgSsoSession } from '../../platform/auth-org-scope.ts';
import type { AppBindings } from '../../platform/context.ts';
import { csrfGuard } from '../../platform/csrf.ts';
import { clientIp } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { wantsHtml } from '../../ssr/error-response.ts';
import { requestTheme } from '../../ssr/head.ts';
import { recordAudit } from '../audit/service.ts';
import { privateProfileEnabled } from '../people/profile-rollout.ts';
import { getPlatformSettings } from '../settings/service.ts';
import { endCliTokensOf } from '../workbench/cli-revoke.ts';
import { clearSessionCookie, ipPrefix, readCookie, setNextCookie } from './cookies.ts';
import { loginPath, safeNext } from './next.ts';
import { postLogoutRedirectUri } from './oidc-cimd.ts';
import { discover } from './oidc-client.ts';
import { oidcConfig } from './oidc-handlers.ts';
import { leavingPage } from './pages.ts';
import { findUser } from './service.ts';
import { revokeOne, revokeOrgSsoSessions, revokeSessionsFor } from './sessions.ts';

/** GET /api/v1/session. Never 401: signed-out callers get what the login page needs. */
export async function getSession(c: Context<AppBindings>): Promise<SessionResponse> {
  const ctx = serviceContext(c);
  const cookie = readCookie(c, SESSION_COOKIE);
  allowOrgSsoSession(c);
  const auth = cookie ? await c.var.stores.sessions.resolve(cookie) : null;
  const user = auth ? await findUser(ctx, auth.userId) : null;
  if (auth && user) {
    const expiresAt = 'expiresAt' in auth ? Number(auth.expiresAt) : ctx.clock.now();
    const personal =
      auth.client === 'web' &&
      auth.mode === 'live' &&
      !auth.scopeOrg &&
      !auth.via &&
      !auth.workbench;
    const editing =
      personal &&
      (auth.amr === 'oidc' || auth.amr === 'magic_link') &&
      privateProfileEnabled(ctx, user.id);
    const maintenance = personal && auth.amr === 'oidc' && user.has_profile === 1;
    return {
      authenticated: true,
      user: { id: user.id, name: user.name, primaryEmail: knownEmail(user.primary_email) },
      roles: auth.roles,
      csrfToken: auth.csrfSecret,
      amr: auth.amr,
      ...(editing || maintenance ? { profileEditing: editing } : {}),
      consoleUntil: auth.consoleUntil ?? null,
      authTime: auth.authTime ?? null,
      consoleGroupRequired: c.env.OIDC_CONSOLE_GROUP_REQUIRED === 'true',
      expiresAt,
    };
  }
  const settings = await getPlatformSettings(ctx);
  return {
    authenticated: false,
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY,
    oidcEnabled: oidcConfig(c.env) !== null,
    ssoEnabled: oidcConfig(c.env) !== null,
    magicLinkEnabled: settings['auth.magicLinkEnabled'],
  };
}

async function endSessionUrl(c: Context<AppBindings>): Promise<string | null> {
  const rp = oidcConfig(c.env);
  if (!rp) return null;
  try {
    const ctx = serviceContext(c);
    const { endSessionEndpoint } = await discover(rp, { nowMs: ctx.clock.now(), log: ctx.log });
    if (!endSessionEndpoint) return null;
    const url = new URL(endSessionEndpoint);
    url.searchParams.set('client_id', rp.clientId);
    url.searchParams.set('post_logout_redirect_uri', postLogoutRedirectUri(c.env));
    return url.toString();
  } catch (error) {
    c.var.log.warn('auth.oidc_logout_discovery_failed', { error });
    return null;
  }
}

/**
 * POST /auth/logout[?all=1][&next=]. Revokes this session, or with all=1 every session of the
 * account (only the email-link ones for a caller who signed in by email; CSRF token required, as for any
 * account change), then leaves via Pocket ID when it supports it, a safe next kept in a short-lived cookie
 * (its end-session drops query strings).
 * Without Pocket ID the sign-in URL carries next.
 */
export async function logout(c: Context<AppBindings>) {
  const ctx = serviceContext(c);
  const cookie = readCookie(c, SESSION_COOKIE);
  // An org sign-on session may sign out; `all=1` ends that person's access through its org only.
  allowOrgSsoSession(c);
  const auth = cookie ? await c.var.stores.sessions.resolve(cookie) : null;
  let target = loginPath(c.req.query('next'));
  if (auth) {
    const everywhere = c.req.query('all') === '1';
    if (everywhere) await csrfGuard(c, auth);
    const count = !everywhere
      ? await revokeOne(ctx, auth.sessionId)
      : auth.scopeOrg
        ? await revokeOrgSsoSessions(ctx, auth.userId, auth.scopeOrg)
        : await revokeSessionsFor(ctx, auth.userId, isStrongAmr(auth.amr));
    // Signing out everywhere ends the person's CLI tokens too (a plain sign-out does not). They come from
    // Polaris ID sessions, so an email-only caller leaves them.
    if (everywhere && isStrongAmr(auth.amr))
      await endCliTokensOf(ctx, { userId: auth.userId }, 'sign_out_everywhere');
    await recordAudit(ctx, {
      actorType: 'user',
      actorId: auth.userId,
      action: everywhere ? 'user.sessions_revoke' : 'auth.sign_out',
      targetType: 'user',
      targetId: auth.userId,
      ipPrefix: ipPrefix(clientIp(c)),
      ...(everywhere ? { detail: { count } } : {}),
    });
    const end = auth.amr === 'oidc' ? await endSessionUrl(c) : null;
    if (end) target = end;
    // Only the Pocket ID round trip needs the cookie; any other sign-out drops an older one.
    setNextCookie(c, end ? safeNext(c.req.query('next')) : null);
  }
  clearSessionCookie(c);
  if (c.req.header('accept')?.includes('application/json')) {
    return c.json({ ok: true as const, redirect: target });
  }
  // A form post may not redirect off-site (CSP form-action 'self'): Pocket ID gets a page.
  if (wantsHtml(c) && !target.startsWith('/')) {
    return c.html(leavingPage(c.var.nonce, target, requestTheme(c)));
  }
  return c.redirect(target, 303);
}
