import { describe, expect, it } from 'vitest';
import { B, EMPTY, find, list, note, run, withBoxes, withRegion } from './fit-fixtures.ts';

const keep = { keep: true };
const box = (h: number) => [{ l: 4, t: 26, w: 46, h }];

describe('what the org is told', () => {
  it('names a fourth keep block as demoted', () => {
    const details = ['a', 'b', 'c', 'd'].map((id) => note(id, 'Short', keep));
    const { events } = run('cr80p', { ...EMPTY, details });
    expect(events).toMatchInlineSnapshot(`
      [
        "r-details:d:demoted",
        "r-details:a:shrunk",
        "r-details:b:shrunk",
        "r-details:c:shrunk",
        "r-details:d:shrunk",
      ]
    `);
  });

  it('names the source and the target region of a move', () => {
    const design = withBoxes('card-portrait', 'back', { 'r-details': box(6) });
    const blocks = { ...EMPTY, details: [note('aa'), note('kk', 'Keep', keep), note('cc')] };
    const { scene } = run('cr80p', blocks, design);
    const moved = (scene.fit ?? []).filter((e) => e.event === 'moved');
    expect(moved.length).toBeGreaterThan(0);
    // `slot` is where the block was, `to` where it went: a block moved on again names its new source.
    for (const e of moved) expect(e.slot).not.toBe(e.to);
    expect(moved.filter((e) => e.slot === 'r-details').map((e) => [e.block, e.to])).toEqual([
      ['cc', 'r-info'],
      ['aa', 'r-info'],
    ]);
  });

  it('names a keep divider that does not fit', () => {
    const design = withBoxes('card-portrait', 'back', { 'r-details': box(5), 'r-info': box(2) });
    const blocks = {
      ...EMPTY,
      details: [note('kk', 'Keep this', keep), B({ id: 'dv', kind: 'divider', keep: true })],
    };
    expect(run('cr80p', blocks, design).events).toMatchInlineSnapshot(`
      [
        "r-details:kk:shrunk",
        "r-details:dv:overflow",
      ]
    `);
  });
});

describe('a region takes only the kinds it allows', () => {
  it('moves a disallowed kind to a region that allows it', () => {
    const design = withRegion('page', 'r-details', { allow: ['heading'] });
    const blocks = {
      ...EMPTY,
      details: [B({ id: 'h', kind: 'heading', text: 'HEAD' }), note('n', 'NOTE')],
    };
    const { scene, events } = run('letter', blocks, design);
    expect(events).toEqual(['r-details:n:moved>r-info']);
    expect(find(scene, 'NOTE')).toBeDefined();
  });

  it('drops it with an event when no later region allows it', () => {
    const design = withRegion('page', 'r-cutout', { allow: ['heading'] });
    const { scene, events } = run('letter', { ...EMPTY, cutout: [note('n', 'NOTE')] }, design);
    expect(events).toEqual(['r-cutout:n:dropped']);
    expect(find(scene, 'NOTE')).toBeUndefined();
  });
});

describe('one box or two halves', () => {
  const rows = (id: string) => list(id, 12);
  const one = withBoxes('page', 'front', { 'r-info': [{ l: 10, t: 100, w: 60, h: 60 }] });
  const two = withBoxes('page', 'front', {
    'r-info': [
      { l: 10, t: 100, w: 60, h: 30 },
      { l: 10, t: 130, w: 60, h: 30 },
    ],
  });
  it('makes the same decisions for lists that each fit a half', () => {
    const blocks = { ...EMPTY, info: [list('a', 6), list('b', 6)] };
    expect(run('letter', blocks, two).events).toEqual(run('letter', blocks, one).events);
  });

  it('differs only as a block is taller than a half: it is never split across boxes, so it is cut to one', () => {
    const blocks = { ...EMPTY, info: [rows('a'), rows('b'), rows('c')] };
    expect({
      one: run('letter', blocks, one).events,
      two: run('letter', blocks, two).events,
    }).toMatchInlineSnapshot(`
      {
        "one": [
          "r-info:b:cut=3",
          "r-info:c:cut=1",
        ],
        "two": [
          "r-info:a:cut=8",
          "r-info:b:cut=1",
          "r-info:c:cut=1",
        ],
      }
    `);
  });
});

describe('order of moved blocks', () => {
  it('keeps source order when a kept block and evicted blocks move into one region', () => {
    const design = withBoxes('page', 'front', {
      'r-lead': [{ l: 4, t: 8, w: 40, h: 2 }],
      'r-details': [{ l: 4, t: 30, w: 40, h: 90 }],
    });
    const lead = [
      note('n1', 'FIRST one'),
      list('kk', 12, keep),
      note('n3', 'THIRD one'),
      note('n4', 'FOURTH one'),
    ];
    const { scene } = run('letter', { ...EMPTY, lead }, design);
    const order = ['FIRST', 'Row 0', 'THIRD', 'FOURTH']
      .map((w) => ({ w, y: find(scene, w)?.baseline ?? Number.NaN }))
      .sort((a, b) => a.y - b.y)
      .map((q) => q.w);
    expect(order).toEqual(['FIRST', 'Row 0', 'THIRD', 'FOURTH']);
  });
});

describe('a keep divider with nothing to separate', () => {
  it('is dropped and named', () => {
    const blocks = { ...EMPTY, details: [B({ id: 'dv', kind: 'divider', keep: true })] };
    expect(run('cr80p', blocks).events).toEqual(['r-details:dv:dropped']);
  });
  it('is quiet for a divider that is not kept', () => {
    const blocks = { ...EMPTY, details: [B({ id: 'dv', kind: 'divider' })] };
    expect(run('cr80p', blocks).events).toEqual([]);
  });
});
