import {
  SignedUnitSchema,
  UnitCloseResultSchema,
  UnitCloseSchema,
  UnitRequestSchema,
} from '../../../shared/contracts/scan-unit-allocation.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { issueUnit, settleUnit } from '../credential-offline/venue-writer.ts';
import { scanActorOf } from './guard.ts';

export function registerUnitRoutes(routes: ReturnType<typeof createRouter>) {
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/unit-allocations',
      summary: 'Reserve one exclusive Test ticket',
      body: UnitRequestSchema,
      response: SignedUnitSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await issueUnit(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/unit-allocations/close',
      summary: 'Close a frozen reader allocation',
      body: UnitCloseSchema,
      response: UnitCloseResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await settleUnit(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
}
