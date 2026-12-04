import { beforeEach, describe, expect, it, vi } from 'vitest';
import { batch, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { deletePass, updatePass } from '../passes/service.ts';
import { handleKioskLookupBackfill } from './jobs.ts';
import { passRowById, replaceKeyStmts } from './repo-lookup.ts';

const state = vi.hoisted(() => ({ fail: false, failId: '', lent: 0, bump: false, gone: false }));

vi.mock('./lookup-keys.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lookup-keys.ts')>();
  return {
    ...real,
    keysOfPass: (...args: Parameters<typeof real.keysOfPass>) => {
      if (state.fail || (state.failId && args[1].id === state.failId))
        throw new Error('index down');
      return real.keysOfPass(...args);
    },
  };
});
vi.mock('./repo-lookup.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./repo-lookup.ts')>();
  return {
    ...real,
    passRowById: async (...args: Parameters<typeof real.passRowById>) => {
      const rows = await real.passRowById(...args);
      if (state.bump) {
        // The pass changes after the job read it: once, so the job's own re-read sees the new version.
        state.bump = false;
        await run(args[0], 'UPDATE passes SET row_version = row_version + 1 WHERE id = ?', [
          args[2],
        ]);
      }
      if (state.gone) {
        state.gone = false;
        await run(
          args[0],
          'UPDATE passes SET row_version = row_version + 1, deleted_at = 1 WHERE id = ?',
          [args[2]],
        );
      }
      return rows;
    },
  };
});
vi.mock('./lookup-roles.ts', () => ({ templateHasLookupRoles: async () => true }));
vi.mock('../nfc/lent-window.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../nfc/lent-window.ts')>();
  return {
    ...real,
    onGuestPlan: () => true,
    queueLentWindow: async () => {
      state.lent += 1;
    },
  };
});

let kit: Kit;
const admin = { type: 'user', id: 'admin-1' } as const;
const backfills = () =>
  kit.queue.sent.filter((m) => (m as { kind?: string }).kind === 'kiosk.lookup_backfill');

beforeEach(async () => {
  state.fail = false;
  state.failId = '';
  state.lent = 0;
  state.bump = false;
  state.gone = false;
  kit = await setupKit();
});

describe('index hook', () => {
  it('keeps a created pass when the index write fails, and queues a reindex', async () => {
    state.fail = true;
    const pass = await kit.pass({ memberName: 'Anna', holderEmail: 'anna@example.com' });
    expect(pass.id).toBeTruthy();
    expect(backfills()).toEqual([
      { kind: 'kiosk.lookup_backfill', orgId: pass.orgId, after: '', passId: pass.id },
    ]);
  });

  it('keeps a published update and still queues the lent window when the index write fails', async () => {
    const pass = await kit.pass({ memberName: 'Anna' });
    state.fail = true;
    await updatePass(
      jobCtxOf(kit),
      admin,
      pass.id,
      { input: { memberName: 'Anne' } },
      { scope: null },
    );
    expect(state.lent).toBe(1);
    expect(backfills().length).toBeGreaterThan(0);
  });
});

const keyCount = async (passId: string) =>
  (
    await first<{ n: number }>(
      kit.ctx.env.DB,
      'SELECT COUNT(*) n FROM scan_kiosk_lookup_keys WHERE pass_id = ?',
      [passId],
    )
  )?.n ?? 0;

describe('backfill', () => {
  it('re-keys only the one pass of a one-pass job and queues no next page', async () => {
    state.fail = true;
    const a = await kit.pass({ memberName: 'Anna', holderEmail: 'anna@example.com' });
    const b = await kit.pass({ memberName: 'Bea', holderEmail: 'bea@example.com' });
    state.fail = false;
    kit.queue.sent.length = 0;
    await handleKioskLookupBackfill(
      { kind: 'kiosk.lookup_backfill', orgId: a.orgId, after: '', passId: a.id },
      jobCtxOf(kit),
    );
    expect(await keyCount(a.id)).toBeGreaterThan(0);
    expect(await keyCount(b.id)).toBe(0);
    expect(backfills()).toEqual([]);
  });

  it('logs and continues when one pass fails', async () => {
    state.fail = true;
    const a = await kit.pass({ memberName: 'Anna', holderEmail: 'anna@example.com' });
    const b = await kit.pass({ memberName: 'Bea', holderEmail: 'bea@example.com' });
    state.fail = false;
    state.failId = a.id;
    await handleKioskLookupBackfill(
      { kind: 'kiosk.lookup_backfill', orgId: a.orgId, after: '' },
      jobCtxOf(kit),
    );
    expect(await keyCount(a.id)).toBe(0);
    expect(await keyCount(b.id)).toBeGreaterThan(0);
  });

  it('fails a one-pass job so the queue retries it', async () => {
    const a = await kit.pass({ memberName: 'Anna', holderEmail: 'anna@example.com' });
    state.failId = a.id;
    await expect(
      handleKioskLookupBackfill(
        { kind: 'kiosk.lookup_backfill', orgId: a.orgId, after: '', passId: a.id },
        jobCtxOf(kit),
      ),
    ).rejects.toThrow('index down');
  });

  it('queues a one-pass job when the pass changed between the job read and its write', async () => {
    state.fail = true;
    const a = await kit.pass({ memberName: 'Anna', holderEmail: 'anna@example.com' });
    state.fail = false;
    kit.queue.sent.length = 0;
    state.bump = true;
    await handleKioskLookupBackfill(
      { kind: 'kiosk.lookup_backfill', orgId: a.orgId, after: '', passId: a.id },
      jobCtxOf(kit),
    );
    expect(await keyCount(a.id)).toBe(0);
    expect(backfills()).toEqual([
      { kind: 'kiosk.lookup_backfill', orgId: a.orgId, after: '', passId: a.id, attempt: 1 },
    ]);
  });

  it('queues no re-key for a pass deleted since the job read it', async () => {
    state.fail = true;
    const a = await kit.pass({ memberName: 'Anna', holderEmail: 'anna@example.com' });
    state.fail = false;
    kit.queue.sent.length = 0;
    state.gone = true;
    await handleKioskLookupBackfill(
      { kind: 'kiosk.lookup_backfill', orgId: a.orgId, after: '', passId: a.id },
      jobCtxOf(kit),
    );
    expect(backfills()).toEqual([]);
  });

  it('stops re-queueing a one-pass job at the third attempt and logs the code', async () => {
    state.fail = true;
    const a = await kit.pass({ memberName: 'Anna', holderEmail: 'anna@example.com' });
    state.fail = false;
    kit.queue.sent.length = 0;
    state.bump = true;
    const ctx = jobCtxOf(kit);
    const error = vi.spyOn(ctx.log, 'error');
    await handleKioskLookupBackfill(
      { kind: 'kiosk.lookup_backfill', orgId: a.orgId, after: '', passId: a.id, attempt: 2 },
      ctx,
    );
    expect(backfills()).toEqual([]);
    expect(error).toHaveBeenCalledWith('kiosk.lookup.backfill_gave_up', {
      orgId: a.orgId,
      code: 'KIOSK_BACKFILL_ATTEMPTS',
    });
  });

  it('writes no keys made from an older read of the pass', async () => {
    const pass = await kit.pass({ memberName: 'Anna', holderEmail: 'anna@example.com' });
    const before = await keyCount(pass.id);
    expect(before).toBeGreaterThan(0);
    const [read] = await passRowById(kit.ctx.env.DB, pass.orgId, pass.id);
    await run(kit.ctx.env.DB, 'UPDATE passes SET row_version = row_version + 1 WHERE id = ?', [
      pass.id,
    ]);
    await batch(
      kit.ctx.env.DB,
      replaceKeyStmts(
        kit.ctx.env.DB,
        { id: pass.id, orgId: pass.orgId, mode: pass.mode },
        [],
        read?.rowVersion,
      ),
    );
    expect(await keyCount(pass.id)).toBe(before);
  });
});

describe('delete', () => {
  it('drops the keys of a deleted pass whose earlier index write failed', async () => {
    const pass = await kit.pass({ memberName: 'Anna', holderEmail: 'anna@example.com' });
    expect(await keyCount(pass.id)).toBeGreaterThan(0);
    state.fail = true;
    await deletePass(jobCtxOf(kit), admin, pass.id, null);
    expect(await keyCount(pass.id)).toBe(0);
  });
});
