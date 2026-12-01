import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { consumeBadgeChallenge, createBadgeChallenge } from './repo-badge-challenges.ts';
import { getBadgePin } from './repo-badge-pin.ts';
import { badgePinMisses, recordBadgePinMiss } from './repo-badge-pin-counters.ts';
import {
  countActiveBadges,
  endStaffBadge,
  findActiveBadgeByPass,
  linkStaffBadge,
  listStaffBadges,
} from './repo-staff-badges.ts';
import { hashBadgePin, hashPin } from './staff-pin-hash.ts';
import { type ScanKit, setupScanKit, startScanCredentialTransfer } from './test-kit.ts';

let kit: ScanKit;
let templateId: string;
beforeAll(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Badge template', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
});

const db = () => kit.env.DB;
const epoch = async (staffId: string) =>
  (
    await first<{ auth_epoch: number }>(db(), 'SELECT auth_epoch FROM scan_staff WHERE id = ?', [
      staffId,
    ])
  )?.auth_epoch ?? -1;
const link = async (staffId: string, passId: string) =>
  linkStaffBadge(db(), kit.org.id, {
    id: kit.fx.ids.id(),
    staffId,
    passId,
    mode: 'live',
    createdByUserId: null,
    now: kit.fx.clock.now(),
  });

describe('scan_staff_badges', () => {
  it('links, lists, finds by pass, ends, and bumps the epoch each time', async () => {
    const staff = await kit.staff('door');
    const pass = await kit.scanPass(templateId, {}, { holderEmail: 'a@example.test' });
    const before = await epoch(staff.id);
    expect(await link(staff.id, pass.id)).toEqual({ ok: true });
    expect(await epoch(staff.id)).toBe(before + 1);
    const found = await findActiveBadgeByPass(db(), kit.org.id, pass.id);
    expect(found?.templateName).toBe('Badge template');
    expect(await countActiveBadges(db(), kit.org.id, staff.id)).toBe(1);
    expect(await link((await kit.staff('door')).id, pass.id)).toEqual({
      ok: false,
      refusal: 'pass_linked',
    });
    if (!found) throw new Error('missing');
    const end = (now: number) =>
      endStaffBadge(db(), kit.org.id, { id: found.id, cause: 'unlinked', now });
    expect(await end(5)).toBe(true);
    expect(await end(6)).toBe(false);
    expect(await epoch(staff.id)).toBe(before + 2);
    expect(await listStaffBadges(db(), kit.org.id, staff.id)).toEqual([]);
    expect(await listStaffBadges(db(), kit.org.id, staff.id, { includeEnded: true })).toHaveLength(
      1,
    );
  });

  it('allows three active links per person', async () => {
    const staff = await kit.staff('door');
    for (let i = 0; i < 3; i++)
      expect(await link(staff.id, (await kit.scanPass(templateId)).id)).toEqual({ ok: true });
    expect(await link(staff.id, (await kit.scanPass(templateId)).id)).toEqual({
      ok: false,
      refusal: 'staff_limit',
    });
  });

  it('a holder change ends the link', async () => {
    const staff = await kit.staff('door');
    const pass = await kit.scanPass(templateId, {}, { holderEmail: 'b@example.test' });
    await link(staff.id, pass.id);
    await startScanCredentialTransfer(kit, pass.id);
    const [ended] = await listStaffBadges(db(), kit.org.id, staff.id, { includeEnded: true });
    expect(ended?.endCause).toBe('holder_changed');
  });
});

describe('badge PIN and challenges', () => {
  it('a set and a reset bump the epoch; the badge hash differs from the staff hash', async () => {
    const staff = await kit.staff('door');
    const before = await epoch(staff.id);
    const hash = await hashBadgePin(kit.env, staff.id, '135790');
    expect(hash).not.toBe(await hashPin(kit.env, staff.id, '135790'));
    // The trigger fires on any writer; the grant builders are BL5's to commit.
    await db()
      .prepare('UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = 9 WHERE id = ?')
      .bind(hash, staff.id)
      .run();
    expect((await getBadgePin(db(), kit.org.id, staff.id))?.hash).toBe(hash);
    await db()
      .prepare('UPDATE scan_staff SET badge_pin_hash = NULL, badge_pin_set_at = NULL WHERE id = ?')
      .bind(staff.id)
      .run();
    expect(await epoch(staff.id)).toBeGreaterThanOrEqual(before + 2);
  });

  it('a challenge is single use and expires', async () => {
    const scanner = await kit.scanner();
    const make = (id: string) =>
      createBadgeChallenge(db(), kit.org.id, {
        id,
        scannerId: scanner.id,
        staffId: null,
        badgeId: null,
        purpose: 'sign_in',
        factor: 'static',
        now: 1000,
        ttlMs: 60_000,
      });
    const use = (id: string, now: number) =>
      consumeBadgeChallenge(db(), kit.org.id, {
        id,
        scannerId: scanner.id,
        purpose: 'sign_in',
        now,
      });
    await make('c1');
    expect(await use('c1', 2000)).not.toBeNull();
    expect(await use('c1', 2001)).toBeNull();
    await make('c2');
    expect(await use('c2', 61_000)).toBeNull();
  });

  it('badge counters are their own', async () => {
    const scanner = await kit.scanner();
    const staff = await kit.staff('door');
    const subject = { orgId: kit.org.id, scannerId: scanner.id, staffId: staff.id };
    for (let i = 0; i < 5; i++) await recordBadgePinMiss(db(), subject, 1_000_000);
    expect((await badgePinMisses(db(), subject, 1_000_000)).retryAfterMs).toBeGreaterThan(0);
    const staffKeys = await first<{ n: number }>(
      db(),
      "SELECT COUNT(*) AS n FROM counters WHERE key LIKE 'scan:pin:%'",
    );
    expect(staffKeys?.n ?? 0).toBe(0);
  });
});
