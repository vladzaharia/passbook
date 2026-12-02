import { describe, expect, it } from 'vitest';
import signature from './fixtures/designs/fixture-signature/design.json' with { type: 'json' };
import { checkDesign } from './check.ts';
import { PARTS } from './layout-fixtures.ts';
import { type PrintDesignInput, PrintDesignSchema } from './schema.ts';

interface FrameJson {
  slots: Record<string, unknown>[];
  regions?: Record<string, string>;
  baseline?: Record<string, unknown[]>;
  sizes?: Record<string, unknown>;
}
type Edit = (
  f: (format: string, face: string) => FrameJson,
  formats: Record<string, unknown>,
) => void;

/** The fixture with one change; `codes` are the region checks it raises, in report order. */
function run(edit: Edit, late = false) {
  const d = structuredClone(signature) as unknown as { formats: Record<string, unknown> };
  const find = (format: string, face: string) =>
    (d.formats[format] as Record<string, FrameJson>)[face] as FrameJson;
  if (!late) edit(find, d.formats);
  const design = PrintDesignSchema.parse(d as unknown as PrintDesignInput);
  // `late` edits what the schema would refuse: the kinds R1b adds are not in the union yet
  if (late)
    edit(
      (format, face) =>
        (design.formats[format as 'half'] as unknown as Record<string, FrameJson>)[
          face
        ] as FrameJson,
      design.formats,
    );
  return checkDesign(design, { motifs: new Set(['rosette']), parts: PARTS }).filter(
    (i) => i.code.startsWith('PRINT_REGION_') || i.code === 'PRINT_FIXED_TEXT',
  );
}
const codes = (edit: Edit, late = false) => run(edit, late).map((i) => i.code);
const region = (id: string, name: string, box: object, more: object = {}) => ({
  id,
  type: 'region',
  region: name,
  boxes: [box],
  base: 8,
  max: 10,
  ...more,
});
const slotOf = (f: FrameJson, id: string) =>
  f.slots.find((s) => s.id === id) as Record<string, unknown>;
const note = (id: string) => ({ id, kind: 'note', text: 'x' });

describe('checkRegions', () => {
  it('passes the fixture, at every size', () => {
    expect(run(() => {})).toEqual([]);
  });

  it('PRINT_REGION_UNDECLARED: a region with no slot, alias or none', () => {
    expect(codes((f) => delete f('card-landscape', 'front').regions?.cutout)).toEqual([
      'PRINT_REGION_UNDECLARED',
    ]);
  });

  it('PRINT_REGION_DUP: one region declared twice', () => {
    expect(
      codes((f) => Object.assign(f('card-landscape', 'back').regions ?? {}, { info: 'details' })),
    ).toEqual(['PRINT_REGION_DUP']);
  });

  it('PRINT_REGION_CELL: the 3.2 table is not followed', () => {
    expect(
      codes((f) => {
        const front = f('card-landscape', 'front');
        front.slots = front.slots.filter((x) => x.id !== 'r-lead');
        Object.assign(front.regions ?? {}, { lead: 'none' });
      }),
    ).toContain('PRINT_REGION_CELL');
    expect(
      codes((f) => Object.assign(f('card-landscape', 'back').regions ?? {}, { stub: 'none' })),
    ).toContain('PRINT_REGION_CELL');
    expect(
      codes((f) => {
        delete f('half', 'front').regions?.stub;
        f('half', 'front').slots.push(region('r-stub', 'stub', { l: 10, t: 5, w: 20, h: 8 }));
      }),
    ).toContain('PRINT_REGION_CELL');
  });

  it('PRINT_REGION_ALIAS: an alias to none, or to an alias', () => {
    expect(
      codes((f) => Object.assign(f('card-landscape', 'back').regions ?? {}, { stub: 'lead' })),
    ).toContain('PRINT_REGION_ALIAS');
    expect(
      codes((f) => Object.assign(f('card-landscape', 'solo').regions ?? {}, { stub: 'info' })),
    ).toContain('PRINT_REGION_ALIAS');
  });

  it('PRINT_REGION_SIZES: the region set differs between sizes of a format', () => {
    expect(
      codes((_, formats) => {
        const half = formats.half as { front: FrameJson; sizes?: Record<string, FrameJson> };
        const own = structuredClone(half.front);
        own.regions = { ...own.regions, cutout: 'details' };
        half.sizes = { 'half-letter': own };
      }),
    ).toContain('PRINT_REGION_SIZES');
  });

  it('PRINT_REGION_ALLOW: a kind the stock never permits', () => {
    const allow = (kinds: string[]) => (f: Parameters<Edit>[0]) => {
      slotOf(f('card-landscape', 'solo'), 'r-details').allow = kinds;
    };
    expect(codes(allow(['code']), true)).toContain('PRINT_REGION_ALLOW');
    expect(codes(allow(['note', 'field']))).toEqual([]);
  });

  it('PRINT_REGION_ROOM: a kind that needs more room than the region promises', () => {
    const image = (f: Parameters<Edit>[0]) => {
      slotOf(f('card-landscape', 'back'), 'r-info').allow = ['image'];
    };
    expect(codes(image, true)).toContain('PRINT_REGION_ROOM');
  });

  it('PRINT_REGION_CAP: over the cap of the region, and of a baseline', () => {
    expect(codes((f) => (slotOf(f('card-landscape', 'front'), 'r-lead').blocks = 4))).toEqual([
      'PRINT_REGION_CAP',
    ]);
    expect(codes((f) => (slotOf(f('card-landscape', 'front'), 'r-lead').blocks = 3))).toEqual([]);
    expect(
      codes((f) => {
        const front = f('card-landscape', 'front');
        front.baseline = { lead: [note('a'), note('b'), note('c'), note('d')] };
      }),
    ).toEqual(['PRINT_REGION_CAP']);
  });

  it('PRINT_REGION_OVERFLOW: only forward along lead, details, info, foot, drop', () => {
    expect(
      codes((f) => (slotOf(f('card-landscape', 'back'), 'r-info').overflow = 'details')),
    ).toEqual(['PRINT_REGION_OVERFLOW']);
    expect(
      codes((f) => (slotOf(f('card-landscape', 'back'), 'r-details').overflow = 'foot')),
    ).toEqual([]);
  });

  it('PRINT_REGION_BASELINE: a baseline on a region without boxes, with a disallowed or repeated block', () => {
    const base =
      (list: unknown[], name = 'details') =>
      (f: Parameters<Edit>[0]) => {
        f('card-landscape', 'back').baseline = { [name]: list };
      };
    expect(codes(base([note('a'), note('b')]))).toEqual([]);
    expect(codes(base([note('a')], 'stub'))).toEqual(['PRINT_REGION_BASELINE']);
    expect(codes(base([note('a'), note('a')]))).toEqual(['PRINT_REGION_BASELINE']);
    expect(
      codes((f) => {
        slotOf(f('card-landscape', 'back'), 'r-details').allow = ['note'];
        f('card-landscape', 'back').baseline = { details: [{ id: 'r', kind: 'divider' }] };
      }),
    ).toEqual(['PRINT_REGION_BASELINE']);
  });

  it('PRINT_REGION_MIN: a box under the region minimum or the stock floor', () => {
    expect(codes((f) => (slotOf(f('card-landscape', 'back'), 'r-details').minW = 40))).toEqual([
      'PRINT_REGION_MIN',
    ]);
    expect(codes((f) => (slotOf(f('card-landscape', 'back'), 'r-details').minW = 28))).toEqual([]);
    expect(
      codes((f) => {
        slotOf(f('card-landscape', 'solo'), 'r-foot').boxes = [{ l: 4, t: 38, w: 8, h: 6 }];
      }),
    ).toEqual(['PRINT_REGION_MIN']);
  });

  it('PRINT_REGION_KEEPOUT: a box over the safe margin', () => {
    expect(
      codes((f) => {
        slotOf(f('card-landscape', 'back'), 'r-foot').boxes = [{ l: 4, t: 48, w: 60, h: 6 }];
      }),
    ).toContain('PRINT_REGION_KEEPOUT');
  });

  it('PRINT_REGION_LOCKED: a box over the code tile or its quiet zone', () => {
    const lead = (l: number) => (f: Parameters<Edit>[0]) => {
      slotOf(f('card-landscape', 'front'), 'r-lead').boxes = [{ l, t: 16, w: 18, h: 10 }];
    };
    expect(codes(lead(28))).toEqual([]);
    expect(codes(lead(40))).toContain('PRINT_REGION_LOCKED');
  });

  it('PRINT_REGION_OVERLAP: two region boxes over each other', () => {
    expect(
      codes((f) => {
        slotOf(f('card-landscape', 'back'), 'r-info').boxes = [{ l: 20, t: 35, w: 30, h: 8 }];
      }),
    ).toEqual(['PRINT_REGION_OVERLAP']);
  });

  it('PRINT_FIXED_TEXT: more than four fixed text slots is a warning, not an error', () => {
    const text = (n: number) => ({
      id: `t${n}`,
      type: 'text',
      bind: { role: 'title' },
      font: 'regular',
      size: [8, 7],
      colour: 'ink',
      box: { l: 4 + n, t: 30, w: 4, h: 4 },
    });
    const issues = run((f) => f('card-landscape', 'solo').slots.push(...[1, 2, 3, 4].map(text)));
    expect(issues.map((i) => [i.code, i.severity])).toEqual([['PRINT_FIXED_TEXT', 'warning']]);
  });
});
