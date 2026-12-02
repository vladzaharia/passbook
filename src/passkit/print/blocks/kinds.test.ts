import { describe, expect, it } from 'vitest';
import { layoutScene } from '../layout.ts';
import { EXTRAS, inputFor } from '../layout-fixtures.ts';
import type { SceneItem, SceneText } from '../scene.ts';
import { blockTexts } from './kinds.ts';
import { Block, MAX_LIST_LINES } from './schema.ts';
import { textProblem } from './scope.ts';

const words = (items: SceneItem[]): string[] =>
  items.flatMap((i) =>
    i.type === 'text'
      ? [(i as SceneText).runs.map((r) => r.text).join('')]
      : i.type === 'group' || i.type === 'clip'
        ? words(i.items)
        : [],
  );
function draw(blocks: Block[], size: 'cr80' | 'half' = 'cr80') {
  const scene = layoutScene(inputFor(EXTRAS, size, { blocks: { details: blocks, info: blocks } }));
  return { scene, text: scene.pages.flatMap((p) => words(p.items)).join('|') };
}
/** What the blocks drew: the fixture's own text comes before them. */
const mine = (text: string) => text.split('Made with PassBook').pop() ?? '';
const ok = (b: object) => Block.safeParse(b).success;
const note = (id: string, text: string) => Block.parse({ id, kind: 'note', text, size: 's' });

describe('spacer', () => {
  it('parses three heights and refuses others', () => {
    expect(ok({ id: 'sp', kind: 'spacer', height: 'l' })).toBe(true);
    expect(ok({ id: 'sp', kind: 'spacer', height: 'xl' })).toBe(false);
    expect(ok({ id: 'sp', kind: 'spacer', text: 'x' })).toBe(false);
  });
  it('adds room between blocks and never trails', () => {
    const a = draw([note('a', 'First'), note('b', 'Second')]).scene;
    const b = draw([
      note('a', 'First'),
      Block.parse({ id: 'sp', kind: 'spacer', height: 'l' }),
      note('b', 'Second'),
    ]).scene;
    const y = (s: typeof a) => s.pages[0]?.items.length;
    expect(y(b)).toBe(y(a));
    const trailing = draw([note('a', 'First'), Block.parse({ id: 'sp', kind: 'spacer' })]).scene;
    expect(JSON.stringify(trailing)).toBe(JSON.stringify(draw([note('a', 'First')]).scene));
  });
});

describe('list', () => {
  it('needs a role or lines, never both', () => {
    expect(ok({ id: 'l', kind: 'list', role: 'bring' })).toBe(true);
    expect(ok({ id: 'l', kind: 'list', lines: ['a', 'b'] })).toBe(true);
    expect(ok({ id: 'l', kind: 'list' })).toBe(false);
    expect(ok({ id: 'l', kind: 'list', role: 'bring', lines: ['a'] })).toBe(false);
    expect(ok({ id: 'l', kind: 'list', role: 'terms' })).toBe(false);
  });
  it('limits lines, max and columns', () => {
    const lines = Array.from({ length: MAX_LIST_LINES + 1 }, () => 'x');
    expect(ok({ id: 'l', kind: 'list', lines })).toBe(false);
    expect(ok({ id: 'l', kind: 'list', role: 'bring', max: 13 })).toBe(false);
    expect(ok({ id: 'l', kind: 'list', role: 'bring', columns: 3 })).toBe(false);
  });
  it('applies the allow-list to every line and the title', () => {
    const b = Block.parse({
      id: 'l',
      kind: 'list',
      title: '{{scan.verdict}}',
      lines: ['{{holder.name}}', '{{event.start|ago}}'],
    });
    const bad = blockTexts(b).filter((t) => textProblem(t.text) !== null);
    expect(bad.map((t) => t.path)).toEqual(['title', 'lines.1']);
  });
  it('draws a role, caps it with "+n more", and cuts at the style', () => {
    const { text } = draw([
      Block.parse({ id: 'l', kind: 'list', role: 'bring', style: 'number', max: 2 }),
    ]);
    expect(mine(text)).toContain('Door 3');
    expect(mine(text)).toContain('1.');
    expect(mine(text)).toContain('+1 more');
    expect(mine(text)).not.toContain('Seat 12');
  });
  it('draws fixed lines in two columns and hides an empty role', () => {
    const lines = ['One', 'Two', 'Three'];
    expect(mine(draw([Block.parse({ id: 'l', kind: 'list', lines, columns: 2 })]).text)).toContain(
      'Three',
    );
    expect(mine(draw([Block.parse({ id: 'l', kind: 'list', role: 'stops' })]).text)).toBe('');
  });
  it('drops from the end and keeps `keep`', () => {
    const long = Array.from({ length: 12 }, (_, i) => `Line ${i} ${'word '.repeat(6)}`);
    const list = (id: string, keep?: true) =>
      Block.parse({ id, kind: 'list', lines: long, ...(keep ? { keep } : {}) });
    const { scene, text } = draw([list('a'), list('b'), list('k', true), list('z')]);
    const events = scene.fit ?? [];
    expect(events.some((e) => e.event === 'dropped' && e.block === 'z')).toBe(true);
    expect(events.some((e) => e.event === 'dropped' && e.block === 'k')).toBe(false);
    expect(text).toContain('Line 0');
  });
});

describe('chips', () => {
  it('parses 1 to 8 short items', () => {
    expect(ok({ id: 'c', kind: 'chips', items: ['VIP', 'Row F'] })).toBe(true);
    expect(ok({ id: 'c', kind: 'chips', items: [] })).toBe(false);
    expect(ok({ id: 'c', kind: 'chips', items: Array.from({ length: 9 }, () => 'x') })).toBe(false);
    expect(ok({ id: 'c', kind: 'chips', items: ['x'.repeat(41)] })).toBe(false);
  });
  it('refuses a chip the allow-list refuses', () => {
    const b = Block.parse({ id: 'c', kind: 'chips', items: ['{{now|time}}'] });
    expect(textProblem(blockTexts(b)[0]?.text ?? '')).not.toBeNull();
  });
  it('draws chips, skips empty ones, and shrinks or drops under pressure', () => {
    const items = ['VIP', '{{holder.name}}', 'Row F'];
    const { text } = draw([Block.parse({ id: 'c', kind: 'chips', items })]);
    expect(text).toContain('VIP|Row F');
    const many = Array.from({ length: 6 }, (_, i) =>
      Block.parse({
        id: `c${i}`,
        kind: 'chips',
        items: ['alpha', 'beta', 'gamma', 'delta', 'omega', 'sigma'],
      }),
    );
    const { scene } = draw([
      ...many,
      Block.parse({ id: 'k', kind: 'chips', items: ['Kept'], keep: true }),
    ]);
    expect((scene.fit ?? []).some((e) => e.block === 'k' && e.event === 'dropped')).toBe(false);
  });
});

describe('golden', () => {
  it('draws spacer, list and chips on the regions fixture, on card and half', async () => {
    const blocks = [
      Block.parse({ id: 'l', kind: 'list', role: 'bring', style: 'check' }),
      Block.parse({ id: 'sp', kind: 'spacer', height: 's' }),
      Block.parse({ id: 'c', kind: 'chips', items: ['VIP', 'Row F'] }),
    ];
    for (const size of ['cr80', 'half'] as const)
      await expect(JSON.stringify(draw(blocks, size).scene, null, 1)).toMatchFileSnapshot(
        `../__golden__/blocks-kinds-1-${size}.json`,
      );
  });
});
