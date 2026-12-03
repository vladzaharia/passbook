import { describe, expect, it } from 'vitest';
import { checkDesign } from './check.ts';
import { layoutFaces, layoutScene } from './layout.ts';
import { cardWith, drawnInput } from './layout-drawn-fixtures.ts';
import type { Palette } from './palette.ts';
import { type PrintDesignInput, PrintDesignSchema, type PrintMotif } from './schema.ts';

const all = { l: 0, t: 0, r: 0, b: 0 };
const fill = (id: string, role: string, extra: object = {}) => ({
  id,
  type: 'fill',
  role,
  bleed: true,
  box: all,
  ...extra,
});
const idsOf = (design: ReturnType<typeof cardWith>, ink: 'colour' | 'mono') =>
  layoutFaces(drawnInput(design, { ink, faces: 'both' })).faces[0]?.slots.map(
    (s) => s.placed.slot.id,
  );

describe('slot ink', () => {
  const twins = cardWith([
    fill('only-colour', 'accent', { ink: 'colour' }),
    fill('only-mono', 'ink', { ink: 'mono' }),
    fill('both', 'fg'),
  ]);

  it('draws a slot only in its ink, and a slot without ink in both', () => {
    expect(idsOf(twins, 'colour')).toEqual(['bg', 'only-colour', 'both']);
    expect(idsOf(twins, 'mono')).toEqual(['bg', 'only-mono', 'both']);
  });

  it('lays out a slot of the other ink exactly as if it were absent', () => {
    const bare = cardWith([fill('both', 'fg')]);
    const only = cardWith([fill('both', 'fg'), fill('x', 'accent', { ink: 'mono' })]);
    const [a, b] = [bare, only].map((d) => layoutFaces(drawnInput(d, { faces: 'both' })));
    expect(layoutScene(drawnInput(only, { faces: 'both' }))).toEqual(
      layoutScene(drawnInput(bare, { faces: 'both' })),
    );
    expect(b?.fit).toEqual(a?.fit);
    expect(b?.undrawn).toEqual(a?.undrawn);
  });
});

describe('checkDesign and slot ink', () => {
  const code = {
    id: 'code',
    type: 'code',
    symbology: 'qr',
    ground: 'well',
    box: { r: 4, w: 34, b: 4, h: 34 },
  };
  const terms = {
    id: 'terms',
    type: 'text',
    bind: { role: 'terms' },
    font: 'regular',
    size: [8, 7],
    colour: 'ink',
    box: { l: 4, t: 4, r: 4, h: 10 },
  };
  const design = (front: object[]) =>
    PrintDesignSchema.parse({
      id: 'ink-check',
      name: 'Ink',
      fits: { kinds: ['admission'] },
      formats: {
        'card-landscape': {
          front: { slots: [fill('bg', 'paper'), ...front, code] },
          back: { slots: [terms] },
        },
      },
    } as PrintDesignInput);
  const refused = (slot: object) =>
    checkDesign(design([slot]))
      .filter((i) => i.code === 'PRINT_SLOT_INK')
      .map((i) => i.at);

  it('refuses ink on a code, a typed code and a text slot', () => {
    const typed = {
      id: 'typed',
      type: 'typed',
      lines: 2,
      size: 8,
      box: { l: 4, b: 4, w: 60, h: 10 },
    };
    const title = { ...terms, id: 'title' };
    expect(refused({ ...typed, ink: 'mono' })).toHaveLength(1);
    expect(refused({ ...title, ink: 'colour' })).toHaveLength(1);
    expect(refused({ ...typed })).toEqual([]);
    const coded = design([{ ...code, id: 'code2', ink: 'mono' }]);
    expect(checkDesign(coded).some((i) => i.code === 'PRINT_SLOT_INK')).toBe(true);
  });

  it('judges a mono-only motif under a code with the mono palette, a colour-only one with the colour palette', () => {
    // `paper` draws as the face's paper: dark in this org's colours, white in mono.
    const dark: Palette = {
      bg: '#404040',
      fg: '#ffffff',
      accent: '#ffffff',
      ink: '#000000',
      paper: '#404040',
    };
    const lines: PrintMotif = {
      id: 'faint',
      aliases: [],
      paths: [{ d: 'M0 50 H100', role: 'paper', fill: false, stroke: 2 }],
    };
    const field = (ink: 'colour' | 'mono', opacity = 0.12) => ({
      id: 'field',
      type: 'motif',
      motif: 'faint',
      ink,
      repeat: { gap: 3, angle: 0, opacity },
      box: all,
    });
    const run = (ink: 'colour' | 'mono', opacity?: number) =>
      checkDesign(design([field(ink, opacity)]), {
        motifs: new Set(['faint']),
        parts: new Map(),
        motifData: new Map([['faint', lines]]),
        palette: dark,
      }).filter((i) => i.code === 'PRINT_CODE_GROUND' && i.detail.startsWith('field'));
    expect(run('colour').map((i) => i.detail)).toEqual([expect.stringContaining('darker')]);
    expect(run('mono')).toEqual([]);
    // Control: the mono pass does judge it, so a heavy mono-only motif is refused.
    expect(run('mono', 0.5).map((i) => i.detail)).toEqual(
      expect.arrayContaining([expect.stringContaining('50 % ink')]),
    );
  });
});
