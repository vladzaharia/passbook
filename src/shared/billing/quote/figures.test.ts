import { describe, expect, it } from 'vitest';
import { CATALOG_V1 } from '../../catalog/v1.ts';
import {
  COST_MODEL_DEFAULT as C,
  QUOTE_GUIDE_DEFAULT as G,
  QuoteGuideSchema,
  type QuoteInput,
  QuoteInputSchema,
} from '../../contracts/quotes.ts';
import { baseCost, floorOf, marginPct } from './cost.ts';
import { bandedValue, quoteFigures } from './figures.ts';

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
const FLOOR_MIN = 250_000;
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
  it('costs live passes at the full peak, emails, scanners and support hours', () => {
    const f = run();
    // 40,000 × 0.0174¢; 60,000 × 0.035¢; 40 × 4¢; 2 h × $40; fee capped at $5.
    expect(f.cost.lines).toEqual([
      { line: 'live_passes', minor: 696 },
      { line: 'emails', minor: 2100 },
      { line: 'scanners', minor: 160 },
      { line: 'support', minor: 8000 },
      { line: 'payment', minor: 500 },
    ]);
    expect(f.cost.totalMinor).toBe(11_456);
    expect(f.floorMinor).toBe(FLOOR_MIN);
  });

  it('sets the floor at a 70% margin including the fee at the floor, on both fee branches', () => {
    const base = { lines: { live_passes: 0, emails: 0, scanners: 0, support: 0 }, total: 1_000 };
    const open = G;
    // Fee below its cap: F = 1000 ÷ (0.30 − 0.008).
    expect(floorOf(base, input.terms, open, C, 0)).toBe(3_425);
    const large = { ...base, total: 1_000_000 };
    // Fee at its cap: monthly $5, annual $5 ÷ 12.
    expect(floorOf(large, input.terms, open, C, 0)).toBe(3_335_000);
    expect(floorOf(large, { ...input.terms, billing: 'annual' }, open, C, 0)).toBe(3_333_473);
    expect(marginPct(3_335_000, large, input.terms, C)).toBeCloseTo(70, 3);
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
    expect(f.suggestedMinor).toBe(FLOOR_MIN);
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
    // 2,617,900 × 0.70 is under the $25,000 boundary at its factor below (2,500,000 × 0.80), so (2,000,000 + $500 + $250) × 0.90.
    expect(f.valueMinor).toBe(1_867_500);
    expect(f.suggestedMinor).toBe(1_867_500);
    expect(f.floorMinor).toBe(526_334);
    expect(f.marginPct.quoted).toBeGreaterThan(90);
  });

  it('does not drop Suggested when the API peak goes past the top tier', () => {
    const at = (apiPeakPerMinute: number) =>
      run({ ...big, volumes: { ...big.volumes, apiPeakPerMinute } as QuoteInput['volumes'] });
    const top = at(6_000);
    const past = at(6_001);
    expect(top.flags.apiAboveTiers).toBe(false);
    expect(past.flags.apiAboveTiers).toBe(true);
    expect(past.listEquivalent?.plan).toBe('premium');
    expect(past.valueMinor).not.toBeNull();
    expect(past.suggestedMinor).toBeGreaterThanOrEqual(top.suggestedMinor);
    expect(past.rates).toEqual(top.rates);
  });

  it('keeps the value from falling across a band boundary', () => {
    const edges = G.bands.flatMap((b) => (b.belowMinor === null ? [] : [b.belowMinor]));
    let last = 0;
    for (let list = 0; list <= 3_000_000; list += 997) {
      const v = bandedValue(G, list);
      expect(v, `list ${list}`).toBeGreaterThanOrEqual(last);
      last = v;
    }
    for (const e of edges) {
      expect(bandedValue(G, e)).toBeGreaterThanOrEqual(bandedValue(G, e - 1));
      expect(bandedValue(G, e + 1)).toBeGreaterThanOrEqual(bandedValue(G, e));
    }
  });

  it('rates an annual quote at the annual price ÷ 12, with or without the discount class', () => {
    const rate = (discountClass: boolean, billing: 'annual' | 'monthly') =>
      run({
        customer: { ...input.customer, discountClass },
        terms: { ...input.terms, billing },
      }).listEquivalent?.totalMinor;
    // $3,490 ÷ 12 + $290 ÷ 12, rounded, + $200 live + $30 emails; the class never applies to annual.
    expect(rate(true, 'annual')).toBe(54_500);
    expect(rate(false, 'annual')).toBe(54_500);
    expect(rate(true, 'monthly')).toBe(51_350);
  });

  it('takes the cheapest feature add-on whose requirements are met', () => {
    const sync = CATALOG_V1.addons.find((a) => a.id === 'team-sync');
    if (!sync) throw new Error('team-sync missing');
    const copy = (id: string, priceMinor: number, requires: string[]) => ({
      ...sync,
      id,
      requires,
      plans: { business: { priceMinor } },
    });
    const withAddons = (...extra: ReturnType<typeof copy>[]) => ({
      ...CATALOG_V1,
      addons: [...CATALOG_V1.addons, ...extra],
    });
    const features = { ...input.features, teamSync: true };
    const ids = (c: typeof CATALOG_V1) =>
      quoteFigures(c, { ...input, features }, G, C).listEquivalent?.addons.map((a) => a.id);
    // Cheaper but its requirement is off on every plan: skipped. Cheaper and met by the preset: taken.
    expect(ids(withAddons(copy('sync-x', 100, ['no.such.key'])))).toContain('team-sync');
    expect(
      ids(
        withAddons(
          copy('sync-x', 100, ['no.such.key']),
          copy('sync-y', 200, ['scanning.selfCheckIn']),
        ),
      ),
    ).toContain('sync-y');
    expect(ids(withAddons(copy('sync-x', 100, ['no.such.key'])))).not.toContain('sync-x');
  });

  it('lifts Suggested to the stated budget and flags a quote below floor and budget', () => {
    const f = run({
      customer: { ...input.customer, budget: { lowMinor: 300_000, highMinor: 400_000 } },
      quotedMinor: 100_000,
    });
    expect(f.suggestedMinor).toBe(300_000);
    expect(f.quotedMinor).toBe(100_000);
    expect(f.flags).toEqual({
      belowFloor: true,
      belowBudget: true,
      marginTooLow: false,
      apiAboveTiers: false,
    });
    expect(f.marginPct.quoted).toBe(88.5);
  });

  it('compares the unrounded margin: 49.99% is under 50%', () => {
    const base = baseCost(input.volumes, input.features, C);
    // A price whose margin rounds to 50.0 but is under it.
    const price = Math.floor(base.total / (1 - 0.008 - 0.4996));
    const f = run({ quotedMinor: price });
    expect(f.marginPct.quoted).toBe(50);
    expect(f.flags.marginTooLow).toBe(true);
  });

  it('refuses a margin under 50%', () => {
    expect(run({ ...big, quotedMinor: 300_000 }).flags.marginTooLow).toBe(true);
  });
});

describe('rates and allowances', () => {
  it('takes rates from the Enterprise meters, never under the cost floor', () => {
    const f = run();
    expect(f.rateFloors).toEqual({
      live_passes: { per: 100, minor: 6 },
      passes_issued: { per: 100, minor: 0 },
      emails: { per: 1000, minor: 117 },
    });
    expect(f.rates).toEqual({
      live_passes: { per: 100, minor: 100 },
      passes_issued: { per: 100, minor: 20 },
      emails: { per: 1000, minor: 117 },
    });
    expect(run(big).rates).toEqual(f.rates);
  });

  it('includes volume × 1.2 rounded up: live to 5,000, issued and emails to 10,000', () => {
    expect(run().allowances).toEqual({
      live_passes: 50_000,
      passes_issued: 40_000,
      emails: 80_000,
    });
  });
});

describe('the §5a.4 mockup input', () => {
  const mock = (billing: 'annual' | 'monthly') =>
    run({
      volumes: {
        livePeak: 180_000,
        peakMonths: 4,
        issuedPerMonth: 900_000,
        emailsPerMonth: 1_500_000,
        scanners: 300,
        doorStaff: 400,
        teamMembers: 120,
        developerSeats: 12,
        orgs: 6,
        webAddresses: 3,
        managedIds: 6,
        apiPeakPerMinute: 2_400,
      },
      features: { ...input.features, uptimePct: '99.9', teamSync: true, namedContact: true },
      terms: { termMonths: 12, billing, netDays: 30 },
    });

  it('prices the catalog, not the mockup placeholders', () => {
    const f = mock('annual');
    expect(f.listEquivalent?.plan).toBe('premium');
    expect(f.listEquivalent?.totalMinor).toBe(636_750);
    expect(f.suggestedMinor).toBe(648_075);
    expect(f.cost.lines.map((l) => l.minor)).toEqual([3132, 52_500, 1200, 16_000, 42]);
    expect(f.marginPct.quoted).toBe(88.8);
    expect(f.allowances).toEqual({
      live_passes: 220_000,
      passes_issued: 1_080_000,
      emails: 1_800_000,
    });
    expect(f.rates).toEqual({
      live_passes: { per: 100, minor: 100 },
      passes_issued: { per: 100, minor: 20 },
      emails: { per: 1000, minor: 117 },
    });
    expect(mock('monthly').suggestedMinor).toBe(665_850);
  });
});

describe('band monotonicity on any guide', () => {
  it('never falls even when a factor drops steeply', () => {
    const g = {
      ...G,
      bands: [
        { belowMinor: 1_000_000, factor: 1 },
        { belowMinor: 1_100_000, factor: 0.5 },
        { belowMinor: null, factor: 0.5 },
      ],
    };
    expect(bandedValue(g, 1_099_999)).toBe(1_000_000);
    expect(bandedValue(g, 1_150_000)).toBe(1_000_000);
    let last = 0;
    for (let list = 0; list <= 3_000_000; list += 991) {
      const v = bandedValue(g, list);
      expect(v, `list ${list}`).toBeGreaterThanOrEqual(last);
      last = v;
    }
  });
});

describe('quote guide schema', () => {
  it('refuses a 100% floor margin, bands that do not ascend, and a refusal margin above the floor', () => {
    const ok = (g: unknown) => QuoteGuideSchema.safeParse(g).success;
    expect(ok(G)).toBe(true);
    expect(ok({ ...G, floorMarginPct: 100 })).toBe(false);
    expect(
      ok({
        ...G,
        bands: [
          { belowMinor: 2000, factor: 1 },
          { belowMinor: 1000, factor: 1 },
          { belowMinor: null, factor: 1 },
        ],
      }),
    ).toBe(false);
    expect(ok({ ...G, bands: [{ belowMinor: 1000, factor: 1 }] })).toBe(false);
    expect(
      ok({
        ...G,
        bands: [
          { belowMinor: null, factor: 1 },
          { belowMinor: null, factor: 1 },
        ],
      }),
    ).toBe(false);
    expect(ok({ ...G, minMarginPct: 71 })).toBe(false);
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
