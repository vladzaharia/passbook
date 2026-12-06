import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  TrainingSetupSaveSchema,
  TrainingSetupStateSchema,
} from '../../../shared/contracts/scan-training-setup.ts';
import { modeOf } from '../../platform/auth.ts';
import { ForbiddenError, UnauthenticatedError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf } from '../passes/http.ts';
import { writer } from './routes-sessions-key.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { sessionAuthority } from './target-authority.ts';
import { saveTrainingSetup, trainingSetupState } from './training-setup.ts';

type Router = ReturnType<typeof createRouter>;

const AUTH = { human: true, requestMode: true } as const;

/** A session's saved Print staff kit choices. A person in the Console; a key cannot. */
export function registerTrainingSetupRoutes(router: Router): void {
  register(
    router,
    'scanners',
    {
      method: 'get',
      path: '/{id}/training-setup',
      summary: 'The saved staff kit setup for a session',
      auth: AUTH,
      params: IdParamSchema,
      response: TrainingSetupStateSchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const auth = authOf(c);
      if (auth.kind !== 'session') throw new UnauthenticatedError();
      const row = await loadScanningSession(ctx, c.req.valid('param').id, modeOf(auth));
      await sessionAuthority(ctx, auth, row.org_id, 'scanning:read');
      return c.json(await trainingSetupState(ctx, row));
    },
  );
  register(
    router,
    'scanners',
    {
      method: 'put',
      path: '/{id}/training-setup',
      summary: 'Save the staff kit setup for a session',
      auth: AUTH,
      params: IdParamSchema,
      body: TrainingSetupSaveSchema,
      response: TrainingSetupStateSchema,
    },
    async (c) => {
      const w = await writer(c, c.req.valid('param').id);
      if (w.authority.kind !== 'session') throw new ForbiddenError();
      return c.json(await saveTrainingSetup(w.ctx, w.row, w.actorId, c.req.valid('json')));
    },
  );
}
