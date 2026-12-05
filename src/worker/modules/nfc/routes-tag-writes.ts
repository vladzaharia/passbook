import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import { TagUidSchema } from '../../../shared/contracts/nfc-tag-read.ts';
import {
  HoldIdSchema,
  TAG_HOLD_UID_HEADER,
  TagHoldSchema,
  TagWriteAbortSchema,
  TagWriteCompleteSchema,
  TagWriteDoneSchema,
  TagWriteStartedSchema,
  TagWriteStartSchema,
} from '../../../shared/contracts/nfc-tag-writes.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { scanActorOf } from '../scan/guard.ts';
import { tagHoldOf } from './tag-hold.ts';
import { registerScanTagJobRoutes } from './routes-tag-jobs-device.ts';
import { scannerWriteAuthority } from './tag-write-authority.ts';
import { completeWrite } from './tag-write-commit.ts';
import { abortWrite, startWrite } from './tag-writes.ts';

const IdParam = z.object({ id: IdSchema });

/** `/api/v1/scan/tags/writes`: a staff device writes a Basic tag. The `/tags/*` guard already needs `passes:operate`. */
export function registerScanWriteRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  registerScanTagJobRoutes(scanRoutes);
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
  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/tags/writes/{id}/hold',
      summary: 'Check a tag hold',
      params: z.object({ id: z.string().max(64) }),
      response: TagHoldSchema,
    },
    async (c) => {
      const actor = scanActorOf(c);
      const id = HoldIdSchema.safeParse(c.req.valid('param').id);
      const uid = TagUidSchema.safeParse(c.req.header(TAG_HOLD_UID_HEADER));
      // A terminal, a key and a Console session have no scanner: the same 404 as every other refusal.
      const viewer =
        actor.principal === 'scanner' && actor.scanner && !actor.terminal && !actor.apiKeyId
          ? { orgId: actor.orgId, mode: actor.mode, scannerId: actor.scanner.id }
          : { orgId: actor.orgId, mode: actor.mode, scannerId: '' };
      return c.json(
        await tagHoldOf(
          serviceContext(c),
          viewer,
          id.success ? id.data : null,
          uid.success ? uid.data : null,
        ),
      );
    },
  );
}
