import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import type { ScanActor } from './actor.ts';
import { getScanner } from './repo-device.ts';
import { setScanEpochs } from './scan-epochs.ts';
import { staffChanged } from './stale-read.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
beforeEach(async () => {
  kit = await setupScanKit();
});

describe('a signed-in person on a device, by its own limits', () => {
  it('ends a kiosk binding idle for 90 s, but not a scanner binding', async () => {
    const templateId = await kit.scanTemplate('Gym', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
    const staff = await kit.staff('desk');
    const outcome = async (kiosk: boolean) => {
      const dev = kiosk
        ? await pairKiosk(kit, templateId)
        : await kit.scanner({ templateIds: [templateId] });
      const now = kit.clock.now();
      await run(
        kit.env.DB,
        'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ? WHERE id = ?',
        [staff.id, now - 120_000, now - 90_000, dev.id],
      );
      const scanner = await getScanner(kit.env.DB, dev.id);
      const row = await kit.env.DB.prepare('SELECT auth_epoch FROM scan_staff WHERE id = ?')
        .bind(staff.id)
        .first<{ auth_epoch: number }>();
      const actor = {
        principal: 'scanner',
        terminal: false,
        orgId: kit.org.id,
        scanner,
        staff: { id: staff.id },
      } as unknown as ScanActor;
      setScanEpochs(actor, { staff: { id: staff.id, auth: row?.auth_epoch ?? 0 }, events: {} });
      return staffChanged(kit.ctx, actor);
    };
    expect(await outcome(false)).toBe(false);
    expect(await outcome(true)).toBe(true);
  });
});
