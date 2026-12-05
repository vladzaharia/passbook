import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import {
  PracticeProgressSchema,
  PracticeProgressUpdateSchema,
  PracticeRoundSchema,
} from '../../../shared/contracts/scan-practice.ts';
import { TrainingProgressListSchema } from '../../../shared/contracts/scan-training-progress.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from './guard.ts';
import { ownProgress, recordProgress } from './training-service.ts';

/** The scanner client writes the signed-in person's own practice progress. */
export function registerScanTrainingRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  scanRoutes.use('/practice/*', requireScanActor({ capability: 'passes:operate' }));
  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/practice/progress',
      summary: 'The signed-in person’s practice progress on every round',
      query: z.object({ round: PracticeRoundSchema.optional() }),
      response: TrainingProgressListSchema,
    },
    async (c) =>
      c.json(await ownProgress(serviceContext(c), scanActorOf(c), c.req.valid('query').round)),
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
