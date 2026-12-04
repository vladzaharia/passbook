import { describe, expect, it } from 'vitest';
import { sha1Hex } from '../sign/index.ts';
import type { Rgba } from '../stamps/png.ts';
import type { TemplateManifest } from '../types.ts';
import { type ArtColors, composeArtwork, parseColor } from './compose.ts';
import { initialsOf } from './glyphs.ts';
import { artIssues } from './issues.ts';
import { artManifestSchema, type PhotoLayer } from './schema.ts';

const colors: ArtColors = {
  background: [20, 20, 22],
  foreground: [255, 255, 255],
  label: [242, 103, 127],
};
const base: Rgba = { width: 716, height: 896, data: new Uint8Array(716 * 896 * 4).fill(30) };
for (let i = 3; i < base.data.length; i += 4) base.data[i] = 255;
/** A 40x50 gradient with a bright disc: enough tonal range to posterize. */
const photo: Rgba = { width: 40, height: 50, data: new Uint8Array(40 * 50 * 4) };
for (let y = 0; y < 50; y++)
  for (let x = 0; x < 40; x++) {
    const v = Math.hypot(x - 20, y - 20) < 12 ? 230 : 40 + y * 3;
    photo.data.set([v, v - 20, v - 40, 255], (y * 40 + x) * 4);
  }
const layer = (over: Partial<PhotoLayer>): PhotoLayer => ({
  kind: 'photo',
  box: { x: 119, y: 92, w: 120, h: 150 },
  mask: 'arch',
  treatment: 'duotone',
  fallback: { kind: 'initials', input: 'name' },
  ...over,
});
const hash = async (img: Rgba) => sha1Hex(img.data);

describe('composeArtwork', () => {
  const cases = [
    ['arch duotone', { mask: 'arch', treatment: 'duotone' }, 'photo'],
    ['rounded mono', { mask: 'rounded', treatment: 'mono', radius: 12 }, 'photo'],
    [
      'circle natural ring',
      { mask: 'circle', treatment: 'natural', ring: { ink: 'label', width: 2 } },
      'photo',
    ],
    ['initials fallback', { mask: 'arch', treatment: 'duotone' }, 'initials'],
    ['silhouette fallback', { mask: 'arch', treatment: 'duotone' }, 'silhouette'],
  ] as const;
  const pinned: Record<string, string> = {};
  it.each(cases)(
    '%s is deterministic and draws inside the frame only',
    async (name, over, kind) => {
      const input = {
        base,
        photo: kind === 'photo' ? photo : null,
        layer: layer(over as Partial<PhotoLayer>),
        scrim: true,
        colors,
        initials: kind === 'initials' ? 'MC' : '',
      };
      const a = composeArtwork(input);
      expect(await hash(a)).toBe(await hash(composeArtwork(input)));
      expect(await hash(a)).not.toBe(await hash(base));
      pinned[name] = await hash(a);
      expect(a.data[(500 * 716 + 20) * 4]).toBe(30); // far from scrim and frame: untouched
    },
  );
  it('pins the output', () => {
    expect(pinned).toMatchInlineSnapshot(`
      {
        "arch duotone": "c454841f95afbf99ff2fb63b58ea12fa483e793b",
        "circle natural ring": "fd1a1cb4c2472633e124253acd67be846c818514",
        "initials fallback": "b8ed6b08b568bbdaf280bcedf7a61aed5f9dc8df",
        "rounded mono": "f89b4f6945958d4cb1b2fcf1d5893338f7511cf2",
        "silhouette fallback": "b0312d22c47754617b985ee6666d59dca7fd2527",
      }
    `);
  });
  it('treatments and photos change the pixels', async () => {
    const make = (treatment: PhotoLayer['treatment'], p: Rgba | null) =>
      hash(
        composeArtwork({
          base,
          photo: p,
          layer: layer({ treatment }),
          scrim: true,
          colors,
          initials: 'MC',
        }),
      );
    expect(
      new Set([
        await make('duotone', photo),
        await make('mono', photo),
        await make('natural', photo),
        await make('duotone', null),
      ]).size,
    ).toBe(4);
  });
  it('a scrim keeps the footer band dark and none leaves the art alone', () => {
    const lit: Rgba = { ...base, data: new Uint8Array(base.data).fill(200) };
    const on = composeArtwork({
      base: lit,
      photo,
      layer: layer({}),
      scrim: true,
      colors,
      initials: '',
    });
    const off = composeArtwork({
      base: lit,
      photo,
      layer: layer({}),
      scrim: false,
      colors,
      initials: '',
    });
    const foot = (890 * 716 + 300) * 4;
    expect(on.data[foot] as number).toBeLessThan(80);
    expect(off.data[foot]).toBe(200);
  });
  it('reads colours and initials', () => {
    expect(parseColor('rgb(20, 20,22)')).toEqual([20, 20, 22]);
    expect(parseColor('#f2677f')).toEqual([242, 103, 127]);
    expect(parseColor('red')).toBeNull();
    expect([
      initialsOf('Maya Chen'),
      initialsOf('Zoë'),
      initialsOf('Ana María de la Cruz'),
      initialsOf('李雷'),
    ]).toEqual(['MC', 'Z', 'AC', '']);
  });
});

const manifest = (art: unknown): TemplateManifest =>
  ({
    inputs: { type: 'object', properties: { name: { type: 'string' } } },
    art,
  }) as unknown as TemplateManifest;
const good = { v: 1, layers: [layer({})] };
const poster = { posterGeneric: {} } as never;
describe('artIssues', () => {
  it('accepts a photo layer on a poster', () => {
    expect(artManifestSchema.safeParse(good).success).toBe(true);
    expect(artIssues(manifest(good), poster)).toEqual([]);
    expect(artIssues({ ...manifest(good), art: undefined })).toEqual([]);
  });
  it.each([
    ['an unknown key', { ...good, extra: 1 }, 'ART_BLOCK'],
    ['two layers', { v: 1, layers: [layer({}), layer({})] }, 'ART_BLOCK'],
    ['an unknown mask', { v: 1, layers: [layer({ mask: 'star' as never })] }, 'ART_BLOCK'],
    [
      'a box over the header',
      { v: 1, layers: [layer({ box: { x: 119, y: 20, w: 120, h: 150 } })] },
      'ART_BOX',
    ],
    [
      'a box into the footer',
      { v: 1, layers: [layer({ box: { x: 119, y: 200, w: 120, h: 150 } })] },
      'ART_BOX',
    ],
    [
      'a box past the size cap',
      { v: 1, layers: [layer({ box: { x: 20, y: 70, w: 200, h: 200 } })] },
      'ART_BOX',
    ],
    [
      'an unknown input',
      { v: 1, layers: [layer({ fallback: { kind: 'initials', input: 'nope' } })] },
      'ART_INPUT',
    ],
  ])('rejects %s', (_name, art, code) => {
    expect(artIssues(manifest(art), poster).map((i) => i.code)).toContain(code);
  });
  it('rejects a non-poster style', () => {
    expect(artIssues(manifest(good), { generic: {} } as never).map((i) => i.code)).toEqual([
      'ART_STYLE',
    ]);
  });
});
