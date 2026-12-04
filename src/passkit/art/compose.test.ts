import { describe, expect, it } from 'vitest';
import { sha1Hex } from '../sign/index.ts';
import type { Rgba } from '../stamps/png.ts';
import type { TemplateManifest } from '../types.ts';
import { busyPhoto } from './__fixtures__/busy-photo.ts';
import { type ArtColors, composeArtwork, parseColor } from './compose.ts';
import { initialsOf } from './glyphs.ts';
import { artIssues } from './issues.ts';
import {
  artManifestSchema,
  type Focus,
  focusSchema,
  type PhotoLayer,
  POSTER,
  POSTER_ZONES,
} from './schema.ts';

const colors: ArtColors = {
  background: [20, 20, 22],
  foreground: [255, 255, 255],
  label: [242, 103, 127],
};
/** Dark art ruled with a light line every 16 px, like the ID card's guilloche, so the goldens see lines. */
const LINE = 120;
const base: Rgba = { width: 716, height: 896, data: new Uint8Array(716 * 896 * 4).fill(30) };
for (let i = 0; i < 716 * 896; i++) {
  if (Math.floor(i / 716) % 16 < 2) base.data.fill(LINE, i * 4, i * 4 + 3);
  base.data[i * 4 + 3] = 255;
}
/** A 40x50 gradient with a bright disc: a small photo with real tonal range. */
const photo: Rgba = { width: 40, height: 50, data: new Uint8Array(40 * 50 * 4) };
for (let y = 0; y < 50; y++)
  for (let x = 0; x < 40; x++) {
    const v = Math.hypot(x - 20, y - 20) < 12 ? 230 : 40 + y * 3;
    photo.data.set([v, v - 20, v - 40, 255], (y * 40 + x) * 4);
  }
const layer = (over: Partial<PhotoLayer>): PhotoLayer => ({
  kind: 'photo',
  box: { x: 0, y: 0, w: 358, h: 304 },
  mask: { kind: 'ellipse', fade: { bottom: 96 } },
  anchor: { x: 0.5, y: 0.12 },
  detail: { order: 'over', opacity: 0.45 },
  treatment: 'natural',
  fallback: { kind: 'initials', input: 'name' },
  ...over,
});
const hash = async (img: Rgba) => sha1Hex(img.data);

describe('composeArtwork', () => {
  const cases = [
    ['ellipse natural', {}, 'photo'],
    [
      'rect tint',
      { mask: { kind: 'rect', fade: { bottom: 60, left: 40 } }, treatment: 'tint' },
      'photo',
    ],
    ['warm under', { treatment: 'warm', detail: { order: 'under', opacity: 0.5 } }, 'photo'],
    ['initials fallback', {}, 'initials'],
    ['silhouette fallback', {}, 'silhouette'],
  ] as const;
  const pinned: Record<string, string> = {};
  it.each(cases)(
    '%s is deterministic and leaves the lower poster alone',
    async (name, over, kind) => {
      const input = {
        base,
        photo: kind === 'photo' ? photo : null,
        layer: layer(over as Partial<PhotoLayer>),
        scrim: false,
        colors,
        initials: kind === 'initials' ? 'MC' : '',
      };
      const a = composeArtwork(input);
      expect(await hash(a)).toBe(await hash(composeArtwork(input)));
      expect(await hash(a)).not.toBe(await hash(base));
      pinned[name] = await hash(a);
      expect(a.data[(700 * 716 + 20) * 4]).toBe(30);
      expect(a.data[(704 * 716 + 20) * 4]).toBe(LINE);
    },
  );
  it('pins the output', () => {
    expect(pinned).toMatchInlineSnapshot(`
      {
        "ellipse natural": "549638435911955ace170cfd38c748fa053fe86e",
        "initials fallback": "8f16583efdba85ed4f58b6326d679678ccbac5df",
        "rect tint": "15619e97add60080b570dc2a9084fe7258b90207",
        "silhouette fallback": "2aa8cc40e31d0ccc1188ec0207efe6d3a8835710",
        "warm under": "9a716555541af6179e53f6a5b8fb6494c397a366",
      }
    `);
  });
  it('redraws the line art over the fallback and hides it under a photo', () => {
    const lines = (p: Rgba | null) => {
      const out = composeArtwork({
        base,
        photo: p,
        layer: layer({ mask: { kind: 'rect', fade: { bottom: 96 } } }),
        scrim: false,
        colors,
        initials: '',
      });
      // A ruled row against the plain row beside it, inside the layer above the fade.
      const at = (y: number) => out.data[(y * 716 + 60) * 4] as number;
      return Math.abs(at(160) - at(168));
    };
    expect(lines(null)).toBeGreaterThan(20);
    expect(lines(photo)).toBeLessThan(lines(null) / 2);
  });
  it('treatments, photos and a focus box change the pixels', async () => {
    const make = (
      treatment: PhotoLayer['treatment'],
      p: Rgba | null,
      focus = null as Focus | null,
    ) =>
      hash(
        composeArtwork({
          base,
          photo: p,
          focus,
          layer: layer({ treatment }),
          scrim: true,
          colors,
          initials: 'MC',
        }),
      );
    expect(
      new Set([
        await make('natural', photo),
        await make('tint', photo),
        await make('warm', photo),
        await make('natural', photo, { x: 0.1, y: 0.05, w: 0.5, h: 0.4 }),
        await make('natural', null),
      ]).size,
    ).toBe(5);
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
  const lum = (c: readonly number[]) => {
    const f = (v: number) => {
      const x = v / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c[0] as number) + 0.7152 * f(c[1] as number) + 0.0722 * f(c[2] as number);
  };
  const palettes: [string, ArtColors][] = [
    ['dark', colors],
    ['light', { background: [241, 237, 229], foreground: [28, 28, 32], label: [178, 36, 80] }],
  ];
  it.each(palettes)('keeps text legible over a bright photo on %s colours', (_n, pal) => {
    const s = 716 / POSTER.w;
    const art: Rgba = { ...base, data: new Uint8Array(base.data) };
    for (let i = 0; i < art.data.length; i += 4) art.data.set([...pal.background, 255], i);
    const out = composeArtwork({
      base: art,
      photo: busyPhoto(true),
      layer: layer({}),
      scrim: true,
      colors: pal,
      initials: '',
    });
    const fg = lum(pal.foreground);
    for (const z of Object.values(POSTER_ZONES)) {
      let worst = Number.POSITIVE_INFINITY;
      for (let y = Math.floor(z.y * s); y < Math.min(896, Math.ceil((z.y + z.h) * s)); y += 3)
        for (let x = Math.floor(z.x * s); x < Math.min(716, Math.ceil((z.x + z.w) * s)); x += 3) {
          const at = (y * 716 + x) * 4;
          const l = lum([
            out.data[at] as number,
            out.data[at + 1] as number,
            out.data[at + 2] as number,
          ]);
          worst = Math.min(worst, (Math.max(fg, l) + 0.05) / (Math.min(fg, l) + 0.05));
        }
      expect(worst).toBeGreaterThanOrEqual(4.5);
    }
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
    [
      'an unknown mask',
      { v: 1, layers: [layer({ mask: { kind: 'star' } as never })] },
      'ART_BLOCK',
    ],
    [
      'a box off the poster',
      { v: 1, layers: [layer({ box: { x: 100, y: 0, w: 300, h: 304 } })] },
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

describe('focusSchema', () => {
  it('keeps the focus box inside the photo', () => {
    expect(focusSchema.safeParse({ x: 0.2, y: 0.1, w: 0.6, h: 0.5 }).success).toBe(true);
    expect(focusSchema.safeParse({ x: 0.6, y: 0.1, w: 0.6, h: 0.5 }).success).toBe(false);
    expect(focusSchema.safeParse({ x: 0.1, y: 0.7, w: 0.3, h: 0.5 }).success).toBe(false);
  });
});
