import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApiKey, setLimit } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { create, f, h, keyBody, member, org, other, setup, teardown } from './test-kit.ts';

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

async function hook(connectionId: string, n = 1, orgId = org.id) {
  const now = h.clock.now();
  await run(
    h.env.DB,
    `INSERT INTO webhook_endpoints (id, org_id, mode, url, event_types, api_version, created_at, updated_at, owner_connection_id)
     VALUES (?, ?, 'live', ?, '["pass.created"]', '2026-01-01', ?, ?, ?)`,
    [
      `hook-${connectionId}-${n}`,
      orgId,
      `https://hooks.zapier.com/hooks/standard/${n}/`,
      now,
      now,
      connectionId,
    ],
  );
  return `hook-${connectionId}-${n}`;
}

const mint = (id: string, headers = session) =>
  h.call(`/api/v1/connections/${id}/zapier-key`, { method: 'POST', headers });
const status = async (id: string) =>
  (
    await first<{ status: string }>(h.env.DB, 'SELECT status FROM webhook_endpoints WHERE id = ?', [
      id,
    ])
  )?.status;

describe('Zapier connection key', () => {
  it('refuses a connection that is not a Zapier one, and a missing one', async () => {
    const plain = await connection('x');
    const response = await mint(plain);
    expect(response.status).toBe(422);
    expect(((await response.json()) as { code: string }).code).toBe('CONNECTION_NOT_ZAPIER');
    expect((await mint('missing')).status).toBe(404);
    expect(await all(h.env.DB, 'SELECT * FROM api_key_connections')).toHaveLength(0);
  });

  it("refuses another org's connection", async () => {
    const foreign = await connection('zapier', other.id);
    expect((await mint(foreign)).status).toBe(404);
  });

  it('mints a key that holds zapier:hooks only and is refused elsewhere', async () => {
    const id = await connection('zapier');
    const response = await mint(id);
    expect(response.status).toBe(201);
    const key = (await response.json()) as { id: string; secret: string; scopes: string[] };
    expect(key.scopes).toEqual(['zapier:hooks']);
    const headers = { authorization: `Bearer ${key.secret}` };
    for (const path of ['/api/v1/passes', '/api/v1/webhooks', '/api/v1/api-keys'])
      expect((await h.call(path, { headers })).status, path).toBeGreaterThanOrEqual(400);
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

  it('a second mint replaces the first key and reactivates the hooks', async () => {
    const id = await connection('zapier');
    const first1 = (await (await mint(id)).json()) as { id: string };
    const endpoint = await hook(id);
    await run(h.env.DB, 'UPDATE api_keys SET revoked_at = ? WHERE id = ?', [
      h.clock.now(),
      first1.id,
    ]);
    expect(await status(endpoint)).toBe('disabled');
    const second = (await (await mint(id)).json()) as { id: string };
    expect(await status(endpoint)).toBe('active');
    const old = await first<{ revoked_at: number | null }>(
      h.env.DB,
      'SELECT revoked_at FROM api_keys WHERE id = ?',
      [first1.id],
    );
    expect(old?.revoked_at).not.toBeNull();
    const third = (await (await mint(id)).json()) as { id: string };
    const prior = await first<{ revoked_at: number | null }>(
      h.env.DB,
      'SELECT revoked_at FROM api_keys WHERE id = ?',
      [second.id],
    );
    expect(prior?.revoked_at).not.toBeNull();
    expect(third.id).not.toBe(second.id);
    expect(await status(endpoint)).toBe('active');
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
    expect(rotated.status).toBeLessThan(300);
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
});
