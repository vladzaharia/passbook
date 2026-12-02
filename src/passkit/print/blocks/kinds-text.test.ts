import { describe, expect, it } from 'vitest';
import { layoutScene } from '../layout.ts';
import { EXTRAS, inputFor } from '../layout-fixtures.ts';
import type { SceneItem, SceneText } from '../scene.ts';
import { blockTexts } from './kinds.ts';
import { Block } from './schema.ts';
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
  const scene = layoutScene(
    inputFor(EXTRAS, size, { blocks: { details: blocks, info: blocks, foot: blocks } }),
  );
  return { scene, text: scene.pages.flatMap((p) => words(p.items)).join('|') };
}
const ok = (b: object) => Block.safeParse(b).success;
const pair = (label: string, text: string) => ({ label, text });
const pairs = (n: number) => Array.from({ length: n }, (_, i) => pair(`L${i}`, `V${i}`));

describe('columns', () => {
  it('parses 2 to 8 pairs or the fields, never both', () => {
    expect(ok({ id: 'c', kind: 'columns', pairs: pairs(2) })).toBe(true);
    expect(ok({ id: 'c', kind: 'columns', pairs: pairs(8), columns: 'auto' })).toBe(true);
    expect(ok({ id: 'c', kind: 'columns', pairs: pairs(1) })).toBe(false);
    expect(ok({ id: 'c', kind: 'columns', pairs: pairs(9) })).toBe(false);
    expect(ok({ id: 'c', kind: 'columns', source: 'fields', title: 'T' })).toBe(true);
    expect(ok({ id: 'c', kind: 'columns', source: 'fields', pairs: pairs(2) })).toBe(false);
    expect(ok({ id: 'c', kind: 'columns' })).toBe(false);
    expect(ok({ id: 'c', kind: 'columns', source: 'fields', columns: 5 })).toBe(false);
    expect(
      ok({ id: 'c', kind: 'columns', pairs: [pair('x'.repeat(41), 'v'), pair('a', 'b')] }),
    ).toBe(false);
  });
  it('applies the allow-list to labels and values', () => {
    const b = Block.parse({
      id: 'c',
      kind: 'columns',
      pairs: [pair('{{now}}', 'a'), pair('b', '{{event.start|duration}}')],
    });
    expect(
      blockTexts(b)
        .filter((t) => textProblem(t.text) !== null)
        .map((t) => t.path),
    ).toEqual(['pairs.0.label', 'pairs.1.text']);
  });
  it('draws pairs and fields, skipping empty values', () => {
    const t = (blocks: Block[]) => draw(blocks).text.split('Made with PassBook').pop() ?? '';
    const pairsText = t([
      Block.parse({
        id: 'c',
        kind: 'columns',
        pairs: [
          pair('Gate', '{{fields.section}}'),
          pair('Who', '{{holder.name}}'),
          pair('Row', 'F'),
        ],
      }),
    ]);
    expect(pairsText).toContain('GATE|Block C');
    expect(pairsText).not.toContain('WHO');
    expect(t([Block.parse({ id: 'c', kind: 'columns', source: 'fields' })])).toContain(
      'SECTION|Block C',
    );
  });
  it('labels fields with the template label, and falls back to the key', () => {
    const scene = (labels?: Record<string, string>) =>
      layoutScene(
        inputFor(EXTRAS, 'cr80', {
          blocks: { details: [Block.parse({ id: 'c', kind: 'columns', source: 'fields' })] },
          ...(labels
            ? { content: { ...inputFor(EXTRAS, 'cr80').content, fieldLabels: labels } }
            : {}),
        }),
      ).pages.flatMap((p) => words(p.items));
    expect(scene({ section: 'Gate' }).join('|')).toContain('GATE|Block C');
    expect(scene().join('|')).toContain('SECTION|Block C');
  });
  it('shrinks under pressure and never drops `keep`', () => {
    const big = (id: string, keep?: true) =>
      Block.parse({ id, kind: 'columns', pairs: pairs(8), columns: 1, ...(keep ? { keep } : {}) });
    const { scene } = draw([big('a'), big('b'), big('k', true), big('z')]);
    const events = scene.fit ?? [];
    expect(events.length).toBeGreaterThan(0);
    expect(events.some((e) => e.block === 'k' && e.event === 'dropped')).toBe(false);
  });
});

describe('terms', () => {
  it('parses optional text and refuses options', () => {
    expect(ok({ id: 't', kind: 'terms' })).toBe(true);
    expect(ok({ id: 't', kind: 'terms', text: 'No refunds' })).toBe(true);
    expect(ok({ id: 't', kind: 'terms', size: 'xl' })).toBe(false);
    expect(
      textProblem(
        blockTexts(Block.parse({ id: 't', kind: 'terms', text: '{{scan.code}}' }))[0]?.text ?? '',
      ),
    ).not.toBeNull();
  });
  it('draws paper.terms, or its own text, at the smallest step with an ellipsis', () => {
    const t = (b: object) =>
      draw([Block.parse(b)])
        .text.split('Made with PassBook')
        .pop() ?? '';
    expect(t({ id: 't', kind: 'terms' })).toContain('Valid for one entry');
    expect(t({ id: 't', kind: 'terms', text: 'Own terms' })).toContain('Own terms');
    const { scene } = draw([Block.parse({ id: 't', kind: 'terms', text: 'word '.repeat(90) })]);
    expect((scene.fit ?? []).some((e) => e.block === 't' && e.event === 'ellipsized')).toBe(true);
  });
  it('is dropped before other blocks unless kept', () => {
    const long = 'word '.repeat(70);
    const note = (id: string) => Block.parse({ id, kind: 'note', text: long, size: 's' });
    const drop = (keep: boolean) => {
      const terms = Block.parse({
        id: 'tt',
        kind: 'terms',
        text: long,
        ...(keep ? { keep: true } : {}),
      });
      return (draw([note('a'), terms, note('b'), note('c')]).scene.fit ?? [])
        .filter((e) => e.event === 'dropped')
        .map((e) => e.block);
    };
    expect(drop(false)[0]).toBe('tt');
    expect(drop(true)).not.toContain('tt');
  });
});

describe('golden', () => {
  it('draws columns and terms on the regions fixture, card and half', async () => {
    const blocks = [
      Block.parse({
        id: 'c',
        kind: 'columns',
        pairs: [pair('Gate', '{{fields.section}}'), pair('Row', 'F'), pair('Seat', '12')],
        columns: 'auto',
      }),
      Block.parse({ id: 't', kind: 'terms' }),
    ];
    for (const size of ['cr80', 'half'] as const)
      await expect(JSON.stringify(draw(blocks, size).scene, null, 1)).toMatchFileSnapshot(
        `../__golden__/blocks-kinds-2-${size}.json`,
      );
  });
});
