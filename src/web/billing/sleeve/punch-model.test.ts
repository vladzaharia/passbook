import { describe, expect, it } from 'vitest';
import { punchModel } from './punch-model.ts';

const row = (value: number, limit: number | null, opts = {}) => {
  const m = punchModel(value, limit, opts);
  return [m.on, m.off, m.over];
};

describe('punchModel', () => {
  it.each([
    ['zero is zero on', 0, 100, [0, 10, 0]],
    ['one of a million still shows one', 1, 1_000_000, [1, 9, 0]],
    ['one under the limit leaves a gap', 99, 100, [9, 1, 0]],
    ['half', 50, 100, [5, 5, 0]],
    ['exactly at the limit fills the row', 100, 100, [10, 0, 0]],
    ['zero limit and zero value is empty', 0, 0, [0, 10, 0]],
    ['huge counts do not scale the row', 9_000_000_000, 10_000_000_000, [9, 1, 0]],
  ])('%s', (_name, value, limit, expected) => {
    expect(row(value, limit)).toEqual(expected);
  });

  it('prints no dots without a limit', () => {
    const m = punchModel(12_400, null);
    expect(m).toMatchObject({ unlimited: true, slots: 0, on: 0, off: 0, over: 0 });
  });

  it('marks every slot over when over the limit with no cap', () => {
    expect(row(120, 100)).toEqual([0, 0, 10]);
  });

  it('spreads the overage across the room to the cap', () => {
    expect(row(110, 100, { cap: 200 })).toEqual([9, 0, 1]);
    expect(row(200, 100, { cap: 200 })).toEqual([0, 0, 10]);
    expect(row(900, 100, { cap: 200 })).toEqual([0, 0, 10]);
  });

  it('flags the cap slot only when a cap is given', () => {
    expect(punchModel(10, 100).capSlot).toBe(false);
    expect(punchModel(10, 100, { cap: 200 }).capSlot).toBe(true);
  });

  it('warns at the near share and above', () => {
    expect(punchModel(79, 100).warn).toBe(false);
    expect(punchModel(80, 100).warn).toBe(true);
    expect(punchModel(10, 100, { warnAt: 0.1 }).warn).toBe(true);
  });

  it('honours a different slot count', () => {
    expect(row(5, 10, { slots: 20 })).toEqual([10, 10, 0]);
  });
});
