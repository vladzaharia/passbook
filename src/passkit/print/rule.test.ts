import { describe, expect, it } from 'vitest';
import { golden, run } from './layout-data-fixtures.ts';

const slot = (dir: 'h' | 'v', more: object = {}) => ({
  type: 'rule',
  role: 'accent',
  weight: 0.5,
  dir,
  box: { l: 4, t: 10, w: 60, h: 2 },
  ...more,
});

describe('rule', () => {
  it('draws one line through the middle of its box', () => {
    const [l] = run(slot('h')).items;
    expect(l).toMatchObject({ type: 'line', width: 0.5, x1: 4, x2: 64, y1: 11, y2: 11 });
  });

  it('runs down a vertical box', () => {
    const [l] = run(slot('v', { box: { l: 10, t: 4, w: 2, h: 40 } })).items;
    expect(l).toMatchObject({ x1: 11, x2: 11, y1: 4, y2: 44 });
  });

  it('matches the golden scene', async () => {
    await golden('rule-card', run(slot('h')));
  });
});
