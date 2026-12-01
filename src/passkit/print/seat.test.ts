import { describe, expect, it } from 'vitest';
import { golden, run, SECRETS, textsOf } from './layout-data-fixtures.ts';
import { INK } from './palette.ts';

const slot = (more: object = {}) => ({
  type: 'seat',
  parts: ['section', 'row', 'seat'],
  box: { l: 2, t: 2, w: 60, h: 18 },
  ...more,
});
const fields = {};
const roles = { section: 'C', row: 'F', seat: '12' };

describe('seat', () => {
  it('draws one outlined box per part with its label above the value', () => {
    const r = run(slot(), { roles, fields });
    const rects = r.items.filter((i) => i.type === 'rect');
    expect(rects).toHaveLength(3);
    for (const b of rects) expect(b).toMatchObject({ stroke: { width: 0.4, role: INK } });
    expect(textsOf(r.items)).toEqual(['SECTION', 'C', 'ROW', 'F', 'SEAT', '12']);
  });

  it('skips a part with no value', () => {
    const r = run(slot(), { roles: { row: 'F', seat: '12' } });
    expect(r.items.filter((i) => i.type === 'rect')).toHaveLength(2);
    expect(textsOf(r.items)).toEqual(['ROW', 'F', 'SEAT', '12']);
    expect(run(slot(), { roles: {} }).items).toEqual([]);
  });

  it('matches the golden scene', async () => {
    await golden('seat-card', run(slot(), { roles }));
    await golden('seat-half', run(slot(), { roles }, 'half'));
  });

  it.each(SECRETS)('never prints %s', (secret) => {
    const r = run(slot(), { roles: { ...roles, seat: secret } });
    expect(textsOf(r.items)).not.toContain(secret);
    expect(r.items.filter((i) => i.type === 'rect')).toHaveLength(2);
    expect(r.blanked).toContain('s');
  });
});
