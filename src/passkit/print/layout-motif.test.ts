import { describe, expect, it } from 'vitest';
import { layoutScene } from './layout.ts';
import { cardWith, drawnInput, MOTIFS } from './layout-drawn-fixtures.ts';
import { mix } from './layout-motif.ts';
import type { SceneItem, ScenePath } from './scene.ts';

const motif = (extra: object, size = { l: 4, t: 4, w: 30, h: 30 }) =>
  cardWith([{ id: 'm', type: 'motif', motif: 'site-plan', box: size, ...extra }]);

const flat = (items: SceneItem[]): SceneItem[] =>
  items.flatMap((i) => ('items' in i ? [i, ...flat(i.items as SceneItem[])] : [i]));
const paths = (design: ReturnType<typeof cardWith>, over = {}) =>
  flat(layoutScene(drawnInput(design, over)).pages[0]?.items ?? []).filter(
    (i): i is ScenePath => i.type === 'path',
  );

describe('motif', () => {
  it('draws every path in the 100 frame scaled to the box', () => {
    const p = paths(motif({}));
    expect(p).toHaveLength(MOTIFS.get('site-plan')?.paths.length ?? -1);
    expect(p[0]?.w).toBeCloseTo(30);
    expect(p[0]?.fill ?? p[0]?.stroke).toBeDefined();
  });

  it('highlights the path whose id ends in the bound value, muting the rest', () => {
    const design = motif({ highlight: { field: 'zone' } });
    const base = drawnInput(design);
    const lit = paths(design, { content: { ...base.content, fields: { zone: 'C' } } });
    const plain = paths(design, { content: { ...base.content, fields: { zone: 'Q' } } });
    const fills = (ps: ScenePath[]) => ps.map((x) => x.fill);
    expect(fills(lit)).not.toEqual(fills(plain));
    expect(new Set(fills(lit)).size).toBeGreaterThan(new Set(fills(plain)).size - 1);
  });

  it('rotates in a group at the box centre', () => {
    const items = layoutScene(drawnInput(motif({ rotate: 45 }))).pages[0]?.items ?? [];
    const g = items.find((i) => i.type === 'group');
    expect(g).toMatchObject({ rotate: 45, x: 19, y: 19 });
  });

  it('repeats as rotated rows clipped to the box', () => {
    const design = motif({ repeat: { gap: 8, angle: 30, opacity: 0.5 } });
    const items = layoutScene(drawnInput(design)).pages[0]?.items ?? [];
    const clip = items.find((i) => i.type === 'clip');
    expect(clip).toBeDefined();
    const rows = flat([clip as SceneItem]).filter((i) => i.type === 'group');
    expect(rows.length).toBeGreaterThan(2);
    expect(rows[0]).toMatchObject({ rotate: 30, repeat: { dy: 0 } });
  });

  it('is omitted in mono unless it asks for strokes', () => {
    const mono = { mode: 'mono' as const };
    const none = paths(motif({}), mono);
    const some = paths(motif({ mono: 'stroke' }), mono);
    expect(none).toHaveLength(0);
    expect(some.length).toBeGreaterThan(0);
    expect(some.every((p) => p.fill === undefined && p.stroke?.role === '#000000')).toBe(true);
  });

  it('draws nothing for an unknown motif', () => {
    const design = motif({ motif: 'nope' });
    expect(paths(design, { motifs: new Map() })).toHaveLength(0);
  });
});

describe('mix', () => {
  it('blends towards the backdrop', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mix('#102030', '#ffffff', 1)).toBe('#102030');
  });
});
