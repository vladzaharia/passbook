import { beforeEach, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import demo from '../../connectors/demo/index.ts';
import type { ConnectorDefinition } from '../../connectors/types.ts';
import { credentialAad, decryptSecretText, loadKekRing } from '../../platform/crypto.ts';
import { all, first } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { setDeps } from './deps.ts';
import { finishOAuth, OAUTH_FLOW_TTL_MS, startOAuth } from './oauth-flow.ts';
import { accessToken, revokeOAuth } from './oauth-tokens.ts';
import { getConnection } from './repo.ts';
import { getCredential } from './repo-credentials.ts';
import { addMembership, createDemo, type Kit, makeKit, publicResolver } from './test-kit.ts';

const def = {
  ...demo,
  type: 'acme',
  oauth: {
    authorizeUrl: () => 'https://auth.acme.example/authorize',
    tokenUrl: () => 'https://auth.acme.example/token',
    revokeUrl: () => 'https://auth.acme.example/revoke',
    scopes: () => ['read', 'write'],
  },
} as unknown as ConnectorDefinition;

interface Call {
  url: string;
  form: URLSearchParams;
}
let kit: Kit;
let calls: Call[];
let reply: (call: Call) => Promise<Response> | Response;
let connId: string;
let caller: { userId: string; sessionId: string };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(async () => {
  kit = await makeKit();
  Object.assign(kit.env, { OAUTH_ACME_CLIENT_ID: 'cid', OAUTH_ACME_CLIENT_SECRET: 'csecret' });
  calls = [];
  reply = () => json({ access_token: 'AT-1', refresh_token: 'RT-1', expires_in: 3600 });
  setDeps({
    resolver: publicResolver,
    sleep: async () => {},
    fetchImpl: (async (url: string, init: RequestInit) => {
      const call = { url: String(url), form: new URLSearchParams(String(init.body)) };
      calls.push(call);
      return reply(call);
    }) as unknown as typeof fetch,
  });
  connId = (await createDemo(kit)).id;
  const user = await makeUser(kit);
  await addMembership(kit, user.id, ['org_admin']);
  caller = { userId: user.id, sessionId: 'sess-1' };
});

const conn = async () => (await getConnection(kit.env.DB, connId))!;
const stateOf = (url: string) => new URL(url).searchParams.get('state') ?? '';
async function connect(): Promise<void> {
  const url = await startOAuth(kit.sctx, def, await conn(), caller);
  await finishOAuth(kit.sctx, def, caller, { state: stateOf(url), code: 'code-1' });
}
const refused = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(NotFoundError);

describe('oauth start', () => {
  it('fixes the redirect URI, sends S256 and stores only a hash of the state', async () => {
    const url = new URL(await startOAuth(kit.sctx, def, await conn(), caller));
    const q = url.searchParams;
    expect(q.get('redirect_uri')).toBe(
      `${kit.env.PUBLIC_BASE_URL.replace(/\/+$/, '')}/hooks/oauth/acme/callback`,
    );
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('code_challenge')).toMatch(/^[\w-]{43}$/);
    const rows = await all<{ state_hash: string; expires_at: number; created_at: number }>(
      kit.env.DB,
      'SELECT state_hash, expires_at, created_at FROM oauth_flows',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state_hash).not.toBe(q.get('state'));
    expect((rows[0]?.expires_at ?? 0) - (rows[0]?.created_at ?? 0)).toBe(OAUTH_FLOW_TTL_MS);
    expect(OAUTH_FLOW_TTL_MS).toBeLessThanOrEqual(10 * 60_000);
  });

  it('skips PKCE only when the connector opts out', async () => {
    const noPkce = { ...def, oauth: { ...def.oauth, pkce: false } } as ConnectorDefinition;
    const url = new URL(await startOAuth(kit.sctx, noPkce, await conn(), caller));
    expect(url.searchParams.has('code_challenge')).toBe(false);
  });

  it('refuses a plain-http authorize URL', async () => {
    const bad = {
      ...def,
      oauth: { ...def.oauth, authorizeUrl: () => 'http://auth.acme.example/a' },
    };
    await expect(
      startOAuth(kit.sctx, bad as ConnectorDefinition, await conn(), caller),
    ).rejects.toThrow();
  });
});

describe('oauth callback', () => {
  it('exchanges the code with the PKCE verifier and seals the tokens under the connection id', async () => {
    const url = await startOAuth(kit.sctx, def, await conn(), caller);
    const done = await finishOAuth(kit.sctx, def, caller, { state: stateOf(url), code: 'code-1' });
    expect(done).toEqual({ connectionId: connId, connected: true });
    const call = calls[0]!;
    expect(call.url).toBe('https://auth.acme.example/token');
    expect(call.form.get('grant_type')).toBe('authorization_code');
    const verifier = call.form.get('code_verifier')!;
    const challenge = new URL(url).searchParams.get('code_challenge');
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
    );
    expect(
      btoa(String.fromCharCode(...digest))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, ''),
    ).toBe(challenge);
    expect(call.form.get('redirect_uri')).toContain('/hooks/oauth/acme/callback');

    const row = (await getCredential(kit.env.DB, kit.org.id, connId))!;
    expect(new TextDecoder().decode(row.envelope.ciphertext)).not.toContain('AT-1');
    const ring = await loadKekRing(kit.env);
    const plain = await decryptSecretText(
      ring,
      row.envelope,
      credentialAad(connId, kit.org.id, 'connector'),
    );
    expect(JSON.parse(plain)).toMatchObject({ access: 'AT-1', refresh: 'RT-1' });
    await expect(
      decryptSecretText(
        ring,
        row.envelope,
        credentialAad('other-connection', kit.org.id, 'connector'),
      ),
    ).rejects.toThrow();
    expect((await conn()).credentialId).toBe(connId);
  });

  it('spends the state once', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    await finishOAuth(kit.sctx, def, caller, { state, code: 'c' });
    await refused(finishOAuth(kit.sctx, def, caller, { state, code: 'c' }));
    expect(calls).toHaveLength(1);
  });

  it('refuses an expired state', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    kit.clock.set(kit.clock.now() + OAUTH_FLOW_TTL_MS + 1);
    await refused(finishOAuth(kit.sctx, def, caller, { state, code: 'c' }));
    expect(calls).toHaveLength(0);
  });

  it('refuses another user, another session and another connector type without spending the state', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    const other = await makeUser(kit);
    await addMembership(kit, other.id, ['org_admin']);
    await refused(
      finishOAuth(kit.sctx, def, { userId: other.id, sessionId: 'sess-1' }, { state, code: 'c' }),
    );
    await refused(
      finishOAuth(kit.sctx, def, { ...caller, sessionId: 'sess-2' }, { state, code: 'c' }),
    );
    await refused(
      finishOAuth(kit.sctx, { ...def, type: 'other' } as ConnectorDefinition, caller, {
        state,
        code: 'c',
      }),
    );
    expect(calls).toHaveLength(0);
    await expect(finishOAuth(kit.sctx, def, caller, { state, code: 'c' })).resolves.toMatchObject({
      connected: true,
    });
  });

  it('refuses a user who is not in the flow org', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    const stranger = await makeUser(kit);
    const as = { userId: stranger.id, sessionId: 'sess-9' };
    // A flow cannot be started for a connection the user cannot reach; a forged row still cannot finish.
    await kit.env.DB.prepare('UPDATE oauth_flows SET user_id = ?, session_id = ?')
      .bind(as.userId, as.sessionId)
      .run();
    await refused(finishOAuth(kit.sctx, def, as, { state, code: 'c' }));
    expect(calls).toHaveLength(0);
  });

  it('reports a vendor denial without calling the token endpoint', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    expect(await finishOAuth(kit.sctx, def, caller, { state, error: 'access_denied' })).toEqual({
      connectionId: connId,
      connected: false,
    });
    expect(calls).toHaveLength(0);
  });

  it('refuses a plain-http token URL through safe-fetch', async () => {
    const bad = {
      ...def,
      oauth: { ...def.oauth, tokenUrl: () => 'http://auth.acme.example/token' },
    } as ConnectorDefinition;
    const state = stateOf(await startOAuth(kit.sctx, bad, await conn(), caller));
    await expect(finishOAuth(kit.sctx, bad, caller, { state, code: 'c' })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it('keeps vendor secrets out of the error when the exchange fails', async () => {
    reply = () => json({ error: 'invalid_grant', detail: 'RT-LEAK' }, 400);
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    const error = await finishOAuth(kit.sctx, def, caller, { state, code: 'c' }).catch((e) => e);
    expect(JSON.stringify([error.message, error.code])).not.toMatch(/RT-LEAK|csecret/);
  });
});

describe('oauth refresh', () => {
  it('returns a fresh token without calling the vendor', async () => {
    await connect();
    expect(await accessToken(kit.sctx, def, await conn())).toBe('AT-1');
    expect(calls).toHaveLength(1);
  });

  it('refreshes once for concurrent callers and keeps the old envelope 7 days', async () => {
    await connect();
    kit.clock.set(kit.clock.now() + 3600_000);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let sleeps = 0;
    setDeps({
      sleep: async () => {
        if (++sleeps >= 4) release();
        await new Promise((r) => setTimeout(r, 10));
      },
    });
    reply = async () => {
      await gate;
      return json({ access_token: 'AT-2', refresh_token: 'RT-2', expires_in: 3600 });
    };
    const c = await conn();
    const tokens = await Promise.all(
      Array.from({ length: 5 }, () => accessToken(kit.sctx, def, c)),
    );
    expect(tokens).toEqual(Array(5).fill('AT-2'));
    const refreshes = calls.filter((x) => x.form.get('grant_type') === 'refresh_token');
    expect(refreshes).toHaveLength(1);
    expect(refreshes[0]?.form.get('refresh_token')).toBe('RT-1');
    const hist = await all<{ purge_after: number; retired_at: number }>(
      kit.env.DB,
      'SELECT purge_after, retired_at FROM connection_oauth_history WHERE connection_id = ?',
      [connId],
    );
    expect(hist).toHaveLength(1);
    expect((hist[0]?.purge_after ?? 0) - (hist[0]?.retired_at ?? 0)).toBe(7 * 24 * 3600_000);
    const state = await first<{ version: number; lease_owner: string | null }>(
      kit.env.DB,
      'SELECT version, lease_owner FROM connection_oauth WHERE connection_id = ?',
      [connId],
    );
    expect(state).toMatchObject({ version: 2, lease_owner: null });
  });

  it('releases the lease when the vendor refuses, and marks it permanent', async () => {
    await connect();
    kit.clock.set(kit.clock.now() + 3600_000);
    reply = () => json({ error: 'invalid_grant' }, 400);
    await expect(accessToken(kit.sctx, def, await conn())).rejects.toMatchObject({
      code: 'AUTH',
      permanent: true,
    });
    const state = await first<{ lease_owner: string | null }>(
      kit.env.DB,
      'SELECT lease_owner FROM connection_oauth WHERE connection_id = ?',
      [connId],
    );
    expect(state?.lease_owner).toBeNull();
  });
});

describe('oauth revoke', () => {
  it('revokes at the vendor and deletes every token row', async () => {
    await connect();
    kit.clock.set(kit.clock.now() + 3600_000);
    await accessToken(kit.sctx, def, await conn());
    calls.length = 0;
    await revokeOAuth(kit.sctx, def, await conn());
    expect(calls[0]?.url).toBe('https://auth.acme.example/revoke');
    expect(await getCredential(kit.env.DB, kit.org.id, connId)).toBeNull();
    for (const table of ['connection_oauth', 'connection_oauth_history'])
      expect(
        await first(kit.env.DB, `SELECT 1 FROM ${table} WHERE connection_id = ?`, [connId]),
      ).toBeNull();
    expect((await conn()).credentialId).toBeNull();
  });

  it('still deletes when the vendor is down', async () => {
    await connect();
    reply = () => json({}, 500);
    await revokeOAuth(kit.sctx, def, await conn());
    expect(await getCredential(kit.env.DB, kit.org.id, connId)).toBeNull();
  });
});
