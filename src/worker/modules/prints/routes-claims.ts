import {
  PrintClaimBodySchema,
  PrintClaimGrantParamSchema,
  PrintClaimSchema,
} from '../../../shared/contracts/print-claims.ts';
import { sameOriginOnly } from '../../platform/csrf.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import {
  ASSET_MISSES_PER_MINUTE,
  clientRatePrefix,
  gateMisses,
  rateLimit,
} from '../../platform/rate-limit.ts';
import { CLAIM_PAGE_HEADERS, renderClaimPage } from '../../ssr/claim-page.ts';
import { requestTheme } from '../../ssr/head.ts';
import { appleFileGate, recordCopy } from '../channels/gate.ts';
import { svc } from '../passes/http.ts';
import { serveCurrentPassFile } from '../passes/timed-variant.ts';
import { claimPrint, googleLocation, grantPass, spendGrant } from './claims.ts';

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

/**
 * `/api/v1/public/print-claims`: the code is the only credential. Every refusal is one 404, and a
 * network that misses often is stopped before any lookup. Nothing here returns or logs the holder link.
 */
export const printClaimRoutes = createRouter();
printClaimRoutes.use('/', sameOriginOnly);
printClaimRoutes.use('/', gateMisses(ASSET_MISSES_PER_MINUTE, { name: 'print-claim.miss' }));
printClaimRoutes.use('/', rateLimit('RL_PRINT_CLAIM', clientRatePrefix));
printClaimRoutes.use(
  '/:grant/*',
  gateMisses(ASSET_MISSES_PER_MINUTE, { name: 'print-claim.miss' }),
);
printClaimRoutes.use('/:grant/*', rateLimit('RL_PUBLIC'));

const noStore = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
};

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
    codes: ['PRINT_CLAIM_REFUSED'],
  },
  async (c) =>
    new Response(JSON.stringify(await claimPrint(svc(c), c.req.valid('json').code)), {
      headers: { ...noStore, 'content-type': 'application/json' },
    }),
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
  async (c) => {
    const ctx = svc(c);
    const { grant } = c.req.valid('param');
    const pass = await grantPass(ctx, grant);
    await appleFileGate(ctx, pass);
    const response = await serveCurrentPassFile(ctx, pass, c.req.raw);
    if (response.status !== 200) return response;
    try {
      await spendGrant(ctx, grant);
    } catch (error) {
      await response.body?.cancel();
      throw error;
    }
    await recordCopy(ctx, pass, 'apple');
    return new Response(response.body, {
      status: 200,
      headers: new Headers([...response.headers, ...Object.entries(noStore)]),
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
  async (c) => {
    const ctx = svc(c);
    const { grant } = c.req.valid('param');
    const location = await googleLocation(ctx, await grantPass(ctx, grant));
    await spendGrant(ctx, grant);
    return new Response(null, { status: 302, headers: { ...noStore, location } });
  },
);
