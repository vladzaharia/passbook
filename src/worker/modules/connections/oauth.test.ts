import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import {
  json,
  type MockOAuth,
  mockOAuth,
  type OAuthCall,
} from '../../../../test/helpers/mock-oauth.ts';
import demo from '../../connectors/demo/index.ts';
import { connectors } from '../../connectors/registry.ts';
import type { ConnectorDefinition } from '../../connectors/types.ts';
import type { SessionAuth } from '../../platform/auth-types.ts';
import { credentialAad, decryptSecretText, loadKekRing } from '../../platform/crypto.ts';
import { all, first } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { setDeps } from './deps.ts';
import { finishOAuth, OAUTH_FLOW_TTL_MS, startOAuth } from './oauth-flow.ts';
import { accessToken, revokeOAuth } from './oauth-tokens.ts';
import { getConnection } from './repo.ts';
import { getCredential } from './repo-credentials.ts';
import { readConnectorSecrets } from './secrets.ts';
import * as service from './service.ts';
import { addMembership, createDemo, type Kit, makeKit, publicResolver } from './test-kit.ts';

const def = {
  ...demo,
  type: 'acme',
  oauth: {
    hosts: ['auth.acme.example'],
    authorizeUrl: () => 'https://auth.acme.example/authorize',
    tokenUrl: () => 'https://auth.acme.example/token',
    revokeUrl: () => 'https://auth.acme.example/revoke',
    scopes: () => ['read', 'write'],
  },
} as unknown as ConnectorDefinition;

let kit: Kit;
let mock: MockOAuth;
let calls: OAuthCall[];
let connId: string;
let caller: SessionAuth;

beforeEach(async () => {
  kit = await makeKit();
  Object.assign(kit.env, { OAUTH_ACME_CLIENT_ID: 'cid', OAUTH_ACME_CLIENT_SECRET: 'csecret' });
  mock = mockOAuth();
  calls = mock.calls;
  setDeps({
    resolver: publicResolver,
    sleep: async () => {},
    fetchImpl: mock.fetchImpl,
  });
  connId = (await createDemo(kit)).id;
  const user = await makeUser(kit);
  await addMembership(kit, user.id, ['org_admin']);
  caller = await sessionFor(user.id);
});

/** A real session row, so the callback's authority check (membership, role, live session) runs for real. */
async function sessionFor(userId: string): Promise<SessionAuth> {
  const made = await makeSession(kit, { userId, roles: ['admin'] });
  return {
    kind: 'session',
    userId,
    sessionId: await sha256Hex(made.cookieValue),
    roles: ['admin'],
    csrfSecret: made.csrf,
    amr: 'oidc',
    mode: 'live',
  };
}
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
    expect(done).toEqual({ connectionId: connId, outcome: 'connected' });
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
    expect((await conn()).credentialId).toBeNull();
  });

  it('spends the state once', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    await finishOAuth(kit.sctx, def, caller, { state, code: 'c' });
    await refused(finishOAuth(kit.sctx, def, caller, { state, code: 'c' }));
    expect(calls).toHaveLength(1);
  });

  it('does not exchange a code on an expired state', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    kit.clock.set(kit.clock.now() + OAUTH_FLOW_TTL_MS + 1);
    await finishOAuth(kit.sctx, def, caller, { state, code: 'c' });
    expect(calls).toHaveLength(0);
  });

  it('refuses another user, another session and another connector type without spending the state', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    const other = await makeUser(kit);
    await addMembership(kit, other.id, ['org_admin']);
    await refused(
      finishOAuth(
        kit.sctx,
        def,
        { ...(await sessionFor(other.id)), sessionId: caller.sessionId },
        { state, code: 'c' },
      ),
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
      outcome: 'connected',
    });
  });

  it('refuses a user who is not in the flow org', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    const stranger = await makeUser(kit);
    const as = await sessionFor(stranger.id);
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
      outcome: 'refused',
    });
    expect(calls).toHaveLength(0);
  });

  it('reports any other vendor error as failed', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    expect(await finishOAuth(kit.sctx, def, caller, { state, error: 'server_error' })).toEqual({
      connectionId: connId,
      outcome: 'failed',
    });
  });

  it('reports a lapsed state as expired to its own session only, once', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    kit.clock.set(kit.clock.now() + OAUTH_FLOW_TTL_MS + 1);
    const stranger = await sessionFor((await makeUser(kit)).id);
    await refused(finishOAuth(kit.sctx, def, stranger, { state, code: 'c' }));
    expect(await finishOAuth(kit.sctx, def, caller, { state, code: 'c' })).toEqual({
      connectionId: connId,
      outcome: 'expired',
    });
    await refused(finishOAuth(kit.sctx, def, caller, { state, code: 'c' }));
    expect(calls).toHaveLength(0);
  });

  it('refuses a plain-http token URL at start', async () => {
    const bad = {
      ...def,
      oauth: { ...def.oauth, tokenUrl: () => 'http://auth.acme.example/token' },
    } as ConnectorDefinition;
    await expect(startOAuth(kit.sctx, bad, await conn(), caller)).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it('reports a code the vendor no longer accepts as expired, and any other refusal as failed', async () => {
    mock.reply = () => json({ error: 'invalid_client' }, 401);
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    expect(await finishOAuth(kit.sctx, def, caller, { state, code: 'c' })).toEqual({
      connectionId: connId,
      outcome: 'failed',
    });
  });

  it('sends a failed code exchange back with nothing leaked', async () => {
    mock.reply = () => json({ error: 'invalid_grant', detail: 'RT-LEAK' }, 400);
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    const done = await finishOAuth(kit.sctx, def, caller, { state, code: 'c' });
    expect(done).toEqual({ connectionId: connId, outcome: 'expired' });
    expect(JSON.stringify(done)).not.toMatch(/RT-LEAK|csecret/);
    expect(await getCredential(kit.env.DB, kit.org.id, connId)).toBeNull();
  });

  it('refuses a person who no longer holds integrations:manage', async () => {
    const state = stateOf(await startOAuth(kit.sctx, def, await conn(), caller));
    // A role change is a revoked row plus a successor that keeps the invitation and joined_at.
    const db = kit.env.DB;
    const row = await first<{
      id: string;
      invitation_id: string;
      joined_at: number | null;
      created_at: number;
    }>(
      db,
      'SELECT id, joined_at, created_at FROM org_memberships WHERE user_id = ? AND revoked_at IS NULL',
      [caller.userId],
    );
    await db
      .prepare('UPDATE org_memberships SET revoked_at = ? WHERE id = ?')
      .bind(Date.now(), row?.id)
      .run();
    await db
      .prepare(
        `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
         VALUES ('inv-succ', ?, 'successor@example.test', '["template_author"]', 'th-succ', ?, ?, ?)`,
      )
      .bind(kit.org.id, Date.now(), Date.now() + 3600_000, Date.now())
      .run();
    await db
      .prepare(
        `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at, joined_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        'm-succ',
        kit.org.id,
        caller.userId,
        'inv-succ',
        JSON.stringify(['template_author']),
        Date.now(),
        row?.joined_at ?? row?.created_at,
      )
      .run();
    await refused(finishOAuth(kit.sctx, def, caller, { state, code: 'c' }));
    expect(calls).toHaveLength(0);
  });
});

describe('oauth hosts', () => {
  const tenant = {
    ...def,
    oauth: {
      ...def.oauth,
      tokenUrl: (c: { domain?: string }) => `https://${c.domain ?? 'auth.acme.example'}/token`,
      revokeUrl: (c: { domain?: string }) => `https://${c.domain ?? 'auth.acme.example'}/revoke`,
    },
  } as unknown as ConnectorDefinition;
  const setDomain = (domain: string) =>
    kit.env.DB.prepare('UPDATE connections SET config = ? WHERE id = ?')
      .bind(JSON.stringify({ domain }), connId)
      .run();

  it('refuses to start when the config moves the token URL to another host, and sends nothing', async () => {
    await setDomain('attacker.example');
    await expect(startOAuth(kit.sctx, tenant, await conn(), caller)).rejects.toMatchObject({
      code: 'OAUTH_HOST_REFUSED',
    });
    expect(calls).toHaveLength(0);
  });

  it('keeps refresh and revoke on the URLs pinned at connect when the config changes later', async () => {
    const url = await startOAuth(kit.sctx, tenant, await conn(), caller);
    await finishOAuth(kit.sctx, tenant, caller, { state: stateOf(url), code: 'c' });
    await setDomain('attacker.example');
    kit.clock.set(kit.clock.now() + 3600_000);
    await accessToken(kit.sctx, tenant, await conn());
    await revokeOAuth(kit.sctx, tenant, await conn());
    expect(calls.map((c) => new URL(c.url).hostname)).toEqual(Array(3).fill('auth.acme.example'));
  });

  it('refuses a stored URL whose host is not declared, unsent', async () => {
    await connect();
    await kit.env.DB.prepare('UPDATE connection_oauth SET token_url = ?')
      .bind('https://attacker.example/token')
      .run();
    kit.clock.set(kit.clock.now() + 3600_000);
    calls.length = 0;
    await expect(accessToken(kit.sctx, def, await conn())).rejects.toMatchObject({
      code: 'CONFIG',
    });
    expect(calls).toHaveLength(0);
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
    mock.reply = async () => {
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
    mock.reply = () => json({ error: 'invalid_grant' }, 400);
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
  });

  it('still deletes when the vendor is down', async () => {
    await connect();
    mock.reply = () => json({}, 500);
    await revokeOAuth(kit.sctx, def, await conn());
    expect(await getCredential(kit.env.DB, kit.org.id, connId)).toBeNull();
  });
});

describe('oauth tokens stay out of the secrets path', () => {
  it('leaves credentialId alone on connect, so connector secrets never read the tokens', async () => {
    await connect();
    const c = await conn();
    expect(c.credentialId).toBeNull();
    expect(await readConnectorSecrets(kit.sctx, c)).toBeUndefined();
    expect(await getCredential(kit.env.DB, kit.org.id, connId)).not.toBeNull();
  });

  it('refuses a secrets PATCH on an OAuth connection and keeps the grant', async () => {
    await connect();
    vi.spyOn(connectors, 'get').mockImplementation(() => def as never);
    await expect(
      service.update(kit.sctx, kit.actor, connId, { secrets: { token: 'x' } }),
    ).rejects.toMatchObject({ code: 'OAUTH_SECRETS_REFUSED' });
    expect(await getCredential(kit.env.DB, kit.org.id, connId)).not.toBeNull();
    vi.restoreAllMocks();
  });
});

describe('deleting an OAuth connection', () => {
  it('revokes at the vendor once and leaves no token row', async () => {
    await connect();
    vi.spyOn(connectors, 'get').mockImplementation(() => def as never);
    calls.length = 0;
    await service.remove(kit.sctx, kit.actor, connId);
    expect(calls.filter((c) => c.url === 'https://auth.acme.example/revoke')).toHaveLength(1);
    expect(await getCredential(kit.env.DB, kit.org.id, connId)).toBeNull();
    vi.restoreAllMocks();
  });

  it('still drops the tokens when the vendor is down', async () => {
    await connect();
    vi.spyOn(connectors, 'get').mockImplementation(() => def as never);
    mock.reply = () => json({}, 500);
    await service.remove(kit.sctx, kit.actor, connId);
    expect(await getCredential(kit.env.DB, kit.org.id, connId)).toBeNull();
    vi.restoreAllMocks();
  });
});
