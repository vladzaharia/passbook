import { beforeAll, describe, expect, it } from 'vitest';
import { grantedBatch } from '../../platform/authority.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { adminGrant } from './repo-admin-grant.ts';
import { addBadgePinClear, addBadgePinSet, getBadgePin } from './repo-badge-pin.ts';

let t: BadgeKit;
beforeAll(async () => {
  t = await badgeKit();
});

const NOW = 1_000_000;
const pinGrant = async (staffId: string) =>
  adminGrant(
    t.kit.ctx,
    'org.scan.staff.badge_pin',
    t.adminId,
    await t.authorityIn('live'),
    t.kit.org.id,
    [],
    undefined,
    staffId,
  );

describe('the personal PIN builders commit through a real grant', () => {
  it('sets and clears the PIN, each moving the epoch', async () => {
    const staff = await t.kit.staff('door');
    const start = await t.epoch(staff.id);

    const set = await pinGrant(staff.id);
    addBadgePinSet(set, { staffId: staff.id, hash: 'h', macVersion: 1, now: NOW });
    await grantedBatch(t.db, [set]);
    expect(await getBadgePin(t.db, t.kit.org.id, staff.id)).toEqual({
      hash: 'h',
      setAt: NOW,
      macVersion: 1,
    });
    expect(await t.epoch(staff.id)).toBeGreaterThan(start);

    const mid = await t.epoch(staff.id);
    const clear = await pinGrant(staff.id);
    addBadgePinClear(clear, { staffId: staff.id, now: NOW + 1 });
    await grantedBatch(t.db, [clear]);
    expect(await getBadgePin(t.db, t.kit.org.id, staff.id)).toEqual({
      hash: null,
      setAt: null,
      macVersion: null,
    });
    expect(await t.epoch(staff.id)).toBeGreaterThan(mid);
  });

  it('refuses a PIN without a MAC root version', async () => {
    const staff = await t.kit.staff('door');
    const g = await pinGrant(staff.id);
    const input = { staffId: staff.id, hash: 'h', macVersion: null, now: NOW };
    // @ts-expect-error a null version is refused at the type and at run time
    expect(() => addBadgePinSet(g, input)).toThrow(/macVersion/);
  });
});
