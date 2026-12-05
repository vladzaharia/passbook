import { HolderCodeSchema } from '../../../shared/contracts/holder-code.ts';
import { PublicTokenParamSchema } from '../../../shared/contracts/index.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { gateMisses, rateLimit, tokenBucket } from '../../platform/rate-limit.ts';
import { assertSameOriginFetch, holderLiveCode, uniformHolderCode } from '../passes/holder-code.ts';
import { svc } from '../passes/http.ts';
import { passForToken } from './service.ts';

/** Fetches of a live code per token per minute: a page asks once a step, so this leaves room for reloads. */
export const HOLDER_CODE_MISSES_PER_MINUTE = 60;

/** The limit key of a code route: the capability token, plus the member when the bundle path has one. */
export const holderCodeKey = async (c: { req: { param: (name: string) => string | undefined } }) =>
  `${await tokenBucket(c.req.param('token') ?? '')}:${c.req.param('passId') ?? ''}`;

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
      const body = await uniformHolderCode(async () =>
        holderLiveCode(ctx, await passForToken(ctx, c.req.valid('param').token), {
          withholdLinked: true,
        }),
      );
      return c.json(body, 200, HOLDER_CODE_HEADERS);
    },
  );
}
