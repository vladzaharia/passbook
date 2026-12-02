import { describe, expect, it } from 'vitest';
import { layoutScene } from '../layout.ts';
import { EXTRAS, inputFor } from '../layout-fixtures.ts';
import type { SceneItem } from '../scene.ts';
import { Block } from './schema.ts';

const flat = (items: SceneItem[]): SceneItem[] =>
  items.flatMap((i) => (i.type === 'group' || i.type === 'clip' ? [i, ...flat(i.items)] : [i]));
function draw(
  blocks: Block[],
  over: Parameters<typeof inputFor>[2] = {},
  size: 'cr80' | 'half' = 'cr80',
) {
  const scene = layoutScene(
    inputFor(EXTRAS, size, { blocks: { details: blocks, info: blocks }, ...over }),
  );
  return { scene, items: scene.pages.flatMap((p) => flat(p.items)) };
}
const ok = (b: object) => Block.safeParse(b).success;
const logo = (id = 'lg', height?: 's' | 'm' | 'l') =>
  Block.parse({ id, kind: 'logo', ...(height ? { height } : {}) });
const images = (items: SceneItem[]) => items.filter((i) => i.type === 'image');

describe('logo', () => {
  it('parses three heights and refuses others', () => {
    expect(ok({ id: 'lg', kind: 'logo', height: 'l' })).toBe(true);
    expect(ok({ id: 'lg', kind: 'logo', height: 'xl' })).toBe(false);
    expect(ok({ id: 'lg', kind: 'logo', text: 'x' })).toBe(false);
  });
  it('draws the org logo, never taller than its step', () => {
    const { items } = draw([logo('lg', 's')]);
    const mine = images(items).filter((i) => i.type === 'image' && i.ref === 'logo');
    expect(mine.length).toBeGreaterThan(0);
    for (const i of mine) if (i.type === 'image') expect(i.h).toBeLessThanOrEqual(12);
  });
  it('falls back to the brand plate and honours hiding the logo', () => {
    const noImage = draw([logo()], { images: {} });
    expect(images(noImage.items)).toEqual([]);
    const base = JSON.stringify(draw([], { images: {} }).scene);
    expect(JSON.stringify(noImage.scene)).not.toBe(base);
    const hidden = { logo: 'hide', images: {} } as const;
    expect(JSON.stringify(draw([logo()], hidden).scene)).toBe(
      JSON.stringify(draw([], hidden).scene),
    );
  });
  it('prints greyscale in mono', () => {
    const { items } = draw([logo()], { ink: 'mono' });
    const pics = images(items).filter((i) => i.type === 'image' && i.ref === 'logo');
    expect(pics.every((i) => i.type === 'image' && i.greyscale === true)).toBe(true);
  });
  it('shrinks a step under pressure, drops from the end and keeps `keep`', () => {
    const many = Array.from({ length: 7 }, (_, i) => logo(`lg${i}`, 'l'));
    const { scene } = draw([
      ...many,
      Block.parse({ id: 'k', kind: 'logo', height: 'l', keep: true }),
    ]);
    const events = scene.fit ?? [];
    expect(events.some((e) => e.event === 'dropped')).toBe(true);
    expect(events.some((e) => e.block === 'k' && e.event === 'dropped')).toBe(false);
  });
});

describe('golden', () => {
  it('draws logo on the regions fixture, on card and half, in both pens', async () => {
    for (const size of ['cr80', 'half'] as const)
      for (const ink of ['colour', 'mono'] as const)
        await expect(
          JSON.stringify(draw([logo('lg', 's')], { ink }, size).scene, null, 1),
        ).toMatchFileSnapshot(`../__golden__/blocks-kinds-2-${size}-${ink}.json`);
  });
});
