import { describe, expect, it } from 'vitest';
import { planOf } from '../../catalog/offers.ts';
import { CATALOG_V1 } from '../../catalog/v1.ts';
import { rateMonth } from './rate-month.ts';
import { unusedTermMinor } from './terms.ts';
import type { RateInput } from './types.ts';

const annual = (id: string) => planOf(CATALOG_V1, id as never)?.annualMinor ?? 0;
const rate = (x: Partial<RateInput>) =>
  rateMonth({
    catalog: CATALOG_V1,
    plan: 'standard',
    interval: 'year',
    days: 30,
    usage: { live_passes: 0, passes_issued: 0, emails: 0 },
    ...x,
  });
const sum = (xs: { amountMinor: number }[]) => xs.reduce((n, l) => n + l.amountMinor, 0);

describe('an annual term given up at the period end (S1 R10)', () => {
  const term = { starts: false, days: 365, daysLeft: 335, leaves: 304 };

  it('credits the unused days of the term at the plan it was paid for', () => {
    const r = rate({ term });
    expect(r.lines.filter((l) => l.kind === 'proration')).toEqual([
      {
        kind: 'proration',
        amountMinor: -unusedTermMinor(annual('standard'), { days: 365, daysLeft: 304 }),
        timing: 'arrears',
        plan: 'standard',
      },
    ]);
  });

  it('prorates a plan change to the period end, not the term end', () => {
    const changes: RateInput['changes'] = [{ kind: 'upgrade', to: 'business', day: 9 }];
    const given = sum(rate({ term, changes }).lines.filter((l) => l.kind === 'proration'));
    const kept = sum(
      rate({ term: { starts: false, days: 365, daysLeft: 335 }, changes }).lines.filter(
        (l) => l.kind === 'proration',
      ),
    );
    const diff = annual('business') - annual('standard');
    // 21 days of the period are left on day 9 of 30; a term kept bills its 326 days.
    expect(given - -unusedTermMinor(annual('standard'), { days: 365, daysLeft: 304 })).toBeCloseTo(
      (diff * 21) / 365,
      0,
    );
    expect(kept).toBeCloseTo((diff * 326) / 365, 0);
  });

  it('a term kept credits nothing', () => {
    const r = rate({ term: { starts: false, days: 365, daysLeft: 335 } });
    expect(r.lines.filter((l) => l.kind === 'proration')).toEqual([]);
  });

  it('a monthly period never credits a term', () => {
    const r = rate({ interval: 'month', term });
    expect(r.lines.filter((l) => l.kind === 'proration')).toEqual([]);
  });
});

describe('unusedTermMinor', () => {
  it('is the annual fee over the days of the term, for the days left', () => {
    expect(unusedTermMinor(36_500, { days: 365, daysLeft: 100 })).toBe(10_000);
    expect(unusedTermMinor(36_500, { days: 365, daysLeft: 0 })).toBe(0);
  });
});
