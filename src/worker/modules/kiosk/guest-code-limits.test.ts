import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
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

  it('caps the org per local day in its time zone, and the day rolls over at local midnight', async () => {
    const org = kit.org.id;
    await run(kit.env.DB, 'DELETE FROM counters WHERE key LIKE ?', ['guest-code:%']);
    // Zone unset: America/Los_Angeles. Fill the day just under the cap.
    const seed = await countGuestCodeRotate(kit.ctx, org, { type: 'user', id: 'seed' }).then(() =>
      first<{ window_start: number }>(
        kit.env.DB,
        'SELECT window_start FROM counters WHERE key = ?',
        [`guest-code:org:${org}`],
      ),
    );
    const start = seed?.window_start as number;
    const now = kit.clock.now();
    expect(start).toBeLessThanOrEqual(now);
    expect(now - start).toBeLessThan(25 * 3600 * 1000);
    await run(kit.env.DB, 'UPDATE counters SET count = ? WHERE key = ?', [
      ORG_ROTATES_PER_DAY,
      `guest-code:org:${org}`,
    ]);
    expect(await code(() => countGuestCodeRotate(kit.ctx, org, { type: 'user', id: 'a' }))).toBe(
      '429:RATE_LIMITED',
    );
    kit.clock.advance(24 * 3600 * 1000 + 3600 * 1000);
    await countGuestCodeRotate(kit.ctx, org, { type: 'user', id: 'a' });
  });
});
