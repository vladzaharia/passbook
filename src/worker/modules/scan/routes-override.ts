import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import {
  OverrideChallengeSchema,
  OverrideConfirmSchema,
  OverrideGrantSchema,
  OverrideStartSchema,
} from '../../../shared/contracts/scan-badges.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from './guard.ts';
import { confirmOverride } from './override-grant.ts';
import { startOverride } from './override-start.ts';

const IdParam = z.object({ id: z.string().min(1).max(64) });

/** An override answer carries a challenge or a grant: neither is kept. */
export function registerScanOverrideRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  const guard = requireScanActor({ capability: 'passes:operate' });
  scanRoutes.use('/approvals/override', guard);
  scanRoutes.use('/approvals/override/*', guard);

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/approvals/override',
      summary: 'Open an in-person override for an action',
      body: OverrideStartSchema,
      response: OverrideChallengeSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await startOverride(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/approvals/override/{id}',
      summary: 'Present a Manager badge, then the PIN, to grant an override',
      params: IdParam,
      body: OverrideConfirmSchema,
      response: OverrideGrantSchema,
      codes: ['BADGE_PIN_REQUIRED'],
    },
    async (c) => {
      c.header('Cache-Control', 'no-store');
      const result = await confirmOverride(
        serviceContext(c),
        scanActorOf(c),
        c.req.valid('param').id,
        c.req.valid('json'),
      );
      return result.kind === 'pin' ? (c.json(result.body, 401) as never) : c.json(result.grant);
    },
  );
}
