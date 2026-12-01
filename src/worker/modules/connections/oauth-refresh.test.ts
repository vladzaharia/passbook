import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { type MockOAuth, mockOAuth } from '../../../../test/helpers/mock-oauth.ts';
import demo from '../../connectors/demo/index.ts';
import { connectors } from '../../connectors/registry.ts';
import type { ConnectorDefinition } from '../../connectors/types.ts';
import { CRON_HOOKS, MINUTE_CRON } from '../../jobs/cron.ts';
import type { SessionAuth } from '../../platform/auth-types.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { Logger } from '../../platform/log.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { setDeps } from './deps.ts';
import { finishOAuth, startOAuth } from './oauth-flow.ts';
import { OAUTH_RECONNECT } from './oauth-reconnect.ts';
import { refreshOAuthTokens } from './oauth-refresh-job.ts';
import { accessToken, revokeOAuth } from './oauth-tokens.ts';
import { getConnection } from './repo.ts';
import { getCredential } from './repo-credentials.ts';
import { addMembership, createDemo, type Kit, makeKit, publicResolver } from './test-kit.ts';

const def = {
  ...demo,
  type: 'acme',
  oauth: {
    hosts: ['auth.acme.example'],
    authorizeUrl: () => 'https://auth.acme.example/authorize',
    tokenUrl: () => 'https://auth.acme.example/token',
    revokeUrl: () => 'https://auth.acme.example/revoke',
    scopes: () => ['read'],
  },
} as unknown as ConnectorDefinition;

let kit: Kit;
let mock: MockOAuth;
let connId: string;
let caller: SessionAuth;
let logged: string[];
let ctx: ServiceContext;
let userId: string;

const HOUR = 3_600_000;
const conn = async () => (await getConnection(kit.env.DB, connId))!;
const refreshes = () => mock.count('token', 'refresh_token');

afterEach(() => vi.restoreAllMocks());

beforeEach(async () => {
  // The hook resolves the connector by the connection's type; the demo connector gets OAuth for these tests.
  const real = connectors.get.bind(connectors);
  vi.spyOn(connectors, 'get').mockImplementation(
    (t) => (t === 'demo' || t === 'acme' ? def : real(t)) as never,
  );
  kit = await makeKit();
  Object.assign(kit.env, { OAUTH_ACME_CLIENT_ID: 'cid', OAUTH_ACME_CLIENT_SECRET: 'csecret' });
  mock = mockOAuth();
  logged = [];
  const sink = (_e: string, data?: unknown) => void logged.push(JSON.stringify(data ?? {}));
  const log: Logger = {
    debug: sink,
    info: sink,
    warn: sink,
    error: sink,
    child: () => log,
  };
  ctx = { ...kit.sctx, log };
  setDeps({ resolver: publicResolver, sleep: async () => {}, fetchImpl: mock.fetchImpl });
  connId = (await createDemo(kit)).id;
  // The hook only refreshes connections that ran in the last week.
  await run(kit.env.DB, 'UPDATE connections SET last_run_at = ? WHERE id = ?', [
    kit.clock.now(),
    connId,
  ]);
  const user = await makeUser(kit);
  await addMembership(kit, user.id, ['org_admin']);
  userId = user.id;
});

/** A fresh session, so a sign-in after the clock moved still has one. */
async function signIn(): Promise<void> {
  const user = { id: userId };
  const made = await makeSession(kit, { userId: user.id, roles: ['admin'] });
  caller = {
    kind: 'session',
    userId: user.id,
    sessionId: await sha256Hex(made.cookieValue),
    roles: ['admin'],
    csrfSecret: made.csrf,
    amr: 'oidc',
    mode: 'live',
  };
}

async function connect(): Promise<void> {
  await signIn();
  const url = await startOAuth(ctx, def, await conn(), caller);
  const state = new URL(url).searchParams.get('state') ?? '';
  await finishOAuth(ctx, def, caller, { state, code: 'code-1' });
}

describe('minute hook', () => {
  it('is registered as a minute hook', () => {
    const names = (CRON_HOOKS[MINUTE_CRON] ?? []).map((h) => h.name);
    expect(names).toContain('connections.oauth_refresh');
  });

  it('refreshes a token that expires soon and leaves a fresh one alone', async () => {
    await connect();
    await refreshOAuthTokens(ctx);
    expect(refreshes()).toBe(0);
    kit.clock.set(kit.clock.now() + HOUR - 5 * 60_000);
    await refreshOAuthTokens(ctx);
    expect(refreshes()).toBe(1);
    expect(await accessToken(ctx, def, await conn())).toBe('AT-2');
    expect(refreshes()).toBe(1);
  });

  it('rotates once when the hook and a sync refresh together', async () => {
    await connect();
    kit.clock.set(kit.clock.now() + HOUR);
    const release = mock.hold();
    let sleeps = 0;
    setDeps({
      sleep: async () => {
        if (++sleeps >= 2) release();
        await new Promise((r) => setTimeout(r, 5));
      },
    });
    const c = await conn();
    const [, synced] = await Promise.all([refreshOAuthTokens(ctx), accessToken(ctx, def, c)]);
    expect(refreshes()).toBe(1);
    expect(synced).toBe('AT-2');
    expect(await accessToken(ctx, def, await conn())).toBe('AT-2');
    expect(refreshes()).toBe(1);
  });

  it('skips a connection that waits for a reconnect, without calling the vendor', async () => {
    await connect();
    kit.clock.set(kit.clock.now() + HOUR);
    mock.failToken = { status: 400, error: 'invalid_grant' };
    await refreshOAuthTokens(ctx);
    expect(refreshes()).toBe(1);
    await refreshOAuthTokens(ctx);
    await refreshOAuthTokens(ctx);
    expect(refreshes()).toBe(1);
  });
});

describe('refresh after a 401', () => {
  it('replaces the rejected token once, and returns the new one to a later caller', async () => {
    await connect();
    expect(await accessToken(ctx, def, await conn(), { rejected: 'AT-1' })).toBe('AT-2');
    expect(await accessToken(ctx, def, await conn(), { rejected: 'AT-1' })).toBe('AT-2');
    expect(refreshes()).toBe(1);
  });
});

describe('a refused refresh', () => {
  it('marks the connection for reconnect with a stable code and stops retrying', async () => {
    await connect();
    kit.clock.set(kit.clock.now() + HOUR);
    mock.failToken = { status: 400, error: 'invalid_grant' };
    await expect(accessToken(ctx, def, await conn())).rejects.toMatchObject({
      code: 'AUTH',
      permanent: true,
    });
    const row = await conn();
    expect(row.lastErrorCode).toBe(OAUTH_RECONNECT);
    expect(row.health).toBe('failing');
    await expect(accessToken(ctx, def, await conn())).rejects.toMatchObject({ permanent: true });
    expect(refreshes()).toBe(1);
  });

  it('clears the mark when the person signs in again', async () => {
    await connect();
    kit.clock.set(kit.clock.now() + HOUR);
    mock.failToken = { status: 400, error: 'invalid_grant' };
    await expect(accessToken(ctx, def, await conn())).rejects.toThrow();
    mock.failToken = null;
    await connect();
    expect((await conn()).lastErrorCode).toBeNull();
    expect(await accessToken(ctx, def, await conn())).toMatch(/^AT-/);
  });

  it('keeps token values out of the logs', async () => {
    await connect();
    kit.clock.set(kit.clock.now() + HOUR);
    mock.failToken = { status: 400, error: 'invalid_grant' };
    await expect(accessToken(ctx, def, await conn())).rejects.toThrow();
    await revokeOAuth(ctx, def, await conn());
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join('\n')).not.toMatch(/AT-\d|RT-\d|csecret/);
  });
});

describe('revoke', () => {
  it('unregisters the vendor hooks, revokes, and deletes every token', async () => {
    await connect();
    const order: string[] = [];
    setDeps({
      unregisterHooks: async () => {
        order.push(
          `unregister:${(await getCredential(kit.env.DB, kit.org.id, connId)) ? 'tokens' : 'gone'}`,
        );
      },
    });
    await revokeOAuth(ctx, def, await conn());
    expect(order).toEqual(['unregister:tokens']);
    expect(mock.count('revoke')).toBe(1);
    expect(await getCredential(kit.env.DB, kit.org.id, connId)).toBeNull();
    expect(
      await first(kit.env.DB, 'SELECT 1 FROM connection_oauth WHERE connection_id = ?', [connId]),
    ).toBeNull();
  });

  it('still drops the tokens when unregistering fails', async () => {
    await connect();
    setDeps({
      unregisterHooks: async () => {
        throw new Error('vendor down');
      },
    });
    await revokeOAuth(ctx, def, await conn());
    expect(await getCredential(kit.env.DB, kit.org.id, connId)).toBeNull();
  });
});
