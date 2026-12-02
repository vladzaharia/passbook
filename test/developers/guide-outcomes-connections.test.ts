import { afterEach, describe, expect, it, vi } from 'vitest';
import demo from '../../src/worker/connectors/demo/index.ts';
import { connectors } from '../../src/worker/connectors/registry.ts';
import type { AnyConnector } from '../../src/worker/connectors/types.ts';
import { declareCapabilities } from '../../src/worker/connectors/types-capabilities.ts';
import { resetDeps, setDeps } from '../../src/worker/modules/connections/deps.ts';
import { publicResolver } from '../../src/worker/modules/connections/test-kit.ts';
import { all, run } from '../../src/worker/platform/db.ts';
import { makeApiKey, makePass, makeTemplate } from '../helpers/index.ts';
import { mockOAuth } from '../helpers/mock-oauth.ts';
import { type Answer, fence, guideApi } from './guide-api.ts';
import { kit } from './snippet-world.ts';

/**
 * The connector guides (two-way sync, connect with OAuth, links and external IDs). Stored connections have
 * no Test environment, so these run in a plain organization. No connector ships with OAuth or an upstream
 * writer yet: `demo` stands in for Northwind Climbing's booking system, and its sign-in is a stub vendor.
 */
const stub = {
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

afterEach(() => {
  vi.restoreAllMocks();
  resetDeps();
});

async function world() {
  const get = connectors.get.bind(connectors);
  vi.spyOn(connectors, 'get').mockImplementation((type) => (type === 'demo' ? stub : get(type)));
  const api = await guideApi({ sandbox: false });
  const k = await kit();
  // Stored connections need a Live key: the world's own is a Test key.
  const live = await makeApiKey(k.f, {
    orgId: api.world.orgId,
    mode: 'live',
    scopes: ['connections:read', 'connections:write', 'passes:read', 'passes:write'],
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

describe('two-way sync', () => {
  it('reads the capabilities, turns outbound on, and settles a conflict once', async () => {
    const { call, world: w, k, connectionId, livePass } = await world();
    const caps = await call('GET', '/connectors/demo');
    expect(caps.json.capabilities.outbound.events.length).toBeGreaterThan(0);
    expect(Object.keys(caps.json.capabilities.write.objects).length).toBeGreaterThan(0);

    const on = await call(
      'PUT',
      `/connections/${connectionId}/outbound`,
      fence('two-way-sync', 'connections.putConnectionsByIdOutbound'),
    );
    expect(on.status, on.text).toBe(200);
    expect(on.json).toMatchObject({ enabled: true, deleteOnVoid: false, dead: 0 });
    expect(typeof on.json.pending).toBe('number');
    expect((await call('GET', `/connections/${connectionId}/outbound`)).json.enabled).toBe(true);

    const ops = await call('GET', `/connections/${connectionId}/ops?status=dead`);
    expect([ops.status, ops.json.items]).toEqual([200, []]);

    const pass = await livePass();
    const cid = k.f.ids.id();
    await run(
      k.env.DB,
      `INSERT INTO connection_conflicts (id, org_id, connection_id, pass_id, object, field, platform_value,
         external_value, winner, rule, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'booking', 'tier', '"Gold"', '"Silver"', 'platform', 'master', 'open', ?, ?)`,
      [cid, w.orgId, connectionId, pass.id, k.clock.now(), k.clock.now()],
    );
    const open = await call('GET', `/connections/${connectionId}/conflicts?status=open`);
    expect(open.json.items[0]).toMatchObject({ platformValue: 'Gold', externalValue: 'Silver' });

    const body = fence('two-way-sync', 'connections.postConnectionsByIdConflictsByCidResolve');
    const url = `/connections/${connectionId}/conflicts/${cid}/resolve`;
    const done = await call('POST', url, body);
    expect(done.json).toMatchObject({ state: 'resolved', kept: 'platform' });
    expect((await call('POST', url, body)).json.state).toBe('resolved');
    const other = await call('POST', url, { keep: 'external' });
    expect([other.status, other.json.code]).toEqual([409, 'CONNECTION_CONFLICT_RESOLVED']);
    const missing = await call(
      'POST',
      `/connections/${connectionId}/conflicts/${k.f.ids.id()}/resolve`,
      body,
    );
    expect([missing.status, missing.json.code]).toEqual([404, 'CONNECTION_CONFLICT_NOT_FOUND']);
    expect(
      (await call('GET', `/connections/${connectionId}/conflicts?status=open`)).json.items,
    ).toEqual([]);
  });

  it('answers a Test key with CONNECTION_NOT_FOUND', async () => {
    const { call } = await guideApi();
    const res = await call('GET', `/connections/${crypto.randomUUID()}/outbound`);
    expect([res.status, res.json.code]).toEqual([404, 'CONNECTION_NOT_FOUND']);
  });
});

describe('connect with OAuth', () => {
  it('refuses a key, starts from a session, stores tokens at the callback and revokes', async () => {
    const { call, world: w, k, connectionId } = await world();
    const vendor = mockOAuth();
    setDeps({ resolver: publicResolver, sleep: async () => {}, fetchImpl: vendor.fetchImpl });
    const start = `/connections/${connectionId}/oauth/start`;
    const refused = await call(
      'POST',
      start,
      fence('connect-with-oauth', 'connections.postConnectionsByIdOauthStart'),
    );
    expect([refused.status, refused.json.code]).toEqual([403, 'FORBIDDEN']);

    const member = await k.member(w.orgId, ['org_admin']);
    const asPerson = (method: string, path: string, body?: unknown) =>
      w.fetch(`https://passbook.mobile/api/v1${path}`, {
        method,
        headers: {
          ...member.headers,
          'content-type': 'application/json',
          'idempotency-key': crypto.randomUUID(),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const started = await asPerson(
      'POST',
      start,
      fence('connect-with-oauth', 'connections.postConnectionsByIdOauthStart'),
    );
    expect(started.status, await started.clone().text()).toBe(200);
    const { url } = (await started.json()) as { url: string };
    const target = new URL(url);
    expect(target.origin + target.pathname).toBe('https://auth.northwind.example/authorize');

    const back = await w.fetch(
      `https://passbook.mobile/hooks/oauth/demo/callback?state=${target.searchParams.get('state')}&code=code-1`,
      { headers: member.headers, redirect: 'manual' },
    );
    expect(back.headers.get('location')).toContain(
      `/admin/connections/${connectionId}?oauth=connected`,
    );
    expect(vendor.count('token')).toBe(1);
    const tokens = async () =>
      (
        await all<{ id: string }>(
          k.env.DB,
          "SELECT id FROM credentials WHERE kind = 'connector' AND org_id = ?",
          [w.orgId],
        )
      ).length;
    expect(await tokens()).toBeGreaterThan(0);

    const revoked = await asPerson('POST', `/connections/${connectionId}/oauth/revoke`);
    expect([revoked.status, await revoked.json()]).toEqual([200, { revoked: true }]);
    expect(vendor.count('revoke')).toBe(1);
    expect(await tokens()).toBe(0);
  });
});

describe('links and external ids', () => {
  it('links a pass, finds it by the upstream id, refuses a duplicate and removes the link', async () => {
    const { call, connectionId, livePass } = await world();
    const pass = await livePass();
    const body = {
      ...fence('links-and-external-ids', 'connections.postConnectionsByIdLinks'),
      localId: pass.id,
    };
    const made = await call('POST', `/connections/${connectionId}/links`, body);
    expect(made.status, made.text).toBe(201);
    expect(made.json).toMatchObject({ role: 'secondary', state: 'active', localId: pass.id });

    const found = await call('GET', '/links?objectType=booking&externalId=booking_8841');
    expect(found.json.items).toHaveLength(1);
    expect(found.json.items[0].localId).toBe(pass.id);
    expect(found.json).toHaveProperty('nextCursor');
    const scoped = await call('GET', `/connections/${connectionId}/links?externalId=booking_8841`);
    expect(scoped.json.items).toHaveLength(1);

    const dup = await call('POST', `/connections/${connectionId}/links`, body);
    expect([dup.status, dup.json.code]).toEqual([409, 'LINK_EXISTS']);
    const reserved = await call('POST', `/connections/${connectionId}/links`, {
      ...body,
      objectType: 'record',
    });
    expect([reserved.status, reserved.json.code]).toEqual([422, 'VALIDATION']);

    const gone = await call('DELETE', `/connections/${connectionId}/links/${made.json.id}`);
    expect([gone.status, gone.json]).toEqual([200, { ok: true }]);
    const again = await call('DELETE', `/connections/${connectionId}/links/${made.json.id}`);
    expect([again.status, again.json.code]).toEqual([404, 'LINK_NOT_FOUND']);
  });
});
