import type { Context } from 'hono';
import { writeEvent } from './analytics.ts';
import type { AuthContext } from './auth-types.ts';
import type { AppBindings } from './context.ts';

const metered = new WeakSet<Request>();
const API_PATH = /^\/api\/v1(\/|$)/;

/** The api_calls meter: one point per org API-key request under /api/v1, whatever the handler answers. */
export function meterApiCall(c: Context<AppBindings>, key: AuthContext): void {
  // Nested guards resolve the key again; the request counts once.
  if (key.kind !== 'api_key' || key.orgId === null || metered.has(c.req.raw)) return;
  if (!API_PATH.test(new URL(c.req.url).pathname)) return;
  metered.add(c.req.raw);
  writeEvent(c.env, { event: 'api.call', orgId: key.orgId, mode: key.mode });
}
