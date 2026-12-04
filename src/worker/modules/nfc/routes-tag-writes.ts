import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import {
  TagWriteAbortSchema,
  TagWriteByPassSchema,
  TagWriteCompleteSchema,
  TagWriteDoneSchema,
  type TagWriteStart,
  TagWriteStartedSchema,
  TagWriteStartSchema,
} from '../../../shared/contracts/nfc-tag-writes.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { scanActorOf } from '../scan/guard.ts';
import { passFacts } from './repo-tag-bindings.ts';
import { actingKeyOrSession, keyReachesPass, passNotFound } from './route-access.ts';
import { scannerWriteAuthority, tenantWriteAuthority } from './tag-write-authority.ts';
import { completeWrite } from './tag-write-commit.ts';
import { abortWrite, startWrite } from './tag-writes.ts';

const IdParam = z.object({ id: IdSchema });
const PassIdParam = z.object({ passId: IdSchema });

/** `/api/v1/scan/tags/writes`: a staff device writes a Basic tag. The `/tags/*` guard already needs `passes:operate`. */
export function registerScanWriteRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  const authority = (c: Parameters<typeof scanActorOf>[0]) =>
    scannerWriteAuthority(serviceContext(c), scanActorOf(c));
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/tags/writes',
      summary: 'Start writing a Basic tag',
      body: TagWriteStartSchema,
      response: TagWriteStartedSchema,
    },
    async (c) => c.json(await startWrite(serviceContext(c), authority(c), c.req.valid('json'))),
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/tags/writes/{id}/complete',
      summary: 'Finish writing a Basic tag',
      params: IdParam,
      body: TagWriteCompleteSchema,
      response: TagWriteDoneSchema,
    },
    async (c) =>
      c.json(
        await completeWrite(
          serviceContext(c),
          authority(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/tags/writes/{id}/abort',
      summary: 'Stop writing a Basic tag',
      params: IdParam,
      body: TagWriteAbortSchema,
      response: TagWriteDoneSchema,
    },
    async (c) =>
      c.json(
        await abortWrite(
          serviceContext(c),
          authority(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
  );
}

const AUTH = { scope: 'nfc:write', capability: 'passes:operate', templateScoped: true } as const;

/** `/api/v1/nfc/passes/{passId}/tag-writes`: a console session or an `nfc:write` key writes a tag for a pass. */
export function registerTagWriteRoutes(nfcRoutes: OpenAPIHono<AppBindings>): void {
  /** The caller's authority, with the pass of the path checked to be theirs. */
  async function acting(c: Parameters<typeof serviceContext>[0], passId: string) {
    const pass = await passFacts(serviceContext(c).env.DB, passId);
    if (!pass) throw passNotFound();
    const { ctx, authority, limited } = await actingKeyOrSession(
      c,
      pass.orgId,
      'passes:operate',
      passNotFound,
    );
    if (pass.mode !== authority.mode || pass.deletedAt !== null) throw passNotFound();
    if (!(await keyReachesPass(c, authority, pass.id))) throw passNotFound();
    return { ctx, a: tenantWriteAuthority(authority, limited) };
  }
  register(
    nfcRoutes,
    'nfc-tags',
    {
      method: 'post',
      path: '/passes/{passId}/tag-writes',
      summary: 'Start writing a Basic tag for a pass',
      auth: AUTH,
      params: PassIdParam,
      body: TagWriteByPassSchema,
      response: TagWriteStartedSchema,
    },
    async (c) => {
      const passId = c.req.valid('param').passId;
      const { scope, ...rest } = c.req.valid('json');
      const { ctx, a } = await acting(c, passId);
      const req: TagWriteStart = { ...rest, bind: { passId, scope } };
      return c.json(await startWrite(ctx, a, req));
    },
  );
  register(
    nfcRoutes,
    'nfc-tags',
    {
      method: 'post',
      path: '/passes/{passId}/tag-writes/{id}/complete',
      summary: 'Finish writing a Basic tag',
      auth: AUTH,
      params: PassIdParam.extend({ id: IdSchema }),
      body: TagWriteCompleteSchema,
      response: TagWriteDoneSchema,
    },
    async (c) => {
      const { passId, id } = c.req.valid('param');
      const { ctx, a } = await acting(c, passId);
      return c.json(await completeWrite(ctx, a, id, c.req.valid('json')));
    },
  );
  register(
    nfcRoutes,
    'nfc-tags',
    {
      method: 'post',
      path: '/passes/{passId}/tag-writes/{id}/abort',
      summary: 'Stop writing a Basic tag',
      auth: AUTH,
      params: PassIdParam.extend({ id: IdSchema }),
      body: TagWriteAbortSchema,
      response: TagWriteDoneSchema,
    },
    async (c) => {
      const { passId, id } = c.req.valid('param');
      const { ctx, a } = await acting(c, passId);
      return c.json(await abortWrite(ctx, a, id, c.req.valid('json')));
    },
  );
}
