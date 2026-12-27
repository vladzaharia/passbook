import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { keysetFixture } from './keysets-test-fixtures.ts';
import { approvedSnapshot } from './record-catalog.ts';
import { catalogFixture } from './record-catalog-test-fixtures.ts';
import { issuerAdmin, readyIssue } from './record-issue-test-fixtures.ts';
import { compactJob } from './record-write-test-fixtures.ts';

async function expired() {
  const f = await keysetFixture();
  const { issuer, signed, renew } = catalogFixture(f);
  const i = await issuer();
  const a = await readyIssue(f, i, (org, roster, digest, resource) =>
    signed(org, roster, digest, resource, undefined, 7_200_000),
  );
  const prior = await approvedSnapshot(a.ctx, i.scope);
  const original = await compactJob(f, a);
  const initial = await original.start();
  await initial.finish();
  f.kit.clock.advance(3_600_000);
  const proposal = await renew(i, prior);
  const headers = async () =>
    (await f.member(i.scope.orgId, ['org_admin'], f.kit.clock.now())).headers;
  const stage = await i.post('', proposal, await headers());
  expect(stage.status, await stage.clone().text()).toBe(200);
  const { id, digest } = await stage.json<{ id: string; digest: string }>();
  const approve = await i.post(`/${id}/approve`, { orgId: i.scope.orgId, digest }, await headers());
  expect(approve.status, await approve.clone().text()).toBe(200);
  const admin = await issuerAdmin(f, i.scope.orgId, i.admin.user.id);
  const next = await compactJob(f, { ...a, admin, req: { ...a.req, jobId: a.ctx.ids.id() } });
  const status = (issueId: string) =>
    first(a.ctx.env.DB, 'SELECT ended_at FROM tag_record_activations WHERE issue_id=?', [issueId]);
  return { a, original, initial, next, status };
}

describe('compact Basic renewal', () => {
  it('requires the exact expired predecessor on the same carrier and retires it on verified readback', async () => {
    const { a, original, initial, next, status } = await expired();
    const old = initial.readback;
    const record = old.record;
    if (record?.state !== 'present') throw new Error('Missing first image');
    await expect(next.start()).rejects.toThrow();
    await expect(
      next.start({
        ...old,
        ndef: { type: 'U', value: 'https://passbook.mobile/t/abcdefghijklmnopqrstuv' },
      }),
    ).rejects.toThrow();
    await expect(
      next.start({ ...old, record: { ...record, bytes: next.record.bytes } }),
    ).rejects.toThrow();
    const held = await next.start(old);
    expect(held.write.payload).not.toEqual(initial.write.payload);
    expect(held.write.record).toEqual(next.record);
    expect(await status(original.record.id)).toEqual({ ended_at: null });
    await expect(held.finish(old)).rejects.toThrow();
    expect(await status(next.record.id)).toBeNull();
    const done = await held.finish();
    expect(done.state).toBe('completed');
    expect(await held.finish()).toEqual(done);
    expect(await status(original.record.id)).toEqual({ ended_at: a.ctx.clock.now() });
    expect(await status(next.record.id)).toEqual({ ended_at: null });
    await expect(initial.finish()).rejects.toThrow();
  });

  it('keeps an intervening link change from publishing a replacement', async () => {
    const { a, original, initial, next, status } = await expired();
    const held = await next.start(initial.readback);
    await run(a.ctx.env.DB, 'UPDATE nfc_tags SET ref_hash=? WHERE id=?', ['a'.repeat(64), a.tag]);
    await expect(held.finish()).rejects.toThrow();
    expect(await status(original.record.id)).toEqual({ ended_at: null });
    expect(await status(next.record.id)).toBeNull();
  });
});
