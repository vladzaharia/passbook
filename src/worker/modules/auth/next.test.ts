import { describe, expect, it } from 'vitest';
import { loginPath, safeNext } from './next.ts';

describe('auth next', () => {
  it('never returns a path with a fragment, so none is stored or echoed in Location', () => {
    for (const raw of [
      '/account/badges/setup?badge=b1#CODE',
      '/account/badges/setup?badge=b1%23CODE',
      '/account%23CODE',
      '/x#setupCode=ABCD-1234',
      '/x?setupCode=ABCD-1234',
    ]) {
      const out = safeNext(raw);
      expect(out).not.toMatch(/#|%23/i);
      expect(out).not.toMatch(/CODE|ABCD/);
    }
    expect(safeNext('/account/badges/setup?badge=b1#CODE')).toBe('/account/badges/setup?badge=b1');
  });

  it('builds a sign-in path without the fragment', () => {
    expect(loginPath('/account/badges/setup?badge=b1#CODE')).toBe(
      `/login?next=${encodeURIComponent('/account/badges/setup?badge=b1')}`,
    );
  });
});
