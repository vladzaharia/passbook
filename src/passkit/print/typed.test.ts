import { describe, expect, it } from 'vitest';
import type { PaperSize } from '../template/paper-sizes.ts';
import { layoutFaces } from './layout.ts';
import { CODE, inputFor } from './layout-fixtures.ts';
import { INK } from './palette.ts';
import type { SceneItem } from './scene.ts';
import { PrintDesignSchema } from './schema.ts';
import type { PrintFormat } from './schema-base.ts';

const PT = 25.4 / 72;
const TWO = ['H6K3 4V5J W3T8 34MM', '494V M3W5 9W3W WK9J'];

/** A design holding one typed slot, so the row split is tested per stock. */
function typedOn(format: PrintFormat, w: number, lines: 1 | 2, size = 10, h = 14) {
  const face = { slots: [{ id: 'typed', type: 'typed', lines, size, box: { l: 2, t: 2, w, h } }] };
  return PrintDesignSchema.parse({
    id: 'fixture-typed',
    name: 'Typed',
    fits: { kinds: ['admission'] },
    formats: {
      [format]: format.startsWith('card')
        ? { front: face, back: face, solo: face }
        : { front: face },
    },
  });
}

function typed(
  format: PrintFormat,
  size: PaperSize,
  w: number,
  lines: 1 | 2,
  pt?: number,
  h?: number,
) {
  const input = inputFor(typedOn(format, w, lines, pt, h), size, { faces: 'front' });
  const slot = layoutFaces(input).faces[0]?.slots.find((s) => s.placed.slot.id === 'typed');
  const texts = (slot?.drawn.items ?? []).filter(
    (i): i is Extract<SceneItem, { type: 'text' }> => i.type === 'text',
  );
  const rowsAt: { y: number; words: string[] }[] = [];
  for (const t of texts) {
    const word = t.runs.map((r) => r.text).join('');
    const line = rowsAt.find((l) => Math.abs(l.y - t.baseline) < 1e-6);
    if (line) line.words.push(word);
    else rowsAt.push({ y: t.baseline, words: [word] });
  }
  const words = rowsAt.map((l) => l.words.join(' '));
  return {
    label: words[0],
    labelAt: rowsAt[0],
    labelX: texts[0]?.x,
    rows: words.slice(1),
    texts: texts.slice(1),
    lines: rowsAt.slice(1),
  };
}

describe('typed print code', () => {
  it('sits under the label Pass code, in caps', () => {
    expect(typed('card-landscape', 'cr80', 40, 2).label).toBe('PASS CODE');
  });

  it('prints in groups of 4 in two rows on card', () => {
    expect(typed('card-landscape', 'cr80', 40, 2).rows).toEqual([
      'H6K3 4V5J W3T8 34MM',
      '494V M3W5 9W3W WK9J',
    ]);
  });

  it('keeps two rows on a strip, even when one would fit', () => {
    expect(typed('strip', 'atb', 120, 1).rows).toEqual(TWO);
  });

  it('prints one row of eight only when the box cannot take two rows', () => {
    const one = ['H6K3 4V5J W3T8 34MM 494V M3W5 9W3W WK9J'];
    expect(typed('half', 'half', 100, 1).rows).toEqual(TWO);
    expect(typed('page', 'a4', 120, 1).rows).toEqual(TWO);
    // Label, a gap and one row fit; a second row does not.
    expect(typed('page', 'a4', 120, 1, 10, 9).rows).toEqual(one);
  });

  it('gaps the groups by one and a quarter characters, never justified', () => {
    const { lines } = typed('card-landscape', 'cr80', 40, 2);
    for (const l of lines.slice(0, 1)) expect(l.words).toHaveLength(4);
    const { texts } = typed('card-landscape', 'cr80', 40, 2);
    const [a, b] = texts;
    const char = (a?.width ?? 0) / 4;
    expect(((b?.x ?? 0) - ((a?.x ?? 0) + (a?.width ?? 0))) / char).toBeCloseTo(1.25, 1);
  });

  it('breaks after four groups on paper below 72 mm or when the slot asks for two lines', () => {
    expect(typed('half', 'half', 70, 1).rows).toEqual(TWO);
    expect(typed('page', 'a4', 100, 2).rows).toEqual(TWO);
  });

  it('steps down to the typed floor, then four rows of two groups, never ragged or with an ellipsis', () => {
    const { rows, texts } = typed('card-landscape', 'cr80', 20, 2, 10, 30);
    expect(rows).toEqual(['H6K3 4V5J', 'W3T8 34MM', '494V M3W5', '9W3W WK9J']);
    for (const r of rows) expect(r).not.toContain('…');
    for (const t of texts) expect(t.size).toBeCloseTo(8 * PT, 6);
  });

  it('keeps the 4 x 2 block at the floor when nothing fits, for the design check to report', () => {
    expect(typed('card-landscape', 'cr80', 12, 2, 10, 30).rows).toEqual(TWO);
  });

  it('never sets under the stock size, whatever the slot asks', () => {
    const { texts } = typed('card-landscape', 'cr80', 40, 2, 7);
    for (const t of texts) expect(t.size).toBeCloseTo(8 * PT, 6);
  });

  it('is set in exact ink and starts at the left edge of the slot', () => {
    const { texts } = typed('card-landscape', 'cr80', 40, 2);
    for (const t of texts) expect(t.color).toBe(INK);
    const row = texts.slice(0, 4);
    const [first, last] = [row[0], row[3]];
    expect(first?.x).toBeCloseTo(2, 6);
    expect((last?.x ?? 0) + (last?.width ?? 0)).toBeLessThanOrEqual(2 + 40);
  });

  it('sets the label on the same left edge as the code', () => {
    const t = typed('card-landscape', 'cr80', 40, 2);
    expect(t.labelX).toBeCloseTo(2, 6);
    expect(t.texts[0]?.x).toBeCloseTo(2, 6);
  });

  it('opens the label gap with spare height, at most to double', () => {
    const rowGap = (h: number) => {
      const t = typed('card-landscape', 'cr80', 40, 2, 7, h);
      return (t.lines[0]?.y ?? 0) - (t.labelAt?.y ?? 0);
    };
    const tight = rowGap(9);
    const roomy = rowGap(30);
    expect(roomy).toBeGreaterThan(tight);
    expect(roomy).toBeLessThanOrEqual(2 * tight);
  });

  it('prints the whole code, whatever its length', () => {
    const input = inputFor(typedOn('card-landscape', 40, 2), 'cr80', {
      faces: 'front',
      code: { value: 'AB12CD', draw: () => ({ drawing: 'qr', modules: 25 }) },
      credentials: { printCode: 'AB12CD' },
    });
    const items = layoutFaces(input).faces[0]?.slots[0]?.drawn.items ?? [];
    const rows = items.flatMap((i) =>
      i.type === 'text' ? [i.runs.map((r) => r.text).join('')] : [],
    );
    expect(rows.slice(1)).toEqual(['AB12', 'CD']);
    expect(CODE).toHaveLength(32);
  });
});
