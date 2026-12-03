import { describe, expect, it } from 'vitest';
import type { PaperSize } from '../../template/paper-sizes.ts';
import { facesOf } from '../frames.ts';
import { layoutScene } from '../layout.ts';
import { inputFor, REGIONS } from '../layout-fixtures.ts';
import { B, list, note } from './fit-fixtures.ts';
import type { Block, BlockLists } from './schema.ts';
import { longText } from './worst-case.ts';

const SIZES = [...new Set(facesOf(REGIONS).map((f) => f.size))] as PaperSize[];
const CJK = '長'.repeat(500);
const LATIN = 'W'.repeat(200);

/** A kept block of each text kind that binds a field, beside blocks that compete for the room. */
const KEPT: [string, Block][] = [
  ['note', B({ id: 'k', kind: 'note', text: '{{fields.about}}', keep: true })],
  ['heading', B({ id: 'k', kind: 'heading', text: '{{fields.about}}', keep: true })],
  ['field', B({ id: 'k', kind: 'field', label: 'Ref', text: '{{fields.about}}', keep: true })],
  ['terms', B({ id: 'k', kind: 'terms', keep: true })],
  ['list', B({ id: 'k', kind: 'list', role: 'bring', keep: true })],
];
const NOISE = (region: string): Block[] => [
  list(`${region}-l`, 12),
  note(`${region}-n`, longText(500)),
  B({ id: `${region}-t`, kind: 'terms', text: longText(500) }),
];

describe('a kept block with data far beyond the sample', () => {
  it.each(
    SIZES.flatMap((size) =>
      KEPT.flatMap(([kind, block]) =>
        (
          [
            ['500 CJK', CJK],
            ['200 Latin', LATIN],
          ] as const
        ).map(([long, value]) => [size, kind, long, block, value] as const),
      ),
    ),
  )('%s %s %s: drawn, an ellipsis at most', (size, _kind, _long, block, value) => {
    const lists: BlockLists = { details: [block, ...NOISE('details')], info: NOISE('info') };
    const base = inputFor(REGIONS, size, { blocks: lists });
    const scene = layoutScene({
      ...base,
      content: {
        ...base.content,
        roles: { ...base.content.roles, terms: value, bring: [value, value, value] },
        fields: { about: value },
      },
    });
    const lost = (scene.fit ?? []).filter(
      (e) => e.block === 'k' && (e.event === 'dropped' || e.event === 'overflow'),
    );
    expect(lost).toEqual([]);
  });
});
