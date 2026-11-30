import type { OpenAPIHono } from '@hono/zod-openapi';
import type { MiddlewareHandler } from 'hono';
import { z } from 'zod';
import {
  ScanHelpCancelSchema,
  ScanHelpClaimSchema,
  ScanHelpDetailSchema,
  ScanHelpListQuerySchema,
  ScanHelpListSchema,
  ScanHelpRaiseResponseSchema,
  ScanHelpRaiseSchema,
  ScanHelpReleaseSchema,
  ScanHelpRequestSchema,
  ScanHelpResolveSchema,
} from '../../../shared/contracts/scan-help.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from './guard.ts';
import { claimHelp, releaseHelp } from './help-claim.ts';
import { raiseHelp } from './help-raise.ts';
import { getHelp, listHelpFor } from './help-read.ts';
import { cancelHelp, resolveHelp } from './help-resolve.ts';

const IdParam = z.object({ id: z.string().min(1).max(64) });

/** Requests and approvals between devices. Kiosks may raise and cancel; only Staff devices answer. */
export function registerScanHelpRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  const opts = { capability: 'passes:operate', staffOptional: true, help: true } as const;
  const guard = requireScanActor(opts);
  const readGuard = requireScanActor({ ...opts, keepIdle: true });
  const pick: MiddlewareHandler<AppBindings> = (c, next) =>
    (c.req.method === 'GET' ? readGuard : guard)(c, next);
  scanRoutes.use('/help', pick);
  scanRoutes.use('/help/*', pick);

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/help',
      summary: 'Ask for approval or help',
      body: ScanHelpRaiseSchema,
      response: ScanHelpRaiseResponseSchema,
    },
    async (c) => c.json(await raiseHelp(serviceContext(c), scanActorOf(c), c.req.valid('json'))),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/help',
      summary: 'List help requests of this session',
      query: ScanHelpListQuerySchema,
      response: ScanHelpListSchema,
    },
    async (c) => c.json(await listHelpFor(serviceContext(c), scanActorOf(c), c.req.valid('query'))),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/help/{id}',
      summary: 'Read one help request',
      params: IdParam,
      response: ScanHelpDetailSchema,
    },
    async (c) => c.json(await getHelp(serviceContext(c), scanActorOf(c), c.req.valid('param').id)),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/help/{id}/claim',
      summary: 'Take a help request',
      params: IdParam,
      body: ScanHelpClaimSchema,
      response: ScanHelpRequestSchema,
    },
    async (c) =>
      c.json(
        await claimHelp(
          serviceContext(c),
          scanActorOf(c),
          c.req.valid('param').id,
          c.req.valid('json').version,
        ),
      ),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/help/{id}/release',
      summary: 'Give a help request back',
      params: IdParam,
      body: ScanHelpReleaseSchema,
      response: ScanHelpRequestSchema,
    },
    async (c) =>
      c.json(await releaseHelp(serviceContext(c), scanActorOf(c), c.req.valid('param').id)),
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/help/{id}/resolve',
      summary: 'Approve, deny or close a help request',
      params: IdParam,
      body: ScanHelpResolveSchema,
      response: ScanHelpRequestSchema,
    },
    async (c) =>
      c.json(
        await resolveHelp(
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
      path: '/help/{id}/cancel',
      summary: 'Withdraw a help request',
      params: IdParam,
      body: ScanHelpCancelSchema,
      response: ScanHelpRequestSchema,
    },
    async (c) =>
      c.json(await cancelHelp(serviceContext(c), scanActorOf(c), c.req.valid('param').id)),
  );
}
