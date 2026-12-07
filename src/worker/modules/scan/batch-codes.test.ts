import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import { batch, batchOf, item, LIST, ticketTemplate } from './offline-test-fixtures.ts';
import { codeOf } from './test-kit.ts';

beforeAll(setupActionFixture);
afterEach(() => {
  kit.clock.set(TEST_NOW);
  vi.restoreAllMocks();
});

const MIN = 60_000;

describe('batch replay and accepted codes', () => {
  it('judges with the current set and records a change made after the read', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const readAt = TEST_NOW - 10 * MIN;
    // The scanner's accepted-codes set changed after the device took the read.
    await run(kit.env.DB, `UPDATE scanners SET accepted_codes_at = ? WHERE id = ?`, [
      readAt + 5 * MIN,
      scanner.id,
    ]);
    const read = item(codeOf(pass).code, { clientTs: readAt });
    const [only] = (await batchOf(await batch(scanner.headers, [read]))).items;
    expect(only?.outcome.kind).toBe('ok');
    const lines = [...log.mock.calls, ...info.mock.calls].map((c) => String(c[0]));
    expect(lines.some((l) => l.includes('CODES_CHANGED_AFTER_READ'))).toBe(true);
  });

  it('records nothing when no set changed after the read', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const read = item(codeOf(pass).code, { clientTs: TEST_NOW - 5 * MIN });
    const [only] = (await batchOf(await batch(scanner.headers, [read]))).items;
    expect(only?.outcome.kind).toBe('ok');
    const lines = [...log.mock.calls, ...info.mock.calls].map((c) => String(c[0]));
    expect(lines.some((l) => l.includes('CODES_CHANGED_AFTER_READ'))).toBe(false);
  });
});
