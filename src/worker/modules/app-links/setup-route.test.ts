import { describe, expect, it } from 'vitest';
import { appleAssociation } from './documents.ts';

// Same value as SETUP_ROUTE_PATH in web/lib/setup-code.ts; the worker project cannot import DOM code.
const SETUP_ROUTE_PATH = '/account/badges/setup';
const APP_ID = 'ABCDE12345.im.plrs.passbook.reader';

/** A component claims a path when it is `/x` exactly or `/x/*`; other wildcards need a real matcher. */
function claims(pattern: string, path: string): boolean {
  if (pattern.includes('*') && !pattern.endsWith('/*'))
    throw new Error(`unpinned pattern ${pattern}`);
  if (pattern.endsWith('/*')) return path.startsWith(pattern.slice(0, -1));
  return path === pattern;
}

describe('setup route stays in the browser', () => {
  it('is not matched by any universal link component', () => {
    const doc = appleAssociation(APP_ID) as {
      applinks: { details: { components: { '/': string }[] }[] };
    };
    const paths = doc.applinks.details.flatMap((d) => d.components.map((c) => c['/']));
    for (const target of [
      SETUP_ROUTE_PATH,
      `${SETUP_ROUTE_PATH}/x`,
      '/account',
      '/account/badges',
    ]) {
      expect(paths.some((p) => claims(p, target))).toBe(false);
    }
  });
});
