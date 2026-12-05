import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { MARKETING_ASSETS, MARKETING_PATHS } from '../../../shared/marketing.ts';
import { TURNSTILE_ACCESS_ACTION } from '../../../shared/turnstile.ts';
import { resolveSessionIfInScope } from '../../platform/app-session-scope.ts';
import { SESSION_COOKIE } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { notFoundHandler } from '../../platform/error-handler.ts';
import { marketingContentSecurityPolicy, staticAsset } from '../../platform/security-headers.ts';
import { asBrowserPage } from '../../ssr/error-response.ts';

type Ctx = Context<AppBindings>;
type Address = keyof typeof MARKETING_ASSETS;

/**
 * Every site page loads its own entry: the hashed /assets/marketing-* file in a build, the module
 * under src/web/marketing/pages in `vite dev`. The app's shell loads neither.
 */
const PAGE_MARKS = ['/assets/marketing-', '/src/web/marketing/pages/'];

/**
 * The built page for an address, or null when the build has none. A missing file would come back
 * as the app's shell (the asset layer's SPA fallback), which must not be served as a site page.
 */
export async function builtPage(
  c: Ctx,
  address: Address,
): Promise<{ html: string; etag: string | null } | null> {
  const asset = new URL(MARKETING_ASSETS[address], c.req.url);
  const res = await c.env.ASSETS.fetch(new Request(asset));
  if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('text/html')) return null;
  const html = await res.text();
  return PAGE_MARKS.some((mark) => html.includes(mark))
    ? { html, etag: res.headers.get('etag') }
    : null;
}

export function pageResponse(
  c: Ctx,
  page: { html: string | ReadableStream; etag: string | null },
  headers: Record<string, string>,
  options: { turnstile?: boolean } = {},
): Response {
  const out = new Response(c.req.method === 'HEAD' ? null : page.html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': marketingContentSecurityPolicy(options),
      'x-robots-tag': 'index, follow',
      ...headers,
    },
  });
  if (page.etag && headers['cache-control']?.startsWith('public'))
    out.headers.set('etag', page.etag);
  return out;
}

/** A page the build lacks is a 404, never the app shell the asset layer falls back to. */
export const notBuilt = async (c: Ctx) => asBrowserPage(c, notFoundHandler(c));

/** /door, /blueprints, /build and /access: public, cached for five minutes. */
export async function marketingPage(c: Ctx, address: Address): Promise<Response> {
  const page = await builtPage(c, address);
  if (!page) return await notBuilt(c);
  return pageResponse(c, page, { 'cache-control': 'public, max-age=300, no-transform' });
}

/** /access: the form page with the Turnstile widget's site key and action, and the CSP that admits it. */
export async function accessPage(c: Ctx): Promise<Response> {
  const page = await builtPage(c, MARKETING_PATHS.access);
  if (!page) return await notBuilt(c);
  const rewritten = new HTMLRewriter()
    .on('#acc-turnstile', {
      element: (el) => {
        el.setAttribute('data-sitekey', c.env.TURNSTILE_SITE_KEY);
        el.setAttribute('data-action', TURNSTILE_ACCESS_ACTION);
      },
    })
    .transform(new Response(page.html));
  return pageResponse(
    c,
    { html: rewritten.body ?? '', etag: page.etag },
    { 'cache-control': 'public, max-age=300, no-transform' },
    { turnstile: true },
  );
}

/**
 * Whether the request's session cookie names a live session. A failed read counts as signed in:
 * the shell's own guard then decides, and a database blip never shows a signed-in person Home.
 */
async function signedIn(c: Ctx, cookie: string): Promise<boolean> {
  try {
    return (await resolveSessionIfInScope(c, cookie)) !== null;
  } catch (error) {
    c.var.log.error('marketing.session_check_failed', {
      code: 'SESSION_CHECK_FAILED',
      error: error instanceof Error ? error.name : 'unknown',
    });
    return true;
  }
}

/**
 * `/`: the app's shell for a signed-in visitor, Home for everyone else. A cookie whose session
 * has expired or been signed out is Home too, and the response clears it.
 */
export async function homePage(c: Ctx): Promise<Response> {
  // no-transform keeps the zone from injecting Cloudflare's analytics beacon, which the marketing CSP refuses.
  const cacheControl = 'private, no-cache, no-transform';
  const cookie = getCookie(c, SESSION_COOKIE);
  if (cookie && (await signedIn(c, cookie))) {
    const shell = await c.env.ASSETS.fetch(c.req.raw);
    const out = new Response(c.req.method === 'HEAD' ? null : shell.body, shell);
    out.headers.set('cache-control', cacheControl);
    out.headers.append('vary', 'Cookie');
    return staticAsset(out);
  }
  const page = await builtPage(c, MARKETING_PATHS.home);
  if (!page) return await notBuilt(c);
  const out = pageResponse(c, page, { 'cache-control': cacheControl, vary: 'Cookie' });
  if (cookie) out.headers.append('set-cookie', `${SESSION_COOKIE}=; Max-Age=0; Path=/; Secure`);
  return out;
}

/**
 * `/access/sent`: the request page after a send, for a form post without script. The same asset
 * with the form hidden, the done panel shown, the ticket marked sent and the Buddy tucking a pass.
 */
export async function accessSentPage(c: Ctx): Promise<Response> {
  const page = await builtPage(c, MARKETING_PATHS.access);
  if (!page) return await notBuilt(c);
  const rewritten = new HTMLRewriter()
    .on('#acc-form', {
      element: (el) => {
        el.setAttribute('hidden', '');
      },
    })
    .on('#acc-done', {
      element: (el) => {
        el.removeAttribute('hidden');
      },
    })
    .on('#acc-ticket', {
      element: (el) => {
        el.setAttribute('class', `${el.getAttribute('class') ?? ''} sent`.trim());
      },
    })
    .on('#acc-buddy', {
      element: (el) => {
        el.setAttribute('data-buddy', 'tuck');
      },
    })
    .transform(new Response(page.html));
  return pageResponse(
    c,
    { html: rewritten.body ?? '', etag: null },
    {
      // no-transform: as for Home, the zone must not inject the analytics beacon.
      'cache-control': 'no-store, no-transform',
      'x-robots-tag': 'noindex, nofollow',
    },
  );
}
