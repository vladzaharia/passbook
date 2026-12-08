import type { Context } from 'hono';
import type { OidcFailure } from '../../../shared/copy/sign-in.ts';
import { SESSION_COOKIE } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requestTheme } from '../../ssr/head.ts';
import { readCookie } from './cookies.ts';
import { landingFor } from './landing.ts';
import { oidcFailurePage } from './pages.ts';

/** Link-preview and crawler user agents; a person's browser never sends these. */
const PREVIEW_AGENT =
  /facebookexternalhit|facebot|twitterbot|slackbot|discordbot|linkedinbot|whatsapp|telegrambot|applebot|skypeuripreview|bot\b|crawler|spider/i;

/**
 * A request that only looks at the callback URL (a link-preview fetch, a prefetch or prerender) must not
 * spend the one-time flow before the real navigation arrives.
 */
function isPreviewFetch(c: Context<AppBindings>): boolean {
  const purpose = `${c.req.header('sec-purpose') ?? ''} ${c.req.header('purpose') ?? ''}`;
  return (
    /prefetch|prerender|preview/i.test(purpose) ||
    PREVIEW_AGENT.test(c.req.header('user-agent') ?? '')
  );
}

/**
 * A callback whose flow is gone (a second request with the same state) from a browser that already holds
 * a live session goes to the default landing page. It mints nothing and honours no return path: the
 * stored one went with the flow. Null without a live session, so the caller shows its usual page.
 */
export async function replayLanding(c: Context<AppBindings>, ctx: ServiceContext) {
  const held = readCookie(c, SESSION_COOKIE);
  const session = held ? await c.var.stores.sessions.resolve(held) : null;
  if (!session) return null;
  ctx.log.info('auth.oidc_replay', { code: 'OIDC_REPLAY', userId: session.userId });
  return c.redirect(await landingFor(ctx, session.userId, session.roles, null, true), 302);
}

/** The empty answer for a preview fetch, or null for a real navigation. */
export function previewResponse(c: Context<AppBindings>) {
  if (!isPreviewFetch(c)) return null;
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
