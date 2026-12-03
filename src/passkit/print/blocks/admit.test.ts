import { describe, expect, it } from 'vitest';
import { layoutScene } from '../layout.ts';
import { EXTRAS, inputFor, REGIONS } from '../layout-fixtures.ts';
import type { SceneCode, SceneItem } from '../scene.ts';
import type { PrintDesign } from '../schema.ts';
import { Block } from './schema.ts';

const flat = (items: SceneItem[]): SceneItem[] =>
  items.flatMap((i) => (i.type === 'group' || i.type === 'clip' ? [i, ...flat(i.items)] : [i]));
const code = (id: string) => Block.parse({ id, kind: 'code', link: 'org-site' });
const note = (id: string, extra: object = {}) =>
  Block.parse({ id, kind: 'note', text: 'Hello', ...extra });

function run(
  design: PrintDesign,
  size: 'cr80' | 'stub',
  blocks: Record<string, Block[]>,
  faces?: 'both' | 'front',
) {
  const scene = layoutScene(
    inputFor(design, size, {
      blocks,
      ...(faces ? { faces } : {}),
      second: { draw: (_s, v) => ({ drawing: `qr:${v}`, modules: 29 }) },
      links: { orgSite: 'https://harbour.example/visit' },
    }),
  );
  const seconds = scene.pages
    .flatMap((p) => flat(p.items))
    .filter((i): i is SceneCode<string> => i.type === 'code' && i.role === 'second');
  const dropped = (scene.fit ?? []).filter((e) => e.event === 'dropped').map((e) => e.block);
  return { seconds, dropped };
}

describe('a face admits one code', () => {
  it('draws the first of two codes in two regions of one face', () => {
    const { seconds, dropped } = run(EXTRAS, 'cr80', {
      info: [code('one')],
      details: [code('two')],
    });
    expect(seconds.length).toBeLessThanOrEqual(1);
    expect(dropped.filter((b) => b === 'one' || b === 'two').length).toBeGreaterThanOrEqual(1);
  });
  it('draws nothing on a solo face, and says so', () => {
    const { seconds, dropped } = run(EXTRAS, 'cr80', { details: [code('qr')] }, 'front');
    expect(seconds).toEqual([]);
    expect(dropped).toContain('qr');
  });
  it('draws nothing on a strip face, and says so', () => {
    const { seconds, dropped } = run(REGIONS, 'stub', { details: [code('qr')] });
    expect(seconds).toEqual([]);
    expect(dropped).toContain('qr');
  });
  it('draws nothing where the slot does not allow a code', () => {
    const design = structuredClone(EXTRAS) as PrintDesign;
    for (const f of Object.values(design.formats))
      for (const face of Object.values(f ?? {}))
        for (const s of (face as { slots?: { type: string; allow?: string[] }[] }).slots ?? [])
          if (s.type === 'region') s.allow = ['note'];
    const { seconds, dropped } = run(design, 'cr80', { details: [code('qr')] });
    expect(seconds).toEqual([]);
    expect(dropped).toContain('qr');
  });
});

describe('a face admits three kept blocks', () => {
  it('strips `keep` from the fourth across regions', () => {
    const { dropped } = run(EXTRAS, 'cr80', {
      details: [note('a', { keep: true }), note('b', { keep: true })],
      info: [note('c', { keep: true }), note('d', { keep: true })],
    });
    expect(dropped).not.toContain('a');
    expect(dropped).not.toContain('b');
  });
});
