import { describe, expect, it } from 'vitest';
import { planLabel } from './request-fields.tsx';

describe('planLabel', () => {
  it('uses the catalog name when it has loaded', () => {
    expect(planLabel('standard', new Map([['standard', 'Season Pass 2']]))).toBe('Season Pass 2');
  });

  it('falls back to the built-in name, never the key', () => {
    expect(planLabel('standard', undefined)).toBe('Season Pass');
  });

  it('says Not sure for unsure', () => {
    expect(planLabel('unsure', undefined)).toBe('Not sure');
  });
});
