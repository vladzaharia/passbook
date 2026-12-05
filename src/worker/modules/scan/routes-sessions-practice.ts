import { z } from 'zod';
import { IdParamSchema } from '../../../shared/contracts/common.ts';
import { RequirePracticeSchema } from '../../../shared/contracts/scan-practice.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { writer } from './routes-sessions-key.ts';
import { setSessionRequirePractice } from './session-require-practice.ts';

type Router = ReturnType<typeof createRouter>;

const AUTH = { scope: 'scanning:write', capability: 'scanning:manage' } as const;
const BodySchema = z.object({ requirePractice: RequirePracticeSchema });

/** Set whether staff must practise before a live sign-in. A person in the Console; a key cannot. */
export function registerSessionRequirePractice(router: Router): void {
  register(
    router,
    'scanners',
    {
      method: 'put',
      path: '/{id}/require-practice',
      summary: 'Set whether staff must practise before signing in on a live session',
      auth: AUTH,
      params: IdParamSchema,
      body: BodySchema,
      response: BodySchema,
    },
    async (c) => {
      const w = await writer(c, c.req.valid('param').id);
      if (w.authority.kind !== 'session') throw new ForbiddenError();
      return c.json(
        await setSessionRequirePractice(
          w.ctx,
          w.actorId,
          w.row.id,
          w.authority,
          c.req.valid('json').requirePractice,
        ),
      );
    },
  );
}
