import { describe, expect, it } from 'vitest';
import { projectDetail, TEST_CIVIL } from './claims.ts';

const midnight = Date.UTC(2025, 2, 1, 8);
const age = {
  output: 'age',
  value: '2004-02-29',
  datePolicy: TEST_CIVIL,
  mode: 'test',
  required: 'verified',
  assurance: 'verified',
  verifiedUntil: midnight + 60_000,
  now: midnight,
} as const;
describe('minimum necessary person output', () => {
  it('uses the pinned local date and policy leap-day boundary', () => {
    expect(projectDetail({ ...age, now: midnight - 1 })).toBe(20);
    expect(projectDetail(age)).toBe(21);
    expect(projectDetail({ ...age, now: Date.UTC(2024, 1, 29, 8) })).toBe(20);
    expect(projectDetail({ ...age, now: Date.UTC(2024, 1, 29, 8) - 1 })).toBe(19);
    expect(projectDetail({ ...age, datePolicy: { ...TEST_CIVIL, version: 2 } })).toBeNull();
    expect(projectDetail({ ...age, datePolicy: { ...TEST_CIVIL, timeZone: 'UTC' } })).toBeNull();
    expect(projectDetail({ ...age, mode: 'live' })).toBeNull();
  });
  it('releases only the requested claim and never the date for an age check', () => {
    const threshold = { ...age, output: 'age_threshold', ageThreshold: 21 } as const;
    expect(projectDetail(threshold)).toBe(true);
    expect(projectDetail({ ...threshold, now: midnight - 1 })).toBeNull();
    expect(projectDetail({ ...age, output: 'age_range' })).toBe('18_24');
    expect(projectDetail({ ...age, output: 'birth_date' })).toBeNull();
    expect(projectDetail({ ...age, output: 'birth_date', necessity: 'Attended review' })).toBe(
      age.value,
    );
    const address = { line1: '1 Example St', city: 'Seattle', postalCode: '98107', country: 'US' };
    expect(projectDetail({ ...age, output: 'city', value: address })).toBe('Seattle');
    expect(projectDetail({ ...age, output: 'address', value: address })).toEqual(address);
  });
  it('rejects disputed, mistyped, missing or expired evidence', () => {
    for (const detail of [
      { verifiedUntil: null },
      { verifiedUntil: midnight },
      { disputed: true },
      { value: null },
      { assurance: 'self' as const },
    ]) {
      expect(projectDetail({ ...age, ...detail })).toBeNull();
    }
    expect(
      projectDetail({ ...age, output: 'email', value: 'a@example.test', required: 'self' }),
    ).toBeNull();
  });
});
