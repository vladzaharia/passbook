import type { Context } from 'hono';
import { PublicTokenParamSchema } from '../../../shared/contracts/public.ts';
import { revealToken } from '../../platform/capability-token.ts';
import type { AppBindings } from '../../platform/context.ts';
import { sameOriginOnly } from '../../platform/csrf.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { ASSET_MISSES_PER_MINUTE, gateMisses, rateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { errorSeen } from '../../ssr/error-response.ts';
import { requestTheme } from '../../ssr/head.ts';
import { hostedPage, postButton } from '../../ssr/hosted.ts';
import { renderNotFoundPage } from '../../ssr/pass-page.tsx';
import { escapeHtml } from '../../ssr/theme.ts';
import { openHandoff, peekHandoff } from '../kiosk/repo-handoffs.ts';
import { PAGE_HEADERS } from './routes.ts';
import { isTokenShape } from './service.ts';

/**
 * /h: a walk-in's one-time link from the kiosk's QR. A GET only shows a page that posts itself: link
 * checkers, previews and HEAD probes never use the link. The POST hands the phone to the pass page, once.
 * The GET looks nothing up, so a dead link answers like a live one until the POST.
 */
export const handoffRoutes = createRouter();
handoffRoutes.use('/:token', async (c, next) =>
  c.req.method === 'HEAD' ? c.body(null, 405, { allow: 'GET, POST' }) : next(),
);
// Probing is charged per network prefix, and every request per IP, with the tier of the pass page.
handoffRoutes.use('/:token', gateMisses(ASSET_MISSES_PER_MINUTE));
handoffRoutes.use('/:token', rateLimit('RL_PUBLIC'));
handoffRoutes.use('/:token', sameOriginOnly);

// Unknown, malformed, used, revoked, expired, voided and inactive-org links all end here, with one page.
const refused = (c: Context<AppBindings>) =>
  new Response(renderNotFoundPage(c.var.nonce, requestTheme(c), { drop: true, ...errorSeen(c) }), {
    status: 404,
    headers: PAGE_HEADERS,
  });

register(
  handoffRoutes,
  'public',
  {
    method: 'get',
    path: '/{token}',
    summary: 'Page that opens a kiosk handoff link',
    params: PublicTokenParamSchema,
    public: true,
  },
  (c) => {
    const { token } = c.req.valid('param');
    if (!isTokenShape(token)) return refused(c);
    const html = hostedPage({
      nonce: c.var.nonce,
      theme: requestTheme(c),
      title: 'Open your pass',
      art: 'confirm',
      body: postButton(`/h/${escapeHtml(token)}`, 'Open'),
      after: `<script nonce="${c.var.nonce}">document.forms[0].submit()</script>`,
    });
    return new Response(html, { status: 200, headers: PAGE_HEADERS });
  },
);

register(
  handoffRoutes,
  'public',
  {
    method: 'post',
    path: '/{token}',
    summary: 'Open a kiosk handoff link once',
    params: PublicTokenParamSchema,
    status: 303,
    public: true,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const { token } = c.req.valid('param');
    if (!isTokenShape(token)) return refused(c);
    const link = await peekHandoff(ctx.env.DB, await sha256Hex(token), ctx.clock.now());
    if (!link) return refused(c);
    // Reveal before the conditional UPDATE: a failure here leaves the link unused.
    let passToken: string;
    try {
      passToken = await revealToken(
        ctx.env,
        'pass',
        link.pass_id,
        link.org_id,
        link.download_token,
      );
    } catch {
      ctx.log.error('kiosk.handoff.unsealed', {
        code: 'KIOSK_HANDOFF_UNSEALED',
        orgId: link.org_id,
        scannerId: link.scanner_id,
        id: link.id,
      });
      return refused(c);
    }
    if (!(await openHandoff(ctx.env.DB, link.id, ctx.clock.now()))) return refused(c);
    ctx.log.info('kiosk.handoff.opened', {
      orgId: link.org_id,
      scannerId: link.scanner_id,
      passId: link.pass_id,
      id: link.id,
    });
    return new Response(null, {
      status: 303,
      headers: { location: `/p/${passToken}`, 'cache-control': 'no-store' },
    });
  },
);
