import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { brandMotionAssets, brandMotionPlacements } from './brand-motion-assets.ts';

const MARKER = 'pb-brand-motion:engine';

describe('brandMotionAssets', () => {
  const files: Record<string, string> = {
    '/assets/index-A.js': 'import("./brand-motion-B.js")',
    '/assets/brand-motion-B.js': `import{a}from"./kit-C.js";"${MARKER}"`,
    '/assets/kit-C.js': 'export const a=1',
  };
  const read = (url: string) => files[url] ?? '';

  it('finds the chunk by its file name and what it imports past the entry', () => {
    const all = Object.keys(files);
    const out = brandMotionAssets(read, all, ['/assets/index-A.js'], MARKER, []);
    expect(out).toEqual({
      present: true,
      files: ['/assets/brand-motion-B.js', '/assets/kit-C.js'],
      errors: [],
    });
  });

  it('fails when the named chunk lacks the marker', () => {
    const bare: Record<string, string> = { ...files, '/assets/brand-motion-B.js': 'export{}' };
    const out = brandMotionAssets((u) => bare[u] ?? '', Object.keys(bare), [], MARKER, []);
    expect(out.errors).toEqual([`/assets/brand-motion-B.js does not carry ${MARKER}`]);
  });

  it('is absent with no chunk and no placement, and fails with a placement', () => {
    const all = ['/assets/index-A.js'];
    expect(brandMotionAssets(read, all, [], MARKER, [])).toEqual({
      present: false,
      files: [],
      errors: [],
    });
    expect(brandMotionAssets(read, all, [], MARKER, ['src/web/a.tsx']).errors).toEqual([
      'src/web/a.tsx places a moving mark but no brand-motion chunk was built',
    ]);
  });
});

describe('brandMotionPlacements', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('lists source files that set motion, not tests or dev tools', () => {
    dir = mkdtempSync(join(tmpdir(), 'bm-'));
    mkdirSync(join(dir, 'page'));
    mkdirSync(join(dir, 'dev'));
    writeFileSync(join(dir, 'page/row.tsx'), '<MotionBrandMark brand={b} motion="signature" />');
    writeFileSync(join(dir, 'page/still.tsx'), '<BrandMark brand={b} />');
    writeFileSync(join(dir, 'page/row.test.tsx'), '<MotionBrandMark motion="in" />');
    writeFileSync(join(dir, 'dev/harness.tsx'), '<MotionBrandMark motion={m} />');
    expect(brandMotionPlacements(dir)).toEqual([join(dir, 'page/row.tsx')]);
  });
});
