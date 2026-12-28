import { beforeAll, describe, expect, it } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { credentialKeysFixture } from './credential-keys-test-fixtures.ts';

const t = credentialKeysFixture();
type Keys = Awaited<ReturnType<typeof t.keys>>;
let keys: Keys;
let session = '';
beforeAll(async () => {
  await t.setup();
  keys = await t.keys();
  session = (await t.fixture.parent('Key join codes')).id;
});

const path = (id = session) => `/scanning-sessions/${id}/join-codes`;
const mint = (headers: Record<string, string>, idem?: string, id = session) =>
  t.send('POST', path(id), headers, { family: 'staff' }, idem);
type Made = { id: string; code: string | null; url: string | null; expiresAt: number };

describe('join codes by scoped key', () => {
  it('lets a scanning:admin key mint a code once, and audits the key', async () => {
    const first1 = await mint(keys.admin.headers, 'join-once');
    const replay = await mint(keys.admin.headers, 'join-once');
    expect(first1.status).toBe(201);
    const one = (await first1.clone().json()) as Made;
    expect(replay.status, await replay.clone().text()).toBe(201);
    const again = (await replay.json()) as Made;
    expect(one.code).toMatch(/^[A-Z0-9]+$/);
    expect(replay.headers.get('idempotent-replayed')).toBe('true');
    expect(again.id).toBe(one.id);
    expect(again.code).toBeNull();
    expect(again.url).toBeNull();
    for (const r of [first1, replay]) expect(r.headers.get('cache-control')).toMatch(/no-store/);
    const stored = JSON.stringify(await all(t.env().DB, 'SELECT body FROM idempotent_requests'));
    expect(stored.includes(String(one.code))).toBe(false);
    const audit = await first<{ actor_type: string; actor_id: string }>(
      t.env().DB,
      "SELECT actor_type, actor_id FROM audit_log WHERE action = 'scan.join_code.create' AND detail LIKE ?",
      [`%${one.id}%`],
    );
    expect(audit).toEqual({ actor_type: 'api_key', actor_id: keys.admin.id });
  });

  it('lists with a read key and never shows a code', async () => {
    const made = (await (await mint(keys.admin.headers)).json()) as Made;
    const res = await t.send('GET', path(), keys.read.headers);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain(made.id);
    expect(text.includes(String(made.code))).toBe(false);
  });

  it('revokes with a write key or an admin key, and a revoked code is gone', async () => {
    const a = (await (await mint(keys.admin.headers)).json()) as Made;
    const b = (await (await mint(keys.admin.headers)).json()) as Made;
    expect((await t.send('DELETE', `${path()}/${a.id}`, keys.write.headers)).status).toBe(204);
    expect((await t.send('DELETE', `${path()}/${b.id}`, keys.admin.headers)).status).toBe(204);
    const rows = await all<{ revoked_at: number | null }>(
      t.env().DB,
      'SELECT revoked_at FROM scan_join_codes WHERE id IN (?, ?)',
      [a.id, b.id],
    );
    expect(rows.every((r) => r.revoked_at != null)).toBe(true);
  });

  it('refuses a key without the scope', async () => {
    for (const k of [keys.write, keys.read, keys.nfc])
      expect((await mint(k.headers)).status).toBe(403);
    const made = (await (await mint(keys.admin.headers)).json()) as Made;
    expect((await t.send('DELETE', `${path()}/${made.id}`, keys.read.headers)).status).toBe(403);
    expect((await t.send('GET', path(), keys.nfc.headers)).status).toBe(403);
  });

  it('refuses a revoked key', async () => {
    expect((await mint(keys.revoked.headers)).status).toBe(401);
  });
});
