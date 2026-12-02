import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetGuardCache } from './guard-cache.ts';
import {
  checkIn,
  checkInById,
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
 * counted apart and not budgeted here. `miss` is a cold isolate (the guard's one batch runs); `hit` is
 * the same request with the guard cache warm (G2b): a route whose claim grant checks the scanner in
 * SQL reads nothing first, the others read the scanner's revocation, epochs and staff in one small batch.
 */
interface Ceiling {
  trips: number;
  stmts: number | null;
}
const CEILING = {
  // A1 took the act's first read into the claim batch (one trip); A2 lowers these.
  'session check-in miss': { trips: 5, stmts: 50 },
  'session check-in hit': { trips: 4, stmts: 42 },
  // A1, A2 lower these. G1 raised statements 38 to 42: the guard's one batch carries the session
  // reads whether or not the device has a session, for 3 fewer trips.
  'no-session check-in miss': { trips: 4, stmts: 39 },
  'no-session check-in hit': { trips: 3, stmts: 31 },
  // L1: the lookup is the guard, one read batch (limits, search, candidates, proofs), one final batch
  // with its audit row.
  'session lookup miss': { trips: 3, stmts: 20 },
  'session lookup hit': { trips: 3, stmts: 13 },
  // L1: cold lookup (3 trips), then the check-in by the pass id of its row (3; A2 lowers it).
  'no-session lookup then check-in': { trips: 6, stmts: null },
  'session lookup then check-in': { trips: 7, stmts: null },
  'session resolve miss': { trips: 6, stmts: 26 },
  'session resolve hit': { trips: 6, stmts: 19 },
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
    return `${name.padEnd(38)} ${String(m?.trips ?? '-').padStart(5)}/${String(c.trips).padEnd(5)} ${String(m?.stmts ?? '-').padStart(5)}/${String(c.stmts ?? '-').padEnd(5)} ${String(m?.waitTrips ?? '-').padStart(4)}`;
  });
  process.stdout.write(
    `\nscan door budget (measured/ceiling)\n${'path'.padEnd(38)} ${'trips'.padStart(11)} ${'stmts'.padStart(11)} ${'wait'.padStart(4)}\n${rows.join('\n')}\n`,
  );
});

/** A ceiling is tight: a measure under it fails too, so a package that lowers a number lowers its row. */
function within(name: keyof typeof CEILING, m: Measure) {
  seen.set(name, m);
  const c: Ceiling = CEILING[name];
  expect(m.trips, `${name} trips`).toBe(c.trips);
  if (c.stmts !== null) expect(m.stmts, `${name} statements`).toBe(c.stmts);
}

/** The request cold, then the same again with the guard cache warm. */
async function coldWarm(run: () => (ec: ExecutionContext) => Promise<Response>) {
  resetGuardCache();
  const miss = await measure(run());
  const hit = await measure(run());
  return { miss, hit };
}

describe('scan door budget', () => {
  it('keeps a session device check-in within its trips and statements', async () => {
    const pass = async () => checkIn(f.sessionHeaders, await kit.scanPass(f.templateId));
    resetGuardCache();
    within('session check-in miss', await measure(await pass()));
    within('session check-in hit', await measure(await pass()));
  });

  it('keeps a no-session device check-in within its trips and statements', async () => {
    const pass = async () => checkIn(f.freeHeaders, await kit.scanPass(f.templateId));
    resetGuardCache();
    within('no-session check-in miss', await measure(await pass()));
    within('no-session check-in hit', await measure(await pass()));
  });

  it('keeps a session device lookup within its trips and statements', async () => {
    const pass = await kit.scanPass(f.templateId);
    const { miss, hit } = await coldWarm(() => lookup(f.sessionHeaders, pass.scanCode ?? ''));
    within('session lookup miss', miss);
    within('session lookup hit', hit);
  });

  it('keeps a no-session lookup then check-in within its combined trips', async () => {
    const pass = await kit.scanPass(f.templateId);
    resetGuardCache();
    const a = await measure(lookup(f.freeHeaders, pass.scanCode ?? ''));
    const b = await measure(checkInById(f.freeHeaders, pass.id));
    within('no-session lookup then check-in', {
      trips: a.trips + b.trips,
      stmts: a.stmts + b.stmts,
      waitTrips: a.waitTrips + b.waitTrips,
    });
  });

  it('keeps a session lookup then check-in by pass id within its combined trips', async () => {
    const pass = await kit.scanPass(f.templateId);
    resetGuardCache();
    const a = await measure(lookup(f.sessionHeaders, pass.scanCode ?? ''));
    const b = await measure(checkInById(f.sessionHeaders, pass.id));
    within('session lookup then check-in', {
      trips: a.trips + b.trips,
      stmts: a.stmts + b.stmts,
      waitTrips: a.waitTrips + b.waitTrips,
    });
  });

  it('keeps a session device resolve within its trips and statements', async () => {
    const pass = await kit.scanPass(f.templateId);
    const { miss, hit } = await coldWarm(() => resolve(f.sessionHeaders, pass));
    within('session resolve miss', miss);
    within('session resolve hit', hit);
  });
});
