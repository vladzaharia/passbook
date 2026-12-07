import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { ScanCountsSchema } from '../../../shared/contracts/scan.ts';
import {
  ScanLookupRequestSchema,
  ScanLookupResultSchema,
  ScanRecentSchema,
  ScanSummarySchema,
  ScanSummaryScopeSchema,
} from '../../../shared/contracts/scan-session.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { markGuardDone } from '../../platform/request-timing.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { scanActorOf } from './guard.ts';
import { recentFor, summaryFor } from './history.ts';
import { lookup } from './lookup.ts';
import { statsFor } from './stats.ts';

const DayStart = z.object({ dayStart: z.coerce.number().int().nonnegative().optional() });

export function registerScanReadRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/scans',
      summary: "This scanner's latest scans",
      query: z.object({ limit: z.coerce.number().int().min(1).max(20).default(20) }),
      response: ScanRecentSchema,
    },
    async (c) =>
      c.json(await recentFor(serviceContext(c), scanActorOf(c), c.req.valid('query').limit)),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/summary',
      summary: "This scanner's tally",
      query: z.object({
        since: z.coerce.number().int().nonnegative().optional(),
        updatedSince: z.coerce.number().int().nonnegative().optional(),
        scope: ScanSummaryScopeSchema.default('device'),
      }),
      response: ScanSummarySchema,
    },
    async (c) => {
      const { since, updatedSince, scope } = c.req.valid('query');
      return c.json(
        await summaryFor(serviceContext(c), scanActorOf(c), updatedSince ?? since, scope),
      );
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/stats',
      summary: 'Counts',
      query: DayStart,
      response: ScanCountsSchema,
    },
    async (c) =>
      c.json(await statsFor(serviceContext(c), scanActorOf(c), c.req.valid('query').dayStart)),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/lookup',
      summary: 'Find a pass',
      body: ScanLookupRequestSchema,
      response: ScanLookupResultSchema,
    },
    async (c) => {
      const actor = scanActorOf(c);
      markGuardDone(c, actor.orgId);
      return c.json(await lookup(serviceContext(c), actor, c.req.valid('json').q));
    },
  );
}
