import { describe, expect, it } from 'vitest';
import { forgetFreshKeys, hasFreshKey, holdFreshKey, takeFreshKey } from './fresh-key.ts';

describe('a fresh sandbox key', () => {
  it('is taken once, then gone', () => {
    holdFreshKey('sbx', 'pbp_test_x');
    expect(takeFreshKey('sbx')).toBe('pbp_test_x');
    expect(takeFreshKey('sbx')).toBeNull();
    expect(hasFreshKey('sbx')).toBe(false);
  });

  it('is dropped on sign-out', () => {
    holdFreshKey('sbx', 'pbp_test_x');
    forgetFreshKeys();
    expect(takeFreshKey('sbx')).toBeNull();
  });
});
