import { describe, expect, it } from 'vitest';
import { shortName, staffShortName } from './approve-view.ts';

describe('short names', () => {
  it('keeps the last initial when it matches the first letter', () => {
    expect(shortName('Sam', 'Smith')).toBe('Sam S.');
    expect(staffShortName('Sam Smith')).toBe('Sam S.');
  });
  it('leaves a one-word name alone', () => {
    expect(shortName('Sam', '')).toBe('Sam');
    expect(shortName('', '')).toBe('Guest');
  });
});
