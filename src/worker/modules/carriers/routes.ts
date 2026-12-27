import { z } from 'zod';
import {
  AssignedCarrierSchema,
  CommissionedSchema,
  CommissionSchema,
  HandoffResultSchema,
  HandoffSchema,
  IssueSchema,
} from '../../../shared/contracts/carriers.ts';
import { IdSchema } from '../../../shared/contracts/common.ts';
import { STEP_UP_SECONDS } from '../../../shared/sign-in.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { actingIn, CONSOLE, orgNotFound } from '../nfc/route-access.ts';
import type { C } from '../passes/http.ts';
import { commission, handoff, issue } from './service.ts';

const params = z.object({ orgId: IdSchema });
const auth = { ...CONSOLE, stepUp: { maxAgeSec: STEP_UP_SECONDS } } as const;
const operator = (c: C, orgId: string) => actingIn(c, orgId, 'passes:operate', orgNotFound);

export function registerCarrierRoutes(routes: ReturnType<typeof createRouter>) {
  register(
    routes,
    'nfc-tags',
    {
      method: 'post',
      path: '/orgs/{orgId}/carriers',
      auth,
      params,
      summary: 'Record Test card stock',
      body: CommissionSchema,
      response: CommissionedSchema,
    },
    async (c) => {
      const { ctx, authority } = await operator(c, c.req.valid('param').orgId);
      return c.json(await commission(ctx, authority, c.req.valid('json')));
    },
  );
  register(
    routes,
    'nfc-tags',
    {
      method: 'post',
      path: '/orgs/{orgId}/carriers/handoffs',
      auth,
      params,
      summary: 'Prepare a one-use Test card handoff',
      body: HandoffSchema,
      response: HandoffResultSchema,
    },
    async (c) => {
      const { ctx, authority } = await operator(c, c.req.valid('param').orgId);
      c.header('cache-control', 'private, no-store');
      return c.json(await handoff(ctx, authority, c.req.valid('json')));
    },
  );
  register(
    routes,
    'nfc-tags',
    {
      method: 'post',
      path: '/orgs/{orgId}/carriers/issues',
      auth,
      params,
      summary: 'Issue a Test bearer or loan card',
      body: IssueSchema,
      response: AssignedCarrierSchema,
    },
    async (c) => {
      const { ctx, authority } = await operator(c, c.req.valid('param').orgId);
      return c.json(await issue(ctx, authority, c.req.valid('json')));
    },
  );
}
