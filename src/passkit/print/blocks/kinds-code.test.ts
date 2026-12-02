import { describe, expect, it } from 'vitest';
import { layoutScene } from '../layout.ts';
import { golden } from '../layout-data-fixtures.ts';
import { EXTRAS, inputFor } from '../layout-fixtures.ts';
import type { SceneCode, SceneItem } from '../scene.ts';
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
