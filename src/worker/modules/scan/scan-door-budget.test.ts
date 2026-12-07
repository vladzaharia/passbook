import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { quadCodeOfPass } from '../quad-codes/service.ts';
import { run } from '../../platform/db.ts';
import { seedNote } from '../status/incident-test-fixtures.ts';
import { specStats } from './act-spec-reads.ts';
import { resetGuardCache } from './guard-cache.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import {
  checkIn,
  checkInById,
  checkInTyped,
  kit,
  lookup,
  type Measure,
  measure,
  resolve,
  resolveTyped,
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
  // A2-4 dropped the claim batch's second tombstone clear (the candidate plan's answers it).
  // A1 took the act's first read into the claim batch; A2 took the preflight into it too (a
  // speculative read of the pass the credential names): a claim, then the commit.
  // #1058 added one retention seal insert per grant variant to the commit batch (session 3, no-session
  // 2): the seal must commit with its proof, so it stays in the batch, no extra trip.
  'session check-in miss': { trips: 3, stmts: 49 },
  'session check-in hit': { trips: 2, stmts: 41 },
  // G1 raised statements 38 to 42: the guard's one batch carries the session reads whether or not
  // the device has a session, for 3 fewer trips.
  'no-session check-in miss': { trips: 3, stmts: 40 },
  'no-session check-in hit': { trips: 2, stmts: 32 },
  // L1: the lookup is the guard, one read batch (limits, search, candidates, proofs), one final batch
  // with its audit row.
  'session lookup miss': { trips: 3, stmts: 20 },
  'session lookup hit': { trips: 3, stmts: 13 },
  // L1 and A2 together: cold lookup (3 trips), then the check-in by the pass id of its row.
  'no-session lookup then check-in': { trips: 5, stmts: null },
  'session lookup then check-in': { trips: 5, stmts: null },
  'session resolve miss': { trips: 5, stmts: 25 },
  'session resolve hit': { trips: 5, stmts: 18 },
  // A typed QuadCode reads its cap counters and the org's accepted kinds in the candidate batch, so it costs
  // the resolve's trips; the rolling form verifies its sealed rows before it can name a pass, one dependent read more.
  'session typed quad miss': { trips: 5, stmts: 29 },
  'session typed quad hit': { trips: 5, stmts: 22 },
  'session typed rolling quad miss': { trips: 6, stmts: 30 },
  'session typed rolling quad hit': { trips: 6, stmts: 23 },
  'session typed quad check-in miss': { trips: 3, stmts: 53 },
  'session typed quad check-in hit': { trips: 2, stmts: 45 },
} satisfies Record<string, Ceiling>;

const seen = new Map<string, Measure>();
let f: Awaited<ReturnType<typeof setupDoorBudget>>;

beforeAll(async () => {
  f = await setupDoorBudget();
  for (const h of [f.sessionHeaders, f.freeHeaders]) {
    await measure(checkIn(h, await kit.scanPass(f.templateId)));
    await measure(checkIn(h, await kit.scanPass(f.templateId)));
  }
  specStats.hit = 0;
  specStats.miss = 0;
});

afterAll(() => {
  const rows = Object.entries(CEILING).map(([name, c]) => {
    const m = seen.get(name);
    return `${name.padEnd(38)} ${String(m?.trips ?? '-').padStart(5)}/${String(c.trips).padEnd(5)} ${String(m?.stmts ?? '-').padStart(5)}/${String(c.stmts ?? '-').padEnd(5)} ${String(m?.waitTrips ?? '-').padStart(4)}`;
  });
  process.stdout.write(
    `\nscan door budget (measured/ceiling)\n${'path'.padEnd(38)} ${'trips'.padStart(11)} ${'stmts'.padStart(11)} ${'wait'.padStart(4)}\n${rows.join('\n')}\nspeculative preflight: ${specStats.hit} hit, ${specStats.miss} miss\n`,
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

  it('keeps a typed QuadCode resolve within its trips and statements', async () => {
    const pass = await kit.scanPass(f.templateId);
    const text = await quadCodeOfPass(kit.ctx, {
      id: pass.id,
      orgId: kit.org.id,
      mode: 'live',
      scanCodeDigest: await scanCodeDigest(await kit.codeOf(pass.id)),
    });
    if (!text) throw new Error('no quad');
    const { miss, hit } = await coldWarm(() => resolveTyped(f.sessionHeaders, text));
    within('session typed quad miss', miss);
    within('session typed quad hit', hit);
  });

  it('keeps a typed rolling QuadCode resolve within its trips and statements', async () => {
    const pass = await kit.scanPass(f.templateId);
    const rolling = await seedRolling(kit, pass, 600);
    const code = await rolling.quadAtStep(rolling.quadStepAt(kit.clock.now()));
    const { miss, hit } = await coldWarm(() => resolveTyped(f.sessionHeaders, code));
    within('session typed rolling quad miss', miss);
    within('session typed rolling quad hit', hit);
  });

  it('answers every measured check-in from the claim batch (the speculative hit rate)', () => {
    // The rows above run in order, so these are the check-ins they measured: two cold, two warm and the two after a lookup.
    expect(specStats.miss).toBe(0);
    expect(specStats.hit).toBe(6);
  });

  it('keeps a typed QuadCode check-in within its trips and statements', async () => {
    const typed = async () => {
      const pass = await kit.scanPass(f.templateId);
      const text = await quadCodeOfPass(kit.ctx, {
        id: pass.id,
        orgId: kit.org.id,
        mode: 'live',
        scanCodeDigest: await scanCodeDigest(await kit.codeOf(pass.id)),
      });
      if (!text) throw new Error('no quad');
      return text;
    };
    resetGuardCache();
    within(
      'session typed quad check-in miss',
      await measure(checkInTyped(f.sessionHeaders, await typed())),
    );
    within(
      'session typed quad check-in hit',
      await measure(checkInTyped(f.sessionHeaders, await typed())),
    );
  });

  it('polls the session in the same trips with and without an open scanner notice', async () => {
    const poll = () => kit.get(f.freeHeaders, '/session');
    await run(kit.env.DB, 'DELETE FROM status_incidents');
    // Warm the guard cache first: the first poll pays its one-off reads, which would count against the cold measure.
    await poll();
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
