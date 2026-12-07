import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { tagRef } from './tag-ref.ts';
import { writeKit } from './tag-write-test-fixtures.ts';

/** CW-S2c review findings M1, L1 to L4. */
let k: Awaited<ReturnType<typeof writeKit>>;
let mgr: Awaited<ReturnType<typeof k.staffed>>;
beforeAll(async () => {
  k = await writeKit();
  mgr = await k.staffed('manager');
});
type Started = {
  id: string;
  code?: string;
  refusal?: string | null;
  payload: object;
  previousPasswords?: unknown[];
};
const post = (jobId: string, uid: string) =>
  k.f.kit.post(mgr.headers, `/tag-jobs/${jobId}/tags`, { idem: k.idem(), read: k.ntag(uid) });
const jobOf = (id: string) =>
  first<{ done_count: number; state: string; error_code: string | null }>(
    k.db(),
    'SELECT done_count, state, error_code FROM nfc_tag_jobs WHERE id = ?',
    [id],
  );
const refOf = async (uid: string) =>
  (await tagRef(k.f.kit.env, k.f.kit.org.id, 'live', uid.toLowerCase())).ref;

describe('M1: a refused bind ends a write job failed', () => {
  it('keeps the tag as a spare, with the refusal as the job error and no count', async () => {
    const p = await k.f.pass();
    const jobId = await k.jobFor(mgr, p.pass.id);
    const uid = k.uidOf();
    const started = await k.j<Started>(await post(jobId, uid));
    await run(k.db(), 'UPDATE passes SET deleted_at = ? WHERE id = ?', [
      k.f.kit.clock.now(),
      p.pass.id,
    ]);
    const done = await k.complete(mgr, started.id, k.ntag(uid, { ndef: started.payload }));
    expect(done.status).toBe(200);
    const refusal = (await k.j<Started>(done)).refusal;
    expect(refusal).toBeTruthy();
    expect(await jobOf(jobId)).toEqual({ done_count: 0, state: 'failed', error_code: refusal });
  });
});

describe('spares', () => {
  it('L2: a known Secure tag is refused at start, before any hold', async () => {
    const jobId = await k.jobFor(mgr, '', 'none', 'pass', 'spares');
    const uid = k.uidOf();
    const ref = await refOf(uid);
    await run(
      k.db(),
      "INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, hint, created_at) VALUES (?, ?, 'live', ?, 'sun', ?, 1)",
      [k.f.kit.fx.ids.id(), k.f.kit.org.id, ref, ref.slice(0, 4).toUpperCase()],
    );
    const r = await post(jobId, uid);
    expect(r.status).toBe(409);
    expect((await k.j(r)).code).toBe('TAG_SECURE_NEEDS_TAP');
    const holds = await first<{ n: number }>(
      k.db(),
      'SELECT COUNT(*) AS n FROM nfc_tag_writes WHERE job_id = ?',
      [jobId],
    );
    expect(holds?.n).toBe(0);
  });

  it('L1: a tag bound between start and complete is refused at the commit', async () => {
    const p = await k.f.pass();
    const jobId = await k.jobFor(mgr, '', 'none', 'pass', 'spares');
    const uid = k.uidOf();
    const started = await k.j<Started>(await post(jobId, uid));
    const ref = await refOf(uid);
    const tagId = k.f.kit.fx.ids.id();
    await run(
      k.db(),
      "INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, hint, created_at) VALUES (?, ?, 'live', ?, 'uid', ?, 1)",
      [tagId, k.f.kit.org.id, ref, ref.slice(0, 4).toUpperCase()],
    );
    await run(
      k.db(),
      `INSERT INTO tag_bindings (id, tag_id, scope, pass_id, source, bound_at, bound_by_type, bound_by, holder_generation)
       SELECT ?, ?, 'pass', id, 'admin', 1, 'user', 'admin-1', credential_generation FROM passes WHERE id = ?`,
      [k.f.kit.fx.ids.id(), tagId, p.pass.id],
    );
    const r = await k.complete(mgr, started.id, k.ntag(uid, { ndef: started.payload }));
    expect(r.status).toBe(409);
    expect((await k.j(r)).code).toBe('TAG_ALREADY_ASSIGNED');
    expect((await jobOf(jobId))?.done_count).toBe(0);
  });

  it('L3: tags this job completed no longer count against the foreign-open cap', async () => {
    const uids = [k.uidOf(), k.uidOf(), k.uidOf(), k.uidOf()];
    const seal = await k.jobFor(mgr, '', 'password', 'pass', 'spares');
    for (const uid of uids) {
      const s = await k.j<Started>(await post(seal, uid));
      expect((await k.abort(mgr, s.id)).status).toBe(200);
    }
    const job = await k.personJob(mgr, '', 'manager', 'spares');
    for (const uid of uids.slice(0, 3)) {
      const s = await k.j<Started>(await post(job, uid));
      expect(s.previousPasswords).toHaveLength(1);
      const done = await k.complete(mgr, s.id, k.ntag(uid, { ndef: s.payload }), 'password');
      expect(done.status).toBe(200);
    }
    expect((await jobOf(job))?.done_count).toBe(3);
    const r = await post(job, uids[3] as string);
    expect(r.status).toBe(200);
    expect((await k.j<Started>(r)).previousPasswords).toHaveLength(1);
  });
});

describe('L4: a write job has one open hold', () => {
  it('refuses a second tag while the first is held', async () => {
    const p = await k.f.pass();
    const jobId = await k.jobFor(mgr, p.pass.id);
    const first1 = await k.j<Started>(await post(jobId, k.uidOf()));
    const second = await post(jobId, k.uidOf());
    expect(second.status).toBe(409);
    expect((await k.j(second)).code).toBe('TAG_WRITE_BUSY');
    expect((await k.abort(mgr, first1.id)).status).toBe(200);
    expect((await post(jobId, k.uidOf())).status).toBe(200);
  });
});
