import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { seedNote } from '../status/incident-test-fixtures.ts';
import {
  checkIn,
  kit,
  lookup,
  type Measure,
  measure,
  resolve,
  setupDoorBudget,
} from './scan-door-budget-test-fixtures.ts';

/**
 * Door budgets on the response path, guard included (D1 round trips, a batch is one; statements).
 * Ceilings are today's numbers. Each package lowers its row and nothing may rise. waitUntil work is
 * counted apart and not budgeted here.
 */
interface Ceiling {
  trips: number;
  stmts: number | null;
}
const CEILING = {
  // G1 (guard to one batch), A1, A2 lower these.
  'session check-in': { trips: 14, stmts: 58 },
  // G1, A1, A2 lower these.
  'no-session check-in': { trips: 8, stmts: 38 },
  // G1 and L1 lower these.
  'session lookup': { trips: 14, stmts: 24 },
  // G2 (guard cache) and L1 lower this; lookup (9 trips) + check-in (8) on a no-session device.
  'no-session lookup then check-in': { trips: 17, stmts: null },
  // G1 lowers these.
  'session resolve': { trips: 14, stmts: 31 },
} satisfies Record<string, Ceiling>;

const seen = new Map<string, Measure>();
let f: Awaited<ReturnType<typeof setupDoorBudget>>;

beforeAll(async () => {
  f = await setupDoorBudget();
  for (const h of [f.sessionHeaders, f.freeHeaders]) {
    await measure(checkIn(h, await kit.scanPass(f.templateId)));
    await measure(checkIn(h, await kit.scanPass(f.templateId)));
  }
});

afterAll(() => {
  const rows = Object.entries(CEILING).map(([name, c]) => {
    const m = seen.get(name);
    return `${name.padEnd(34)} ${String(m?.trips ?? '-').padStart(5)}/${String(c.trips).padEnd(5)} ${String(m?.stmts ?? '-').padStart(5)}/${String(c.stmts ?? '-').padEnd(5)} ${String(m?.waitTrips ?? '-').padStart(4)}`;
  });
  process.stdout.write(
    `\nscan door budget (measured/ceiling)\n${'path'.padEnd(34)} ${'trips'.padStart(11)} ${'stmts'.padStart(11)} ${'wait'.padStart(4)}\n${rows.join('\n')}\n`,
  );
});

function within(name: keyof typeof CEILING, m: Measure) {
  seen.set(name, m);
  const c: Ceiling = CEILING[name];
  expect(m.trips, `${name} trips`).toBeLessThanOrEqual(c.trips);
  if (c.stmts !== null) expect(m.stmts, `${name} statements`).toBeLessThanOrEqual(c.stmts);
}

describe('scan door budget', () => {
  it('keeps a session device check-in within its trips and statements', async () => {
    const pass = await kit.scanPass(f.templateId);
    within('session check-in', await measure(checkIn(f.sessionHeaders, pass)));
  });

  it('keeps a no-session device check-in within its trips and statements', async () => {
    const pass = await kit.scanPass(f.templateId);
    within('no-session check-in', await measure(checkIn(f.freeHeaders, pass)));
  });

  it('keeps a session device lookup within its trips and statements', async () => {
    const pass = await kit.scanPass(f.templateId);
    within('session lookup', await measure(lookup(f.sessionHeaders, pass.scanCode ?? '')));
  });

  it('keeps a no-session lookup then check-in within its combined trips', async () => {
    const pass = await kit.scanPass(f.templateId);
    const a = await measure(lookup(f.freeHeaders, pass.scanCode ?? ''));
    const b = await measure(checkIn(f.freeHeaders, pass));
    within('no-session lookup then check-in', {
      trips: a.trips + b.trips,
      stmts: a.stmts + b.stmts,
      waitTrips: a.waitTrips + b.waitTrips,
    });
  });

  it('keeps a session device resolve within its trips and statements', async () => {
    const pass = await kit.scanPass(f.templateId);
    within('session resolve', await measure(resolve(f.sessionHeaders, pass)));
  });

  it('polls the session in the same trips with and without an open scanner notice', async () => {
    const poll = () => kit.get(f.freeHeaders, '/session');
    await run(kit.env.DB, 'DELETE FROM status_incidents');
    const without = await measure(poll);
    await seedNote(kit.env.DB, {
      id: 'budget-notice',
      component: 'scanning',
      startedAt: kit.clock.now(),
    });
    try {
      const withNotice = await measure(poll);
      expect(withNotice.trips).toBe(without.trips);
      expect(withNotice.stmts).toBe(without.stmts);
    } finally {
      await run(kit.env.DB, 'DELETE FROM status_incidents');
    }
  });
});
