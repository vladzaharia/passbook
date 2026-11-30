import { describe, expect, it } from 'vitest';
import { CATALOG_V1 as catalog } from '../../catalog/v1.ts';
import { SIM_OVERLAY } from './fixtures/index.ts';
import { rateFinal, rateMonth } from './rate-month.ts';
import type { RateInput, RateLine } from './types.ts';

const usage = (live: number, issued = 0, emails = 0) => ({
  live_passes: live,
  passes_issued: issued,
  emails,
});
const rate = (x: Partial<RateInput>) =>
  rateMonth({ catalog, plan: 'starter', interval: 'month', days: 31, usage: usage(0), ...x });
const kinds = (lines: RateLine[]) => lines.map((l) => [l.kind, l.amountMinor]);

describe('rateMonth: own plan', () => {
  it("03's worked example: Admit One at 3,000 live, 6,000 issued, 4,000 emails is $118", () => {
    const r = rate({ usage: usage(3000, 6000, 4000) });
    expect(r.total).toBe(11800);
    expect(kinds(r.lines)).toEqual([
      ['plan', 3900],
      ['extra', 6900],
      ['extra', 1000],
    ]);
    expect(r.evidence.plan).toBe('starter');
    expect(r.evidence.billedOn).toBe('starter');
  });

  it('5,000 live on Admit One is $39 + $129 with no uplift line', () => {
    const r = rate({ usage: usage(5000) });
    expect(r.total).toBe(16800);
    expect(r.lines.map((l) => l.kind)).toEqual(['plan', 'extra']);
    expect(r.lines[1]).toMatchObject({ meter: 'live_passes', quantity: 43, timing: 'arrears' });
  });

  it('bills plan and add-ons in advance, extras in arrears (D2)', () => {
    const r = rate({ usage: usage(800), addons: [{ id: 'desk-approvals', quantity: 1 }] });
    expect(r.lines.map((l) => [l.kind, l.timing])).toEqual([
      ['plan', 'advance'],
      ['addon', 'advance'],
      ['extra', 'arrears'],
    ]);
  });

  it('prorates an add-on bought mid-month by local days', () => {
    const r = rate({ addons: [{ id: 'desk-approvals', quantity: 1, fromDay: 12 }] });
    expect(kinds(r.lines)).toEqual([
      ['plan', 3900],
      ['addon', 1777],
    ]);
  });

  it('takes 25% off plan and add-ons, never extras', () => {
    const r = rate({
      discount: true,
      usage: usage(3000),
      addons: [{ id: 'desk-approvals', quantity: 1 }],
    });
    expect(kinds(r.lines)).toEqual([
      ['plan', 2925],
      ['addon', 2175],
      ['extra', 6900],
    ]);
    expect(r.evidence.discountPct).toBe(25);
  });

  it('refuses an add-on the plan does not sell, and Enterprise without an overlay', () => {
    expect(() => rate({ addons: [{ id: 'audit-7y', quantity: 1 }] })).toThrow(RangeError);
    expect(() => rate({ plan: 'enterprise' })).toThrow(RangeError);
    expect(() => rate({ days: 0 })).toThrow(RangeError);
  });
});

describe('rateMonth: annual', () => {
  const term = { starts: true, days: 365, daysLeft: 365 };

  it('bills the annual price and add-ons at 10x when the term starts, with no discount', () => {
    const r = rate({
      plan: 'standard',
      interval: 'year',
      discount: true,
      term,
      addons: [{ id: 'kiosk-walk-ins', quantity: 1 }],
    });
    expect(kinds(r.lines)).toEqual([
      ['plan', 149000],
      ['addon', 29000],
    ]);
    expect(r.evidence.discountPct).toBe(0);
  });

  it('bills only extras in the other months, and prorates a mid-term add-on to term end', () => {
    const r = rate({
      plan: 'standard',
      interval: 'year',
      term: { starts: false, days: 365, daysLeft: 200 },
      usage: usage(7600),
      addons: [{ id: 'kiosk-walk-ins', quantity: 1, fromDay: 10 }],
    });
    expect(kinds(r.lines)).toEqual([
      ['addon', 15096],
      ['extra', 150],
    ]);
  });

  it('needs a term', () => {
    expect(() => rate({ interval: 'year' })).toThrow(RangeError);
  });
});

describe('rateMonth: cap (D9)', () => {
  it('clamps extras at the default cap, the next plan list price', () => {
    const r = rate({ usage: usage(7417) });
    expect(r.evidence.capMinor).toBe(14900);
    expect(r.lines.at(-1)).toEqual({ kind: 'over_cap', amountMinor: -5200, timing: 'arrears' });
    expect(r.total).toBe(3900 + 14900);
  });

  it('clamps at a custom cap; the top self-serve plan defaults to its own price', () => {
    expect(rate({ usage: usage(3000), capMinor: 5000 }).total).toBe(3900 + 5000);
    expect(rate({ plan: 'premium' }).evidence.capMinor).toBe(84900);
  });

  it('an overlay has no default cap', () => {
    const r = rate({ plan: 'enterprise', overlay: SIM_OVERLAY, usage: usage(100000) });
    expect(r.evidence.capMinor).toBeNull();
    expect(r.total).toBe(250000 + 25000);
  });
});

describe('rateMonth: overlays, Stub and unbilled plans', () => {
  it('rates an overlay: its price and meters, agreed meters unbilled, included and unpriced add-ons free', () => {
    const r = rate({
      plan: 'enterprise',
      overlay: { ...SIM_OVERLAY, includedAddons: [{ addonId: 'team-sync', quantity: 1 }] },
      discount: true,
      usage: usage(0, 300_101, 9_000_000),
      addons: [
        { id: 'team-sync', quantity: 1 },
        { id: 'audit-7y', quantity: 1 },
      ],
    });
    expect(kinds(r.lines)).toEqual([
      ['plan', 250000],
      ['extra', 40],
    ]);
    expect(r.evidence.unpriced).toEqual(['audit-7y']);
    expect(r.evidence.discountPct).toBe(0);
  });

  it('bills a yearly overlay only when its term starts', () => {
    const overlay = { ...SIM_OVERLAY, interval: 'year' as const };
    const x = { plan: 'enterprise' as const, interval: 'year' as const, overlay };
    expect(rate({ ...x, term: { starts: true, days: 365, daysLeft: 365 } }).total).toBe(250000);
    expect(rate({ ...x, term: { starts: false, days: 365, daysLeft: 100 } }).total).toBe(0);
    expect(() => rate({ ...x, interval: 'month' })).toThrow(RangeError);
  });

  it('never bills Stub past its hard limits', () => {
    const r = rate({ plan: 'trial', usage: usage(90, 150, 300) });
    expect(r.total).toBe(0);
    expect(r.evidence.meters.map((m) => m.overHard)).toEqual([true, false, true]);
  });

  it('gives Unlimited and Developer no lines', () => {
    expect(rate({ plan: 'legacy', usage: usage(1e6) }).lines).toEqual([]);
    expect(rate({ plan: 'developer' }).total).toBe(0);
  });
});

describe('rateMonth: event passes', () => {
  it('bills the fee in advance with the discount, extra attendees in arrears without it', () => {
    const r = rate({ discount: true, eventPasses: [{ size: 'M', attendees: 5250 }] });
    expect(r.lines.slice(1)).toEqual([
      { kind: 'event_pass', amountMinor: 33675, timing: 'advance', size: 'M' },
      { kind: 'event_pass_extra', amountMinor: 1200, timing: 'arrears', size: 'M', quantity: 3 },
    ]);
  });

  it('refuses attendees past XL (quoted) and an event pass on Stub', () => {
    expect(() => rate({ eventPasses: [{ size: 'XL', attendees: 50001 }] })).toThrow(RangeError);
    expect(rate({ eventPasses: [{ size: 'XL', attendees: 50000 }] }).total).toBe(3900 + 199900);
    expect(() => rate({ plan: 'trial', eventPasses: [{ size: 'S', attendees: 1 }] })).toThrow(
      RangeError,
    );
  });
});

describe('rateMonth: credits (D10)', () => {
  const credits = [
    { id: 'b', amountMinor: 1000, createdAt: 2, expiresAt: null },
    { id: 'a', amountMinor: 3000, createdAt: 1, expiresAt: null },
    { id: 'c', amountMinor: 500, createdAt: 0, expiresAt: 10 },
  ];

  it('applies after the cap, oldest first, drops expired ones, never below zero', () => {
    const r = rate({ credits, at: 10 });
    expect(r.lines.slice(1)).toEqual([
      { kind: 'credit', amountMinor: -3000, timing: 'arrears', creditId: 'a' },
      { kind: 'credit', amountMinor: -900, timing: 'arrears', creditId: 'b' },
    ]);
    expect(r.total).toBe(0);
    expect(r.evidence.creditsLeft).toEqual([{ id: 'b', amountMinor: 100 }]);
  });

  it('uses a credit that has not expired, and needs the time when one can', () => {
    expect(rate({ credits: credits.slice(2), at: 9 }).total).toBe(3400);
    expect(() => rate({ credits })).toThrow(RangeError);
  });
});

describe('rateFinal', () => {
  it('keeps only arrears, then applies credits', () => {
    const input: Partial<RateInput> = {
      usage: usage(3000, 6000, 4000),
      addons: [{ id: 'desk-approvals', quantity: 1 }],
      credits: [{ id: 'a', amountMinor: 500, createdAt: 0, expiresAt: null }],
    };
    const r = rateFinal({
      catalog,
      plan: 'starter',
      interval: 'month',
      days: 31,
      ...input,
    } as RateInput);
    expect(kinds(r.lines)).toEqual([
      ['extra', 6900],
      ['extra', 1000],
      ['credit', -500],
    ]);
    expect(r.total).toBe(7400);
  });
});
