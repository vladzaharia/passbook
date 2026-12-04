import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  PracticeResetRequestSchema,
  PracticeSignOffRequestSchema,
  PracticeUndoSignOffRequestSchema,
} from '../../../shared/contracts/scan-practice.ts';
import { NotFoundError, UnauthenticatedError } from '../../platform/errors.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, type C } from '../passes/http.ts';
import { getStaff } from './repo-staff.ts';
import { membershipFor, OrgQuery, staffAuthority } from './routes-staff-admin.ts';
import {
  TrainingDetailSchema,
  TrainingListQuerySchema,
  TrainingListSchema,
} from './training-dto.ts';
import {
  changeTraining,
  listTraining,
  type TrainingAction,
  trainingDetail,
} from './training-service.ts';

type Router = ReturnType<typeof createRouter>;

/** The person in this org, and the caller's authority: Staff read to look, Staff edit to change. */
async function target(c: C, orgId: string, id: string, write: boolean) {
  const ctx = serviceContext(c);
  const auth = authOf(c);
  if (auth.kind !== 'session') throw new UnauthenticatedError();
  const staff = await getStaff(ctx.env.DB, orgId, id);
  if (!staff || !(await membershipFor(ctx, auth, staff.orgId)))
    throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
  const authority = await staffAuthority(
    ctx,
    auth,
    staff.orgId,
    write ? 'scanning:manage' : 'scanning:read',
  );
  return {
    ctx,
    authority,
    staff: {
      id: staff.id,
      orgId: staff.orgId,
      name: staff.name,
      role: staff.role,
      disabled_at: staff.disabledAt,
    },
  };
}

const CHANGES = [
  ['sign-off', 'signoff', 'Sign a person off on rounds', PracticeSignOffRequestSchema],
  [
    'undo-sign-off',
    'signoff_undo',
    'Undo a person’s sign-off on rounds',
    PracticeUndoSignOffRequestSchema,
  ],
  ['reset-practice', 'reset', 'Reset a person’s practice on rounds', PracticeResetRequestSchema],
] as const;

/** Staff training, console side: the Trained column, one person's detail, sign-off, undo and reset. Session only. */
export function registerTrainingAdmin(router: Router): void {
  register(
    router,
    'scan-staff',
    {
      method: 'get',
      path: '/training',
      summary: 'Staff training state per person, with the Trained filters',
      query: TrainingListQuerySchema,
      response: TrainingListSchema,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const auth = authOf(c);
      const { orgId, ...query } = c.req.valid('query');
      if (auth.kind !== 'session' || !(await membershipFor(ctx, auth, orgId)))
        return c.json({ items: [] });
      await staffAuthority(ctx, auth, orgId, 'scanning:read');
      return c.json(await listTraining(ctx, orgId, query));
    },
  );
  register(
    router,
    'scan-staff',
    {
      method: 'get',
      path: '/{id}/training',
      summary: 'One staff member’s training progress and sign-offs',
      params: IdParamSchema,
      query: OrgQuery,
      response: TrainingDetailSchema,
    },
    async (c) => {
      const t = await target(c, c.req.valid('query').orgId, c.req.valid('param').id, false);
      return c.json(await trainingDetail(t.ctx, t.staff));
    },
  );
  for (const [path, action, summary, body] of CHANGES) {
    const act: TrainingAction = action;
    register(
      router,
      'scan-staff',
      {
        method: 'post',
        path: `/{id}/training/${path}`,
        summary,
        params: IdParamSchema,
        query: OrgQuery,
        body,
        response: TrainingDetailSchema,
      },
      async (c) => {
        const t = await target(c, c.req.valid('query').orgId, c.req.valid('param').id, true);
        return c.json(
          await changeTraining(t.ctx, t.authority, t.staff, act, c.req.valid('json').rounds),
        );
      },
    );
  }
}
