import { describe, expect, it } from 'vitest';
import { checkDesign } from './check.ts';
import { DOT_MM } from './check-types.ts';
import { layoutFaces } from './layout.ts';
import { designOf, run, textsOf } from './layout-data-fixtures.ts';
import { RULE_PAD, ruleWeight } from './layout-facts-rules.ts';
import { inputFor } from './layout-fixtures.ts';
import { LABEL_GAP } from './layout-text.ts';
import { ASCENT, PT } from './layout-types.ts';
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

/** The slot laid out alone: its items, its reported height and where it starts. */
function laid(more: object, size: 'cr80' | 'half') {
  const input = inputFor(designOf([{ id: 's', ...more }]), size, { faces: 'front' });
  const content = { ...input.content, roles: { ...input.content.roles, ...roles } };
  const p = layoutFaces({ ...input, content }).faces[0]?.slots.find(
    (x) => x.placed.slot.id === 's',
  );
  return { items: p?.drawn?.items ?? [], h: p?.drawn?.h ?? 0, y: p?.placed.rect.y ?? 0 };
}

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

  it('puts every rule, the baselines and the reported height where the measured rows say', () => {
    const r = laid(slot({ frame: true }), 'half');
    const [lab, val] = texts(r.items);
    // One row: label line + gap + one value line, from the measured sizes; pad and weight are the half defaults.
    const c = (lab as SceneText).size + LABEL_GAP.half + (val as SceneText).size;
    const pad = RULE_PAD.half;
    const w = ruleWeight(slot() as Parameters<typeof ruleWeight>[0], 'half');
    const e0 = r.y + w / 2;
    const e1 = e0 + c + 2 * pad + w;
    const e2 = e1 + c + 2 * pad + w;
    expect(
      hRules(r.items)
        .map((l) => l.y1)
        .sort((x, y) => x - y),
    ).toEqual([e0, e1, e2].map((y) => expect.closeTo(y, 6)));
    expect(box(lab as SceneText).top).toBeCloseTo(e0 + w / 2 + pad, 6);
    expect(r.h).toBeCloseTo(e2 + w / 2 - r.y, 6);
  });

  it('starts a block stacked below at the table bottom', () => {
    const f = laid(slot({ frame: true }), 'half');
    const [lab, val] = texts(f.items);
    const c = (lab as SceneText).size + LABEL_GAP.half + (val as SceneText).size;
    const rowH =
      c + 2 * RULE_PAD.half + ruleWeight(slot() as Parameters<typeof ruleWeight>[0], 'half');
    const tableH = 2 * rowH + ruleWeight(slot() as Parameters<typeof ruleWeight>[0], 'half');
    const stack = { id: 'st', type: 'stack', from: 'top', items: [{ slot: 's' }, { slot: 't' }] };
    const text = {
      id: 't',
      type: 'text',
      bind: { role: 'below' },
      font: 'regular',
      size: [10, 10],
      colour: 'ink',
      lines: 1,
      box: { l: 2, t: 2, w: 80, h: 10 },
    };
    const input = inputFor(
      designOf([{ id: 's', ...slot({ frame: true }) }, text, { ...stack, box: slot().box }]),
      'half',
      { faces: 'front' },
    );
    const content = {
      ...input.content,
      roles: { ...input.content.roles, ...{ facts: roles.facts, below: ['Below'] } },
    };
    const st = layoutFaces({ ...input, content }).faces[0]?.slots.find(
      (x) => x.placed.slot.id === 'st',
    );
    const y = (st?.placed.rect.y ?? 0) + tableH;
    const groups = (st?.drawn?.items ?? []).filter((i) => i.type === 'group');
    const below = groups.at(-1);
    const t = below?.type === 'group' ? texts(below.items)[0] : undefined;
    expect((below?.type === 'group' ? below.y : 0) + (t?.baseline ?? 0)).toBeCloseTo(
      y + ASCENT * (t?.size ?? 0),
      6,
    );
  });

  it('ends a table without a frame at its last row, with no trailing pad', () => {
    const r = laid(slot(), 'half');
    const [lab, val] = texts(r.items);
    const c = (lab as SceneText).size + LABEL_GAP.half + (val as SceneText).size;
    const w = ruleWeight(slot() as Parameters<typeof ruleWeight>[0], 'half');
    const pad = RULE_PAD.half;
    expect(r.h).toBeCloseTo(w / 2 + (c + 2 * pad + w) + w / 2 + pad + c, 6);
  });

  it('reports rows the slot cannot hold; plain facts report nothing', () => {
    const tall = { roles: { facts: [...roles.facts, 'Row\n12', 'Zone\nA'] } };
    const small = { box: { l: 2, t: 2, w: 80, h: 14 } };
    const ruled = run(slot(small), tall, 'half');
    expect(textsOf(ruled.items)).toHaveLength(4);
    expect(ruled.scene.fit).toEqual([
      expect.objectContaining({ slot: 's', block: 'facts', event: 'dropped', rows: 2 }),
    ]);
    const plain = run({ ...slot(small), rules: undefined }, tall, 'half');
    expect(textsOf(plain.items).length).toBeGreaterThan(0);
    expect(plain.scene.fit).toBeUndefined();
    const fits = run(slot(), tall, 'half');
    expect(fits.scene.fit).toBeUndefined();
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
    const r = run(slot({ rules: 'cells', frame: true, ruleRole: 'bg' }), { roles }, 'cr80', {
      ink: 'mono',
    });
    expect(lines(r.items).length).toBeGreaterThan(0);
    for (const l of lines(r.items)) expect(l.color).toBe('#000000');
  });

  it('snaps a card rule, its position and the pad to whole dots', () => {
    const dots = (mm: number) => expect(mm / DOT_MM).toBeCloseTo(Math.round(mm / DOT_MM), 6);
    for (const ruleWeight of [0.2, 0.3, undefined]) {
      const r = run(slot({ ruleWeight, frame: true, rules: 'cells' }), { roles });
      for (const l of lines(r.items)) {
        dots(l.width);
        expect(l.width).toBeGreaterThan(0);
        // The rule's own edge sits on a dot, on the axis it is placed along.
        dots(l.y1 === l.y2 ? l.y1 - l.width / 2 : l.x1 - l.width / 2);
      }
      const first = texts(r.items)[0] as SceneText;
      const top = hRules(r.items).map((l) => l.y1 + l.width / 2);
      dots(box(first).top - Math.min(...top));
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

  it('shrinks a word wider than the column, then cuts it with an ellipsis on one line', () => {
    const long = 'Supercalifragilisticexpialidocious';
    for (const value of [long, `ab ${long}`]) {
      const r = run(
        slot({ columns: 1, box: { l: 2, t: 2, w: 30, h: 40 } }),
        { roles: { facts: [`Seat\n${value}`] } },
        'half',
      );
      const ts = texts(r.items);
      expect(ts).toHaveLength(2);
      const v = ts[1] as SceneText;
      expect(textsOf(r.items)[1]).toMatch(/(…|\.\.\.)$/);
      expect(v.width).toBeLessThanOrEqual(30 + 1e-6);
      expect(v.size).toBeCloseTo(7 * PT, 6);
    }
  });

  it('cuts a label longer than its column with an ellipsis on one line', () => {
    const r = run(
      slot({ columns: 2, box: { l: 2, t: 2, w: 40, h: 40 } }),
      { roles: { facts: ['Extraordinarily long heading text here\nx', 'B\ny'] } },
      'half',
    );
    const [label] = texts(r.items) as SceneText[];
    expect(textsOf(r.items)[0]).toMatch(/(…|\.\.\.)$/);
    expect(label?.width).toBeLessThanOrEqual((40 - 3) / 2 + 1e-6);
    expect(texts(r.items).filter((t) => t.baseline === label?.baseline)).toHaveLength(2);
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
    expect(issues({ ruleRole: 'accent' })).toEqual([]);
    for (const ruleRole of ['bg', 'paper']) expect(issues({ ruleRole })).not.toEqual([]);
  });
});
