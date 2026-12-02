import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { prorate } from '../../../shared/billing/rate/money.ts';
import { planOf } from '../../../shared/catalog/offers.ts';
import { CATALOG_V1 } from '../../../shared/catalog/v1.ts';
import { createApp } from '../../app.ts';
import { all } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { daysBetween, periodOf } from '../usage/periods.ts';
import { billableOrg, dueAfter, linesOf, seedUsage, statementsOf } from './close-test-fixtures.ts';
import { closeOne } from './service-close.ts';

/**
 * S1 invariant: whatever sequence of platform plan sets an org goes through inside one period, the money billed for
 * the period's service days is what the days cost at the plan in effect each day, and no day is billed twice. The
 * pieces are the M-1 advance (given), the one-off a plan set writes (D7), the close of M's arrears and, apart,
 * M+1's advance.
 */
const ZONE = 'America/Los_Angeles';
const HOUR = 3_600_000;
const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
let rootId = '';
beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
  rootId = (await rk.platform()).userId;
}, 30_000);

const monthly = (plan: string): number => planOf(CATALOG_V1, plan as never)?.monthlyMinor ?? 0;
const BILLABLE = ['starter', 'standard', 'business', 'premium'] as const;
const PLANS = ['legacy', ...BILLABLE] as const;

interface Step {
  plan: string;
  /** Local day of the month, 0-based, and the hour of it. */
  day: number;
  hour: number;
}

interface Outcome {
  billed: number;
  expected: number;
  oneOffs: number[];
  prorations: number[];
  nextAdvance: number;
  endPlan: string;
  /** The close's lines and the one-offs, for a failure message. */
  detail: string;
}

/** Plans one org through `steps` in `month`, closes the month and totals what was billed for its days. */
async function run(month: string, start: string, steps: readonly Step[]): Promise<Outcome> {
  const { clock, env } = rk.kit;
  const period = periodOf(month, ZONE);
  const days = daysBetween(period, ZONE, period.startMs, period.endMs);
  clock.set(period.startMs - 10 * 24 * HOUR);
  const startBillable = start !== 'legacy';
  const orgId = startBillable
    ? await billableOrg(rk, period.startMs - 10 * 24 * HOUR, 'month', start)
    : (await rk.org(['org_admin'])).orgId;
  await seedUsage(rk, orgId, ZONE, month, 2);
  const tick = () => closeOne(jobCtxOf(rk.kit), orgId);
  clock.set(period.startMs + HOUR);
  await tick();
  const at = (s: Step) => (days[s.day]?.startMs ?? 0) + s.hour * HOUR + 600_000;
  for (const s of steps) {
    clock.set(at(s));
    const res = await app.request(
      `/api/v1/platform/orgs/${orgId}/billing/plan`,
      {
        method: 'POST',
        headers: {
          ...fake.session({ userId: rootId, roles: ['admin', 'user'], authTime: clock.now() }),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ plan: s.plan, interval: 'month', note: 'invariant' }),
      },
      env,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    // The minute hook: it opens the period of a billable org.
    await tick();
  }
  clock.set(dueAfter(period));
  expect(await tick()).toBe('closed');

  const oneOffs = (
    await all<{ total_minor: number }>(
      env.DB,
      "SELECT total_minor FROM billing_statements WHERE org_id = ? AND kind = 'one_off' ORDER BY created_at, id",
      [orgId],
    )
  ).map((r) => r.total_minor);
  const rows = (await statementsOf(rk, orgId)).filter((r) => r.kind === 'period');
  expect(rows).toHaveLength(1);
  const lines = await linesOf(rk, rows[0]?.id ?? '');
  const sum = (xs: { amount_minor: number }[]) => xs.reduce((n, l) => n + l.amount_minor, 0);
  // A statement never goes below zero: `credit_carry` forwards the excess as a credit, and the credit stays M's.
  const arrears = lines.filter((l) => l.timing === 'arrears' && l.kind !== 'credit_carry');
  const carried = startBillable ? monthly(start) : 0;
  const billed = carried + oneOffs.reduce((n, x) => n + x, 0) + sum(arrears);

  // The plan in effect on each local day: the last set on or before it. Each day costs a 1/N of the monthly fee.
  const dayIndex = (s: Step) => s.day;
  let expected = 0;
  for (let i = 0; i < days.length; i++) {
    const last = steps.filter((s) => dayIndex(s) <= i).at(-1);
    expected += monthly(last?.plan ?? start) / days.length;
  }
  return {
    billed,
    expected,
    oneOffs,
    prorations: lines.filter((l) => l.kind === 'proration').map((l) => l.amount_minor),
    nextAdvance: sum(lines.filter((l) => l.timing === 'advance')),
    endPlan: steps.at(-1)?.plan ?? start,
    detail: `one-offs ${oneOffs.join(',')}; close ${lines.map((l) => `${l.kind}/${l.timing}/${l.plan_id ?? ''}:${l.amount_minor}`).join(' ')}`,
  };
}

/** A small seeded generator (mulberry32): the same 50 sequences on every run, no clock. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sequence(seed: number): { month: string; start: string; steps: Step[] } {
  const rnd = seeded(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  // March 2030 holds the spring-forward day: its local days are not 24 hours long.
  const month = rnd() < 0.3 ? '2030-03' : '2030-06';
  const start = rnd() < 0.5 ? 'legacy' : pick(BILLABLE);
  const count = 1 + Math.floor(rnd() * 5);
  const slots = new Set<number>();
  while (slots.size < count) slots.add(Math.floor(rnd() * 29) * 24 + 3 + Math.floor(rnd() * 18));
  const steps: Step[] = [];
  let plan = start;
  for (const slot of [...slots].sort((a, b) => a - b)) {
    plan = pick(PLANS.filter((p) => p !== plan));
    steps.push({ plan, day: Math.floor(slot / 24), hour: slot % 24 });
  }
  return { month, start, steps };
}

describe('plan sets inside one period bill every service day once', () => {
  it('standard, legacy, standard in one month bills the return days once (S1 R6)', async () => {
    const steps: Step[] = [
      { plan: 'legacy', day: 9, hour: 5 },
      { plan: 'standard', day: 19, hour: 5 },
    ];
    const out = await run('2030-06', 'standard', steps);
    expect(out.oneOffs).toEqual([]);
    expect(Math.abs(out.billed - out.expected)).toBeLessThanOrEqual(2);
    // Ten days at the legacy plan cost nothing: 20 of 30 days at standard.
    expect(out.billed).toBe(
      monthly('standard') -
        prorate(monthly('standard'), 21, 30) +
        prorate(monthly('standard'), 11, 30),
    );
  });

  it('a start from a non-billable plan, then back and forth, is billed by one one-off and the close', async () => {
    const steps: Step[] = [
      { plan: 'standard', day: 4, hour: 5 },
      { plan: 'legacy', day: 11, hour: 5 },
      { plan: 'standard', day: 21, hour: 5 },
    ];
    const out = await run('2030-06', 'legacy', steps);
    expect(out.oneOffs).toEqual([prorate(monthly('standard'), 26, 30)]);
    expect(Math.abs(out.billed - out.expected)).toBeLessThanOrEqual(3);
    expect(out.nextAdvance).toBe(monthly('standard'));
  });

  it('an admin set to a cheaper billable plan credits the rest of the month pro rata', async () => {
    const out = await run('2030-06', 'business', [{ plan: 'standard', day: 14, hour: 6 }]);
    expect(out.prorations).toEqual([prorate(monthly('standard') - monthly('business'), 16, 30)]);
    expect(out.prorations[0]).toBeLessThan(0);
    expect(Math.abs(out.billed - out.expected)).toBeLessThanOrEqual(1);
    expect(out.nextAdvance).toBe(monthly('standard'));
  });

  it('50 seeded sequences: billed equals the days at the plan in effect, and no day is billed twice', async () => {
    let cheaper = 0;
    for (let seed = 1; seed <= 50; seed++) {
      const { month, start, steps } = sequence(seed);
      const out = await run(month, start, steps);
      const label = `seed ${seed}: ${month} ${start} -> ${steps.map((s) => `${s.plan}@${s.day}`).join(' -> ')} billed ${out.billed} expected ${out.expected.toFixed(2)} (${out.detail})`;
      expect(Math.abs(out.billed - out.expected), label).toBeLessThanOrEqual(steps.length);
      // The D7 one-off bills the first entry into a billable plan from a non-billable start, and nothing else does.
      expect(out.oneOffs.length, label).toBeLessThanOrEqual(1);
      if (start !== 'legacy') expect(out.oneOffs, label).toEqual([]);
      expect(out.nextAdvance, label).toBe(monthly(out.endPlan));
      cheaper += out.prorations.filter((p) => p < 0).length;
    }
    // The generator reaches cheaper moves: they are credited, not skipped.
    expect(cheaper).toBeGreaterThan(5);
  }, 120_000);
});
