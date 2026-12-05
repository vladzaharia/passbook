import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng, encodePalettePng, encodePng, type Rgba } from '../stamps/png.ts';
import { busyPhoto } from './__fixtures__/busy-photo.ts';
import type { Rgb } from './color.ts';
import { composeArtwork } from './compose.ts';
import { initialsOf } from './glyphs.ts';
import { drawLiveCodeBadge, drawLiveCodeLockup, type LiveCodeArt } from './mark.ts';
import { DEFAULT_LIVE_CODE_PLACEMENT } from './placement.ts';
import { quantize } from './quantize.ts';
import {
  ART_MAX_BYTES,
  ART_PHOTO_ALLOWANCE,
  type ArtRender,
  artByteLimit,
  decodeArtPhoto,
  LIVE_CODE_DROPPED,
  renderArt,
  renderLiveCodeThumbnail,
} from './render.ts';
import type { ArtManifest } from './schema.ts';

const dir = resolve(import.meta.dirname, '../../../templates/starter-id-card');
const read = (name: string) => new Uint8Array(readFileSync(join(dir, name)));
const art = (
  JSON.parse(readFileSync(join(dir, 'wallet.template.json'), 'utf8')) as { art: ArtManifest }
).art;
const photo = new Uint8Array(
  readFileSync(resolve(import.meta.dirname, '__fixtures__/photo-270.png')),
);
const WHITE: Rgb = [255, 255, 255];
const lockup: LiveCodeArt = { placement: DEFAULT_LIVE_CODE_PLACEMENT, ink: WHITE };
const request = (bytes: Uint8Array, liveCode: LiveCodeArt | null): ArtRender => ({
  art,
  colors: { background: [20, 20, 22], foreground: WHITE, label: WHITE },
  name: 'Maya Chen',
  base: { 2: read('artwork@2x.png'), 3: read('artwork@3x.png') },
  photo: bytes,
  liveCode,
});
/** A stand-in for a holder photo of `length` bytes: only its length counts toward the art's limit. */
const sized = (length: number) => new Uint8Array(length);
const composed = (req: ArtRender, pic: Rgba): Rgba =>
  composeArtwork({
    base: decodePng(req.base[2], 1_500_000),
    photo: pic,
    focus: null,
    layer: req.art.layers[0] as ArtManifest['layers'][number],
    scrim: req.art.scrim !== 'none',
    colors: req.colors,
    initials: initialsOf(req.name),
  });
const smallest = (img: Rgba) => encodePalettePng(quantize(img, 0)).length;

describe('composed art with the lockup and a holder photo', () => {
  it('fits the real-size photo with the lockup on', () => {
    const req = request(photo, lockup);
    const drops: string[] = [];
    const png = renderArt(req, 2, decodeArtPhoto(req), (c) => drops.push(c));
    expect(png.length).toBeLessThanOrEqual(artByteLimit(req));
    expect(drops).toEqual([]);
  });
  it('drops the lockup, never the art, when only the lockup breaks a reduced limit', () => {
    const pic = decodeArtPhoto(request(photo, null)) as Rgba;
    const plain = composed(request(photo, null), pic);
    const marked = composed(request(photo, null), pic);
    drawLiveCodeLockup(marked, lockup);
    const limit = smallest(plain);
    expect(smallest(marked)).toBeGreaterThan(limit);
    const req = request(sized(ART_PHOTO_ALLOWANCE + ART_MAX_BYTES - limit), lockup);
    expect(artByteLimit(req)).toBe(limit);
    const drops: string[] = [];
    const png = renderArt(req, 2, pic, (c) => drops.push(c));
    expect(drops).toEqual([LIVE_CODE_DROPPED]);
    expect(png).toEqual(renderArt({ ...req, liveCode: null }, 2, pic));
  });
});

describe('the legacy thumbnail badge', () => {
  it('stays within the photo thumbnail it replaces', () => {
    const input = encodePng(busyPhoto());
    const out = renderLiveCodeThumbnail(input, 3, WHITE);
    expect(out.length).toBeLessThanOrEqual(Math.min(input.length, ART_PHOTO_ALLOWANCE));
    expect(decodePng(out, 100_000).width).toBe(270);
  });
  it('palettes a photo that was already small, within the allowance', () => {
    const input = encodePalettePng(quantize(busyPhoto(false), 0.8));
    const out = renderLiveCodeThumbnail(input, 3, WHITE);
    expect(out.length).toBeLessThanOrEqual(ART_PHOTO_ALLOWANCE);
    const img = decodePng(out, 100_000);
    expect(img.data[(30 * 270 + 30) * 4 + 3]).toBe(255);
  });
  it('draws a light Tick on the navy plate when the pass ink is dark', () => {
    const s = 3;
    const img: Rgba = { width: 90 * s, height: 90 * s, data: new Uint8Array(90 * s * 90 * s * 4) };
    img.data.fill(255);
    drawLiveCodeBadge(img, s, [20, 32, 64]);
    let light = 0;
    for (let y = 70 * s; y < 84 * s; y++)
      for (let x = 70 * s; x < 84 * s; x++) {
        const i = (y * img.width + x) * 4;
        if ((img.data[i] as number) > 200 && (img.data[i + 2] as number) > 200) light++;
      }
    expect(light).toBeGreaterThan(20 * s * s);
  });
});
