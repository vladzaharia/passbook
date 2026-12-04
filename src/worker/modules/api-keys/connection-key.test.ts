import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey, setLimit } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { createApiKeyStore } from './service.ts';
import { create, f, h, keyBody, member, org, other, setup, teardown } from './test-kit.ts';

const read = vi.hoisted(() => ({ after: null as (() => Promise<unknown>) | null }));
vi.mock('./repo-connection-key.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./repo-connection-key.ts')>();
  return {
    ...real,
    openConnectionKeys: async (...args: Parameters<typeof real.openConnectionKeys>) => {
      const keys = await real.openConnectionKeys(...args);
      const after = read.after;
      read.after = null;
      await after?.();
      return keys;
    },
  };
});

let session: Record<string, string>;
let seq = 0;

beforeAll(async () => {
  await setup();
  session = (await member('org_admin')).session.headers;
});
afterAll(teardown);

async function connection(type: string, orgId = org.id) {
  const id = `conn-${++seq}`;
  const now = h.clock.now();
  await run(
    h.env.DB,
    `INSERT INTO connections (id, org_id, connector_type, name, created_at, updated_at)
     VALUES (?, ?, ?, 'Zaps', ?, ?)`,
    [id, orgId, type, now, now],
  );
  return id;
}

async function hook(connectionId: string, n = 1, mode = 'live', orgId = org.id) {
  const now = h.clock.now();
  await run(
    h.env.DB,
    `INSERT INTO webhook_endpoints (id, org_id, mode, url, event_types, api_version, created_at, updated_at, owner_connection_id)
     VALUES (?, ?, ?, ?, '["pass.created"]', '2026-01-01', ?, ?, ?)`,
    [
      `hook-${connectionId}-${n}`,
      orgId,
      mode,
      `https://hooks.zapier.com/hooks/standard/${n}/`,
      now,
      now,
      connectionId,
    ],
  );
  return `hook-${connectionId}-${n}`;
}

const testSession = () => ({ ...session, 'x-passbook-mode': 'test' });
const mint = (id: string, headers = session) =>
  h.call(`/api/v1/connections/${id}/zapier-key`, { method: 'POST', headers });
const storedMode = async (keyId: string) =>
  (await first<{ mode: string }>(h.env.DB, 'SELECT mode FROM api_keys WHERE id = ?', [keyId]))
    ?.mode;
const status = async (id: string) =>
  (
    await first<{ status: string }>(h.env.DB, 'SELECT status FROM webhook_endpoints WHERE id = ?', [
      id,
    ])
  )?.status;

describe('Zapier connection key', () => {
  it('refuses a connection that is not a Zapier one, and a missing one', async () => {
    const plain = await connection('x');
    await expectProblem(await mint(plain), 422, 'CONNECTION_NOT_ZAPIER');
    await expectProblem(await mint('missing'), 404, 'CONNECTION_NOT_FOUND');
    expect(await all(h.env.DB, 'SELECT * FROM api_key_connections')).toHaveLength(0);
  });

  it("refuses another org's connection", async () => {
    const foreign = await connection('zapier', other.id);
    await expectProblem(await mint(foreign), 404, 'CONNECTION_NOT_FOUND');
  });

  it('mints a key that holds zapier:hooks only and is refused elsewhere', async () => {
    const id = await connection('zapier');
    const response = await mint(id);
    expect(response.status).toBe(201);
    const key = (await response.json()) as { id: string; secret: string; scopes: string[] };
    expect(key.scopes).toEqual(['zapier:hooks']);
    const headers = { authorization: `Bearer ${key.secret}` };
    for (const path of ['/api/v1/passes', '/api/v1/webhook-endpoints', '/api/v1/api-keys'])
      await expectProblem(await h.call(path, { headers }), 403, 'MISSING_SCOPE');
    const bound = await first<{ connection_id: string }>(
      h.env.DB,
      'SELECT connection_id FROM api_key_connections WHERE key_id = ?',
      [key.id],
    );
    expect(bound?.connection_id).toBe(id);
  });

  it('the generic mint refuses the scope, and a child key can never hold it', async () => {
    const response = await create(session, { ...keyBody(org.id), scopes: ['zapier:hooks'] });
    expect(response.status).toBeGreaterThanOrEqual(400);
    const parent = await makeApiKey(f(), { orgId: org.id, scopes: ['api-keys:write'] });
    const child = await create(parent.headers, { ...keyBody(org.id), scopes: ['zapier:hooks'] });
    expect(child.status).toBeGreaterThanOrEqual(400);
  });

  it('the binding is immutable', async () => {
    const a = await connection('zapier');
    const b = await connection('zapier');
    const key = (await (await mint(a)).json()) as { id: string };
    await expect(
      run(h.env.DB, 'UPDATE api_key_connections SET connection_id = ? WHERE key_id = ?', [
        b,
        key.id,
      ]),
    ).rejects.toThrow();
  });

  const keyRow = (id: string) =>
    first<{ revoked_at: number | null }>(h.env.DB, 'SELECT revoked_at FROM api_keys WHERE id = ?', [
      id,
    ]);
  const revokeKey = (id: string) =>
    run(h.env.DB, 'UPDATE api_keys SET revoked_at = ? WHERE id = ?', [h.clock.now(), id]);

  it('a second mint replaces the first key and leaves the active hooks alone', async () => {
    const id = await connection('zapier');
    const first1 = (await (await mint(id)).json()) as { id: string };
    const endpoint = await hook(id);
    const second = (await (await mint(id)).json()) as { id: string };
    expect((await keyRow(first1.id))?.revoked_at).not.toBeNull();
    expect((await keyRow(second.id))?.revoked_at).toBeNull();
    expect(await status(endpoint)).toBe('active');
    const third = (await (await mint(id)).json()) as { id: string };
    expect((await keyRow(second.id))?.revoked_at).not.toBeNull();
    expect(third.id).not.toBe(second.id);
    expect(await status(endpoint)).toBe('active');
  });

  it('reconnecting after a revoke deletes the disabled hooks, not the active ones', async () => {
    const id = await connection('zapier');
    const first1 = (await (await mint(id)).json()) as { id: string };
    const old = await hook(id, 1);
    const older = await hook(id, 2);
    await revokeKey(first1.id);
    expect(await status(old)).toBe('disabled');
    expect(await status(older)).toBe('disabled');
    const other = await connection('zapier');
    const otherHook = await hook(other, 1);
    await mint(other);
    await revokeKey(
      (
        await first<{ key_id: string }>(
          h.env.DB,
          'SELECT key_id FROM api_key_connections WHERE connection_id = ?',
          [other],
        )
      )?.key_id as string,
    );
    expect(await status(otherHook)).toBe('disabled');
    expect((await mint(id)).status).toBe(201);
    expect(await status(old)).toBeUndefined();
    expect(await status(older)).toBeUndefined();
    expect(await status(otherHook)).toBe('disabled');
    const fresh = await hook(id, 3);
    expect((await mint(id)).status).toBe(201);
    expect(await status(fresh)).toBe('active');
  });

  it("stores the principal's mode: a Test mint is a Test key, a Live mint a Live key", async () => {
    const id = await connection('zapier');
    const response = await mint(id, testSession());
    expect(response.status).toBe(201);
    const test = (await response.json()) as { id: string; mode: string; secret: string };
    expect(test.mode).toBe('test');
    expect(await storedMode(test.id)).toBe('test');
    const store = createApiKeyStore(h.env, h.clock);
    expect((await store.resolve(test.secret))?.mode).toBe('test');
    const live = (await (await mint(id)).json()) as { id: string; mode: string; secret: string };
    expect(live.mode).toBe('live');
    expect(await storedMode(live.id)).toBe('live');
    expect((await store.resolve(live.secret))?.mode).toBe('live');
  });

  it("a mint replaces only its own mode's key and leaves the other mode's hooks alone", async () => {
    const id = await connection('zapier');
    const live = (await (await mint(id)).json()) as { id: string };
    const liveHook = await hook(id, 1, 'live');
    const test = (await (await mint(id, testSession())).json()) as { id: string };
    const testHook = await hook(id, 2, 'test');
    expect((await keyRow(live.id))?.revoked_at).toBeNull();
    expect((await keyRow(test.id))?.revoked_at).toBeNull();
    const test2 = (await (await mint(id, testSession())).json()) as { id: string };
    expect((await keyRow(test.id))?.revoked_at).not.toBeNull();
    expect((await keyRow(test2.id))?.revoked_at).toBeNull();
    expect((await keyRow(live.id))?.revoked_at).toBeNull();
    expect(await status(liveHook)).toBe('active');
    expect(await status(testHook)).toBe('active');
    const live2 = (await (await mint(id)).json()) as { id: string };
    expect((await keyRow(live.id))?.revoked_at).not.toBeNull();
    expect((await keyRow(test2.id))?.revoked_at).toBeNull();
    expect((await keyRow(live2.id))?.revoked_at).toBeNull();
  });

  it("revoking or retiring one mode's key disables only that mode's hooks", async () => {
    const id = await connection('zapier');
    const live = (await (await mint(id)).json()) as { id: string };
    const test = (await (await mint(id, testSession())).json()) as { id: string };
    const liveHook = await hook(id, 1, 'live');
    const testHook = await hook(id, 2, 'test');
    await revokeKey(test.id);
    expect(await status(testHook)).toBe('disabled');
    expect(await status(liveHook)).toBe('active');
    await run(h.env.DB, 'UPDATE api_keys SET retire_at = ? WHERE id = ?', [
      h.clock.now() + 3_600_000,
      live.id,
    ]);
    expect(await status(liveHook)).toBe('disabled');
  });

  it('first mints in the same mode at once leave exactly one key bound', async () => {
    for (const headers of [session, testSession()]) {
      const id = await connection('zapier');
      const responses = await Promise.all([mint(id, headers), mint(id, headers)]);
      const codes = responses.map((response) => response.status).sort();
      expect(codes[0]).toBe(201);
      expect([201, 409]).toContain(codes[1]);
      const open = await all<{ key_id: string }>(
        h.env.DB,
        `SELECT b.key_id FROM api_key_connections b JOIN api_keys k ON k.id = b.key_id
         WHERE b.connection_id = ? AND k.revoked_at IS NULL`,
        [id],
      );
      expect(open).toHaveLength(1);
    }
  });

  it('a mint that lost a race to another mint is refused, and one key is left', async () => {
    const id = await connection('zapier');
    let winner: { id: string } | undefined;
    read.after = async () => {
      winner = (await (await mint(id)).json()) as { id: string };
    };
    await expectProblem(await mint(id), 409, 'CONNECTION_KEY_CHANGED');
    expect(winner).toBeDefined();
    const open = await all<{ key_id: string }>(
      h.env.DB,
      `SELECT b.key_id FROM api_key_connections b JOIN api_keys k ON k.id = b.key_id
       WHERE b.connection_id = ? AND k.revoked_at IS NULL`,
      [id],
    );
    expect(open.map((row) => row.key_id)).toEqual([winner?.id]);
  });

  it('a mint whose connection is deleted before commit is a conflict, and no key is stored', async () => {
    const id = await connection('zapier');
    read.after = () => run(h.env.DB, 'DELETE FROM connections WHERE id = ?', [id]);
    await expectProblem(await mint(id), 409, 'CONNECTION_KEY_CHANGED');
    const bound = await all<{ key_id: string }>(
      h.env.DB,
      'SELECT key_id FROM api_key_connections WHERE connection_id = ?',
      [id],
    );
    expect(bound).toEqual([]);
    await expectProblem(await mint(id), 404, 'CONNECTION_NOT_FOUND');
  });

  it('is rate limited per connection', async () => {
    const id = await connection('zapier');
    const limiter = h.env.RL_REFRESH;
    const spy = vi.spyOn(limiter, 'limit').mockResolvedValue({ success: false });
    try {
      await expectProblem(await mint(id), 429, 'RATE_LIMITED');
    } finally {
      spy.mockRestore();
    }
    expect(
      await all(h.env.DB, 'SELECT * FROM api_key_connections WHERE connection_id = ?', [id]),
    ).toHaveLength(0);
  });

  it('revoking the key disables the hooks; rotating keeps them', async () => {
    const id = await connection('zapier');
    const key = (await (await mint(id)).json()) as { id: string };
    const endpoint = await hook(id);
    const rotated = await h.call(`/api/v1/api-keys/${key.id}/rotate`, {
      method: 'POST',
      headers: session,
      json: { orgId: org.id, overlapHours: 6 },
    });
    expect(rotated.status).toBe(201);
    expect(await status(endpoint)).toBe('active');
    const next = ((await rotated.json()) as { key: { id: string; scopes: string[] } }).key;
    expect(next.scopes).toEqual(['zapier:hooks']);
    const copied = await first<{ connection_id: string }>(
      h.env.DB,
      'SELECT connection_id FROM api_key_connections WHERE key_id = ?',
      [next.id],
    );
    expect(copied?.connection_id).toBe(id);
    await run(h.env.DB, 'UPDATE api_keys SET revoked_at = ? WHERE id = ?', [h.clock.now(), key.id]);
    expect(await status(endpoint)).toBe('active');
    await run(h.env.DB, 'UPDATE api_keys SET revoked_at = ? WHERE id = ?', [
      h.clock.now(),
      next.id,
    ]);
    expect(await status(endpoint)).toBe('disabled');
  });

  it('revoking the new key during a rotation overlap disables the hooks and ends the old key', async () => {
    const id = await connection('zapier');
    const key = (await (await mint(id)).json()) as { id: string };
    const endpoint = await hook(id);
    const rotated = await h.call(`/api/v1/api-keys/${key.id}/rotate`, {
      method: 'POST',
      headers: session,
      json: { orgId: org.id, overlapHours: 6 },
    });
    expect(rotated.status).toBe(201);
    const next = ((await rotated.json()) as { key: { id: string } }).key;
    expect(await status(endpoint)).toBe('active');
    await revokeKey(next.id);
    expect(await status(endpoint)).toBe('disabled');
    expect((await keyRow(key.id))?.revoked_at).not.toBeNull();
  });

  it('retiring the only unretired key disables the hooks', async () => {
    const id = await connection('zapier');
    const key = (await (await mint(id)).json()) as { id: string };
    const endpoint = await hook(id);
    await run(h.env.DB, 'UPDATE api_keys SET retire_at = ? WHERE id = ?', [
      h.clock.now() + 3_600_000,
      key.id,
    ]);
    expect(await status(endpoint)).toBe('disabled');
  });

  it('deleting the connection revokes its key and removes its hooks', async () => {
    const id = await connection('zapier');
    const key = (await (await mint(id)).json()) as { id: string };
    const endpoint = await hook(id);
    await run(h.env.DB, 'DELETE FROM connections WHERE id = ?', [id]);
    const row = await first<{ revoked_at: number | null }>(
      h.env.DB,
      'SELECT revoked_at FROM api_keys WHERE id = ?',
      [key.id],
    );
    expect(row?.revoked_at).not.toBeNull();
    expect(await status(endpoint)).toBeUndefined();
  });

  it('takes no api.keys slot, so a full org can still mint', async () => {
    const id = await connection('zapier');
    const held = await first<{ n: number }>(
      h.env.DB,
      'SELECT COUNT(*) AS n FROM api_keys WHERE org_id = ? AND revoked_at IS NULL AND id NOT IN (SELECT key_id FROM api_key_connections)',
      [org.id],
    );
    await setLimit(h.env.DB, org.id, 'api.keys', held?.n ?? 0);
    expect((await create(session, keyBody(org.id))).status).toBe(403);
    expect((await mint(id)).status).toBe(201);
  });

  it('owned hooks take no endpoint slot and keep their Zapier host', async () => {
    const id = await connection('zapier');
    const endpoint = await hook(id);
    await expect(
      run(
        h.env.DB,
        "UPDATE webhook_endpoints SET url = 'https://hooks.zapier.com/x/' WHERE id = ?",
        [endpoint],
      ),
    ).rejects.toThrow();
    const plain = await connection('x');
    await expect(hook(plain, 9)).rejects.toThrow();
    await expect(
      run(
        h.env.DB,
        `INSERT INTO webhook_endpoints (id, org_id, mode, url, event_types, api_version, created_at, updated_at, owner_connection_id)
         VALUES ('bad-host', ?, 'live', 'https://example.com/', '["pass.created"]', '2026-01-01', 1, 1, ?)`,
        [org.id, id],
      ),
    ).rejects.toThrow();
  });

  it('fails the connection test until a live key is open', async () => {
    const id = await connection('zapier');
    const test = async (headers = session) =>
      (await (
        await h.call(`/api/v1/connections/${id}/test`, { method: 'POST', headers })
      ).json()) as {
        ok: boolean;
        errorCode?: string;
      };
    expect(await test()).toMatchObject({ ok: false, errorCode: 'NO_KEY' });
    await mint(id, testSession());
    expect(await test()).toMatchObject({ ok: false, errorCode: 'NO_KEY' });
    await mint(id);
    expect(await test()).toMatchObject({ ok: true });
  });
});
