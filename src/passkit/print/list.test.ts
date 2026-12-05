import { describe, expect, it } from 'vitest';
import { golden, run, SECRETS, textsOf } from './layout-data-fixtures.ts';

const slot = (more: object = {}) => ({
  type: 'list',
  over: 'sessions',
  rowH: 5,
  max: 4,
  box: { l: 2, t: 2, w: 80, h: 22 },
  row: [
    { key: 'col1', box: { l: 0, t: 0, w: 14, b: 0 }, font: 'bold' },
    { key: 'col2', box: { l: 16, t: 0, r: 0, b: 0 } },
  ],
  ...more,
});
const sessions = [
  '9:00\tOpening',
  '10:30\tKeynote',
  '12:00\tLunch',
  '13:00\tTalks',
  '15:00\tClose',
];

describe('list', () => {
  it('repeats the row template over the role, one entry per row', () => {
    const r = run(slot({ max: 3 }), { roles: { sessions } });
    expect(textsOf(r.items)).toEqual(['9:00', 'Opening', '10:30', 'Keynote', '12:00', 'Lunch']);
    const ys = r.items.flatMap((i) => (i.type === 'text' ? [i.baseline] : []));
    expect(ys[2]).toBeGreaterThan(ys[0] as number);
  });

  it('ends in +n more when the rows run out and the slot asks', () => {
    const r = run(slot({ more: true }), { roles: { sessions } });
    expect(textsOf(r.items).at(-1)).toBe('+2 more');
    expect(textsOf(r.items)).not.toContain('13:00');
    expect(textsOf(run(slot(), { roles: { sessions } }).items)).toContain('13:00');
  });

  it('draws an entry, not only +n more, when one row fits', () => {
    const r = run(slot({ more: true, box: { l: 2, t: 2, w: 80, h: 5 } }), { roles: { sessions } });
    expect(textsOf(r.items)).toEqual(['9:00', 'Opening']);
  });

  it('shows only the rows that fit the box', () => {
    const r = run(slot({ max: 40, box: { l: 2, t: 2, w: 80, h: 10 } }), { roles: { sessions } });
    expect(textsOf(r.items)).toHaveLength(4);
  });

  it('draws nothing from an empty role', () => {
    expect(run(slot(), { roles: {} }).items).toEqual([]);
  });

  it('matches the golden scene', async () => {
    await golden('list-card', run(slot({ more: true }), { roles: { sessions } }));
  });

  it.each(SECRETS)('never prints %s', (secret) => {
    for (const e of [`9:00\t${secret}`, `${secret}\tOpening`]) {
      const r = run(slot(), { roles: { sessions: ['8:00\tDoors', e] } });
      expect(textsOf(r.items).join(' ')).not.toContain(secret);
      expect(r.blanked).toContain('s');
    }
  });
});
