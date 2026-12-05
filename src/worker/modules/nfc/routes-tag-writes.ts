import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import {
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
}
