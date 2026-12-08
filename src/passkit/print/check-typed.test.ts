import { describe, expect, it } from 'vitest';
import { checkDesign } from './check.ts';
import { ALTERNATE, EVERY, PARTS, REGIONS, SIGNATURE } from './layout-fixtures.ts';
import { type PrintDesign, type PrintDesignInput, PrintDesignSchema } from './schema.ts';

const ground = { id: 'bg', type: 'fill', role: 'paper', box: { l: 0, t: 0, r: 0, b: 0 } };
const code = { id: 'code', type: 'code', symbology: 'qr', box: { r: 4, w: 30, t: 4, h: 30 } };

function solo(typed: object, more: unknown[] = []): PrintDesign {
  return PrintDesignSchema.parse({
    id: 'test-solo',
    name: 'Solo',
    fits: { kinds: ['admission'] },
    formats: {
      'card-landscape': {
        solo: { slots: [ground, code, { id: 'typed', type: 'typed', ...typed }, ...more] },
      },
    },
  } as PrintDesignInput);
}

/** Region declarations have their own tests (`check-regions.test.ts`). */
const codes = (d: PrintDesign) =>
  checkDesign(d, { motifs: new Set(), parts: PARTS })
    .map((i) => i.code)
    .filter((c) => !c.startsWith('PRINT_REGION_'));

describe('the typed code box', () => {
  it('holds the QuadCode at the card floor of 8 pt', () => {
    expect(codes(solo({ lines: 2, size: 8, box: { r: 4, w: 36, b: 4, h: 12 } }))).toEqual([]);
  });

  it('is refused under the stock floor or too narrow for one group at it', () => {
    expect(codes(solo({ lines: 2, size: 7, box: { r: 4, w: 36, b: 4, h: 12 } }))).toContain(
      'PRINT_TYPED',
    );
    expect(codes(solo({ lines: 2, size: 8, box: { r: 4, w: 6, b: 4, h: 12 } }))).toContain(
      'PRINT_TYPED',
    );
    expect(codes(solo({ lines: 2, size: 8, box: { r: 4, w: 36, b: 4, h: 4 } }))).toContain(
      'PRINT_TYPED',
    );
  });
});

describe('the narrow typed box', () => {
  it('passes stacked as two rows of one group when it is tall enough, and is refused when it is not', () => {
    expect(codes(solo({ lines: 2, size: 8, box: { l: 4, w: 10, b: 4, h: 26 } }))).toEqual([]);
    expect(codes(solo({ lines: 2, size: 8, box: { l: 4, w: 10, b: 4, h: 9 } }))).toContain(
      'PRINT_TYPED',
    );
  });
});

describe('a stack', () => {
  const stack = (member: string) => [
    {
      id: 'column',
      type: 'stack',
      from: 'top',
      items: [{ slot: member }],
      box: { l: 4, t: 4, w: 40, h: 40 },
    },
  ];

  it('never holds the door code or the typed code', () => {
    const typed = { lines: 2, size: 8, box: { r: 4, w: 36, b: 4, h: 12 } };
    expect(codes(solo(typed, stack('code')))).toContain('PRINT_STACK');
    expect(codes(solo(typed, stack('typed')))).toContain('PRINT_STACK');
  });
});

describe('the fixture designs', () => {
  it.each([
    ['signature', SIGNATURE],
    ['alternate', ALTERNATE],
    ['every', EVERY],
    ['regions', REGIONS],
  ] as const)('%s passes checkDesign', (_, design) => {
    expect(checkDesign(design, { motifs: new Set(['rosette']), parts: PARTS })).toEqual([]);
  });
});

describe('the gauge', () => {
  const gauge = {
    id: 'g',
    type: 'gauge',
    shape: 'bar',
    from: 'start',
    to: 'end',
    role: 'accent',
    box: { l: 4, t: 4, w: 40, h: 6 },
  };
  const withScale = { ...gauge, scale: 'month' };

  it('passes with a scale', () => {
    expect(
      codes(solo({ lines: 2, size: 8, box: { r: 4, w: 36, b: 4, h: 12 } }, [withScale])),
    ).toEqual([]);
  });

  it('is refused without a scale, and never reads the issue time', () => {
    const typed = { lines: 2, size: 8, box: { r: 4, w: 36, b: 4, h: 12 } };
    const bare = solo(typed, [withScale]);
    const face = bare.formats['card-landscape']?.solo as unknown as { slots: { type: string }[] };
    const slots = face.slots;
    const g = slots.find((s) => s.type === 'gauge') as unknown as { scale?: string; from: string };
    g.scale = undefined;
    expect(codes(bare)).toContain('PRINT_GAUGE');
    g.scale = 'month';
    g.from = 'issued';
    expect(codes(bare)).toContain('PRINT_GAUGE');
  });
});
