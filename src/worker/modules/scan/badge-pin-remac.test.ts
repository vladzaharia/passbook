import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { staffPinsOnRoot } from '../status/repo.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';

let t: BadgeKit;
beforeAll(async () => {
  t = await badgeKit();
});

const setBadgePin = (staffId: string, version: number | null) =>
  run(
    t.db,
    `UPDATE scan_staff SET badge_pin_hash = 'hash', badge_pin_set_at = 1, badge_pin_mac_version = ? WHERE id = ?`,
    [version, staffId],
  );

// The retire-key gate and the status check count PINs still on an old MAC root; a badge PIN is a PIN.
describe('PINs on a MAC root include the personal badge PIN', () => {
  it('counts a badge PIN made under the root, beside the staff PIN', async () => {
    const staff = await t.kit.staff('door');
    const before = await staffPinsOnRoot(t.db, 2, 1);
    await run(t.db, 'UPDATE scan_staff SET pin_mac_version = 2 WHERE id = ?', [staff.id]);
    const withStaffPin = await staffPinsOnRoot(t.db, 2, 1);
    await setBadgePin(staff.id, 2);
    expect(withStaffPin).toBe(before + 1);
    expect(await staffPinsOnRoot(t.db, 2, 1)).toBe(withStaffPin + 1);
  });

  it('counts a badge PIN with no recorded version as the oldest root', async () => {
    const staff = await t.kit.staff('desk');
    await run(t.db, 'UPDATE scan_staff SET pin_mac_version = 3 WHERE id = ?', [staff.id]);
    const before = await staffPinsOnRoot(t.db, 1, 1);
    await setBadgePin(staff.id, null);
    expect(await staffPinsOnRoot(t.db, 1, 1)).toBe(before + 1);
  });

  it('does not count a badge PIN that is not set', async () => {
    const staff = await t.kit.staff('desk');
    await run(t.db, 'UPDATE scan_staff SET pin_mac_version = 3 WHERE id = ?', [staff.id]);
    const before = await staffPinsOnRoot(t.db, 1, 1);
    await run(t.db, 'UPDATE scan_staff SET badge_pin_mac_version = 1 WHERE id = ?', [staff.id]);
    expect(await staffPinsOnRoot(t.db, 1, 1)).toBe(before);
  });
});
