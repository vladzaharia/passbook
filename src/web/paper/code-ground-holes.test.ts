// The holes the second review found in the ground rule: what counts as the code's cover, the
// sum of everything under the tile, filled shapes, the schema, and the save-time colour check.
import { describe, expect, it } from 'vitest';
import { inset } from '../../passkit/print/box.ts';
import { fillFact, groundProblems } from '../../passkit/print/ground-rule.ts';
import { PrintDesignSchema } from '../../passkit/print/schema.ts';
import { paperManifestIssues } from '../../passkit/template/paper-static.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '../../passkit/template/paper-fixtures.ts';
import { build, issues, type Setup, sceneOf, WORST_CODE } from './code-ground-fixtures.ts';

const well: Setup = {
  size: 'half',
  format: 'half',
  dots: 15,
  line: 0.1,
  opacity: 0.1,
  ground: 'well',
};
const tile = { x: 5, y: 5, w: 50, h: 50 };
const held = inset(tile, -0.4);
const fill = (over: object) =>
  ({ id: 'f', type: 'fill', role: 'paper', box: {}, ...over }) as never;
const fact = (rect: object, over: object) => fillFact(fill(over), rect as never, tile, held);
const facts = {
  ground: 'well' as const,
  symbology: 'qr',
  dotsPerModule: 15,
  fills: [{ id: 'base', plain: true, holds: true, covers: true, stroked: false }],
  motifs: [] as object[],
  others: [],
};
const motif = (over: object) => ({
  id: 'field',
  repeat: true,
  measurable: true,
  keep: 0.1,
  lineMm: 0.1,
  filled: false,
  coverage: 0.1,
  ...over,
});
const fell = (s: Setup) => sceneOf(s, 'colour', WORST_CODE).groundFallback?.[0]?.reasons.join(' ');

describe('a fill is the cover only inside its corners and its stroke', () => {
  const big = { x: 0, y: 0, w: 60, h: 60 };
  it('judges a rounded corner', () => {
    expect(fact(big, {}).covers).toBe(true);
    expect(fact(big, { radius: 5 }).covers).toBe(true);
    expect(fact(big, { radius: 30 }).covers).toBe(false);
    expect(fact(big, { radius: 30 }).holds).toBe(false);
  });
  it('takes the stroke off the inner area, and refuses it inside the tile', () => {
    expect(fact(big, { stroke: { width: 3, role: 'ink' } }).covers).toBe(true);
    const edge = { x: 4, y: 4, w: 52, h: 52 };
    const f = fact(edge, { stroke: { width: 3, role: 'ink' } });
    expect(f.covers).toBe(false);
    expect(groundProblems({ ...facts, fills: [f] } as never).join(' ')).toMatch(/stroke/);
  });
  it('checks the face colour under a rounded cover (design and draw)', () => {
    const round = { margin: 1, radius: 30 };
    expect(issues({ ...well, cover: { margin: 1 } })).toEqual([]);
    expect(issues({ ...well, cover: round }).length).toBeGreaterThan(0);
    expect(fell({ ...well, cover: { margin: 1 } })).toBeUndefined();
    expect(fell({ ...well, cover: round })).toMatch(/the face under the code is darker/);
  });
  it('raises the face colour alone when the cover holds but does not reach the tile', () => {
    const roundFill = { id: 'f', plain: true, holds: true, covers: false, stroked: false };
    const out = groundProblems({
      ...facts,
      ground: 'none',
      fills: [roundFill],
      faceL: 20,
    } as never);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/the face under the code is darker/);
  });
  it('refuses a stroke that reaches the tile (design and draw)', () => {
    const stroke = { width: 2, role: 'ink' as const };
    expect(issues({ ...well, cover: { margin: 1, stroke } }).length).toBeGreaterThan(0);
    expect(fell({ ...well, cover: { margin: 1, stroke } })).toMatch(/stroke/);
    expect(issues({ ...well, cover: { margin: 3, stroke } })).toEqual([]);
  });
});

describe('the limits hold for the whole stack', () => {
  it('sums the coverage of every pattern under the tile', () => {
    const one = groundProblems({ ...facts, motifs: [motif({ coverage: 0.1 })] } as never);
    const two = groundProblems({
      ...facts,
      motifs: [motif({ coverage: 0.1 }), motif({ coverage: 0.1 })],
    } as never);
    expect(one).toEqual([]);
    expect(two.join(' ')).toMatch(/together/);
  });
  it('flags two patterns each under the cap, through checkDesign and the draw', () => {
    expect(issues({ ...well, lines: 6 })).toEqual([]);
    expect(issues({ ...well, lines: 6, second: true }).length).toBeGreaterThan(0);
    expect(fell({ ...well, lines: 6 })).toBeUndefined();
    expect(fell({ ...well, lines: 6, second: true })).toMatch(/together/);
  });
});

describe('filled shapes', () => {
  it('are refused under a code, at the check and at the draw', () => {
    expect(
      groundProblems({ ...facts, motifs: [motif({ filled: true })] } as never).join(' '),
    ).toMatch(/filled/);
    expect(issues({ ...well, filled: true }).length).toBeGreaterThan(0);
    expect(fell({ ...well, filled: true })).toMatch(/filled/);
  });
});

describe('the schema and the save path', () => {
  it('refuses a 1D symbology with a well or none, and allows a plate', () => {
    const bad = (ground: Setup['ground']) => () => {
      const { design } = build({ ...well, ground: 'plate' });
      const f = JSON.parse(JSON.stringify(design));
      f.formats.half.front.slots.find((x: { id: string }) => x.id === 'code').symbology = 'code128';
      f.formats.half.front.slots.find((x: { id: string }) => x.id === 'code').ground = ground;
      return PrintDesignSchema.parse(f);
    };
    expect(bad('well')).toThrow(/QR only/);
    expect(bad('none')).toThrow(/QR only/);
    expect(bad('plate')).not.toThrow();
  });
  it('flags Code 128 with a ground through checkDesign, by name', () => {
    const got = issues({ ...well, symbology: 'code128' });
    expect(got.some((i) => i.code === 'PRINT_CODE_GROUND' && /code128/.test(i.detail))).toBe(true);
  });
  it('judges the org colours at save: a dark face with no cover under the code', () => {
    const design = build({ ...well, ground: 'none', omitCover: true }).design;
    const run = (palette: string) =>
      paperManifestIssues(
        {
          ...EVENT_MANIFEST,
          paper: { schema: 1, size: 'half', barcode: 'qr', design: design.id, palette },
        } as never,
        { designs: [design], passJson: EVENT_PASS },
      ).filter((i) => i.code === 'PAPER_GROUND' && JSON.stringify(i).includes('face under'));
    expect(run('pass').length).toBeGreaterThan(0);
    const light = { bg: '#fafaf5', fg: '#000000', accent: '#444444' };
    expect(run(light as never)).toEqual([]);
  });
});
