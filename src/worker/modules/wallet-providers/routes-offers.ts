import type { Context } from 'hono';
import { z } from 'zod';
import { PublicTokenParamSchema } from '../../../shared/contracts/public.ts';
import type { AppBindings } from '../../platform/context.ts';
import { sameOriginOnly } from '../../platform/csrf.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { rateLimit } from '../../platform/rate-limit.ts';
import { svc } from '../passes/http.ts';
import { linkedConfirmPage } from '../passes/linked-confirm.ts';
import { spendLinkUse } from '../passes/linked-delivery.ts';
import { passForToken } from '../public/service.ts';
import { issueWalletOffer, redeemSamsungOffer } from './offers.ts';
import { assertWalletProviderEnabled } from './provider-policy.ts';

/** Mount at /p alongside the public pass routes. */
export const walletOfferRoutes = createRouter();

walletOfferRoutes.use('/:token/wallet/:provider', rateLimit('RL_PUBLIC'));
walletOfferRoutes.use('/wallet/samsung/:offer', rateLimit('RL_PUBLIC'));

const headers = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
};

/** A staff badge pass saves once per link: the offer is issued, or the use is given back. */
async function offer(c: Context<AppBindings>, token: string, provider: 'google' | 'samsung') {
  const ctx = svc(c);
  assertWalletProviderEnabled(provider);
  const giveBack = await spendLinkUse(ctx, await passForToken(ctx, token), provider);
  const location = await issueWalletOffer(ctx, token, provider).catch(async (error) => {
    await giveBack();
    throw error;
  });
  return new Response(null, { status: 302, headers: { ...headers, location } });
}

register(
  walletOfferRoutes,
  'public',
  {
    method: 'get',
    path: '/{token}/wallet/{provider}',
    summary: 'Add a pass to a native wallet',
    params: PublicTokenParamSchema.extend({ provider: z.enum(['google', 'samsung']) }),
    status: 302,
  },
  async (c) => {
    const { token, provider } = c.req.valid('param');
    const ctx = svc(c);
    assertWalletProviderEnabled(provider);
    const pass = await passForToken(ctx, token);
    // A staff badge pass saves only on a POST from its confirm page: a GET spends nothing.
    return (
      (await linkedConfirmPage(ctx, c, pass, 'Save to Wallet')) ?? (await offer(c, token, provider))
    );
  },
);

walletOfferRoutes.post('/:token/wallet/:provider', sameOriginOnly, async (c) => {
  const provider = c.req.param('provider');
  if (provider !== 'google' && provider !== 'samsung') throw new NotFoundError('Not found.');
  return offer(c, c.req.param('token') ?? '', provider);
});

register(
  walletOfferRoutes,
  'public',
  {
    method: 'get',
    path: '/wallet/samsung/{offer}',
    summary: 'Open a Samsung Wallet offer',
    params: z.object({ offer: z.string().min(1).max(256) }),
    status: 302,
  },
  async (c) => {
    const location = await redeemSamsungOffer(svc(c), c.req.valid('param').offer);
    return new Response(null, { status: 302, headers: { ...headers, location } });
  },
);
