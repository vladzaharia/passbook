import { describe, expect, it } from 'vitest';
import { checkDesign, type DesignContext, type PrintIssue } from './check.ts';
import { layoutScene } from './layout.ts';
import { drawnInput } from './layout-drawn-fixtures.ts';
import {
  type PrintDesignInput,
  PrintDesignSchema,
  type PrintMotif,
  PrintPartSchema,
} from './schema.ts';

const all = { l: 0, t: 0, r: 0, b: 0 };
const fill = (id: string, extra: object = {}) => ({
  id,
  type: 'fill',
  role: 'paper',
  bleed: true,
  box: all,
  ...extra,
});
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
const faint = (d: string): PrintMotif => ({
  id: 'faint',
  aliases: [],
  paths: [{ d, role: 'ink', fill: false, stroke: 2 }],
});
const ruling = faint('M-100 50 H200');
const field = (extra: object = {}) => ({
  id: 'field',
  type: 'motif',
  motif: 'faint',
  repeat: { gap: 3, angle: 0, opacity: 1 },
  box: all,
  ...extra,
});
const design = (front: object[], parts: object[] = []) =>
  PrintDesignSchema.parse({
    id: 'ink-check',
    name: 'Ink',
    fits: { kinds: ['admission'] },
    formats: {
      'card-landscape': {
        front: { slots: [fill('bg'), ...front, code], ...(parts.length ? { parts } : {}) },
        back: { slots: [terms] },
      },
    },
  } as PrintDesignInput);
const ctxOf = (motif: PrintMotif, parts: object[] = []): DesignContext => ({
  motifs: new Set([motif.id]),
  parts: new Map(parts.map((p) => [(p as { id: string }).id, PrintPartSchema.parse(p)])),
  motifData: new Map([[motif.id, motif]]),
});
const codes = (issues: PrintIssue[], c: string) => issues.filter((i) => i.code === c);

describe('checkDesign: ink on a part slot', () => {
  const part = (slot: object) => ({ id: 'p', slots: [slot] });
  const use = [{ part: 'p', box: all }];

  it('refuses a text slot of a part that draws in one ink only', () => {
    const p = part({ ...terms, id: 'ptext', ink: 'mono' });
    const issues = checkDesign(design([], use), ctxOf(ruling, [p]));
    expect(codes(issues, 'PRINT_SLOT_INK').map((i) => i.at)).toEqual([
      'ink-check/card-landscape/cr80/front/ptext',
    ]);
  });

  it('judges a mono-only motif of a part per ink, and names the ink', () => {
    const p = part(field({ ink: 'mono', opacity: 0.5 }));
    const issues = checkDesign(design([], use), ctxOf(ruling, [p]));
    const ground = codes(issues, 'PRINT_CODE_GROUND').filter((i) => i.detail.startsWith('field'));
    expect(ground.length).toBeGreaterThan(0);
    expect(ground.every((i) => i.detail.endsWith('(mono)'))).toBe(true);
  });
});

describe('checkDesign: the per-ink passes', () => {
  it('reports an issue both inks raise once, with no ink named', () => {
    // A 50 % ruling under a well fails in both inks; one slot draws in mono only so both passes run.
    const issues = checkDesign(
      design([field({ opacity: 0.5 }), field({ id: 'm', ink: 'mono', opacity: 0.01 })]),
      ctxOf(ruling),
    );
    const own = codes(issues, 'PRINT_CODE_GROUND').filter((i) => i.detail.startsWith('field'));
    const heavy = own.filter((i) => i.detail.includes('50 % ink'));
    expect(heavy).toHaveLength(1);
    expect(heavy[0]?.detail).not.toMatch(/\((colour|mono)\)$/);
  });

  it('judges a mono-only motif with the mono palette: a heavy one is refused, in mono', () => {
    const issues = checkDesign(design([field({ ink: 'mono', opacity: 0.5 })]), ctxOf(ruling));
    const own = codes(issues, 'PRINT_CODE_GROUND').filter((i) => i.detail.startsWith('field'));
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((i) => i.detail.endsWith('(mono)'))).toBe(true);
    expect(own.some((i) => i.detail.includes('50 % ink'))).toBe(true);
  });

  it('a colour-only cover leaves the mono code with no cover: refused, and drawn on the plate', () => {
    const colourCover = PrintDesignSchema.parse({
      id: 'ink-cover',
      name: 'Ink',
      fits: { kinds: ['admission'] },
      formats: {
        'card-landscape': {
          front: { slots: [fill('bg', { ink: 'colour' }), field({ ink: 'mono' }), code] },
          back: { slots: [terms] },
        },
      },
    } as PrintDesignInput);
    const issues = checkDesign(colourCover, ctxOf(ruling));
    expect(
      codes(issues, 'PRINT_CODE_GROUND').filter((i) => /paper fill.*\(mono\)$/.test(i.detail)),
    ).toHaveLength(1);
    const drawn = (ink: 'colour' | 'mono') =>
      layoutScene(
        drawnInput(colourCover, { ink, faces: 'front', motifs: new Map([['faint', ruling]]) }),
      );
    expect(drawn('mono').groundFallback?.map((g) => g.slot)).toEqual(['code']);
    expect(drawn('colour').groundFallback ?? []).toEqual([]);
  });
});

describe('checkDesign: clear', () => {
  const refused = (motif: PrintMotif, extra: object) =>
    codes(
      checkDesign(design([field({ clear: 'text', ...extra })]), ctxOf(motif)),
      'PRINT_MOTIF_CLEAR',
    );

  it('accepts a repeated full-width ruling', () => {
    expect(refused(ruling, {})).toEqual([]);
  });

  it('refuses clear on a dash, a curve, a filled path or a motif that does not repeat', () => {
    expect(refused(faint('M10 50 H60'), {})).toHaveLength(1);
    expect(refused(faint('M-100 50 C0 0 50 100 200 50'), {})).toHaveLength(1);
    expect(
      refused({ ...ruling, paths: [{ d: 'M-100 50 H200', role: 'ink', fill: true }] }, {}),
    ).toHaveLength(1);
    expect(refused(ruling, { repeat: undefined })).toHaveLength(1);
  });
});
