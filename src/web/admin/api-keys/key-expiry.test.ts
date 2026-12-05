import { describe, expect, it } from 'vitest';
import { expiresAt, TEST_ROUTE } from './key-expiry.ts';

describe('expiresAt', () => {
  it('is null for never', () => expect(expiresAt('never', undefined, 0)).toBeNull());
  it('adds the days', () => expect(expiresAt('30', undefined, 0)).toBe(30 * 86_400_000));
  it('stays a minute inside the cap', () =>
    expect(expiresAt('90', 30, 0)).toBe(30 * 86_400_000 - 60_000));
});

describe('TEST_ROUTE', () => {
  it('is the key self route, open to any key', () =>
    expect(TEST_ROUTE).toBe('/api/v1/api-keys/me'));
});
