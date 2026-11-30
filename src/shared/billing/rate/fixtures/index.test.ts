import { describe, expect, it } from 'vitest';
import { CATALOG_V1 as catalog } from '../../../catalog/v1.ts';
import { rateMonth } from '../rate-month.ts';
import { SIM_MONTHS, SIM_OVERLAY } from './index.ts';

/** The months where the catalog's packs differ from the simulator's; see the note in index.ts. */
const DIFFERS = ['events-festival peak', 'retail-coupon-campaign peak'];

describe('simulator parity (SIM_MODE=off)', () => {
  it('holds 46 archetypes', () => {
    expect(new Set(SIM_MONTHS.map((m) => m.id)).size).toBe(46);
    expect(SIM_MONTHS.every((m) => !/[A-Z]|\s/.test(m.id))).toBe(true);
  });

  it('lists every month that differs from the simulator', () => {
    const differs = SIM_MONTHS.filter((m) => m.simMinor !== m.expectMinor).map(
      (m) => `${m.id} ${m.month}`,
    );
    expect(differs).toEqual(DIFFERS);
  });

  it.each(SIM_MONTHS.map((m) => [`${m.id} ${m.month}`, m] as const))('%s', (_, m) => {
    const r = rateMonth({
      catalog,
      plan: m.plan,
      interval: 'month',
      days: 30,
      usage: m.usage,
      addons: m.addons,
      discount: m.discount,
      capMinor: 100_000_000,
      ...(m.plan === 'enterprise' ? { overlay: SIM_OVERLAY } : {}),
    });
    expect(r.total).toBe(m.expectMinor);
  });
});
