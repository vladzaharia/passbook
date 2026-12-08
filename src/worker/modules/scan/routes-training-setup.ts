import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  TrainingFactsQuerySchema,
  TrainingSetupSaveSchema,
  TrainingSetupStateSchema,
} from '../../../shared/contracts/scan-training-setup.ts';
import { modeOf } from '../../platform/auth.ts';
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, tenantAuthorityOf } from '../passes/http.ts';
import { writer } from './routes-sessions-key.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { sessionAuthority } from './target-authority.ts';
import { trainingFacts } from './training-facts.ts';
import { saveTrainingSetup, trainingSetupState } from './training-setup.ts';

type Router = ReturnType<typeof createRouter>;

const READ = { scope: 'scan-setup:read', orgSso: 'scoped' } as const;
const WRITE = { scope: 'scanning:write', capability: 'scanning:manage', orgSso: 'scoped' } as const;

/** A session's saved Print staff kit choices. A person in the Console, or an org-bound key; only a person marks the kit printed. */
export function registerTrainingSetupRoutes(router: Router): void {
  register(
    router,
    'scanners',
    {
      method: 'get',
      path: '/{id}/training-setup',
      summary: 'The saved staff kit setup for a session',
      auth: READ,
      params: IdParamSchema,
      query: TrainingFactsQuerySchema,
      response: TrainingSetupStateSchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const auth = authOf(c);
      if (auth.kind !== 'session' && auth.kind !== 'api_key') throw new UnauthenticatedError();
      const row = await loadScanningSession(ctx, c.req.valid('param').id, modeOf(auth));
      if (auth.kind === 'api_key') {
        if (auth.orgId !== row.org_id)
          throw new NotFoundError('Scanning session not found.', 'SCANNING_SESSION_NOT_FOUND');
        const authority = await tenantAuthorityOf(ctx, auth, row.org_id, 'scanning:read');
        if (authority.kind !== 'api_key') throw new ForbiddenError();
      } else await sessionAuthority(ctx, auth, row.org_id, 'scanning:read');
      const state = await trainingSetupState(ctx, row);
      return c.json(
        c.req.valid('query').facts ? { ...state, facts: await trainingFacts(ctx, row) } : state,
      );
    },
  );
  register(
    router,
    'scanners',
    {
      method: 'put',
      path: '/{id}/training-setup',
      summary: 'Save the staff kit setup for a session',
      auth: WRITE,
      params: IdParamSchema,
      body: TrainingSetupSaveSchema,
      response: TrainingSetupStateSchema,
    },
    async (c) => {
      const body = c.req.valid('json');
      const w = await writer(c, c.req.valid('param').id);
      const byKey = w.authority.kind === 'api_key';
      if (byKey && body.printed)
        throw new ForbiddenError('Only a signed-in person can mark the kit printed.');
      const actor = { type: byKey ? ('api_key' as const) : ('user' as const), id: w.actorId };
      return c.json(await saveTrainingSetup(w.ctx, w.row, actor, body));
    },
  );
}
