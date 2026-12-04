import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  PracticeProgressSchema,
  PracticeProgressUpdateSchema,
} from '../../../shared/contracts/scan-practice.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from './guard.ts';
import { TrainingProgressListSchema } from './training-dto.ts';
import { ownProgress, recordProgress } from './training-service.ts';

/** The scanner client writes the signed-in person's own practice progress. */
export function registerScanTrainingRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  scanRoutes.use('/training/*', requireScanActor({ capability: 'passes:operate' }));
  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/practice/progress',
      summary: 'The signed-in person’s practice progress on every round',
      response: TrainingProgressListSchema,
    },
    async (c) => c.json(await ownProgress(serviceContext(c), scanActorOf(c))),
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/practice/progress',
      summary: 'Record one thing that happened in practice',
      body: PracticeProgressUpdateSchema,
      response: PracticeProgressSchema,
    },
    async (c) =>
      c.json(await recordProgress(serviceContext(c), scanActorOf(c), c.req.valid('json'))),
  );
}
