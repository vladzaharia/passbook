import { beforeEach, describe, expect, it } from 'vitest';
import {
  type Fixtures,
  fixtures,
  makeEnv,
  makeOrg,
  makeScanner,
  makeScanStaff,
  TEST_NOW,
} from '../../../../test/helpers/index.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import {
  BADGE_PIN_DEVICE_WINDOW_MS,
  BADGE_PIN_MISSES_PER_DEVICE,
  BADGE_PIN_MISSES_PER_PERSON,
  BADGE_PIN_MISSES_PER_PERSON_DAY,
  BADGE_PIN_PERSON_DAY_MS,
  BADGE_PIN_PERSON_WINDOW_MS,
  badgePinMisses,
  reserveBadgePinAttempt,
} from './repo-badge-pin-counters.ts';
import { getStaffAdmin } from './repo-staff.ts';
import { checkPin } from './staff-pin.ts';
import { badgePinMatches, hashBadgePin, hashPin, pinMatches } from './staff-pin-hash.ts';

const kek = (byte: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(byte)));
let f: Fixtures;
let clock: ManualClock;
let orgId: string;
let scannerId: string;

beforeEach(async () => {
  clock = new ManualClock(TEST_NOW);
  f = fixtures(await makeEnv({ KEK_V1: kek(1) }), clock);
  orgId = (await makeOrg(f)).id;
  scannerId = (await makeScanner(f, { orgId })).id;
});

const subject = (staffId: string, scanner = scannerId, org = orgId) => ({
  orgId: org,
  scannerId: scanner,
  staffId,
});
// A window start well inside an hour so no aligned boundary falls mid-test.
const T0 = Math.floor(TEST_NOW / BADGE_PIN_PERSON_WINDOW_MS) * BADGE_PIN_PERSON_WINDOW_MS + 1000;

describe('the badge PIN hash', () => {
  it('differs from the staff hash of the same PIN', async () => {
    expect(await hashBadgePin(f.env, 's1', '482913')).not.toBe(
      await hashPin(f.env, 's1', '482913'),
    );
  });

  it('is not verified as a staff PIN, and the staff hash is not verified as a badge PIN', async () => {
    const badge = await hashBadgePin(f.env, 's1', '482913');
    const staff = await hashPin(f.env, 's1', '482913');
    expect(await pinMatches(f.env, 's1', '482913', badge)).toBe(false);
    expect(await badgePinMatches(f.env, 's1', '482913', staff)).toBe(false);
  });

  it('verifies the right PIN for the right person only', async () => {
    const stored = await hashBadgePin(f.env, 's1', '482913');
    expect(await badgePinMatches(f.env, 's1', '482913', stored)).toBe(true);
    expect(await badgePinMatches(f.env, 's1', '482914', stored)).toBe(false);
    expect(await badgePinMatches(f.env, 's2', '482913', stored)).toBe(false);
  });

  it('stores 64 hex characters that do not contain the PIN', async () => {
    const stored = await hashBadgePin(f.env, 's1', '482913');
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).not.toContain('482913');
  });

  it('accepts a hash under the previous root only while it is set', async () => {
    const before = { ...f.env, KEK_V2: kek(2) };
    const stored = await hashBadgePin(before, 's1', '4321');
    const during = { ...before, MAC_KEY_VERSION: '2', MAC_KEY_VERSION_PREVIOUS: '1' };
    const after = { ...before, MAC_KEY_VERSION: '2' };
    expect(await badgePinMatches(during, 's1', '4321', stored)).toBe(true);
    expect(await badgePinMatches(during, 's1', '4320', stored)).toBe(false);
    expect(await badgePinMatches(after, 's1', '4321', stored)).toBe(false);
  });
});

describe('badge PIN counters', () => {
  it('starts at zero and counts a miss on both counters', async () => {
    const s = subject('st1');
    expect(await badgePinMisses(f.env.DB, s, T0)).toEqual({
      device: 0,
      person: 0,
      day: 0,
      retryAfterMs: 0,
    });
    expect(await reserveBadgePinAttempt(f.env.DB, s, T0)).toEqual({
      reserved: true,
      device: 1,
      person: 1,
      day: 1,
      retryAfterMs: 0,
    });
  });

  it('locks the device at the limit and reports the wait to the window end', async () => {
    const s = subject('st1');
    for (let i = 1; i < BADGE_PIN_MISSES_PER_DEVICE; i++)
      await reserveBadgePinAttempt(f.env.DB, s, T0);
    const last = await reserveBadgePinAttempt(f.env.DB, s, T0);
    const windowEnd =
      Math.floor(T0 / BADGE_PIN_DEVICE_WINDOW_MS) * BADGE_PIN_DEVICE_WINDOW_MS +
      BADGE_PIN_DEVICE_WINDOW_MS;
    expect(last.device).toBe(BADGE_PIN_MISSES_PER_DEVICE);
    expect(last.retryAfterMs).toBe(windowEnd - T0);
  });

  it('resets when the device window turns over', async () => {
    const s = subject('st1');
    for (let i = 0; i < BADGE_PIN_MISSES_PER_DEVICE; i++)
      await reserveBadgePinAttempt(f.env.DB, s, T0);
    const next =
      Math.floor(T0 / BADGE_PIN_DEVICE_WINDOW_MS) * BADGE_PIN_DEVICE_WINDOW_MS +
      BADGE_PIN_DEVICE_WINDOW_MS;
    expect(await badgePinMisses(f.env.DB, s, next - 1)).toMatchObject({
      device: BADGE_PIN_MISSES_PER_DEVICE,
    });
    expect(await badgePinMisses(f.env.DB, s, next)).toMatchObject({ device: 0, retryAfterMs: 0 });
  });

  it('locks the person across devices at the person limit', async () => {
    const scanners = await Promise.all(Array.from({ length: 4 }, () => makeScanner(f, { orgId })));
    let last = await badgePinMisses(f.env.DB, subject('st1'), T0);
    for (let i = 0; i < BADGE_PIN_MISSES_PER_PERSON; i++) {
      const sc = scanners[i % scanners.length]?.id ?? scannerId;
      last = await reserveBadgePinAttempt(f.env.DB, subject('st1', sc), T0);
    }
    expect(last.person).toBe(BADGE_PIN_MISSES_PER_PERSON);
    expect(last.device).toBeLessThan(BADGE_PIN_MISSES_PER_DEVICE + 1);
    const fresh = await makeScanner(f, { orgId });
    expect(
      (await badgePinMisses(f.env.DB, subject('st1', fresh.id), T0)).retryAfterMs,
    ).toBeGreaterThan(0);
  });

  it('locks the person for the day after the daily cap, whatever the hour', async () => {
    const day0 = Math.floor(TEST_NOW / BADGE_PIN_PERSON_DAY_MS) * BADGE_PIN_PERSON_DAY_MS + 1000;
    const hourMs = BADGE_PIN_PERSON_WINDOW_MS;
    const perHour = BADGE_PIN_MISSES_PER_PERSON;
    for (let n = 0; n < BADGE_PIN_MISSES_PER_PERSON_DAY; n++) {
      const at = day0 + Math.floor(n / perHour) * hourMs + Math.floor((n % perHour) / 4) * 300_000;
      expect((await reserveBadgePinAttempt(f.env.DB, subject('st-day'), at)).reserved).toBe(true);
    }
    const next = day0 + 4 * hourMs;
    const refused = await reserveBadgePinAttempt(f.env.DB, subject('st-day'), next);
    expect(refused.reserved).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    expect((await reserveBadgePinAttempt(f.env.DB, subject('st-other'), next)).reserved).toBe(true);
  });

  it('counts per person, per device and per org', async () => {
    await reserveBadgePinAttempt(f.env.DB, subject('st1'), T0);
    const otherScanner = await makeScanner(f, { orgId });
    const otherOrg = await makeOrg(f);
    expect(await badgePinMisses(f.env.DB, subject('st2'), T0)).toMatchObject({
      device: 0,
      person: 0,
    });
    expect(await badgePinMisses(f.env.DB, subject('st1', otherScanner.id), T0)).toMatchObject({
      device: 0,
      person: 1,
    });
    expect(
      await badgePinMisses(f.env.DB, subject('st1', scannerId, otherOrg.id), T0),
    ).toMatchObject({ device: 0, person: 0 });
  });
});

describe('badge counters are separate from staff PIN counters', () => {
  /** Counter rows whose key starts with `prefix` and names this staff member. */
  const countersOf = async (prefix: string, staffId: string) =>
    (
      await all<{ key: string; count: number }>(f.env.DB, 'SELECT key, count FROM counters', [])
    ).filter((r) => r.key.startsWith(prefix) && r.key.includes(staffId));

  it('wrong staff PINs lock the staff path and leave the badge counters alone', async () => {
    const staff = await makeScanStaff(f, { orgId, pin: '111111' });
    const ctx = createServiceContext(f.env, { clock });
    for (let i = 0; i < 5; i++) {
      const row = await getStaffAdmin(f.env.DB, orgId, staff.id);
      await checkPin(ctx, { scannerId, orgId, staffId: staff.id, staff: row, pin: '000000' }).catch(
        () => undefined,
      );
    }
    expect((await countersOf('scan:pin:', staff.id))[0]?.count).toBeGreaterThanOrEqual(5);
    expect(await countersOf('scan:bpin', staff.id)).toEqual([]);
    expect(await badgePinMisses(f.env.DB, subject(staff.id), clock.now())).toMatchObject({
      device: 0,
      person: 0,
    });
  });

  it('wrong badge PINs lock the badge path and leave the staff counters alone', async () => {
    const staff = await makeScanStaff(f, { orgId, pin: '111111' });
    for (let i = 0; i < BADGE_PIN_MISSES_PER_DEVICE; i++)
      await reserveBadgePinAttempt(f.env.DB, subject(staff.id), clock.now());
    expect(
      (await badgePinMisses(f.env.DB, subject(staff.id), clock.now())).retryAfterMs,
    ).toBeGreaterThan(0);
    expect(await countersOf('scan:pin', staff.id)).toEqual([]);
    const row = await getStaffAdmin(f.env.DB, orgId, staff.id);
    await expect(
      checkPin(createServiceContext(f.env, { clock }), {
        scannerId,
        orgId,
        staffId: staff.id,
        staff: row,
        pin: '111111',
      }),
    ).resolves.toBeUndefined();
  });
});
