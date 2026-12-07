import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng, encodePng } from '../stamps/png.ts';
import type { LiveCodeArt } from './mark.ts';
import {
  type MarkedArtwork,
  markedArtworkKey,
  renderMarkedArtwork,
  renderMarkedThumbnail,
} from './marks.ts';
import { DEFAULT_LIVE_CODE_PLACEMENT } from './placement.ts';

const dir = resolve(import.meta.dirname, '../../../templates/starter-id-card');
const read = (name: string) => new Uint8Array(readFileSync(join(dir, name)));
const base = { 2: read('artwork@2x.png'), 3: read('artwork@3x.png') };
const lockup: LiveCodeArt = { placement: DEFAULT_LIVE_CODE_PLACEMENT, ink: [255, 255, 255] };
const req: MarkedArtwork = {
  base,
  liveCode: lockup,
  trueTag: { ink: [255, 255, 255], plate: [20, 20, 22] },
};

describe('marked artwork', () => {
  it('renders the same bytes twice, and differs from the base', () => {
    const a = renderMarkedArtwork(req, 2);
    expect(renderMarkedArtwork(req, 2)).toEqual(a);
    expect(decodePng(a, 1_500_000).data).not.toEqual(decodePng(base[2], 1_500_000).data);
  });

  it('keys on the lockup and the paint', async () => {
    const key = await markedArtworkKey(req);
    expect(await markedArtworkKey({ ...req })).toBe(key);
    expect(await markedArtworkKey({ ...req, liveCode: null })).not.toBe(key);
    expect(
      await markedArtworkKey({ ...req, trueTag: { ...req.trueTag, ink: [0, 0, 0] } }),
    ).not.toBe(key);
  });

  it('badges a thumbnail the same way twice', () => {
    const w = 90 * 2;
    const img = { width: w, height: w, data: new Uint8Array(w * w * 4).fill(200) };
    const png = encodePng(img);
    const marks = { liveCodeInk: lockup.ink, trueTag: req.trueTag };
    const a = renderMarkedThumbnail(png, 2, marks);
    expect(renderMarkedThumbnail(png, 2, marks)).toEqual(a);
    expect(renderMarkedThumbnail(png, 2, { trueTag: req.trueTag })).not.toEqual(a);
  });
});
