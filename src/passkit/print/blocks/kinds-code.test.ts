import { describe, expect, it } from 'vitest';
import { layoutScene } from '../layout.ts';
import { golden } from '../layout-data-fixtures.ts';
import { EXTRAS, inputFor } from '../layout-fixtures.ts';
import type { SceneCode, SceneItem } from '../scene.ts';
import { EMPTY, withBoxes } from './fit-fixtures.ts';
import { Block } from './schema.ts';

const flat = (items: SceneItem[]): SceneItem[] =>
  items.flatMap((i) => (i.type === 'group' || i.type === 'clip' ? [i, ...flat(i.items)] : [i]));
function draw(
  blocks: Block[],
  over: Parameters<typeof inputFor>[2] = {},
  size: 'cr80' | 'half' = 'cr80',
) {
  const scene = layoutScene(
    inputFor(EXTRAS, size, {
      blocks: { details: blocks, info: blocks },
      second: { draw: (_s, v) => ({ drawing: `qr:${v}`, modules: 29 }) },
      links: { orgSite: 'https://harbour.example/visit' },
      ...over,
    }),
  );
  const items = scene.pages.flatMap((p) => flat(p.items));
  const seconds = items.filter(
    (i): i is SceneCode<string> => i.type === 'code' && i.role === 'second',
  );
  return { scene, items, seconds };
}
const code = (o: object = {}) => Block.parse({ id: 'qr', kind: 'code', link: 'org-site', ...o });
const ok = (b: object) => Block.safeParse(b).success;

describe('code', () => {
  it('parses the org-site link, a field link, and refuses the rest', () => {
    expect(ok({ id: 'q', kind: 'code', link: 'org-site' })).toBe(true);
    expect(ok({ id: 'q', kind: 'code', link: 'org-site', size: 'm' })).toBe(true);
    expect(ok({ id: 'q', kind: 'code', link: { field: 'ticket' } })).toBe(true);
    expect(ok({ id: 'q', kind: 'code', link: 'claim' })).toBe(false);
    expect(ok({ id: 'q', kind: 'code', link: 'org-site', size: 'l' })).toBe(false);
    expect(ok({ id: 'q', kind: 'code' })).toBe(false);
  });
  it('draws a guarded org-site QR, solid ink, at or above the floor', () => {
    for (const size of ['cr80', 'half'] as const) {
      const { seconds } = draw([code()], {}, size);
      for (const c of seconds) {
        expect(c.drawing).toBe('qr:https://harbour.example/visit');
        expect(c.w).toBeGreaterThanOrEqual(size === 'cr80' ? 12 : 14);
      }
    }
  });
  it('never draws a field link', () => {
    expect(draw([code({ link: { field: 'ticket' } })]).seconds).toEqual([]);
  });
  it('draws nothing without an origin, or with an unusable one', () => {
    expect(draw([code()], { links: {} }).seconds).toEqual([]);
    expect(draw([code()], { links: { orgSite: 'http://x.example' } }).seconds).toEqual([]);
  });
  it('is the same in mono: modules stay pure ink', () => {
    const colour = draw([code()]).seconds.map((c) => c.drawing);
    expect(draw([code()], { ink: 'mono' }).seconds.map((c) => c.drawing)).toEqual(colour);
  });
  it('leaves the pass code tile where it was', () => {
    const doors = (s: ReturnType<typeof draw>) =>
      s.items.filter((i) => i.type === 'code' && i.role !== 'second');
    expect(JSON.stringify(doors(draw([code()])))).toBe(JSON.stringify(doors(draw([]))));
  });
  it('is dropped, and reported, when the face has no room', () => {
    const many = Array.from({ length: 8 }, (_, i) => code({ id: `q${i}` }));
    const { scene } = draw(many);
    expect((scene.fit ?? []).some((e) => e.event === 'dropped')).toBe(true);
  });
});

describe('a code stays inside its box', () => {
  it('snaps to the module grid without a module past the box, whatever the box offset', () => {
    let seen = 0;
    for (let k = 0; k < 24; k++) {
      const l = 4 + k * 0.0173;
      const t = 30 + k * 0.0291;
      const w = 18.9 + k * 0.0031;
      const design = withBoxes('page', 'front', {
        'r-details': [{ l, t, w, h: w }],
      });
      const tiles = (details: Block[]) => {
        const all = layoutScene(
          inputFor(design, 'letter', {
            blocks: { ...EMPTY, details },
            second: { draw: (_s, v) => ({ drawing: `qr:${v}`, modules: 29 }) },
            links: { orgSite: 'https://harbour.example/visit' },
          }),
        ).pages.flatMap((p) => flat(p.items));
        return all.flatMap((i, at) => {
          const tile = all[at - 1];
          return i.type === 'code' && i.role === 'second' && tile?.type === 'rect' ? [tile] : [];
        });
      };
      // The fixture's own second codes are not the block's.
      const own = new Set(tiles([]).map((c) => `${c.x},${c.y}`));
      const mine = tiles([code()]).filter((c) => !own.has(`${c.x},${c.y}`));
      for (const c of mine) {
        seen++;
        expect(c.x, `k=${k}`).toBeGreaterThanOrEqual(l - 1e-6);
        expect(c.x + c.w, `k=${k}`).toBeLessThanOrEqual(l + w + 1e-6);
        expect(c.y, `k=${k}`).toBeGreaterThanOrEqual(t - 1e-6);
        expect(c.y + c.h, `k=${k}`).toBeLessThanOrEqual(t + w + 1e-6);
      }
    }
    expect(seen).toBe(24);
  });
});

describe('golden', () => {
  it('draws code on the regions fixture, on card and half, in both pens', async () => {
    for (const size of ['cr80', 'half'] as const)
      for (const ink of ['colour', 'mono'] as const)
        await golden(
          `../../__golden__/blocks-kinds-5-${size}-${ink}`,
          draw([code()], { ink }, size),
        );
  });
});
