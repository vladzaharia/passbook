import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { kit } from './repo-scan-retention-proof-setup-test-fixtures.ts';
import { startRun } from './retention-audit.ts';
import { ANCHOR_PREFIX, anchorKey, readAnchor } from './retention-audit-anchor.ts';
import { verifiedCheckpoint } from './retention-audit-finish.ts';
import {
  auditFrom,
  ctx,
  errors,
  fresh,
  send,
  setupAudit,
  withoutTrigger,
} from './retention-audit-test-fixtures.ts';

const warns = vi.fn();

beforeAll(setupAudit);
beforeEach(() => {
  errors.mockClear();
  warns.mockClear();
  send.mockClear();
  // Each run is a later day, so the newest checkpoint is also the newest head.
  kit.clock.set(kit.clock.now() + 86_400_000);
});

const withWarns = () => {
  const c = ctx();
  return Object.assign(c, { log: { ...c.log, warn: warns } });
};

const anchorError = () =>
  errors.mock.calls.find(([event]) => event === 'scan.retention_anchor_broken')?.[1] as
    | { code: string; reason: string }
    | undefined;

const heads = async () =>
  (await kit.env.BUCKET.list({ prefix: ANCHOR_PREFIX })).objects.map((o) => o.key);

const newestIds = async (n: number) =>
  (
    await all<{ id: string }>(
      kit.env.DB,
      'SELECT id FROM scan_retention_checkpoints ORDER BY prior DESC LIMIT ?',
      [n],
    )
  ).map((r) => r.id);

const deleteCheckpoints = async (ids: string[]) => {
  for (const id of ids)
    await withoutTrigger(
      'scan_retention_checkpoints_no_delete',
      'DELETE FROM scan_retention_checkpoints WHERE id = ?',
      [id],
    );
};

/** Two clean runs, then the head is the newest checkpoint. */
const settle = async () => {
  const { after } = await fresh(1);
  await auditFrom(after);
  kit.clock.set(kit.clock.now() + 60_000);
  expect((await auditFrom(after)).ok).toBe(true);
  const head = await readAnchor(ctx());
  expect(head === null || head === 'invalid' ? null : head.id).toBe(
    (await verifiedCheckpoint(ctx()))?.row.id,
  );
  errors.mockClear();
  send.mockClear();
};

describe('the checkpoint head outside D1', () => {
  it('bootstraps at warn with no mail, then each checkpoint writes its head', async () => {
    const { after } = await fresh(1);
    await startRun(withWarns());
    expect(warns).toHaveBeenCalledWith(
      'scan.retention_anchor_bootstrap',
      expect.objectContaining({ code: 'SCAN_RETENTION_BOOTSTRAP', base: null }),
    );
    expect(send).not.toHaveBeenCalled();
    expect(await heads()).toEqual([]);
    expect((await auditFrom(after)).ok).toBe(true);
    const base = await verifiedCheckpoint(ctx());
    if (!base) throw new Error('no checkpoint');
    expect(await heads()).toEqual([anchorKey(base.row)]);
    warns.mockClear();
    await startRun(withWarns());
    expect(warns).not.toHaveBeenCalled();
    expect(anchorError()).toBeUndefined();
  });

  it('reports a deleted newest checkpoint', async () => {
    await settle();
    await deleteCheckpoints(await newestIds(1));
    await startRun(ctx());
    expect(anchorError()).toMatchObject({ code: 'SCAN_RETENTION_ANCHOR', reason: 'older' });
    expect(send).toHaveBeenCalled();
  });

  it('reports a rollback to an older checkpoint, once', async () => {
    await settle();
    await deleteCheckpoints(await newestIds(2));
    kit.clock.set(kit.clock.now() + 60_000);
    const { after } = await fresh(1);
    expect((await auditFrom(after)).ok).toBe(true);
    expect(anchorError()).toMatchObject({ reason: 'older' });
    errors.mockClear();
    kit.clock.set(kit.clock.now() + 60_000);
    await startRun(ctx());
    expect(anchorError()).toBeUndefined();
  });

  it('reports a head that fails its signature', async () => {
    await settle();
    const newest = await verifiedCheckpoint(ctx());
    if (!newest) throw new Error('no checkpoint');
    const forged = { ...newest.row, id: 'forged', at: newest.row.at + 1 };
    await kit.env.BUCKET.put(anchorKey(forged), JSON.stringify(forged));
    await startRun(ctx());
    expect(anchorError()).toMatchObject({ reason: 'invalid' });
  });

  it('reports checkpoints with no head, then re-puts the base', async () => {
    await settle();
    for (const key of await heads()) await kit.env.BUCKET.delete(key);
    await startRun(ctx());
    expect(anchorError()).toMatchObject({ reason: 'missing-head' });
    expect(send).toHaveBeenCalled();
    errors.mockClear();
    await startRun(ctx());
    expect(anchorError()).toBeUndefined();
  });

  it('reports a head far behind its base, then re-puts the base', async () => {
    await settle();
    kit.clock.set(kit.clock.now() + 3 * 86_400_000);
    const { after } = await fresh(1);
    expect((await auditFrom(after)).ok).toBe(true);
    const newest = await verifiedCheckpoint(ctx());
    if (!newest) throw new Error('no checkpoint');
    // The put of the newest head failed.
    await kit.env.BUCKET.delete(anchorKey(newest.row));
    errors.mockClear();
    await startRun(ctx());
    expect(anchorError()).toMatchObject({ reason: 'stale-head' });
    expect((await heads())[0]).toBe(anchorKey(newest.row));
  });

  it('reports wiped checkpoint tables', async () => {
    kit.clock.set(kit.clock.now() + 60_000);
    await settle();
    const ids = await all<{ id: string }>(kit.env.DB, 'SELECT id FROM scan_retention_checkpoints');
    await deleteCheckpoints(ids.map((r) => r.id));
    await startRun(ctx());
    expect(anchorError()).toMatchObject({ reason: 'missing' });
    expect(send).toHaveBeenCalled();
  });
});
