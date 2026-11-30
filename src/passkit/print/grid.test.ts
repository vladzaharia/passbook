import { describe, expect, it } from 'vitest';
import { golden, run, textsOf } from './layout-data-fixtures.ts';
import { weekTokens } from './layout-state.ts';
import { INK } from './palette.ts';

const slot = (state?: object, more: object = {}) => ({
  type: 'grid',
  cols: 5,
  rows: 2,
  gap: 1,
  box: { l: 2, t: 2, w: 40, h: 12 },
  ...(state ? { state } : {}),
  ...more,
});
const styles = {
  on: { fill: 'ink' },
  off: { stroke: 'ink' },
  filled: { fill: 'accent' },
  slashed: { stroke: 'ink', mark: 'ink' },
  struck: { stroke: 'ink', mark: 'fg' },
};
const kinds = (r: ReturnType<typeof run>) => r.items.map((i) => i.type);

describe('grid', () => {
  it('draws cols x rows solid ink cells with no state', () => {
    const r = run(slot());
    expect(r.items).toHaveLength(10);
    expect(r.items.every((i) => i.type === 'rect')).toBe(true);
  });

  it('mask: tokens say which cells are on, row-major', () => {
    const tokens = ['on', 'off', 'on', 'off', 'on', 'off', 'on', 'off', 'on', 'off'];
    const r = run(slot({ from: 'schedule', styles: { on: { fill: 'ink' } } }), {
      states: { schedule: tokens },
    });
    // `off` has no style: only the five `on` cells draw.
    expect(r.items).toHaveLength(5);
    const xs = r.items.flatMap((i) => (i.type === 'rect' ? [i.x] : []));
    expect(xs[1]).toBeGreaterThan(xs[0] as number);
  });

  it('draws a 7 x 24 week from a schedule', () => {
    const week = Array.from({ length: 7 }, (_, d) =>
      Array.from({ length: 24 }, (_, h) => d < 5 && h >= 9 && h < 17),
    );
    const r = run(
      slot(
        { from: 'schedule', styles: { on: { fill: 'ink' } } },
        { cols: 24, rows: 7, gap: 0.3, box: { l: 2, t: 2, w: 80, h: 20 } },
      ),
      { states: { schedule: weekTokens(week) } },
    );
    expect(r.items).toHaveLength(5 * 8);
  });

  it('filled: a count marks that many cells, the rest are empty', () => {
    const r = run(slot({ from: 'uses', styles }), { roles: { uses: '3 of 10 used' } });
    const rects = r.items.filter((i) => i.type === 'rect');
    expect(rects).toHaveLength(10);
    expect(rects.filter((i) => i.stroke === undefined)).toHaveLength(3);
    expect(kinds(r)).not.toContain('line');
  });

  it('slashed: with no filled style a count slashes the cells', () => {
    const { filled: _, ...rest } = styles;
    const r = run(slot({ from: 'uses', styles: rest }), { roles: { uses: '4' } });
    expect(kinds(r).filter((k) => k === 'line')).toHaveLength(4);
  });

  it('struck: a line through the middle of each struck cell', () => {
    const r = run(slot({ from: 'days', styles }), {
      states: { days: ['on', 'struck', 'on', 'struck', 'on', 'on', 'on', 'on', 'on', 'on'] },
    });
    const lines = r.items.filter((i) => i.type === 'line');
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(l.y1).toBe(l.y2);
  });

  it('treats an unknown token as off', () => {
    const r = run(slot({ from: 'days', styles: { on: { fill: 'ink' } } }), {
      states: { days: ['on', 'bogus'] },
    });
    expect(r.items).toHaveLength(1);
  });

  it('keeps ink in mono', () => {
    const r = run(slot(), {}, 'cr80', { mode: 'mono' });
    for (const i of r.items) expect(i).toMatchObject({ fill: INK });
  });

  it('draws its own label above the cells', () => {
    const r = run(slot({ from: 'uses', styles }, { label: 'at-print' }), { roles: { uses: '3' } });
    expect(textsOf(r.items)).toEqual(['AT PRINT']);
    const top = Math.min(...r.items.flatMap((i) => (i.type === 'rect' ? [i.y] : [])));
    const text = r.items.find((i) => i.type === 'text');
    expect(text?.type === 'text' && text.baseline).toBeLessThan(top);
  });

  it('takes no count from a role that is not a count', () => {
    const r = run(slot({ from: 'days', styles }), { roles: { days: ['Sat 1 Jun', 'Sun 2 Jun'] } });
    expect(r.items.filter((i) => i.type === 'line')).toHaveLength(0);
    expect(r.items.filter((i) => i.type === 'rect' && i.stroke === undefined)).toHaveLength(0);
  });

  it('matches the golden scene', async () => {
    await golden('grid-uses', run(slot({ from: 'uses', styles }), { roles: { uses: '3' } }));
  });
});
