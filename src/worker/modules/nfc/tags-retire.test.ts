import { beforeAll, describe, expect, it } from 'vitest';
import { makeApiKey, makeScanner, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { insertType } from '../scan/tags-policy-test-fixtures.ts';
import { programFixture } from './program-test-fixtures.ts';
import { keyedTagCount } from './repo-keying.ts';

const DAY = 86_400_000;
let f: Awaited<ReturnType<typeof programFixture>>;
let app: ReturnType<typeof createApp>;
let typeId: string;
let otherOrgId: string;
let seq = 0;

beforeAll(async () => {
  f = await programFixture();
  app = createApp({
    stores: (env) => createAuthStores(env, f.kit.clock),
    clock: f.kit.clock,
  });
  typeId = await insertType(f.kit, f.kit.org.id, { use: 'member' });
  otherOrgId = (await f.org()).org.id;
});

const db = () => f.kit.env.DB;
/** A signed-in member of the org with these roles. */
async function member(roles: Parameters<typeof grantKitMembership>[3]) {
  const user = await makeUser(f.kit.fx);
  await grantKitMembership(f.kit, f.kit.org.id, user.id, roles);
  return makeSession(f.kit.fx, { userId: user.id, roles: ['user'] });
}
const key = (scopes: string[], orgId = f.kit.org.id) =>
  makeApiKey(f.kit.fx, {
    orgId,
    scopes,
    mode: 'live',
    expiresAt: f.kit.clock.now() + 30 * DAY,
  });

async function call(
  k: { headers: Record<string, string> },
  method: string,
  path: string,
  body?: unknown,
) {
  const url = path.includes('orgId=')
    ? path
    : `${path}${path.includes('?') ? '&' : '?'}orgId=${f.kit.org.id}`;
  const res = await app.request(
    `https://wallet.test/api/v1/nfc${url}`,
    {
      method,
      headers: {
        ...k.headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    f.kit.env,
  );
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as Record<string, any> };
}

/** An active tag of the org keyed by `scannerId` (a current, supplier-written keying record naming the device). */
async function keyedTag(orgId: string, scannerId: string, status = 'keyed', mode = 'live') {
  const n = ++seq;
  const id = `rt-${n}`;
  const ref = n.toString(16).padStart(4, '0') + 'e'.repeat(60);
  const now = f.kit.clock.now();
  await run(
    db(),
    `INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, type_id, hint, status, created_at)
     VALUES (?, ?, ?, ?, 'uid', ?, ?, 'active', ?)`,
    [
      id,
      orgId,
      mode,
      ref,
      orgId === f.kit.org.id ? typeId : null,
      ref.slice(0, 4).toUpperCase(),
      now,
    ],
  );
  await run(
    db(),
    `INSERT INTO nfc_tag_keying (id, org_id, mode, tag_ref, hint, tag_id, via, scanner_id, status, started_at,
       expires_at, keyed_at)
     VALUES (?, ?, ?, ?, ?, ?, 'supplier', ?, ?, ?, ?, ?)`,
    [
      `rk-${n}`,
      orgId,
      mode,
      ref,
      ref.slice(0, 4).toUpperCase(),
      id,
      scannerId,
      status,
      now,
      now + 1,
      now,
    ],
  );
  return id;
}
const keyedMany = async (orgId: string, scannerId: string, n: number) => {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push(await keyedTag(orgId, scannerId));
  return ids;
};
const activeOf = async (ids: string[]) =>
  (
    await first<{ n: number }>(
      db(),
      `SELECT count(*) AS n FROM nfc_tags WHERE status = 'active' AND id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(ids)],
    )
  )?.n;
const bulkAudits = async () =>
  all<{ actor_type: string; detail: string }>(
    db(),
    "SELECT actor_type, detail FROM audit_log WHERE action = 'tag.bulk_retired' ORDER BY id",
  );

describe('tags by keying device', () => {
  it('lists the tags a device keyed, with keyedBy, and never another org', async () => {
    const mine = await f.kit.scanner();
    const theirs = await makeScanner(f.kit.fx, { orgId: otherOrgId });
    const ids = await keyedMany(f.kit.org.id, mine.id, 3);
    const foreign = await keyedTag(otherOrgId, theirs.id);
    const k = await key(['nfc:read', 'nfc:keys']);
    const own = await call(k, 'GET', `/tags?keyedBy=${mine.id}`);
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.body.items.map((t: { id: string }) => t.id).sort()).toEqual([...ids].sort());
    expect(own.body.items[0].keyedBy).toMatchObject({ via: 'supplier', scannerId: mine.id });
    const cross = await call(k, 'GET', `/tags?keyedBy=${theirs.id}`);
    expect(cross.status).toBe(200);
    expect(cross.body.items).toEqual([]);
    expect(JSON.stringify(own.body)).not.toContain(foreign);
    const plain = await call(await key(['nfc:read']), 'GET', `/tags?keyedBy=${mine.id}`);
    expect(plain.status).toBe(403);
    const operator = await call(await member(['pass_operator']), 'GET', `/tags?keyedBy=${mine.id}`);
    expect(operator.status).toBe(403);
    const manager = await call(await member(['org_admin']), 'GET', `/tags?keyedBy=${mine.id}`);
    expect(manager.status, JSON.stringify(manager.body)).toBe(200);
    expect(manager.body.items).toHaveLength(3);
  });

  it('shows keyedBy only to a caller who may filter by it', async () => {
    const d = await f.kit.scanner();
    const [id] = await keyedMany(f.kit.org.id, d.id, 1);
    const list = async (who: { headers: Record<string, string> }) =>
      (await call(who, 'GET', '/tags?limit=100')).body.items.find(
        (t: { id: string }) => t.id === id,
      );
    const one = async (who: { headers: Record<string, string> }) =>
      (await call(who, 'GET', `/tags/${id}`)).body;
    for (const who of [await key(['nfc:read']), await member(['pass_operator'])]) {
      expect((await list(who)).keyedBy).toBeUndefined();
      expect((await one(who)).keyedBy).toBeUndefined();
    }
    for (const who of [await key(['nfc:read', 'nfc:keys']), await member(['org_admin'])]) {
      expect((await list(who)).keyedBy).toMatchObject({ via: 'supplier', scannerId: d.id });
      expect((await one(who)).keyedBy).toMatchObject({ via: 'supplier', scannerId: d.id });
    }
  });

  it('lists only the current keying record', async () => {
    const d = await f.kit.scanner();
    await keyedTag(f.kit.org.id, d.id);
    const old = await keyedTag(f.kit.org.id, d.id);
    await run(db(), "UPDATE nfc_tag_keying SET status = 'replaced' WHERE tag_id = ?", [old]);
    const res = await call(await key(['nfc:read', 'nfc:keys']), 'GET', `/tags?keyedBy=${d.id}`);
    expect(res.body.items).toHaveLength(1);
  });

  it('lists current exposure only: not retired, not rekeyed away, equal to the revoke count', async () => {
    const a = await f.kit.scanner();
    const b = await f.kit.scanner();
    const [live, gone, moved] = await keyedMany(f.kit.org.id, a.id, 3);
    await run(db(), "UPDATE nfc_tags SET status = 'retired' WHERE id = ?", [gone]);
    await run(db(), "UPDATE nfc_tag_keying SET status = 'replaced' WHERE tag_id = ?", [moved]);
    await run(
      db(),
      `INSERT INTO nfc_tag_keying (id, org_id, mode, tag_ref, hint, tag_id, via, scanner_id, status,
         started_at, expires_at, keyed_at)
       SELECT 'rk-moved', org_id, mode, tag_ref, hint, tag_id, via, ?, 'keyed', started_at, expires_at, keyed_at
       FROM nfc_tag_keying WHERE tag_id = ?`,
      [b.id, moved],
    );
    const k = await key(['nfc:read', 'nfc:keys']);
    const ids = async (s: string) =>
      (await call(k, 'GET', `/tags?keyedBy=${s}`)).body.items.map((t: { id: string }) => t.id);
    expect(await ids(a.id)).toEqual([live]);
    expect(await ids(b.id)).toEqual([moved]);
    for (const s of [a.id, b.id]) {
      expect(await keyedTagCount(db(), f.kit.org.id, 'live', s)).toBe((await ids(s)).length);
    }
  });
});

describe('bulk retire', () => {
  it('retires by scanner and writes one audit', async () => {
    const d = await f.kit.scanner();
    const ids = await keyedMany(f.kit.org.id, d.id, 4);
    const before = (await bulkAudits()).length;
    const res = await call(await key(['nfc:keys']), 'POST', '/tags/retire', { keyedBy: d.id });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ retired: 4, remaining: 0 });
    expect(await activeOf(ids)).toBe(0);
    const audits = (await bulkAudits()).slice(before);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actor_type).toBe('api_key');
    expect(JSON.parse(audits[0]?.detail ?? '{}')).toEqual({
      keyedBy: d.id,
      count: 4,
      tagIds: [...ids].sort(),
    });
    const history = await call(await member(['org_admin']), 'GET', `/tags/${ids[0]}/history`);
    expect(JSON.stringify(history.body)).toContain('retire');
    const again = await call(await key(['nfc:keys']), 'POST', '/tags/retire', { keyedBy: d.id });
    expect(again.body).toEqual({ retired: 0, remaining: 0 });
    expect((await bulkAudits()).length).toBe(before + 1);
  });

  it('refuses another org tag ids as not found and leaves them alone', async () => {
    const theirs = await makeScanner(f.kit.fx, { orgId: otherOrgId });
    const foreign = await keyedMany(otherOrgId, theirs.id, 2);
    const before = (await bulkAudits()).length;
    const res = await call(await key(['nfc:keys']), 'POST', '/tags/retire', { tagIds: foreign });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('TAG_NOT_FOUND');
    expect(await activeOf(foreign)).toBe(2);
    const byScanner = await call(await key(['nfc:keys']), 'POST', '/tags/retire', {
      keyedBy: theirs.id,
    });
    expect(byScanner.body).toEqual({ retired: 0, remaining: 0 });
    expect(await activeOf(foreign)).toBe(2);
    expect((await bulkAudits()).length).toBe(before);
  });

  it('retires named tags of the org', async () => {
    const d = await f.kit.scanner();
    const ids = await keyedMany(f.kit.org.id, d.id, 3);
    const res = await call(await key(['nfc:keys']), 'POST', '/tags/retire', {
      tagIds: ids.slice(0, 2),
    });
    expect(res.body).toEqual({ retired: 2, remaining: 0 });
    expect(await activeOf(ids)).toBe(1);
  });

  it('refuses a list with an id that is not this org tag and retires nothing', async () => {
    const d = await f.kit.scanner();
    const theirs = await makeScanner(f.kit.fx, { orgId: otherOrgId });
    const own = await keyedMany(f.kit.org.id, d.id, 2);
    const foreign = await keyedMany(otherOrgId, theirs.id, 1);
    const before = (await bulkAudits()).length;
    for (const extra of [foreign, ['no-such-tag']]) {
      const res = await call(await key(['nfc:keys']), 'POST', '/tags/retire', {
        tagIds: [...own, ...extra],
      });
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('TAG_NOT_FOUND');
    }
    expect(await activeOf(own)).toBe(2);
    expect(await activeOf(foreign)).toBe(1);
    expect((await bulkAudits()).length).toBe(before);
  });

  it('takes a session with scanning:manage and refuses one without', async () => {
    const d = await f.kit.scanner();
    const ids = await keyedMany(f.kit.org.id, d.id, 2);
    const denied = await call(await member(['pass_operator']), 'POST', '/tags/retire', {
      keyedBy: d.id,
    });
    expect(denied.status).toBe(403);
    expect(await activeOf(ids)).toBe(2);
    const ok = await call(await member(['org_admin']), 'POST', '/tags/retire', {
      keyedBy: d.id,
    });
    expect(ok.body).toEqual({ retired: 2, remaining: 0 });
    const audit = (await bulkAudits()).at(-1);
    expect(audit?.actor_type).toBe('user');
  });

  it('refuses a key of another org as not found', async () => {
    const d = await f.kit.scanner();
    const ids = await keyedMany(f.kit.org.id, d.id, 1);
    const res = await call(await key(['nfc:keys'], otherOrgId), 'POST', '/tags/retire', {
      keyedBy: d.id,
    });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('ORG_NOT_FOUND');
    expect(await activeOf(ids)).toBe(1);
  });

  it('retires test mode tags with a test key', async () => {
    const d = await makeScanner(f.kit.fx, { orgId: f.kit.org.id, mode: 'test' });
    const ids = [
      await keyedTag(f.kit.org.id, d.id, 'keyed', 'test'),
      await keyedTag(f.kit.org.id, d.id, 'keyed', 'test'),
    ];
    const live = await call(await key(['nfc:keys']), 'POST', '/tags/retire', { keyedBy: d.id });
    expect(live.body).toEqual({ retired: 0, remaining: 0 });
    const testKey = await makeApiKey(f.kit.fx, {
      orgId: f.kit.org.id,
      scopes: ['nfc:keys'],
      mode: 'test',
      expiresAt: f.kit.clock.now() + 30 * DAY,
    });
    const res = await call(testKey, 'POST', '/tags/retire', { keyedBy: d.id });
    expect(res.body).toEqual({ retired: 2, remaining: 0 });
    expect(await activeOf(ids)).toBe(0);
  });

  it('refuses an nfc:write key', async () => {
    const d = await f.kit.scanner();
    const ids = await keyedMany(f.kit.org.id, d.id, 1);
    const res = await call(await key(['nfc:write']), 'POST', '/tags/retire', { keyedBy: d.id });
    expect(res.status).toBe(403);
    expect(await activeOf(ids)).toBe(1);
  });

  it('retires 250 tags in 3 calls', async () => {
    const d = await f.kit.scanner();
    const ids = await keyedMany(f.kit.org.id, d.id, 250);
    const k = await key(['nfc:keys']);
    const before = (await bulkAudits()).length;
    const calls = [];
    for (let i = 0; i < 3; i++)
      calls.push((await call(k, 'POST', '/tags/retire', { keyedBy: d.id })).body);
    expect(calls).toEqual([
      { retired: 100, remaining: 150 },
      { retired: 100, remaining: 50 },
      { retired: 50, remaining: 0 },
    ]);
    expect(await activeOf(ids)).toBe(0);
    expect((await bulkAudits()).length).toBe(before + 3);
  });

  it('resumes after a call killed mid-chunk', async () => {
    const d = await f.kit.scanner();
    const ids = await keyedMany(f.kit.org.id, d.id, 150);
    const k = await key(['nfc:keys']);
    const second = [...ids].sort()[120] as string;
    const before = (await bulkAudits()).length;
    await run(
      db(),
      `CREATE TRIGGER rt_kill BEFORE UPDATE OF status ON nfc_tags WHEN NEW.id = '${second}' AND NEW.status = 'retired'
       BEGIN SELECT RAISE(ABORT, 'killed'); END`,
    );
    const first1 = await call(k, 'POST', '/tags/retire', { keyedBy: d.id });
    expect(first1.body).toEqual({ retired: 100, remaining: 50 });
    const killed = await call(k, 'POST', '/tags/retire', { keyedBy: d.id });
    expect(killed.status).toBeGreaterThanOrEqual(500);
    expect(await activeOf(ids)).toBe(50);
    expect((await bulkAudits()).length).toBe(before + 1);
    await run(db(), 'DROP TRIGGER rt_kill');
    const resumed = await call(k, 'POST', '/tags/retire', { keyedBy: d.id });
    expect(resumed.body).toEqual({ retired: 50, remaining: 0 });
    expect(await activeOf(ids)).toBe(0);
    expect((await bulkAudits()).length).toBe(before + 2);
  });
});
