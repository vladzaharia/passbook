import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { fixtures, makeEnv, makeOrg } from '../../../../test/helpers/index.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { minuteAudit } from './jobs.ts';
import { deleteAuditWindow } from './repo-retention.ts';

const DAY = 86_400_000;
// Real clock on purpose: the triggers read D1's unixepoch(), so a ManualClock cannot stand in for it.
let base: AppEnv;
beforeAll(async () => {
  base = await makeEnv();
});

const add = async (orgId: string | null, at: number, action: string) =>
  (
    await first<{ id: number }>(
      env.DB,
      "INSERT INTO audit_log (at, org_id, actor_type, action) VALUES (?, ?, 'system', ?) RETURNING id",
      [at, orgId, action],
    )
  )?.id as number;
const exists = async (action: string) =>
  (await all(env.DB, 'SELECT 1 FROM audit_log WHERE action = ?', [action])).length;

describe('audit_log is append-only', () => {
  it('refuses an UPDATE of any row', async () => {
    await add(null, 1, 'ao.update');
    await expect(
      run(env.DB, "UPDATE audit_log SET action = 'ao.changed' WHERE action = 'ao.update'"),
    ).rejects.toThrow(/immutable audit log/);
    expect(await exists('ao.update')).toBe(1);
  });

  it('refuses an ad-hoc DELETE of a recent row', async () => {
    await add(null, Date.now(), 'ao.recent');
    await expect(run(env.DB, "DELETE FROM audit_log WHERE action = 'ao.recent'")).rejects.toThrow(
      /immutable audit log/,
    );
    expect(await exists('ao.recent')).toBe(1);
  });

  it('refuses REPLACE over an existing id, and allows a fresh insert', async () => {
    const id = await add(null, 5, 'ao.replace');
    await expect(
      run(
        env.DB,
        "INSERT OR REPLACE INTO audit_log (id, at, actor_type, action) VALUES (?, 6, 'system', 'ao.forged')",
        [id],
      ),
    ).rejects.toThrow(/immutable audit log/);
    await expect(
      run(
        env.DB,
        "REPLACE INTO audit_log (id, at, actor_type, action) VALUES (?, 6, 'system', 'ao.forged')",
        [id],
      ),
    ).rejects.toThrow(/immutable audit log/);
    expect(await exists('ao.replace')).toBe(1);
    expect(await exists('ao.forged')).toBe(0);
  });

  it('has all three triggers', async () => {
    const rows = await all<{ name: string }>(
      env.DB,
      "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_log' ORDER BY name",
    );
    expect(rows.map((r) => r.name)).toEqual([
      'audit_log_no_delete',
      'audit_log_no_replace',
      'audit_log_no_update',
    ]);
  });

  it('allows deleting a row in the sub-second window just past the 365-day cutoff', async () => {
    await add(null, Date.now() - 365 * DAY - 500, 'ao.boundary');
    expect((await run(env.DB, "DELETE FROM audit_log WHERE action = 'ao.boundary'")).changes).toBe(
      1,
    );
  });

  it('refuses a DELETE of an old row of an org under an active hold, and allows it after release', async () => {
    const org = await makeOrg(fixtures(base, new ManualClock(1)));
    await add(org.id, 1, 'ao.held');
    await run(
      env.DB,
      "INSERT INTO retention_holds (id, org_id, placed_by_kind, placed_by, reason, created_at) VALUES ('ao-hold', ?, 'platform', 'p', 'r', 1)",
      [org.id],
    );
    await expect(run(env.DB, "DELETE FROM audit_log WHERE action = 'ao.held'")).rejects.toThrow(
      /immutable audit log/,
    );
    await run(
      env.DB,
      "UPDATE retention_holds SET released_at = 2, released_by = 'p' WHERE id = 'ao-hold'",
    );
    expect((await run(env.DB, "DELETE FROM audit_log WHERE action = 'ao.held'")).changes).toBe(1);
  });

  it('lets the retention job remove aged rows, and only those', async () => {
    const org = await makeOrg(fixtures(base, new ManualClock(Date.now() - 500 * DAY)), {
      preset: 'trial',
    });
    const now = Date.now();
    await add(null, now - 400 * DAY, 'ao.job.old-platform');
    await add(org.id, now - 400 * DAY, 'ao.job.old-org');
    await add(org.id, now - 10 * DAY, 'ao.job.new-org');
    await minuteAudit(createServiceContext(base, { clock: { now: () => now } }));
    expect(await exists('ao.job.old-platform')).toBe(0);
    expect(await exists('ao.job.old-org')).toBe(0);
    expect(await exists('ao.job.new-org')).toBe(1);
  });

  it('deleteAuditWindow removes an org window row', async () => {
    const org = await makeOrg(fixtures(base, new ManualClock(1)));
    const now = Date.now();
    await add(org.id, now - 400 * DAY, 'ao.win.old-org');
    await add(org.id, now - 10 * DAY, 'ao.win.new-org');
    await deleteAuditWindow(env.DB, org.id, { from: 0, to: null }, now - 365 * DAY, 100);
    expect(await exists('ao.win.old-org')).toBe(0);
    expect(await exists('ao.win.new-org')).toBe(1);
  });
});
