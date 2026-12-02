import { describe, expect, it } from 'vitest';
import { appleAssociation } from './documents.ts';

const manifests = import.meta.glob('../../../../android/app/src/main/AndroidManifest.xml', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

// Same value as SETUP_ROUTE_PATH in web/lib/setup-code.ts; the worker project cannot import DOM code.
const SETUP_ROUTE_PATH = '/account/badges/setup';
const TARGETS = [
  SETUP_ROUTE_PATH,
  `${SETUP_ROUTE_PATH}/`,
  `${SETUP_ROUTE_PATH}/x`,
  '/Account/Badges/Setup',
  '/account',
  '/account/badges',
];
const APP_ID = 'ABCDE12345.im.plrs.passbook.reader';

/** AASA component patterns: `*` any run, `?` one character. */
function aasaMatches(pattern: string, path: string): boolean {
  const re = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${re}$`, 'i').test(path);
}

describe('setup route stays in the browser', () => {
  it('is not matched by any universal link component, wildcards included', () => {
    const doc = appleAssociation(APP_ID) as {
      applinks: { details: { components: Record<string, unknown>[] }[] };
    };
    const claims = doc.applinks.details.flatMap((d) => d.components);
    expect(claims.every((c) => c.exclude !== true)).toBe(true);
    const paths = claims.map((c) => String(c['/']));
    for (const target of TARGETS) {
      expect(paths.some((p) => aasaMatches(p, target))).toBe(false);
    }
  });

  it('is not claimed by the Android manifest intent filters', () => {
    const manifest = Object.values(manifests)[0] ?? '';
    const claimed = [
      ...manifest.matchAll(/android:(path|pathPrefix|pathPattern|pathAdvancedPattern)="([^"]+)"/g),
    ];
    expect(claimed.length).toBeGreaterThan(0);
    for (const [, kind, value = ''] of claimed) {
      for (const target of TARGETS) {
        const hit =
          kind === 'path'
            ? target === value
            : kind === 'pathPrefix'
              ? target.startsWith(value)
              : aasaMatches(value.replace(/\.\*/g, '*'), target);
        expect(hit, `${kind} ${value} claims ${target}`).toBe(false);
      }
    }
  });
});
