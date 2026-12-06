import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { writeKit } from './tag-write-test-fixtures.ts';

/** §4.1 row by row: what a start serves as `previousPasswords` follows the job and its creator. */
let k: Awaited<ReturnType<typeof writeKit>>;
let mgr: Awaited<ReturnType<typeof k.staffed>>;
let desk: Awaited<ReturnType<typeof k.staffed>>;
beforeAll(async () => {
  k = await writeKit();
  mgr = await k.staffed('manager');
  desk = await k.staffed('desk');
});

type Started = { id: string; password: { pwd: string; pack: string } | null; payload: object } & {
  previousPasswords?: { pwd: string; pack: string }[];
};
type Scanner = Awaited<ReturnType<typeof k.staffed>>;

/** A write job on `s` for `passId` made by a person holding `role` (the creator's rights, not the device staff's). */
async function personJob(s: Scanner, passId: string, role: 'manager' | 'pass_operator') {
  const live = await first<{ id: string }>(
    k.db(),
    "SELECT id FROM nfc_tag_jobs WHERE scanner_id = ? AND state IN ('pending', 'active')",
    [s.id],
  );
  const now = k.f.kit.clock.now();
  if (live)
    await run(
      k.db(),
      "UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'system' WHERE id = ?",
      [now, live.id],
    );
  const { fx, org } = k.f.kit;
  const userId = fx.ids.id();
  await run(k.db(), 'INSERT INTO users (id, primary_email, created_at) VALUES (?, ?, ?)', [
    userId,
    `${userId}@example.com`,
    now,
  ]);
  const inv = fx.ids.id();
  const roles = JSON.stringify([role]);
  await run(
    k.db(),
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [inv, org.id, `${userId}@example.com`, roles, fx.ids.token(), now, now + 3_600_000, now],
  );
  const membershipId = fx.ids.id();
  await run(
    k.db(),
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [membershipId, org.id, userId, inv, roles, now],
  );
  const o = await first<{ access_revision: number }>(
    k.db(),
    'SELECT access_revision FROM orgs WHERE id = ?',
    [org.id],
  );
  const u = await first<{ access_revision: number }>(
    k.db(),
    'SELECT access_revision FROM users WHERE id = ?',
    [userId],
  );
  const id = fx.ids.id();
  await run(
    k.db(),
    `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id,
       created_by_name, creator_epoch, pass_id, binding, lock, target_count, created_at)
     VALUES (?, ?, 'live', 'write', 'pending', ?, 'user', ?, 'Sam', ?, ?, 'pass', 'password', 1, ?)`,
    [
      id,
      org.id,
      s.id,
      userId,
      JSON.stringify({
        kind: 'session',
        membershipId,
        userId,
        roles: [role],
        admin: false,
        orgAccessRevision: o?.access_revision ?? 1,
        userAccessRevision: u?.access_revision ?? 0,
      }),
      passId,
      now,
    ],
  );
  return id;
}

const go = (s: Scanner, jobId: string, uid: string, idem = k.idem()) =>
  k.f.kit.post(s.headers, `/tag-jobs/${jobId}/tags`, { idem, read: k.ntag(uid) });

async function begin(s: Scanner, jobId: string, uid: string, idem?: string) {
  k.f.kit.clock.advance(1000);
  const res = await go(s, jobId, uid, idem);
  return { res, body: await k.j<Started>(res) };
}

/** A password attempt by a key job (a foreign seal for anyone else), left aborted. */
async function keySeal(passId: string, uid: string, complete = false): Promise<Started> {
  const { res, body } = await begin(mgr, await k.jobFor(mgr, passId, 'password'), uid);
  expect(res.status, JSON.stringify(body)).toBe(200);
  if (complete)
    expect(
      (await k.complete(mgr, body.id, k.ntag(uid, { ndef: body.payload }), 'password')).status,
    ).toBe(200);
  else expect((await k.abort(mgr, body.id)).status).toBe(200);
  return body;
}

const sourceOf = async (holdId: string) => {
  const r = await first<{ detail: string }>(
    k.db(),
    "SELECT detail FROM audit_log WHERE action = 'tag.password.opened' AND target_id = ?",
    [holdId],
  );
  return r ? (JSON.parse(r.detail) as { source: string; jobId?: string }) : null;
};

describe('own seals', () => {
  it('serves its own earlier attempt to a passes:operate creator, always', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const job = await personJob(mgr, p.pass.id, 'pass_operator');
    const a1 = await begin(mgr, job, uid);
    expect(a1.res.status).toBe(200);
    expect(a1.body.previousPasswords).toBeUndefined();
    expect((await k.abort(mgr, a1.body.id)).status).toBe(200);
    const a2 = await begin(mgr, job, uid);
    expect(a2.body.previousPasswords).toEqual([a1.body.password]);
    expect(await sourceOf(a2.body.id)).toMatchObject({ source: 'own', jobId: job });
  });
});

describe('foreign seals', () => {
  it('are refused to a key creator, even on a Manager device', async () => {
    const p = await k.f.pass();
    const q = await k.f.pass();
    const uid = k.uidOf();
    await keySeal(p.pass.id, uid);
    const { res, body } = await begin(mgr, await k.jobFor(mgr, q.pass.id, 'password'), uid);
    expect(res.status).toBe(409);
    expect(body.code).toBe('TAG_PASSWORD_LOCKED');
  });

  it('are refused to a passes:operate person, who may not open them', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    await keySeal(p.pass.id, uid);
    const { res, body } = await begin(mgr, await personJob(mgr, p.pass.id, 'pass_operator'), uid);
    expect(res.status).toBe(409);
    expect(body.code).toBe('TAG_PASSWORD_LOCKED');
  });

  it('are served to a scanning:manage creator on an unbound tag, whoever is signed in', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const seal = await keySeal(p.pass.id, uid);
    const viaDesk = await begin(desk, await personJob(desk, p.pass.id, 'manager'), uid);
    expect(viaDesk.body.previousPasswords).toEqual([seal.password]);
    expect(await sourceOf(viaDesk.body.id)).toMatchObject({ source: 'retained' });
  });

  it('are served for a tag bound to the job pass and not for one bound to another pass', async () => {
    const p = await k.f.pass();
    const other = await k.f.pass();
    const uid = k.uidOf();
    const seal = await keySeal(p.pass.id, uid, true);
    const same = await begin(mgr, await personJob(mgr, p.pass.id, 'manager'), uid);
    expect(same.res.status, JSON.stringify(same.body)).toBe(200);
    expect(same.body.previousPasswords).toEqual([seal.password]);
    expect((await k.abort(mgr, same.body.id)).status).toBe(200);
    const foreign = await begin(mgr, await personJob(mgr, other.pass.id, 'manager'), uid);
    expect(foreign.body.previousPasswords).toBeUndefined();
  });

  it('let one of two parallel starts through a cap of 1 (N1)', async () => {
    const p = await k.f.pass();
    const [u1, u2] = [k.uidOf(), k.uidOf()];
    await keySeal(p.pass.id, u1);
    await keySeal(p.pass.id, u2);
    const job = await personJob(mgr, p.pass.id, 'manager');
    const both = await Promise.all([begin(mgr, job, u1), begin(mgr, job, u2)]);
    expect(both.map((r) => r.res.status).sort()).toEqual([200, 409]);
    const opened = await all<{ n: number }>(
      k.db(),
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'tag.password.opened' AND json_extract(detail, '$.source') = 'retained' AND target_id IN (SELECT id FROM nfc_tag_writes WHERE job_id = ?)",
      [job],
    );
    expect(opened[0]?.n).toBe(1);
  });

  it('stop at the job cap with TAG_PASSWORD_LOCKED, and the same tag again is not counted twice', async () => {
    const p = await k.f.pass();
    const [u1, u2] = [k.uidOf(), k.uidOf()];
    await keySeal(p.pass.id, u1);
    await keySeal(p.pass.id, u2);
    const job = await personJob(mgr, p.pass.id, 'manager');
    const first1 = await begin(mgr, job, u1);
    expect(first1.body.previousPasswords).toHaveLength(1);
    expect((await k.abort(mgr, first1.body.id)).status).toBe(200);
    const again = await begin(mgr, job, u1);
    expect(again.body.previousPasswords?.length).toBeGreaterThan(0);
    expect((await k.abort(mgr, again.body.id)).status).toBe(200);
    const capped = await begin(mgr, job, u2);
    expect(capped.res.status).toBe(409);
    expect(capped.body).toMatchObject({ code: 'TAG_PASSWORD_LOCKED' });
    const held = await all<{ state: string }>(
      k.db(),
      'SELECT state FROM nfc_tag_writes WHERE job_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
      [job],
    );
    expect(held[0]?.state).toBe('aborted');
  });
});

describe('a replay', () => {
  it('serves no candidates and keeps the same hold', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const seal = await keySeal(p.pass.id, uid);
    const job = await personJob(mgr, p.pass.id, 'manager');
    const idem = k.idem();
    const start = await begin(mgr, job, uid, idem);
    expect(start.body.previousPasswords).toEqual([seal.password]);
    const replay = await begin(mgr, job, uid, idem);
    expect(replay.res.status).toBe(200);
    expect(replay.body.id).toBe(start.body.id);
    expect(replay.body.previousPasswords).toBeUndefined();
    expect(replay.body.password).toEqual(start.body.password);
  });
});
