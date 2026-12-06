import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { kit } from './repo-scan-retention-proof-setup-test-fixtures.ts';
import { startRun } from './retention-audit.ts';
import {
  ANCHOR_INVALID_MAX,
  ANCHOR_PAGE,
  ANCHOR_PAGES,
  ANCHOR_PREFIX,
  anchorKey,
  readAnchor,
} from './retention-audit-anchor.ts';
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

const invalidKeys = () =>
  errors.mock.calls
    .filter(([event]) => event === 'scan.retention_anchor_invalid_key')
    .map(([, data]) => (data as { key: string }).key);

/** Puts a head-shaped key that lists before the newest head, holding `body` of a forged newer checkpoint. */
const plantBefore = async (body: (row: object) => string) => {
  const newest = await verifiedCheckpoint(ctx());
  if (!newest) throw new Error('no checkpoint');
  const forged = { ...newest.row, id: crypto.randomUUID(), at: newest.row.at + 1 };
  await kit.env.BUCKET.put(anchorKey(forged), body(forged));
  return anchorKey(forged);
};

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
  const { head } = await readAnchor(ctx());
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

  it('ignores keys of another shape, even ones that sort first', async () => {
    await settle();
    await kit.env.BUCKET.put(`${ANCHOR_PREFIX}!.json`, '{}');
    await kit.env.BUCKET.put(`${ANCHOR_PREFIX}/x.json`, '{}');
    await kit.env.BUCKET.put(`${ANCHOR_PREFIX}0-x.json`, '{}');
    await startRun(ctx());
    expect(anchorError()).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the real head behind a forged head that sorts first, and mails that key once', async () => {
    await settle();
    const key = await plantBefore((row) => JSON.stringify(row));
    await startRun(ctx());
    expect(anchorError()).toBeUndefined();
    expect(invalidKeys()).toEqual([key]);
    expect(send).toHaveBeenCalledTimes(1);
    errors.mockClear();
    send.mockClear();
    await startRun(ctx());
    expect(invalidKeys()).toEqual([key]);
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the real head behind an unparseable head that sorts first', async () => {
    await settle();
    const key = await plantBefore(() => 'not json');
    await startRun(ctx());
    expect(anchorError()).toBeUndefined();
    expect(invalidKeys()).toEqual([key]);
  });

  it('reports a rollback with a forged head beside the real one', async () => {
    await settle();
    await plantBefore((row) => JSON.stringify(row));
    await deleteCheckpoints(await newestIds(2));
    kit.clock.set(kit.clock.now() + 60_000);
    const { after } = await fresh(1);
    expect((await auditFrom(after)).ok).toBe(true);
    expect(anchorError()).toMatchObject({ reason: 'older' });
  });

  it('goes on without the anchor when the bucket cannot be read', async () => {
    await settle();
    const c = ctx();
    const fail = async () => {
      throw new Error('r2 down');
    };
    const env = { ...c.env, BUCKET: { ...c.env.BUCKET, list: fail } };
    await startRun(Object.assign(c, { env }) as typeof c);
    expect(errors).toHaveBeenCalledWith(
      'scan.retention_anchor_read_failed',
      expect.objectContaining({ code: 'SCAN_RETENTION_ANCHOR_READ_FAILED' }),
    );
    expect(anchorError()).toBeUndefined();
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

  it('finds the real head behind as many forged heads as it examines, and mails once', async () => {
    await settle();
    for (let i = 0; i < ANCHOR_INVALID_MAX; i++) await plantBefore((row) => JSON.stringify(row));
    await startRun(ctx());
    expect(anchorError()).toBeUndefined();
    expect(invalidKeys()).toHaveLength(ANCHOR_INVALID_MAX);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reports invalid past that bound, without fetching more heads', async () => {
    await settle();
    for (let i = 0; i <= ANCHOR_INVALID_MAX; i++) await plantBefore((row) => JSON.stringify(row));
    const c = ctx();
    const bucket = kit.env.BUCKET;
    let gets = 0;
    const counted = {
      list: (o: R2ListOptions) => bucket.list(o),
      get: (k: string) => {
        gets++;
        return bucket.get(k);
      },
    };
    const read = await readAnchor(
      Object.assign(c, { env: { ...c.env, BUCKET: counted } }) as typeof c,
    );
    expect(read.head).toBe('invalid');
    expect(gets).toBeLessThanOrEqual(ANCHOR_INVALID_MAX + 1);
    await startRun(ctx());
    expect(anchorError()).toMatchObject({ reason: 'invalid' });
  });

  // Last: the planted keys stay in the bucket.
  it('reports invalid when more keys than it reads sort before the head', async () => {
    await settle();
    const keys = Array.from(
      { length: ANCHOR_PAGE * ANCHOR_PAGES },
      (_, i) => `${ANCHOR_PREFIX}00-${i}.json`,
    );
    for (let i = 0; i < keys.length; i += 200)
      await Promise.all(keys.slice(i, i + 200).map((k) => kit.env.BUCKET.put(k, '{}')));
    await startRun(ctx());
    expect(anchorError()).toMatchObject({ reason: 'invalid' });
    expect(send).toHaveBeenCalled();
  });
});
