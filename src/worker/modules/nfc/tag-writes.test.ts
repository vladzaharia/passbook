import { beforeAll, describe, expect, it } from 'vitest';
import { makeApiKey } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { type EnrollFixture, enrollFixture } from '../scan/tags-enroll-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { WRITE_HOLD_MS } from './tag-writes.ts';

const ORIGIN = 'https://wallet.test';
const DAY = 86_400_000;
let f: EnrollFixture;
let keyApp: ReturnType<typeof createApp>;
beforeAll(async () => {
  f = await enrollFixture();
  keyApp = createApp({ stores: (env) => createAuthStores(env, f.kit.clock), clock: f.kit.clock });
});
const db = () => f.kit.env.DB;

let n = 0;
const uidOf = () => `04${(0xa00000 + ++n * 17).toString(16).padStart(6, '0')}b1c2d3`;
const ntag = (uid = uidOf(), over: object = {}) => ({
  uid,
  tech: 'a',
  type: 'type2',
  chip: 'NTAG215',
  ndefWritable: true,
  capacity: 492,
  source: 'native',
  ...over,
});
const idem = () => `idem-${++n}-abcdefgh`;
const writeOf = (passId: string, tag: object, over: object = {}, who = f.operator) =>
  f.nfc(who.headers, 'POST', `/passes/${passId}/tag-writes`, {
    tag,
    lock: 'none',
    scope: 'pass',
    idem: idem(),
    ...over,
  });
const j = async <T = Record<string, any>>(r: Response) => (await r.json()) as T;
const done = (
  passId: string,
  id: string,
  readback: object,
  lockApplied = 'none',
  who = f.operator,
) =>
  f.nfc(who.headers, 'POST', `/passes/${passId}/tag-writes/${id}/complete`, {
    readback,
    lockApplied,
  });
const scanWrite = (s: { headers: Record<string, string> }, path: string, body: object) =>
  f.kit.post(s.headers, `/tags/writes${path}`, body);

describe('the tier table', () => {
  it('takes Types 2, 4 and 5 as Basic, with the link as the payload', async () => {
    const p = await f.pass();
    for (const t of [
      ntag(),
      ntag(uidOf(), { type: 'type4', chip: 'DESFire EV2', capacity: 2000 }),
      ntag(uidOf(), { type: 'type5', tech: 'v', uid: `E0${uidOf().slice(2, 16)}`, chip: 'ICODE' }),
    ]) {
      const res = await writeOf(p.pass.id, t);
      expect(res.status, await res.clone().text()).toBe(200);
      const b = await j(res);
      expect(b).toMatchObject({ tier: 'basic', lock: 'none', password: null });
      expect(b.payload.value).toMatch(/^https:\/\/passbook\.mobile\/t\/[A-Za-z0-9_-]+$/);
      await f.nfc(f.operator.headers, 'POST', `/passes/${p.pass.id}/tag-writes/${b.id}/abort`, {
        reason: 'cancelled',
      });
    }
  });

  it('binds MIFARE Classic by ID only and sends an NTAG 424 to programming', async () => {
    const p = await f.pass();
    const classic = await j(
      await writeOf(p.pass.id, { uid: uidOf(), tech: 'a', type: 'classic', source: 'native' }),
    );
    expect(classic).toMatchObject({ tier: 'link', payload: null, password: null });
    const secure = await j(
      await writeOf(p.pass.id, ntag(uidOf(), { type: 'type4', chip: 'NTAG 424 DNA' })),
    );
    expect(secure).toMatchObject({ tier: 'secure', payload: null });
    const done424 = await done(p.pass.id, secure.id, ntag());
    expect(done424.status).toBe(409);
    expect((await j(done424)).code).toBe('TAG_SECURE_NEEDS_TAP');
  });

  it('refuses a read-only, a too small, an unknown and an incomplete read', async () => {
    const p = await f.pass();
    const code = async (t: object) => (await j(await writeOf(p.pass.id, t))).code;
    expect(await code(ntag(uidOf(), { locked: true }))).toBe('TAG_READ_ONLY');
    expect(await code(ntag(uidOf(), { capacity: 20 }))).toBe('TAG_TOO_SMALL');
    expect(await code(ntag(uidOf(), { type: 'type3' }))).toBe('TAG_UNSUPPORTED');
    expect(await code(ntag(uidOf(), { incomplete: true }), 422)).toBe('TAG_UNREADABLE');
  });
});

describe('complete', () => {
  it('verifies the read-back, binds the tag and audits tag.written', async () => {
    const p = await f.pass();
    const uid = uidOf();
    const start = await j(await writeOf(p.pass.id, ntag(uid)));
    const res = await done(p.pass.id, start.id, ntag(uid, { ndef: start.payload }));
    expect(res.status, await res.clone().text()).toBe(200);
    const body = await j(res);
    expect(body).toMatchObject({ state: 'completed', tier: 'basic', refusal: null });
    expect(body.binding).toMatchObject({ scope: 'pass', passId: p.pass.id });
    const audit = await first<{ n: number }>(
      db(),
      "SELECT count(*) AS n FROM audit_log WHERE action = 'tag.written' AND target_id = ?",
      [body.tag.id],
    );
    expect(audit?.n).toBe(1);
    const tag = await first<{ ref_hash: string | null; written_at: number | null }>(
      db(),
      'SELECT ref_hash, written_at FROM nfc_tags WHERE id = ?',
      [body.tag.id],
    );
    expect(tag?.ref_hash).toBeTruthy();
    expect(tag?.written_at).toBeTruthy();
  });

  it('refuses a read-back that names another tag, another link or a cut-short read', async () => {
    const p = await f.pass();
    const uid = uidOf();
    const start = await j(await writeOf(p.pass.id, ntag(uid)));
    const bad = async (rb: object, status = 409) => {
      const r = await done(p.pass.id, start.id, rb);
      expect(r.status).toBe(status);
      return (await j(r)).code;
    };
    expect(await bad(ntag(uidOf(), { ndef: start.payload }))).toBe('TAG_READBACK_MISMATCH');
    expect(
      await bad(ntag(uid, { ndef: { type: 'U', value: 'https://passbook.mobile/t/other' } })),
    ).toBe('TAG_READBACK_MISMATCH');
    expect(await bad(ntag(uid))).toBe('TAG_READBACK_MISMATCH');
    expect(await bad(ntag(uid, { ndef: start.payload, incomplete: true }), 422)).toBe(
      'TAG_UNREADABLE',
    );
    const open = await first<{ state: string }>(
      db(),
      'SELECT state FROM nfc_tag_writes WHERE id = ?',
      [start.id],
    );
    expect(open?.state).toBe('started');
  });

  it('refuses a lock stronger than planned', async () => {
    const p = await f.pass();
    const uid = uidOf();
    const start = await j(await writeOf(p.pass.id, ntag(uid)));
    const r = await done(p.pass.id, start.id, ntag(uid, { ndef: start.payload }), 'password');
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect((await j(r)).code).toBe('TAG_LOCK_FORBIDDEN');
  });
});

describe('the password lock', () => {
  it('is returned to the writer, sealed at rest and never logged', async () => {
    const p = await f.pass();
    const uid = uidOf();
    const start = await j(await writeOf(p.pass.id, ntag(uid), { lock: 'password' }));
    expect(start.lock).toBe('password');
    expect(start.password.pwd).toMatch(/^[0-9a-f]{8}$/i);
    expect(start.password.pack).toMatch(/^[0-9a-f]{4}$/i);
    const rows = await all<Record<string, unknown>>(
      db(),
      'SELECT * FROM nfc_tag_writes WHERE id = ?',
      [start.id],
    );
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain(start.password.pwd);
    expect(dump.toLowerCase()).not.toContain(start.password.pwd.toLowerCase());
    // A replay by the same writer answers the same password.
    const replay = await j(
      await f.nfc(f.operator.headers, 'POST', `/passes/${p.pass.id}/tag-writes`, {
        tag: ntag(uid),
        lock: 'password',
        scope: 'pass',
        idem: (rows[0] as { idem_key: string }).idem_key,
      }),
    );
    expect(replay.password).toEqual(start.password);
    const complete = await done(
      p.pass.id,
      start.id,
      ntag(uid, { ndef: start.payload }),
      'password',
    );
    const body = await j(complete);
    expect(body.state).toBe('completed');
    const after = await first<Record<string, unknown>>(
      db(),
      'SELECT * FROM nfc_tag_writes WHERE id = ?',
      [start.id],
    );
    expect(JSON.stringify(after).toLowerCase()).not.toContain(start.password.pwd.toLowerCase());
    expect(JSON.stringify(await all(db(), 'SELECT detail FROM audit_log'))).not.toContain(
      start.password.pwd,
    );
  });

  it('is refused on a chip that is not an NTAG21x', async () => {
    const p = await f.pass();
    const t4 = await writeOf(p.pass.id, ntag(uidOf(), { type: 'type4', chip: 'DESFire' }), {
      lock: 'password',
    });
    expect(t4.status).toBe(403);
    expect((await j(t4)).code).toBe('TAG_LOCK_FORBIDDEN');
  });
});

describe('the hold', () => {
  it('is busy for a second writer and free after an abort', async () => {
    const p = await f.pass();
    const uid = uidOf();
    const a = await j(await writeOf(p.pass.id, ntag(uid)));
    const busy = await writeOf(p.pass.id, ntag(uid));
    expect(busy.status).toBe(409);
    expect((await j(busy)).code).toBe('TAG_WRITE_BUSY');
    const ab = await f.nfc(
      f.operator.headers,
      'POST',
      `/passes/${p.pass.id}/tag-writes/${a.id}/abort`,
      { reason: 'moved' },
    );
    expect(await j(ab)).toMatchObject({ state: 'aborted' });
    expect((await writeOf(p.pass.id, ntag(uid))).status).toBe(200);
  });

  it('expires: complete says so and the tag can be taken again', async () => {
    const p = await f.pass();
    const uid = uidOf();
    const a = await j(await writeOf(p.pass.id, ntag(uid)));
    f.kit.clock.advance(WRITE_HOLD_MS + 1000);
    const late = await done(p.pass.id, a.id, ntag(uid, { ndef: a.payload }));
    expect(late.status).toBe(409);
    expect((await j(late)).code).toBe('TAG_WRITE_EXPIRED');
    expect((await writeOf(p.pass.id, ntag(uid))).status).toBe(200);
  });

  it('is the writer’s alone, and another org never sees it', async () => {
    const p = await f.pass();
    const uid = uidOf();
    const a = await j(await writeOf(p.pass.id, ntag(uid)));
    const rb = ntag(uid, { ndef: a.payload });
    const stranger = await done(p.pass.id, a.id, rb, 'none', f.stranger);
    expect(stranger.status).toBe(404);
    const other = await writeOf(p.pass.id, ntag(), {}, f.stranger);
    expect(other.status).toBe(404);
  });
});

describe('roles, scopes and the API', () => {
  const key = (scopes: string[]) =>
    makeApiKey(f.kit.fx, {
      orgId: f.kit.org.id,
      scopes,
      mode: 'live',
      expiresAt: f.kit.clock.now() + 30 * DAY,
    });
  const call = (k: { headers: Record<string, string> }, passId: string, body: object) =>
    keyApp.request(
      `${ORIGIN}/api/v1/nfc/passes/${passId}/tag-writes`,
      {
        method: 'POST',
        headers: { ...k.headers, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      f.kit.env,
    );

  it('refuses a read-only member and a stranger', async () => {
    const p = await f.pass();
    expect((await writeOf(p.pass.id, ntag(), {}, f.reader)).status).toBe(403);
    expect((await writeOf(p.pass.id, ntag(), {}, f.stranger)).status).toBe(404);
  });

  it('answers a key with nfc:write like a session, and refuses one with nfc:read only', async () => {
    const p = await f.pass();
    const body = { tag: ntag(), lock: 'none', scope: 'pass', idem: idem() };
    const ok = await call(await key(['nfc:write']), p.pass.id, body);
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect(await j(ok)).toMatchObject({ tier: 'basic' });
    const no = await call(await key(['nfc:read']), p.pass.id, {
      ...body,
      idem: idem(),
      tag: ntag(),
    });
    expect(no.status).toBe(403);
  });

  it('refuses a permanent lock from a key', async () => {
    const p = await f.pass();
    const r = await call(await key(['nfc:write']), p.pass.id, {
      tag: ntag(),
      lock: 'permanent',
      scope: 'pass',
      idem: idem(),
    });
    expect(r.status).toBe(403);
    expect((await j(r)).code).toBe('TAG_LOCK_FORBIDDEN');
  });
});

describe('the door', () => {
  it('matches a written link by its ref and refuses another tag with the same link', async () => {
    const p = await f.pass();
    const uid = uidOf();
    const a = await j(await writeOf(p.pass.id, ntag(uid)));
    expect((await done(p.pass.id, a.id, ntag(uid, { ndef: a.payload }))).status).toBe(200);
    const s = await f.door();
    const resolve = (tag: object) =>
      f.kit.post(s.headers, '/resolve', {
        idempotencyKey: key(),
        input: { tag, method: 'nfc' },
        clientTs: f.kit.clock.now(),
      });
    const own = await resolve({ ...ntag(uid), ndef: a.payload });
    expect(own.status, await own.clone().text()).toBe(200);
    const clone = await resolve({ ...ntag(uidOf()), ndef: a.payload });
    expect(clone.status).toBe(409);
    expect((await j(clone)).code).toBe('TAG_MISMATCH');
  });
});

describe('on a scanner', () => {
  it('starts, completes and aborts through /scan/tags/writes', async () => {
    const s = (await f.manager()).scanner;
    const p = await f.pass();
    const uid = uidOf();
    const req = {
      tag: ntag(uid),
      lock: 'none',
      idem: idem(),
      bind: { passId: p.pass.id, scope: 'pass' },
    };
    const start = await j(await scanWrite(s, '', req));
    expect(start).toMatchObject({ tier: 'basic' });
    const fin = await scanWrite(s, `/${start.id}/complete`, {
      readback: ntag(uid, { ndef: start.payload }),
      lockApplied: 'none',
    });
    expect(fin.status, await fin.clone().text()).toBe(200);
    expect(await j(fin)).toMatchObject({ state: 'completed' });
    const q = await f.pass();
    const u2 = uidOf();
    const s2 = await j(
      await scanWrite(s, '', {
        ...req,
        tag: ntag(u2),
        idem: idem(),
        bind: { passId: q.pass.id, scope: 'pass' },
      }),
    );
    const ab = await scanWrite(s, `/${s2.id}/abort`, { reason: 'cancelled' });
    expect(await j(ab)).toMatchObject({ state: 'aborted' });
  });
});

it('keeps the open-hold index to one writer per tag', async () => {
  const rows = await all<{ n: number }>(
    db(),
    "SELECT count(*) AS n FROM nfc_tag_writes WHERE state = 'started' GROUP BY org_id, mode, tag_ref HAVING n > 1",
  );
  expect(rows).toEqual([]);
  await run(db(), 'SELECT 1');
});
