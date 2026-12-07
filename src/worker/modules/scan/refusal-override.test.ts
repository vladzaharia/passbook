import { describe, expect, it } from 'vitest';
import { refusalOverridableOf, SOFT_REASONS } from './refusal-override.ts';

describe('refusalOverridableOf', () => {
  it('lets a soft gate refusal be overridden', () => {
    for (const reason of SOFT_REASONS) expect(refusalOverridableOf('gate', reason)).toBe(true);
  });

  it('keeps a hard gate refusal out of reach', () => {
    expect(refusalOverridableOf('gate', 'expired')).toBe(false);
    expect(refusalOverridableOf('gate', null)).toBe(false);
  });

  it('never lets an entry rule be overridden, even with a soft reason', () => {
    for (const reason of SOFT_REASONS) expect(refusalOverridableOf('entry', reason)).toBe(false);
  });
});
