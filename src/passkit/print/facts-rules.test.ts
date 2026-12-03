import { describe, expect, it } from 'vitest';
import { checkDesign } from './check.ts';
import { DOT_MM } from './check-types.ts';
import { designOf, run, textsOf } from './layout-data-fixtures.ts';
import { ASCENT } from './layout-types.ts';
import type { SceneItem, SceneLine, SceneText } from './scene.ts';

const slot = (more: object = {}) => ({
  type: 'facts',
  bind: { role: 'facts' },
  box: { l: 2, t: 2, w: 80, h: 40 },
  rules: 'rows',
  columns: 2,
  ...more,
});
const roles = { facts: ['Doors\n7 pm', 'Gate\nNorth', 'Age\n18+', 'Bag\nSmall only'] };
const lines = (items: SceneItem[]) => items.filter((i): i is SceneLine => i.type === 'line');
const texts = (items: SceneItem[]) => items.filter((i): i is SceneText => i.type === 'text');
const hRules = (items: SceneItem[]) => lines(items).filter((l) => l.y1 === l.y2);
const vRules = (items: SceneItem[]) => lines(items).filter((l) => l.x1 === l.x2);
/** A text item's box: its line height from the top of the ascent. */
const box = (t: SceneText) => ({
  top: t.baseline - ASCENT * t.size,
  bottom: t.baseline - ASCENT * t.size + t.size,
});
const crosses = (items: SceneItem[]) =>
  lines(items).filter((l) =>
    texts(items).some((t) => {
      const b = box(t);
      if (l.y1 === l.y2)
        return (
          l.y1 + l.width / 2 > b.top &&
          l.y1 - l.width / 2 < b.bottom &&
          l.x2 > t.x &&
          l.x1 < t.x + t.width
        );
      return (
        l.x1 + l.width / 2 > t.x &&
        l.x1 - l.width / 2 < t.x + t.width &&
        l.y2 > b.top &&
        l.y1 < b.bottom
      );
    }),
  );

describe('facts rules', () => {
  it('draws the facts with a rule between rows and none through text', () => {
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
    expect(hRules(r.items)).toHaveLength(1);
    expect(vRules(r.items)).toHaveLength(0);
    expect(crosses(r.items)).toEqual([]);
    const page = r.scene.pages[0]?.items ?? [];
    expect(lines(page).length).toBe(1);
    expect(crosses(page)).toEqual([]);
  });

  it('puts the rule on the row boundary for 1-line and 2-line values', () => {
    const one = run(slot(), { roles });
    const two = run(slot({ box: { l: 2, t: 2, w: 40, h: 40 } }), {
      roles: { facts: ['A\nHL-482 / 13 and a longer value that wraps', 'B\nx', 'C\ny', 'D\nz'] },
    });
    for (const r of [one, two]) {
      const [rule] = hRules(r.items);
      const ts = texts(r.items);
      const above = ts.filter((t) => t.baseline < (rule as SceneLine).y1);
      const below = ts.filter((t) => t.baseline > (rule as SceneLine).y1);
      const bottom = Math.max(...above.map((t) => box(t).bottom));
      const top = Math.min(...below.map((t) => box(t).top));
      // Equal clearance on both sides: the rule is on the boundary, padding each way.
      expect((rule as SceneLine).y1 - bottom).toBeCloseTo(top - (rule as SceneLine).y1, 1);
      expect(crosses(r.items)).toEqual([]);
    }
    expect(
      texts(two.items).filter((t) => t.baseline < (hRules(two.items)[0] as SceneLine).y1).length,
    ).toBeGreaterThan(
      texts(one.items).filter((t) => t.baseline < (hRules(one.items)[0] as SceneLine).y1).length,
    );
  });

  it('reports the real table height, with the frame inside it', () => {
    const r = run(slot({ frame: true }), { roles });
    const ys = hRules(r.items).map((l) => l.y1);
    expect(ys).toHaveLength(3);
    const h =
      (ys[2] as number) +
      (hRules(r.items)[2] as SceneLine).width / 2 -
      (ys[0] as number) +
      (hRules(r.items)[0] as SceneLine).width / 2;
    const placed = run(slot({ frame: true, box: { l: 2, t: 2, w: 80, h: 40 } }), { roles });
    expect(h).toBeLessThan(40);
    expect(placed.items).toEqual(r.items);
  });

  it('cells draw the column rules and the frame', () => {
    const r = run(slot({ rules: 'cells', frame: true, columns: 2 }), { roles });
    expect(hRules(r.items)).toHaveLength(3);
    expect(vRules(r.items)).toHaveLength(3);
    expect(crosses(r.items)).toEqual([]);
    const bare = run(slot({ rules: 'cells', columns: 2 }), { roles });
    expect(hRules(bare.items)).toHaveLength(1);
    expect(vRules(bare.items)).toHaveLength(1);
  });

  it('prints every rule #000000 in mono', () => {
    const r = run(slot({ rules: 'cells', frame: true, ruleRole: 'accent' }), { roles }, 'cr80', {
      ink: 'mono',
    });
    expect(lines(r.items).length).toBeGreaterThan(0);
    for (const l of lines(r.items)) expect(l.color).toBe('#000000');
  });

  it('snaps a card rule to whole dots', () => {
    for (const ruleWeight of [0.2, 0.3, undefined]) {
      const r = run(slot({ ruleWeight }), { roles });
      for (const l of lines(r.items)) {
        expect(l.width / DOT_MM).toBeCloseTo(Math.round(l.width / DOT_MM), 6);
        expect(l.width).toBeGreaterThan(0);
      }
    }
  });

  it('never wraps inside a number or a code', () => {
    const facts = ['Seat\nHL-482 / 13', 'Gate\nNorth', 'Row\n12', 'Zone\nGeneral admission'];
    for (const size of ['cr80', 'half'] as const) {
      const r = run(
        slot({ rules: 'cells', columns: 4, box: { l: 2, t: 2, w: 80, h: 40 } }),
        { roles: { facts } },
        size,
      );
      const all = textsOf(r.items);
      for (const w of ['HL-482', '13'])
        expect(all.some((t) => t.split(' ').includes(w))).toBe(true);
      expect(all.join('|')).not.toContain('…');
      expect(texts(r.items).every((t) => t.runs.length > 0)).toBe(true);
      expect(all.join('|')).not.toContain('HL-4|');
    }
  });

  it('plain facts still cut a long value mid-word, which the table avoids', () => {
    const facts = ['Seat\nHL-482 / 13', 'Zone\nGeneral admission'];
    const plain = { ...slot({ columns: 2, box: { l: 2, t: 2, w: 30, h: 40 } }), rules: undefined };
    expect(textsOf(run(plain, { roles: { facts } }, 'half').items).join('|')).toContain('…');
    const ruled = run(
      slot({ columns: 2, box: { l: 2, t: 2, w: 30, h: 40 } }),
      { roles: { facts } },
      'half',
    );
    expect(textsOf(ruled.items).join('|')).not.toContain('…');
  });

  it('leaves the plain facts untouched without the option', () => {
    const { rules: _, ...plain } = slot();
    expect(lines(run(plain, { roles }).items)).toEqual([]);
  });

  it('checkDesign refuses what the card cannot print', () => {
    const issues = (more: object) =>
      checkDesign(designOf([{ id: 's', ...slot(more) }]))
        .filter((i) => i.code === 'PRINT_FACTS_RULE')
        .map((i) => i.detail);
    expect(issues({})).toEqual([]);
    expect(issues({ ruleWeight: 0.1 }).every((d) => d.includes('card floor'))).toBe(true);
    expect(issues({ ruleWeight: 0.1 })).not.toEqual([]);
    expect(issues({ ruleWeight: 0.3, pad: 0.1 })).not.toEqual([]);
    expect(issues({ rules: undefined, frame: true })).not.toEqual([]);
  });
});
