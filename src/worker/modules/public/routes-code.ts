import type { Context } from 'hono';
import { HolderCodeSchema } from '../../../shared/contracts/holder-code.ts';
import { PublicTokenParamSchema } from '../../../shared/contracts/index.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { clientRatePrefix, gateMisses, rateLimit, tokenBucket } from '../../platform/rate-limit.ts';
import {
  assertSameOriginFetch,
  holderCodeNotFound,
  holderLiveCode,
  uniformHolderCode,
} from '../passes/holder-code.ts';
import { svc } from '../passes/http.ts';
import { currentPublicGeneration } from './repo.ts';
import { passForToken } from './service.ts';

/** Not-found answers per network prefix per minute before the code routes refuse: guessing tokens costs this, a holder's own fetches never do. */
export const HOLDER_CODE_MISSES_PER_MINUTE = 60;

/** The limit key of a code route: the token as a digest, the member on the bundle path, and the network prefix, so a forwarded link cannot spend the holder's budget. */
export const holderCodeKey = async (c: Context) => {
  const hash = (await tokenBucket(c.req.param('token') ?? '')).slice(0, 16);
  const passId = c.req.param('passId');
  return `${passId === undefined ? 'p' : 'b'}:${hash}:${passId === undefined ? '' : `${passId}:`}${clientRatePrefix(c)}`;
};

export const HOLDER_CODE_HEADERS = {
  'cache-control': 'private, no-store',
  'x-robots-tag': 'noindex, nofollow',
};

/** GET /p/:token/code: the live web code of a rolling pass; the link of a staff badge never has one. */
export function registerPublicCode(router: ReturnType<typeof createRouter>) {
  router.use(
    '/:token/code',
    gateMisses(HOLDER_CODE_MISSES_PER_MINUTE, { name: 'holder_code.miss' }),
  );
  router.use('/:token/code', rateLimit('RL_HOLDER_CODE', holderCodeKey));
  register(
    router,
    'public',
    {
      method: 'get',
      path: '/{token}/code',
      summary: 'The live code of this pass',
      params: PublicTokenParamSchema,
      response: HolderCodeSchema,
    },
    async (c) => {
      assertSameOriginFetch(c);
      const ctx = svc(c);
      const body = await uniformHolderCode(async () => {
        const pass = await passForToken(ctx, c.req.valid('param').token);
        const live = await holderLiveCode(ctx, pass, { withholdLinked: true });
        if (!(await currentPublicGeneration(ctx.env.DB, pass))) throw holderCodeNotFound();
        return live;
      });
      return c.json(body, 200, HOLDER_CODE_HEADERS);
    },
  );
}
