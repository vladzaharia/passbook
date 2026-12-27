import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  DeskPermissionsSchema,
  UpdateDeskPermissionsSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';
import { modeOf } from '../../platform/auth.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { authOf } from '../passes/http.ts';
import { readDeskPermissions, setDeskPermissions } from '../people/repo-desk-permissions.ts';
import { authorizedStaff, OrgQuery } from './routes-staff-access.ts';

export function registerDeskPermissions(routes: ReturnType<typeof createRouter>) {
  register(
    routes,
    'scan-staff',
    {
      method: 'get',
      path: '/{id}/desk-permissions',
      summary: 'Get Test desk permissions',
      auth: { human: true, requestMode: true, capability: 'scanning:manage' },
      params: IdParamSchema,
      query: OrgQuery,
      response: DeskPermissionsSchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const auth = authOf(c);
      if (auth.kind !== 'session' || modeOf(auth) !== 'test') throw new ForbiddenError();
      const { staff } = await authorizedStaff(
        ctx,
        auth,
        c.req.valid('query').orgId,
        c.req.valid('param').id,
      );
      const value = await readDeskPermissions(ctx.env.DB, staff.orgId, staff.id);
      return c.json(
        value
          ? {
              mayOpen: !!value.mayOpen,
              mayReset: !!value.mayReset,
              maySkip: !!value.maySkip,
              mayCard: !!value.mayCard,
              revision: value.revision,
            }
          : { mayOpen: false, mayReset: false, maySkip: false, revision: 0 },
      );
    },
  );
  register(
    routes,
    'scan-staff',
    {
      method: 'put',
      path: '/{id}/desk-permissions',
      summary: 'Set Test desk permissions',
      auth: {
        human: true,
        requestMode: true,
        capability: 'scanning:manage',
        stepUp: { maxAgeSec: STEP_UP_SECONDS },
      },
      params: IdParamSchema,
      query: OrgQuery,
      body: UpdateDeskPermissionsSchema,
      response: DeskPermissionsSchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const auth = authOf(c);
      if (auth.kind !== 'session' || modeOf(auth) !== 'test') throw new ForbiddenError();
      const { staff, authority } = await authorizedStaff(
        ctx,
        auth,
        c.req.valid('query').orgId,
        c.req.valid('param').id,
      );
      return c.json(await setDeskPermissions(ctx, authority, staff.id, c.req.valid('json')));
    },
  );
}
