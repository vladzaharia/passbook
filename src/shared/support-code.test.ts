import { describe, expect, it } from 'vitest';
import { supportCode } from './support-code.ts';

describe('supportCode', () => {
  it('has the XXX-XXX shape in the Crockford alphabet', () => {
    for (const id of ['', '8a1b2c3d4e5f6a7b-SEA', '0192f3a4-7b6c-7d8e-9f01-23456789abcd'])
      expect(supportCode(id)).toMatch(/^[0-9A-HJKMNP-TV-Z]{3}-[0-9A-HJKMNP-TV-Z]{3}$/);
  });

  it('is stable for one id and differs between ids', () => {
    expect(supportCode('abc')).toBe(supportCode('abc'));
    expect(supportCode('abc')).not.toBe(supportCode('abd'));
  });

  it('matches the FNV-1a reference for a known id', () => {
    // FNV-1a 32 of "a" is 0xe40c292c; the low 30 bits are 0x240c292c.
    expect(supportCode('a')).toBe('J0R-A9C');
  });
});
