/** Test inputs for the drawn slots: a card design built from the slots under test, and the real motif library. */
import { PRINT_MOTIFS } from '../../generated/print-designs.ts';
import { CODE, inputFor } from './layout-fixtures.ts';
import type { LayoutInput } from './layout-types.ts';
import { type PrintDesign, type PrintDesignInput, PrintDesignSchema } from './schema.ts';

export const MOTIFS = new Map(PRINT_MOTIFS.map((m) => [m.id, m]));
export const ISSUED = '2026-11-19T01:02:00Z';
export const TIMES = {
  start: Date.parse('2026-11-18T00:00:00Z'),
  end: Date.parse('2026-11-20T00:00:00Z'),
};
const all = { l: 0, t: 0, r: 0, b: 0 };

/** One card design with `front`, `back` and `solo` slots on a plain ground. */
export function cardWith(front: object[], back: object[] = [], solo: object[] = []): PrintDesign {
  return PrintDesignSchema.parse({
    id: 'fixture-drawn',
    name: 'Drawn slots',
    fits: { kinds: ['admission'] },
    formats: {
      'card-landscape': {
        front: { slots: [{ id: 'bg', type: 'fill', role: 'bg', bleed: true, box: all }, ...front] },
        back: { slots: [{ id: 'ground', type: 'fill', role: 'paper', box: all }, ...back] },
        solo: { slots: [{ id: 'ground', type: 'fill', role: 'paper', box: all }, ...solo] },
      },
    },
  } as PrintDesignInput);
}

export function drawnInput(
  design: PrintDesign,
  over: Partial<LayoutInput<string>> = {},
): LayoutInput<string> {
  const base = inputFor(design, 'cr80');
  return {
    ...base,
    motifs: MOTIFS,
    content: { ...base.content, times: TIMES },
    issued: { n: 1, at: ISSUED, zone: 'Pacific/Auckland' },
    second: {
      draw: (sym, value) => ({
        drawing: `${sym}:${value}`,
        modules: sym === 'qr' ? 29 : 60,
      }),
    },
    links: { orgSite: 'https://harbour.example/visit', claimBase: 'https://passbook.mobile' },
    ...over,
  };
}

export { CODE };
