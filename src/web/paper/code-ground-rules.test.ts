// The ground rule: one rule for the check, the save path and the draw, and its limits (review 6E1).
import { describe, expect, it } from 'vitest';
import { GROUND_NONE_PROVEN, groundProblems } from '../../passkit/print/ground-rule.ts';
import { issues, type Setup, sceneOf, WORST_CODE } from './code-ground-fixtures.ts';

const well: Setup = {
  size: 'half',
  format: 'half',
  dots: 15,
  line: 0.1,
  opacity: 0.1,
  ground: 'well',
};
const none: Setup = { ...well, ground: 'none' };
const facts = {
  ground: 'well' as const,
  symbology: 'qr',
  dotsPerModule: 15,
  fills: [{ id: 'base', plain: true, holds: true, covers: true, stroked: false }],
  motifs: [],
  others: [],
};
const motif = (over: object) => ({
  id: 'field',
  repeat: true,
  measurable: true,
  keep: 0.1,
  lineMm: 0.2,
  filled: false,
  coverage: 0.1,
  ...over,
});

describe('the limits, in one place', () => {
  it('refuses a tint over 0.12', () => {
    expect(groundProblems({ ...facts, motifs: [motif({ keep: 0.12 })] })).toEqual([]);
    expect(groundProblems({ ...facts, motifs: [motif({ keep: 0.13 })] })).toHaveLength(1);
  });
  it('refuses a line over 0.15 of a module, in whole dots', () => {
    // 15 dots per module: two dots (0.133) pass, three (0.2) do not.
    const mm = (dots: number) => dots * (25.4 / 300);
    expect(groundProblems({ ...facts, motifs: [motif({ lineMm: mm(2) })] })).toEqual([]);
    expect(groundProblems({ ...facts, motifs: [motif({ lineMm: mm(3) })] })).toHaveLength(1);
  });
  it('refuses ink coverage over 0.15', () => {
    expect(groundProblems({ ...facts, motifs: [motif({ coverage: 0.151 })] })).toHaveLength(1);
    expect(groundProblems({ ...facts, motifs: [motif({ coverage: 0.15 })] })).toEqual([]);
  });
  it('lets none through only from 14 dots a module', () => {
    const f = { ...facts, ground: 'none' as const };
    expect(groundProblems({ ...f, dotsPerModule: 13 })).toHaveLength(1);
    expect(groundProblems({ ...f, dotsPerModule: 14 })).toEqual([]);
  });
  it('refuses any 1D symbology', () => {
    expect(groundProblems({ ...facts, symbology: 'code128' })).toHaveLength(1);
    expect(groundProblems({ ...facts, symbology: 'code39' })).toHaveLength(1);
  });
});

describe('the check calls the shared rule', () => {
  it('flags a coverage over the cap through checkDesign', () => {
    // Twelve lines at 6 mm pitch cover well over 15 % of the field.
    expect(issues({ ...well, lines: 12 }).length).toBeGreaterThan(0);
    expect(issues({ ...well, lines: 1 })).toEqual([]);
  });
  it('flags a tint over 0.12 through checkDesign', () => {
    expect(issues({ ...well, opacity: 0.13 }).length).toBeGreaterThan(0);
  });
  it('raises for a registered design that uses none, and only then', () => {
    expect(GROUND_NONE_PROVEN).toBe(false);
    expect(issues(none, true).length).toBeGreaterThan(0);
    expect(issues(none, false)).toEqual([]);
    expect(issues(well, true)).toEqual([]);
  });
});

describe('the draw', () => {
  it('falls back to the plate on a custom paper colour that is dark, and says why', () => {
    const dark = { ...well, paper: '#223344' };
    const scene = sceneOf(dark, 'colour', WORST_CODE);
    const code = scene.pages[0]?.items.find((i) => i.type === 'code');
    expect(code).not.toHaveProperty('clear');
    expect(scene.groundFallback?.[0]?.slot).toBe('code');
    expect(scene.groundFallback?.[0]?.reasons.join(' ')).toMatch(/L\*/);
  });
  it('puts the paper line at L* 95: a pale grey falls back, a paler one keeps the ground', () => {
    const at = (paper: string) => sceneOf({ ...well, paper }, 'colour', WORST_CODE);
    expect(at('#eeeeee').groundFallback?.[0]?.reasons.join(' ')).toMatch(/L\*/);
    const kept = at('#f3f3f3');
    expect(kept.groundFallback).toBeUndefined();
    expect(kept.pages[0]?.items.find((i) => i.type === 'code')).toHaveProperty('clear');
  });
  it('falls back to the plate on a none, which is not proven on paper', () => {
    const scene = sceneOf(none, 'colour', WORST_CODE);
    expect(scene.groundFallback?.[0]?.reasons.join(' ')).toMatch(/not proven/);
    expect(scene.pages[0]?.items.find((i) => i.type === 'code')).not.toHaveProperty('clear');
  });
  it('keeps the cover when the org tries to hide it: decor slots are not editable', () => {
    const scene = sceneOf({ ...well, hide: ['base'] }, 'colour', WORST_CODE);
    expect(scene.groundFallback).toBeUndefined();
  });
  it('falls back to the plate when the design has no cover', () => {
    const scene = sceneOf({ ...well, omitCover: true }, 'colour', WORST_CODE);
    expect(scene.groundFallback?.length).toBe(1);
  });
  it('always draws Code 128 on the plate', () => {
    const scene = sceneOf({ ...none, symbology: 'code128' }, 'colour', WORST_CODE);
    expect(scene.groundFallback?.[0]?.reasons.join(' ')).toMatch(/code128/);
  });
});
