import { HolderCodeSchema } from '../../../shared/contracts/holder-code.ts';
import { IdParamSchema } from '../../../shared/contracts/index.ts';
import { currentUserId } from '../../platform/auth.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { rateLimit } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import {
  assertSameOriginFetch,
  holderCodeNotFound,
  holderLiveCode,
  uniformHolderCode,
} from '../passes/holder-code.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { HOLDER_CODE_HEADERS } from '../public/routes-code.ts';
import { assertOwnerPass } from './presentation.ts';

/** GET /me/passes/:id/code: the live web code of one of my rolling passes. */
export function registerMyCode(router: ReturnType<typeof createRouter>) {
  router.use(
    '/passes/:id/code',
    rateLimit('RL_HOLDER_CODE', (c) => `me:${currentUserId(c)}:${c.req.param('id')}`),
  );
  register(
    router,
    'me',
    {
      method: 'get',
      path: '/passes/{id}/code',
      summary: 'The live code of one of my passes',
      params: IdParamSchema,
      response: HolderCodeSchema,
    },
    async (c) => {
      assertSameOriginFetch(c);
      const ctx = serviceContext(c);
      const userId = currentUserId(c);
      const body = await uniformHolderCode(async () => {
        const pass = await getPass(ctx.env.DB, c.req.valid('param').id);
        if (!pass || pass.ownerUserId !== userId) throw holderCodeNotFound();
        await assertOwnerPass(ctx, userId, pass);
        const live = await holderLiveCode(ctx, pass, { withholdLinked: false });
        await assertOwnerPass(ctx, userId, pass);
        return live;
      });
      return c.json(body, 200, HOLDER_CODE_HEADERS);
    },
  );
}
