import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { writeKit } from './tag-write-test-fixtures.ts';

let k: Awaited<ReturnType<typeof writeKit>>;
let mgr: Awaited<ReturnType<typeof k.staffed>>;
beforeAll(async () => {
  k = await writeKit();
  mgr = await k.staffed('manager');
});
const post = (jobId: string, body: unknown) =>
  k.f.kit.post(mgr.headers, `/tag-jobs/${jobId}/tags`, body);
const jobOf = (id: string) =>
  first<{ done_count: number; state: string }>(
    k.db(),
    'SELECT done_count, state FROM nfc_tag_jobs WHERE id = ?',
    [id],
  );

async function writeSpare(jobId: string, uid = k.uidOf()) {
  const r = await post(jobId, { idem: k.idem(), read: k.ntag(uid) });
  if (r.status !== 200) return r;
  const started = await k.j<{ id: string; payload: unknown }>(r);
  return k.complete(mgr, started.id, k.ntag(uid, { ndef: started.payload }));
}

describe('a spares job takes tags (§1.3)', () => {
  it('counts each tag once, keeps the job open until its target and refuses a tag twice', async () => {
    const jobId = await k.jobFor(mgr, '', 'none', 'pass', 'spares');
    const uid = k.uidOf();
    expect((await writeSpare(jobId, uid)).status).toBe(200);
    expect((await writeSpare(jobId)).status).toBe(200);
    expect(await jobOf(jobId)).toMatchObject({ done_count: 2, state: 'pending' });
    const again = await post(jobId, { idem: k.idem(), read: k.ntag(uid) });
    expect(again.status).toBe(409);
    expect((await k.j(again)).code).toBe('TAG_ALREADY_ASSIGNED');
    expect((await jobOf(jobId))?.done_count).toBe(2);
  });

  it('ends the job at its last item', async () => {
    const jobId = await k.jobFor(mgr, '', 'none', 'user', 'spares');
    for (let i = 0; i < 5; i++) expect((await writeSpare(jobId)).status).toBe(200);
    expect(await jobOf(jobId)).toMatchObject({ done_count: 5, state: 'done' });
  });

  it('refuses a tag that is bound to a pass', async () => {
    const p = await k.f.pass();
    const uid = k.uidOf();
    const wj = await k.jobFor(mgr, p.pass.id);
    expect((await writeSpare(wj, uid)).status).toBe(200);
    const sj = await k.jobFor(mgr, '', 'none', 'pass', 'spares');
    const r = await post(sj, { idem: k.idem(), read: k.ntag(uid) });
    expect(r.status).toBe(409);
    expect((await k.j(r)).code).toBe('TAG_ALREADY_ASSIGNED');
  });
});
