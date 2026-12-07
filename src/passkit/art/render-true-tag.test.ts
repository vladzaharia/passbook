import { describe, expect, it } from 'vitest';
import { DEFAULT_LIVE_CODE_PLACEMENT } from './placement.ts';
import { type ArtRender, artKey } from './render.ts';
import type { ArtManifest } from './schema.ts';
import { drawScrim } from './scrim.ts';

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
