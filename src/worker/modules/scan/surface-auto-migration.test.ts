import { beforeAll, describe, expect, it } from 'vitest';
import migration from '../../../../migrations/0486_scan_surface_auto.sql?raw';
import { all, run } from '../../platform/db.ts';
import { type SessionLiveFixtures, sessionLiveFixtures } from './session-live-test-fixtures.ts';

let fixtures: SessionLiveFixtures;
beforeAll(async () => {
  fixtures = await sessionLiveFixtures();
});

describe('0473 surface auto', () => {
  it('keeps a Console as Console and turns every other auto layout, a wide-tablet kiosk included, into Handheld', async () => {
    const { kit, parent, child } = fixtures;
    const session = await parent('Auto surface');
    const ids = [
      (await child(session.id, 'Auto console')).id,
      (await child(session.id, 'Auto handheld')).id,
      (await child(session.id, 'Pinned console')).id,
      (await child(session.id, 'Auto desk')).id,
      (await child(session.id, 'Auto customer')).id,
      (await child(session.id, 'Pinned phone')).id,
      (await child(session.id, 'Auto kiosk')).id,
    ];
    const set = (id: string | undefined, surface: string, effective: string) =>
      run(
        kit.env.DB,
        'UPDATE scanning_devices SET surface=?, effective_surface=? WHERE scanner_id=?',
        [surface, effective, id],
      );
    await set(ids[0], 'auto', 'operator');
    await set(ids[1], 'auto', 'phone');
    await set(ids[2], 'operator', 'operator');
    await set(ids[3], 'auto', 'desk');
    await set(ids[4], 'auto', 'customer');
    await set(ids[5], 'phone', 'phone');
    await set(ids[6], 'auto', 'operator');
    await run(kit.env.DB, "UPDATE scanners SET device_role='kiosk' WHERE id=?", [ids[6]]);
    const steps = migration
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');
    await kit.env.DB.exec(steps.replace(/\s+/g, ' ').trim());
    const rows = await all<{ scanner_id: string; surface: string }>(
      kit.env.DB,
      `SELECT scanner_id, surface FROM scanning_devices WHERE scanner_id IN (${ids.map(() => '?').join(',')})`,
      ids,
    );
    const byId = new Map(rows.map((r) => [r.scanner_id, r.surface]));
    expect(ids.map((id) => byId.get(id))).toEqual([
      'operator',
      'phone',
      'operator',
      'phone',
      'phone',
      'phone',
      'phone',
    ]);
    const left = await all(
      kit.env.DB,
      "SELECT scanner_id FROM scanning_devices WHERE surface='auto'",
    );
    expect(left).toEqual([]);
  });
});
