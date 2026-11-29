import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { readEpochs } from '../retention/repo-epochs.ts';
import { dailyScans } from './jobs.ts';
import { SCAN_EPOCH_KEY, syncScanEpochs } from './jobs-epochs.ts';
import { DAY, kit, registerJobsFixture, scanners } from './repo-jobs-test-fixtures.ts';
import { claimScan } from './repo-scans-test-support.ts';

registerJobsFixture();

const ctxAt = (at: number) => createServiceContext(kit.env, { clock: { now: () => at } });
const setPlan = (preset: string) =>
  run(kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [preset, kit.org.id]);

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

describe('scan history by plan', () => {
  it('after All Access to Stub, older scans keep 730 days and new scans keep 30', async () => {
    const t0 = kit.clock.now();
    await setPlan('premium');
    await syncScanEpochs(ctxAt(t0));
    expect(await readEpochs(kit.env.DB, kit.org.id, SCAN_EPOCH_KEY)).toEqual([
      { days: 730, fromMs: 0 },
    ]);
    const moved = t0 + DAY;
    await setPlan('trial');
    await syncScanEpochs(ctxAt(moved));
    expect(await readEpochs(kit.env.DB, kit.org.id, SCAN_EPOCH_KEY)).toEqual([
      { days: 730, fromMs: 0 },
      { days: 30, fromMs: moved },
    ]);
    const before = await scanAt(t0 - 500 * DAY);
    const beforeExpired = await scanAt(t0 - 760 * DAY);
    const afterOld = await scanAt(moved + 5 * DAY);
    const afterNew = await scanAt(moved + 20 * DAY);
    await dailyScans(ctxAt(moved + 40 * DAY));
    expect(await present(before)).toBe(true);
    expect(await present(beforeExpired)).toBe(false);
    expect(await present(afterOld)).toBe(false);
    expect(await present(afterNew)).toBe(true);
  });

  it('clamps a value below the 30-day floor', async () => {
    await setPlan('premium');
    await run(kit.env.DB, 'DELETE FROM retention_epochs WHERE org_id = ?', [kit.org.id]);
    await run(
      kit.env.DB,
      `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
       VALUES (?, ?, '5', 1)`,
      [kit.org.id, SCAN_EPOCH_KEY],
    );
    await syncScanEpochs(ctxAt(kit.clock.now() + 100 * DAY));
    expect(await readEpochs(kit.env.DB, kit.org.id, SCAN_EPOCH_KEY)).toEqual([
      { days: 30, fromMs: 0 },
    ]);
  });
});
