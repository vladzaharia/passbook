import { describe, expect, it } from 'vitest';
import { ACCESS_ZONE_LIMIT, assertZonesComplete } from './repo-access.ts';

const rows = (n: number) => ({ results: Array.from({ length: n }, () => ({})) }) as D1Result;

describe('the zone read', () => {
  it('stops a decision when it reached the limit', () => {
    expect(() => assertZonesComplete(rows(ACCESS_ZONE_LIMIT))).toThrow(
      expect.objectContaining({ code: 'ACCESS_ZONES_TRUNCATED' }),
    );
  });

  it('lets a read under the limit through', () => {
    expect(() => assertZonesComplete(rows(ACCESS_ZONE_LIMIT - 1))).not.toThrow();
    expect(() => assertZonesComplete(undefined)).not.toThrow();
  });
});
