import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Rgba } from '../stamps/png.ts';
import {
  GOOGLE_HERO_LOCKUP,
  googleHeroLockupBox,
  liveCodeBadgeBoxes,
} from './live-code-geometry.ts';
import { drawGoogleHeroLockup, drawLiveCodeBadge, drawLiveCodeLockup } from './mark.ts';
import { DEFAULT_LIVE_CODE_PLACEMENT } from './placement.ts';

const gradient = (w: number, h: number, red: number): Rgba => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data.set([(x * 255 * red) / w, (y * 200) / h, 90, 255], i);
    }
  return { width: w, height: h, data } as unknown as Rgba;
};
const bright = (w: number, h: number): Rgba => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      data.set([200 + (x * 55) / w, 205 + (y * 50) / h, 220, 255], (y * w + x) * 4);
  return { width: w, height: h, data } as unknown as Rgba;
};
const sha = (img: Rgba) =>
  createHash('sha1')
    .update(img.data as unknown as Uint8Array)
    .digest('hex');

/** Hashes taken before the badge and hero drew from the shared geometry: the output may not move. */
describe('LiveCode art is byte-stable', () => {
  it.each([
    ['top-right', 'eb7e808dd180fd886ed490b744962726e32ac2c4'],
    ['top-left', '0b58c233c4ad6be69a240deda2585a0a37bef0a3'],
    ['top-centre', 'fb5e24d368f127e302a55a1c76a871f0d0721010'],
  ] as const)('lockup %s', (anchor, hash) => {
    const img = gradient(540, 720, 1);
    drawLiveCodeLockup(img, {
      placement: { ...DEFAULT_LIVE_CODE_PLACEMENT, anchor },
      ink: [255, 255, 255],
    });
    expect(sha(img)).toBe(hash);
  });

  it('badge', () => {
    const img = gradient(180, 180, 1);
    drawLiveCodeBadge(img, 2, [240, 240, 240]);
    expect(sha(img)).toBe('0048719afe370320bf6f4d5e6488f2f4e671700f');
  });

  it.each([
    [0.3, '0b3707e2e1dcb6df19993e444d8f16201e702bcc'],
    [1, '03d1010b1c076d1d9f2777b883d4141e81f5ca16'],
  ])('Google hero, red %s', (red, hash) => {
    const img = gradient(716, 400, red);
    drawGoogleHeroLockup(img);
    expect(sha(img)).toBe(hash);
  });

  it('Google hero on a bright backdrop takes the dark ink', () => {
    const img = bright(716, 400);
    drawGoogleHeroLockup(img);
    expect(sha(img)).toBe('6baaac5a43b29e96d84a4a1089743a2ed5108956');
  });

  it('the badge boxes and hero box are the geometry the drawing uses', () => {
    expect(liveCodeBadgeBoxes().plate).toEqual({ x: 68, y: 68, w: 18, h: 18 });
    expect(googleHeroLockupBox()).toMatchObject({ x: 16, y: 12, h: GOOGLE_HERO_LOCKUP.size });
  });
});
