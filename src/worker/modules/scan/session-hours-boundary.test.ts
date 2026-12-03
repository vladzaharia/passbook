import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { DEFAULT_SETTINGS } from './dto-console.ts';
import { type TagScanFixture, tagScanFixture } from './tags-scan-test-fixtures.ts';

const WED = '{"wed":["08:00-22:00"]}';
// June 2026, from the kit's clock: the 3rd is a Wednesday.
const at = (d: number, h: number, m = 0) => Date.UTC(2026, 5, d, h, m);

let f: TagScanFixture;
beforeAll(async () => {
  f = await tagScanFixture();
});

const status = async (headers: Record<string, string>) =>
  (await f.kit.post(headers, '/tags/inspect', { tag: f.read() })).status;

describe('hours open or closed is computed from config and the clock', () => {
  it('flips at the boundaries with the cron never run and hours_next_at stale', async () => {
    const s = await f.desk();
    const id = await f.workspace(
      f.kit,
      s,
      { templateIds: [f.tpl] },
      { ...DEFAULT_SETTINGS, roleWithoutSignIn: 'desk' },
    );
    // A bookmark far in the future: if the door path read it, it would stay on its first answer.
    await run(
      f.kit.env.DB,
      'UPDATE scanning_sessions SET hours = ?, hours_next_at = ? WHERE id = ?',
      [WED, at(30, 0), id],
    );
    f.kit.clock.set(at(3, 7, 59));
    expect(await status(s.headers)).toBe(403);
    f.kit.clock.set(at(3, 8, 1));
    expect(await status(s.headers)).toBe(200);
    f.kit.clock.set(at(3, 22, 1));
    expect(await status(s.headers)).toBe(403);
  });
});
