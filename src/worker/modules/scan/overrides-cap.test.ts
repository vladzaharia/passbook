import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { accessTemplate } from './access-test-fixtures.ts';
import { HOUR, kit, MINUTE, setupActionFixture } from './act-test-fixtures.ts';
import { scanAt, trackedZone } from './occupancy-scan-test-fixtures.ts';
import { bodyOf, doorAndMonitor, overrideAs } from './overrides-test-fixtures.ts';
import { OVERRIDE_CAP } from './repo-override-cap.ts';

beforeAll(setupActionFixture);

const HOUR_MS = 3_600_000;
const slotOf = async (monitorId: string) =>
  (
    await first<{ count: number }>(
      kit.env.DB,
      'SELECT count FROM counters WHERE key = ? AND window_start = ?',
      [`scan:ovr:s:${monitorId}`, kit.clock.now() - (kit.clock.now() % HOUR_MS)],
    )
  )?.count ?? 0;
const audits = async (of: string) =>
  (
    await first<{ n: number }>(
      kit.env.DB,
      "SELECT count(*) AS n FROM audit_log WHERE action = 'scan.override' AND detail LIKE ?",
      [`%${of}%`],
    )
  )?.n;

async function held() {
  const tpl = await accessTemplate();
  const gym = await trackedZone({ occupancy: 'enforce' });
  const rig = await doorAndMonitor(tpl, [gym], {});
  const pass = await kit.scanPass(tpl, { plan: 'gold' });
  await scanAt(rig.door, pass);
  kit.clock.advance(5 * MINUTE);
  await rig.bind();
  const hold = (await scanAt(rig.door, pass)).scanId as string;
  return { tpl, hold, ...rig };
}

describe('the override cap slot and its audit', () => {
  it('audits a winning override once, takes one slot, and the repeat takes none', async () => {
    const r = await held();
    expect((await overrideAs(r.monitor.headers, r.hold)).status).toBe(200);
    expect(await audits(r.hold)).toBe(1);
    expect(await slotOf(r.monitor.id)).toBe(1);
    expect((await overrideAs(r.monitor.headers, r.hold)).status).toBe(409);
    expect(await audits(r.hold)).toBe(1);
    expect(await slotOf(r.monitor.id)).toBe(1);
  });

  it('gives the slot back and writes no audit when the override is held for approval', async () => {
    const tpl = await accessTemplate();
    const rig = await doorAndMonitor(tpl, [], { role: 'door' });
    const pass = await kit.scanPass(tpl, { plan: 'guest', visits: 1 });
    await scanAt(rig.door, pass);
    kit.clock.advance(3 * HOUR);
    await rig.bind();
    const refused = await scanAt(rig.door, pass);
    const res = await bodyOf(await overrideAs(rig.monitor.headers, refused.scanId));
    expect(res).toMatchObject({ kind: 'heads_up', reason: 'needs_approval' });
    expect(await slotOf(rig.monitor.id)).toBe(0);
    expect(await audits(refused.scanId as string)).toBe(0);
  });

  it('gives the slot back when the override fails', async () => {
    const r = await held();
    const res = await overrideAs(r.monitor.headers, r.hold, {
      approval: { staffId: 'nobody', pin: '0000' },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await slotOf(r.monitor.id)).toBe(0);
    expect(await audits(r.hold)).toBe(0);
  });

  it('at one slot left, two parallel overrides give one ok and one 429', async () => {
    const r = await held();
    const now = kit.clock.now();
    await run(kit.env.DB, 'INSERT INTO counters (key, window_start, count) VALUES (?, ?, ?)', [
      `scan:ovr:s:${r.monitor.id}`,
      now - (now % HOUR_MS),
      OVERRIDE_CAP - 1,
    ]);
    const both = await Promise.all([
      overrideAs(r.monitor.headers, r.hold),
      overrideAs(r.monitor.headers, r.hold),
    ]);
    expect(both.map((x) => x.status).sort()).toEqual([200, 429]);
    expect(await slotOf(r.monitor.id)).toBe(OVERRIDE_CAP);
  });
});
