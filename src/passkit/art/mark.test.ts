import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sha1Hex } from '../sign/index.ts';
import { decodePng, encodePng, type Rgba } from '../stamps/png.ts';
import type { Rgb } from './color.ts';
import { ART_COMPOSITOR_VERSION } from './compose.ts';
import { drawLiveCodeBadge, drawLiveCodeLockup, LIVE_CODE_BADGE, liveCodeInk } from './mark.ts';
import { DEFAULT_LIVE_CODE_PLACEMENT, LIVE_CODE_ANCHORS, liveCodeBox } from './placement.ts';
import {
  ART_MAX_BYTES,
  liveCodeArtworkKey,
  renderLiveCodeArtwork,
  renderLiveCodeThumbnail,
} from './render.ts';

const GROUND: Rgb = [18, 22, 38];
const PAPER: Rgb = [244, 240, 230];
/** A pass's foreground ink on a light ground (dark navy), and what a dark ground derives from it. */
const FOREGROUND: Rgb = [20, 32, 64];
const flat = (width: number, height: number, c: Rgb): Rgba => {
  const img = { width, height, data: new Uint8Array(width * height * 4) };
  for (let i = 0; i < width * height; i++) img.data.set([...c, 255], i * 4);
  return img;
};
/** A photo-like ground: smooth colour gradients under fine seeded grain. */
const photo = (width: number, height: number): Rgba => {
  const img = { width, height, data: new Uint8Array(width * height * 4) };
  let seed = 7;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      const n = ((seed >>> 16) & 31) - 16;
      const u = x / width;
      const v = y / height;
      const c = [
        40 + 150 * u + n,
        60 + 120 * v * (1 - u) + n,
        90 + 100 * Math.sin(u * 6 + v * 4) + n,
      ];
      img.data.set(
        [...c.map((k) => Math.max(0, Math.min(255, Math.round(k)))), 255],
        (y * width + x) * 4,
      );
    }
  return img;
};
const mono = liveCodeInk(FOREGROUND, 'light');
const dark = liveCodeInk(FOREGROUND, 'dark');
const hash = (img: Rgba) => sha1Hex(img.data);

describe('ART_COMPOSITOR_VERSION', () => {
  it('is 8: the LiveCode stage changes every key', () => {
    expect(ART_COMPOSITOR_VERSION).toBe(8);
  });
});

describe('liveCodeInk', () => {
  it('is the pass ink on light grounds and a light mono on dark and photo grounds', () => {
    expect(liveCodeInk(FOREGROUND, 'light')).toEqual(FOREGROUND);
    expect(liveCodeInk(FOREGROUND, 'dark')).toEqual([255, 255, 255]);
    expect(liveCodeInk([240, 236, 220], 'dark')).toEqual([240, 236, 220]);
    expect(liveCodeInk([240, 236, 220], 'photo')).toEqual([255, 255, 255]);
  });
});

/** Every changed pixel lies inside `box` (points, ±1) and on the line from `ground` to `ink`. */
function onlyInk(
  img: Rgba,
  ground: Rgb,
  ink: Rgb,
  box: { x: number; y: number; w: number; h: number },
  s: number,
) {
  let drawn = 0;
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const px = [img.data[i], img.data[i + 1], img.data[i + 2]] as number[];
      if (px.every((v, k) => v === ground[k])) continue;
      drawn++;
      expect(x / s).toBeGreaterThanOrEqual(box.x - 1);
      expect(x / s).toBeLessThanOrEqual(box.x + box.w + 1);
      expect(y / s).toBeGreaterThanOrEqual(box.y - 1);
      expect(y / s).toBeLessThanOrEqual(box.y + box.h + 1);
      // A blend of ground and ink only: no hue of its own, so never Foil Run.
      const t = ((px[0] as number) - ground[0]) / (ink[0] - ground[0]);
      for (const k of [1, 2])
        expect(
          Math.abs(
            (px[k] as number) -
              ((ground[k] as number) + t * ((ink[k] as number) - (ground[k] as number))),
          ),
        ).toBeLessThanOrEqual(3);
    }
  return drawn;
}

describe('drawLiveCodeLockup', () => {
  it('renders each anchor in mono on light and in the dark derivation, @2x', async () => {
    const out: string[] = [];
    for (const [name, ground, ink] of [
      ['mono', PAPER, mono],
      ['dark', GROUND, dark],
    ] as const)
      for (const anchor of LIVE_CODE_ANCHORS) {
        const img = flat(716, 896, ground);
        drawLiveCodeLockup(img, { placement: { ...DEFAULT_LIVE_CODE_PLACEMENT, anchor }, ink });
        out.push(`${name} ${anchor} ${await hash(img)}`);
      }
    expect(out).toMatchInlineSnapshot(`
      [
        "mono top-right 03cbbebb28bc02ff0711f5428f3326d3b988eec6",
        "mono top-left 89b758e597681e7d2c3079f6173f7de5bc56e610",
        "mono top-centre c8a599a75236fb2e2947c30ac45c3900925c69e0",
        "dark top-right a384ec8f121656bcaed63f4a129e124a634ff925",
        "dark top-left 43d1807e54646de22260251df1bfeb9599e19122",
        "dark top-centre 906d8ca3435eeeb618d353ea60d8bf9dd461c397",
      ]
    `);
  });
  it.each([
    ['mono on a light ground', PAPER, mono],
    ['the dark derivation on a dark ground', GROUND, dark],
  ] as const)('draws %s only inside its box, in the one ink', (_n, ground, ink) => {
    const img = flat(716, 896, ground);
    drawLiveCodeLockup(img, { placement: DEFAULT_LIVE_CODE_PLACEMENT, ink });
    expect(onlyInk(img, ground, ink, liveCodeBox(DEFAULT_LIVE_CODE_PLACEMENT), 2)).toBeGreaterThan(
      1500,
    );
  });
  it('draws white on a photo with no colour of its own', () => {
    const img = photo(716, 896);
    const before = img.data.slice();
    drawLiveCodeLockup(img, {
      placement: DEFAULT_LIVE_CODE_PLACEMENT,
      ink: liveCodeInk(FOREGROUND, 'photo'),
    });
    let lighter = 0;
    for (let i = 0; i < before.length; i += 4)
      for (let k = 0; k < 3; k++) {
        expect(img.data[i + k] as number).toBeGreaterThanOrEqual((before[i + k] as number) - 1);
        if ((img.data[i + k] as number) > (before[i + k] as number) + 8) lighter++;
      }
    expect(lighter).toBeGreaterThan(1500);
  });
});

describe('renderLiveCodeArtwork', () => {
  const base = { 2: encodePng(flat(716, 896, GROUND)), 3: encodePng(flat(1074, 1344, GROUND)) };
  const template = (name: string) => ({
    2: new Uint8Array(readFileSync(`templates/${name}/artwork@2x.png`)),
    3: new Uint8Array(readFileSync(`templates/${name}/artwork@3x.png`)),
  });
  // Henry's photo and the largest shipped background: the worst real grounds for the palette.
  it.each([
    ['a flat ground', base],
    ["Henry's photographic background", template('henrys-blue')],
    ['the largest shipped background', template('starter-generic')],
  ])('stays under the art budget at both scales on %s', (_n, b) => {
    for (const scale of [2, 3] as const) {
      const png = renderLiveCodeArtwork(
        { base: b, mark: { placement: DEFAULT_LIVE_CODE_PLACEMENT, ink: dark } },
        scale,
      );
      expect(png.length).toBeLessThan(ART_MAX_BYTES);
      expect(decodePng(png, 2_000_000).width).toBe(scale === 2 ? 716 : 1074);
    }
  });
  it('keys on the anchor, the size and the ink', async () => {
    const key = (anchor: (typeof LIVE_CODE_ANCHORS)[number], ink: Rgb, size = 22) =>
      liveCodeArtworkKey({
        base,
        mark: { placement: { ...DEFAULT_LIVE_CODE_PLACEMENT, anchor, size }, ink },
      });
    const keys = new Set([
      await key('top-right', mono),
      await key('top-left', mono),
      await key('top-centre', mono),
      await key('top-right', dark),
      await key('top-right', mono, 24),
    ]);
    expect(keys.size).toBe(5);
    expect(await key('top-right', mono)).toBe(await key('top-right', mono));
  });
});

describe('drawLiveCodeBadge', () => {
  const px = (img: Rgba, xPt: number, yPt: number, s: number) => {
    const i = (Math.floor(yPt * s) * img.width + Math.floor(xPt * s)) * 4;
    return [img.data[i], img.data[i + 1], img.data[i + 2]];
  };
  it.each([1, 2, 3] as const)('puts an 18 pt plate at 68,68 of a 90 pt thumbnail @%sx', (s) => {
    const img = flat(90 * s, 90 * s, [200, 160, 120]);
    drawLiveCodeBadge(img, s, [255, 255, 255]);
    expect(px(img, 66, 77, s)).toEqual([200, 160, 120]);
    expect(px(img, 77, 66, s)).toEqual([200, 160, 120]);
    expect(px(img, 69, 77.5, s)).toEqual([11, 20, 38]);
    expect(px(img, 77, 77, s)).toEqual([255, 255, 255]);
    expect(px(img, 40, 40, s)).toEqual([200, 160, 120]);
  });
  it.each([1, 2, 3] as const)('keeps the 14 pt Tick inside its 14 pt square @%sx', (s) => {
    const plate = flat(90 * s, 90 * s, [11, 20, 38]);
    drawLiveCodeBadge(plate, s, [255, 255, 255]);
    const at = 68 + (LIVE_CODE_BADGE.plate - LIVE_CODE_BADGE.mark) / 2;
    const square = { x: at, y: at, w: LIVE_CODE_BADGE.mark, h: LIVE_CODE_BADGE.mark };
    expect(onlyInk(plate, [11, 20, 38], [255, 255, 255], square, s)).toBeGreaterThan(20 * s * s);
  });
  it('fills a transparent corner and keeps the thumbnail a PNG', () => {
    const img = { width: 270, height: 270, data: new Uint8Array(270 * 270 * 4) };
    const png = renderLiveCodeThumbnail(encodePng(img), 3, [255, 255, 255]);
    const out = decodePng(png, 100_000);
    expect(out.data[(231 * 270 + 231) * 4 + 3]).toBe(255);
    expect(out.data[(30 * 270 + 30) * 4 + 3]).toBe(0);
  });
});
