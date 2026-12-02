import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanner } from '../../../../test/helpers/index.ts';
import { all, first } from '../../platform/db.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import {
  type BadgeChallengePurpose,
  consumeBadgeChallenge,
  createBadgeChallenge,
  listOpenBadgeChallenges,
  purgeBadgeChallenges,
} from './repo-badge-challenges.ts';

let t: BadgeKit;
beforeAll(async () => {
  t = await badgeKit();
});

const NOW = 1_000_000;
const TTL = 60_000;

async function made(
  options: { now?: number; ttlMs?: number; purpose?: BadgeChallengePurpose } = {},
) {
  const scanner = await t.kit.scanner();
  const staff = await t.kit.staff('door');
  const id = t.kit.fx.ids.id();
  const created = await createBadgeChallenge(t.db, t.kit.org.id, {
    id,
    scannerId: scanner.id,
    staffId: staff.id,
    badgeId: null,
    purpose: options.purpose ?? 'sign_in',
    factor: 'static',
    now: options.now ?? NOW,
    ttlMs: options.ttlMs ?? TTL,
  });
  return { id, scanner, staff, created };
}
const take = (
  c: { id: string; scanner: { id: string }; staff: { id: string } },
  over: { now?: number; purpose?: BadgeChallengePurpose; scannerId?: string; orgId?: string } = {},
) =>
  consumeBadgeChallenge(t.db, over.orgId ?? t.kit.org.id, {
    id: c.id,
    scannerId: over.scannerId ?? c.scanner.id,
    purpose: over.purpose ?? 'sign_in',
    now: over.now ?? NOW + 1,
    staffId: c.staff.id,
    requestHash: null,
  });
const consumedAt = async (id: string) =>
  (
    await first<{ consumed_at: number | null }>(
      t.db,
      'SELECT consumed_at FROM scan_badge_challenges WHERE id = ?',
      [id],
    )
  )?.consumed_at;

describe('a challenge is single use', () => {
  it('returns its own row once, then nothing', async () => {
    const c = await made();
    expect(await take(c)).toMatchObject({ id: c.id, staffId: c.staff.id, scannerId: c.scanner.id });
    expect(await take(c)).toBeNull();
  });

  it('records the consume time on success', async () => {
    const c = await made();
    await take(c, { now: NOW + 5 });
    expect(await consumedAt(c.id)).toBe(NOW + 5);
  });

  it('is left unconsumed by a refused attempt', async () => {
    const c = await made();
    await take(c, { purpose: 'step_up' });
    expect(await consumedAt(c.id)).toBeNull();
    expect(await take(c)).not.toBeNull();
  });

  it('yields exactly one success to two concurrent consumers', async () => {
    const c = await made();
    const results = await Promise.all([take(c), take(c), take(c)]);
    expect(results.filter((r) => r !== null)).toHaveLength(1);
  });

  it('yields exactly one success when consumers share a batch', async () => {
    const c = await made();
    const statement = () =>
      t.db
        .prepare(
          `UPDATE scan_badge_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND expires_at > ? RETURNING id`,
        )
        .bind(NOW + 1, c.id, NOW + 1);
    const out = await t.db.batch([statement(), statement()]);
    expect(out.map((r) => r.results.length).sort()).toEqual([0, 1]);
  });
});

describe('the expiry boundary', () => {
  it('sets the expiry to now plus the ttl', async () => {
    const c = await made();
    expect(c.created.expiresAt).toBe(NOW + TTL);
  });

  it.each([
    ['one ms before', NOW + TTL - 1, true],
    ['at', NOW + TTL, false],
    ['one ms after', NOW + TTL + 1, false],
  ])('consuming %s the expiry', async (_name, at, ok) => {
    const c = await made();
    expect((await take(c, { now: at })) !== null).toBe(ok);
  });

  it('refuses a ttl of zero or less', async () => {
    await expect(made({ ttlMs: 0 })).rejects.toThrow();
    await expect(made({ ttlMs: -5 })).rejects.toThrow();
  });
});

describe('a challenge belongs to its device, purpose and org', () => {
  it('is not taken by another scanner', async () => {
    const c = await made();
    const other = await t.kit.scanner();
    expect(await take(c, { scannerId: other.id })).toBeNull();
  });

  it.each(['step_up', 'override'] as const)('is not taken for the %s purpose', async (purpose) => {
    const c = await made();
    expect(await take(c, { purpose })).toBeNull();
  });

  it('is not taken through another org', async () => {
    const c = await made();
    expect(await take(c, { orgId: t.foreignOrg.id })).toBeNull();
  });

  it('keeps the staff member it was made for in the returned row', async () => {
    const c = await made();
    const other = await t.kit.staff('desk');
    const row = await take(c);
    expect(row?.staffId).toBe(c.staff.id);
    expect(row?.staffId).not.toBe(other.id);
  });
});

describe('purge and list', () => {
  it('purges the org rows that expired, used or not, and no others', async () => {
    const org = t.kit.org;
    const old = await made({ now: 10, ttlMs: 10 });
    const used = await made({ now: 10, ttlMs: 10 });
    await take(used, { now: 12 });
    const live = await made({ now: 10, ttlMs: 1000 });
    const foreignScanner = await makeScanner(t.kit.fx, { orgId: t.foreignOrg.id });
    const foreign = t.kit.fx.ids.id();
    await createBadgeChallenge(t.db, t.foreignOrg.id, {
      id: foreign,
      scannerId: foreignScanner.id,
      staffId: null,
      badgeId: null,
      purpose: 'sign_in',
      factor: null,
      now: 10,
      ttlMs: 10,
    });
    expect(await purgeBadgeChallenges(t.db, org.id, 20)).toBeGreaterThanOrEqual(2);
    const left = (
      await all<{ id: string }>(
        t.db,
        'SELECT id FROM scan_badge_challenges WHERE id IN (?, ?, ?, ?)',
        [old.id, used.id, live.id, foreign],
      )
    )
      .map((r) => r.id)
      .sort();
    expect(left).toEqual([live.id, foreign].sort());
  });

  it('purges a row exactly at the cutoff', async () => {
    const c = await made({ now: 100, ttlMs: 50 });
    await purgeBadgeChallenges(t.db, t.kit.org.id, 149);
    expect(
      await first(t.db, 'SELECT id FROM scan_badge_challenges WHERE id = ?', [c.id]),
    ).not.toBeNull();
    await purgeBadgeChallenges(t.db, t.kit.org.id, 150);
    expect(
      await first(t.db, 'SELECT id FROM scan_badge_challenges WHERE id = ?', [c.id]),
    ).toBeNull();
  });

  it('lists only the open challenges of one device', async () => {
    const c = await made();
    const used = await made();
    await take(used);
    const expired = await made({ now: 1, ttlMs: 2 });
    const open = await listOpenBadgeChallenges(t.db, t.kit.org.id, c.scanner.id, NOW);
    expect(open.map((r) => r.id)).toEqual([c.id]);
    expect(await listOpenBadgeChallenges(t.db, t.kit.org.id, used.scanner.id, NOW)).toEqual([]);
    expect(await listOpenBadgeChallenges(t.db, t.kit.org.id, expired.scanner.id, NOW)).toEqual([]);
    expect(await listOpenBadgeChallenges(t.db, t.foreignOrg.id, c.scanner.id, NOW)).toEqual([]);
  });
});
