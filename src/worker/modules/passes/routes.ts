import { z } from 'zod';
import {
  BindPassConnectionSchema,
  DiffQuerySchema,
  IdParamSchema,
  OkSchema,
  PassActionResponseSchema,
  PassDetailSchema,
  RefreshPassResponseSchema,
  RotateLinkResponseSchema,
} from '../../../shared/contracts/index.ts';
import { methodScope } from '../../platform/auth.ts';
import { defaultBodyLimit } from '../../platform/body-limit.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';
import { declareKeyAccess } from '../../platform/openapi-security.ts';
import { recordAudit } from '../audit/service.ts';
import { registerPassChannelRoutes } from '../channels/routes.ts';
import { registerEventRoutes } from '../events/routes.ts';
import { registerGuestCodeRoutes } from '../kiosk/routes-guest-code.ts';
import { registerPassPrintRoutes } from '../prints/routes.ts';
import { registerAcceptanceRoutes } from '../scan-agreements/routes-acceptances.ts';
import { registerSignatureRoutes } from '../scan-agreements/routes-signature.ts';
import { bindPassConnection } from './connection-bind.ts';
import { diffVersions, getPassDetail, getVersionDetail } from './detail.ts';
import {
  actorFor,
  authOf,
  passScopeOf,
  requireTenantSessionOrApiKey,
  svc,
  tenantAuthorityOf,
} from './http.ts';
import { tenantPassForRead, tenantPassForWrite } from './pass-access.ts';
import { rotateLink } from './pass-service-delivery.ts';
import { requestRefresh } from './pass-service-refresh.ts';
import { registerRemoveRoutes } from './remove-routes.ts';
import { registerActionRoutes } from './routes-actions.ts';
import { registerAssetRoutes } from './routes-assets.ts';
import { registerBulkRoutes } from './routes-bulk.ts';
import { registerBulkRunRoutes } from './routes-bulk-runs.ts';
import { linkedPassStepUp, steppedUpNow } from './routes-bulk-step-up.ts';
import { registerCheckInRoutes } from './routes-check-in.ts';
import { registerListRoute } from './routes-list.ts';
import { registerMemberPhotoRoutes } from './routes-member-photo.ts';
import { registerPhotoImportRoutes } from './routes-photo-import.ts';
import { registerSimulateRoutes } from './routes-simulate.ts';
import { registerStampsRoutes } from './routes-stamps.ts';
import { registerTermRoutes } from './routes-term.ts';
import { registerViewRoutes } from './routes-views.ts';
import { registerWriteRoutes } from './routes-write.ts';
import { deletePass, unvoidPass, voidPass } from './service.ts';

export const passesRoutes = createRouter({ bodyLimit: false });
/** Image overrides have their own cap (routes-assets.ts). */
passesRoutes.use('*', defaultBodyLimit(/\/(?:assets\/[^/]+|member-photo)$/));
const keyGuard = requireTenantSessionOrApiKey(
  methodScope({ read: 'passes:read', write: 'passes:write' }),
);
/** Routes owned by another scope: a key needs that scope alone (bulk-print jobs, a pass's agreements and their signatures). */
const OTHER_SCOPE =
  /\/bulk-print\/|\/passes\/[0-9a-f-]{36}\/agreements(?:\/[0-9a-f-]{36}\/signature)?$/;
guard(
  passesRoutes,
  declareKeyAccess((c, next) => (OTHER_SCOPE.test(c.req.path) ? next() : keyGuard(c, next)), {
    read: ['passes:read'],
    write: ['passes:write'],
    only: /^(?!.*\/bulk-print\/)(?!.*\/agreements(?:\/[0-9a-f-]{36}\/signature)?$)/,
  }),
);

registerListRoute(passesRoutes);
registerViewRoutes(passesRoutes);
registerBulkRunRoutes(passesRoutes);

register(
  passesRoutes,
  'passes',
  {
    method: 'get',
    path: '/{id}',
    summary: 'Get a pass',
    params: IdParamSchema,
    response: PassDetailSchema,
  },
  async (c) => {
    const ctx = svc(c);
    const id = c.req.valid('param').id;
    const auth = authOf(c);
    const { scope, pass } = await tenantPassForRead(ctx, auth, id, passScopeOf(c));
    const authority = await tenantAuthorityOf(ctx, auth, pass.orgId, 'passes:read');
    const detail = await getPassDetail(ctx, id, scope, authority);
    return c.json(detail, 200, { etag: `"${detail.version}"` });
  },
);

register(
  passesRoutes,
  'passes',
  {
    method: 'put',
    path: '/{id}/connection',
    summary: 'Bind a pass to a connection ref, or unbind it',
    params: IdParamSchema,
    body: BindPassConnectionSchema,
    response: PassDetailSchema,
  },
  async (c) => {
    const ctx = svc(c);
    const id = c.req.valid('param').id;
    const { scope, authority } = await tenantPassForWrite(ctx, authOf(c), id, passScopeOf(c));
    const detail = await bindPassConnection(
      ctx,
      actorFor(c),
      id,
      c.req.valid('json'),
      scope,
      authority,
    );
    return c.json(detail, 200, { etag: `"${detail.version}"` });
  },
);

register(
  passesRoutes,
  'passes',
  {
    method: 'delete',
    path: '/{id}',
    summary: 'Delete a pass',
    params: IdParamSchema,
    response: OkSchema,
  },
  async (c) => {
    const ctx = svc(c);
    const id = c.req.valid('param').id;
    const { scope, authority } = await tenantPassForWrite(ctx, authOf(c), id, passScopeOf(c));
    await deletePass(ctx, actorFor(c), id, scope, authority);
    return c.json({ ok: true });
  },
);

for (const [path, summary, action] of [
  ['/{id}/void', 'Void a pass', voidPass],
  ['/{id}/unvoid', 'Unvoid a pass', unvoidPass],
] as const) {
  register(
    passesRoutes,
    'passes',
    { method: 'post', path, summary, params: IdParamSchema, response: PassActionResponseSchema },
    async (c) => {
      const ctx = svc(c);
      const id = c.req.valid('param').id;
      const { scope, authority } = await tenantPassForWrite(ctx, authOf(c), id, passScopeOf(c));
      return c.json(await action(ctx, actorFor(c), id, scope, authority));
    },
  );
}

register(
  passesRoutes,
  'passes',
  {
    method: 'post',
    path: '/{id}/refresh',
    summary: 'Rebuild from the connection and re-push',
    params: IdParamSchema,
    status: 202,
    response: RefreshPassResponseSchema,
  },
  async (c) => {
    const ctx = svc(c);
    const id = c.req.valid('param').id;
    const { pass, authority } = await tenantPassForWrite(ctx, authOf(c), id, passScopeOf(c));
    const actor = actorFor(c);
    const refreshed = await requestRefresh(
      ctx,
      id,
      actor,
      {
        orgId: pass.orgId,
        identityId: pass.identityId,
        templateId: pass.templateId,
        templateVersion: pass.templateVersion,
        releaseId: pass.releaseId,
        mode: pass.mode,
        version: pass.version,
        linkGeneration: pass.linkGeneration,
        credentialGeneration: pass.credentialGeneration,
        lifecycleGeneration: pass.lifecycleGeneration,
        status: pass.status,
        connectionId: pass.connectionId,
        externalRef: pass.externalRef,
      },
      authority,
    );
    // The Practice lessons read this row to tell a device update by the learner from anyone else's.
    if (!refreshed.coalesced)
      await recordAudit(ctx, {
        orgId: pass.orgId,
        actorType: actor.type,
        actorId: actor.id,
        action: 'pass.refresh',
        targetType: 'pass',
        targetId: id,
      });
    return c.json({ accepted: true as const, requestedAt: refreshed.requestedAt }, 202);
  },
);

passesRoutes.post('/:id/rotate-link', linkedPassStepUp);
register(
  passesRoutes,
  'passes',
  {
    method: 'post',
    path: '/{id}/rotate-link',
    summary: 'Rotate the download link and email it to the holder',
    params: IdParamSchema,
    response: RotateLinkResponseSchema,
  },
  async (c) => {
    const ctx = svc(c);
    const id = c.req.valid('param').id;
    const { scope, authority } = await tenantPassForWrite(ctx, authOf(c), id, passScopeOf(c));
    return c.json(await rotateLink(ctx, actorFor(c), id, scope, authority, steppedUpNow(c)));
  },
);

register(
  passesRoutes,
  'passes',
  {
    method: 'get',
    path: '/{id}/versions/{version}',
    summary: 'A retained version, for rendering',
    params: IdParamSchema.extend({ version: z.coerce.number().int() }),
    response: PassDetailSchema,
  },
  async (c) => {
    const p = c.req.valid('param');
    const ctx = svc(c);
    const auth = authOf(c);
    const { scope, pass } = await tenantPassForRead(ctx, auth, p.id, passScopeOf(c));
    const authority = await tenantAuthorityOf(ctx, auth, pass.orgId, 'passes:read');
    return c.json(await getVersionDetail(ctx, p.id, p.version, scope, authority));
  },
);

register(
  passesRoutes,
  'passes',
  {
    method: 'get',
    path: '/{id}/diff',
    summary: 'Diff two versions',
    params: IdParamSchema,
    query: DiffQuerySchema,
    response: z.object({
      changes: z.array(z.object({ path: z.string(), from: z.unknown(), to: z.unknown() })),
    }),
  },
  async (c) => {
    const q = c.req.valid('query');
    const ctx = svc(c);
    const id = c.req.valid('param').id;
    const auth = authOf(c);
    const { scope, pass } = await tenantPassForRead(ctx, auth, id, passScopeOf(c));
    const authority = await tenantAuthorityOf(ctx, auth, pass.orgId, 'passes:read');
    return c.json(await diffVersions(ctx, id, q.from, q.to, scope, authority));
  },
);

registerWriteRoutes(passesRoutes);
registerActionRoutes(passesRoutes);
registerAssetRoutes(passesRoutes);
registerMemberPhotoRoutes(passesRoutes);
registerPhotoImportRoutes(passesRoutes);
registerCheckInRoutes(passesRoutes);
registerGuestCodeRoutes(passesRoutes);
registerAcceptanceRoutes(passesRoutes);
registerSignatureRoutes(passesRoutes);
registerStampsRoutes(passesRoutes);
registerTermRoutes(passesRoutes);
registerBulkRoutes(passesRoutes);
registerPassChannelRoutes(passesRoutes);
registerPassPrintRoutes(passesRoutes);
registerEventRoutes(passesRoutes);
registerRemoveRoutes(passesRoutes);
registerSimulateRoutes(passesRoutes);
