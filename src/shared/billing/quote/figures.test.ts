import { describe, expect, it } from 'vitest';
import { CATALOG_V1 } from '../../catalog/v1.ts';
import {
  COST_MODEL_DEFAULT as C,
  QUOTE_GUIDE_DEFAULT as G,
  type QuoteInput,
  QuoteInputSchema,
} from '../../contracts/quotes.ts';
import { baseCost, floorOf, marginPct } from './cost.ts';
import { quoteFigures } from './figures.ts';

const input: QuoteInput = {
  customer: { orgId: null, prospect: 'Harbor Fest', budget: null, discountClass: false },
  volumes: {
    livePeak: 40_000,
    peakMonths: 6,
    issuedPerMonth: 30_000,
    emailsPerMonth: 60_000,
    scanners: 40,
    doorStaff: 200,
    teamMembers: 30,
    developerSeats: 5,
    orgs: 1,
    webAddresses: 1,
    managedIds: 1,
    apiPeakPerMinute: 600,
  },
  features: {
    uptimePct: '99.5',
    teamSync: false,
    auditSevenYears: false,
    namedContact: false,
    dpa: false,
    stagingOrgs: false,
    orgApi: false,
  },
  terms: { termMonths: 12, billing: 'monthly', netDays: 30 },
};
const run = (over: Partial<QuoteInput> = {}) =>
  quoteFigures(CATALOG_V1, { ...input, ...over }, G, C);
const big: Partial<QuoteInput> = {
  volumes: {
    ...input.volumes,
    livePeak: 2_000_000,
    peakMonths: 12,
    issuedPerMonth: 1_000_000,
    emailsPerMonth: 3_000_000,
    scanners: 400,
  },
  features: { ...input.features, uptimePct: '99.9', namedContact: true },
  terms: { ...input.terms, termMonths: 36 },
};

describe('quote cost and floor', () => {
  it('costs live passes averaged over the year, emails, scanners and support hours', () => {
    const f = run();
    // 40,000 × 6/12 × 0.0174¢; 60,000 × 0.035¢; 40 × 4¢; 2 h × $40; fee capped at $5.
    expect(f.cost.lines).toEqual([
      { line: 'live_passes', minor: 348 },
      { line: 'emails', minor: 2100 },
      { line: 'scanners', minor: 160 },
      { line: 'support', minor: 8000 },
      { line: 'payment', minor: 500 },
    ]);
    expect(f.cost.totalMinor).toBe(11_108);
    expect(f.floorMinor).toBe(G.floorMinMinor);
  });

  it('sets the floor at a 70% margin including the fee at the floor, on both fee branches', () => {
    const base = { lines: { live_passes: 0, emails: 0, scanners: 0, support: 0 }, total: 1_000 };
    const open = { ...G, floorMinMinor: 0 };
    // Fee below its cap: F = 1000 ÷ (0.30 − 0.008).
    expect(floorOf(base, input.terms, open, C)).toBe(3_425);
    const large = { ...base, total: 1_000_000 };
    // Fee at its cap: monthly $5, annual $5 ÷ 12.
    expect(floorOf(large, input.terms, open, C)).toBe(3_335_000);
    expect(floorOf(large, { ...input.terms, billing: 'annual' }, open, C)).toBe(3_333_473);
    expect(marginPct(3_335_000, large, input.terms, C)).toBe(70);
  });

  it('counts named-contact support hours', () => {
    expect(
      baseCost(input.volumes, { ...input.features, namedContact: true }, C).lines.support,
    ).toBe(16_000);
  });
});

describe('list equivalent and suggested', () => {
  it('picks the cheapest self-serve plan covering the volumes, with packs', () => {
    const f = run();
    // Business: $349 + 200 live blocks × $1 + 30 email blocks × $1 + one managed ID $29.
    expect(f.listEquivalent).toEqual({
      plan: 'business',
      totalMinor: 60_800,
      addons: [{ id: 'managed-pass-type-id', quantity: 1 }],
    });
    expect(f.valueMinor).toBe(60_800);
    expect(f.suggestedMinor).toBe(G.floorMinMinor);
  });

  it('adds the add-ons the features need', () => {
    const f = run({ features: { ...input.features, teamSync: true, auditSevenYears: true } });
    expect(f.listEquivalent?.addons.map((a) => a.id)).toEqual([
      'managed-pass-type-id',
      'team-sync',
      'audit-7y',
    ]);
    expect(f.listEquivalent?.totalMinor).toBe(60_800 + 4_900 + 9_900);
  });

  it('rates large volumes uncapped, then bands, uplifts and the term discount', () => {
    const f = run(big);
    expect(f.listEquivalent).toEqual({
      plan: 'premium',
      totalMinor: 2_617_900,
      addons: [{ id: 'scanners-50', quantity: 6 }],
    });
    // (2,617,900 × 0.70 + $500 + $250) × 0.90.
    expect(f.valueMinor).toBe(1_716_777);
    expect(f.suggestedMinor).toBe(1_716_777);
    expect(f.floorMinor).toBe(526_334);
    expect(f.marginPct.quoted).toBeGreaterThan(90);
  });

  it('has no list equivalent when no self-serve plan reaches the API peak', () => {
    const f = run({ volumes: { ...input.volumes, apiPeakPerMinute: 20_000 } });
    expect(f.listEquivalent).toBeNull();
    expect(f.valueMinor).toBeNull();
    expect(f.suggestedMinor).toBe(f.floorMinor);
  });

  it('lifts Suggested to the stated budget and flags a quote below floor and budget', () => {
    const f = run({
      customer: { ...input.customer, budget: { lowMinor: 300_000, highMinor: 400_000 } },
      quotedMinor: 100_000,
    });
    expect(f.suggestedMinor).toBe(300_000);
    expect(f.quotedMinor).toBe(100_000);
    expect(f.flags).toEqual({ belowFloor: true, belowBudget: true, marginTooLow: false });
    expect(f.marginPct.quoted).toBe(88.9);
  });

  it('refuses a margin under 50%', () => {
    expect(run({ ...big, quotedMinor: 300_000 }).flags.marginTooLow).toBe(true);
  });
});

describe('rates and allowances', () => {
  it('prices blocks from the list plan, never under the cost floor', () => {
    const f = run();
    expect(f.rateFloors).toEqual({
      live_passes: { per: 100, minor: 6 },
      passes_issued: { per: 100, minor: 0 },
      emails: { per: 1000, minor: 117 },
    });
    expect(f.rates).toEqual({
      live_passes: { per: 100, minor: 100 },
      passes_issued: { per: 100, minor: 60 },
      emails: { per: 1000, minor: 117 },
    });
  });

  it('includes volume × 1.2 rounded up: live to 5,000, issued and emails to 10,000', () => {
    expect(run().allowances).toEqual({
      live_passes: 50_000,
      passes_issued: 40_000,
      emails: 80_000,
    });
  });
});

describe('quote input', () => {
  it('names an organization or a prospect, not both', () => {
    const both = {
      ...input,
      customer: { ...input.customer, orgId: '0193a1b2-7c00-7000-8000-0000000000a1' },
    };
    expect(QuoteInputSchema.safeParse(both).success).toBe(false);
    expect(QuoteInputSchema.safeParse(input).success).toBe(true);
  });
});
