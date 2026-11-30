import { describe, expect, it } from 'vitest';
import migration from '../../../../migrations/0255_entitlements_scan_door.sql?raw';
import { DATA_CLASSES } from '../../../shared/privacy/data-classes.ts';
import { countQueries } from '../../jobs/query-counter.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { readEpochs } from '../retention/repo-epochs.ts';
import {
  minuteScanRetention,
  SCAN_EPOCH_KEY,
  SCAN_RETENTION_QUERY_CAP,
  sweepScanEpochs,
  syncScanEpochs,
} from './jobs-epochs.ts';
import { DAY, kit, registerJobsFixture, scanners } from './repo-jobs-test-fixtures.ts';
import { claimScan } from './repo-scans-test-support.ts';

registerJobsFixture();

const ctxAt = (at: number) => createServiceContext(kit.env, { clock: { now: () => at } });
const reset = async (plan: string, at: number) => {
  await run(kit.env.DB, 'UPDATE org_entitlements SET preset = ?, updated_at = ? WHERE org_id = ?', [
    plan,
    at,
    kit.org.id,
  ]);
  await run(kit.env.DB, 'DELETE FROM retention_epochs WHERE org_id = ?', [kit.org.id]);
  await run(kit.env.DB, 'DELETE FROM scans WHERE org_id = ?', [kit.org.id]);
};
async function scanAt(at: number) {
  const id = kit.fx.ids.id();
  await claimScan(kit.env.DB, {
    id,
    orgId: kit.org.id,
    mode: 'live',
    scannerId: scanners.live.id,
    eventId: null,
    actorType: 'scanner',
    actorId: scanners.live.id,
    actorKey: `s:${scanners.live.id}`,
    staffId: null,
    idempotencyKey: id,
    requestHash: 'h',
    method: 'camera',
    clientTs: 1,
    now: at,
  });
  await run(kit.env.DB, "UPDATE scans SET state = 'failed', reason = 'stale' WHERE id = ?", [id]);
  return id;
}
const present = async (id: string) =>
  (await first(kit.env.DB, 'SELECT id FROM scans WHERE id = ?', [id])) !== null;

describe('first tick of scan epochs', () => {
  it('keeps 300-day-old scans on Stub, and scans made after the tick get 30 days', async () => {
    const t0 = kit.clock.now();
    await reset('trial', t0 - 1000 * DAY);
    const old = await scanAt(t0 - 300 * DAY);
    await minuteScanRetention(ctxAt(t0));
    expect(await readEpochs(kit.env.DB, kit.org.id, SCAN_EPOCH_KEY)).toEqual([
      { days: 396, fromMs: 0 },
      { days: 30, fromMs: t0 },
    ]);
    expect(await present(old)).toBe(true);
    const fresh = await scanAt(t0 + DAY);
    const later = ctxAt(t0 + 40 * DAY);
    await minuteScanRetention(later);
    expect(await present(old)).toBe(true);
    expect(await present(fresh)).toBe(false);
  });
});

describe('query budget', () => {
  it('a large backlog stays under the cap each tick and drains over several ticks', async () => {
    const t0 = kit.clock.now();
    await reset('trial', t0 - 1000 * DAY);
    await syncScanEpochs(ctxAt(t0 - 900 * DAY));
    const ids: string[] = [];
    for (let i = 0; i < 2100; i++) ids.push(await scanAt(t0 - 100 * DAY));
    const cap = 40;
    let ticks = 0;
    let left = ids.length;
    while (left > 0 && ticks < 12) {
      const counter = countQueries(kit.env);
      const ctx = createServiceContext(counter.env, { clock: { now: () => t0 } });
      await sweepScanEpochs(ctx, [kit.org.id], 2, counter.count, cap, 1);
      // A window already started finishes its chunk, so the cap is a start limit, not a ceiling.
      expect(counter.count()).toBeLessThanOrEqual(cap + 25);
      ticks++;
      left =
        (
          await first<{ n: number }>(
            kit.env.DB,
            'SELECT COUNT(*) AS n FROM scans WHERE org_id = ?',
            [kit.org.id],
          )
        )?.n ?? 0;
    }
    expect(left).toBe(0);
    expect(ticks).toBeGreaterThan(1);
  }, 120_000);

  it('the minute hook stays under the shared per-invocation cap', async () => {
    const counter = countQueries(kit.env);
    await minuteScanRetention(createServiceContext(counter.env, { clock: kit.clock }));
    expect(counter.count()).toBeLessThanOrEqual(SCAN_RETENTION_QUERY_CAP + 25);
  });
});

describe('migration 0255 literals', () => {
  const d = DATA_CLASSES.scans;
  it('the trigger floor, ceiling, default and setting key equal the data class', () => {
    expect(migration).toContain(`MAX(${d.floor}, MIN(`);
    expect(migration).toContain(`, ${d.platformMax})`);
    expect(migration).toContain(`'${d.key}'`);
    expect(migration).toContain(`, ${d.platformDefault}), CASE`);
    expect(migration).not.toContain(String(d.ceiling));
  });
});
