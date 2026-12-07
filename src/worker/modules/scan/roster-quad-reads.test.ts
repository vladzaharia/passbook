import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { countD1, TEST_NOW } from '../../../../test/helpers/index.ts';
import { readScanCodeSeals, SEAL_READ_CHUNK } from '../passes/repo-scan-code-seal.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import { LIST, type RosterBody, rosterOf, ticketTemplate } from './offline-test-fixtures.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const sealReads = (sql: string[]) => sql.filter((s) => s.includes('pass_scan_code_seals'));

describe('the roster page reads seals in batches', () => {
  it('reads every seal of a page in one query and tags every static pass', async () => {
    const tpl = await ticketTemplate();
    const passes = [];
    for (let i = 0; i < 7; i++) passes.push(await kit.scanPass(tpl));
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const original = kit.env.DB;
    const counted = countD1(original);
    Object.assign(kit.env, { DB: counted.db });
    let body: RosterBody & { entries: { q?: string }[] };
    try {
      body = (await rosterOf(door.headers)) as typeof body;
    } finally {
      Object.assign(kit.env, { DB: original });
    }
    expect(body.entries.filter((e) => e.q).length).toBeGreaterThanOrEqual(passes.length);
    expect(sealReads(counted.sql())).toHaveLength(1);
  });

  it('chunks a large id list into a bounded number of reads and finds each seal', async () => {
    const tpl = await ticketTemplate();
    const real = [await kit.scanPass(tpl), await kit.scanPass(tpl)];
    const fake = Array.from({ length: SEAL_READ_CHUNK * 2 + 100 }, (_, i) => `absent-${i}`);
    const ids = [real[0]?.id ?? '', ...fake, real[1]?.id ?? ''];
    const counted = countD1(kit.env.DB);
    const seals = await readScanCodeSeals(counted.db, kit.org.id, 'live', ids);
    expect([...seals.keys()].sort()).toEqual(real.map((p) => p.id).sort());
    expect(counted.count()).toBe(Math.ceil(ids.length / SEAL_READ_CHUNK));
    // Another org or mode reads none of them.
    expect((await readScanCodeSeals(kit.env.DB, 'other-org', 'live', ids)).size).toBe(0);
    expect((await readScanCodeSeals(kit.env.DB, kit.org.id, 'test', ids)).size).toBe(0);
  });
});
