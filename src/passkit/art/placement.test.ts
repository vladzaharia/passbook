import { describe, expect, it } from 'vitest';
import { liveCodeIssues, liveCodePlacementOf } from '../template/live-code.ts';
import type { TemplateManifest } from '../types.ts';
import {
  DEFAULT_LIVE_CODE_PLACEMENT,
  LIVE_CODE_ANCHORS,
  LIVE_CODE_MAX_BOTTOM,
  type LiveCodeAnchor,
  type LiveCodePlacement,
  liveCodeBox,
  liveCodeClashes,
  PLATE_FLOAT,
} from './placement.ts';
import { POSTER_ZONES } from './schema.ts';

const at = (anchor: LiveCodeAnchor, y: number, size = 22): LiveCodePlacement => ({
  anchor,
  inset: { x: 20, y },
  size,
});
const manifest = (liveCode: unknown) => ({ inputs: {}, liveCode }) as unknown as TemplateManifest;

describe('liveCodeBox', () => {
  it('defaults to top-right, 68 down and 20 in, 22 pt tall', () => {
    expect(DEFAULT_LIVE_CODE_PLACEMENT).toEqual({
      anchor: 'top-right',
      inset: { x: 20, y: 68 },
      size: 22,
    });
    const box = liveCodeBox(DEFAULT_LIVE_CODE_PLACEMENT);
    expect(box.y).toBe(68);
    expect(box.h).toBe(22);
    expect(box.x + box.w).toBeCloseTo(338, 6);
    expect(box.w).toBeCloseTo((116 / 24) * 22, 6);
  });
  it('places each anchor', () => {
    expect(liveCodeBox(at('top-left', 68)).x).toBe(20);
    const centre = liveCodeBox(at('top-centre', 68));
    expect(centre.x + centre.w / 2).toBeCloseTo(179, 6);
  });
});

describe('liveCodeClashes', () => {
  it.each(LIVE_CODE_ANCHORS)('%s clears at the default inset, at every size', (anchor) => {
    for (const size of [16, 22, 32]) expect(liveCodeClashes(at(anchor, 68, size))).toEqual([]);
  });
  it.each(LIVE_CODE_ANCHORS)('%s is refused at either barcode float extreme', (anchor) => {
    for (const top of [PLATE_FLOAT.top, PLATE_FLOAT.bottom])
      expect(liveCodeClashes(at(anchor, top))).toContain('plate');
    // Within the 10 pt keep above the highest plate.
    expect(liveCodeClashes(at(anchor, PLATE_FLOAT.top - 22 - 5))).toContain('plate');
  });
  it.each(LIVE_CODE_ANCHORS)('%s may sit with its bottom at 106 pt, not lower', (anchor) => {
    expect(LIVE_CODE_MAX_BOTTOM).toBe(106);
    expect(liveCodeClashes(at(anchor, 106 - 22))).toEqual([]);
    expect(liveCodeClashes(at(anchor, 106 - 22 + 0.5))).toEqual(['plate']);
  });
  it('refuses a lockup below 106 pt at any x, beside the plate too (the title spans the card)', () => {
    const low = at('top-left', 280, 16);
    const box = liveCodeBox(low);
    expect(box.x + box.w).toBeLessThan(100.7);
    expect(liveCodeClashes(low)).toContain('plate');
    expect(liveCodeClashes({ ...at('top-right', 200), inset: { x: 4, y: 200 } })).toContain(
      'plate',
    );
  });
  it.each(LIVE_CODE_ANCHORS)('%s is refused in the header', (anchor) => {
    expect(liveCodeClashes(at(anchor, POSTER_ZONES.header.y + 10))).toContain('header');
    expect(liveCodeClashes(at(anchor, 60))).toEqual(['header']);
  });
  it('refuses a box off the poster and over the footer', () => {
    expect(liveCodeClashes({ ...at('top-left', 68), inset: { x: 300, y: 68 } })).toContain(
      'poster',
    );
    expect(liveCodeClashes(at('top-left', 330))).toContain('footer');
  });
});

describe('liveCodeIssues', () => {
  it('accepts an absent or default block', () => {
    expect(liveCodeIssues(manifest(undefined))).toEqual([]);
    expect(liveCodeIssues(manifest({}))).toEqual([]);
    expect(liveCodeIssues(manifest({ anchor: 'top-left' }))).toEqual([]);
    expect(liveCodePlacementOf(manifest(undefined))).toEqual(DEFAULT_LIVE_CODE_PLACEMENT);
  });
  it.each([
    ['an unknown anchor', { anchor: 'bottom-right' }],
    ['an unknown key', { colour: 'foil' }],
    ['a size under the Modules switch', { size: 14 }],
  ])('rejects %s as LIVE_CODE_BLOCK', (_n, block) => {
    expect(liveCodeIssues(manifest(block)).map((i) => i.code)).toEqual(['LIVE_CODE_BLOCK']);
  });
  it('refuses a clashing anchor as a build error, never moving it', () => {
    const issues = liveCodeIssues(manifest({ inset: { y: 120 } }));
    expect(issues).toEqual([
      expect.objectContaining({ severity: 'error', code: 'LIVE_CODE_PLACEMENT', path: 'liveCode' }),
    ]);
    expect(() => liveCodePlacementOf(manifest({ inset: { y: 120 } }))).toThrow();
  });
});
