import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../../platform/db.ts';
import { kit, setupActionFixture } from '../act-test-fixtures.ts';
import { key } from '../test-kit.ts';
import {
  DISPLAY_TPL,
  personInside,
  presenceOf,
  station,
  trackedZone,
  useKit,
} from './whos-in-test-fixtures.ts';

let tpl: string;
beforeAll(async () => {
  await setupActionFixture();
  useKit(kit);
  tpl = await kit.scanTemplate('Gym cap', DISPLAY_TPL as never);
});

const slotOf = async (scannerId: string) => {
  const now = kit.clock.now();
  const row = await first<{ count: number }>(
    kit.env.DB,
    'SELECT count FROM counters WHERE key = ? AND window_start = ?',
    [`scan:ovr:s:${scannerId}`, now - (now % 3_600_000)],
  );
  return row?.count ?? 0;
};

describe('mark as out and the cap slot', () => {
  it('takes one slot for an exit and gives it back on a NOT_INSIDE conflict', async () => {
    const pool = await trackedZone();
    const place = `zone:${pool.id}`;
    const p = await personInside(tpl, 'Slot', [place]);
    const s = await station([tpl], [pool.id]);
    const out = () =>
      kit.post(s.headers, '/mark-out', { idempotencyKey: key(), passId: p.id, place });
    expect((await out()).status).toBe(200);
    expect((await presenceOf(p.id, place))[0]?.state).not.toBe('in');
    expect(await slotOf(s.scanner.id)).toBe(1);
    const again = await out();
    expect(again.status).toBe(409);
    expect(await again.text()).toContain('NOT_INSIDE');
    expect(await slotOf(s.scanner.id)).toBe(1);
  });
});
