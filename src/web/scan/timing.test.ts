import { describe, expect, it } from 'vitest';
import { SAME_PASS_MS, SCAN_TIMING } from './timing.ts';

describe('scan timing', () => {
  it('folds reads of one pass from any input within 1.5 s into one scan', () => {
    expect(SAME_PASS_MS).toBe(1500);
    expect(SCAN_TIMING.SAME_PASS).toBe(SAME_PASS_MS);
  });
});
