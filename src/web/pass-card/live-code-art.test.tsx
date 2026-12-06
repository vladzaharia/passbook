import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LIVE_CODE_THUMBNAIL } from '../../passkit/art/live-code-geometry.ts';
import { drawLiveCodeBadge, drawLiveCodeLockup } from '../../passkit/art/mark.ts';
import {
  DEFAULT_LIVE_CODE_PLACEMENT,
  LIVE_CODE_ANCHORS,
  liveCodeBox,
  liveCodePlacementSchema,
} from '../../passkit/art/placement.ts';
import { POSTER } from '../../passkit/art/schema.ts';
import type { Rgba } from '../../passkit/stamps/png.ts';
import { assets, posterGeneric } from '../../shared/pass-view/fixtures/index.ts';
import { normalize } from '../../shared/pass-view/index.ts';
import './sync-barcode.ts';
import { PassCard } from './index.tsx';
import { posterLockupStyle, thumbBadgeStyle } from './live-code-art.tsx';

const SCALE = 4;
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
const mark = (anchor: (typeof LIVE_CODE_ANCHORS)[number]) => ({
  placement: placement(anchor),
  ink: 'rgb(255, 255, 255)',
  badgeInk: 'rgb(255, 255, 255)',
});

describe('poster lockup', () => {
  it.each(LIVE_CODE_ANCHORS)(
    '%s: the preview box is the compositor box, from one placement',
    (anchor) => {
      const style = posterLockupStyle(mark(anchor)) as Record<string, string>;
      const box = liveCodeBox(placement(anchor));
      expect([pts(style.left), pts(style.top), pts(style.width), pts(style.height)]).toEqual([
        box.x,
        box.y,
        box.w,
        box.h,
      ]);
      const img = blank(POSTER.w * SCALE, POSTER.h * SCALE);
      drawLiveCodeLockup(img, { placement: placement(anchor), ink: [255, 255, 255] });
      const ink = painted(img, SCALE);
      // The drawn ink sits inside its box, centred on it.
      expect(ink.x).toBeGreaterThanOrEqual(box.x - 1);
      expect(ink.y).toBeGreaterThanOrEqual(box.y - 1);
      expect(ink.x + ink.w).toBeLessThanOrEqual(box.x + box.w + 1);
      expect(ink.y + ink.h).toBeLessThanOrEqual(box.y + box.h + 1);
      expect(Math.abs(ink.x + ink.w / 2 - (box.x + box.w / 2))).toBeLessThan(2);
      expect(Math.abs(ink.y + ink.h / 2 - (box.y + box.h / 2))).toBeLessThan(2);
    },
  );

  it('draws only on poster art and only for a rolling pass', () => {
    const on = normalize(posterGeneric, { assets, liveCode: {} });
    const off = normalize(posterGeneric, { assets });
    expect(on.liveCode?.placement).toEqual(DEFAULT_LIVE_CODE_PLACEMENT);
    expect(off.liveCode).toBeUndefined();
    expect(on.images.artwork).toBeDefined();
    expect(render(<PassCard view={on} />).container.querySelector('.pc-lc-lockup')).not.toBeNull();
    expect(render(<PassCard view={off} />).container.querySelector('.pc-lc-lockup')).toBeNull();
  });
});

describe('thumbnail badge', () => {
  it('sits where the compositor puts the plate', () => {
    const scale = 3;
    const { w, h } = LIVE_CODE_THUMBNAIL;
    const img = blank(w * scale, h * scale);
    drawLiveCodeBadge(img, scale, [255, 255, 255]);
    const plate = painted(img, scale);
    const style = thumbBadgeStyle(mark('top-right')) as Record<string, string>;
    expect(w - pts(style.right) - pts(style.width)).toBeCloseTo(plate.x, 0);
    expect(h - pts(style.bottom) - pts(style.height)).toBeCloseTo(plate.y, 0);
    expect(pts(style.width)).toBeCloseTo(plate.w, 0);
    expect(pts(style.height)).toBeCloseTo(plate.h, 0);
  });
});
