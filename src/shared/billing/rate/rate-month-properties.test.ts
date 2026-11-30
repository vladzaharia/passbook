import { describe, expect, it } from 'vitest';
import { nextPlan } from '../../catalog/offers.ts';
import { BILLED_METERS, type BilledMeterId, type PlanId } from '../../catalog/types.ts';
import { CATALOG_V1 as catalog } from '../../catalog/v1.ts';
import { autoUpCheck } from './auto-up.ts';
import { rateMonth } from './rate-month.ts';
import type { HeldAddonLine, RateInput, RateUsage } from './types.ts';

/** mulberry32: a fixed seed, so every run sees the same cases. */
const seeded = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const RUNS = 400;
const LADDER: PlanId[] = ['starter', 'standard', 'business', 'premium'];
const MAX: RateUsage = { live_passes: 60_000, passes_issued: 200_000, emails: 250_000 };
const NO_CAP = 100_000_000;

const cases = (seed: number) => {
  const r = seeded(seed);
  const int = (n: number) => Math.floor(r() * n);
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)] as T;
  const usageOf = (): RateUsage => {
    const u = { live_passes: 0, passes_issued: 0, emails: 0 };
    for (const m of BILLED_METERS) u[m] = int(MAX[m] * r() ** 2 + 1);
    return u;
  };
  const addonsOn = (plan: PlanId): HeldAddonLine[] =>
    catalog.addons
      .filter((a) => a.plans[plan] && r() < 0.25)
      .map((a) => ({ id: a.id, quantity: a.kind === 'pack' ? 1 + int(3) : 1 }));
  return Array.from({ length: RUNS }, () => {
    const plan = pick(LADDER);
    const input: RateInput = {
      catalog,
      plan,
      interval: 'month',
      days: 28 + int(4),
      usage: usageOf(),
      addons: addonsOn(plan),
      discount: r() < 0.3,
    };
    return { input, int, pick, r };
  });
};

describe('rateMonth properties (seeded)', () => {
  it('rates on the subscription plan, or a plan on its path after a recount', () => {
    for (const { input, r } of cases(1)) {
      const next = nextPlan(catalog, input.plan);
      const moved = next && r() < 0.5;
      const x = moved ? { ...input, changes: [{ kind: 'auto_up' as const, to: next.id }] } : input;
      const e = rateMonth(x).evidence;
      expect(e.plan).toBe(moved ? next.id : input.plan);
      expect([input.plan, e.plan]).toContain(e.billedOn);
      for (const l of rateMonth(x).lines) if (l.kind === 'extra') expect(l.plan).toBe(e.billedOn);
    }
  });

  it('a firing month never bills above the starting plan on the same usage', () => {
    let fired = 0;
    for (const { input } of cases(2)) {
      const check = autoUpCheck(input);
      if (!check.to) continue;
      const stay = rateMonth({ ...input, capMinor: NO_CAP }).total;
      const move = rateMonth({
        ...input,
        capMinor: NO_CAP,
        changes: [{ kind: 'auto_up', to: check.to }],
      });
      expect(move.total).toBeLessThanOrEqual(stay);
      if (check.fires) {
        fired++;
        expect(move.evidence.billedOn).toBe(check.to);
        expect(move.total).toBeLessThan(stay);
      }
    }
    expect(fired).toBeGreaterThan(20);
  });

  it('extras never cost more on a higher plan', () => {
    for (const { input } of cases(3)) {
      const extras = LADDER.map(
        (plan) => rateMonth({ ...input, plan, addons: [], capMinor: NO_CAP }).evidence.extrasMinor,
      );
      for (let i = 1; i < extras.length; i++) {
        expect(extras[i]).toBeLessThanOrEqual(extras[i - 1] ?? 0);
      }
    }
  });

  it('the clamp never bills extras above the cap', () => {
    for (const { input, int, r } of cases(4)) {
      const capMinor = r() < 0.5 ? int(100_000) : undefined;
      const res = rateMonth({ ...input, ...(capMinor === undefined ? {} : { capMinor }) });
      const billed = res.lines
        .filter((l) => l.kind === 'extra' || l.kind === 'over_cap')
        .reduce((n, l) => n + l.amountMinor, 0);
      expect(billed).toBeLessThanOrEqual(res.evidence.capMinor ?? Number.POSITIVE_INFINITY);
      expect(billed).toBe(Math.min(res.evidence.extrasMinor, res.evidence.capMinor ?? NO_CAP));
    }
  });

  it('as usage grows, diff never falls by more than one block of the next plan', () => {
    for (const { input, int, pick } of cases(5)) {
      const next = nextPlan(catalog, input.plan);
      if (!autoUpCheck(input).to || !next?.meters) continue;
      const meter: BilledMeterId = pick(BILLED_METERS);
      const t = next.meters[meter];
      const block = t.kind === 'blocks' ? t.blockMinor : 0;
      let prev = autoUpCheck(input).diffMinor;
      let usage = input.usage;
      for (let step = 0; step < 20; step++) {
        usage = { ...usage, [meter]: usage[meter] + 1 + int(5_000) };
        const diff = autoUpCheck({ ...input, usage }).diffMinor;
        expect(diff).toBeGreaterThanOrEqual(prev - block);
        prev = diff;
      }
    }
  });
});
