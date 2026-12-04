import { describe, expect, it } from 'vitest';
import { expiresAt, testRoute } from './key-expiry.ts';

describe('expiresAt', () => {
  it('is null for never', () => expect(expiresAt('never', undefined, 0)).toBeNull());
  it('adds the days', () => expect(expiresAt('30', undefined, 0)).toBe(30 * 86_400_000));
  it('stays a minute inside the cap', () =>
    expect(expiresAt('90', 30, 0)).toBe(30 * 86_400_000 - 60_000));
});

describe('testRoute', () => {
  it('takes the first read route the scopes allow', () => {
    expect(testRoute(['scans:read', 'passes:read'])).toBe('/api/v1/passes');
    expect(testRoute(['scans:read'])).toBe('/api/v1/scans');
    expect(testRoute(['platform:read'])).toBe('/api/v1/platform/orgs');
    expect(testRoute(['passes:write'])).toBe('/api/v1/passes');
  });
});
