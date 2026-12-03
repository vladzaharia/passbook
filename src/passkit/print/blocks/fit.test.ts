import { describe, expect, it } from 'vitest';
import { EMPTY, find, list, note, run, terms, withRegion } from './fit-fixtures.ts';

describe('flow', () => {
  it('fills the boxes of a region in declared order', () => {
    const { scene, events } = run('letter', { ...EMPTY, info: [list('a', 9), list('b', 9)] });
    const xs = scene.pages
      .flatMap((p) => p.items)
      .flatMap((i) => (i.type === 'text' && i.runs[0]?.text.startsWith('Row 0') ? [i.x] : []))
      .sort((p, q) => p - q);
    expect(xs.length).toBe(2);
    expect((xs[1] ?? 0) - (xs[0] ?? 0)).toBeCloseTo(66, 1);
    expect(events).toEqual([]);
  });

  it('puts the blocks of an aliased region after the target own', () => {
    const { scene, events } = run('cr80p', {
      ...EMPTY,
      details: [note('d', 'DD')],
      stub: [note('s', 'SS')],
    });
    const dd = find(scene, 'DD');
    const ss = find(scene, 'SS');
    expect(dd && ss && ss.baseline > dd.baseline).toBe(true);
    expect(ss?.x).toBeCloseTo(dd?.x ?? 0, 1);
    expect(events).toEqual([]);
  });
});

describe('ladder', () => {
  it('cuts a list from its last entries, one block at a time from the end', () => {
    const { events } = run('half', { ...EMPTY, details: [list('l', 12), list('m', 12)] });
    expect(events).toMatchInlineSnapshot(`
      [
        "r-details:m:cut=2",
      ]
    `);
  });

  it('cuts terms to its fewest lines before it moves the last block', () => {
    const { events } = run('cr80p', { ...EMPTY, details: [note('a'), terms('t'), note('c')] });
    expect(events).toMatchInlineSnapshot(`
      [
        "r-details:a:shrunk",
        "r-details:t:cut=1",
        "r-details:c:moved>r-info",
        "r-details:a:ellipsized",
        "r-details:t:ellipsized",
        "r-info:c:ellipsized",
      ]
    `);
  });

  it('moves the last block to the next region, then drops what nothing takes', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map((id) => note(id));
    expect(run('half', { ...EMPTY, details: five }).events).toMatchInlineSnapshot(`
      [
        "r-details:e:moved>r-info",
        "r-details:d:moved>r-info",
      ]
    `);
    const cutout = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => note(id));
    expect(run('letter', { ...EMPTY, cutout }).events).toMatchInlineSnapshot(`
      [
        "r-cutout:f:dropped",
        "r-cutout:a:ellipsized",
        "r-cutout:b:ellipsized",
        "r-cutout:c:ellipsized",
        "r-cutout:d:ellipsized",
        "r-cutout:e:ellipsized",
      ]
    `);
  });

  it('drops terms first from the last region', () => {
    const { events } = run('half', {
      ...EMPTY,
      details: [note('a')],
      info: [note('b')],
      foot: [note('f'), terms('t'), note('g')],
    });
    expect(events).toMatchInlineSnapshot(`
      [
        "r-foot:t:dropped",
      ]
    `);
  });

  it('never moves or drops a keep block, however late in the list', () => {
    const { events } = run('cr80p', {
      ...EMPTY,
      details: [note('a'), note('k', undefined, { keep: true }), note('c')],
    });
    expect(events.filter((e) => /^r-details:k:(moved|dropped|cut)/.test(e))).toEqual([]);
    expect(events).toMatchInlineSnapshot(`
      [
        "r-details:c:moved>r-info",
        "r-details:a:moved>r-info",
        "r-details:k:ellipsized",
        "r-info:c:moved>r-foot",
        "r-info:a:ellipsized",
        "r-foot:c:ellipsized",
      ]
    `);
  });

  it('clamps keep blocks to the region and raises overflow when they alone cannot fit', () => {
    const keep = ['k', 'k2', 'k3'].map((id) => list(id, 12, { keep: true }));
    const { events } = run('cr80p', { ...EMPTY, details: keep });
    expect(events).toMatchInlineSnapshot(`
      [
        "r-details:k:shrunk",
        "r-details:k2:shrunk",
        "r-details:k:cut=2",
        "r-details:k2:cut=1",
        "r-details:k3:moved>r-info",
        "r-info:k3:shrunk",
        "r-info:k3:cut=4",
      ]
    `);
  });
});

describe('region settings', () => {
  const two = [note('a', 'AAA'), note('b', 'BBB')];
  const gapOf = (gap: number) => {
    const { scene } = run(
      'letter',
      { ...EMPTY, details: two },
      withRegion('page', 'r-details', { gap }),
    );
    return (find(scene, 'BBB')?.baseline ?? 0) - (find(scene, 'AAA')?.baseline ?? 0);
  };
  it('spaces blocks by the region gap', () => {
    expect(gapOf(8) - gapOf(2)).toBeCloseTo(6, 2);
  });

  it('centres text in a centred box', () => {
    const left = find(run('letter', { ...EMPTY, details: [note('a', 'AAA')] }).scene, 'AAA');
    const mid = find(
      run(
        'letter',
        { ...EMPTY, details: [note('a', 'AAA')] },
        withRegion('page', 'r-details', { align: ['center'] }),
      ).scene,
      'AAA',
    );
    expect(mid && left && mid.x > left.x + 10).toBe(true);
  });

  it('flows into a second column, and falls back to one when a column would be too narrow', () => {
    const four = ['a', 'b', 'c', 'd'].map((id) => list(id, 9));
    const xs = (columns: number) => {
      const { scene } = run(
        'letter',
        { ...EMPTY, details: four },
        withRegion('page', 'r-details', { columns }),
      );
      return new Set(
        scene.pages
          .flatMap((p) => p.items)
          .flatMap((i) =>
            i.type === 'text' && i.runs[0]?.text.startsWith('Row 0') ? [Math.round(i.x)] : [],
          ),
      );
    };
    expect(xs(2).size).toBe(2);
    expect(xs(1).size).toBe(1);
    const narrow = withRegion('page', 'r-details', {
      columns: 2,
      boxes: [{ l: 12, t: 48, w: 40, h: 80 }],
    });
    const n = run('letter', { ...EMPTY, details: four }, narrow).scene;
    expect(n.pages.flatMap((p) => p.items).length).toBeGreaterThan(0);
  });

  it('sizes text from the region base, clamped to its max', () => {
    const at = (base: number, max: number, size?: string) =>
      find(
        run(
          'letter',
          { ...EMPTY, details: [note('a', 'AAA', size ? { size } : {})] },
          withRegion('page', 'r-details', { base, max }),
        ).scene,
        'AAA',
      )?.size ?? 0;
    expect(at(10, 13)).toBeGreaterThan(at(7, 13));
    expect(at(8, 8, 'xl')).toBeCloseTo(at(8, 8, 'l'), 3);
    expect(at(8, 8, 'xl')).toBeGreaterThan(at(8, 8, 's'));
    expect(at(8, 13, 'xl')).toBeGreaterThan(at(8, 13));
  });
});
