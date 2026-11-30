import { describe, expect, it } from 'vitest';
import { golden, run } from './layout-data-fixtures.ts';
import { INK } from './palette.ts';

const slot = (notch: boolean) => ({
  type: 'perf',
  dir: 'h',
  notch,
  box: { l: 0, t: 20, w: 85, h: 4 },
});

describe('perf', () => {
  it('draws a dashed hairline across the box', () => {
    const [l] = run(slot(false)).items;
    expect(l).toMatchObject({ type: 'line', width: 0.35, dash: [1.5, 1], x1: 0, x2: 85 });
  });

  it('adds a half-circle notch at each end', () => {
    const r = run(slot(true));
    expect(r.items.filter((i) => i.type === 'path')).toHaveLength(2);
    expect(run(slot(false)).items.filter((i) => i.type === 'path')).toHaveLength(0);
  });

  it('is solid ink in mono, where dot screens are forbidden', () => {
    const [l] = run(slot(false), {}, 'cr80', { mode: 'mono' }).items;
    expect(l).toMatchObject({ color: INK });
  });

  it('matches the golden scene', async () => {
    await golden('perf-notch', run(slot(true)));
  });
});
