import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import { createApp } from '../app.ts';
import { createApiKeyStore } from '../modules/api-keys/service.ts';
import { createSessionStore } from '../modules/auth/sessions.ts';
import { setupApi } from '../modules/webhooks/api-test-fixtures.ts';
import { denyAllStores } from './auth.ts';
import { isPublicHandler } from './openapi.ts';

// Scoping a router's guards to its own routes must not leave a route open that leaned on another
// router's wildcard guard. Every non-public route under every /api/v1 prefix refuses an anonymous
// request and a key with no scopes; a signed-in person with no role anywhere is refused on the
// platform-only prefixes; a read_only member and an admin of another org are refused on the
// org-scoped routes.
// Own credential in the route itself (signed link, invitation token, pairing code): refused for another reason.
const OWN_CREDENTIAL = [
  'GET /api/v1/org-exports/:exportId/download',
  'GET /api/v1/orgs/invitations/accept',
  'POST /api/v1/orgs/invitations/accept',
  'POST /api/v1/orgs/invitations/preview',
];
// Answer anyone: the session probe and the API document.
const ANYONE = ['GET /api/v1/session', 'GET /api/v1/openapi.json', 'GET /api/v1/docs'];
// A key may read itself, and the scanner pairing routes take a pairing code, not a key.
const KEY_OK = [
  'GET /api/v1/api-keys/me',
  'POST /api/v1/scan/pair/preview',
  'POST /api/v1/scan/pair',
  'POST /api/v1/scan/unpair',
];

type Row = { key: string; method: string; path: string };

let cached: Row[] | undefined;
function inventory(): Row[] {
  cached ??= buildInventory();
  return cached;
}

function buildInventory(): Row[] {
  const routes = createApp({ stores: fakeAuth().stores }).routes;
  const seen = new Map<string, Row & { open: boolean }>();
  for (const r of routes) {
    if (r.method === 'ALL' || !r.path.startsWith('/api/v1/')) continue;
    const key = `${r.method} ${r.path}`;
    const prev = seen.get(key);
    seen.set(key, {
      key,
      method: r.method,
      path: r.path,
      open: (prev?.open ?? false) || isPublicHandler(r.handler),
    });
  }
  return [...seen.values()].filter(
    (r) => !r.open && !OWN_CREDENTIAL.includes(r.key) && !ANYONE.includes(r.key),
  );
}

const sample = (path: string) =>
  path.replace(/:[A-Za-z0-9_]+(\{[^}]*\})?/g, 'x').replace(/\*/g, 'x');
const GUARDED = new Set([401, 403]);
// A refused caller gets the same 404 as an unknown sha (scan/routes-screen-art.ts).
const HIDES_REFUSAL = new Set(['GET /api/v1/scan/screen/art/:sha']);
const guarded = (key: string, st: number) => GUARDED.has(st) || (HIDES_REFUSAL.has(key) && st === 404);
const REFUSED = new Set([401, 403, 404, 422]);
// The org in the path: `:orgId`, or `:id` straight after /orgs.
const inOrg = (path: string, orgId: string) =>
  sample(path.replace(/\/orgs\/:id(?=\/|$)/, '/orgs/:orgId').replace(/:orgId/g, orgId));
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const orgRoutes = () => inventory().filter((r) => /^\/api\/v1\/orgs\/:(orgId|id)\b/.test(r.path));

let api: Awaited<ReturnType<typeof setupApi>>;
// api.call builds the whole app for every request; build it once and reuse it.
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  api = await setupApi();
  const { env, clock } = api.rig.kit;
  app = createApp({
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(env, clock),
      apiKeys: createApiKeyStore(env, clock),
    },
    clock,
  });
});

async function status(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<number> {
  const pending: Promise<unknown>[] = [];
  const executionCtx = {
    waitUntil: (p: Promise<unknown>) => void pending.push(p),
    passThroughOnException: () => undefined,
    props: {},
  } as unknown as ExecutionContext;
  const res = await app.request(
    `https://wallet.test${path}`,
    {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    api.rig.kit.env,
    executionCtx,
  );
  await Promise.all(pending);
  await res.text();
  return res.status;
}

// One test per prefix group, so no single test carries every route.
const byGroup = (rows: Row[]) => {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const g = r.path.split('/')[3] ?? '';
    groups.set(g, [...(groups.get(g) ?? []), r]);
  }
  return groups;
};
const GROUPS = [...byGroup(inventory()).keys()];

it('has routes to check', () => {
  expect(inventory().length).toBeGreaterThan(400);
  expect(new Set(inventory().map((r) => r.path.split('/')[3])).size).toBeGreaterThan(40);
});

describe('refuses an anonymous request on every non-public route', () => {
  it('covers every route in the inventory', () => {
    const n = [...byGroup(inventory()).values()].reduce((t, g) => t + g.length, 0);
    expect(n).toBe(inventory().length);
  });
  it.each(GROUPS)('under /api/v1/%s', async (group) => {
    const open: string[] = [];
    for (const r of byGroup(inventory()).get(group) ?? []) {
      const st = await status(r.method, sample(r.path), r.method === 'GET' ? undefined : {});
      if (!guarded(r.key, st)) open.push(`${r.key} -> ${st}`);
    }
    expect(open).toEqual([]);
  });
});

it('refuses a signed-in person with no role on the platform-only routes', async () => {
  const person = await api.outsider();
  const open: string[] = [];
  for (const r of inventory()) {
    if (!/^\/api\/v1\/(platform|idp)\b/.test(r.path)) continue;
    const st = await status(r.method, sample(r.path), r.method === 'GET' ? undefined : {}, person);
    if (!GUARDED.has(st)) open.push(`${r.key} -> ${st}`);
  }
  expect(open).toEqual([]);
});

describe('refuses a key with no scopes on every non-public route', () => {
  it('covers every route in the inventory except the key-ok ones', () => {
    const n = [...byGroup(inventory()).values()].flat().filter((x) => !KEY_OK.includes(x.key));
    expect(n.length).toBe(inventory().length - KEY_OK.length);
  });
  it.each(GROUPS)('under /api/v1/%s', async (group) => {
    const key = await api.key({ scopes: [] });
    const open: string[] = [];
    const rows = (byGroup(inventory()).get(group) ?? []).filter((x) => !KEY_OK.includes(x.key));
    for (const r of rows) {
      const st = await status(r.method, sample(r.path), r.method === 'GET' ? undefined : {}, key);
      if (!guarded(r.key, st)) open.push(`${r.key} -> ${st}`);
    }
    expect(open).toEqual([]);
  });
});

it('refuses a read_only member on every org write route', async () => {
  const reader = await api.member(['read_only']);
  const open: string[] = [];
  for (const r of orgRoutes().filter((x) => WRITES.has(x.method))) {
    const st = await status(r.method, inOrg(r.path, api.rig.orgId), {}, reader);
    if (!REFUSED.has(st)) open.push(`${r.key} -> ${st}`);
  }
  expect(open).toEqual([]);
});

it('refuses an admin of another org on every org route', async () => {
  const other = await api.otherOrg();
  const stranger = await api.member(['org_admin'], { orgId: other });
  const open: string[] = [];
  for (const r of orgRoutes()) {
    const st = await status(
      r.method,
      inOrg(r.path, api.rig.orgId),
      r.method === 'GET' ? undefined : {},
      stranger,
    );
    if (!REFUSED.has(st)) open.push(`${r.key} -> ${st}`);
  }
  expect(open).toEqual([]);
});

// The prefixes whose unknown paths answered an anonymous caller 401 before routers scoped their
// guards (a 404 would let anyone list which routes exist). GET only for the last five: their
// unknown POST was already a 404.
const UNKNOWN_401 = [
  '/api/v1/me',
  '/api/v1/orgs',
  '/api/v1/brand',
  '/api/v1/templates',
  '/api/v1/template-reviews',
  '/api/v1/passes',
  '/api/v1/pass-imports',
  '/api/v1/bundles',
  '/api/v1/join-links',
  '/api/v1/test-inbox',
  '/api/v1/broadcasts',
  '/api/v1/message-rules',
  '/api/v1/holders',
  '/api/v1/offboard',
  '/api/v1/delivery',
  '/api/v1/connections',
  '/api/v1/connectors',
  '/api/v1/webhook-endpoints',
  '/api/v1/events',
  '/api/v1/api-keys',
  '/api/v1/api-keys/me',
  '/api/v1/settings',
  '/api/v1/metrics',
  '/api/v1/scanners',
  '/api/v1/scan-setups',
  '/api/v1/scanning-sessions',
  '/api/v1/scan-events',
  '/api/v1/scan-staff',
  '/api/v1/scan-zones',
  '/api/v1/scans',
  '/api/v1/roll-calls',
];
const UNKNOWN_401_GET = [
  '/api/v1/request-logs',
  '/api/v1/operations',
  '/api/v1/identities',
  '/api/v1/identity-runs',
  '/api/v1/users',
  '/api/v1/data-requests',
];

it('answers an anonymous request to an unknown path under an auth-required prefix with 401', async () => {
  const wrong: string[] = [];
  for (const prefix of [...UNKNOWN_401, ...UNKNOWN_401_GET]) {
    const get = await status('GET', `${prefix}/no-such-route-zz`);
    if (get !== 401) wrong.push(`GET ${prefix} -> ${get}`);
    if (UNKNOWN_401_GET.includes(prefix)) continue;
    const post = await status('POST', `${prefix}/no-such-route-zz`, {});
    if (post !== 401) wrong.push(`POST ${prefix} -> ${post}`);
  }
  expect(wrong).toEqual([]);
});
