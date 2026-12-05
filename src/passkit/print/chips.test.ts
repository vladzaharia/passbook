import { describe, expect, it } from 'vitest';
import { golden, run, SECRETS, textsOf } from './layout-data-fixtures.ts';

const slot = (more: object = {}) => ({
  type: 'chips',
  bind: { role: 'days' },
  box: { l: 2, t: 2, w: 60, h: 14 },
  ...more,
});
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const styles = { on: { stroke: 'ink' }, struck: { stroke: 'ink', mark: 'ink' } };

describe('chips', () => {
  it('draws one outlined chip per entry, in order', () => {
    const r = run(slot(), { roles: { days } });
    expect(textsOf(r.items)).toEqual(days);
    expect(r.items.filter((i) => i.type === 'rect')).toHaveLength(5);
  });

  it('wraps to a new row inside the box and drops what does not fit', () => {
    const many = Array.from({ length: 12 }, (_, i) => `Pass ${i + 1}`);
    const r = run(slot({ box: { l: 2, t: 2, w: 40, h: 11 } }), { roles: { days: many } });
    const ys = new Set(r.items.flatMap((i) => (i.type === 'rect' ? [i.y] : [])));
    expect(ys.size).toBeLessThanOrEqual(2);
    expect(textsOf(r.items).length).toBeLessThan(12);
  });

  it('honours max', () => {
    expect(textsOf(run(slot({ max: 2 }), { roles: { days } }).items)).toEqual(['Mon', 'Tue']);
  });

  it('fills max with chips the guard let through', () => {
    const r = run(slot({ max: 2 }), { roles: { days: [SECRETS[1], 'Mon', 'Tue', 'Wed'] } });
    expect(textsOf(r.items)).toEqual(['Mon', 'Tue']);
  });

  it('struck: a state draws a line through the chip', () => {
    const r = run(slot({ state: { from: 'days', styles } }), {
      roles: { days },
      states: { days: ['on', 'struck', 'on', 'struck', 'on'] },
    });
    expect(r.items.filter((i) => i.type === 'line')).toHaveLength(2);
  });

  it('filled: a count fills that many chips', () => {
    const r = run(
      slot({
        state: { from: 'uses', styles: { filled: { fill: 'accent' }, off: { stroke: 'ink' } } },
      }),
      {
        roles: { days, uses: '2' },
      },
    );
    const fills = r.items.filter((i) => i.type === 'rect' && i.stroke === undefined);
    expect(fills).toHaveLength(2);
  });

  it('draws its own label above the chips', () => {
    const r = run(slot({ label: 'at-print' }), { roles: { days } });
    expect(textsOf(r.items)).toEqual(['AT PRINT', ...days]);
  });

  it('mono: a filled chip is outlined paper with ink text', () => {
    const r = run(
      slot({ state: { from: 'days', styles: { on: { fill: 'accent' } } } }),
      { roles: { days }, states: { days: ['on', 'on'] } },
      'cr80',
      { ink: 'mono' },
    );
    const rects = r.items.flatMap((i) => (i.type === 'rect' ? [i] : []));
    expect(rects.length).toBeGreaterThan(0);
    for (const i of rects) {
      expect(i.fill).not.toBe('#000000');
      expect(i.stroke).toBeDefined();
    }
  });

  it('draws nothing from an empty role', () => {
    expect(run(slot(), { roles: {} }).items).toEqual([]);
  });

  it('matches the golden scene', async () => {
    await golden(
      'chips-days',
      run(slot({ state: { from: 'days', styles } }), {
        roles: { days },
        states: { days: ['on', 'on', 'struck', 'on', 'on'] },
      }),
    );
  });

  it.each(SECRETS)('never prints %s', (secret) => {
    const r = run(slot(), { roles: { days: ['Mon', secret] } });
    expect(textsOf(r.items)).not.toContain(secret);
    expect(textsOf(r.items).join('')).not.toContain(secret);
    expect(r.blanked).toContain('s');
  });
});
