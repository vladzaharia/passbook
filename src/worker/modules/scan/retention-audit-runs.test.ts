import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { kit } from './repo-scan-retention-proof-setup-test-fixtures.ts';
import { auditChunk, dailyRetentionAudit, startRun } from './retention-audit.ts';
import { ANCHOR_PREFIX } from './retention-audit-anchor.ts';
import { type AuditRun, EMPTY_TALLY, finishAudit } from './retention-audit-finish.ts';
import {
  auditFrom,
  ctx,
  errors,
  fresh,
  send,
  sentJobs,
  setupAudit,
  withoutTrigger,
} from './retention-audit-test-fixtures.ts';

const infos = vi.fn();

beforeAll(setupAudit);
beforeEach(() => {
  errors.mockClear();
  infos.mockClear();
  send.mockClear();
  kit.clock.set(kit.clock.now() + 86_400_000);
});

const spied = () => {
  const c = ctx();
  return Object.assign(c, { log: { ...c.log, info: infos } });
};

const checkpoints = async () =>
  (await first<{ n: number }>(kit.env.DB, 'SELECT count(*) AS n FROM scan_retention_checkpoints'))
    ?.n ?? 0;

/** Every chunk of a run from its marks, then its finish. */
const walk = async (run: Omit<AuditRun, 'runId'>, runId: string) => {
  const c = spied();
  let tally = EMPTY_TALLY;
  for (let from: number | null = 0; from !== null; ) {
    const r = await auditChunk(c, from, run, tally);
    tally = r.tally;
    from = r.next;
  }
  return finishAudit(c, tally, { ...run, runId });
};

// First in the file: nothing has run yet, so there is no checkpoint and no head.
describe('the first run ever', () => {
  it('warns, mails nothing and starts the chain', async () => {
    await fresh(1);
    kit.clock.set(kit.clock.now() + 3 * 86_400_000);
    const warns = vi.fn();
    const c = ctx();
    const jobs = sentJobs.length;
    await dailyRetentionAudit(Object.assign(c, { log: { ...c.log, warn: warns } }));
    expect(warns).toHaveBeenCalledWith('scan.retention_audit_bootstrap', {
      code: 'SCAN_RETENTION_BOOTSTRAP',
    });
    expect(errors).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(sentJobs.length).toBe(jobs + 1);
    // That first run never finished: three days on, the next one alerts.
    kit.clock.set(kit.clock.now() + 3 * 86_400_000);
    warns.mockClear();
    await dailyRetentionAudit(Object.assign(c, { log: { ...c.log, warn: warns } }));
    expect(warns).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledWith(
      'scan.retention_audit_stale',
      expect.objectContaining({ code: 'SCAN_RETENTION_STALE' }),
    );
  });
});

const heads = async () => (await kit.env.BUCKET.list({ prefix: ANCHOR_PREFIX })).objects.length;

describe('two runs from one base', () => {
  it('the later finish stops without a verdict, and so does a redelivered last message', async () => {
    const { after } = await fresh(1);
    await auditFrom(after);
    kit.clock.set(kit.clock.now() + 60_000);
    const a = await startRun(ctx());
    const b = await startRun(ctx());
    expect(b.base?.id).toBe(a.base?.id);
    errors.mockClear();
    send.mockClear();
    expect((await walk(a, 'run-a')).ok).toBe(true);
    const count = await checkpoints();
    const stored = await heads();
    infos.mockClear();
    expect((await walk(b, 'run-b')).ok).toBe(true);
    expect(infos).toHaveBeenCalledWith('scan.retention_audit_superseded', { runId: 'run-b' });
    infos.mockClear();
    expect((await walk(a, 'run-a')).ok).toBe(true);
    expect(infos).toHaveBeenCalledWith('scan.retention_audit_superseded', { runId: 'run-a' });
    expect(await checkpoints()).toBe(count);
    expect(await heads()).toBe(stored);
    expect(errors).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('a run whose base is gone at its finish', () => {
  it('alerts and writes no checkpoint', async () => {
    const { after } = await fresh(1);
    await auditFrom(after);
    const run = await startRun(ctx());
    expect(run.base).not.toBeNull();
    const ids = await all<{ id: string }>(kit.env.DB, 'SELECT id FROM scan_retention_checkpoints');
    for (const { id } of ids)
      await withoutTrigger(
        'scan_retention_checkpoints_no_delete',
        'DELETE FROM scan_retention_checkpoints WHERE id = ?',
        [id],
      );
    errors.mockClear();
    const { ok } = await walk(run, 'base-lost');
    expect(ok).toBe(false);
    expect(errors).toHaveBeenCalledWith(
      'scan.retention_audit_base_lost',
      expect.objectContaining({ code: 'SCAN_RETENTION_BASE_LOST' }),
    );
    expect(send).toHaveBeenCalled();
    expect(await checkpoints()).toBe(0);
  });
});

describe('a bucket that fails', () => {
  it('logs the read and measures staleness from the oldest seal', async () => {
    const c = ctx();
    const fail = async () => {
      throw new Error('r2 down');
    };
    const env = { ...c.env, BUCKET: { list: fail, get: fail, put: fail } };
    const jobs = sentJobs.length;
    await dailyRetentionAudit(Object.assign(c, { env }) as typeof c);
    expect(errors).toHaveBeenCalledWith(
      'scan.retention_anchor_read_failed',
      expect.objectContaining({ code: 'SCAN_RETENTION_ANCHOR_READ_FAILED' }),
    );
    expect(errors).toHaveBeenCalledWith(
      'scan.retention_audit_stale',
      expect.objectContaining({ code: 'SCAN_RETENTION_STALE' }),
    );
    expect(sentJobs.length).toBe(jobs + 1);
  });
});
