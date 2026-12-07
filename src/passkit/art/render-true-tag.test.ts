import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng, encodePalettePng, type Rgba } from '../stamps/png.ts';
import { composeArtwork } from './compose.ts';
import { initialsOf } from './glyphs.ts';
import { drawLiveCodeLockup } from './mark.ts';
import { DEFAULT_LIVE_CODE_PLACEMENT } from './placement.ts';
import { quantize } from './quantize.ts';
import {
  ART_MAX_BYTES,
  ART_PHOTO_ALLOWANCE,
  type ArtRender,
  artByteLimit,
  artKey,
  encodeArt,
  LIVE_CODE_DROPPED,
  posterTrueTagBox,
  renderArt,
  TRUE_TAG_DROPPED,
} from './render.ts';
import { type ArtManifest, POSTER } from './schema.ts';
import { drawScrim } from './scrim.ts';
import { drawTrueTag } from './true-tag.ts';

const png = new Uint8Array([1, 2, 3]);
const request = (liveCode: ArtRender['liveCode']): ArtRender => ({
  art: { layers: [{ fallback: { kind: 'initials' } }] } as unknown as ArtManifest,
  colors: { background: [0, 0, 0], foreground: [255, 255, 255], label: [255, 255, 255] },
  name: 'A B',
  base: { 2: png, 3: png },
  photo: null,
  liveCode,
});
const lockup = { placement: DEFAULT_LIVE_CODE_PLACEMENT, ink: [255, 255, 255] as const };
const tag = { ink: [255, 255, 255] as const, plate: [0, 0, 0] as const };

describe('art keys with the TrueTag', () => {
  // Pinned from origin/main before the TrueTag: a key without the mark must not move.
  it('stay as they were without the mark', async () => {
    expect(await artKey(request(null))).toBe('8ae91308e659b180da56d4814b3a02424fff1c5f');
    expect(await artKey({ ...request(null), trueTag: null })).toBe(
      '8ae91308e659b180da56d4814b3a02424fff1c5f',
    );
    expect(await artKey(request({ ...lockup, ink: [255, 255, 255] }))).toBe(
      '56a966f532da1745ef30ef9695dc60007ec13a44',
    );
  });

  it('change with the mark and its ink', async () => {
    const plain = await artKey(request(null));
    const marked = await artKey({ ...request(null), trueTag: { ...tag, ink: [255, 255, 255] } });
    expect(marked).not.toBe(plain);
    expect(await artKey({ ...request(null), trueTag: { ...tag, ink: [0, 0, 0] } })).not.toBe(
      marked,
    );
  });
});

describe('the scrim under a left TrueTag', () => {
  const img = () => ({ width: 358, height: 448, data: new Uint8Array(358 * 448 * 4).fill(255) });
  it('is unchanged by default and evens the header band when asked', () => {
    const a = img();
    const b = img();
    const even = img();
    drawScrim(a, 1, [0, 0, 0]);
    drawScrim(b, 1, [0, 0, 0], {});
    drawScrim(even, 1, [0, 0, 0], { evenHead: true });
    expect(b.data).toEqual(a.data);
    const at = (m: { data: Uint8Array }, x: number, y: number) =>
      m.data[(y * 358 + x) * 4] as number;
    expect(at(even, 20, 70)).toBeLessThan(at(a, 20, 70));
    expect(at(even, 340, 70)).toBe(at(a, 340, 70));
    expect(at(even, 20, 400)).toBe(at(a, 20, 400));
  });
});

describe('renderArt with the TrueTag', () => {
  const dir = resolve(import.meta.dirname, '../../../templates/starter-id-card');
  const read = (name: string) => new Uint8Array(readFileSync(join(dir, name)));
  const manifest = (
    JSON.parse(readFileSync(join(dir, 'wallet.template.json'), 'utf8')) as { art: ArtManifest }
  ).art;
  const photo = new Uint8Array(
    readFileSync(resolve(import.meta.dirname, '__fixtures__/photo-270.png')),
  );
  const colors: ArtRender['colors'] = {
    background: [20, 20, 22],
    foreground: [255, 255, 255],
    label: [255, 255, 255],
  };
  const base = (bytes: Uint8Array | null): ArtRender => ({
    art: manifest,
    colors,
    name: 'Maya Chen',
    base: { 2: read('artwork@2x.png'), 3: read('artwork@3x.png') },
    photo: bytes,
    liveCode: null,
  });
  const composed = (req: ArtRender, evenHead: boolean, pic: Rgba | null): Rgba =>
    composeArtwork({
      base: decodePng(req.base[2], 1_500_000),
      photo: pic,
      focus: null,
      layer: manifest.layers[0] as ArtManifest['layers'][number],
      scrim: manifest.scrim !== 'none',
      colors: req.colors,
      initials: initialsOf(req.name),
      evenHead,
    });
  const smallest = (img: Rgba) => encodePalettePng(quantize(img, 0)).length;
  const leftLockup = { placement: DEFAULT_LIVE_CODE_PLACEMENT, ink: [255, 255, 255] as const };

  it('draws the mark in its box only, with the scrim as before for a right-hand mark', () => {
    const req = { ...base(null), trueTag: tag };
    const box = posterTrueTagBox(null);
    expect(box.x).toBeGreaterThan(POSTER.w / 2);
    const plain = composed(req, false, null);
    const marked = composed(req, false, null);
    drawTrueTag(marked, 2, box, tag.ink);
    let changed = 0;
    const pad = 8;
    for (let y = 0; y < plain.height; y++)
      for (let x = 0; x < plain.width; x++) {
        const i = (y * plain.width + x) * 4;
        const same = [0, 1, 2, 3].every((k) => plain.data[i + k] === marked.data[i + k]);
        if (same) continue;
        changed++;
        expect(x).toBeGreaterThanOrEqual(box.x * 2 - pad);
        expect(x).toBeLessThanOrEqual((box.x + box.w) * 2 + pad);
        expect(y).toBeGreaterThanOrEqual(box.y * 2 - pad);
        expect(y).toBeLessThanOrEqual((box.y + box.h) * 2 + pad);
      }
    expect(changed).toBeGreaterThan(0);
    expect(renderArt(req, 2, null)).toEqual(encodeArt(marked, artByteLimit(req)));
    expect(renderArt(req, 2, null)).not.toEqual(renderArt(base(null), 2, null));
  });

  it('evens the header band only when the mark sits on the left', () => {
    const req = { ...base(null), liveCode: leftLockup, trueTag: tag };
    const box = posterTrueTagBox(leftLockup);
    expect(box.x).toBeLessThan(POSTER.w / 2);
    const img = composed(req, true, null);
    drawLiveCodeLockup(img, leftLockup);
    drawTrueTag(img, 2, box, tag.ink);
    expect(renderArt(req, 2, null)).toEqual(encodeArt(img, artByteLimit(req)));
    const uneven = composed(req, false, null);
    drawLiveCodeLockup(uneven, leftLockup);
    drawTrueTag(uneven, 2, box, tag.ink);
    expect(renderArt(req, 2, null)).not.toEqual(encodeArt(uneven, artByteLimit(req)));
  });

  // The photo's bytes only set the limit. The art is drawn without it: over a photo the white mark
  // flattens detail and encodes smaller than the plain art, so only a flat base can break the budget.
  it('drops the mark once, never the art, when only it breaks the budget', () => {
    const plain = composed(base(photo), false, null);
    const marked = composed(base(photo), false, null);
    drawTrueTag(marked, 2, posterTrueTagBox(null), tag.ink);
    const limit = smallest(plain);
    expect(smallest(marked)).toBeGreaterThan(limit);
    const bytes = new Uint8Array(ART_PHOTO_ALLOWANCE + ART_MAX_BYTES - limit);
    const req: ArtRender = { ...base(bytes), trueTag: tag };
    expect(artByteLimit(req)).toBe(limit);
    const drops: string[] = [];
    const png = renderArt(req, 2, null, (c) => drops.push(c));
    expect(drops).toEqual([TRUE_TAG_DROPPED]);
    expect(png).toEqual(renderArt({ ...req, trueTag: null }, 2, null));
  });

  it('tells the caller once when the lockup and the mark are dropped together', () => {
    const plain = composed({ ...base(photo), trueTag: tag, liveCode: leftLockup }, true, null);
    const limit = smallest(plain);
    const bytes = new Uint8Array(ART_PHOTO_ALLOWANCE + ART_MAX_BYTES - limit);
    const req: ArtRender = { ...base(bytes), liveCode: leftLockup, trueTag: tag };
    const drops: string[] = [];
    const png = renderArt(req, 2, null, (c) => drops.push(c));
    expect(drops).toEqual([LIVE_CODE_DROPPED]);
    expect(png).toEqual(encodeArt(plain, limit));
  });
});
