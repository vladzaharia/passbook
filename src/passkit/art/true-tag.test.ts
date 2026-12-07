import { describe, expect, it } from 'vitest';
import type { Rgba } from '../stamps/png.ts';
import type { Rgb } from './color.ts';
import { LIVE_CODE_BADGE } from './live-code-geometry.ts';
import {
  LIVE_CODE_ANCHORS,
  LIVE_CODE_KEEP,
  LIVE_CODE_MAX_BOTTOM,
  LIVE_CODE_SIZE,
  liveCodeBox,
  liveCodeClashes,
  liveCodePlacementSchema,
  type PosterBox,
} from './placement.ts';
import { POSTER, POSTER_ZONES } from './schema.ts';
import {
  drawTrueTag,
  drawTrueTagBadge,
  TRUE_TAG,
  TRUE_TAG_BADGE,
  trueTagArt,
  trueTagBadgeBoxes,
  trueTagBox,
  trueTagInk,
} from './true-tag.ts';

const clear = (a: PosterBox, b: PosterBox, keep: number) =>
  a.x + a.w + keep <= b.x ||
  b.x + b.w + keep <= a.x ||
  a.y + a.h + keep <= b.y ||
  b.y + b.h + keep <= a.y;
const flat = (width: number, height: number, c: Rgb): Rgba => {
  const img = { width, height, data: new Uint8Array(width * height * 4) };
  for (let i = 0; i < width * height; i++) img.data.set([...c, 255], i * 4);
  return img;
};
const changed = (a: Rgba, b: Rgba, box: PosterBox, s: number, inside: boolean) => {
  let n = 0;
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++) {
      const within =
        x >= box.x * s && x < (box.x + box.w) * s && y >= box.y * s && y < (box.y + box.h) * s;
      if (within !== inside) continue;
      const i = (y * a.width + x) * 4;
      if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1]) n++;
    }
  return n;
};

/** Every lockup placement the manifest accepts without a clash, on a coarse grid. */
const placements = LIVE_CODE_ANCHORS.flatMap((anchor) =>
  [LIVE_CODE_SIZE.min, LIVE_CODE_SIZE.default, LIVE_CODE_SIZE.max].flatMap((size) =>
    [0, 20, 60, 120].flatMap((x) =>
      [68, 72, 80, 90].map((y) => liveCodePlacementSchema.parse({ anchor, size, inset: { x, y } })),
    ),
  ),
).filter((p) => liveCodeClashes(p).length === 0);

describe('the TrueTag box on poster art', () => {
  it('takes the right at y 68 with no lockup', () => {
    expect(trueTagBox(null)).toEqual({ x: POSTER.w - 20 - 24, y: 68, w: 24, h: 24 });
  });

  it('never overlaps the lockup or the header, and stays above the plate float', () => {
    expect(placements.length).toBeGreaterThan(20);
    for (const p of [null, ...placements]) {
      const box = trueTagBox(p ? liveCodeBox(p) : null);
      if (p) expect(clear(box, liveCodeBox(p), LIVE_CODE_KEEP), JSON.stringify(p)).toBe(true);
      expect(clear(box, POSTER_ZONES.header, 0)).toBe(true);
      expect(box.y).toBeGreaterThanOrEqual(TRUE_TAG.top);
      expect(box.y + box.h).toBeLessThanOrEqual(LIVE_CODE_MAX_BOTTOM);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.w).toBeLessThanOrEqual(POSTER.w);
    }
  });

  it('sits opposite the lockup on its centre line', () => {
    const right = liveCodeBox(liveCodePlacementSchema.parse({ anchor: 'top-right', size: 32 }));
    const box = trueTagBox(right);
    expect(box.x).toBe(TRUE_TAG.inset);
    expect(box.y + box.h / 2).toBe(right.y + right.h / 2);
    const left = liveCodeBox(liveCodePlacementSchema.parse({ anchor: 'top-left' }));
    expect(trueTagBox(left).x).toBe(POSTER.w - TRUE_TAG.inset - TRUE_TAG.size);
  });
});

describe('the TrueTag ink', () => {
  const navy: Rgb = [20, 32, 64];
  const cream: Rgb = [244, 240, 230];
  it('is the foreground on a light ground', () => {
    expect(trueTagInk({ foreground: navy, background: cream })).toEqual(navy);
  });
  it('is a light foreground on a dark ground, else white', () => {
    expect(trueTagInk({ foreground: cream, background: navy })).toEqual(cream);
    expect(trueTagInk({ foreground: [60, 60, 70], background: navy })).toEqual([255, 255, 255]);
  });
  it('puts the badge on the pass background', () => {
    expect(trueTagArt({ foreground: cream, background: navy })).toEqual({
      ink: cream,
      plate: navy,
    });
  });
});

describe('drawing the TrueTag', () => {
  it('paints inside its box only, the same bytes every time', () => {
    const s = 2;
    const box = trueTagBox(null);
    const base = flat(POSTER.w * s, POSTER.h * s, [10, 10, 12]);
    const a = { ...base, data: base.data.slice() };
    const b = { ...base, data: base.data.slice() };
    drawTrueTag(a, s, box, [255, 255, 255]);
    drawTrueTag(b, s, box, [255, 255, 255]);
    expect(a.data).toEqual(b.data);
    expect(changed(a, base, box, s, true)).toBeGreaterThan(50);
    expect(
      changed(a, base, { x: box.x - 1, y: box.y - 1, w: box.w + 2, h: box.h + 2 }, s, false),
    ).toBe(0);
  });

  it('paints the centre dot', () => {
    const s = 3;
    const box = trueTagBox(null);
    const img = flat(POSTER.w * s, POSTER.h * s, [0, 0, 0]);
    drawTrueTag(img, s, box, [255, 255, 255]);
    // The dot sits at (19, 17) on the mark's 24 unit grid.
    const unit = (box.h * s) / 24;
    const x = Math.floor(box.x * s + 19 * unit);
    const y = Math.floor(box.y * s + 17 * unit);
    expect(img.data[(y * img.width + x) * 4]).toBeGreaterThan(128);
  });
});

describe('the TrueTag thumbnail badge', () => {
  it('sits bottom-left, clear of the LiveCode badge by the keep', () => {
    const boxes = trueTagBadgeBoxes({ w: 90, h: 90 });
    expect(boxes?.plate).toEqual({ x: 4, y: 62, w: 24, h: 24 });
    const live = 90 - LIVE_CODE_BADGE.inset - LIVE_CODE_BADGE.plate;
    expect(live - (boxes?.plate.x ?? 0) - TRUE_TAG_BADGE.plate).toBeGreaterThanOrEqual(
      LIVE_CODE_KEEP,
    );
  });

  it('is left off a thumbnail too small for both badges', () => {
    expect(trueTagBadgeBoxes({ w: 59, h: 90 })).toBeNull();
    expect(trueTagBadgeBoxes({ w: 60, h: 90 })).not.toBeNull();
    expect(trueTagBadgeBoxes({ w: 90, h: 31 })).toBeNull();
    const img = flat(40, 40, [0, 0, 0]);
    expect(drawTrueTagBadge(img, 1, { ink: [255, 255, 255], plate: [0, 0, 0] })).toBe(false);
    expect(img.data.every((v, i) => v === (i % 4 === 3 ? 255 : 0))).toBe(true);
  });
});
