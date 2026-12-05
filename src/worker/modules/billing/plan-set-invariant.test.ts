import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { capFor } from '../../../shared/billing/rate/cap.ts';
import { extrasOf, rateMeters } from '../../../shared/billing/rate/meters.ts';
import { prorate } from '../../../shared/billing/rate/money.ts';
import type { RateInput } from '../../../shared/billing/rate/types.ts';
import { planOf } from '../../../shared/catalog/offers.ts';
import type { MeterId, PlanId } from '../../../shared/catalog/types.ts';
import { CATALOG_V1 } from '../../../shared/catalog/v1.ts';
import type { PlanChangePreviewDto } from '../../../shared/contracts/billing-plan-change.ts';
import { createApp } from '../../app.ts';
import { all, run as runSql } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { daysBetween, periodOf } from '../usage/periods.ts';
import {
  billableOrg,
  dueAfter,
  linesOf,
  nextMonthOf,
  seedUsage,
  statementsOf,
} from './close-test-fixtures.ts';
import { closeOne } from './service-close.ts';

/**
 * S1 invariant: whatever sequence of platform plan sets an org goes through inside one period, the money billed for
 * the period's service days is what the days cost at the plan in effect each day, and no day is billed twice. The
 * pieces are the M-1 advance (read from M-1's close), the one-off a plan set writes (D7), the close of M's arrears and,
 * apart, M+1's advance. Usage adds the extras: D3 puts the period on the plan of a move with more than 7 days left, a
 * move in the last 7 days blends the allowances by days, and the cap of the plan the extras are rated on always holds.
 */
const ZONE = 'America/Los_Angeles';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
let rootId = '';

/** A published copy of version 1, so a set onto the plan an org is on is a catalog bump (S1 R9). */
async function publishCopy(db: D1Database, version: number): Promise<void> {
  await runSql(
    db,
    "INSERT INTO catalog_versions (version, status, doc_json, created_at) SELECT ?, 'draft', doc_json, created_at FROM catalog_versions WHERE version = 1",
    [version],
  );
  for (const table of [
    'catalog_plans',
    'catalog_plan_values',
    'catalog_meters',
    'catalog_addons',
    'catalog_addon_plans',
    'catalog_event_passes',
    'catalog_rows',
    'catalog_switches',
  ]) {
    const cols = (
      await all<{ name: string }>(
        db,
        `SELECT name FROM pragma_table_info('${table}') WHERE name <> 'version'`,
        [],
      )
    )
      .map((c) => c.name)
      .join(', ');
    await runSql(
      db,
      `INSERT INTO ${table} (version, ${cols}) SELECT ?, ${cols} FROM ${table} WHERE version = 1`,
      [version],
    );
  }
  await runSql(
    db,
    "UPDATE catalog_versions SET status = 'published', published_at = created_at WHERE version = ?",
    [version],
  );
}

beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
  rootId = (await rk.platform()).userId;
  await publishCopy(rk.kit.env.DB, 9);
}, 30_000);

const planOfV1 = (plan: string) => planOf(CATALOG_V1, plan as PlanId);
const monthly = (plan: string): number => planOfV1(plan)?.monthlyMinor ?? 0;
const annual = (plan: string): number => planOfV1(plan)?.annualMinor ?? 0;
const billable = (plan: string): boolean => planOfV1(plan)?.billable ?? false;
const BILLABLE = ['starter', 'standard', 'business', 'premium'] as const;
const PLANS = ['legacy', ...BILLABLE] as const;
const prevMonthOf = (month: string): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};
const capInput = { catalog: CATALOG_V1 } as RateInput;

interface Step {
  plan: string;
  interval: 'month' | 'year';
  /** Local day of the month, 0-based, and the hour of it. */
  day: number;
  hour: number;
  /** Months after M the step falls in; the default is M. */
  months?: number;
  /** The org's own plan change, not an admin set. */
  self?: boolean;
  /** A self-serve step reads its preview first and leaves it here. */
  seen?: { preview?: PlanChangePreviewDto };
}

interface Outcome {
  orgId: string;
  billed: number;
  /** Every line of every statement through the horizon, credits and carries left out. */
  total: number;
  expected: number;
  carried: number;
  oneOffs: number[];
  prorations: number[];
  nextAdvance: number;
  endPlan: string;
  endInterval: string;
  days: number;
  /** An AutoUp moved the org at the close: the usage asserts do not apply. */
  autoUp: boolean;
  extras: number;
  extraPlans: string[];
  /** The close's lines without the extras, the cap and the credit carry: what usage must not move. */
  fixed: string[];
  /** The close's lines and the one-offs, for a failure message. */
  detail: string;
}

/** Plans one org through `steps` in `month` with `live` live passes a day, closes M-1 and M and totals M's service days. */
async function run(
  month: string,
  start: string,
  steps: readonly Step[],
  live = 0,
  opts: { startInterval?: 'month' | 'year'; horizon?: number } = {},
): Promise<Outcome> {
  const startInterval = opts.startInterval ?? 'month';
  const horizon = opts.horizon ?? 0;
  const { clock, env } = rk.kit;
  const period = periodOf(month, ZONE);
  const prevMonth = prevMonthOf(month);
  const prev = periodOf(prevMonth, ZONE);
  const days = daysBetween(period, ZONE, period.startMs, period.endMs);
  clock.set(prev.startMs - 10 * DAY);
  const startBillable = start !== 'legacy';
  // An annual head starts on a period boundary, its term paid before the window: terms end on period boundaries too.
  const orgId = startBillable
    ? await billableOrg(
        rk,
        startInterval === 'year' ? prev.startMs : prev.startMs - 10 * DAY,
        startInterval,
        start,
      )
    : (await rk.org(['org_admin'])).orgId;
  if (startBillable) await seedUsage(rk, orgId, ZONE, prevMonth, 1);
  await seedUsage(rk, orgId, ZONE, month, horizon + 2, { live });
  const tick = () => closeOne(jobCtxOf(rk.kit), orgId);
  const sum = (xs: { amount_minor: number }[]) => xs.reduce((n, l) => n + l.amount_minor, 0);
  // M-1's close bills M's advance: that is what the org carries into M.
  let carried = 0;
  if (startBillable) {
    clock.set(prev.startMs + HOUR);
    await tick();
    clock.set(dueAfter(prev));
    expect(await tick()).toBe('closed');
    const closed = (await statementsOf(rk, orgId)).filter((r) => r.kind === 'period');
    expect(closed).toHaveLength(1);
    carried = sum((await linesOf(rk, closed[0]?.id ?? '')).filter((l) => l.timing === 'advance'));
  }
  clock.set(period.startMs + 7 * HOUR);
  await tick();
  const place = async (s: Step, ds: typeof days) => {
    clock.set((ds[s.day]?.startMs ?? 0) + s.hour * HOUR + 600_000);
    if (s.self && s.seen) {
      const pre = await app.request(
        `/api/v1/orgs/${orgId}/billing/plan-change/preview?plan=${s.plan}&interval=${s.interval}`,
        { headers: fake.apiKey({ orgId, scopes: ['billing:write'] }) },
        env,
      );
      expect(pre.status).toBe(200);
      s.seen.preview = (await pre.json()) as PlanChangePreviewDto;
    }
    const res = await app.request(
      s.self
        ? `/api/v1/orgs/${orgId}/billing/plan-change`
        : `/api/v1/platform/orgs/${orgId}/billing/plan`,
      {
        method: 'POST',
        headers: {
          ...(s.self
            ? fake.apiKey({ orgId, scopes: ['billing:write'] })
            : fake.session({ userId: rootId, roles: ['admin', 'user'], authTime: clock.now() })),
          'content-type': 'application/json',
        },
        body: JSON.stringify(
          s.self
            ? { plan: s.plan, interval: s.interval }
            : { plan: s.plan, interval: s.interval, note: 'invariant' },
        ),
      },
      env,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    // The minute hook: it opens the period of a billable org.
    await tick();
  };
  for (const s of steps.filter((x) => !x.months)) await place(s, days);
  clock.set(dueAfter(period));
  const outcome = await tick();
  expect(
    outcome,
    `${month} ${start} ${steps.map((s) => `${s.plan}/${s.interval}@${s.day}`).join('>')}`,
  ).toBe('closed');
  // The months after M close with no change: renewals fall here.
  let later = month;
  for (let k = 0; k < horizon; k++) {
    later = nextMonthOf(later);
    const per = periodOf(later, ZONE);
    const mine = steps.filter((x) => x.months === k + 1);
    if (mine.length > 0) {
      clock.set(per.startMs + 7 * HOUR);
      await tick();
      const ds = daysBetween(per, ZONE, per.startMs, per.endMs);
      for (const x of mine) await place(x, ds);
    }
    clock.set(dueAfter(per));
    expect(await tick(), `${later} of ${month} ${start}`).toBe('closed');
  }

  const oneOffs = (
    await all<{ total_minor: number }>(
      env.DB,
      "SELECT total_minor FROM billing_statements WHERE org_id = ? AND kind = 'one_off' ORDER BY created_at, id",
      [orgId],
    )
  ).map((r) => r.total_minor);
  const rows = (await statementsOf(rk, orgId)).filter((r) => r.kind === 'period');
  expect(rows).toHaveLength((startBillable ? 2 : 1) + horizon);
  const lines = await linesOf(rk, rows[startBillable ? 1 : 0]?.id ?? '');
  // Everything billed, one-offs included; a carried credit nets out against the line that took it.
  let total = 0;
  for (const st of await statementsOf(rk, orgId))
    for (const l of await linesOf(rk, st.id))
      if (l.kind !== 'credit' && l.kind !== 'credit_carry') total += l.amount_minor;
  const autoUp =
    (
      await all(
        env.DB,
        "SELECT 1 FROM billing_subscriptions WHERE org_id = ? AND change_kind = 'auto_up'",
        [orgId],
      )
    ).length > 0;
  const isExtra = (k: string) => k === 'extra' || k === 'over_cap';
  // A statement never goes below zero: `credit_carry` forwards the excess as a credit, and the credit stays M's.
  const fees = lines.filter(
    (l) => l.timing === 'arrears' && !isExtra(l.kind) && l.kind !== 'credit_carry',
  );
  const billed = carried + oneOffs.reduce((n, x) => n + x, 0) + sum(fees);

  // The plan in effect on each local day: the last set on or before it. Each day costs a 1/N of the monthly fee.
  let expected = 0;
  for (let i = 0; i < days.length; i++) {
    const last = steps.filter((s) => !s.months && s.day <= i).at(-1);
    expected += monthly(last?.plan ?? start) / days.length;
  }
  const end = steps.at(-1);
  return {
    orgId,
    billed,
    total,
    expected,
    carried,
    oneOffs,
    prorations: lines.filter((l) => l.kind === 'proration').map((l) => l.amount_minor),
    nextAdvance: sum(lines.filter((l) => l.timing === 'advance')),
    endPlan: end?.plan ?? start,
    endInterval: end?.interval ?? 'month',
    days: days.length,
    autoUp,
    extras: sum(lines.filter((l) => isExtra(l.kind))),
    extraPlans: [...new Set(lines.filter((l) => l.kind === 'extra').map((l) => l.plan_id ?? ''))],
    fixed: lines
      .filter((l) => !isExtra(l.kind) && l.kind !== 'credit_carry')
      .map((l) => `${l.kind}/${l.timing}/${l.plan_id ?? ''}/${l.meter ?? ''}/${l.amount_minor}`),
    detail: `carried ${carried}; one-offs ${oneOffs.join(',')}; close ${lines.map((l) => `${l.kind}/${l.timing}/${l.plan_id ?? ''}:${l.amount_minor}`).join(' ')}`,
  };
}

/**
 * The extras the month must bill, from D3 alone. Plan sets that repeat the plan are no change. A move with more than
 * 7 local days left puts the whole period on its plan (a plan never billed carries none); the moves in the last 7
 * days blend each blocks meter's allowance by days, a plan never billed taking the last billed plan's. The cap is the
 * last billed plan's.
 */
function expectedExtras(
  start: string,
  steps: readonly Step[],
  live: number,
  n: number,
): { minor: number; plan: string | null } {
  const changes: Step[] = [];
  let cur = start;
  for (const s of steps) {
    if (s.plan === cur) continue;
    changes.push(s);
    cur = s.plan;
  }
  const lastBilled = [start, ...changes.map((c) => c.plan)].filter(billable).at(-1);
  if (!lastBilled) return { minor: 0, plan: null };
  const early = changes.filter((c) => n - c.day > 7);
  const late = changes.filter((c) => n - c.day <= 7);
  const base = early.at(-1)?.plan ?? start;
  const usage = { live_passes: live, passes_issued: 0, emails: 0 };
  const terms = planOfV1(lastBilled)?.meters as Record<MeterId, never>;
  const cap = capFor(capInput, lastBilled as PlanId) ?? Number.POSITIVE_INFINITY;
  if (!late.length) {
    if (!billable(base)) return { minor: 0, plan: null };
    return { minor: Math.min(extrasOf(rateMeters(terms, usage)), cap), plan: lastBilled };
  }
  const segs = [
    { plan: base, days: late[0]?.day ?? 0 },
    ...late.map((c, i) => ({ plan: c.plan, days: (late[i + 1]?.day ?? n) - c.day })),
  ];
  const allow: Partial<Record<'live_passes' | 'passes_issued' | 'emails', number>> = {};
  for (const m of ['live_passes', 'passes_issued', 'emails'] as const) {
    const own = terms[m] as { kind: string; included: number };
    if (own.kind !== 'blocks') continue;
    const total = segs.reduce((acc, g) => {
      const t = billable(g.plan) ? (planOfV1(g.plan)?.meters?.[m] as typeof own) : own;
      return acc + (t.kind === 'blocks' ? t.included : own.included) * g.days;
    }, 0);
    allow[m] = Math.ceil(total / n);
  }
  return { minor: Math.min(extrasOf(rateMeters(terms, usage, allow)), cap), plan: lastBilled };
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

const USAGE = [3000, 12_000, 200_000] as const;

function sequence(seed: number): {
  month: string;
  start: string;
  steps: Step[];
  live: number;
} {
  const rnd = seeded(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  // March 2030 holds the spring-forward day and November 2030 the fall-back day: those local days are not 24 hours.
  const r = rnd();
  const month = r < 0.25 ? '2030-03' : r < 0.5 ? '2030-11' : '2030-06';
  const start = rnd() < 0.5 ? 'legacy' : pick(BILLABLE);
  const count = 1 + Math.floor(rnd() * 5);
  const slots = new Set<number>();
  // After the M-1 close has settled (6 hours into the month).
  while (slots.size < count) slots.add(Math.floor(rnd() * 29) * 24 + 7 + Math.floor(rnd() * 14));
  const steps: Step[] = [];
  let plan = start;
  for (const slot of [...slots].sort((a, b) => a - b)) {
    // A plan may repeat: a catalog bump, or a changed interval when both ends are billed.
    const next = rnd() < 0.2 ? plan : pick(PLANS.filter((p) => p !== plan));
    const interval = billable(plan) && billable(next) && rnd() < 0.3 ? 'year' : 'month';
    steps.push({ plan: next, interval, day: Math.floor(slot / 24), hour: slot % 24 });
    plan = next;
  }
  // An org that never reaches a billed plan has no period to close.
  const last = steps.at(-1);
  if (last && !billable(start) && !steps.some((x) => billable(x.plan))) {
    last.plan = pick(BILLABLE);
    last.interval = 'month';
  }
  return { month, start, steps, live: pick(USAGE) };
}

const label = (month: string, start: string, steps: readonly Step[]) =>
  `${month} ${start} -> ${steps.map((s) => `${s.plan}/${s.interval}@${s.day}`).join(' -> ')}`;

const ANNUAL_SEEDS = 8;

/** Sets in later periods: an annual term carried across a plan change, then given up or kept (S1 R12). */
const LATER_CASES: AnnualCase[] = [
  {
    month: '2030-11',
    start: 'standard',
    startInterval: 'year',
    steps: [
      { plan: 'business', interval: 'year', day: 9, hour: 10 },
      { plan: 'premium', interval: 'year', day: 20, hour: 9, months: 3 },
      { plan: 'standard', interval: 'month', day: 4, hour: 12, months: 7 },
    ],
    horizon: 13,
  },
  {
    month: '2030-03',
    start: 'business',
    startInterval: 'month',
    steps: [
      { plan: 'business', interval: 'year', day: 6, hour: 8 },
      { plan: 'premium', interval: 'year', day: 15, hour: 8, months: 2 },
    ],
    horizon: 26,
  },
  {
    month: '2030-09',
    start: 'standard',
    startInterval: 'month',
    steps: [
      { plan: 'business', interval: 'year', day: 12, hour: 8, self: true },
      { plan: 'premium', interval: 'year', day: 8, hour: 9, months: 5, self: true },
      { plan: 'standard', interval: 'month', day: 20, hour: 8, months: 9 },
    ],
    horizon: 26,
  },
];

interface AnnualCase {
  month: string;
  start: string;
  startInterval: 'month' | 'year';
  steps: Step[];
  horizon: number;
}

function annualSequence(seed: number): AnnualCase {
  const rnd = seeded(seed * 7919 + 13);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  const month = pick(['2030-06', '2030-03', '2030-11']);
  const kind = pick(['year', 'month', 'legacy'] as const);
  const start = kind === 'legacy' ? 'legacy' : pick(BILLABLE);
  const startInterval = kind === 'year' ? 'year' : 'month';
  const count = 1 + Math.floor(rnd() * 3);
  const slots = new Set<number>();
  while (slots.size < count) slots.add(Math.floor(rnd() * 28) * 24 + 7 + Math.floor(rnd() * 14));
  const steps: Step[] = [];
  let plan = start;
  for (const slot of [...slots].sort((a, b) => a - b)) {
    const next =
      rnd() < 0.25 && plan !== 'legacy' ? plan : pick(BILLABLE.filter((p) => p !== plan));
    steps.push({
      plan: next,
      interval: rnd() < 0.5 ? 'year' : 'month',
      day: Math.floor(slot / 24),
      hour: slot % 24,
    });
    plan = next;
  }
  return { month, start, startInterval, steps, horizon: rnd() < 0.4 ? 26 : 2 };
}

/**
 * What the days of the window cost, from the rules alone. A monthly day costs its plan's fee over the month's days; an
 * annual day its plan's annual fee over the days of its term. Terms end on period boundaries: the head's twelve months
 * after it started, a switch's after the period it was set in, renewals twelve months on. The head's term is paid
 * before the window; what is billed past the window (the next advance) is taken off.
 */
function annualExpected(sc: AnnualCase): number {
  const lens: number[] = []; // lens[i] is the days of month M+i-1
  let m = prevMonthOf(sc.month);
  for (let i = 0; i < 64; i++) {
    const per = periodOf(m, ZONE);
    lens.push(daysBetween(per, ZONE, per.startMs, per.endMs).length);
    m = nextMonthOf(m);
  }
  // Day offset of the start of month M+i (negative before M).
  const at = (i: number): number => {
    let n = 0;
    for (let k = 0; k < i + 1; k++) n += lens[k] ?? 0;
    return n - (lens[0] ?? 0);
  };
  const abs = (x: Step): number => at(x.months ?? 0) + x.day;
  const planAt = (d: number): string =>
    sc.steps.filter((x) => abs(x) <= d).at(-1)?.plan ?? sc.start;
  const first = sc.steps[0];
  const headYear = sc.startInterval === 'year';
  // The term in force in M, and the one a close opens.
  let term: { from: number; to: number } | null = headYear ? { from: at(-1), to: at(11) } : null;
  if (!headYear && sc.start === 'legacy' && first?.interval === 'year') {
    term = { from: abs(first), to: at(13) };
  }
  let sum = 0;
  const horizon = sc.horizon;
  for (let k = 0; k <= horizon; k++) {
    for (let d = at(k); d < at(k + 1); d++) {
      const plan = planAt(d);
      if (!billable(plan)) continue;
      while (term && d >= term.to) term = { from: term.to, to: term.to + sum12(term.to, at) };
      sum += term ? annual(plan) / (term.to - term.from) : monthly(plan) / (lens[k + 1] ?? 30);
    }
    // What the close of the month hands on: a move to monthly gives the term up, a move to annual opens one.
    const last = sc.steps.filter((x) => (x.months ?? 0) === k).at(-1);
    if (last?.interval === 'month') term = null;
    else if (last && !term) term = { from: at(k + 1), to: at(k + 13) };
  }
  // The advance of M+horizon+1 is billed but its days are outside the window.
  const after = at(horizon + 1);
  let unused: number;
  if (!term) unused = monthly(planAt(after));
  else {
    while (after >= term.to) term = { from: term.to, to: term.to + sum12(term.to, at) };
    unused = (annual(planAt(after)) * (term.to - after)) / (term.to - term.from);
  }
  // The head's term: its fee was paid before the window, for the days from M on as well.
  let prepaid = 0;
  if (headYear) prepaid = (annual(sc.start) * (at(11) - 0)) / (at(11) - at(-1));
  return sum + unused - prepaid;
}

/** The days of the twelve months after the day offset `from`, which is a month boundary. */
function sum12(from: number, at: (i: number) => number): number {
  let i = 0;
  while (at(i) < from) i++;
  return at(i + 12) - at(i);
}

describe('plan sets inside one period bill every service day once', () => {
  it('standard, legacy, standard in one month bills the return days once (S1 R6)', async () => {
    const steps: Step[] = [
      { plan: 'legacy', interval: 'month', day: 9, hour: 8 },
      { plan: 'standard', interval: 'month', day: 19, hour: 8 },
    ];
    const out = await run('2030-06', 'standard', steps);
    expect(out.oneOffs).toEqual([]);
    expect(out.carried).toBe(monthly('standard'));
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
      { plan: 'standard', interval: 'month', day: 4, hour: 8 },
      { plan: 'legacy', interval: 'month', day: 11, hour: 8 },
      { plan: 'standard', interval: 'month', day: 21, hour: 8 },
    ];
    const out = await run('2030-06', 'legacy', steps);
    expect(out.oneOffs).toEqual([prorate(monthly('standard'), 26, 30)]);
    expect(Math.abs(out.billed - out.expected)).toBeLessThanOrEqual(3);
    expect(out.nextAdvance).toBe(monthly('standard'));
  });

  it('an admin set to a cheaper billable plan credits the rest of the month pro rata', async () => {
    const out = await run('2030-06', 'business', [
      { plan: 'standard', interval: 'month', day: 14, hour: 9 },
    ]);
    expect(out.prorations).toEqual([prorate(monthly('standard') - monthly('business'), 16, 30)]);
    expect(out.prorations[0]).toBeLessThan(0);
    expect(Math.abs(out.billed - out.expected)).toBeLessThanOrEqual(1);
    expect(out.nextAdvance).toBe(monthly('standard'));
  });

  it('a set onto the plan the org is on closes: a catalog bump prorates nothing (S1 R9)', async () => {
    const out = await run('2030-06', 'standard', [
      { plan: 'standard', interval: 'month', day: 12, hour: 9 },
    ]);
    expect(out.prorations).toEqual([]);
    expect(out.billed).toBe(monthly('standard'));
    expect(out.nextAdvance).toBe(monthly('standard'));
  });

  it('a monthly set to annual on the same plan closes, and the next period opens the year (S1 R9)', async () => {
    const out = await run('2030-06', 'standard', [
      { plan: 'standard', interval: 'year', day: 12, hour: 9 },
    ]);
    expect(out.prorations).toEqual([]);
    expect(out.billed).toBe(monthly('standard'));
    expect(out.nextAdvance).toBe(annual('standard'));
  });

  it('a move onto a plan never billed with more than 7 days left carries no extras (S1 R8)', async () => {
    const steps: Step[] = [{ plan: 'legacy', interval: 'month', day: 5, hour: 9 }];
    const out = await run('2030-06', 'standard', steps, 200_000);
    expect(out.autoUp).toBe(false);
    expect(out.extras).toBe(0);
    expect(out.extraPlans).toEqual([]);
  });

  it('a move onto a plan never billed in the last 7 days rates and caps on the last billed plan (S1 R8)', async () => {
    const steps: Step[] = [{ plan: 'legacy', interval: 'month', day: 25, hour: 9 }];
    const out = await run('2030-06', 'standard', steps, 200_000);
    expect(out.autoUp).toBe(false);
    expect(out.extraPlans).toEqual(['standard']);
    // The cap is the next plan's list price: extras never go past it.
    expect(out.extras).toBe(monthly('business'));
  });

  it('50 seeded sequences: billed equals the days at the plan in effect, extras follow D3 and the cap', async () => {
    let cheaper = 0;
    let repeats = 0;
    let years = 0;
    let usageChecked = 0;
    let capped = 0;
    let below = 0;
    let unbilledEnd = 0;
    for (let seed = 1; seed <= 50; seed++) {
      const { month, start, steps, live } = sequence(seed);
      const base = await run(month, start, steps);
      const out = await run(month, start, steps, live);
      const tag = `seed ${seed} (${live}): ${label(month, start, steps)} billed ${out.billed} expected ${out.expected.toFixed(2)} (${out.detail})`;
      for (const o of [base, out]) {
        // An AutoUp at the close adds its gap line to the fees: only the runs without one are compared.
        if (!o.autoUp)
          expect(Math.abs(o.billed - o.expected), tag).toBeLessThanOrEqual(steps.length);
        // The D7 one-off bills the first entry into a billable plan from a non-billable start, and nothing else does.
        expect(o.oneOffs.length, tag).toBeLessThanOrEqual(1);
        if (start !== 'legacy') expect(o.oneOffs, tag).toEqual([]);
        // M-1's close carried M's advance on the plan the org started on.
        expect(o.carried, tag).toBe(monthly(start));
      }
      expect(base.autoUp, tag).toBe(false);
      expect(base.extras, tag).toBe(0);
      expect(base.nextAdvance, tag).toBe(
        base.endInterval === 'year' ? annual(base.endPlan) : monthly(base.endPlan),
      );
      cheaper += out.prorations.filter((p) => p < 0).length;
      repeats += steps.filter((s, i) => s.plan === (steps[i - 1]?.plan ?? start)).length;
      years += steps.filter((s) => s.interval === 'year').length;
      if (out.autoUp) continue;
      usageChecked++;
      // 1. Usage moves only the extras and what they cap.
      expect(out.fixed, tag).toEqual(base.fixed);
      expect(out.oneOffs, tag).toEqual(base.oneOffs);
      // 2 and 3. The extras are D3's: the end plan's, or the blend of the last 7 days, clamped by the cap.
      const want = expectedExtras(start, steps, live, out.days);
      expect(out.extras, tag).toBe(want.minor);
      // 4. Extras are named for a plan that is billed, and never past that plan's cap.
      for (const p of out.extraPlans) {
        expect(billable(p), tag).toBe(true);
        expect(out.extras, tag).toBeLessThanOrEqual(capFor(capInput, p as PlanId) ?? 0);
      }
      if (!billable(out.endPlan)) unbilledEnd++;
      if (want.plan && out.extras === capFor(capInput, want.plan as PlanId)) capped++;
      else if (out.extras > 0) below++;
    }
    // The generator reaches cheaper moves (credited, not skipped), repeated plans, annual sets, usage and the cap.
    expect(cheaper).toBeGreaterThan(5);
    expect(repeats).toBeGreaterThan(3);
    expect(years).toBeGreaterThan(3);
    expect(usageChecked).toBeGreaterThan(25);
    expect(unbilledEnd).toBeGreaterThan(3);
    expect(capped).toBeGreaterThan(0);
    expect(below).toBeGreaterThan(0);
  }, 120_000);

  const annualLines = async (orgId: string) => {
    const hits: { period: string; amount: number }[] = [];
    for (const st of await statementsOf(rk, orgId))
      for (const l of await linesOf(rk, st.id))
        if (l.kind === 'plan' && l.timing === 'advance' && l.amount_minor > 100_000)
          hits.push({ period: st.period_key, amount: l.amount_minor });
    return hits;
  };
  const termEnds = (orgId: string) =>
    all<{ interval: string; term_ends_at: number | null; change_kind: string }>(
      rk.kit.env.DB,
      'SELECT interval, term_ends_at, change_kind FROM billing_subscriptions WHERE org_id = ? ORDER BY starts_at',
      [orgId],
    );

  it('an admin move from annual to monthly credits the unused term once, then bills monthly (S1 R10)', async () => {
    const sc: AnnualCase = {
      month: '2030-06',
      start: 'standard',
      startInterval: 'year',
      steps: [{ plan: 'standard', interval: 'month', day: 14, hour: 9 }],
      horizon: 13,
    };
    const out = await run(sc.month, sc.start, sc.steps, 0, sc);
    // The term runs 2030-05-01 to 2031-05-01: 365 days, 304 of them left at the end of June.
    expect(out.prorations).toEqual([-prorate(annual('standard'), 304, 365)]);
    expect(Math.abs(out.total - annualExpected(sc))).toBeLessThanOrEqual(2);
    // A year of closes later, the monthly fee has billed every month once and no annual fee has.
    expect(await annualLines(out.orgId)).toEqual([]);
  });

  it('an admin move to a dearer plan and to monthly prorates the plan to the period end only (S1 R10)', async () => {
    const sc: AnnualCase = {
      month: '2030-06',
      start: 'standard',
      startInterval: 'year',
      steps: [{ plan: 'business', interval: 'month', day: 9, hour: 9 }],
      horizon: 13,
    };
    const out = await run(sc.month, sc.start, sc.steps, 0, sc);
    expect(out.prorations).toHaveLength(2);
    expect(Math.abs(out.total - annualExpected(sc))).toBeLessThanOrEqual(3);
  });

  it('a move to annual on local day 0 writes the term end and bills the term once (S1 R11)', async () => {
    const sc: AnnualCase = {
      month: '2030-06',
      start: 'standard',
      startInterval: 'month',
      steps: [{ plan: 'standard', interval: 'year', day: 0, hour: 8 }],
      horizon: 13,
    };
    const out = await run(sc.month, sc.start, sc.steps, 0, sc);
    const rows = await termEnds(out.orgId);
    const set = rows.find((r) => r.change_kind === 'admin');
    // Twelve months after the end of June, on local midnight: not the set day plus twelve months.
    expect(set?.term_ends_at).toBe(periodOf('2031-07', ZONE).startMs);
    // The advance of 2030-07 opens the term; the next is billed at the close of 2031-06 and not before.
    expect((await annualLines(out.orgId)).map((h) => h.period)).toEqual(['2030-06', '2031-06']);
    expect(Math.abs(out.total - annualExpected(sc))).toBeLessThanOrEqual(2);
  });

  it('26 months of closes on an annual plan bill three annual terms, each at its renewal close (S1 renewals)', async () => {
    const sc: AnnualCase = {
      month: '2030-06',
      start: 'standard',
      startInterval: 'month',
      steps: [{ plan: 'standard', interval: 'year', day: 0, hour: 8 }],
      horizon: 26,
    };
    const out = await run(sc.month, sc.start, sc.steps, 0, sc);
    const hits = await annualLines(out.orgId);
    expect(hits.map((h) => h.period)).toEqual(['2030-06', '2031-06', '2032-06']);
    expect(hits.every((h) => h.amount === annual('standard'))).toBe(true);
    const rows = await termEnds(out.orgId);
    expect(rows.filter((r) => r.change_kind === 'renewal').map((r) => r.term_ends_at)).toEqual([
      periodOf('2032-07', ZONE).startMs,
      periodOf('2033-07', ZONE).startMs,
    ]);
    expect(Math.abs(out.total - annualExpected(sc))).toBeLessThanOrEqual(2);
  });

  it('an annual head carried in renews twice in 26 months, once a year (S1 renewals)', async () => {
    const sc: AnnualCase = {
      month: '2030-06',
      start: 'standard',
      startInterval: 'year',
      steps: [{ plan: 'business', interval: 'year', day: 12, hour: 8 }],
      horizon: 26,
    };
    const out = await run(sc.month, sc.start, sc.steps, 0, sc);
    expect((await annualLines(out.orgId)).map((h) => h.period)).toEqual(['2031-04', '2032-04']);
    expect(Math.abs(out.total - annualExpected(sc))).toBeLessThanOrEqual(3);
  });

  it('an annual to annual set carries the term whole: a later move to monthly credits at its true length (S1 R12)', async () => {
    const sc: AnnualCase = {
      month: '2030-06',
      start: 'standard',
      startInterval: 'year',
      steps: [
        { plan: 'business', interval: 'year', day: 12, hour: 8 },
        { plan: 'business', interval: 'month', day: 5, hour: 8, months: 2 },
      ],
      horizon: 4,
    };
    const out = await run(sc.month, sc.start, sc.steps, 0, sc);
    // The term runs 2030-05-01 to 2031-05-01, 365 days; 242 are left at the end of August, the set's period.
    const aug = (await statementsOf(rk, out.orgId)).find((r) => r.period_key === '2030-08');
    const credits = (await linesOf(rk, aug?.id ?? ''))
      .filter((l) => l.kind === 'proration')
      .map((l) => l.amount_minor);
    expect(credits).toEqual([-prorate(annual('business'), 242, 365)]);
    expect(Math.abs(out.total - annualExpected(sc))).toBeLessThanOrEqual(3);
  });

  it('a self-serve annual upgrade in mid-period renews once a year over 26 months (S1 renewals)', async () => {
    const sc: AnnualCase = {
      month: '2030-06',
      start: 'standard',
      startInterval: 'month',
      steps: [{ plan: 'business', interval: 'year', day: 12, hour: 8, self: true }],
      horizon: 26,
    };
    const out = await run(sc.month, sc.start, sc.steps, 0, sc);
    // The term opens at the close of M and renews at the closes of 2031-06 and 2032-06: one fee a year, none doubled.
    const hits = await annualLines(out.orgId);
    expect(hits.map((h) => h.period)).toEqual(['2030-06', '2031-06', '2032-06']);
    expect(hits.every((h) => h.amount === annual('business'))).toBe(true);
    const rows = await termEnds(out.orgId);
    expect(rows.filter((r) => r.change_kind === 'renewal').map((r) => r.term_ends_at)).toEqual([
      periodOf('2032-07', ZONE).startMs,
      periodOf('2033-07', ZONE).startMs,
    ]);
    // No day goes unbilled and none twice: the total is the oracle's.
    expect(Math.abs(out.total - annualExpected(sc))).toBeLessThanOrEqual(3);
  });

  it('a self-serve annual to annual upgrade two months before renewal keeps the paid term (S1 re-check 7)', async () => {
    const sc: AnnualCase = {
      month: '2030-06',
      start: 'standard',
      startInterval: 'year',
      steps: [{ plan: 'business', interval: 'year', day: 10, hour: 8, months: 9, self: true }],
      horizon: 26,
    };
    const out = await run(sc.month, sc.start, sc.steps, 0, sc);
    // The term ends 2031-05-01 whatever the upgrade day: the renewal closes in 2031-04, then every twelve months.
    expect((await annualLines(out.orgId)).map((h) => h.period)).toEqual(['2031-04', '2032-04']);
    const rows = await termEnds(out.orgId);
    expect(rows.find((r) => r.change_kind === 'upgrade')?.term_ends_at).toBe(
      periodOf('2031-05', ZONE).startMs,
    );
    // Every day is billed at its plan, with no free months.
    expect(Math.abs(out.total - annualExpected(sc))).toBeLessThanOrEqual(3);
  });

  it('a self-serve monthly to annual upgrade ends its term on a period boundary: a later admin move credits it whole (S1 S2)', async () => {
    const sc: AnnualCase = {
      month: '2030-06',
      start: 'standard',
      startInterval: 'month',
      steps: [
        { plan: 'business', interval: 'year', day: 12, hour: 8, self: true },
        { plan: 'business', interval: 'month', day: 9, hour: 8, months: 8 },
      ],
      horizon: 10,
    };
    const out = await run(sc.month, sc.start, sc.steps, 0, sc);
    const rows = await termEnds(out.orgId);
    expect(rows.find((r) => r.change_kind === 'upgrade')?.term_ends_at).toBe(
      periodOf('2031-07', ZONE).startMs,
    );
    // The term runs 2030-07-01 to 2031-07-01, 365 days; 122 are left at the end of February.
    const feb = (await statementsOf(rk, out.orgId)).find((r) => r.period_key === '2031-02');
    const credits = (await linesOf(rk, feb?.id ?? ''))
      .filter((l) => l.kind === 'proration')
      .map((l) => l.amount_minor);
    expect(credits).toEqual([-prorate(annual('business'), 122, 365)]);
    expect(Math.abs(out.total - annualExpected(sc))).toBeLessThanOrEqual(3);
  });

  it('the preview of a mid-period monthly to annual upgrade shows the fee and day the next close bills (S1 re-check 8)', async () => {
    const seen: { preview?: PlanChangePreviewDto } = {};
    const sc: AnnualCase = {
      month: '2030-06',
      start: 'standard',
      startInterval: 'month',
      steps: [{ plan: 'business', interval: 'year', day: 12, hour: 8, self: true, seen }],
      horizon: 1,
    };
    const out = await run(sc.month, sc.start, sc.steps, 0, sc);
    const closed = (await statementsOf(rk, out.orgId)).find((r) => r.period_key === '2030-06');
    const fee = (await linesOf(rk, closed?.id ?? '')).filter(
      (l) => l.kind === 'plan' && l.timing === 'advance',
    );
    expect(fee).toHaveLength(1);
    expect(seen.preview?.annualFee).toEqual({
      amountMinor: fee[0]?.amount_minor,
      on: '2030-07-01',
    });
  });

  it('annual terms: every service day is billed once at its plan and interval, renewals included (S1 R10, R11)', async () => {
    let long = 0;
    let leaving = 0;
    let switching = 0;
    let headYear = 0;
    let legacyYear = 0;
    for (let seed = 1; seed <= ANNUAL_SEEDS + LATER_CASES.length; seed++) {
      const sc = LATER_CASES[seed - ANNUAL_SEEDS - 1] ?? annualSequence(seed);
      const out = await run(sc.month, sc.start, sc.steps, 0, {
        startInterval: sc.startInterval,
        horizon: sc.horizon,
      });
      const want = annualExpected(sc);
      const tag = `annual seed ${seed}: ${sc.month} ${sc.start}/${sc.startInterval}/h${sc.horizon} -> ${sc.steps.map((x) => `${x.plan}/${x.interval}@${x.day}`).join(' -> ')} total ${out.total} want ${want.toFixed(2)}`;
      expect(Math.abs(out.total - want), tag).toBeLessThanOrEqual(sc.steps.length + 3);
      if (sc.horizon > 12) long++;
      if (sc.startInterval === 'year') headYear++;
      if (sc.start === 'legacy' && sc.steps[0]?.interval === 'year') legacyYear++;
      if (sc.startInterval === 'year' && sc.steps.at(-1)?.interval === 'month') leaving++;
      if (sc.startInterval === 'month' && sc.steps.at(-1)?.interval === 'year') switching++;
    }
    expect(long).toBeGreaterThan(2);
    expect(headYear).toBeGreaterThan(2);
    expect(leaving).toBeGreaterThan(1);
    expect(switching).toBeGreaterThan(1);
    expect(legacyYear).toBeGreaterThan(0);
  }, 120_000);
});
