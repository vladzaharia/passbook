import { describe, expect, it } from 'vitest';
import type { Catalog } from '../../catalog/types.ts';
import { CATALOG_V1 } from '../../catalog/v1.ts';
import { rateMonth } from './rate-month.ts';
import type { RateInput, RateLine } from './types.ts';

const usage = (live: number) => ({ live_passes: live, passes_issued: 0, emails: 0 });
const rate = (x: Partial<RateInput>) =>
  rateMonth({
    catalog: CATALOG_V1,
    plan: 'starter',
    interval: 'month',
    days: 31,
    usage: usage(0),
    ...x,
  });
const kinds = (lines: RateLine[]) => lines.map((l) => [l.kind, l.amountMinor]);
const classWith = (flags: Record<string, boolean>): Catalog =>
  ({
    ...CATALOG_V1,
    terms: {
      ...CATALOG_V1.terms,
      discountClass: { ...CATALOG_V1.terms.discountClass, ...flags },
    },
  }) as Catalog;
const year = (daysLeft: number) => ({ starts: false, days: 365, daysLeft });
const kioskYear = (daysLeft: number, live: number): Partial<RateInput> => ({
  plan: 'standard',
  interval: 'year',
  term: year(daysLeft),
  addons: [{ id: 'kiosk-walk-ins', quantity: 1 }],
  usage: usage(live),
  changes: [{ kind: 'auto_up', to: 'business' }],
});

describe('plan changes', () => {
  it('rates an upgrade from an unbilled plan: Unlimited to Season Pass on day 10 of 30', () => {
    const r = rate({
      plan: 'legacy',
      days: 30,
      usage: usage(20000),
      changes: [{ kind: 'upgrade', to: 'standard', day: 10 }],
    });
    expect(kinds(r.lines)).toEqual([
      ['proration', 9933],
      ['extra', 18750],
    ]);
    expect(r.total).toBe(28683);
  });

  it('credits a chosen move to a cheaper plan, and onto a plan never billed, for the days left (S1 R6)', () => {
    const r = rate({
      plan: 'business',
      days: 30,
      changes: [
        { kind: 'upgrade', to: 'standard', day: 10 },
        { kind: 'upgrade', to: 'legacy', day: 20 },
      ],
    });
    expect(kinds(r.lines).filter(([k]) => k === 'proration')).toEqual([
      ['proration', -13333],
      ['proration', -4967],
    ]);
  });

  it('refuses a chosen move to the same plan or a quoted one', () => {
    expect(() => rate({ changes: [{ kind: 'upgrade', to: 'starter', day: 3 }] })).toThrow(
      'no change from starter to starter',
    );
    expect(() => rate({ changes: [{ kind: 'upgrade', to: 'enterprise', day: 3 }] })).toThrow(
      'no change from starter to enterprise',
    );
  });

  it('refuses changes out of day order', () => {
    expect(() =>
      rate({
        changes: [
          { kind: 'upgrade', to: 'standard', day: 20 },
          { kind: 'upgrade', to: 'business', day: 10 },
        ],
      }),
    ).toThrow('changes out of day order');
  });

  it('blends allowances over every segment of the last 7 days (D3)', () => {
    const r = rate({
      usage: usage(5000),
      changes: [
        { kind: 'upgrade', to: 'standard', day: 25 },
        { kind: 'upgrade', to: 'business', day: 28 },
      ],
    });
    // (750 × 25 + 7,500 × 3 + 20,000 × 3) / 31, rounded up.
    expect(r.evidence.meters.find((m) => m.meter === 'live_passes')?.included).toBe(3267);
  });

  it('a move onto a plan never billed with more than 7 days left carries no extras (S1 R8)', () => {
    const r = rate({
      plan: 'standard',
      days: 30,
      usage: usage(200_000),
      changes: [{ kind: 'upgrade', to: 'legacy', day: 5 }],
    });
    expect(r.lines.filter((l) => l.kind === 'extra' || l.kind === 'over_cap')).toEqual([]);
    expect(r.evidence.extrasMinor).toBe(0);
  });

  it('a move onto a plan never billed in the last 7 days rates and caps on the last billed plan (S1 R8)', () => {
    const r = rate({
      plan: 'standard',
      days: 30,
      usage: usage(200_000),
      changes: [{ kind: 'upgrade', to: 'legacy', day: 25 }],
    });
    const extra = r.lines.filter((l) => l.kind === 'extra');
    expect(extra.length).toBeGreaterThan(0);
    expect(extra.every((l) => l.plan === 'standard')).toBe(true);
    const cap = r.evidence.capMinor;
    expect(cap).not.toBeNull();
    const extras = extra.reduce((n, l) => n + l.amountMinor, 0);
    const over = r.lines.find((l) => l.kind === 'over_cap')?.amountMinor ?? 0;
    expect(extras + over).toBeLessThanOrEqual(cap ?? 0);
    expect(extras).toBeGreaterThan(cap ?? 0);
  });

  it('rates an add-on bought on the plan an upgrade reached', () => {
    const r = rate({
      addons: [{ id: 'own-pass-type-id', quantity: 1, fromDay: 10, plan: 'standard' }],
      changes: [{ kind: 'upgrade', to: 'standard', day: 5 }],
    });
    expect(kinds(r.lines)).toEqual([
      ['plan', 3900],
      ['addon', 1287],
      ['proration', 9226],
    ]);
    expect(r.total).toBe(14413);
  });

  it('refuses an add-on bought on a plan before the upgrade to it', () => {
    expect(() =>
      rate({
        addons: [{ id: 'own-pass-type-id', quantity: 1, fromDay: 3, plan: 'standard' }],
        changes: [{ kind: 'upgrade', to: 'standard', day: 5 }],
      }),
    ).toThrow('before the period reached it');
  });

  it('keeps a chosen upgrade, re-based, when an AutoUp move before it is dropped (rule 2a)', () => {
    const r = rate({
      usage: usage(4400),
      changes: [
        { kind: 'auto_up', to: 'standard' },
        { kind: 'upgrade', to: 'business', day: 27 },
      ],
    });
    // Admit One to Backstage for 4 of 31 days, then Backstage extras: below Backstage's price (lead decision).
    expect(kinds(r.lines)).toEqual([
      ['plan', 3900],
      ['proration', 4000],
      ['extra', 1200],
    ]);
    expect(r.total).toBe(9100);
    expect(r.evidence.candidates?.map((c) => [c.path, c.totalMinor, c.chosen])).toEqual([
      [['starter', 'standard', 'business'], 17481, false],
      [['starter', 'business'], 9100, true],
    ]);
  });
});

describe('annual AutoUp with add-ons', () => {
  it('compares paths without the future credit, then applies it to the winner', () => {
    const r = rate(kioskYear(100, 14100));
    expect(r.evidence.candidates?.map((c) => [c.totalMinor, c.chosen])).toEqual([
      [14204, false],
      [9900, true],
    ]);
    expect(kinds(r.lines)).toEqual([
      ['extra', 9900],
      ['addon_included', -5482],
    ]);
    expect(r.total).toBe(4418);
  });

  it('never bills below zero: the excess carries forward', () => {
    const r = rate({ ...kioskYear(334, 0) });
    expect(r.total).toBe(0);
    expect(r.evidence.carryMinor).toBe(24074);
    expect(kinds(r.lines)).toEqual([
      ['addon_included', -24074],
      ['credit_carry', 24074],
    ]);
  });
});

describe('lead decisions', () => {
  it('rule 2a compares unclamped; the cap clamps the final total', () => {
    const r = rate({
      addons: [
        { id: 'desk-approvals', quantity: 1 },
        { id: 'self-check-in', quantity: 1 },
      ],
      usage: usage(3000),
      capMinor: 4000,
      changes: [{ kind: 'auto_up', to: 'standard' }],
    });
    // Clamped, the starting plan would be 14,700; unclamped it is 17,600, so the move wins.
    expect(r.evidence.candidates?.map((c) => [c.plan, c.totalMinor, c.chosen])).toEqual([
      ['standard', 14900, true],
      ['starter', 17600, false],
    ]);
    expect(r.total).toBe(14900);
  });
});

describe('discount class flags', () => {
  const annual: Partial<RateInput> = {
    plan: 'standard',
    interval: 'year',
    discount: true,
    term: { starts: true, days: 365, daysLeft: 365 },
  };
  const monthly: Partial<RateInput> = {
    discount: true,
    addons: [{ id: 'desk-approvals', quantity: 1 }],
  };

  it('withAnnual: the class applies to an annual plan only when set', () => {
    expect(rate(annual).total).toBe(149000);
    expect(rate({ ...annual, catalog: classWith({ withAnnual: true }) }).total).toBe(111750);
  });

  it('onPlan and onAddons each gate their own lines', () => {
    expect(kinds(rate(monthly).lines)).toEqual([
      ['plan', 2925],
      ['addon', 2175],
    ]);
    expect(kinds(rate({ ...monthly, catalog: classWith({ onPlan: false }) }).lines)).toEqual([
      ['plan', 3900],
      ['addon', 2175],
    ]);
    expect(kinds(rate({ ...monthly, catalog: classWith({ onAddons: false }) }).lines)).toEqual([
      ['plan', 2925],
      ['addon', 2900],
    ]);
  });
});

describe('inputs refused', () => {
  it('a term that starts is paid for its own plan', () => {
    expect(() =>
      rate({
        plan: 'standard',
        interval: 'year',
        term: { starts: true, days: 365, daysLeft: 365, paidPlan: 'starter' },
      }),
    ).toThrow('paid for its own plan');
  });

  it('an event pass on an unbilled plan is refused, not dropped', () => {
    expect(() => rate({ plan: 'legacy', eventPasses: [{ size: 'S', attendees: 1 }] })).toThrow(
      'no event pass on legacy',
    );
  });

  it('credits created together apply in id order', () => {
    const c = (id: string) => ({ id, amountMinor: 3000, createdAt: 5, expiresAt: null });
    const r = rate({ credits: [c('b'), c('a')], at: 10 });
    expect(
      r.lines.filter((l) => l.kind === 'credit').map((l) => [l.creditId, l.amountMinor]),
    ).toEqual([
      ['a', -3000],
      ['b', -900],
    ]);
    expect(r.evidence.creditsLeft).toEqual([{ id: 'b', amountMinor: 2100 }]);
  });
});
