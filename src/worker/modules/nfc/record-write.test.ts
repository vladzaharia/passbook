import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { keysetFixture } from './keysets-test-fixtures.ts';
import { catalogFixture } from './record-catalog-test-fixtures.ts';
import { readyIssue } from './record-issue-test-fixtures.ts';
import { issueRecord } from './record-issuer.ts';
import { compactJob } from './record-write-test-fixtures.ts';
import { deniedRecordIds } from './repo-record-reservations.ts';
import { startJobTag } from './tag-job-start.ts';
import { writeJobAuthority } from './tag-jobs-authority.ts';
import { abortWrite } from './tag-writes.ts';

let f: Awaited<ReturnType<typeof keysetFixture>>;
beforeAll(async () => {
  f = await keysetFixture();
});
async function fixture() {
  const { issuer, signed } = catalogFixture(f);
  const data = await readyIssue(f, await issuer(), signed);
  const job = await compactJob(f, data);
  const active = () =>
    first(data.ctx.env.DB, 'SELECT issue_id FROM tag_record_activations WHERE issue_id=?', [
      job.record.id,
    ]);
  return { ...data, ...job, active };
}

describe('Test Basic programming', () => {
  it('charges abandoned standalone images before custody and never reissues without readback', async () => {
    const { issuer, signed } = catalogFixture(f);
    const i = await issuer();
    const a = await readyIssue(
      f,
      i,
      (who, _roster, digest, resource) => signed(who, false, digest, resource, 1),
      true,
    );
    await expect(issueRecord(a.ctx, a.admin, a.req, a.custody)).rejects.toThrow();
    const job = await compactJob(f, a);
    const held = await job.start();
    await abortWrite(
      a.ctx,
      await writeJobAuthority(a.ctx, job.actor, held.write.id),
      held.write.id,
      { reason: 'failed' },
    );
    expect(await deniedRecordIds(a.ctx.env.DB, a.req.scope, a.ctx.clock.now())).toEqual([
      job.record.id,
    ]);
    expect(
      await first(
        a.ctx.env.DB,
        'SELECT cap,catalog,product FROM tag_record_exposures WHERE issue_id=?',
        [job.record.id],
      ),
    ).toEqual({ cap: 1, catalog: 42, product: 1 });
    expect(
      await first(a.ctx.env.DB, 'SELECT issue_id FROM tag_record_activations WHERE issue_id=?', [
        job.record.id,
      ]),
    ).toBeNull();
    await expect(
      issueRecord(a.ctx, a.admin, { ...a.req, jobId: a.ctx.ids.id() }, a.custody),
    ).rejects.toThrow();
  });
  it('requires an explicit compact job and the assigned blank tag before revealing the image', async () => {
    const a = await fixture();
    expect(a.job.compact).toBe(true);
    await expect(
      startJobTag(a.ctx, a.actor, a.job.id, { idem: 'ordinary-start', read: a.read }),
    ).rejects.toThrow();
    await expect(a.start({ ...a.read, uid: '04aabbccddffff' })).rejects.toThrow();
    await expect(a.start({ ...a.read, locked: true })).rejects.toThrow();
    await expect(a.start({ ...a.read, incomplete: true })).rejects.toThrow();
    await expect(
      a.start({ ...a.read, ndef: { type: 'U', value: 'https://example.org' } }),
    ).rejects.toThrow();
    const held = await a.start();
    expect(held.write.record).toEqual(a.record);
    expect((await a.start()).write).toEqual(held.write);
    await expect(a.start(a.read, 'another-attempt')).rejects.toThrow();
    expect(await a.active()).toBeNull();
  });
  it('requires exact UID, link and bytes and activates once on the winning completion', async () => {
    const a = await fixture();
    const h = await a.start();
    await expect(h.finish({ ...h.readback, uid: '04aabbccddffff' })).rejects.toThrow();
    await expect(
      h.finish({
        ...h.readback,
        ndef: { type: 'U', value: 'https://passbook.mobile/t/abcdefghijklmnopqrstuv' },
      }),
    ).rejects.toThrow();
    await expect(
      h.finish({
        ...h.readback,
        record: { state: 'present', location: 'type2', bytes: 'A'.repeat(118) },
      }),
    ).rejects.toThrow();
    expect(await a.active()).toBeNull();
    const completed = await h.finish();
    expect(completed.state).toBe('completed');
    expect(await h.finish()).toEqual(completed);
    await expect(h.finish({ ...h.readback, uid: '04aabbccddffff' })).rejects.toThrow();
    expect(await a.active()).toEqual({ issue_id: a.record.id });
  });
  it('rejects a renewal during the first window and never activates a replaced assignment', async () => {
    const a = await fixture();
    const held = await a.start();
    await expect(issueRecord(a.ctx, a.admin, { ...a.req, step: 2 }, a.custody)).rejects.toThrow();
    const { DB: db } = a.ctx.env;
    await run(db, 'UPDATE carrier_assignments SET closed_at=? WHERE id=?', [
      a.ctx.clock.now(),
      a.req.subjects[0]?.assignmentId,
    ]);
    await expect(held.finish()).rejects.toThrow();
    expect(await a.active()).toBeNull();
    expect(await deniedRecordIds(db, a.req.scope, a.ctx.clock.now())).toEqual([a.record.id]);
  });

  it('prevents interrupted writes and revoked assignment from activating or starting again', async () => {
    const a = await fixture();
    const h = await a.start();
    await abortWrite(a.ctx, await writeJobAuthority(a.ctx, a.actor, h.write.id), h.write.id, {
      reason: 'cancelled',
    });
    await expect(h.finish()).rejects.toThrow();
    await expect(a.start(a.read, 'another-attempt')).rejects.toThrow();
    expect(await a.active()).toBeNull();
    const b = await fixture();
    const w = await b.start();
    await run(b.ctx.env.DB, 'UPDATE nfc_tags SET lost_at=?,lost_by=? WHERE id=?', [
      b.ctx.clock.now(),
      b.admin.userId,
      b.tag,
    ]);
    await expect(w.finish()).rejects.toThrow();
    expect(await b.active()).toBeNull();
  });
});
