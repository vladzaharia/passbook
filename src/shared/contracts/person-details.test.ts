import { describe, expect, it } from 'vitest';
import { validBirthDate } from './person-details.ts';

describe('personal birth dates', () => {
  it('changes the accepted date at civil midnight, even on the short spring day', () => {
    const midnight = Date.parse('2026-03-09T07:00:00Z');
    expect(validBirthDate('2026-03-09', midnight - 1)).toBe(false);
    expect(validBirthDate('2026-03-09', midnight)).toBe(true);
    expect(validBirthDate('2026-03-08', midnight - 1)).toBe(true);
  });
  it('keeps valid calendar dates and refuses invalid dates or instants', () => {
    const now = Date.parse('2026-03-09T07:00:00Z');
    expect(validBirthDate('2024-02-29', now)).toBe(true);
    expect(validBirthDate('2025-02-29', now)).toBe(false);
    expect(validBirthDate('0000-02-01', now)).toBe(false);
    expect(validBirthDate('2025-02-28T12:00:00Z', now)).toBe(false);
  });
});
