import {
  PrintClaimBodySchema,
  PrintClaimGrantParamSchema,
  PrintClaimSchema,
} from '../../../shared/contracts/print-claims.ts';
import { sameOriginOnly } from '../../platform/csrf.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { ASSET_MISSES_PER_MINUTE, gateMisses, rateLimit } from '../../platform/rate-limit.ts';
import { CLAIM_PAGE_HEADERS, renderClaimPage } from '../../ssr/claim-page.ts';
import { requestTheme } from '../../ssr/head.ts';
import { openPersonalizationWindow } from '../apple/repo-personalize-window.ts';
import { appleFileGate, recordCopy } from '../channels/gate.ts';
import { svc } from '../passes/http.ts';
import { serveCurrentPassFile } from '../passes/timed-variant.ts';
import {
  assertGrantSnapshot,
  claimPrint,
  claimRefused,
  googleLocation,
  grantPass,
  markDelivered,
  refusing,
  spendAndDeliver,
  spendGrant,
} from './claims.ts';

/** `/a`: the page a printed ticket's QR opens. It carries no code and reads nothing. */
export const printClaimPageRoutes = createRouter();

register(
  printClaimPageRoutes,
  'public',
  {
    method: 'get',
    path: '/',
    summary: 'Add to phone page for a printed ticket (HTML)',
    public: true,
  },
  (c) =>
    new Response(renderClaimPage(c.var.nonce, requestTheme(c)), { headers: CLAIM_PAGE_HEADERS }),
);

const noStore = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
};

/**
 * `/api/v1/public/print-claims`: the code is the only credential. Every refusal is one 404, and a
 * network that misses often is stopped before any lookup. Nothing here returns or logs the holder link.
 */
export const printClaimRoutes = createRouter();
printClaimRoutes.use('/', sameOriginOnly);
printClaimRoutes.use('/', gateMisses(ASSET_MISSES_PER_MINUTE, { name: 'print-claim.miss' }));
// Per address, not per /24: a venue's Wi-Fi shares one address and one bucket, and the limit still makes guessing a code pointless.
printClaimRoutes.use('/', rateLimit('RL_PRINT_CLAIM'));
// A grant is spent by a GET, so a HEAD or a link prefetch must not reach the handler.
printClaimRoutes.use('/:grant/*', async (c, next) => {
  if (c.req.method !== 'HEAD') return next();
  return new Response(null, { status: 405, headers: { allow: 'GET', ...noStore } });
});
printClaimRoutes.use(
  '/:grant/*',
  gateMisses(ASSET_MISSES_PER_MINUTE, { name: 'print-claim.miss' }),
);
printClaimRoutes.use('/:grant/*', rateLimit('RL_PUBLIC'));

register(
  printClaimRoutes,
  'public',
  {
    method: 'post',
    path: '/',
    summary: 'Claim a printed ticket for a phone',
    body: PrintClaimBodySchema,
    response: PrintClaimSchema,
    public: true,
    codes: ['PRINT_CLAIM_REFUSED', 'PRINT_CLAIM_USED'],
  },
  async (c) => {
    const ctx = svc(c);
    const claimed = await refusing(ctx, () => claimPrint(ctx, c.req.valid('json').code));
    return new Response(JSON.stringify(claimed), {
      headers: { ...noStore, 'content-type': 'application/json' },
    });
  },
);

register(
  printClaimRoutes,
  'public',
  {
    method: 'get',
    path: '/{grant}/pass.pkpass',
    summary: 'Download the pass for a claim',
    params: PrintClaimGrantParamSchema,
    public: true,
    codes: ['PRINT_CLAIM_REFUSED'],
  },
  (c) => {
    const ctx = svc(c);
    const { grant } = c.req.valid('param');
    return refusing(ctx, async () => {
      const snapshot = await grantPass(ctx, grant);
      const { pass } = snapshot;
      await appleFileGate(ctx, pass);
      const response = await serveCurrentPassFile(ctx, pass, c.req.raw);
      try {
        if (response.status !== 200) throw claimRefused();
        await assertGrantSnapshot(ctx, snapshot);
        await spendAndDeliver(ctx, grant);
      } catch (error) {
        await response.body?.cancel();
        throw error;
      }
      await recordCopy(ctx, pass, 'apple');
      await openPersonalizationWindow(ctx, pass);
      return new Response(response.body, {
        status: 200,
        headers: new Headers([...response.headers, ...Object.entries(noStore)]),
      });
    });
  },
);

register(
  printClaimRoutes,
  'public',
  {
    method: 'get',
    path: '/{grant}/google',
    summary: 'Save the pass for a claim to Google Wallet',
    params: PrintClaimGrantParamSchema,
    status: 302,
    public: true,
    codes: ['PRINT_CLAIM_REFUSED'],
  },
  (c) => {
    const ctx = svc(c);
    const { grant } = c.req.valid('param');
    return refusing(ctx, async () => {
      const { pass } = await grantPass(ctx, grant);
      // Spent before the offer is issued: a caller that lost a race gets nothing.
      await spendGrant(ctx, grant);
      const location = await googleLocation(ctx, pass);
      await markDelivered(ctx, grant);
      return new Response(null, { status: 302, headers: { ...noStore, location } });
    });
  },
);
