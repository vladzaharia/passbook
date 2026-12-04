import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeApiKey, makeSession } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { all } from '../../platform/db.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { addMembership, type Kit, makeKit } from './test-kit.ts';

type Headers = Record<string, string>;
let kit: Kit;
let app: ReturnType<typeof createApp>;
let testKey: Headers;
let liveKey: Headers;
let id: string;

beforeEach(async () => {
  kit = await makeKit();
  const session = await makeSession(kit, { userId: kit.actor.id, roles: ['admin', 'user'] });
  await addMembership(kit, kit.actor.id, ['org_admin']);
  app = createApp({
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(kit.env, kit.clock),
      apiKeys: createApiKeyStore(kit.env, kit.clock),
    },
    clock: kit.clock,
  });
  const scopes = ['connections:read', 'connections:write', 'connections:credentials'];
  // A credential scope counts only on a key that expires within 91 days.
  const expiresAt = kit.clock.now() + 30 * 86_400_000;
  testKey = (await makeApiKey(kit, { orgId: kit.org.id, scopes, mode: 'test', expiresAt })).headers;
  liveKey = (await makeApiKey(kit, { orgId: kit.org.id, scopes, expiresAt })).headers;
  const created = await call('POST', '/api/v1/connections', demo('Source'), liveKey);
  expect(created.status).toBe(201);
  id = created.json.id as string;
  void session;
});
afterEach(() => vi.restoreAllMocks());

const demo = (name: string) => ({
  orgId: kit.org.id,
  connectorType: 'demo',
  name,
  config: { count: 1 },
});

async function call(method: string, path: string, body?: unknown, headers: Headers = liveKey) {
  const res = await app.request(
    path,
    {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    kit.env,
  );
  const text = await res.text();
  return { status: res.status, json: text ? (JSON.parse(text) as Record<string, any>) : {} };
}

/** Every connection table, so a refused write leaves the connection, its keys and its hooks as they were. */
async function dump() {
  const tables = await all<{ name: string }>(
    kit.env.DB,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'connection%' ORDER BY name",
  );
  const out: Record<string, unknown> = {};
  for (const { name } of tables) out[name] = await all(kit.env.DB, `SELECT * FROM ${name}`);
  return JSON.stringify(out);
}

const P = '/api/v1/connections';
const sub = '00000000-0000-7000-8000-000000000001';
const mutating = (): [string, string, unknown?][] => [
  ['POST', P, demo('Forbidden')],
  ['PATCH', `${P}/${id}`, { name: 'Forbidden' }],
  ['DELETE', `${P}/${id}`],
  ['POST', `${P}/test-config`, { orgId: kit.org.id, connectorType: 'demo', config: { count: 1 } }],
  ['POST', `${P}/${id}/test`],
  ['POST', `${P}/${id}/sync`],
  ['POST', `${P}/${id}/webhook-secret`],
  ['DELETE', `${P}/${id}/webhook-secret/previous`],
  ['POST', `${P}/${id}/backfill`, { from: 0, to: 1 }],
  ['POST', `${P}/${id}/hooks/register`],
  ['POST', `${P}/${id}/hooks/unregister`],
  ['POST', `${P}/${id}/oauth/start`, {}],
  ['POST', `${P}/${id}/oauth/revoke`],
  ['POST', `${P}/${id}/preview`, {}],
  ['POST', `${P}/${id}/probe`, { target: 'list' }],
  [
    'POST',
    `${P}/probe`,
    {
      orgId: kit.org.id,
      connectorType: 'http-json',
      config: { baseUrl: 'https://api.example.com' },
      target: 'list',
    },
  ],
  ['POST', `${P}/${id}/void-hold`, { action: 'discard' }],
  ['POST', `${P}/${id}/conflicts/${sub}/resolve`, { keep: 'platform' }],
  ['POST', `${P}/${id}/links`, { objectType: 'customer', externalId: 'x', localId: sub }],
  ['DELETE', `${P}/${id}/links/${sub}`],
  ['POST', `${P}/${id}/ops/${sub}/retry`],
  ['PUT', `${P}/${id}/outbound`, { enabled: false }],
  ['POST', `${P}/uploads`, { name: 'a.csv', content: 'a', encoding: 'utf8' }],
  ['PATCH', `${P}/uploads/${sub}`, { sheet: 'Sheet1' }],
  ['DELETE', `${P}/uploads/${sub}`],
  ['POST', `${P}/${id}/files`, { name: 'a.csv', content: 'a', encoding: 'utf8' }],
  ['POST', `${P}/${id}/files/${sub}/apply`, {}],
  ['DELETE', `${P}/${id}/files/${sub}`],
  ['POST', `${P}/${id}/webhook-failures/${sub}/replay`],
  ['POST', `${P}/${id}/webhook-failures/${sub}/resolve`, {}],
  ['DELETE', `${P}/${id}/zapier-hooks/hook1`],
];

describe('connections are Live-only: a Test-mode principal cannot write', () => {
  it('covers every mutating connection route in the OpenAPI document', async () => {
    const res = await app.request('/api/v1/openapi.json', { headers: liveKey }, kit.env);
    const doc = (await res.json()) as { paths: Record<string, Record<string, unknown>> };
    const documented = new Set<string>();
    for (const [path, ops] of Object.entries(doc.paths)) {
      if (!path.startsWith('/api/v1/connections')) continue;
      for (const method of Object.keys(ops))
        if (method !== 'get') documented.add(`${method.toUpperCase()} ${path}`);
    }
    const tested = new Set(
      mutating().map(([m, p]) => {
        const generic = p
          .replace(id, '{id}')
          .replaceAll(sub, '\u0000')
          .replace(/\/zapier-hooks\/hook1$/, '/zapier-hooks/{hookId}')
          .replace(/\/hooks\/(register|unregister)$/, '/hooks/{action}');
        return `${m} ${generic}`;
      }),
    );
    const norm = (s: string) => s.replace(/\{(fileId|linkId|opId|cid|retentionId)\}/g, '\u0000');
    // Mode-aware, not Live-only: the key is minted in the principal's own mode and never changes the connection (N1 D8).
    const modeAware = new Set(['POST /api/v1/connections/{id}/zapier-key']);
    const missing = [...documented].map(norm).filter((d) => !tested.has(d) && !modeAware.has(d));
    // The OAuth callback is the vendor's redirect with a session check, not a write from a principal's key.
    expect(missing.filter((d) => !d.includes('/oauth/{type}/callback'))).toEqual([]);
  });

  it('refuses a Test key with connections:write on every one, and changes nothing', async () => {
    const before = await dump();
    for (const [method, path, body] of mutating()) {
      const res = await call(method, path, body, testKey);
      expect([method, path, res.status, res.json.code]).toEqual([
        method,
        path,
        404,
        expect.stringMatching(/NOT_FOUND$/),
      ]);
    }
    expect(await dump()).toBe(before);
  });
});

describe('a Live key with connections:write still writes', () => {
  it('updates, syncs and deletes', async () => {
    expect((await call('PATCH', `${P}/${id}`, { name: 'Renamed' })).status).toBe(200);
    expect((await call('POST', `${P}/${id}/sync`)).status).toBeLessThan(300);
    expect((await call('DELETE', `${P}/${id}`)).status).toBe(200);
    expect((await call('GET', `${P}/${id}`)).status).toBe(404);
  });
});
