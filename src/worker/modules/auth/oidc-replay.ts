import type { Context } from 'hono';
import type { OidcFailure } from '../../../shared/copy/sign-in.ts';
import { SESSION_COOKIE } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { type ServiceContext, serviceContext } from '../../platform/service-context.ts';
import { requestTheme } from '../../ssr/head.ts';
import { OIDC_COOKIE, readCookie } from './cookies.ts';
import { landingFor } from './landing.ts';
import { oidcFailurePage } from './pages.ts';

/** Named link-preview fetchers, as whole tokens; a person's browser never sends these. */
const PREVIEW_AGENT =
  /(?<![A-Za-z0-9])(?:facebookexternalhit|facebot|twitterbot|slackbot|discordbot|linkedinbot|telegrambot|whatsapp|applebot|googlebot|bingbot|skypeuripreview)(?![A-Za-z0-9])/i;

/**
 * A request that only looks at the callback URL (a link-preview fetch, a prefetch or prerender) must not
 * spend the one-time flow before the real navigation arrives. A prerender that gets the 204 is discarded
 * and the browser then navigates for real.
 */
export function isPreviewFetch(c: Context<AppBindings>): boolean {
  const purpose = `${c.req.header('sec-purpose') ?? ''} ${c.req.header('purpose') ?? ''}`;
  return (
    /prefetch|prerender|preview/i.test(purpose) ||
    PREVIEW_AGENT.test(c.req.header('user-agent') ?? '')
  );
}

/**
 * A callback with no binding cookie (the first request cleared it) from a browser that already holds
 * a live session goes to the default landing page. It mints nothing and honours no return path: the
 * stored one went with the flow. Null without a live session, so the caller shows its usual page.
 */
export async function replayLanding(c: Context<AppBindings>, ctx: ServiceContext) {
  if (readCookie(c, OIDC_COOKIE)) return null; // a binding still present means a genuine expiry
  const held = readCookie(c, SESSION_COOKIE);
  const session = held ? await c.var.stores.sessions.resolve(held) : null;
  if (!session) return null;
  ctx.log.info('auth.oidc_replay', { code: 'OIDC_REPLAY', userId: session.userId });
  return c.redirect(await landingFor(ctx, session.userId, session.roles, null, true), 302);
}

/** The empty answer for a preview fetch, or null for a real navigation. */
export function previewResponse(c: Context<AppBindings>) {
  if (!isPreviewFetch(c)) return null;
  serviceContext(c).log.info('auth.oidc_preview', { code: 'OIDC_PREVIEW' });
  c.header('Cache-Control', 'no-store');
  return c.body(null, 204);
}

/** A failed round trip: one line and a way back to sign-in that keeps next. */
export function oidcErrorPage(
  c: Context<AppBindings>,
  failure: OidcFailure,
  status: 400 | 502,
  next: string | null,
) {
  return c.html(oidcFailurePage(c.var.nonce, failure, next, requestTheme(c)), status);
}
