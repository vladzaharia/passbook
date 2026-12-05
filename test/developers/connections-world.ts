import { expect, vi } from 'vitest';
import demo from '../../src/worker/connectors/demo/index.ts';
import { connectors } from '../../src/worker/connectors/registry.ts';
import type { AnyConnector } from '../../src/worker/connectors/types.ts';
import { declareCapabilities } from '../../src/worker/connectors/types-capabilities.ts';
import { makeApiKey, makePass, makeTemplate } from '../helpers/index.ts';
import { type Answer, guideApi } from './guide-api.ts';
import { kit } from './snippet-world.ts';

/**
 * A plain organization with a Live key and one stored `demo` connection. No connector ships with OAuth or
 * an upstream writer yet: `demo` stands in for Northwind Climbing's booking system, and its sign-in is a stub vendor.
 */
export const stub = {
  ...demo,
  capabilities: declareCapabilities({
    read: { fetch: true, list: true, delta: true },
    write: { objects: { booking: ['create', 'update', 'delete'] } },
    outbound: { events: ['pass.updated', 'pass.voided'] },
    auth: 'oauth2',
  }),
  objects: {
    booking: { label: 'Booking', fields: { tier: { type: 'string', direction: 'out' } } },
  },
  oauth: {
    hosts: ['auth.northwind.example'],
    authorizeUrl: () => 'https://auth.northwind.example/authorize',
    tokenUrl: () => 'https://auth.northwind.example/token',
    revokeUrl: () => 'https://auth.northwind.example/revoke',
    scopes: () => ['read', 'write'],
  },
  mapEvent: () => [],
  write: async () => ({ status: 'ok', externalId: 'booking_8841' }),
} as unknown as AnyConnector;

export async function world() {
  const get = connectors.get.bind(connectors);
  vi.spyOn(connectors, 'get').mockImplementation((type) => (type === 'demo' ? stub : get(type)));
  const api = await guideApi({ sandbox: false });
  const k = await kit();
  // Stored connections need a Live key: the world's own is a Test key.
  const live = await makeApiKey(k.f, {
    orgId: api.world.orgId,
    mode: 'live',
    scopes: [
      'connections:read',
      'connections:write',
      'connections:credentials',
      'passes:read',
      'passes:write',
    ],
    // A credential scope counts only on a key that expires within 91 days.
    expiresAt: k.clock.now() + 30 * 86_400_000,
  });
  const call = async (method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await api.world.fetch(`https://passbook.mobile/api/v1${path}`, {
      method,
      headers: {
        ...live.headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(method === 'POST' ? { 'idempotency-key': crypto.randomUUID() } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    let parsed: Record<string, any> = {};
    try {
      parsed = JSON.parse(text);
    } catch {}
    return { status: res.status, headers: res.headers, json: parsed, text };
  };
  Object.assign(k.env, {
    OAUTH_DEMO_CLIENT_ID: 'northwind',
    OAUTH_DEMO_CLIENT_SECRET: 'northwind-secret',
  });
  const made = await call('POST', '/connections', {
    orgId: api.world.orgId,
    connectorType: 'demo',
    name: 'Northwind bookings',
    config: { count: 3 },
    mode: 'poll',
  });
  expect(made.status, made.text).toBe(201);
  // A stored connection links Live passes only; the world's own are Test passes.
  const livePass = async () =>
    makePass(k.f, {
      orgId: api.world.orgId,
      template: makeTemplate({ id: k.f.ids.id(), orgId: api.world.orgId }).resolved,
    });
  return { ...api, livePass, call, k, connectionId: made.json.id as string };
}
