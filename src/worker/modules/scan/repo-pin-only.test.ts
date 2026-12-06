import { describe, expect, it } from 'vitest';
import { pinOnlyIsOff } from './repo-pin-only.ts';

const rows = (...results: object[]) => ({ results }) as unknown as D1Result;

describe('pinOnlyIsOff', () => {
  it('stays off when the lockout value cannot be read and the admin flag is older', () => {
    const lock = rows({ value: 'not json', updated_at: 2_000 });
    expect(pinOnlyIsOff(lock, rows({ value: 'true', updated_at: 1_000 }))).toBe(true);
  });

  it('turns back on when the admin sets the flag after an unreadable lockout was written', () => {
    const lock = rows({ value: 'not json', updated_at: 1_000 });
    expect(pinOnlyIsOff(lock, rows({ value: 'true', updated_at: 2_000 }))).toBe(false);
  });

  it('stays off for an unreadable lockout without a write time', () => {
    const lock = rows({ value: 'not json' });
    expect(pinOnlyIsOff(lock, rows({ value: 'true', updated_at: 2_000 }))).toBe(true);
  });
});
