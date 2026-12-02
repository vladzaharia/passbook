import type { Context } from 'hono';
import { writeEvent } from './analytics.ts';
import type { ApiKeyAuth } from './auth-types.ts';
import type { AppBindings } from './context.ts';

const API_PATH = /^\/api\/v1(\/|$)/;

/** The api_calls meter: one point per org API-key request under /api/v1, whatever the handler answers. */
export function meterApiCall(c: Context<AppBindings>, key: ApiKeyAuth): void {
  if (key.orgId !== null && API_PATH.test(new URL(c.req.url).pathname))
    writeEvent(c.env, { event: 'api.call', orgId: key.orgId, mode: key.mode });
}
