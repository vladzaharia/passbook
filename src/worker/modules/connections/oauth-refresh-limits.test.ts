import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { type MockOAuth, mockOAuth } from '../../../../test/helpers/mock-oauth.ts';
import demo from '../../connectors/demo/index.ts';
import { connectors } from '../../connectors/registry.ts';
import type { ConnectorDefinition } from '../../connectors/types.ts';
import type { SessionAuth } from '../../platform/auth-types.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { Logger } from '../../platform/log.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { setDeps } from './deps.ts';
import { closeRun, type RunOutcome } from './health.ts';
import { finishOAuth, startOAuth } from './oauth-flow.ts';
import { needsReconnect, OAUTH_RECONNECT } from './oauth-reconnect.ts';
import { refreshOAuthTokens, TICK_BUDGET_MS } from './oauth-refresh-job.ts';
import { accessToken, revokeOAuth } from './oauth-tokens.ts';
import { getConnection } from './repo.ts';
import { getCredential } from './repo-credentials.ts';
import { claimLease } from './repo-oauth.ts';
import { insertRun } from './repo-runs.ts';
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
let ctx: ServiceContext;
let logged: { event: string; data: unknown }[];
let userId: string;
const HOUR = 3_600_000;
const refreshes = () => mock.count('token', 'refresh_token');

afterEach(() => vi.restoreAllMocks());

beforeEach(async () => {
  const real = connectors.get.bind(connectors);
  vi.spyOn(connectors, 'get').mockImplementation(
    (t) => (t === 'demo' || t === 'acme' ? def : real(t)) as never,
  );
  kit = await makeKit();
  Object.assign(kit.env, { OAUTH_ACME_CLIENT_ID: 'cid', OAUTH_ACME_CLIENT_SECRET: 'csecret' });
  mock = mockOAuth();
  logged = [];
  const sink = (event: string, data?: unknown) => void logged.push({ event, data });
  const log: Logger = { debug: sink, info: sink, warn: sink, error: sink, child: () => log };
  ctx = { ...kit.sctx, log };
  setDeps({ resolver: publicResolver, sleep: async () => {}, fetchImpl: mock.fetchImpl });
  // The database outlives a test, so the hook must not see an earlier test's connections.
  await run(kit.env.DB, 'DELETE FROM connection_oauth');
  const user = await makeUser(kit);
  await addMembership(kit, user.id, ['org_admin']);
  userId = user.id;
});

/** A connected connection that ran just now (the hook skips idle ones). */
async function connected(): Promise<string> {
  const id = (await createDemo(kit)).id;
  await run(kit.env.DB, 'UPDATE connections SET last_run_at = ? WHERE id = ?', [
    kit.clock.now(),
    id,
  ]);
  const made = await makeSession(kit, { userId, roles: ['admin'] });
  const caller: SessionAuth = {
    kind: 'session',
    userId,
    sessionId: await sha256Hex(made.cookieValue),
    roles: ['admin'],
    csrfSecret: made.csrf,
    amr: 'oidc',
    mode: 'live',
  };
  const url = await startOAuth(ctx, def, (await getConnection(kit.env.DB, id))!, caller);
  const state = new URL(url).searchParams.get('state') ?? '';
  await finishOAuth(ctx, def, caller, { state, code: 'code-1' });
  return id;
}

/** Starts and closes a run of the connection the way a finished sync does. */
async function closeSync(id: string, failure: RunOutcome['failure']): Promise<void> {
  const runId = kit.ids.id();
  await insertRun(
    kit.sctx,
    {
      id: runId,
      connectionId: id,
      trigger: 'webhook',
      startedAt: kit.clock.now(),
      expected: {
        orgId: kit.org.id,
        generation: (await row(id)).generation,
        credentialKeysetCommitment: kit.credentialKeysetCommitment,
      },
    },
    { orgId: kit.org.id },
  );
  const outcome: RunOutcome = {
    source: 'webhook',
    instanceId: null,
    runId,
    orgId: kit.org.id,
    generation: (await row(id)).generation,
    connectionMode: (await row(id)).mode,
    credentialKeysetCommitment: kit.credentialKeysetCommitment,
    totals: { seen: 0, changed: 0, created: 0, missing: 0, errors: 0 },
    failure,
    stale: false,
    startedAt: kit.clock.now(),
  };
  await closeRun(kit.sctx, id, outcome, { countsForBreaker: true });
}

const row = async (id: string) => (await getConnection(kit.env.DB, id))!;

describe('the reconnect mark', () => {
  it('survives a sync that finishes after the refused refresh, with no further vendor calls', async () => {
    const id = await connected();
    kit.clock.set(kit.clock.now() + HOUR);
    mock.failToken = { status: 400, error: 'invalid_grant' };
    await expect(accessToken(ctx, def, await row(id))).rejects.toMatchObject({ code: 'AUTH' });
    await closeSync(id, { code: 'AUTH', httpStatus: null, retryAfterMs: null });
    const after = await row(id);
    expect(after.lastErrorCode).toBe(OAUTH_RECONNECT);
    expect(after.nextRunAt).toBeNull();
    expect(await needsReconnect(ctx, after)).toBe(true);
    for (let i = 0; i < 3; i++) await refreshOAuthTokens(ctx);
    await expect(accessToken(ctx, def, after)).rejects.toMatchObject({ permanent: true });
    expect(refreshes()).toBe(1);
  });

  it('is read for the connection of its own org only', async () => {
    const id = await connected();
    kit.clock.set(kit.clock.now() + HOUR);
    mock.failToken = { status: 400, error: 'invalid_grant' };
    await expect(accessToken(ctx, def, await row(id))).rejects.toThrow();
    expect(await needsReconnect(ctx, { id, orgId: kit.org.id })).toBe(true);
    expect(await needsReconnect(ctx, { id, orgId: 'other-org' })).toBe(false);
  });
});

describe('a look-ahead refusal while the access token still works', () => {
  it('reports reconnect after a sync that finishes, and does not reschedule it', async () => {
    const id = await connected();
    kit.clock.set(kit.clock.now() + HOUR - 5 * 60_000);
    mock.failToken = { status: 400, error: 'invalid_grant' };
    await refreshOAuthTokens(ctx);
    expect(await needsReconnect(ctx, await row(id))).toBe(true);
    await closeSync(id, null);
    const after = await row(id);
    expect(after.health).toBe('failing');
    expect(after.lastErrorCode).toBe(OAUTH_RECONNECT);
    expect(after.nextRunAt).toBeNull();
  });
});

describe('a refusal that is not invalid_grant', () => {
  it('marks nothing, and the hook logs one config error per type per tick', async () => {
    const a = await connected();
    const b = await connected();
    kit.clock.set(kit.clock.now() + HOUR);
    mock.failToken = { status: 401, error: 'invalid_client' };
    await refreshOAuthTokens(ctx);
    expect(refreshes()).toBe(1);
    expect(logged.filter((l) => l.event === 'connection.oauth.client_rejected')).toHaveLength(1);
    for (const id of [a, b]) {
      expect((await row(id)).lastErrorCode).not.toBe(OAUTH_RECONNECT);
      expect(await needsReconnect(ctx, await row(id))).toBe(false);
    }
    mock.failToken = null;
    await refreshOAuthTokens(ctx);
    expect(await accessToken(ctx, def, await row(a))).toMatch(/^AT-/);
  });
});

describe('refresh after a 401', () => {
  it('refreshes once when the vendor rejects every new token, then gives AUTH', async () => {
    const id = await connected();
    expect(await accessToken(ctx, def, await row(id), { rejected: 'AT-1' })).toBe('AT-2');
    kit.clock.set(kit.clock.now() + 30_000);
    await expect(accessToken(ctx, def, await row(id), { rejected: 'AT-2' })).rejects.toMatchObject({
      code: 'AUTH',
      permanent: true,
    });
    expect(refreshes()).toBe(1);
    expect(await needsReconnect(ctx, await row(id))).toBe(false);
    kit.clock.set(kit.clock.now() + 60_000);
    expect(await accessToken(ctx, def, await row(id), { rejected: 'AT-2' })).toBe('AT-3');
  });
});

describe('revoke and the lease', () => {
  it('waits for a refresh in flight, then revokes the token that refresh minted', async () => {
    const id = await connected();
    kit.clock.set(kit.clock.now() + HOUR);
    const release = mock.hold();
    let sleeps = 0;
    setDeps({
      sleep: async () => {
        if (++sleeps >= 1) release();
        await new Promise((r) => setTimeout(r, 5));
      },
    });
    const c = await row(id);
    const refreshing = accessToken(ctx, def, c);
    await vi.waitFor(() => expect(refreshes()).toBe(1));
    await Promise.all([refreshing, revokeOAuth(ctx, def, c)]);
    const revoked = mock.calls.find((x) => x.kind === 'revoke');
    expect(revoked?.form.get('token')).toBe('RT-2');
  });
});

describe('revoke without the lease', () => {
  it('revokes the current refresh token anyway when a refresh holds the lease too long', async () => {
    const id = await connected();
    const c = await row(id);
    const claimed = await claimLease(kit.env.DB, {
      connectionId: id,
      orgId: kit.org.id,
      owner: 'stuck',
      now: kit.clock.now(),
      until: kit.clock.now() + 30_000,
    });
    expect(claimed).toBe(true);
    setDeps({ sleep: async () => kit.clock.set(kit.clock.now() + 400) });
    await revokeOAuth(ctx, def, c);
    expect(mock.calls.find((x) => x.kind === 'revoke')?.form.get('token')).toBe('RT-1');
    expect(await getCredential(kit.env.DB, kit.org.id, id)).toBeNull();
  });
});

describe('short-lived tokens', () => {
  it('refresh in the second half of the lifetime and not twice within it', async () => {
    mock.expiresIn = 300;
    const id = await connected();
    await refreshOAuthTokens(ctx);
    expect(refreshes()).toBe(0);
    kit.clock.set(kit.clock.now() + 160_000);
    await refreshOAuthTokens(ctx);
    expect(refreshes()).toBe(1);
    kit.clock.set(kit.clock.now() + 100_000);
    await refreshOAuthTokens(ctx);
    expect(refreshes()).toBe(1);
    kit.clock.set(kit.clock.now() + 60_000);
    await refreshOAuthTokens(ctx);
    expect(refreshes()).toBe(2);
    const n = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM connection_oauth_history WHERE connection_id = ?',
      [id],
    );
    expect(n?.n).toBe(2);
  });
});

describe('the hook', () => {
  it('skips connections without a run in the last 7 days', async () => {
    const id = await connected();
    await run(kit.env.DB, 'UPDATE connections SET last_run_at = ? WHERE id = ?', [
      kit.clock.now() - 8 * 24 * HOUR,
      id,
    ]);
    kit.clock.set(kit.clock.now() + HOUR);
    await refreshOAuthTokens(ctx);
    expect(refreshes()).toBe(0);
    expect(await accessToken(ctx, def, await row(id))).toBe('AT-2');
    expect(refreshes()).toBe(1);
  });

  it('starts no new refresh after the tick budget', async () => {
    for (let i = 0; i < 3; i++) await connected();
    mock.reply = (call) => {
      if (call.kind === 'token' && call.form.get('grant_type') === 'refresh_token')
        kit.clock.set(kit.clock.now() + TICK_BUDGET_MS + 1);
      return undefined;
    };
    kit.clock.set(kit.clock.now() + HOUR);
    await refreshOAuthTokens(ctx);
    expect(refreshes()).toBe(1);
  });
});
