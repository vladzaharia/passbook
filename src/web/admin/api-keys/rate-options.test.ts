import { describe, expect, it } from 'vitest';
import { rateOptions } from './key-kind-fields.ts';

const labels = (max: Parameters<typeof rateOptions>[0]) => rateOptions(max).map((o) => o.label);

describe('the rate choices follow the plan', () => {
  it('a Stub admin sees the plan default and tiers up to t60 only', () => {
    expect(labels('t60')).toEqual(['Plan default', '60 a minute']);
  });

  it('a plan at t3000 offers every tier up to it', () => {
    expect(labels('t3000')).toEqual([
      'Plan default',
      '60 a minute',
      '120 a minute',
      '600 a minute',
      '3,000 a minute',
    ]);
  });

  it('a plan with no tier offers up to t600', () => {
    expect(labels(null).at(-1)).toBe('600 a minute');
  });
});
