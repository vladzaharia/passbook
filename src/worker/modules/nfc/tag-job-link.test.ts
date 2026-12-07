import { beforeAll, describe, expect, it } from 'vitest';
import { bump } from '../../platform/counters.ts';
import { first, run } from '../../platform/db.ts';
import { sunCounter, sunKeyset, sunTap } from '../scan/sun-test-fixtures.ts';
import { tagRef } from './tag-ref.ts';
import { writeKit } from './tag-write-test-fixtures.ts';

type Keyset = Awaited<ReturnType<typeof sunKeyset>>;
let k: Awaited<ReturnType<typeof writeKit>>;
let mgr: Awaited<ReturnType<typeof k.staffed>>;
let ks: Keyset;
let otherKs: Keyset;
let seq = 0;
const sunUid = () => `04${(0xc00000 + ++seq * 31).toString(16).padStart(6, '0')}e1f2a3`;

beforeAll(async () => {
  k = await writeKit();
  mgr = await k.staffed('manager');
  ks = await sunKeyset(k.f.kit, k.f.kit.org.id);
  otherKs = await sunKeyset(k.f.kit, k.f.other.id);
});

/** A prepared Secure spare: keyed and unbound, as a spares job leaves it. */
async function spare(keyset: Keyset, uid: string, ctr = 1) {
  const { ref, hint } = await tagRef(k.f.kit.env, keyset.orgId, 'live', uid);
  const tagId = k.f.kit.fx.ids.id();
  const now = k.f.kit.clock.now();
  await run(
    k.db(),
    `INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, hint, created_at) VALUES (?, ?, 'live', ?, 'sun', ?, ?)`,
    [tagId, keyset.orgId, ref, hint, now],
  );
  await run(
    k.db(),
    'INSERT INTO nfc_tag_sun (tag_id, keyset_id, key_version, ctr, ctr_at) VALUES (?, ?, 1, ?, ?)',
    [tagId, keyset.id, ctr, now],
  );
  return tagId;
}
const post = (jobId: string, read: unknown, idem = k.idem()) =>
  k.f.kit.post(mgr.headers, `/tag-jobs/${jobId}/tags`, { idem, read });
const jobRow = (id: string) =>
  first<{ done_count: number; state: string }>(
    k.db(),
    'SELECT done_count, state FROM nfc_tag_jobs WHERE id = ?',
    [id],
  );
const bindings = (tagId: string) =>
  first<{ n: number; pass_id: string }>(
    k.db(),
    'SELECT count(*) AS n, max(pass_id) AS pass_id FROM tag_bindings WHERE tag_id = ? AND ended_at IS NULL',
    [tagId],
  );

describe('a write job meets a prepared Secure spare (D10)', () => {
  it('binds it to the job’s pass and completes the item', async () => {
    const p = await k.f.pass();
    const uid = sunUid();
    const tagId = await spare(ks, uid);
    const jobId = await k.jobFor(mgr, p.pass.id);
    const r = await post(jobId, await sunTap(ks, uid, 5));
    expect(r.status, await r.clone().text()).toBe(200);
    expect(await k.j(r)).toMatchObject({ linked: true, tier: 'secure', scope: 'pass' });
    expect(await bindings(tagId)).toMatchObject({ n: 1, pass_id: p.pass.id });
    expect(await jobRow(jobId)).toMatchObject({ done_count: 1, state: 'done' });
    expect(await sunCounter(k.f.kit, tagId)).toBe(5);
    const audit = await first<{ n: number }>(
      k.db(),
      "SELECT count(*) AS n FROM audit_log WHERE action = 'tag.bind' AND target_id = ?",
      [tagId],
    );
    expect(audit?.n).toBe(1);
  });

  it('refuses a read that does not verify and changes nothing', async () => {
    const p = await k.f.pass();
    const uid = sunUid();
    const tagId = await spare(ks, uid);
    const jobId = await k.jobFor(mgr, p.pass.id);
    const good = await sunTap(ks, uid, 5);
    const bad = await sunTap(ks, uid, 5, { m: '0000000000000000' });
    const r = await post(jobId, bad);
    expect(r.status).toBe(409);
    expect((await k.j(r)).code).toBe('TAG_CHECK_FAILED');
    expect((await bindings(tagId))?.n).toBe(0);
    expect(await jobRow(jobId)).toMatchObject({ done_count: 0 });
    expect((await post(jobId, good)).status).toBe(200);
  });

  it('refuses a replayed counter', async () => {
    const p = await k.f.pass();
    const uid = sunUid();
    const tagId = await spare(ks, uid, 9);
    const jobId = await k.jobFor(mgr, p.pass.id);
    const r = await post(jobId, await sunTap(ks, uid, 9));
    expect(r.status).toBe(409);
    expect((await k.j(r)).code).toBe('TAG_CHECK_FAILED');
    expect((await bindings(tagId))?.n).toBe(0);
  });

  it('refuses a spare bound elsewhere with TAG_ALREADY_ASSIGNED', async () => {
    const p = await k.f.pass();
    const q = await k.f.pass();
    const uid = sunUid();
    const tagId = await spare(ks, uid);
    const first1 = await post(await k.jobFor(mgr, q.pass.id), await sunTap(ks, uid, 3));
    expect(first1.status).toBe(200);
    const jobId = await k.jobFor(mgr, p.pass.id);
    const r = await post(jobId, await sunTap(ks, uid, 4));
    expect(r.status).toBe(409);
    expect((await k.j(r)).code).toBe('TAG_ALREADY_ASSIGNED');
    expect((await bindings(tagId))?.pass_id).toBe(q.pass.id);
    expect(await jobRow(jobId)).toMatchObject({ done_count: 0 });
  });

  it('does not find another org’s spare: 404', async () => {
    const p = await k.f.pass();
    const uid = sunUid();
    const tagId = await spare(otherKs, uid);
    const jobId = await k.jobFor(mgr, p.pass.id);
    const r = await post(jobId, await sunTap(ks, uid, 3));
    expect(r.status).toBe(404);
    expect((await k.j(r)).code).toBe('TAG_NOT_FOUND');
    expect((await bindings(tagId))?.n).toBe(0);
    const under = await post(jobId, await sunTap(otherKs, uid, 3));
    expect(under.status).toBe(409);
    expect((await k.j(under)).code).toBe('TAG_CHECK_FAILED');
  });

  it('binds under a key creator and under a person creator', async () => {
    const p = await k.f.pass();
    const uid = sunUid();
    const tagId = await spare(ks, uid);
    const byKey = await post(await k.jobFor(mgr, p.pass.id), await sunTap(ks, uid, 2));
    expect(byKey.status).toBe(200);
    const who = (id: string) =>
      first<{ actor_type: string }>(
        k.db(),
        "SELECT actor_type FROM audit_log WHERE action = 'tag.bind' AND target_id = ?",
        [id],
      );
    expect((await who(tagId))?.actor_type).toBe('api_key');
    const uid2 = sunUid();
    const tag2 = await spare(ks, uid2);
    const byPerson = await post(
      await k.personJob(mgr, p.pass.id, 'manager'),
      await sunTap(ks, uid2, 2),
    );
    expect(byPerson.status, await byPerson.clone().text()).toBe(200);
    expect((await who(tag2))?.actor_type).toBe('user');
  });

  it('a person job on a device set to assign never is refused and binds nothing', async () => {
    const dev = await k.staffed('manager');
    const p = await k.f.pass();
    const uid = sunUid();
    const tagId = await spare(ks, uid);
    const jobId = await k.personJob(dev, p.pass.id, 'pass_operator');
    await run(
      k.db(),
      'UPDATE scanners SET settings = json_set(settings, \'$.tags\', json(\'{"assign":"never"}\')) WHERE id = ?',
      [dev.id],
    );
    const r = await k.f.kit.post(dev.headers, `/tag-jobs/${jobId}/tags`, {
      idem: k.idem(),
      read: await sunTap(ks, uid, 2),
    });
    expect(r.status, await r.clone().text()).toBe(403);
    expect((await k.j(r)).code).toBe('TAG_ASSIGN_FORBIDDEN');
    expect((await bindings(tagId))?.n).toBe(0);
    expect(await jobRow(jobId)).toMatchObject({ done_count: 0 });
  });

  it('counts a SUN bind against the enrollment bind cap', async () => {
    const dev = await k.staffed('manager');
    const p = await k.f.pass();
    const uid = sunUid();
    const tagId = await spare(ks, uid);
    const now = k.f.kit.clock.now();
    await bump(k.db(), `scan:tag:bind:${dev.id}`, now - (now % 3_600_000), 60);
    const jobId = await k.jobFor(dev, p.pass.id);
    const r = await k.f.kit.post(dev.headers, `/tag-jobs/${jobId}/tags`, {
      idem: k.idem(),
      read: await sunTap(ks, uid, 2),
    });
    expect(r.status).toBe(429);
    expect((await bindings(tagId))?.n).toBe(0);
  });

  it('refuses a TrueTag in a spares job', async () => {
    const dev = await k.staffed('manager');
    const p = await k.f.pass();
    const uid = sunUid();
    const tagId = await spare(ks, uid);
    const jobId = await k.jobFor(dev, p.pass.id, 'none', 'pass', 'spares');
    const r = await k.f.kit.post(dev.headers, `/tag-jobs/${jobId}/tags`, {
      idem: k.idem(),
      read: await sunTap(ks, uid, 2),
    });
    expect(r.status).toBe(409);
    expect((await k.j(r)).code).toBe('TAG_JOB_MISMATCH');
    expect((await bindings(tagId))?.n).toBe(0);
    expect(await jobRow(jobId)).toMatchObject({ done_count: 0 });
  });

  it('refuses a link while a blank tag holds the job: one tag per pass', async () => {
    const dev = await k.staffed('manager');
    const p = await k.f.pass();
    const uid = sunUid();
    const tagId = await spare(ks, uid);
    const jobId = await k.jobFor(dev, p.pass.id);
    const started = await k.f.kit.post(dev.headers, `/tag-jobs/${jobId}/tags`, {
      idem: k.idem(),
      read: k.ntag(),
    });
    expect(started.status, await started.clone().text()).toBe(200);
    const r = await k.f.kit.post(dev.headers, `/tag-jobs/${jobId}/tags`, {
      idem: k.idem(),
      read: await sunTap(ks, uid, 2),
    });
    expect(r.status).toBe(409);
    expect((await k.j(r)).code).toBe('TAG_WRITE_BUSY');
    expect((await bindings(tagId))?.n).toBe(0);
    expect(await jobRow(jobId)).toMatchObject({ done_count: 0, state: 'pending' });
  });

  it('answers TAG_JOB_ENDED for a link to an ended job', async () => {
    const dev = await k.staffed('manager');
    const p = await k.f.pass();
    const uid = sunUid();
    const tagId = await spare(ks, uid);
    const jobId = await k.jobFor(dev, p.pass.id);
    await run(
      k.db(),
      "UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'system' WHERE id = ?",
      [k.f.kit.clock.now(), jobId],
    );
    const r = await k.f.kit.post(dev.headers, `/tag-jobs/${jobId}/tags`, {
      idem: k.idem(),
      read: await sunTap(ks, uid, 2),
    });
    expect((await k.j(r)).code).toBe('TAG_JOB_ENDED');
    expect((await bindings(tagId))?.n).toBe(0);
  });
});
