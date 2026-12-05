import { describe, expect, it } from 'vitest';
import { golden, run, SECRETS, textsOf } from './layout-data-fixtures.ts';

const slot = (more: object = {}) => ({
  type: 'facts',
  bind: { role: 'facts' },
  box: { l: 2, t: 2, w: 80, h: 20 },
  ...more,
});
const roles = { facts: ['Doors\n7 pm', 'Gate\nNorth', 'Age\n18+', 'Bag\nSmall only'] };

describe('facts', () => {
  it('puts each label above its value, three to a row', () => {
    const r = run(slot(), { roles });
    expect(textsOf(r.items)).toEqual([
      'DOORS',
      '7 pm',
      'GATE',
      'North',
      'AGE',
      '18+',
      'BAG',
      'Small only',
    ]);
    const ys = r.items.flatMap((i) => (i.type === 'text' ? [i.baseline] : []));
    expect(ys[0]).toBeLessThan(ys[1] as number);
    expect(ys[6]).toBeGreaterThan(ys[0] as number);
  });

  it('takes columns and max from the slot', () => {
    const r = run(slot({ columns: 2, max: 2 }), { roles });
    expect(textsOf(r.items)).toEqual(['DOORS', '7 pm', 'GATE', 'North']);
  });

  it('fills max with entries the guard let through', () => {
    const r = run(slot({ max: 2 }), {
      roles: { facts: [`Ref\n${SECRETS[1]}`, 'Doors\n7 pm', 'Gate\nNorth'] },
    });
    expect(textsOf(r.items)).toEqual(['DOORS', '7 pm', 'GATE', 'North']);
  });

  it('draws a bare entry as a value alone', () => {
    expect(textsOf(run(slot(), { roles: { facts: ['Free parking'] } }).items)).toEqual([
      'Free parking',
    ]);
  });

  it('drops rows that do not fit, and draws nothing from an empty role', () => {
    expect(
      textsOf(run(slot({ columns: 1, box: { l: 2, t: 2, w: 80, h: 9 } }), { roles }).items),
    ).toHaveLength(2);
    expect(run(slot(), { roles: {} }).items).toEqual([]);
  });

  it('matches the golden scene', async () => {
    await golden('facts-card', run(slot(), { roles }));
    await golden('facts-half', run(slot(), { roles }, 'half'));
  });

  it.each(SECRETS)('never prints %s', (secret) => {
    for (const facts of [[`Ref\n${secret}`], [`${secret}\nOpen`], [`Ref ${secret}`]]) {
      const r = run(slot(), { roles: { facts } });
      expect(r.items).toEqual([]);
      expect(r.blanked).toContain('s');
    }
  });
});
