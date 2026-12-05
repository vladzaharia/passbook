import { describe, expect, it } from 'vitest';
import { sha1Hex } from '../sign/index.ts';
import { decodePng, encodePng, type Rgba } from '../stamps/png.ts';
import type { Rgb } from './color.ts';
import { ART_COMPOSITOR_VERSION } from './compose.ts';
import { drawLiveCodeBadge, drawLiveCodeLockup, type LiveCodePaint } from './mark.ts';
import { DEFAULT_LIVE_CODE_PLACEMENT, LIVE_CODE_ANCHORS, liveCodeBox } from './placement.ts';
import {
  ART_MAX_BYTES,
  liveCodeArtworkKey,
  renderLiveCodeArtwork,
  renderLiveCodeThumbnail,
} from './render.ts';

const GROUND: Rgb = [18, 22, 38];
const flat = (width: number, height: number, c: Rgb): Rgba => {
  const img = { width, height, data: new Uint8Array(width * height * 4) };
  for (let i = 0; i < width * height; i++) img.data.set([...c, 255], i * 4);
  return img;
};
const mono: LiveCodePaint = { tone: 'mono', ink: [255, 255, 255] };
/** A brand palette as derived for a dark ground (Fernwood Club's). */
const dark: LiveCodePaint = {
  tone: 'brand',
  ring: [
    [228, 237, 212],
    [242, 232, 207],
    [252, 227, 212],
  ],
  head: [137, 166, 253],
  ink: [255, 255, 255],
};
const hash = (img: Rgba) => sha1Hex(img.data);

describe('ART_COMPOSITOR_VERSION', () => {
  it('is 8: the LiveCode stage changes every key', () => {
    expect(ART_COMPOSITOR_VERSION).toBe(8);
  });
});

describe('drawLiveCodeLockup', () => {
  it('renders each anchor in mono and dark, @2x', async () => {
    const out: string[] = [];
    for (const [name, paint] of [
      ['mono', mono],
      ['dark', dark],
    ] as const)
      for (const anchor of LIVE_CODE_ANCHORS) {
        const img = flat(716, 896, GROUND);
        drawLiveCodeLockup(img, { placement: { ...DEFAULT_LIVE_CODE_PLACEMENT, anchor }, paint });
        out.push(`${name} ${anchor} ${await hash(img)}`);
      }
    expect(out).toMatchInlineSnapshot(`
      [
        "mono top-right a384ec8f121656bcaed63f4a129e124a634ff925",
        "mono top-left 43d1807e54646de22260251df1bfeb9599e19122",
        "mono top-centre 906d8ca3435eeeb618d353ea60d8bf9dd461c397",
        "dark top-right 34f9e9aac5079b3ba5773e6250cd63011f6b9663",
        "dark top-left 90a285309e7ff07e39118624034073e0ad10dada",
        "dark top-centre ab02db769e02e5e9e250cf2e61caf29f3e507f26",
      ]
    `);
  });
  it('draws only inside its box, and mono only in the ink (never Foil Run)', () => {
    const img = flat(716, 896, GROUND);
    drawLiveCodeLockup(img, { placement: DEFAULT_LIVE_CODE_PLACEMENT, paint: mono });
    const box = liveCodeBox(DEFAULT_LIVE_CODE_PLACEMENT);
    let drawn = 0;
    for (let y = 0; y < 896; y++)
      for (let x = 0; x < 716; x++) {
        const i = (y * 716 + x) * 4;
        const px = [img.data[i], img.data[i + 1], img.data[i + 2]] as number[];
        if (px.every((v, k) => v === GROUND[k])) continue;
        drawn++;
        expect(x / 2).toBeGreaterThanOrEqual(box.x - 1);
        expect(x / 2).toBeLessThanOrEqual(box.x + box.w + 1);
        expect(y / 2).toBeGreaterThanOrEqual(box.y - 1);
        expect(y / 2).toBeLessThanOrEqual(box.y + box.h + 1);
        // On the line from the ground to white: grey-blue blends only, no hue of its own.
        const t = ((px[0] as number) - GROUND[0]) / (255 - GROUND[0]);
        expect(
          Math.abs((px[2] as number) - (GROUND[2] + t * (255 - GROUND[2]))),
        ).toBeLessThanOrEqual(2);
      }
    expect(drawn).toBeGreaterThan(1500);
  });
});

describe('renderLiveCodeArtwork', () => {
  const base = { 2: encodePng(flat(716, 896, GROUND)), 3: encodePng(flat(1074, 1344, GROUND)) };
  it('stays under the art budget at both scales', () => {
    for (const scale of [2, 3] as const) {
      const png = renderLiveCodeArtwork(
        { base, mark: { placement: DEFAULT_LIVE_CODE_PLACEMENT, paint: dark } },
        scale,
      );
      expect(png.length).toBeLessThan(ART_MAX_BYTES);
      expect(decodePng(png, 2_000_000).width).toBe(scale === 2 ? 716 : 1074);
    }
  });
  it('keys on the anchor and the paint', async () => {
    const key = (anchor: (typeof LIVE_CODE_ANCHORS)[number], paint: LiveCodePaint) =>
      liveCodeArtworkKey({
        base,
        mark: { placement: { ...DEFAULT_LIVE_CODE_PLACEMENT, anchor }, paint },
      });
    const keys = new Set([
      await key('top-right', mono),
      await key('top-left', mono),
      await key('top-centre', mono),
      await key('top-right', dark),
    ]);
    expect(keys.size).toBe(4);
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
  it('fills a transparent corner and keeps the thumbnail a PNG', () => {
    const img = { width: 270, height: 270, data: new Uint8Array(270 * 270 * 4) };
    const png = renderLiveCodeThumbnail(encodePng(img), 3, [255, 255, 255]);
    const out = decodePng(png, 100_000);
    expect(out.data[(231 * 270 + 231) * 4 + 3]).toBe(255);
    expect(out.data[(30 * 270 + 30) * 4 + 3]).toBe(0);
  });
});
