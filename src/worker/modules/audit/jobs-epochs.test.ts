import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { fixtures, makeEnv, makeOrg } from '../../../../test/helpers/index.ts';
import { PlatformSettingsSchema } from '../../../shared/contracts/settings.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { readEpochs } from '../retention/repo-epochs.ts';
import {
  AUDIT_BOUNDS,
  AUDIT_EPOCH_KEY,
  minuteAudit,
  sweepAuditEpochs,
  syncAuditEpochs,
} from './jobs.ts';
import { NO_EPOCH_AUDIT_SQL, PLATFORM_AUDIT_SQL } from './repo-retention.ts';

const DAY = 86_400_000;
const T0 = 2000 * DAY;
let base: AppEnv;
beforeAll(async () => {
  base = await makeEnv();
});

const ctxAt = (at: number) => createServiceContext(base, { clock: { now: () => at } });
const orgOn = (preset: string) => makeOrg(fixtures(base, new ManualClock(T0)), { preset });
const setPlan = (orgId: string, preset: string, at: number) =>
  run(env.DB, 'UPDATE org_entitlements SET preset = ?, updated_at = ? WHERE org_id = ?', [
    preset,
    at,
    orgId,
  ]);
const row = (orgId: string | null, at: number, action: string) =>
  run(env.DB, "INSERT INTO audit_log (at, org_id, actor_type, action) VALUES (?, ?, 'system', ?)", [
    at,
    orgId,
    action,
  ]);
const left = async (action: string) =>
  (
    await all<{ at: number }>(env.DB, 'SELECT at FROM audit_log WHERE action = ? ORDER BY at', [
      action,
    ])
  ).map((r) => r.at);

describe('audit retention by plan', () => {
  it('holds the platform floor, which is the setting minimum', () => {
    expect(
      PlatformSettingsSchema.shape['retention.auditDays'].safeParse(AUDIT_BOUNDS.floor - 1).success,
    ).toBe(false);
    expect(
      PlatformSettingsSchema.shape['retention.auditDays'].safeParse(AUDIT_BOUNDS.floor).success,
    ).toBe(true);
  });

  it('Stub keeps 365 days, not 90, and rows with no org follow the platform setting', async () => {
    const org = await orgOn('trial');
    await row(org.id, T0 - 400 * DAY, 'stub.row');
    await row(org.id, T0 - 300 * DAY, 'stub.row');
    await row(null, T0 - 400 * DAY, 'platform.row');
    await row(null, T0 - 300 * DAY, 'platform.row');
    await minuteAudit(ctxAt(T0));
    expect((await left('stub.row')).map((at) => (T0 - at) / DAY)).toEqual([300]);
    expect((await left('platform.row')).map((at) => (T0 - at) / DAY)).toEqual([300]);
    expect((await readEpochs(env.DB, org.id, AUDIT_EPOCH_KEY)).map((e) => e.days)).toEqual([365]);
  });

  it('a downgrade never deletes rows created before it', async () => {
    const org = await orgOn('premium');
    await row(org.id, T0 - 500 * DAY, 'down.row');
    await minuteAudit(ctxAt(T0));
    await setPlan(org.id, 'trial', T0 + 60_000);
    await minuteAudit(ctxAt(T0 + 60_000));
    expect((await readEpochs(env.DB, org.id, AUDIT_EPOCH_KEY)).map((e) => e.days)).toEqual([
      1095, 365,
    ]);
    await row(org.id, T0 + 120_000, 'down.row');
    // 400 days on: the row from after the downgrade is past 365, the older one is inside its 1,095.
    await minuteAudit(ctxAt(T0 + 400 * DAY));
    expect(await left('down.row')).toEqual([T0 - 500 * DAY]);
  });

  it('seeds the first epoch with what existing rows kept, never less than the plan', async () => {
    const org = await orgOn('trial');
    await run(
      env.DB,
      "INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES ('platform', 'retention.auditDays', '700', ?)",
      [T0],
    );
    try {
      await syncAuditEpochs(ctxAt(T0), 700);
      expect((await readEpochs(env.DB, org.id, AUDIT_EPOCH_KEY)).map((e) => e.days)).toEqual([
        700, 365,
      ]);
    } finally {
      await run(
        env.DB,
        "DELETE FROM settings WHERE scope = 'platform' AND key = 'retention.auditDays'",
      );
    }
  });

  it('Enterprise keeps 2,555 days: a row 2,000 days old stays, one past 2,555 goes', async () => {
    const org = await orgOn('enterprise');
    const now = T0 + 3000 * DAY;
    await row(org.id, now - 2000 * DAY, 'ent.row');
    await row(org.id, now - 2600 * DAY, 'ent.row');
    await minuteAudit(ctxAt(now));
    expect((await readEpochs(env.DB, org.id, AUDIT_EPOCH_KEY)).map((e) => e.days)).toEqual([2555]);
    expect((await left('ent.row')).map((at) => (now - at) / DAY)).toEqual([2000]);
  });

  it('a null plan value keeps every row: no purge, not even by the platform pass', async () => {
    const org = await orgOn('legacy');
    await row(org.id, T0 - 5000 * DAY, 'legacy.row');
    await minuteAudit(ctxAt(T0));
    await minuteAudit(ctxAt(T0 + 3000 * DAY));
    expect(await left('legacy.row')).toHaveLength(1);
    expect((await readEpochs(env.DB, org.id, AUDIT_EPOCH_KEY)).map((e) => e.days)).toEqual([
      AUDIT_BOUNDS.forever,
    ]);
  });

  it('a backlog drains over several minute ticks', async () => {
    const org = await orgOn('trial');
    await syncAuditEpochs(ctxAt(T0), 365);
    await run(
      env.DB,
      `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 4999)
       INSERT INTO audit_log (at, org_id, actor_type, action) SELECT ?, ?, 'system', 'drain.row' FROM n`,
      [T0 - 900 * DAY, org.id],
    );
    const sizes: number[] = [];
    for (let tick = 0; tick < 6; tick++) {
      await minuteAudit(ctxAt(T0 + tick * 60_000));
      sizes.push((await left('drain.row')).length);
    }
    expect(sizes[0]).toBeGreaterThan(0);
    expect(sizes[0]).toBeLessThan(5000);
    expect(sizes.at(-1)).toBe(0);
  });

  it('never cuts the first epoch below the platform setting, up to its 3,650 maximum', async () => {
    const org = await orgOn('trial');
    const now = T0 + 3500 * DAY;
    await run(
      env.DB,
      "INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES ('platform', 'retention.auditDays', '3650', ?)",
      [T0],
    );
    try {
      await row(org.id, now - 3000 * DAY, 'seed.row');
      await minuteAudit(ctxAt(now));
      await minuteAudit(ctxAt(now + 60_000));
      await minuteAudit(ctxAt(now + 120_000));
      expect((await readEpochs(env.DB, org.id, AUDIT_EPOCH_KEY)).map((e) => e.days)).toEqual([
        3650, 365,
      ]);
      expect(await left('seed.row')).toHaveLength(1);
    } finally {
      await run(
        env.DB,
        "DELETE FROM settings WHERE scope = 'platform' AND key = 'retention.auditDays'",
      );
    }
  });

  it('keeps a row exactly at the edge of its window and purges one ms past it', async () => {
    const org = await orgOn('trial');
    const now = T0 + 1000 * DAY;
    await row(org.id, now - 365 * DAY, 'edge.row');
    await row(org.id, now - 365 * DAY - 1, 'edge.row');
    await row(null, now - 365 * DAY, 'edge.platform');
    await row(null, now - 365 * DAY - 1, 'edge.platform');
    await minuteAudit(ctxAt(now));
    expect(await left('edge.row')).toEqual([now - 365 * DAY]);
    expect(await left('edge.platform')).toEqual([now - 365 * DAY]);
  });

  it('the platform pass reads by index and never scans the table', async () => {
    for (const [sql, binds] of [
      [PLATFORM_AUDIT_SQL, [0, 1]],
      [NO_EPOCH_AUDIT_SQL, [AUDIT_EPOCH_KEY, 0, 1]],
    ] as const) {
      const plan = await all<{ detail: string }>(env.DB, `EXPLAIN QUERY PLAN ${sql}`, [...binds]);
      const details = plan.map((r) => r.detail);
      expect(details.some((d) => /SCAN (audit_log|a)\b(?! USING)/.test(d))).toBe(false);
      expect(details.join('\n')).toContain('audit_org');
    }
  });

  it('stops starting work at the query cap and visits the org again', async () => {
    const org = await orgOn('trial');
    await syncAuditEpochs(ctxAt(T0), 365);
    await row(org.id, T0 - 900 * DAY, 'cap.row');
    expect(await sweepAuditEpochs(ctxAt(T0), [org.id], () => 999, 250)).toBe(0);
    expect(await left('cap.row')).toHaveLength(1);
    expect(await sweepAuditEpochs(ctxAt(T0), [org.id], () => 0, 250)).toBe(1);
    expect(await left('cap.row')).toHaveLength(0);
  });

  it('a window past its chunk cap leaves the cursor before the org', async () => {
    const org = await orgOn('trial');
    await syncAuditEpochs(ctxAt(T0), 365);
    await run(
      env.DB,
      `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 1999)
       INSERT INTO audit_log (at, org_id, actor_type, action) SELECT ?, ?, 'system', 'big.row' FROM n`,
      [T0 - 900 * DAY, org.id],
    );
    await sweepAuditEpochs(ctxAt(T0), [org.id], () => 0, 250, 20, 1);
    expect(await left('big.row')).toHaveLength(1000);
    const cursor = await first<{ value: string }>(
      env.DB,
      "SELECT value FROM settings WHERE scope = 'system' AND key = 'retention.cursor:audit_epochs'",
    );
    expect(cursor?.value).not.toContain(org.id);
  });
});
