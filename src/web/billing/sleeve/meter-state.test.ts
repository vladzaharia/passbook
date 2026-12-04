import { describe, expect, it } from 'vitest';
import { meterState, NEAR } from './meter-state.ts';

describe('meterState', () => {
  it('is ok without a limit or a reading', () => {
    expect(meterState(5, null)).toBe('ok');
    expect(meterState(null, 10)).toBe('ok');
    expect(meterState(0, 0)).toBe('ok');
  });
  it('is full when a zero limit has been used', () => {
    expect(meterState(5, 0)).toBe('full');
  });
  it('turns near at 80 percent and full at the limit', () => {
    expect(NEAR).toBe(0.8);
    expect(meterState(79, 100)).toBe('ok');
    expect(meterState(80, 100)).toBe('near');
    expect(meterState(99, 100)).toBe('near');
    expect(meterState(100, 100)).toBe('full');
    expect(meterState(150, 100)).toBe('full');
  });
});
