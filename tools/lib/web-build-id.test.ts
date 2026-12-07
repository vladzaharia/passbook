import { describe, expect, it } from 'vitest';
import { type BundleFile, webBuildId } from './web-build-id.ts';

const ENTRY = 'assets/main-a1.js';

/** A bundle whose reachable files are named `n`-suffixed from `names`; the scanner chunk is not reachable. */
function bundle(
  names = { react: 'b2', page: 'e5', css: 'c3', font: 'f6' },
): Record<string, BundleFile> {
  const react = `assets/react-${names.react}.js`;
  return {
    [ENTRY]: {
      imports: [react],
      dynamicImports: [`assets/page-${names.page}.js`],
      viteMetadata: {
        importedCss: new Set([`assets/app-${names.css}.css`]),
        importedAssets: new Set([`assets/font-${names.font}.woff2`]),
      },
    },
    [react]: { imports: [] },
    [`assets/page-${names.page}.js`]: { imports: [react] },
    'assets/scan-d4.js': { imports: [react] },
    'scan.html': {},
    'index.html': {},
  };
}

describe('webBuildId', () => {
  it('is 12 hex characters and stable', () => {
    const id = webBuildId(bundle(), ENTRY);
    expect(id).toMatch(/^[0-9a-f]{12}$/);
    expect(webBuildId(bundle(), ENTRY)).toBe(id);
  });

  it('changes with a chunk, dynamic chunk, stylesheet or asset the entry reaches', () => {
    const id = webBuildId(bundle(), ENTRY);
    const base = { react: 'b2', page: 'e5', css: 'c3', font: 'f6' };
    for (const key of Object.keys(base) as (keyof typeof base)[]) {
      expect(webBuildId(bundle({ ...base, [key]: 'zz' }), ENTRY)).not.toBe(id);
    }
  });

  it('ignores files the entry does not reach and HTML entries', () => {
    const id = webBuildId(bundle(), ENTRY);
    const next = bundle();
    next['assets/scan-d5.js'] = { imports: [] };
    next['assets/marketing-g7.js'] = {};
    next['marketing.html'] = {};
    expect(webBuildId(next, ENTRY)).toBe(id);
  });
});
