import { describe, expect, it } from 'vitest';
import { golden, run, textsOf } from './layout-data-fixtures.ts';
import { INK } from './palette.ts';

const slot = (dir: 'h' | 'v') => ({
  type: 'fold',
  dir,
  box: dir === 'h' ? { l: 0, t: 20, w: 85, h: 4 } : { l: 40, t: 0, w: 4, h: 54 },
});

describe('fold', () => {
  it('draws a dashed line with the word Fold centred in a gap', () => {
    const r = run(slot('h'), {}, 'half');
    expect(textsOf(r.items)).toEqual(['FOLD']);
    const lines = r.items.filter((i) => i.type === 'line');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ width: 0.25, dash: [2, 1.5] });
  });

  it('labels nothing on a vertical fold', () => {
    const r = run(slot('v'), {}, 'half');
    expect(textsOf(r.items)).toEqual([]);
    expect(r.items.filter((i) => i.type === 'line')).toHaveLength(1);
  });

  it('is solid ink in mono', () => {
    const [l] = run(slot('v'), {}, 'half', { mode: 'mono' }).items;
    expect(l).toMatchObject({ color: INK });
  });

  it('matches the golden scene', async () => {
    await golden('fold-half', run(slot('h'), {}, 'half'));
  });
});
