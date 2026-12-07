import { describe, expect, it } from 'vitest';
import { acceptedCodesColumn, parseAcceptedCodes } from './accepted-codes-json.ts';

describe('acceptedCodesColumn', () => {
  it('null inherits', () => expect(acceptedCodesColumn(null)).toBeNull());
  it('a set is stored as JSON', () =>
    expect(acceptedCodesColumn(['live', 'typed'])).toBe('["live","typed"]'));
  it('an empty set is refused, never stored as inherit', () =>
    expect(() => acceptedCodesColumn([])).toThrow('Pick at least one code.'));
});

describe('parseAcceptedCodes', () => {
  it('null and absent inherit', () => {
    expect(parseAcceptedCodes(null)).toBeNull();
    expect(parseAcceptedCodes(undefined)).toBeNull();
  });
  it('a stored set is read', () => expect(parseAcceptedCodes('["live"]')).toEqual(['live']));
  it('blank, unreadable and non-array values accept nothing, never inherit', () => {
    for (const bad of ['', '   ', '{', '"live"', '{}']) expect(parseAcceptedCodes(bad)).toEqual([]);
  });
});
