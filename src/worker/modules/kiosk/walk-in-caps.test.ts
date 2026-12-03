import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { reserveWalkIn, WALK_INS_PER_10_MIN, WALK_INS_PER_DAY } from './walk-in-caps.ts';

let kit: ScanKit;
beforeEach(async () => {
  kit = await setupScanKit();
});

describe('walk-in day cap', () => {
  it('rolls at local midnight in the org zone (Los Angeles), not at UTC midnight', async () => {
    await run(
      kit.env.DB,
      'INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES (?, ?, ?, 1)',
      [`org:${kit.org.id}`, 'org.timeZone', JSON.stringify('America/Los_Angeles')],
    );
    clearSettingsCache(kit.env.DB);
    const id = 'device-1';
    // 03:00 UTC is 20:00 the evening before in Los Angeles.
    const start = Date.UTC(2026, 5, 10, 3, 0);
    for (let i = 0; i < WALK_INS_PER_DAY; i++) {
      kit.clock.set(start + Math.floor(i / WALK_INS_PER_10_MIN) * 11 * 60_000);
      expect(await reserveWalkIn(kit.ctx, kit.org.id, id)).not.toBeNull();
    }
    // 06:55 UTC is 23:55 in Los Angeles: still the same local day, capped.
    kit.clock.set(Date.UTC(2026, 5, 10, 6, 55));
    expect(await reserveWalkIn(kit.ctx, kit.org.id, id)).toBeNull();
    // 07:05 UTC is 00:05 in Los Angeles: a new local day.
    kit.clock.set(Date.UTC(2026, 5, 10, 7, 5));
    expect(await reserveWalkIn(kit.ctx, kit.org.id, id)).not.toBeNull();
  });
});
