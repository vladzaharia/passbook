import { describe, expect, it } from 'vitest';
import type { Usage } from '@/shared/contracts/usage.ts';
import { planFixture } from '../../admin/plan/plan-fixtures.ts';
import { planTicketModel } from './plan-ticket-model.ts';

const usage = (m: Partial<Record<string, number>>): Usage => ({
  orgId: 'o1',
  period: '2026-11',
  startMs: 0,
  endMs: 1,
  timeZone: 'America/Los_Angeles',
  meters: Object.entries(m).map(([meter, value]) => ({
    meter: meter as Usage['meters'][number]['meter'],
    kind: meter === 'live_passes' ? ('peak' as const) : ('total' as const),
    value: value ?? 0,
  })),
});

const BLOCKS = {
  live_passes: { kind: 'blocks', included: 7500, blockSize: 2500, blockMinor: 1500 },
  passes_issued: { kind: 'blocks', included: 15000, blockSize: 5000, blockMinor: 300 },
  emails: { kind: 'blocks', included: 15000, blockSize: 5000, blockMinor: 300 },
} as const;

const paid = () =>
  planFixture({
    preset: 'standard',
    label: 'Season Pass',
    subscription: {
      planId: 'standard',
      interval: 'month',
      catalogVersion: 1,
      startsOn: '2026-01-03',
      priceMinor: 14900,
      meters: { ...BLOCKS },
    },
  });

describe('planTicketModel', () => {
  it('a paid plan: price, billed rows with included, extras so far', () => {
    const m = planTicketModel(
      paid(),
      usage({ live_passes: 6840, passes_issued: 20200, emails: 9300 }),
    );
    expect(m.price).toEqual({ amount: '$149', per: 'a month' });
    expect(m.since).toBe('2026-01-03');
    expect(m.stamp).toBeUndefined();
    expect(m.pending).toBe(false);
    expect(m.rows.map((r) => [r.id, r.value, r.limit, r.hard])).toEqual([
      ['live_passes', 6840, 7500, false],
      ['passes_issued', 20200, 15000, false],
      ['emails', 9300, 15000, false],
    ]);
    expect(m.rows[1]?.extra).toBe('$6.00 so far');
    expect(m.rows[2]?.extra).toBe('$0 so far');
  });

  it('prices a year', () => {
    const p = paid();
    if (p.subscription) {
      p.subscription.interval = 'year';
      p.subscription.priceMinor = 149000;
    }
    expect(planTicketModel(p, usage({})).price).toEqual({ amount: '$1,490', per: 'a year' });
  });

  it('Stub: hard rows, and the At limit stamp when one is full', () => {
    const p = planFixture({
      preset: 'trial',
      label: 'Stub',
      subscription: {
        planId: 'trial',
        interval: 'month',
        catalogVersion: 1,
        startsOn: '2026-10-01',
        priceMinor: 0,
        meters: {
          live_passes: { kind: 'hard', included: 25 },
          passes_issued: { kind: 'hard', included: 50 },
          emails: { kind: 'hard', included: 100 },
        },
      },
    });
    const m = planTicketModel(p, usage({ live_passes: 25, passes_issued: 10, emails: 5 }));
    expect(m.stamp).toBe('atLimit');
    expect(m.price).toEqual({ amount: '$0', per: 'a month' });
    expect(m.rows.every((r) => r.hard && r.extra === undefined)).toBe(true);
  });

  it('an unbilled plan shows its use against no limit, and no price', () => {
    const p = planFixture({
      preset: 'legacy',
      label: 'Unlimited',
      limits: [],
      meters: [],
      subscription: {
        planId: 'legacy',
        interval: 'month',
        catalogVersion: 1,
        startsOn: '2026-01-01',
        priceMinor: null,
        meters: null,
      },
    });
    const m = planTicketModel(p, usage({ live_passes: 9 }));
    expect(m.rows.map((r) => [r.id, r.limit])).toEqual([
      ['live_passes', null],
      ['passes_issued', null],
      ['emails', null],
    ]);
    expect(m.rows[0]?.value).toBe(9);
    expect(m.price).toBeNull();
    expect(m.pending).toBe(false);
  });

  it('drift: no price when the subscription is another plan', () => {
    const p = paid();
    p.preset = 'premium';
    expect(planTicketModel(p, usage({})).price).toBeNull();
  });

  it('usage not loaded: pending; usage unavailable (null): no billed rows', () => {
    expect(planTicketModel(paid(), undefined).pending).toBe(true);
    const m = planTicketModel(paid(), null);
    expect(m.pending).toBe(false);
    expect(m.rows).toEqual([]);
  });

  it('no subscription: rows come from the plan meters and limits', () => {
    const m = planTicketModel(planFixture({ subscription: null }), undefined);
    expect(m.pending).toBe(false);
    expect(m.price).toBeNull();
    expect(m.rows.map((r) => [r.id, r.value, r.limit])).toEqual([
      ['live_passes', 3214, 5000],
      ['passes_issued', 1450, 2000],
    ]);
  });

  it('Stub (trial) at $0 shows its price; an unpriced or drifted subscription shows none', () => {
    const stub = (priceMinor: number | null, planId = 'trial') =>
      planFixture({
        preset: 'trial',
        label: 'Stub',
        subscription: {
          planId,
          interval: 'month',
          catalogVersion: 1,
          startsOn: '2026-09-01',
          priceMinor,
          meters: { live_passes: { kind: 'hard', included: 100 } },
        },
      });
    expect(planTicketModel(stub(0), usage({ live_passes: 40 })).price).toEqual({
      amount: '$0',
      per: 'a month',
    });
    expect(planTicketModel(stub(null), usage({ live_passes: 40 })).price).toBeNull();
    expect(planTicketModel(stub(0, 'standard'), usage({ live_passes: 40 })).price).toBeNull();
  });

  it('drift: rows come from the preset limits, not the subscription terms', () => {
    const p = paid();
    p.preset = 'trial';
    p.label = 'Admit One';
    const m = planTicketModel(p, usage({ live_passes: 10, passes_issued: 20 }));
    expect(m.price).toBeNull();
    expect(m.pending).toBe(false);
    expect(m.rows.map((r) => [r.id, r.value, r.limit, r.hard])).toEqual([
      ['live_passes', 10, 5000, true],
      ['passes_issued', 20, 2000, true],
    ]);
    expect(m.rows.every((r) => r.extra === undefined)).toBe(true);
    expect(planTicketModel(p, undefined).rows[0]?.limit).toBe(5000);
  });

  it('an unbilled plan shows an override cap as the limit', () => {
    const p = planFixture({
      preset: 'legacy',
      label: 'Unlimited',
      limits: [{ key: 'passes.live', limit: 300, used: 9 }],
      meters: [
        {
          key: 'passes.issuedPerMonth',
          meter: 'passes_issued',
          limit: 800,
          used: 1,
          period: '2026-11',
          resetsAt: 1796025600000,
        },
      ],
      subscription: {
        planId: 'legacy',
        interval: 'month',
        catalogVersion: 1,
        startsOn: '2026-01-01',
        priceMinor: null,
        meters: null,
      },
    });
    const m = planTicketModel(p, usage({ live_passes: 9 }));
    expect(m.rows.map((r) => [r.id, r.limit])).toEqual([
      ['live_passes', 300],
      ['passes_issued', 800],
      ['emails', null],
    ]);
  });
});
