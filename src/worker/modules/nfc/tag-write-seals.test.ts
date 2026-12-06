import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { writeById } from './repo-tag-writes.ts';
import type { WriteAuthority } from './tag-write-authority.ts';
import {
  MAX_ATTEMPT_SEALS,
  previousPasswords,
  sealsToClear,
  splitSeals,
} from './tag-write-seals.ts';
import { writeKit } from './tag-write-test-fixtures.ts';

let k: Awaited<ReturnType<typeof writeKit>>;
let mgr: Awaited<ReturnType<typeof k.staffed>>;
let desk: Awaited<ReturnType<typeof k.staffed>>;
beforeAll(async () => {
  k = await writeKit();
  mgr = await k.staffed('manager');
  desk = await k.staffed('desk');
});

type Started = {
  id: string;
  payload: object;
  password: { pwd: string; pack: string } | null;
  previousPasswords?: { pwd: string; pack: string }[];
};

/** The live job of a scanning:manage person for this pass on the scanner, else a new one (they may open foreign seals, §4.1). */
async function managerJob(s: typeof mgr, passId: string): Promise<string> {
  const live = await first<{ id: string }>(
    k.db(),
    "SELECT id FROM nfc_tag_jobs WHERE scanner_id = ? AND pass_id = ? AND created_by_type = 'user' AND state IN ('pending', 'active')",
    [s.id, passId],
  );
  return live?.id ?? (await k.personJob(s, passId, 'manager'));
}

/** A password attempt on a tag, left open or aborted. */
async function attempt(s: typeof mgr, passId: string, uid: string, abort = true): Promise<Started> {
  k.f.kit.clock.advance(1000);
  const res = await k.f.kit.post(s.headers, `/tag-jobs/${await managerJob(s, passId)}/tags`, {
    idem: k.idem(),
    read: k.ntag(uid),
  });
  expect(res.status, await res.clone().text()).toBe(200);
  const body = await k.j<Started>(res);
  if (abort) expect((await k.abort(s, body.id)).status).toBe(200);
  return body;
}

/** The rows that still hold a seal on the tag of the newest write. */
const sealed = async () => {
  const w = await first<{ tag_ref: string }>(
    k.db(),
    'SELECT tag_ref FROM nfc_tag_writes ORDER BY created_at DESC, id DESC LIMIT 1',
  );
  return all<{ id: string; state: string }>(
    k.db(),
    'SELECT id, state FROM nfc_tag_writes WHERE tag_ref = ? AND kek_version IS NOT NULL ORDER BY created_at DESC, id DESC',
    [w?.tag_ref ?? ''],
  );
};

describe('seal retention', () => {
  it('keeps at most three attempts per tag and clears the oldest', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const made: Started[] = [];
    for (let i = 0; i < 5; i++) made.push(await attempt(mgr, p.pass.id, uid));
    const rows = await sealed();
    expect(rows.map((r) => r.id)).toEqual(
      made
        .slice(-MAX_ATTEMPT_SEALS)
        .reverse()
        .map((m) => m.id),
    );
    const old = await writeById(k.db(), k.f.kit.org.id, 'live', made[0]?.id ?? '');
    expect(old).toMatchObject({ state: 'aborted', password: null });
  });

  it('is superseded by a completed password write', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    await attempt(mgr, p.pass.id, uid);
    await attempt(mgr, p.pass.id, uid);
    const last = await attempt(mgr, p.pass.id, uid, false);
    const done = await k.complete(mgr, last.id, k.ntag(uid, { ndef: last.payload }), 'password');
    expect(done.status, await done.clone().text()).toBe(200);
    const rows = await sealed();
    expect(rows.map((r) => r.id)).toEqual([last.id]);
  });

  it('keeps the seal of an attempt that never completed beside an older completed one', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const first1 = await attempt(mgr, p.pass.id, uid, false);
    expect(
      (await k.complete(mgr, first1.id, k.ntag(uid, { ndef: first1.payload }), 'password')).status,
    ).toBe(200);
    const again = await attempt(mgr, p.pass.id, uid);
    const rows = await sealed();
    expect(rows.map((r) => r.id)).toEqual([again.id, first1.id]);
  });

  it('counts a completion that applied no lock as an attempt and offers both seals', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const earlier = await attempt(mgr, p.pass.id, uid, false);
    expect(
      (await k.complete(mgr, earlier.id, k.ntag(uid, { ndef: earlier.payload }), 'password'))
        .status,
    ).toBe(200);
    // The device may have written the PWD before it reported that no lock was applied.
    const later = await attempt(mgr, p.pass.id, uid, false);
    const done = await k.complete(mgr, later.id, k.ntag(uid, { ndef: later.payload }), 'none');
    expect(done.status, await done.clone().text()).toBe(200);
    expect((await sealed()).map((r) => r.id)).toEqual([later.id, earlier.id]);
    expect(await writeById(k.db(), k.f.kit.org.id, 'live', later.id)).toMatchObject({
      lockApplied: 'none',
    });
    const next = await attempt(mgr, p.pass.id, uid);
    expect(next.previousPasswords).toEqual([earlier.password, later.password]);
  });

  it('keeps three attempts after a password completion, and a password completion clears them', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const base = await attempt(mgr, p.pass.id, uid, false);
    expect(
      (await k.complete(mgr, base.id, k.ntag(uid, { ndef: base.payload }), 'password')).status,
    ).toBe(200);
    const nones: Started[] = [];
    for (let i = 0; i < 4; i++) {
      const n = await attempt(mgr, p.pass.id, uid, false);
      expect((await k.complete(mgr, n.id, k.ntag(uid, { ndef: n.payload }), 'none')).status).toBe(
        200,
      );
      nones.push(n);
    }
    expect((await sealed()).map((r) => r.id)).toEqual([
      ...nones
        .slice(-MAX_ATTEMPT_SEALS)
        .reverse()
        .map((n) => n.id),
      base.id,
    ]);
    expect(await writeById(k.db(), k.f.kit.org.id, 'live', nones[0]?.id ?? '')).toMatchObject({
      state: 'completed',
      password: null,
    });
    const final = await attempt(mgr, p.pass.id, uid, false);
    expect(
      (await k.complete(mgr, final.id, k.ntag(uid, { ndef: final.payload }), 'password')).status,
    ).toBe(200);
    expect((await sealed()).map((r) => r.id)).toEqual([final.id]);
  });
});

describe('previous passwords', () => {
  it('offers an earlier attempt to a Manager and a Desk, not the new one', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const a1 = await attempt(mgr, p.pass.id, uid);
    expect(a1.previousPasswords).toBeUndefined();
    const a2 = await attempt(mgr, p.pass.id, uid);
    expect(a2.previousPasswords).toEqual([a1.password]);
    // a key creator on another scanner may not open foreign seals (§4.1)
    k.f.kit.clock.advance(1000);
    const viaDesk = await k.start(desk, p.pass.id, k.ntag(uid), { lock: 'password' });
    expect(viaDesk.status).toBe(409);
    expect((await k.j(viaDesk)).code).toBe('TAG_PASSWORD_LOCKED');
  });

  it('offers nothing to an actor who may not open them, and nothing for a non-password start', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const a1 = await attempt(mgr, p.pass.id, uid, false);
    const row = await writeById(k.db(), k.f.kit.org.id, 'live', a1.id);
    expect(row).toBeTruthy();
    const none = await previousPasswords(
      k.f.kit.ctx,
      { mayOpenPasswords: false } as WriteAuthority,
      row as NonNullable<typeof row>,
    );
    expect(none).toBeUndefined();
    await k.abort(mgr, a1.id);
    k.f.kit.clock.advance(1000);
    const plain = await k.j<Started>(await k.start(mgr, p.pass.id, k.ntag(uid)));
    expect(plain.password ?? null).toBeNull();
    expect(plain.previousPasswords).toBeUndefined();
  });

  it('audits the opening with a count and no password', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const a1 = await attempt(mgr, p.pass.id, uid);
    const a2 = await attempt(mgr, p.pass.id, uid);
    const rows = await all<{ detail: string }>(
      k.db(),
      "SELECT detail FROM audit_log WHERE action = 'tag.password.opened' AND target_id = ?",
      [a2.id],
    );
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.detail ?? '{}')).toMatchObject({ count: 1 });
    const dump = JSON.stringify(await all(k.db(), 'SELECT detail FROM audit_log')).toLowerCase();
    for (const pw of [a1.password, a2.password]) {
      expect(dump).not.toContain((pw?.pwd ?? 'x').toLowerCase());
    }
  });
});

describe('the update trigger', () => {
  it('lets a closed row lose its envelope and refuses it on an open row', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const closed = await attempt(mgr, p.pass.id, uid);
    const open = await attempt(mgr, p.pass.id, uid, false);
    const clear = (id: string) =>
      run(
        k.db(),
        'UPDATE nfc_tag_writes SET kek_version = NULL, iv = NULL, wrapped_dek = NULL, ciphertext = NULL WHERE id = ?',
        [id],
      );
    await expect(clear(open.id)).rejects.toThrow('write_keys_fixed');
    await clear(closed.id);
    expect(await writeById(k.db(), k.f.kit.org.id, 'live', closed.id)).toMatchObject({
      password: null,
    });
  });
});

describe('the pure rules', () => {
  const row = (id: string, state: string, lockApplied: string | null = null) =>
    ({ id, state, lockApplied }) as never;
  it('splits at the latest completed password write and clears attempts beyond the cap', () => {
    const rows = ['a5', 'a4', 'a3', 'a2'].map((id) => row(id, 'aborted'));
    expect(sealsToClear(rows)).toEqual(['a3', 'a2']);
    const withLast = [...rows.slice(0, 2), row('w', 'completed', 'password'), row('a1', 'aborted')];
    expect(splitSeals(withLast).last).toMatchObject({ id: 'w' });
    expect(sealsToClear(withLast)).toEqual([]);
    const noLock = [row('n', 'completed', 'none'), row('w', 'completed', 'password')];
    expect(splitSeals(noLock)).toMatchObject({ last: { id: 'w' }, attempts: [{ id: 'n' }] });
  });
});
