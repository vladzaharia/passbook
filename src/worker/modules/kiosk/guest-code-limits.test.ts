import { beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/factories.ts';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import { first, run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { localMidnight } from '../usage/periods.ts';
import { ACTOR_ROTATES, countGuestCodeRotate, ORG_ROTATES_PER_DAY } from './guest-code-limits.ts';

let kit: ScanKit;
const user = { type: 'user', id: 'u-limits' } as const;
beforeAll(async () => {
  kit = await setupScanKit();
}, 30_000);

const code = async (fn: () => Promise<unknown>) =>
  fn().then(
    () => null,
    (e: { code?: string; status?: number }) => `${e.status}:${e.code}`,
  );

describe('countGuestCodeRotate', () => {
  it('allows 30 per actor per 10 minutes, then 429, and a later window opens again', async () => {
    const org = kit.org.id;
    for (let i = 0; i < ACTOR_ROTATES; i++) await countGuestCodeRotate(kit.ctx, org, user);
    expect(await code(() => countGuestCodeRotate(kit.ctx, org, user))).toBe('429:RATE_LIMITED');
    await countGuestCodeRotate(kit.ctx, org, { type: 'user', id: 'someone-else' });
    kit.clock.advance(10 * 60 * 1000);
    await countGuestCodeRotate(kit.ctx, org, user);
  });

  it('refuses an actor without an id', async () => {
    expect(
      await code(() => countGuestCodeRotate(kit.ctx, kit.org.id, { type: 'system', id: null })),
    ).toBe('500:GUEST_CODE_ACTOR_MISSING');
  });

  const orgKey = () => `guest-code:org:${kit.org.id}`;
  const windowStart = async () =>
    (
      await first<{ window_start: number }>(
        kit.env.DB,
        'SELECT window_start FROM counters WHERE key = ? ORDER BY window_start DESC LIMIT 1',
        [orgKey()],
      )
    )?.window_start;
  const rotate = (id: string) => countGuestCodeRotate(kit.ctx, kit.org.id, { type: 'user', id });
  const fillDay = () =>
    run(kit.env.DB, 'UPDATE counters SET count = ? WHERE key = ?', [ORG_ROTATES_PER_DAY, orgKey()]);

  async function expectLocalDay(zone: string, y: number, m: number, d: number) {
    const start = localMidnight(y, m, d, zone);
    const next = localMidnight(y, m, d + 1, zone);
    await rotate('seed');
    expect(await windowStart()).toBe(start);
    await fillDay();
    expect(await code(() => rotate('a'))).toBe('429:RATE_LIMITED');
    kit.clock.set(next - 1);
    expect(await code(() => rotate('b'))).toBe('429:RATE_LIMITED');
    kit.clock.set(next);
    await rotate('c');
    expect(await windowStart()).toBe(next);
  }

  const prior = () =>
    first<{ value: string }>(
      kit.env.DB,
      "SELECT value FROM settings WHERE scope = ? AND key = 'org.timeZone'",
      [`org:${kit.org.id}`],
    );
  async function setZone(value: string | null) {
    const scope = `org:${kit.org.id}`;
    await run(kit.env.DB, "DELETE FROM settings WHERE scope = ? AND key = 'org.timeZone'", [scope]);
    if (value !== null)
      await run(
        kit.env.DB,
        "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'org.timeZone', ?, ?)",
        [scope, value, TEST_NOW],
      );
    clearSettingsCache(kit.env.DB);
  }
  async function inZone(value: string | null, at: number, check: () => Promise<void>) {
    const saved = (await prior())?.value ?? null;
    await run(kit.env.DB, 'DELETE FROM counters WHERE key LIKE ?', ['guest-code:%']);
    await setZone(value);
    try {
      kit.clock.set(at);
      await check();
    } finally {
      await setZone(saved);
    }
  }

  it('caps the org per local day in the default zone, rolling over at local midnight', async () => {
    expect(localMidnight(2026, 6, 1, 'UTC')).not.toBe(localMidnight(2026, 6, 1, DEFAULT_TIME_ZONE));
    await inZone(null, TEST_NOW, () => expectLocalDay(DEFAULT_TIME_ZONE, 2026, 6, 1));
  });

  it('uses the org time zone when one is set', async () => {
    // 13:00 UTC on 1 June is already 2 June in Auckland (UTC+12).
    await inZone(JSON.stringify('Pacific/Auckland'), TEST_NOW + 3600 * 1000, () =>
      expectLocalDay('Pacific/Auckland', 2026, 6, 2),
    );
  });
});
