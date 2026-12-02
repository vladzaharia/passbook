import { describe, expect, it } from 'vitest';
import {
  acceptBaseline,
  addBaselineBlock,
  type Baseline,
  baselineHash,
  baselineStatus,
  contentHash,
  effectiveBlocks,
  materialise,
  removeBlock,
  resetRegion,
  sameBlock,
  takenIds,
} from './baseline.ts';
import { BASELINE_CODES } from './baseline-codes.ts';
import type { Block, RegionList } from './schema.ts';

const note = (id: string, text = id): Block => ({ id, kind: 'note', text });
const base: Baseline = [note('venue'), note('doors'), note('terms'), note('contact')];
const ok = <T>(r: { ok: boolean; value?: T }) => {
  expect(r.ok).toBe(true);
  return r.value as T;
};
const ids = (l: RegionList) => l.blocks.map((b) => b.id);
const froms = (l: RegionList) => l.blocks.map((b) => b.from);

describe('baselineHash', () => {
  it('is 16 hex, stable, and moves with content, order, kind and length', () => {
    const h = baselineHash(base);
    expect(h).toMatch(/^[a-f0-9]{16}$/);
    expect(baselineHash([...base])).toBe(h);
    expect(baselineHash([...base].reverse())).not.toBe(h);
    expect(baselineHash([note('venue', 'x'), ...base.slice(1)])).not.toBe(h);
    expect(
      baselineHash([{ id: 'venue', kind: 'heading', text: 'venue' }, ...base.slice(1)]),
    ).not.toBe(h);
    expect(baselineHash(base.slice(1))).not.toBe(h);
  });
  it('ignores key order', () => {
    expect(baselineHash([{ text: 'a', kind: 'note', id: 'a' }])).toBe(baselineHash([note('a')]));
  });
});

describe('effectiveBlocks', () => {
  it.each([
    ['absent draws the baseline', undefined, base],
    ['a stored list wins whole', { blocks: [note('mine')] }, [note('mine')]],
    ['a stored empty list is empty, not the baseline', { blocks: [], removed: ['venue'] }, []],
  ] as [string, RegionList | undefined, Baseline][])('%s', (_n, stored, want) => {
    expect(effectiveBlocks(base, stored)).toEqual(want);
  });
});

describe('materialise', () => {
  it('tags every block from its own id and records the hash', () => {
    const l = materialise(base);
    expect(ids(l)).toEqual(['venue', 'doors', 'terms', 'contact']);
    expect(froms(l)).toEqual(['venue', 'doors', 'terms', 'contact']);
    expect(l.base).toBe(baselineHash(base));
  });
  it('re-issues an id another region uses, keeping the tag canonical', () => {
    const l = materialise(base, new Set(['venue']));
    expect(l.blocks[0]).toMatchObject({ id: 'note-1', from: 'venue' });
  });
});

describe('removeBlock and restore', () => {
  const start = materialise(base);
  it('removes with a tombstone, then restores in its place and clears it', () => {
    const removed = ok(removeBlock(start, 'doors'));
    expect(ids(removed)).toEqual(['venue', 'terms', 'contact']);
    expect(removed.removed).toEqual(['doors']);
    const back = ok(addBaselineBlock(base, removed, 'doors'));
    expect(ids(back)).toEqual(['venue', 'doors', 'terms', 'contact']);
    expect(back.removed).toBeUndefined();
    expect(back.blocks[1]).toMatchObject({ from: 'doors' });
  });
  it('removing a free block leaves no tombstone', () => {
    const l = { ...start, blocks: [...start.blocks, note('mine')] };
    expect(ok(removeBlock(l, 'mine')).removed).toBeUndefined();
  });
  it('restore places after the nearest live predecessor, else before the successor, else last', () => {
    let l = ok(removeBlock(ok(removeBlock(start, 'venue')), 'doors'));
    l = ok(addBaselineBlock(base, l, 'doors'));
    expect(ids(l)).toEqual(['doors', 'terms', 'contact']);
    l = ok(addBaselineBlock(base, l, 'venue'));
    expect(ids(l)).toEqual(['venue', 'doors', 'terms', 'contact']);
    const empty: RegionList = { blocks: [], removed: ['terms'] };
    expect(ids(ok(addBaselineBlock(base, empty, 'terms')))).toEqual(['terms']);
  });
  it.each([
    ['remove: no such block', () => removeBlock(start, 'nope'), 'PAPER_BASELINE_NOT_FOUND'],
    [
      'restore: not in the baseline',
      () => addBaselineBlock(base, start, 'nope'),
      'PAPER_BASELINE_UNKNOWN',
    ],
    ['restore: already live', () => addBaselineBlock(base, start, 'venue'), 'PAPER_BASELINE_LIVE'],
    [
      'restore: region full',
      () =>
        addBaselineBlock(
          base,
          { blocks: Array.from({ length: 8 }, (_, i) => note(`x${i}`)), removed: ['venue'] },
          'venue',
        ),
      'PAPER_BASELINE_FULL',
    ],
    [
      'remove: too many tombstones',
      () =>
        removeBlock(
          {
            blocks: [{ ...note('a'), from: 'a' }],
            removed: Array.from({ length: 16 }, (_, i) => `t${i}`),
          },
          'a',
        ),
      'PAPER_BASELINE_TOMBSTONES',
    ],
  ])('refuses: %s', (_n, run, code) => {
    const r = run();
    expect(r).toMatchObject({ ok: false, code });
    expect(BASELINE_CODES).toContain(code);
  });
  it('restores with a re-issued id when the baseline id is used by another block', () => {
    const removed = ok(removeBlock(start, 'doors'));
    const l = ok(addBaselineBlock(base, removed, 'doors', new Set(['doors'])));
    expect(l.blocks[1]).toMatchObject({ id: 'note-1', from: 'doors' });
  });
  it('does not touch the input', () => {
    const copy = structuredClone(start);
    removeBlock(start, 'venue');
    addBaselineBlock(base, ok(removeBlock(start, 'venue')), 'venue');
    expect(start).toEqual(copy);
  });
});

describe('baselineStatus', () => {
  const stored = materialise(base);
  const cases: [
    string,
    Baseline,
    RegionList | undefined,
    Partial<ReturnType<typeof baselineStatus>>,
    string[],
  ][] = [
    ['absent list', base, undefined, { state: 'absent' }, []],
    [
      'untouched',
      base,
      stored,
      { state: 'current', added: [], orphaned: [], outdated: [], edited: [] },
      [],
    ],
    [
      'edited copy, baseline same',
      base,
      {
        ...stored,
        blocks: stored.blocks.map((b) =>
          b.id === 'doors' ? ({ ...b, text: 'mine' } as Block) : b,
        ),
      },
      { state: 'current', edited: ['doors'], outdated: [] },
      [],
    ],
    [
      'baseline grew: a new block is a candidate, not inserted',
      [...base, note('parking')],
      stored,
      { state: 'changed', code: 'PAPER_BASELINE' },
      ['parking'],
    ],
    [
      'baseline shrank: the stored copy is orphaned and kept',
      base.slice(0, 3),
      stored,
      { state: 'changed', orphaned: ['contact'] },
      [],
    ],
    [
      'baseline reordered: changed, nothing offered',
      [...base].reverse(),
      stored,
      { state: 'changed', added: [] },
      [],
    ],
    [
      'baseline block changed kind: the untouched copy is outdated, not edited',
      [{ id: 'venue', kind: 'heading', text: 'venue' }, ...base.slice(1)],
      stored,
      { state: 'changed', outdated: ['venue'], edited: [] },
      [],
    ],
    [
      'a removed block is not offered again',
      [...base, note('parking')],
      {
        ...ok(
          removeBlock(
            {
              ...stored,
              blocks: [...stored.blocks, { ...note('parking'), from: 'parking' } as Block],
            },
            'parking',
          ),
        ),
      },
      { state: 'changed' },
      [],
    ],
    ['no base and nothing new: current', base, { blocks: stored.blocks }, { state: 'current' }, []],
    [
      'no base, an untouched copy of a moved baseline block: changed',
      [note('venue', 'moved'), ...base.slice(1)],
      { blocks: stored.blocks },
      { state: 'changed', outdated: ['venue'] },
      [],
    ],
    [
      'no base and a candidate: changed',
      [...base, note('parking')],
      { blocks: stored.blocks },
      { state: 'changed' },
      ['parking'],
    ],
  ];
  it.each(cases)('%s', (_n, baseline, list, want, added) => {
    const s = baselineStatus(baseline, list);
    expect(s).toMatchObject(want);
    expect(s.added.map((b) => b.id)).toEqual(added);
    expect(s.code === 'PAPER_BASELINE').toBe(s.state === 'changed');
  });
  it('keep mine records the hash and leaves the list and candidates alone', () => {
    const grown = [...base, note('parking')];
    const kept = acceptBaseline(grown, stored);
    expect(kept.blocks).toEqual(stored.blocks);
    const s = baselineStatus(grown, kept);
    expect(s.state).toBe('current');
    expect(s.added.map((b) => b.id)).toEqual(['parking']);
  });
  it('adopting a candidate adds it tagged and does not accept the baseline', () => {
    const grown = [...base, note('parking')];
    const l = ok(addBaselineBlock(grown, stored, 'parking'));
    expect(l.blocks.at(-1)).toMatchObject({ id: 'parking', from: 'parking' });
    expect(l.base).toBe(stored.base);
  });
});

describe('resetRegion', () => {
  const stored = materialise(base);
  it('rebuilds untouched copies in baseline order and clears tombstones', () => {
    const messy: RegionList = {
      ...ok(removeBlock(stored, 'venue')),
      blocks: ok(removeBlock(stored, 'venue')).blocks.reverse(),
    };
    const { list, keptEdited } = ok(resetRegion(base, messy));
    expect(ids(list)).toEqual(['venue', 'doors', 'terms', 'contact']);
    expect(list.removed).toBeUndefined();
    expect(keptEdited).toEqual([]);
  });
  it("keeps the org's own blocks after the baseline", () => {
    const l = { ...stored, blocks: [note('mine'), ...stored.blocks] };
    expect(ids(ok(resetRegion(base, l)).list)).toEqual([
      'venue',
      'doors',
      'terms',
      'contact',
      'mine',
    ]);
  });
  it("never overwrites an edited copy: it keeps its id and tag, in its baseline block's place", () => {
    const edited = {
      ...stored,
      blocks: stored.blocks.map((b) => (b.id === 'doors' ? ({ ...b, text: 'mine' } as Block) : b)),
    };
    const { list, keptEdited } = ok(resetRegion(base, edited));
    expect(keptEdited).toEqual(['doors']);
    expect(ids(list)).toEqual(['venue', 'doors', 'terms', 'contact']);
    expect(list.blocks[1]).toMatchObject({ text: 'mine', from: 'doors' });
  });
  it('replaces an untouched copy of a changed baseline block, never beside it', () => {
    const v2: Baseline = [
      ...base.slice(0, 2),
      note('terms', 'No refunds. Ever.'),
      base[3] as Block,
    ];
    const own = { ...stored, blocks: [...stored.blocks, note('mine')] };
    const { list, keptEdited } = ok(resetRegion(v2, own));
    expect(keptEdited).toEqual([]);
    expect(ids(list)).toEqual(['venue', 'doors', 'terms', 'contact', 'mine']);
    expect(list.blocks[2]).toMatchObject({ text: 'No refunds. Ever.', from: 'terms' });
    expect(list.base).toBe(baselineHash(v2));
  });
  it('resets a full region of untouched copies when the baseline moved', () => {
    const full = materialise(Array.from({ length: 8 }, (_, i) => note(`b${i}`)));
    const moved = Array.from({ length: 8 }, (_, i) => note(`b${i}`, i === 3 ? 'new' : `b${i}`));
    expect(resetRegion(moved, full)).toMatchObject({ ok: true });
  });
  it('a copy stored without fromHash is untouched only when equal to the current baseline block', () => {
    const { fromHash: _, ...old } = stored.blocks[1] as Block;
    const same = ok(resetRegion(base, { blocks: [old as Block] }));
    expect(same.keptEdited).toEqual([]);
    const changed = ok(
      resetRegion([note('doors', 'new'), ...base.slice(2)], { blocks: [old as Block] }),
    );
    expect(changed.keptEdited).toEqual(['doors']);
    expect(changed.list.blocks[0]).toMatchObject({ text: 'doors' });
  });
  it('discardEdits replaces edited copies and frees orphans, never touching free blocks', () => {
    const l: RegionList = {
      blocks: [
        { ...note('doors', 'mine'), from: 'doors', fromHash: contentHash(note('doors')) } as Block,
        { ...note('old'), from: 'old' } as Block,
        note('mine'),
      ],
    };
    const { list } = ok(resetRegion(base, l, new Set(), { discardEdits: true }));
    expect(ids(list)).toEqual(['venue', 'doors', 'terms', 'contact', 'old', 'mine']);
    expect(list.blocks[1]).toEqual({
      ...note('doors'),
      from: 'doors',
      fromHash: contentHash(note('doors')),
    });
    expect(list.blocks[4]?.from).toBeUndefined();
  });
  it('from absent builds the baseline', () => {
    expect(ok(resetRegion(base, undefined)).list).toEqual(materialise(base));
  });
  it("refuses when the org's blocks leave no room", () => {
    const l: RegionList = { blocks: Array.from({ length: 6 }, (_, i) => note(`x${i}`)) };
    expect(resetRegion(base, l)).toMatchObject({ ok: false, code: 'PAPER_BASELINE_FULL' });
  });
  it('records the hash it rebuilt from', () => {
    expect(ok(resetRegion(base, stored)).list.base).toBe(baselineHash(base));
  });
});

describe('helpers', () => {
  it('contentHash ignores id, tags and an absent or false keep', () => {
    const h = contentHash(note('a', 'x'));
    expect(contentHash({ ...note('b', 'x'), from: 'a', fromHash: h } as Block)).toBe(h);
    expect(contentHash({ ...note('a', 'x'), keep: false } as unknown as Block)).toBe(h);
    expect(contentHash({ ...note('a', 'x'), keep: true } as Block)).not.toBe(h);
  });
  it('sameBlock ignores id and tags only', () => {
    expect(sameBlock({ ...note('a'), from: 'a' } as Block, note('b', 'a'))).toBe(true);
    expect(sameBlock(note('a', 'x'), note('a', 'y'))).toBe(false);
    expect(sameBlock({ ...note('a'), keep: true } as Block, note('a'))).toBe(false);
  });
  it('takenIds skips the named region', () => {
    const regions = { details: { blocks: [note('a')] }, info: { blocks: [note('b')] } };
    expect([...takenIds(regions)].sort()).toEqual(['a', 'b']);
    expect([...takenIds(regions, 'info')]).toEqual(['a']);
  });
});
