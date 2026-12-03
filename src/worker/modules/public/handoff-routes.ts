import { PublicTokenParamSchema } from '../../../shared/contracts/public.ts';
import { revealToken } from '../../platform/capability-token.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { ASSET_MISSES_PER_MINUTE, gateMisses, rateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requestTheme } from '../../ssr/head.ts';
import { renderNotFoundPage } from '../../ssr/pass-page.tsx';
import { handoffPass, openHandoff } from '../kiosk/repo-handoffs.ts';
import { PAGE_HEADERS } from './routes.ts';
import { isTokenShape } from './service.ts';

/** /h: a walk-in's one-time link from the kiosk's QR. It hands the phone to the pass page, once. */
export const handoffRoutes = createRouter();
// Probing is charged per network prefix, and every open per IP, with the tier of the pass page.
handoffRoutes.use('/:token', gateMisses(ASSET_MISSES_PER_MINUTE));
handoffRoutes.use('/:token', rateLimit('RL_PUBLIC'));

register(
  handoffRoutes,
  'public',
  {
    method: 'get',
    path: '/{token}',
    summary: 'Open a kiosk handoff link once',
    params: PublicTokenParamSchema,
    status: 303,
    public: true,
  },
  async (c) => {
    const ctx = serviceContext(c);
    // Unknown, malformed, used, revoked, expired, voided and inactive-org links all end here, with one page.
    const refused = () =>
      new Response(renderNotFoundPage(c.var.nonce, requestTheme(c), { drop: true }), {
        status: 404,
        headers: PAGE_HEADERS,
      });
    const { token } = c.req.valid('param');
    if (!isTokenShape(token)) return refused();
    const opened = await openHandoff(ctx.env.DB, await sha256Hex(token), ctx.clock.now());
    if (!opened) return refused();
    const pass = await handoffPass(ctx.env.DB, opened.pass_id);
    if (!pass) return refused();
    let passToken: string;
    try {
      passToken = await revealToken(ctx.env, 'pass', pass.id, pass.org_id, pass.download_token);
    } catch {
      ctx.log.error('kiosk.handoff.unsealed', {
        code: 'KIOSK_HANDOFF_UNSEALED',
        orgId: opened.org_id,
        scannerId: opened.scanner_id,
        id: opened.id,
      });
      return refused();
    }
    ctx.log.info('kiosk.handoff.opened', {
      orgId: opened.org_id,
      scannerId: opened.scanner_id,
      passId: opened.pass_id,
      id: opened.id,
    });
    return new Response(null, {
      status: 303,
      headers: { location: `/p/${passToken}`, 'cache-control': 'no-store' },
    });
  },
);
