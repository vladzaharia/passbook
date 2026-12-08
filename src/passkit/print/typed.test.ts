import { describe, expect, it } from 'vitest';
import type { PaperSize } from '../template/paper-sizes.ts';
import { layoutFaces } from './layout.ts';
import { CODE, inputFor } from './layout-fixtures.ts';
import { INK } from './palette.ts';
import type { SceneItem } from './scene.ts';
import { PrintDesignSchema } from './schema.ts';
import type { PrintFormat } from './schema-base.ts';

const PT = 25.4 / 72;
const SIDE = ['H6K3 4V5J'];
const STACKED = ['H6K3', '4V5J'];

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

  it('prints the QuadCode as two groups of four side by side on card', () => {
    expect(typed('card-landscape', 'cr80', 40, 2).rows).toEqual(SIDE);
  });

  it('keeps one row on a strip, a half sheet and a page', () => {
    expect(typed('strip', 'atb', 120, 1).rows).toEqual(SIDE);
    expect(typed('half', 'half', 100, 1).rows).toEqual(SIDE);
    expect(typed('page', 'a4', 120, 1).rows).toEqual(SIDE);
  });

  it('stacks the two groups when the side by side row does not fit, never as one run of eight', () => {
    const { rows } = typed('card-landscape', 'cr80', 10, 2, 10, 30);
    expect(rows).toEqual(STACKED);
    for (const r of rows) expect(r.replace(' ', '')).toHaveLength(r.includes(' ') ? 8 : 4);
  });

  it('gaps the groups by one and a quarter characters, never justified', () => {
    const { lines, texts } = typed('card-landscape', 'cr80', 40, 2);
    expect(lines[0]?.words).toHaveLength(2);
    const [a, b] = texts;
    const char = (a?.width ?? 0) / 4;
    expect(((b?.x ?? 0) - ((a?.x ?? 0) + (a?.width ?? 0))) / char).toBeCloseTo(1.25, 1);
  });

  it('steps down to the typed floor before it stacks, never with an ellipsis', () => {
    const { rows, texts } = typed('card-landscape', 'cr80', 17, 2, 10, 30);
    expect(rows).toEqual(SIDE);
    for (const r of rows) expect(r).not.toContain('…');
    for (const t of texts) expect(t.size).toBeCloseTo(8 * PT, 6);
  });

  it('keeps the side by side block at the floor when nothing fits, for the design check to report', () => {
    expect(typed('card-landscape', 'cr80', 3, 2, 10, 5).rows).toEqual(SIDE);
  });

  it('never sets under the stock size, whatever the slot asks', () => {
    const { texts } = typed('card-landscape', 'cr80', 40, 2, 7);
    for (const t of texts) expect(t.size).toBeCloseTo(8 * PT, 6);
  });

  it('is set in exact ink and starts at the left edge of the slot', () => {
    const { texts } = typed('card-landscape', 'cr80', 40, 2);
    for (const t of texts) expect(t.color).toBe(INK);
    const row = texts.slice(0, 2);
    const [first, last] = [row[0], row[1]];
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
    const tight = rowGap(6);
    const roomy = rowGap(30);
    expect(roomy).toBeGreaterThan(tight);
    expect(roomy).toBeLessThanOrEqual(2 * tight);
  });

  it('never prints the full key as text', () => {
    const items =
      layoutFaces(inputFor(typedOn('card-landscape', 40, 2), 'cr80', { faces: 'front' })).faces[0]
        ?.slots[0]?.drawn.items ?? [];
    const text = items.flatMap((i) =>
      i.type === 'text' ? [i.runs.map((r) => r.text).join('')] : [],
    );
    expect(text.join('')).not.toContain(CODE.slice(0, 12));
    expect(CODE).toHaveLength(32);
  });
});
