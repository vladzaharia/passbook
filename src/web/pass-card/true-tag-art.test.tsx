import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LIVE_CODE_THUMBNAIL } from '../../passkit/art/live-code-geometry.ts';
import {
  LIVE_CODE_ANCHORS,
  liveCodeBox,
  liveCodePlacementSchema,
} from '../../passkit/art/placement.ts';
import { POSTER } from '../../passkit/art/schema.ts';
import { drawTrueTag, drawTrueTagBadge, trueTagBox } from '../../passkit/art/true-tag.ts';
import type { Rgba } from '../../passkit/stamps/png.ts';
import { assets, generic, posterGeneric } from '../../shared/pass-view/fixtures/index.ts';
import { normalize } from '../../shared/pass-view/index.ts';
import './sync-barcode.ts';
import { PassCard } from './index.tsx';
import { posterTrueTagStyle, thumbTrueTagStyle } from './true-tag-art.tsx';

const SCALE = 4;
const posterAssets = { ...assets, 'artwork@3x.png': '/a/artwork@3x.png' };
const blank = (w: number, h: number): Rgba => ({
  width: w,
  height: h,
  data: new Uint8Array(w * h * 4),
});

/** The painted pixels' bounds in points (alpha above a quarter). */
function painted(img: Rgba, scale: number) {
  let [x0, y0, x1, y1] = [img.width, img.height, -1, -1];
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++)
      if ((img.data[(y * img.width + x) * 4 + 3] as number) > 64) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x + 1);
        y1 = Math.max(y1, y + 1);
      }
  return { x: x0 / scale, y: y0 / scale, w: (x1 - x0) / scale, h: (y1 - y0) / scale };
}

/** The point value inside `calc(100cqw / 358 * N)` or `calc(var(--u) * N)`. */
const pts = (css: string | undefined) => Number(/\* (-?[\d.]+)\)$/.exec(css ?? '')?.[1]);
const placement = (anchor: (typeof LIVE_CODE_ANCHORS)[number]) =>
  liveCodePlacementSchema.parse({ anchor });

describe('poster mark', () => {
  const cases = [null, ...LIVE_CODE_ANCHORS] as const;
  it.each(cases)('%s: the preview box is the compositor box and holds the drawn ink', (anchor) => {
    const view = normalize(posterGeneric, {
      assets: posterAssets,
      trueTag: {},
      ...(anchor ? { liveCode: { placement: placement(anchor) } } : {}),
    });
    const mark = view.trueTag;
    expect(mark?.carrier).toBe('lockup');
    if (!mark) return;
    const box = trueTagBox(anchor ? liveCodeBox(placement(anchor)) : null);
    expect(mark.box).toEqual(box);
    const style = posterTrueTagStyle(mark) as Record<string, string>;
    expect([pts(style.left), pts(style.top), pts(style.width), pts(style.height)]).toEqual([
      box.x,
      box.y,
      box.w,
      box.h,
    ]);
    const img = blank(POSTER.w * SCALE, POSTER.h * SCALE);
    drawTrueTag(img, SCALE, box, [255, 255, 255]);
    const ink = painted(img, SCALE);
    expect(ink.x).toBeGreaterThanOrEqual(box.x - 1);
    expect(ink.y).toBeGreaterThanOrEqual(box.y - 1);
    expect(ink.x + ink.w).toBeLessThanOrEqual(box.x + box.w + 1);
    expect(ink.y + ink.h).toBeLessThanOrEqual(box.y + box.h + 1);
  });

  it('draws only on poster art and only when asked', () => {
    const on = normalize(posterGeneric, { assets: posterAssets, trueTag: {} });
    const off = normalize(posterGeneric, { assets: posterAssets });
    expect(off.trueTag).toBeUndefined();
    expect(render(<PassCard view={on} />).container.querySelector('.pc-tt-lockup')).not.toBeNull();
    expect(render(<PassCard view={off} />).container.querySelector('.pc-tt-lockup')).toBeNull();
  });

  it('sits on the other side of the LiveCode lockup', () => {
    const view = normalize(posterGeneric, {
      assets: posterAssets,
      liveCode: { placement: placement('top-left') },
      trueTag: {},
    });
    expect(view.trueTag?.box.x).toBeGreaterThan(POSTER.w / 2);
  });
});

describe('thumbnail badge', () => {
  const files = { ...assets, 'thumbnail@2x.png': '/a/thumb.png' } as Record<string, string>;
  delete files['artwork@2x.png'];

  it('sits where the compositor puts the plate', () => {
    const view = normalize(generic, { assets: files, trueTag: {} });
    expect(view.trueTag?.carrier).toBe('badge');
    if (!view.trueTag) return;
    const { w, h } = LIVE_CODE_THUMBNAIL;
    const img = blank(w * SCALE, h * SCALE);
    drawTrueTagBadge(img, SCALE, { ink: [255, 255, 255], plate: [255, 255, 255] });
    const plate = painted(img, SCALE);
    const style = thumbTrueTagStyle(view.trueTag) as Record<string, string>;
    expect(pts(style.left)).toBeCloseTo(plate.x, 0);
    expect(h - pts(style.bottom) - pts(style.height)).toBeCloseTo(plate.y, 0);
    expect(pts(style.width)).toBeCloseTo(plate.w, 0);
    expect(pts(style.height)).toBeCloseTo(plate.h, 0);
  });

  it('shares the thumbnail with the LiveCode badge, one at each bottom corner', () => {
    const view = normalize(generic, { assets: files, trueTag: {}, liveCode: {} });
    const html = render(<PassCard view={view} />).container;
    expect(html.querySelector('.pc-tt-badge')).not.toBeNull();
    expect(html.querySelector('.pc-lc-badge')).not.toBeNull();
    expect(html.querySelector('.pc-tt-lockup')).toBeNull();
  });

  it('is absent from a pass whose policy takes a Basic tag', () => {
    const view = normalize(generic, { assets: files });
    expect(render(<PassCard view={view} />).container.querySelector('.pc-tt-badge')).toBeNull();
  });
});
