import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { readEpochs } from '../retention/repo-epochs.ts';
import { dailyScans } from './jobs.ts';
import { minuteScanRetention, SCAN_EPOCH_KEY, syncScanEpochs } from './jobs-epochs.ts';
import { DAY, kit, registerJobsFixture, scanners } from './repo-jobs-test-fixtures.ts';
import { claimScan } from './repo-scans-test-support.ts';

registerJobsFixture();

const ctxAt = (at: number) => createServiceContext(kit.env, { clock: { now: () => at } });
/** A plan move as the entitlements writer makes it: the preset and `updated_at` in one statement. */
const setPlan = (preset: string, at: number) =>
  run(kit.env.DB, 'UPDATE org_entitlements SET preset = ?, updated_at = ? WHERE org_id = ?', [
    preset,
    at,
    kit.org.id,
  ]);
const clearEpochs = () =>
  run(kit.env.DB, 'DELETE FROM retention_epochs WHERE org_id = ?', [kit.org.id]);
const epochs = () => readEpochs(kit.env.DB, kit.org.id, SCAN_EPOCH_KEY);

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
  it('a plan with no limit (Legacy) opens no first epoch, and keeps 1,095 days after an earlier one', async () => {
    const t0 = kit.clock.now();
    await clearEpochs();
    await setPlan('legacy', t0 - 1000 * DAY);
    await clearEpochs();
    await syncScanEpochs(ctxAt(t0));
    expect(await epochs()).toEqual([]);
    await setPlan('premium', t0 - 900 * DAY);
    await clearEpochs();
    await run(
      kit.env.DB,
      'INSERT INTO retention_epochs (org_id, key, days, from_ms) VALUES (?, ?, 730, 0)',
      [kit.org.id, SCAN_EPOCH_KEY],
    );
    const moved = t0 + DAY;
    await setPlan('legacy', moved);
    expect(await epochs()).toEqual([
      { days: 730, fromMs: 0 },
      { days: 1095, fromMs: moved },
    ]);
    await clearEpochs();
  });

  it('after All Access to Stub, older scans keep 730 days and new scans keep 30, with no sync between', async () => {
    const t0 = kit.clock.now();
    await clearEpochs();
    await setPlan('premium', t0 - 1000 * DAY);
    await clearEpochs();
    await syncScanEpochs(ctxAt(t0));
    expect(await epochs()).toEqual([{ days: 730, fromMs: 0 }]);
    const moved = t0 + DAY;
    await setPlan('trial', moved);
    expect(await epochs()).toEqual([
      { days: 730, fromMs: 0 },
      { days: 30, fromMs: moved },
    ]);
    const before = await scanAt(t0 - 500 * DAY);
    const beforeExpired = await scanAt(t0 - 760 * DAY);
    const justBefore = await scanAt(moved - 1);
    const atMove = await scanAt(moved);
    const afterNew = await scanAt(moved + 20 * DAY);
    const later = ctxAt(moved + 40 * DAY);
    await dailyScans(later);
    await minuteScanRetention(later);
    expect(await present(before)).toBe(true);
    expect(await present(beforeExpired)).toBe(false);
    expect(await present(justBefore)).toBe(true);
    expect(await present(atMove)).toBe(false);
    expect(await present(afterNew)).toBe(true);
  });

  it('a plan move on an org with no epochs keeps the old plan days for older scans', async () => {
    const t0 = kit.clock.now();
    await setPlan('premium', t0 - 1000 * DAY);
    await clearEpochs();
    await setPlan('trial', t0);
    expect(await epochs()).toEqual([
      { days: 730, fromMs: 0 },
      { days: 30, fromMs: t0 },
    ]);
  });

  it('an override opens an epoch when it is written and another when it is removed', async () => {
    const t0 = kit.clock.now();
    await setPlan('trial', t0 - 1000 * DAY);
    await clearEpochs();
    await run(
      kit.env.DB,
      `INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, '400', ?)`,
      [kit.org.id, SCAN_EPOCH_KEY, t0 + 5],
    );
    expect(await epochs()).toEqual([
      { days: 396, fromMs: 0 },
      { days: 400, fromMs: t0 + 5 },
    ]);
    await run(kit.env.DB, 'DELETE FROM org_entitlement_overrides WHERE org_id = ? AND key = ?', [
      kit.org.id,
      SCAN_EPOCH_KEY,
    ]);
    const list = await epochs();
    expect(list.map((e) => e.days)).toEqual([396, 400, 30]);
  });

  it('clamps a value below the 30-day floor', async () => {
    await setPlan('premium', kit.clock.now() - 1000 * DAY);
    await clearEpochs();
    await run(
      kit.env.DB,
      `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
       VALUES (?, ?, '5', 1)`,
      [kit.org.id, SCAN_EPOCH_KEY],
    );
    await clearEpochs();
    const at = kit.clock.now() + 100 * DAY;
    await syncScanEpochs(ctxAt(at));
    expect(await epochs()).toEqual([
      { days: 396, fromMs: 0 },
      { days: 30, fromMs: at },
    ]);
  });
});
