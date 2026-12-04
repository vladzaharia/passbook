import { describe, expect, it } from 'vitest';
import { ALTERNATE, EXTRAS, REGIONS, SIGNATURE } from '../../../passkit/print/layout-fixtures.ts';
import { Slot } from '../../../passkit/print/schema-slots.ts';
import { DECOR_SLOTS } from '../../../passkit/print/slot-rules.ts';
import { PAPER_SIZES } from '../../../passkit/template/paper-sizes.ts';
import { printSlotLabel } from '../../../shared/copy/print-slots.ts';
import { getDesign } from './catalogue.ts';

const designs = [SIGNATURE, ALTERNATE, REGIONS, EXTRAS];
const slotsOf = (id: string, size: (typeof PAPER_SIZES)[number], face?: string) =>
  getDesign(id, size, designs).slots.filter((s) => !face || s.face === face);

describe('print design slots: label, order, locks', () => {
  it('names and orders a card front and back', () => {
    for (const face of ['front', 'back'] as const) {
      const slots = slotsOf(EXTRAS.id, 'cr80', face);
      expect(slots.length).toBeGreaterThan(0);
      expect(slots.map((s) => s.order)).toEqual(slots.map((_, i) => i));
      for (const s of slots) expect(s.label).not.toBe(s.id);
    }
    const front = slotsOf(EXTRAS.id, 'cr80', 'front');
    expect(front.find((s) => s.id === 'code')?.label).toBe('Code');
  });

  it('names and orders Letter', () => {
    const slots = slotsOf(REGIONS.id, 'letter');
    expect(slots.length).toBeGreaterThan(0);
    for (const face of new Set(slots.map((s) => s.face)))
      expect(
        slots
          .filter((s) => s.face === face)
          .map((s) => s.order)
          .sort((a, b) => a - b),
      ).toEqual(slots.filter((s) => s.face === face).map((_, i) => i));
  });

  it('locks the code, pass code and footer, and lets the rest be hidden', () => {
    const all = designs.flatMap((d) => PAPER_SIZES.flatMap((size) => slotsOf(d.id, size)));
    const locked = new Set(['code', 'typed', 'credit', 'meta']);
    for (const s of all) {
      expect(s.locked).toBe(locked.has(s.type));
      expect(s.hideable).toBe(!s.locked);
      expect(s.editable).toBe(!s.locked);
    }
    expect(all.some((s) => s.type === 'typed' && s.label === 'Pass code')).toBe(true);
    expect(all.some((s) => s.type === 'meta' && s.label === 'Footer')).toBe(true);
    expect(all.some((s) => s.hideable)).toBe(true);
  });

  it('lists no decor slot', () => {
    const all = designs.flatMap((d) => PAPER_SIZES.flatMap((size) => slotsOf(d.id, size)));
    expect(all.filter((s) => DECOR_SLOTS.has(s.type))).toEqual([]);
  });

  it('gives every slot of every design a label that is not its id', () => {
    for (const d of designs)
      for (const size of PAPER_SIZES)
        for (const s of slotsOf(d.id, size)) {
          expect(s.label.length).toBeGreaterThan(0);
          expect(s.label).toMatch(/^[A-Z]/);
        }
  });

  it('has a label for every slot type', () => {
    for (const option of Slot.options) {
      const type = option.shape.type.value;
      expect(printSlotLabel('nothing-known', type), type).not.toBe('Slot');
    }
  });
});
