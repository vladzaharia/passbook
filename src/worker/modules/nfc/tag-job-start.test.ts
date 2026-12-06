import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { writeKit } from './tag-write-test-fixtures.ts';
import { WRITE_HOLD_MS } from './tag-writes.ts';

let k: Awaited<ReturnType<typeof writeKit>>;
let mgr: Awaited<ReturnType<typeof k.staffed>>;
beforeAll(async () => {
  k = await writeKit();
  mgr = await k.staffed('manager');
});
const post = (jobId: string, body: unknown) =>
  k.f.kit.post(mgr.headers, `/tag-jobs/${jobId}/tags`, body);
const end = (jobId: string) =>
  run(
    k.db(),
    "UPDATE nfc_tag_jobs SET state = 'cancelled', ended_at = ?, ended_by = 'creator' WHERE id = ?",
    [k.f.kit.clock.now(), jobId],
  );

describe('POST /scan/tag-jobs/{id}/tags', () => {
  it('takes the read and the start key only: the job holds the rest (D4)', async () => {
    const p = await k.f.pass();
    const q = await k.f.pass();
    const jobId = await k.jobFor(mgr, p.pass.id);
    const base = { idem: k.idem(), read: k.ntag() };
    for (const extra of [
      { bind: { passId: p.pass.id, scope: 'pass' } },
      { passId: q.pass.id },
      { lock: 'permanent' },
      { lock: 'none' },
      { typeId: 'x' },
      { count: 2 },
    ]) {
      const r = await post(jobId, { ...base, ...extra });
      expect(r.status, JSON.stringify(extra)).toBe(422);
    }
    expect((await post(jobId, base)).status).toBe(200);
  });

  it('writes under the job’s pass and lock', async () => {
    const p = await k.f.pass();
    const jobId = await k.jobFor(mgr, p.pass.id, 'password');
    const started = await k.j(await post(jobId, { idem: k.idem(), read: k.ntag() }));
    expect(started).toMatchObject({ tier: 'basic', lock: 'password' });
  });

  it('answers the same 404 for an unknown job and 409 for an ended one', async () => {
    const p = await k.f.pass();
    const jobId = await k.jobFor(mgr, p.pass.id);
    const unknown = await post('01900000-0000-7000-8000-000000000000', {
      idem: k.idem(),
      read: k.ntag(),
    });
    expect(unknown.status).toBe(404);
    await end(jobId);
    const gone = await post(jobId, { idem: k.idem(), read: k.ntag() });
    expect(gone.status).toBe(409);
    expect((await k.j(gone)).code).toBe('TAG_JOB_ENDED');
  });

  it('is the device’s own job only', async () => {
    const p = await k.f.pass();
    const other = await k.staffed('manager');
    const jobId = await k.jobFor(other, p.pass.id);
    expect((await post(jobId, { idem: k.idem(), read: k.ntag() })).status).toBe(404);
  });

  it('refuses a spares job with a stable answer until it has its own step', async () => {
    const s = await k.staffed('manager');
    const jobId = await k.jobFor(s, '', 'none', 'pass', 'spares');
    const r = await k.f.kit.post(s.headers, `/tag-jobs/${jobId}/tags`, {
      idem: k.idem(),
      read: k.ntag(),
    });
    expect(r.status).toBe(409);
    expect((await k.j(r)).code).toBe('TAG_JOB_MISMATCH');
  });
});

describe('the end of a job against a started write (L8)', () => {
  it('lets complete and abort finish a hold the job ended under, until the hold expires', async () => {
    const p = await k.f.pass();
    const jobId = await k.jobFor(mgr, p.pass.id);
    const uid = k.uidOf();
    const a = await k.j(await post(jobId, { idem: k.idem(), read: k.ntag(uid) }));
    const u2 = k.uidOf();
    const b = await k.j(await post(jobId, { idem: k.idem(), read: k.ntag(u2) }));
    await end(jobId);
    const done = await k.complete(mgr, a.id, k.ntag(uid, { ndef: a.payload }));
    expect(done.status, await done.clone().text()).toBe(200);
    expect(await k.j(await k.abort(mgr, b.id))).toMatchObject({ state: 'aborted' });
    const u3 = k.uidOf();
    const p2 = await k.f.pass();
    const j2 = await k.jobFor(mgr, p2.pass.id);
    const c = await k.j(await post(j2, { idem: k.idem(), read: k.ntag(u3) }));
    await end(j2);
    k.f.kit.clock.advance(WRITE_HOLD_MS + 1000);
    const late = await k.complete(mgr, c.id, k.ntag(u3, { ndef: c.payload }));
    expect(late.status).toBe(409);
    expect((await k.j(late)).code).toBe('TAG_WRITE_EXPIRED');
  });
});

describe('the removed routes', () => {
  it('has no POST /scan/tags/writes', async () => {
    // No body: a POST with one to an unknown path under the scan guard reaches the platform's body cap first.
    const r = await k.f.kit.post(mgr.headers, '/tags/writes', undefined);
    expect(r.status).toBe(404);
  });
});
