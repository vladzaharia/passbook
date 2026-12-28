import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { IdSchema, pageOf } from '../../../shared/contracts/common.ts';
import {
  CreateTagJobSchema,
  TagDeviceQuerySchema,
  TagDeviceSchema,
  TagJobSchema,
} from '../../../shared/contracts/nfc-tag-jobs.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { verifiedScopes } from '../../platform/auth-capability.ts';
import type { AppBindings } from '../../platform/context.ts';
import { ForbiddenError, UnauthenticatedError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { requireAdministrator } from '../credential-offline/record-keys.ts';
import { getOrgAccess } from '../orgs/access.ts';
import { orgActorOf } from '../orgs/org-actor.ts';
import { type C, tenantAuthorityOf } from '../passes/http.ts';
import { orgOf } from '../scan/key-credentials.ts';
import { passFacts } from './repo-tag-bindings.ts';
import { jobScopeOf } from './repo-tag-jobs.ts';
import { actingIn, CONSOLE, keyReachesPass, orgNotFound, passNotFound } from './route-access.ts';
import { listTagDevices } from './tag-devices.ts';
import { createTagJob } from './tag-jobs.ts';
import { cancelTagJob, getTagJob, takeOverTagJob } from './tag-jobs-actions.ts';
import { jobNotFound } from './tag-jobs-view.ts';

const TAG = 'nfc-tags';
const IdParam = z.object({ id: IdSchema });
const OrgQuery = z.object({ orgId: IdSchema.optional() });
/** No `capability`: the scope per kind and the role are proven in `acting`, which holds both rules. */
const JOB_AUTH = {
  scope: ['nfc:write', 'nfc:keys'],
  feature: { key: 'nfc', atLeast: 'basic' },
  templateScoped: true,
} as const;

/** The key as the scope this kind needs: `nfc:keys` for a rekey, `nfc:write` for the rest. A key without it is refused. */
function asScope(auth: AuthContext, kind: 'rekey' | 'other'): AuthContext {
  if (auth.kind !== 'api_key') return auth;
  const want = kind === 'rekey' ? 'nfc:keys' : 'nfc:write';
  if (!auth.scopes.includes(want))
    throw new ForbiddenError('This key lacks the scope this job needs.', 'MISSING_SCOPE');
  const copy = { ...auth };
  verifiedScopes.set(copy, want);
  return copy;
}

/**
 * The caller in an org, for a job of this kind: a console session (a rekey needs `scanning:manage`, the rest
 * `passes:operate`), or a key of the org (a rekey is a live `nfc:keys` key, the rest `nfc:write`).
 */
async function acting(c: C, orgId: string, kind: 'rekey' | 'other', missing: () => Error) {
  const ctx = serviceContext(c);
  const auth = c.var.auth;
  if (auth?.kind === 'api_key') {
    if (auth.orgId !== orgId || (kind === 'rekey' && auth.mode !== 'live')) throw missing();
    const scoped = asScope(auth, kind);
    return {
      ctx,
      authority: await tenantAuthorityOf(
        ctx,
        scoped,
        orgId,
        kind === 'rekey' ? 'org:manage' : 'passes:operate',
      ),
      limited: auth.limited === true,
    };
  }
  if (auth?.kind !== 'session') throw new UnauthenticatedError();
  if (!(await getOrgAccess(ctx, orgActorOf(auth), orgId))) throw missing();
  return {
    ctx,
    authority: await tenantAuthorityOf(
      ctx,
      auth,
      orgId,
      kind === 'rekey' ? 'scanning:manage' : 'passes:operate',
    ),
    limited: false,
  };
}

/** A key limited to templates reads jobs and starts none: the job table has no template dimension. */
const limitedJobRefusal = () =>
  new ForbiddenError('A key limited to templates can only read tag jobs.', 'TAG_KEY_LIMITED');

/** `/api/v1/nfc/tag-jobs` and `/nfc/tag-devices`: the Console and keys start and watch jobs a device runs. */
export function registerTagJobRoutes(nfcRoutes: OpenAPIHono<AppBindings>): void {
  register(
    nfcRoutes,
    TAG,
    {
      method: 'get',
      path: '/tag-devices',
      summary: 'Devices that can take a tag job',
      auth: { ...CONSOLE, feature: { key: 'nfc', atLeast: 'basic' } },
      query: TagDeviceQuerySchema.extend(OrgQuery.shape),
      response: pageOf(TagDeviceSchema),
    },
    async (c) => {
      const { orgId, kind, lock } = c.req.valid('query');
      const { ctx, authority } = await acting(
        c,
        orgOf(c.var.auth, orgId),
        kind === 'rekey' || kind === 'key' ? 'rekey' : 'other',
        orgNotFound,
      );
      const items = await listTagDevices(ctx, {
        orgId: authority.orgId,
        mode: authority.mode,
        creatorId: authority.kind === 'session' ? authority.userId : authority.keyId,
        kind,
        lock,
      });
      return c.json({ items, nextCursor: null });
    },
  );

  register(
    nfcRoutes,
    TAG,
    {
      method: 'post',
      path: '/tag-jobs',
      summary: 'Ask a device to write tags',
      auth: {
        ...JOB_AUTH,
        stepUp: {
          maxAgeSec: STEP_UP_SECONDS,
          when: async (c) => (await c.req.json().catch(() => null))?.compact === true,
        },
      },
      query: OrgQuery,
      body: CreateTagJobSchema,
      response: TagJobSchema,
      status: 201,
    },
    async (c) => {
      const input = c.req.valid('json');
      const pass = input.passId ? await passFacts(serviceContext(c).env.DB, input.passId) : null;
      if (input.passId && !pass) throw passNotFound();
      const orgId = pass?.orgId ?? orgOf(c.var.auth, c.req.valid('query').orgId);
      const { ctx, authority, limited } = await acting(
        c,
        orgId,
        input.kind === 'rekey' || input.kind === 'key' ? 'rekey' : 'other',
        pass ? passNotFound : orgNotFound,
      );
      if (limited) throw limitedJobRefusal();
      const issuer = input.compact
        ? (await actingIn(c, orgId, 'org:manage', passNotFound)).authority
        : undefined;
      if (issuer && issuer.kind !== 'session') throw new ForbiddenError();
      if (issuer) requireAdministrator(issuer, orgId);
      // A key job bound to a pass also needs the right to operate on passes.
      if (input.kind === 'key' && input.passId && c.var.auth?.kind === 'session')
        await tenantAuthorityOf(ctx, c.var.auth, orgId, 'passes:operate');
      const job = await createTagJob(
        ctx,
        authority,
        {
          limited,
          reaches: (id) => keyReachesPass(c, authority, id),
          ...(issuer ? { issuer } : {}),
        },
        input,
      );
      return c.json(job, 201);
    },
  );

  /**
   * A job of the caller's org: another tenant's reads as none. A key limited to templates reaches only jobs whose
   * pass lies within them; spares and rekey jobs have no pass and are refused to it, as a missing job.
   */
  async function onJob(c: C, id: string) {
    const scope = await jobScopeOf(serviceContext(c).env.DB, id);
    if (!scope) throw jobNotFound();
    const acted = await acting(
      c,
      scope.orgId,
      scope.kind === 'rekey' || scope.kind === 'key' ? 'rekey' : 'other',
      jobNotFound,
    );
    if (
      acted.limited &&
      (!scope.passId || !(await keyReachesPass(c, acted.authority, scope.passId)))
    )
      throw jobNotFound();
    return acted;
  }

  register(
    nfcRoutes,
    TAG,
    {
      method: 'get',
      path: '/tag-jobs/{id}',
      summary: 'A tag job',
      auth: JOB_AUTH,
      params: IdParam,
      response: TagJobSchema,
    },
    async (c) => {
      const { ctx, authority } = await onJob(c, c.req.valid('param').id);
      c.header('cache-control', 'no-store');
      return c.json(await getTagJob(ctx, authority, c.req.valid('param').id));
    },
  );

  register(
    nfcRoutes,
    TAG,
    {
      method: 'post',
      path: '/tag-jobs/{id}/cancel',
      summary: 'Cancel a tag job',
      auth: JOB_AUTH,
      params: IdParam,
      response: TagJobSchema,
    },
    async (c) => {
      const { ctx, authority, limited } = await onJob(c, c.req.valid('param').id);
      if (limited) throw limitedJobRefusal();
      return c.json(await cancelTagJob(ctx, authority, c.req.valid('param').id));
    },
  );

  register(
    nfcRoutes,
    TAG,
    {
      method: 'post',
      path: '/tag-jobs/{id}/take-over',
      summary: 'Ask the device to leave its scan for this job',
      auth: JOB_AUTH,
      params: IdParam,
      response: TagJobSchema,
    },
    async (c) => {
      const { ctx, authority, limited } = await onJob(c, c.req.valid('param').id);
      if (limited) throw limitedJobRefusal();
      return c.json(await takeOverTagJob(ctx, authority, c.req.valid('param').id));
    },
  );
}
