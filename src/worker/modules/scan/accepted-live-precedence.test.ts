import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { readKindOf } from './accepted.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import type { ScanActor } from './guard.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { key } from './test-kit.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const CHECK_IN = { id: 'check_in', label: 'Check in', kind: 'check_in' } as const;
const STALE_MS = 40 * 600_000;

async function door() {
  const tpl = await kit.scanTemplate('Precedence', { actions: [CHECK_IN] });
  const scanner = await kit.scanner({ templateIds: [tpl] });
  return { tpl, headers: scanner.headers };
}

describe('a rolling-shaped read is judged as a LiveCode first', () => {
  it.each(['barcode', 'serial', 'lookup', 'print', 'scan_code'] as const)(
    'classes it live whatever matched it (%s)',
    async (matchedBy) => {
      const { tpl } = await door();
      const pass = await kit.scanPass(tpl);
      const seeded = await seedRolling(kit, pass);
      const input = { code: await seeded.code('G', kit.clock.now() - STALE_MS), method: 'manual' };
      expect(readKindOf({} as ScanActor, input as never, matchedBy)).toBe('live');
    },
  );
});

describe('/resolve counts an expired LiveCode as a miss', () => {
  it('reaches the miss limit and is then refused', async () => {
    const { tpl, headers } = await door();
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    const stale = await seeded.code('G', kit.clock.now() - STALE_MS);
    let last = 0;
    for (let i = 0; i < 40 && last !== 429; i++)
      last = (
        await kit.post(headers, '/resolve', {
          idempotencyKey: key(),
          input: { code: stale, method: 'camera' },
          clientTs: kit.clock.now(),
        })
      ).status;
    expect(last).toBe(429);
  });
});
