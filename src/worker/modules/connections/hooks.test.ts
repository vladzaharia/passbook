import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { mockOAuth } from '../../../../test/helpers/mock-oauth.ts';
import { BackfillSchema } from '../../../shared/contracts/connections-hooks.ts';
import demo from '../../connectors/demo/index.ts';
import { connectors } from '../../connectors/registry.ts';
import type { ConnectorContext, ConnectorDefinition, ManagedHook } from '../../connectors/types.ts';
import type { SessionAuth } from '../../platform/auth-types.ts';
import { all, first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { resetDeps, setDeps } from './deps.ts';
import {
  backfill,
  RENEW_AHEAD_MS,
  registerHooks,
  renewDueHooks,
  unregisterHooks,
} from './hooks.ts';
import { finishOAuth, startOAuth } from './oauth-flow.ts';
import { revokeOAuth } from './oauth-tokens.ts';
import { getConnection } from './repo.ts';
import { listHooks } from './repo-hooks.ts';
import {
  addMembership,
  createDemo,
  type Kit,
  makeKit,
  publicResolver,
  withWorkflow,
} from './test-kit.ts';

const DAY = 24 * 3_600_000;

/** A vendor that lives in memory and is called through the connector's safe-fetch. */
function fakeVendor() {
  const live = new Map<string, ManagedHook>();
  const calls: string[] = [];
  let seq = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.pathname}`);
    if (url.hostname === 'auth.acme.example')
      return Response.json({ access_token: 'AT-1', refresh_token: 'RT-1', expires_in: 3600 });
    if (method === 'DELETE') live.delete(url.pathname.split('/').pop() ?? '');
    return Response.json({});
  }) as typeof fetch;
  const hook = (now: number): ManagedHook => ({
    id: `h${++seq}`,
    topic: 'orders',
    expiresAt: now + 2 * DAY,
  });
  const definition = {
    ...demo,
    type: 'acme',
    egress: () => ['https://api.acme.example'],
    capabilities: { ...demo.capabilities, inbound: { webhook: 'managed' } },
    registerWebhooks: async (cc: ConnectorContext<unknown, unknown>, url: string) => {
      await cc.fetch('https://api.acme.example/hooks', {
        method: 'POST',
        body: JSON.stringify({ url }),
      });
      const h = hook(cc.now());
      live.set(h.id, h);
      return [h];
    },
    renewWebhooks: async (
      cc: ConnectorContext<unknown, unknown>,
      hooks: readonly ManagedHook[],
    ) => {
      const out: ManagedHook[] = [];
      for (const h of hooks) {
        await cc.fetch(`https://api.acme.example/hooks/${h.id}`, { method: 'PUT' });
        const next = { ...h, expiresAt: cc.now() + 30 * DAY };
        live.set(h.id, next);
        out.push(next);
      }
      return out;
    },
    unregisterWebhooks: async (
      cc: ConnectorContext<unknown, unknown>,
      hooks: readonly ManagedHook[],
    ) => {
      for (const h of hooks)
        await cc.fetch(`https://api.acme.example/hooks/${h.id}`, { method: 'DELETE' });
    },
    oauth: {
      hosts: ['auth.acme.example'],
      authorizeUrl: () => 'https://auth.acme.example/authorize',
      tokenUrl: () => 'https://auth.acme.example/token',
      revokeUrl: () => 'https://auth.acme.example/revoke',
      scopes: () => ['read'],
    },
  } as unknown as ConnectorDefinition;
  return { live, calls, fetchImpl, definition };
}

let kit: Kit;
let vendor: ReturnType<typeof fakeVendor>;
let connId: string;
const actor = () => kit.actor;

beforeEach(async () => {
  vendor = fakeVendor();
  const real = connectors.get.bind(connectors);
  vi.spyOn(connectors, 'get').mockImplementation(
    (t) => (t === 'demo' || t === 'acme' ? vendor.definition : real(t)) as never,
  );
  kit = await makeKit();
  Object.assign(kit.env, { OAUTH_ACME_CLIENT_ID: 'cid', OAUTH_ACME_CLIENT_SECRET: 'csecret' });
  resetDeps();
  setDeps({ resolver: publicResolver, sleep: async () => {}, fetchImpl: vendor.fetchImpl });
  connId = (await createDemo(kit)).id;
  await run(kit.env.DB, "UPDATE connections SET mode = 'webhook' WHERE id = ?", [connId]);
});

afterEach(() => {
  vi.restoreAllMocks();
  resetDeps();
});

describe('managed hooks', () => {
  it('registers at the vendor and stores the registration', async () => {
    const state = await registerHooks(kit.sctx, actor(), connId);
    expect(state.registered).toBe(1);
    expect(vendor.calls).toContain('POST /hooks');
    const rows = await listHooks(kit.env.DB, kit.org.id, connId);
    expect(rows.map((h) => h.id)).toEqual(['h1']);
  });

  it('refuses a connector that does not manage hooks', async () => {
    vendor.definition.capabilities = { ...demo.capabilities } as never;
    await expect(registerHooks(kit.sctx, actor(), connId)).rejects.toMatchObject({
      code: 'HOOKS_UNSUPPORTED',
    });
  });

  it('renews hooks that expire soon and leaves the others', async () => {
    await registerHooks(kit.sctx, actor(), connId);
    await renewDueHooks(kit.sctx);
    expect(vendor.calls.some((c) => c.startsWith('PUT'))).toBe(false);
    kit.clock.set(kit.clock.now() + DAY + DAY / 2);
    await renewDueHooks(kit.sctx);
    expect(vendor.calls.some((c) => c.startsWith('PUT'))).toBe(true);
    const [h] = await listHooks(kit.env.DB, kit.org.id, connId);
    expect(h?.expiresAt).toBeGreaterThan(kit.clock.now() + RENEW_AHEAD_MS);
    vendor.calls.length = 0;
    await renewDueHooks(kit.sctx);
    expect(vendor.calls).toEqual([]);
  });

  it('unregisters at the vendor and forgets the rows', async () => {
    await registerHooks(kit.sctx, actor(), connId);
    const state = await unregisterHooks(kit.sctx, actor(), connId);
    expect(state.registered).toBe(0);
    expect(vendor.calls).toContain('DELETE /hooks/h1');
    expect(await listHooks(kit.env.DB, kit.org.id, connId)).toEqual([]);
  });

  it('keeps the rows when the vendor refuses to unregister', async () => {
    await registerHooks(kit.sctx, actor(), connId);
    vendor.definition.unregisterWebhooks = async () => {
      throw new Error('vendor down');
    };
    await expect(unregisterHooks(kit.sctx, actor(), connId)).rejects.toThrow();
    expect(await listHooks(kit.env.DB, kit.org.id, connId)).toHaveLength(1);
  });
});

describe('revoke', () => {
  it('unregisters the vendor hooks through the real seam', async () => {
    await registerHooks(kit.sctx, actor(), connId);
    const mock = mockOAuth();
    setDeps({ fetchImpl: mock.fetchImpl });
    const user = await makeUser(kit);
    await addMembership(kit, user.id, ['org_admin']);
    const made = await makeSession(kit, { userId: user.id, roles: ['admin'] });
    const caller: SessionAuth = {
      kind: 'session',
      userId: user.id,
      sessionId: await sha256Hex(made.cookieValue),
      roles: ['admin'],
      csrfSecret: made.csrf,
      amr: 'oidc',
      mode: 'live',
    };
    const conn = async () => (await getConnection(kit.env.DB, connId))!;
    const url = await startOAuth(kit.sctx, vendor.definition, await conn(), caller);
    const state = new URL(url).searchParams.get('state') ?? '';
    await finishOAuth(kit.sctx, vendor.definition, caller, { state, code: 'code-1' });
    const seen: string[] = [];
    setDeps({
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = new URL(String(input));
        if (u.hostname === 'api.acme.example') {
          seen.push(`${init?.method ?? 'GET'} ${u.pathname}`);
          return Response.json({});
        }
        return mock.fetchImpl(input, init);
      }) as typeof fetch,
    });
    await revokeOAuth(kit.sctx, vendor.definition, await conn());
    expect(seen).toContain('DELETE /hooks/h1');
    expect(await listHooks(kit.env.DB, kit.org.id, connId)).toEqual([]);
    expect(
      await first(kit.env.DB, 'SELECT 1 FROM connection_oauth WHERE connection_id = ?', [connId]),
    ).toBeNull();
  });
});

describe('backfill', () => {
  const DAY_MS = DAY;
  it('starts one backfill run of its own, chained by the engine, and joins the same window', async () => {
    const wf = withWorkflow(kit);
    const now = kit.clock.now();
    const window = { from: now - 30 * DAY_MS, to: now - DAY_MS };
    const a = await backfill(wf.sctx, actor(), connId, window);
    const again = await backfill(wf.sctx, actor(), connId, window);
    expect(again.workflowInstanceId).toBe(a.workflowInstanceId);
    expect(new Set(wf.created.map((c) => c.id)).size).toBe(1);
    expect(wf.created[0]?.params).toMatchObject({
      trigger: 'backfill',
      connectionId: connId,
      window: { since: window.from, until: window.to },
    });
    const rows = await all(
      kit.env.DB,
      "SELECT 1 FROM audit_log WHERE action = 'connection.backfill'",
    );
    expect(rows.length).toBeGreaterThan(0);
    // Audited once, as a backfill.
    expect(
      await all(kit.env.DB, "SELECT 1 FROM audit_log WHERE action = 'connection.sync'"),
    ).toEqual([]);
  });

  it('refuses a bound that is not in milliseconds since the epoch', async () => {
    await expect(
      backfill(kit.sctx, actor(), connId, { from: 1_700_000_000, to: 1_700_086_400 }),
    ).rejects.toMatchObject({
      code: 'BACKFILL_WINDOW',
      message: expect.stringContaining('milliseconds since the epoch'),
    });
  });

  it('refuses a window over a year, one in the future, and a source that cannot list', async () => {
    const now = kit.clock.now();
    await expect(
      backfill(kit.sctx, actor(), connId, { from: now - 400 * DAY_MS, to: now }),
    ).rejects.toMatchObject({ code: 'BACKFILL_WINDOW' });
    await expect(
      backfill(kit.sctx, actor(), connId, { from: now, to: now + DAY_MS }),
    ).rejects.toMatchObject({ code: 'BACKFILL_WINDOW' });
    vendor.definition.capabilities = { auth: 'none' } as never;
    await expect(
      backfill(kit.sctx, actor(), connId, { from: now - DAY_MS, to: now }),
    ).rejects.toMatchObject({ code: 'BACKFILL_UNSUPPORTED' });
  });

  it('refuses a connector that lists but cannot limit a pull to a range', async () => {
    const now = kit.clock.now();
    const wf = withWorkflow(kit);
    vendor.definition.capabilities = { read: { list: true }, auth: 'none' } as never;
    await expect(
      backfill(wf.sctx, actor(), connId, { from: now - DAY_MS, to: now }),
    ).rejects.toMatchObject({
      code: 'BACKFILL_UNSUPPORTED',
      status: 422,
      message: "This connector can't backfill a date range.",
    });
    expect(wf.created).toEqual([]);
  });

  it('still refuses from at or after to', () => {
    expect(BackfillSchema.safeParse({ from: 10, to: 10 }).success).toBe(false);
    expect(BackfillSchema.safeParse({ from: 11, to: 10 }).success).toBe(false);
  });
});
