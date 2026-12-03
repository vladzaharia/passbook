import { beforeAll, describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import { CLEAR_STAFF_BINDING } from './staff-binding-clear.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';

/** Stamped by an unbind rather than cleared by it. */
const STAMPED_BY_UNBIND = ['staff_ended_by', 'staff_ended_at'];

let kit: ScanKit;
beforeAll(async () => {
  kit = await setupScanKit();
});

describe('CLEAR_STAFF_BINDING', () => {
  it('lists every staff_* column of scanners an unbind must null', async () => {
    const cols = await all<{ name: string }>(kit.env.DB, 'PRAGMA table_info(scanners)', []);
    const staff = cols
      .map((c) => c.name)
      .filter((n) => n.startsWith('staff_') && !STAMPED_BY_UNBIND.includes(n))
      .sort();
    expect(Object.keys(CLEAR_STAFF_BINDING).sort()).toEqual(staff);
  });
});
