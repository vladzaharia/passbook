import { PublicBundlePassParamSchema } from '../../../shared/contracts/bundles.ts';
import { HolderCodeSchema } from '../../../shared/contracts/holder-code.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { gateMisses, rateLimit } from '../../platform/rate-limit.ts';
import { assertSameOriginFetch, holderLiveCode, uniformHolderCode } from '../passes/holder-code.ts';
import { svc } from '../passes/http.ts';
import {
  HOLDER_CODE_HEADERS,
  HOLDER_CODE_MISSES_PER_MINUTE,
  holderCodeKey,
} from '../public/routes-code.ts';
import { addablePass, assertBundleMember, bundleForToken } from './public-service.ts';

/** GET /b/:token/:passId/code: the live web code of one rolling member; `addablePass` already refuses a linked staff badge. */
export function registerBundleCode(router: ReturnType<typeof createRouter>) {
  router.use(
    '/:token/:passId/code',
    gateMisses(HOLDER_CODE_MISSES_PER_MINUTE, { name: 'holder_code.miss' }),
  );
  router.use('/:token/:passId/code', rateLimit('RL_HOLDER_CODE', holderCodeKey));
  register(
    router,
    'public',
    {
      method: 'get',
      path: '/{token}/{passId}/code',
      summary: 'The live code of one pass of the bundle',
      params: PublicBundlePassParamSchema,
      response: HolderCodeSchema,
    },
    async (c) => {
      assertSameOriginFetch(c);
      const ctx = svc(c);
      const body = await uniformHolderCode(async () => {
        const p = c.req.valid('param');
        const bundle = await bundleForToken(ctx, p.token);
        const pass = await addablePass(ctx, bundle, p.passId);
        const live = await holderLiveCode(ctx, pass, { withholdLinked: false });
        await assertBundleMember(ctx, bundle, pass);
        return live;
      });
      return c.json(body, 200, HOLDER_CODE_HEADERS);
    },
  );
}
