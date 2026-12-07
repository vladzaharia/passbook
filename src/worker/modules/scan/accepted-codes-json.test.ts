import { describe, expect, it } from 'vitest';
import { acceptedCodesColumn } from './accepted-codes-json.ts';

describe('acceptedCodesColumn', () => {
  it('null inherits', () => expect(acceptedCodesColumn(null)).toBeNull());
  it('a set is stored as JSON', () =>
    expect(acceptedCodesColumn(['live', 'typed'])).toBe('["live","typed"]'));
  it('an empty set is refused, never stored as inherit', () =>
    expect(() => acceptedCodesColumn([])).toThrow('Pick at least one code.'));
});
