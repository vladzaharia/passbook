import { describe, expect, it } from 'vitest';
import { feeMinor, prorate, sumMinor } from './money.ts';

describe('prorate', () => {
  it('rounds half-up on the magnitude', () => {
    expect(prorate(11000, 19, 31)).toBe(6742);
    expect(prorate(2900, 19, 31)).toBe(1777);
    expect(prorate(200000, 1, 12)).toBe(16667);
    expect(prorate(5, 1, 2)).toBe(3);
    expect(prorate(-5, 1, 2)).toBe(-3);
    expect(prorate(4, 1, 2)).toBe(2);
  });

  it('mirrors a charge as a credit and never returns -0', () => {
    for (const [m, n, d] of [
      [2900, 19, 31],
      [1, 1, 3],
      [7, 5, 9],
    ] as const) {
      expect(prorate(-m, n, d)).toBe(0 - prorate(m, n, d));
    }
    expect(Object.is(prorate(-1, 1, 3), 0)).toBe(true);
  });

  it('refuses fractions and a zero denominator', () => {
    expect(() => prorate(1.5, 1, 2)).toThrow(RangeError);
    expect(() => prorate(1, 1, 0)).toThrow(RangeError);
    expect(() => prorate(1, -1, 2)).toThrow(RangeError);
  });
});

describe('feeMinor', () => {
  it('applies the discount and the days in one rounding', () => {
    expect(feeMinor(3900, 25)).toBe(2925);
    expect(feeMinor(20000, 25)).toBe(15000);
    expect(feeMinor(2900, 0, 19, 31)).toBe(1777);
    expect(feeMinor(2900, 25, 19, 31)).toBe(1333);
  });

  it('sums lines', () => {
    expect(sumMinor([{ amountMinor: 3 }, { amountMinor: -1 }])).toBe(2);
  });
});
