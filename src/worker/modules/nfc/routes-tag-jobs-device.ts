import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import {
  ScanTagJobCurrentSchema,
  ScanTagJobSchema,
  TagDeviceReportSchema,
} from '../../../shared/contracts/nfc-tag-jobs.ts';
import {
  ScanTagJobStartResponseSchema,
  ScanTagJobStartSchema,
  TagJobKeyingSchema,
  TagJobKeyingStartSchema,
} from '../../../shared/contracts/nfc-tag-jobs-device.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from '../scan/guard.ts';
import { reportTagDevice } from './tag-device-caps.ts';
import { cancelTagJobOnDevice, currentTagJob, jobGuarded, shownTagJob } from './tag-job-device.ts';
import { startJobTag } from './tag-job-start.ts';
import { startKeying } from './tag-keying.ts';

const IdParam = z.object({ id: IdSchema });
const Done = z.object({ status: z.literal('ok') });

/**
 * `/api/v1/scan/tag-devices/me` and `/scan/tag-jobs`: the device reports what it can write and runs its job. Only
 * a Scanner or an Operator that is a scanner row; the job must be this device's. Polling reads keep the idle timer.
 */
export function registerScanTagJobRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  const polling = requireScanActor({
    capability: 'passes:operate',
    staffOptional: true,
    keepIdle: true,
  });
  const acting = requireScanActor({ capability: 'passes:operate', staffOptional: true });
  scanRoutes.use('/tag-devices/me', polling);
  scanRoutes.use('/tag-jobs/current', polling);
  scanRoutes.use('/tag-jobs/:id/shown', acting);
  scanRoutes.use('/tag-jobs/:id/tags', acting);
  // A key job hands out key material: the same bar as the program routes it leads to (`scanning:manage`).
  scanRoutes.use(
    '/tag-jobs/:id/keyings',
    requireScanActor({ capability: 'scanning:manage', staffOptional: true }),
  );
  scanRoutes.use('/tag-jobs/:id/cancel', acting);

  register(
    scanRoutes,
    'scan',
    {
      method: 'put',
      path: '/tag-devices/me',
      summary: 'Report what this device can write',
      body: TagDeviceReportSchema,
      response: Done,
    },
    async (c) => {
      const ctx = serviceContext(c);
      const actor = scanActorOf(c);
      await jobGuarded(ctx, actor, () => reportTagDevice(ctx, actor, c.req.valid('json')));
      return c.json({ status: 'ok' as const });
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/tag-jobs/current',
      summary: 'The tag job waiting for this device',
      response: ScanTagJobCurrentSchema,
    },
    async (c) => {
      c.header('cache-control', 'no-store');
      return c.json(await currentTagJob(serviceContext(c), scanActorOf(c)));
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/tag-jobs/{id}/shown',
      summary: 'The device shows the tag job',
      params: IdParam,
      response: ScanTagJobSchema,
    },
    async (c) =>
      c.json(await shownTagJob(serviceContext(c), scanActorOf(c), c.req.valid('param').id)),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/tag-jobs/{id}/cancel',
      summary: 'The device stops the tag job',
      params: IdParam,
      response: ScanTagJobSchema,
    },
    async (c) =>
      c.json(
        await cancelTagJobOnDevice(serviceContext(c), scanActorOf(c), c.req.valid('param').id),
      ),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/tag-jobs/{id}/tags',
      summary: 'Present a tag for the tag job',
      params: IdParam,
      body: ScanTagJobStartSchema,
      response: ScanTagJobStartResponseSchema,
    },
    async (c) =>
      c.json(
        await startJobTag(
          serviceContext(c),
          scanActorOf(c),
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
      path: '/tag-jobs/{id}/keyings',
      summary: 'Start keying a blank tag for the tag job',
      params: IdParam,
      body: TagJobKeyingStartSchema,
      response: TagJobKeyingSchema,
    },
    async (c) =>
      c.json(
        await startKeying(
          serviceContext(c),
          scanActorOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      ),
  );
}
