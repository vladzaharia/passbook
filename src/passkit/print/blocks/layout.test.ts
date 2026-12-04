import { describe, expect, it } from 'vitest';
import { layoutScene } from '../layout.ts';
import { EXTRAS, inputFor } from '../layout-fixtures.ts';
import type { SceneItem, SceneText } from '../scene.ts';
import { Block } from './schema.ts';

const words = (items: SceneItem[]): string[] =>
  items.flatMap((i) =>
    i.type === 'text'
      ? [(i as SceneText).runs.map((r) => r.text).join('')]
      : i.type === 'group' || i.type === 'clip'
        ? words(i.items)
        : [],
  );

/** The same list on both regions, drawn at the card back and at the half sheet. */
function draw(blocks?: Block[], size: 'cr80' | 'half' = 'cr80') {
  const scene = layoutScene(
    inputFor(EXTRAS, size, blocks ? { blocks: { details: blocks, info: blocks } } : {}),
  );
  return { scene, text: scene.pages.flatMap((p) => words(p.items)).join('|') };
}

const note = (id: string, text: string, extra: object = {}): Block =>
  Block.parse({
    id,
    kind: 'note',
    text,
    size: 's',
    emphasis: 'plain',
    align: 'left',
    lines: 4,
    ...extra,
  });

describe('region slot', () => {
  it('draws the design baseline when no list is saved', () => {
    expect(draw().text).toContain('One entry per card');
  });
  it('replaces the baseline with a saved list', () => {
    const { text } = draw([note('x', 'Bring a coat')]);
    expect(text).toContain('Bring a coat');
    expect(text).not.toContain('One entry per card');
  });
  it('draws the list on a paper size too', () => {
    expect(draw([note('x', 'Bring a coat')], 'half').text).toContain('Bring a coat');
    expect(draw(undefined, 'half').text).toContain('Doors open at 7 pm');
  });
  it('draws every kind and never clips', () => {
    const { scene, text } = draw([
      Block.parse({ id: 'h', kind: 'heading', text: 'Doors', size: 'l', align: 'left' }),
      Block.parse({
        id: 'f',
        kind: 'field',
        label: 'Seat',
        text: '{{fields.section}}',
        size: 's',
        emphasis: 'strong',
      }),
      Block.parse({ id: 'd', kind: 'divider', weight: 1 }),
      note('n', 'Plain note'),
    ]);
    expect(text).toContain('Doors');
    expect(text).toContain('Block C');
    expect(text).toContain('Plain note');
    expect((scene.fit ?? []).filter((e) => e.event === 'overflow')).toEqual([]);
  });
  it('hides a block whose binding is empty', () => {
    expect(draw([note('m', 'Hello {{holder.name}}')]).text).not.toContain('Hello');
  });
  it('shrinks then drops from the end, keeping `keep`', () => {
    const long = 'word '.repeat(80);
    const { scene, text } = draw([
      note('a', long),
      note('b', long),
      note('c', long),
      note('k', 'Keep me', { keep: true }),
      note('z', long),
    ]);
    expect(text).toContain('Keep me');
    const events = scene.fit ?? [];
    expect(events.some((e) => e.event === 'dropped' && e.block === 'z')).toBe(true);
    expect(events.some((e) => e.block === 'k' && e.event === 'dropped')).toBe(false);
  });
  it('protects only the first three `keep` blocks', () => {
    const long = 'word '.repeat(40);
    const list = ['a', 'b', 'c', 'd', 'e'].map((id) => note(id, long, { keep: true }));
    const events = layoutScene(inputFor(EXTRAS, 'cr80', { blocks: { details: list } })).fit ?? [];
    expect(events.some((e) => e.event === 'dropped' && e.block === 'e')).toBe(true);
    expect(events.some((e) => e.event === 'dropped' && ['a', 'b', 'c'].includes(e.block))).toBe(
      false,
    );
  });
  it('events say where, and no rule trails the list', () => {
    const long = 'word '.repeat(80);
    const { scene, text } = draw([
      note('a', long),
      note('b', long),
      note('c', long),
      Block.parse({ id: 'd', kind: 'divider' }),
      note('z', long),
    ]);
    const events = scene.fit ?? [];
    expect(events.length).toBeGreaterThan(0);
    for (const e of events) expect(e).toMatchObject({ face: expect.any(String), size: 'cr80' });
    expect(events.filter((e) => e.event === 'shrunk').every((e) => typeof e.pt === 'number')).toBe(
      true,
    );
    expect(text).toContain('word');
  });
  it('reports a saved region no slot maps', () => {
    const scene = layoutScene(inputFor(EXTRAS, 'cr80', { blocks: { cutout: [note('x', 'Hi')] } }));
    expect(scene.fit).toContainEqual(
      expect.objectContaining({ event: 'unmapped', region: 'cutout', size: 'cr80' }),
    );
  });
  it('is deterministic', () => {
    const a = draw([note('x', 'Same')]).scene;
    const b = draw([note('x', 'Same')]).scene;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
