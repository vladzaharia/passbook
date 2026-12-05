import { beforeAll, describe, expect, it } from 'vitest';
import { first, run, type SqlValue } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { bulkPassAction } from './bulk-actions.ts';
import { setupVoidKit } from './connection-void-fixtures.ts';
import { getPass } from './repo-read-pass.ts';
import { voidPass } from './service.ts';

let v: Awaited<ReturnType<typeof setupVoidKit>>;
beforeAll(async () => {
  v = await setupVoidKit();
});

const person = { type: 'user', id: 'u1' } as const;
const scope = () => ({ orgId: v.kit.org.id, mode: 'live' as const, principal: 'session' as const });
const unvoid = (ids: string[], voidedBy?: { connectionId: string; since?: number }) =>
  bulkPassAction(jobCtxOf(v.kit), person, { action: 'unvoid', ids, voidedBy }, scope());
const count = async (sql: string, ...params: SqlValue[]) =>
  (await first<{ n: number }>(v.kit.env.DB, sql, params))?.n ?? 0;

describe('bulk unvoid', () => {
  it('restores voided passes by id, one audit entry and event each', async () => {
    const c = await v.connection();
    const ids = [await v.connectionPass(c, 'a'), await v.connectionPass(c, 'b')];
    for (const id of ids) await v.markMissing(id, 'void');
    const result = await unvoid(ids);
    expect(result).toEqual({ done: 2, skipped: [] });
    for (const id of ids) {
      expect((await getPass(v.kit.env.DB, id))?.status).toBe('active');
      expect(
        await count(
          `SELECT COUNT(*) n FROM audit_log WHERE target_id = ? AND action = 'pass.unvoid'`,
          id,
        ),
      ).toBe(1);
      expect(
        await count(
          `SELECT COUNT(*) n FROM pass_events WHERE pass_id = ? AND kind = 'pass.unvoided'`,
          id,
        ),
      ).toBe(1);
    }
  });

  it('counts an active pass as done without a write; skips a removed pass', async () => {
    const c = await v.connection();
    const active = await v.connectionPass(c, 'act');
    const removed = await v.connectionPass(c, 'rem');
    await v.markMissing(removed, 'void');
    await run(v.kit.env.DB, 'UPDATE passes SET removed_at = 1 WHERE id = ?', [removed]);
    const before = (await getPass(v.kit.env.DB, active))?.version;
    const result = await unvoid([active, removed]);
    expect(result).toEqual({ done: 1, skipped: [{ id: removed, code: 'PASS_REMOVED' }] });
    expect((await getPass(v.kit.env.DB, active))?.version).toBe(before);
  });

  it('skips a pass of another mode', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'm');
    await v.markMissing(id, 'void');
    const result = await bulkPassAction(
      jobCtxOf(v.kit),
      person,
      { action: 'unvoid', ids: [id] },
      { orgId: v.kit.org.id, mode: 'test', principal: 'session' },
    );
    expect(result.skipped).toEqual([{ id, code: 'MODE_MISMATCH' }]);
  });

  it('skips a pass that changed after the selection', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 's');
    await v.markMissing(id, 'void');
    const { selectBulkPasses } = await import('./bulk-actions.ts');
    const selection = await selectBulkPasses(
      jobCtxOf(v.kit),
      { action: 'unvoid', ids: [id] },
      scope(),
    );
    await run(v.kit.env.DB, 'UPDATE passes SET version = version + 1 WHERE id = ?', [id]);
    const result = await bulkPassAction(
      jobCtxOf(v.kit),
      person,
      { action: 'unvoid', ids: [id] },
      scope(),
      undefined,
      selection,
    );
    expect(result.skipped).toEqual([{ id, code: 'PASS_CHANGED' }]);
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('voided');
  });

  it('with voidedBy, skips a pass a person voided after the selection', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'pv');
    await v.markMissing(id, 'flag');
    await voidPass(jobCtxOf(v.kit), person, id, v.kit.org.id);
    const result = await unvoid([id], { connectionId: c });
    expect(result.skipped.map((s) => s.code)).toEqual(['VOID_REASON_CHANGED']);
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('voided');
  });

  it('with voidedBy, restores a pass the connection voided', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'cv');
    await v.markMissing(id, 'void');
    expect(await unvoid([id], { connectionId: c })).toEqual({ done: 1, skipped: [] });
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('active');
  });

  it('keeps the live count and leaves the printed ticket void', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'pr');
    const live = () =>
      count(`SELECT COUNT(*) n FROM passes WHERE org_id = ? AND removed_at IS NULL`, v.kit.org.id);
    const before = await live();
    await v.markMissing(id, 'void');
    await unvoid([id]);
    expect(await live()).toBe(before);
    expect(
      await count(`SELECT COUNT(*) n FROM pass_prints WHERE pass_id = ? AND status = 'active'`, id),
    ).toBe(0);
  });

  it('a later sync that still finds the record gone voids the restored pass again', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'resync');
    await v.markMissing(id, 'flag');
    await v.markMissing(id, 'void');
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('voided');
    expect(await unvoid([id], { connectionId: c })).toEqual({ done: 1, skipped: [] });
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('active');
    await v.markMissing(id, 'flag');
    await v.markMissing(id, 'void');
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('voided');
  });
});
