import { beforeAll, describe, expect, it } from 'vitest';
import { TagWriteStartSchema } from '../../../shared/contracts/nfc-tag-writes.ts';
import { all, first, run } from '../../platform/db.ts';
import { key } from '../scan/test-kit.ts';
import type { WriteAuthority } from './tag-write-authority.ts';
import { writeKit } from './tag-write-test-fixtures.ts';
import { lockOf, startWrite, WRITE_HOLD_MS } from './tag-writes.ts';

let k: Awaited<ReturnType<typeof writeKit>>;
let mgr: Awaited<ReturnType<typeof k.staffed>>;
let desk: Awaited<ReturnType<typeof k.staffed>>;
beforeAll(async () => {
  k = await writeKit();
  mgr = await k.staffed('manager');
  desk = await k.staffed('desk');
});
const j = (r: Response) => k.j(r);

describe('the tier table', () => {
  it('takes Types 2, 4 and 5 as Basic, with the link as the payload', async () => {
    const p = await k.f.pass();
    for (const t of [
      k.ntag(),
      k.ntag(k.uidOf(), { type: 'type4', chip: 'DESFire EV2', capacity: 2000 }),
      k.ntag(k.uidOf(), {
        type: 'type5',
        tech: 'v',
        uid: `E0${k.uidOf().slice(2, 16)}`,
        chip: 'ICODE',
      }),
    ]) {
      const res = await k.start(mgr, p.pass.id, t);
      expect(res.status, await res.clone().text()).toBe(200);
      const b = await j(res);
      expect(b).toMatchObject({ tier: 'basic', lock: 'none', password: null });
      expect(b.payload.value).toMatch(/^https:\/\/passbook\.mobile\/t\/[A-Za-z0-9_-]+$/);
      await k.abort(mgr, b.id);
    }
  });

  it('binds MIFARE Classic by ID only and sends an NTAG 424 to programming', async () => {
    const p = await k.f.pass();
    const classic = await j(
      await k.start(mgr, p.pass.id, {
        uid: k.uidOf(),
        tech: 'a',
        type: 'classic',
        source: 'native',
      }),
    );
    expect(classic).toMatchObject({ tier: 'link', payload: null, password: null });
    expect((await k.abort(mgr, classic.id)).status).toBe(200);
    const secure = await j(
      await k.start(mgr, p.pass.id, k.ntag(k.uidOf(), { type: 'type4', chip: 'NTAG 424 DNA' })),
    );
    expect(secure).toMatchObject({ tier: 'secure', payload: null });
    const done424 = await k.complete(mgr, secure.id, k.ntag());
    expect(done424.status).toBe(409);
    expect((await j(done424)).code).toBe('TAG_SECURE_NEEDS_TAP');
  });

  it('does not open a Basic write for a broken secure URI', async () => {
    const p = await k.f.pass();
    const tag = k.ntag(k.uidOf(), {
      ndef: { type: 'U', value: 'https://passbook.mobile/t/key?p=broken' },
    });
    expect(await j(await k.start(mgr, p.pass.id, tag))).toMatchObject({ code: 'TAG_CHECK_FAILED' });
  });

  it('refuses a read-only, a too small, an unknown and an incomplete read', async () => {
    const p = await k.f.pass();
    const code = async (t: object) => (await j(await k.start(mgr, p.pass.id, t))).code;
    expect(await code(k.ntag(k.uidOf(), { locked: true }))).toBe('TAG_READ_ONLY');
    expect(await code(k.ntag(k.uidOf(), { capacity: 20 }))).toBe('TAG_TOO_SMALL');
    expect(await code(k.ntag(k.uidOf(), { type: 'type3' }))).toBe('TAG_UNSUPPORTED');
    expect(await code(k.ntag(k.uidOf(), { incomplete: true }))).toBe('TAG_UNREADABLE');
    expect(await code(k.ntag(k.uidOf(), { uidRandom: true }))).toBe('TAG_UID_RANDOM');
  });
});

describe('complete', () => {
  it('verifies the read-back, binds the tag and audits tag.written', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const start = await j(await k.start(mgr, p.pass.id, k.ntag(uid)));
    const res = await k.complete(mgr, start.id, k.ntag(uid, { ndef: start.payload }));
    expect(res.status, await res.clone().text()).toBe(200);
    const body = await j(res);
    expect(body).toMatchObject({ state: 'completed', tier: 'basic', refusal: null });
    expect(body.binding).toMatchObject({ scope: 'pass', passId: p.pass.id });
    const audit = await first<{ n: number }>(
      k.db(),
      "SELECT count(*) AS n FROM audit_log WHERE action = 'tag.written' AND target_id = ?",
      [body.tag.id],
    );
    expect(audit?.n).toBe(1);
    const tag = await first<{ ref_hash: string | null; written_at: number | null }>(
      k.db(),
      'SELECT ref_hash, written_at FROM nfc_tags WHERE id = ?',
      [body.tag.id],
    );
    expect(tag?.ref_hash).toBeTruthy();
    expect(tag?.written_at).toBeTruthy();
  });

  it('refuses a read-back that names another tag, another link or a cut-short read', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const start = await j(await k.start(mgr, p.pass.id, k.ntag(uid)));
    const bad = async (rb: object, status = 409) => {
      const r = await k.complete(mgr, start.id, rb);
      expect(r.status).toBe(status);
      return (await j(r)).code;
    };
    expect(await bad(k.ntag(k.uidOf(), { ndef: start.payload }))).toBe('TAG_READBACK_MISMATCH');
    expect(
      await bad(k.ntag(uid, { ndef: { type: 'U', value: 'https://passbook.mobile/t/other' } })),
    ).toBe('TAG_READBACK_MISMATCH');
    expect(await bad(k.ntag(uid))).toBe('TAG_READBACK_MISMATCH');
    expect(await bad(k.ntag(uid, { ndef: start.payload, incomplete: true }), 422)).toBe(
      'TAG_UNREADABLE',
    );
    const open = await first<{ state: string }>(
      k.db(),
      'SELECT state FROM nfc_tag_writes WHERE id = ?',
      [start.id],
    );
    expect(open?.state).toBe('started');
  });

  it('refuses a lock stronger than planned', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const start = await j(await k.start(mgr, p.pass.id, k.ntag(uid)));
    const r = await k.complete(mgr, start.id, k.ntag(uid, { ndef: start.payload }), 'password');
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect((await j(r)).code).toBe('TAG_LOCK_FORBIDDEN');
  });

  it('keeps a written tag as a spare with the reason when its pass went away, and never takes over a Secure tag', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const start = await j(await k.start(mgr, p.pass.id, k.ntag(uid)));
    await run(k.db(), 'UPDATE passes SET deleted_at = ? WHERE id = ?', [1, p.pass.id]);
    const spare = await k.complete(mgr, start.id, k.ntag(uid, { ndef: start.payload }));
    expect(spare.status, await spare.clone().text()).toBe(200);
    expect((await j(spare)).refusal).toBeTruthy();

    const q = await k.f.pass();
    const uid2 = k.uidOf();
    const s2 = await j(await k.start(mgr, q.pass.id, k.ntag(uid2)));
    const row = await first<{ tag_ref: string; hint: string }>(
      k.db(),
      'SELECT tag_ref, hint FROM nfc_tag_writes WHERE id = ?',
      [s2.id],
    );
    await run(
      k.db(),
      "INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, hint, created_at) VALUES (?, ?, 'live', ?, 'sun', ?, 1)",
      [`sun-${s2.id}`, k.f.kit.org.id, row?.tag_ref, row?.hint],
    );
    await run(k.db(), 'UPDATE passes SET deleted_at = ? WHERE id = ?', [1, q.pass.id]);
    const refused = await k.complete(mgr, s2.id, k.ntag(uid2, { ndef: s2.payload }));
    expect(refused.status).toBe(409);
    expect((await j(refused)).code).toBe('TAG_SECURE_NEEDS_TAP');
  });
});

describe('the password lock', () => {
  it('is returned to the writer, sealed at rest and never logged', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const idem = k.idem();
    const start = await j(await k.start(mgr, p.pass.id, k.ntag(uid), { lock: 'password', idem }));
    expect(start.lock).toBe('password');
    expect(start.password.pwd).toMatch(/^[0-9a-f]{8}$/i);
    expect(start.password.pack).toMatch(/^[0-9a-f]{4}$/i);
    const rows = await all<Record<string, unknown>>(
      k.db(),
      'SELECT * FROM nfc_tag_writes WHERE id = ?',
      [start.id],
    );
    const dump = JSON.stringify(rows);
    expect(dump.toLowerCase()).not.toContain(start.password.pwd.toLowerCase());
    // A replay by the same writer answers the same password.
    const replay = await j(
      await k.start(mgr, p.pass.id, k.ntag(uid), {
        lock: 'password',
        idem,
      }),
    );
    expect(replay.password).toEqual(start.password);
    const complete = await k.complete(
      mgr,
      start.id,
      k.ntag(uid, { ndef: start.payload }),
      'password',
    );
    expect((await j(complete)).state).toBe('completed');
    expect(
      JSON.stringify(await all(k.db(), 'SELECT detail FROM audit_log')).toLowerCase(),
    ).not.toContain(start.password.pwd.toLowerCase());
  });

  it('is refused on a chip that is not an NTAG21x', async () => {
    const p = await k.f.pass();
    const t4 = await k.start(
      mgr,
      p.pass.id,
      k.ntag(k.uidOf(), { type: 'type4', chip: 'DESFire' }),
      {
        lock: 'password',
      },
    );
    expect(t4.status).toBe(403);
    expect((await j(t4)).code).toBe('TAG_LOCK_FORBIDDEN');
  });
});

describe('the permanent lock', () => {
  it('is the job’s alone: a job with another lock refuses it at complete', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const start = await j(await k.start(mgr, p.pass.id, k.ntag(uid)));
    const r = await k.complete(mgr, start.id, k.ntag(uid, { ndef: start.payload }), 'permanent');
    expect(r.status).toBe(409);
    expect((await j(r)).code).toBe('TAG_LOCK_FORBIDDEN');
  });

  it('is planned only for an authority that may lock for good, on a chip that takes it', () => {
    const read = k.ntag() as never;
    expect(lockOf({ mayLockForever: true } as WriteAuthority, 'basic', 'permanent', read)).toBe(
      'permanent',
    );
    expect(() =>
      lockOf({ mayLockForever: false } as WriteAuthority, 'basic', 'permanent', read),
    ).toThrow('A manager sets a lock for good.');
    expect(lockOf({ mayLockForever: true } as WriteAuthority, 'link', 'permanent', read)).toBe(
      'none',
    );
  });
});

describe('the start key', () => {
  it('does not reuse a Basic hold when a new read indicates a secure tag', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const body = { idem: k.idem() };
    const basic = await j(await k.start(mgr, p.pass.id, k.ntag(uid), body));
    expect(basic.tier).toBe('basic');
    const secure = k.ntag(uid, { type: 'type4', chip: 'NTAG 424 DNA' });
    expect(await j(await k.start(mgr, p.pass.id, secure, body))).toMatchObject({
      code: 'TAG_WRITE_BUSY',
    });
    await k.abort(mgr, basic.id);
  });

  it('answers a replay the same and re-checks it', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const body = { idem: k.idem() };
    const a = await j(await k.start(mgr, p.pass.id, k.ntag(uid), body));
    const again = await k.start(mgr, p.pass.id, k.ntag(uid), body);
    expect(again.status).toBe(200);
    expect((await j(again)).id).toBe(a.id);
    await run(k.db(), 'UPDATE passes SET deleted_at = ? WHERE id = ?', [1, p.pass.id]);
    expect((await k.start(mgr, p.pass.id, k.ntag(uid), body)).status).toBeGreaterThanOrEqual(400);
  });

  it('opens nothing on a replay after the writer lost its device', async () => {
    const s = await k.staffed('manager');
    const p = await k.f.pass();
    const jobId = await k.jobFor(s, p.pass.id, 'password');
    const req = TagWriteStartSchema.parse({
      tag: k.ntag(k.uidOf()),
      lock: 'password',
      idem: k.idem(),
      bind: { passId: p.pass.id, scope: 'pass' },
    });
    const started = await j(
      await k.f.kit.post(s.headers, `/tag-jobs/${jobId}/tags`, { idem: req.idem, read: req.tag }),
    );
    expect(started.password.pwd).toBeTruthy();
    const row = await first<{ org_id: string; mode: WriteAuthority['mode'] }>(
      k.db(),
      'SELECT org_id, mode FROM nfc_tag_writes WHERE id = ?',
      [started.id],
    );
    const a: WriteAuthority = {
      orgId: row?.org_id ?? '',
      mode: row?.mode ?? 'live',
      principal: { kind: 'scanner', scannerId: s.id, credentialEpoch: 1 },
      checks: [],
      actor: { type: 'scanner', id: s.id, staffId: null },
      scannerId: s.id,
      mayLockForever: false,
      mayOpenPasswords: true,
      rights: { assign: true, assignAll: true },
      limited: false,
      source: 'scanner',
      jobId,
    };
    expect((await startWrite(k.f.kit.ctx, a, req)).id).toBe(started.id);
    await run(k.db(), 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [1, s.id]);
    await expect(startWrite(k.f.kit.ctx, a, req)).rejects.toThrow();
    const opened = await all(
      k.db(),
      "SELECT id FROM audit_log WHERE action = 'tag.password.opened' AND target_id = ?",
      [started.id],
    );
    expect(opened).toHaveLength(0);
  });

  it('refuses the key for another tag, another pass or another scope', async () => {
    const p = await k.f.pass();
    const q = await k.f.pass();
    const uid = k.uidOf();
    const body = { idem: k.idem() };
    expect((await k.start(mgr, p.pass.id, k.ntag(uid), body)).status).toBe(200);
    const other = await k.start(mgr, p.pass.id, k.ntag(), body);
    expect(other.status).toBe(409);
    expect((await j(other)).code).toBe('TAG_WRITE_BUSY');
    const pass = await k.start(mgr, q.pass.id, k.ntag(uid), body);
    expect(pass.status).toBe(409);
    expect((await j(pass)).code).toBe('TAG_WRITE_BUSY');
    const scope = await k.start(mgr, p.pass.id, k.ntag(uid), { ...body, scope: 'user' });
    expect(scope.status).toBeGreaterThanOrEqual(400);
    expect(scope.status).not.toBe(200);
  });
});

describe('the hold', () => {
  it('is busy for a second writer and free after an abort', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const a = await j(await k.start(mgr, p.pass.id, k.ntag(uid)));
    const busy = await k.start(desk, p.pass.id, k.ntag(uid));
    expect(busy.status).toBe(409);
    expect((await j(busy)).code).toBe('TAG_WRITE_BUSY');
    expect(await j(await k.abort(mgr, a.id))).toMatchObject({ state: 'aborted' });
    expect((await k.start(desk, p.pass.id, k.ntag(uid))).status).toBe(200);
  });

  it('expires: complete says so and the tag can be taken again', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const a = await j(await k.start(mgr, p.pass.id, k.ntag(uid)));
    k.f.kit.clock.advance(WRITE_HOLD_MS + 1000);
    const late = await k.complete(mgr, a.id, k.ntag(uid, { ndef: a.payload }));
    expect(late.status).toBe(409);
    expect((await j(late)).code).toBe('TAG_WRITE_EXPIRED');
    // The job lapsed with the hold; a new job takes the tag again.
    expect((await k.start(mgr, p.pass.id, k.ntag(uid), { lock: 'permanent' })).status).toBe(200);
  });

  it('is the writer’s alone', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const a = await j(await k.start(mgr, p.pass.id, k.ntag(uid)));
    const stolen = await k.complete(desk, a.id, k.ntag(uid, { ndef: a.payload }));
    expect(stolen.status).toBe(404);
    expect((await k.abort(desk, a.id)).status).toBe(404);
  });
});

describe('the door', () => {
  it('matches a written link by its ref and refuses another tag with the same link', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const a = await j(await k.start(mgr, p.pass.id, k.ntag(uid)));
    expect((await k.complete(mgr, a.id, k.ntag(uid, { ndef: a.payload }))).status).toBe(200);
    const s = await k.f.door();
    const resolve = (tag: object) =>
      k.f.kit.post(s.headers, '/resolve', {
        idempotencyKey: key(),
        input: { tag, method: 'nfc' },
        clientTs: k.f.kit.clock.now(),
      });
    const own = await resolve({ ...k.ntag(uid), ndef: a.payload });
    expect(own.status, await own.clone().text()).toBe(200);
    const misses = async () =>
      (
        await first<{ n: number | null }>(
          k.db(),
          "SELECT sum(count) AS n FROM counters WHERE key LIKE 'scan:miss:%'",
        )
      )?.n ?? 0;
    const before = await misses();
    const clone = await resolve({ ...k.ntag(k.uidOf()), ndef: a.payload });
    expect(clone.status).toBe(409);
    expect((await j(clone)).code).toBe('TAG_MISMATCH');
    expect(await misses()).toBe(before + 1);
  });
});

describe('on a scanner', () => {
  it('starts through the job, then completes and aborts through /scan/tags/writes', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const start = await j(await k.start(mgr, p.pass.id, k.ntag(uid)));
    expect(start).toMatchObject({ tier: 'basic' });
    const fin = await k.complete(mgr, start.id, k.ntag(uid, { ndef: start.payload }));
    expect(fin.status, await fin.clone().text()).toBe(200);
    expect(await j(fin)).toMatchObject({ state: 'completed' });
    const q = await k.f.pass();
    const s2 = await j(await k.start(mgr, q.pass.id, k.ntag()));
    expect(await j(await k.abort(mgr, s2.id))).toMatchObject({ state: 'aborted' });
  });

  it('takes a device with nobody signed in: the job, not the staff, is the authority', async () => {
    const p = await k.f.pass();
    const bare = await k.f.kit.scanner({ templateIds: [k.f.tpl] });
    const r = await k.start(bare, p.pass.id, k.ntag());
    expect(r.status).toBe(200);
  });
});

it('keeps the open-hold index to one writer per tag', async () => {
  const rows = await all<{ n: number }>(
    k.db(),
    "SELECT count(*) AS n FROM nfc_tag_writes WHERE state = 'started' GROUP BY org_id, mode, tag_ref HAVING n > 1",
  );
  expect(rows).toEqual([]);
});
