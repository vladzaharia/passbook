import { describe, expect, it } from 'vitest';
import { checkDesign } from './check.ts';
import {
  codes,
  type Edit,
  type FrameJson,
  note,
  region,
  run,
  slotOf,
} from './check-regions-fixtures.ts';
import { placeSlots } from './frames.ts';
import { PARTS, REGIONS } from './layout-fixtures.ts';
import { mergeDesign } from './resolve.ts';
import { type Frame, type PrintDesign, PrintDesignSchema } from './schema.ts';

const DUP = 'PRINT_REGION_DUP';
const ctx = { motifs: new Set(['rosette']), parts: PARTS };

/** The fixture design as a base, and a child that redraws only the page front. */
function child(frame: Frame): Frame {
  const out = mergeDesign(
    {
      ...structuredClone(REGIONS),
      id: 'child',
      extends: REGIONS.id,
      formats: { page: { front: frame } },
    },
    REGIONS,
  );
  return (out.formats.page as { front: Frame }).front;
}
const stub = region('c-stub', 'stub', { l: 144, t: 130, w: 40, h: 20 });
const regionsOf = (f: Frame, name: string) =>
  (f.slots ?? []).filter((s) => s.type === 'region' && s.region === name).map((s) => s.id);

describe('extends: a child declaration replaces the base one', () => {
  it('none to box', () => {
    const f = child({ slots: [stub as never] });
    expect(regionsOf(f, 'stub')).toEqual(['c-stub']);
    expect(f.regions?.stub).toBeUndefined();
  });
  it('box to alias, and its baseline goes', () => {
    const f = child({ regions: { cutout: 'details' } });
    expect(regionsOf(f, 'cutout')).toEqual([]);
    expect(f.regions?.cutout).toBe('details');
    expect(f.baseline?.cutout).toBeUndefined();
    const merged = mergeDesign(
      {
        ...structuredClone(REGIONS),
        id: 'child',
        extends: REGIONS.id,
        formats: { page: { front: { regions: { cutout: 'details' } } } },
      },
      REGIONS,
    );
    expect(checkDesign(merged, ctx).filter((i) => i.code.startsWith('PRINT_REGION_'))).toEqual([]);
  });
  it('box to none', () => {
    const f = child({ regions: { cutout: 'none' } });
    expect(regionsOf(f, 'cutout')).toEqual([]);
    expect(f.regions?.cutout).toBe('none');
  });
  it('alias to box', () => {
    const base = structuredClone(REGIONS);
    (base.formats.page as { front: Frame }).front.regions = { stub: 'details' };
    const out = mergeDesign(
      {
        ...structuredClone(REGIONS),
        id: 'child',
        extends: REGIONS.id,
        formats: { page: { front: { slots: [stub as never] } } },
      },
      base,
    );
    const f = (out.formats.page as { front: Frame }).front;
    expect(regionsOf(f, 'stub')).toEqual(['c-stub']);
    expect(f.regions?.stub).toBeUndefined();
  });
  it('still a duplicate when one frame declares a region twice', () => {
    expect(
      codes((f) => {
        const fr = f('card-landscape', 'back');
        fr.regions = { ...fr.regions, details: 'none' };
      }),
    ).toContain(DUP);
  });
});

describe('region slots', () => {
  it('PRINT_REGION_WHEN: presence never depends on data', () => {
    const d = structuredClone(REGIONS) as unknown as {
      formats: Record<string, { front: FrameJson }>;
    };
    const slot = d.formats.page?.front.slots.find((s) => s.id === 'r-lead');
    if (slot) slot.when = { option: 'band', in: ['wide'] };
    const r = PrintDesignSchema.safeParse(d);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain('PRINT_REGION_WHEN');
  });

  it('gap is 1.5 to 12 mm', () => {
    const gap = (g: number) => {
      const d = structuredClone(REGIONS) as unknown as {
        formats: Record<string, { front: FrameJson }>;
      };
      const slot = d.formats.page?.front.slots.find((s) => s.id === 'r-lead');
      if (slot) slot.gap = g;
      return PrintDesignSchema.safeParse(d).success;
    };
    expect([gap(1), gap(1.5), gap(12), gap(13)]).toEqual([false, true, true, false]);
  });

  it('PRINT_REGION_RANGE: base under the stock floor, max over the stock ceiling', () => {
    expect(
      codes((f) => {
        slotOf(f('half', 'front'), 'r-lead').base = 6;
      }),
    ).toContain('PRINT_REGION_RANGE');
    expect(
      codes((f) => {
        slotOf(f('card-landscape', 'front'), 'r-lead').base = 6;
      }),
    ).toEqual([]);
    expect(
      codes((f) => {
        slotOf(f('card-landscape', 'front'), 'r-lead').max = 60;
      }),
    ).toContain('PRINT_REGION_RANGE');
  });
});

describe('region geometry tolerance', () => {
  // the half has two paper sizes and reports once for each
  const lone = (e: Edit) => [...new Set(codes(e))];
  const lead = (boxes: object[]) => (f: Parameters<Edit>[0]) => {
    slotOf(f('half', 'front'), 'r-lead').boxes = boxes;
  };
  it('touching boxes do not overlap, whatever the float sum', () => {
    const w = 30 + 0.1 + 0.2;
    expect(
      lone(
        lead([
          { l: 10, t: 31, w, h: 8 },
          { l: 40.3, t: 31, w: 30, h: 8 },
        ]),
      ),
    ).toEqual([]);
    expect(
      lone(
        lead([
          { l: 10, t: 31, w, h: 8 },
          { l: 40, t: 31, w: 30, h: 8 },
        ]),
      ),
    ).toEqual(['PRINT_REGION_OVERLAP']);
  });
  it('PRINT_REGION_OVERLAP: boxes of one slot may not overlap or repeat', () => {
    const b = { l: 10, t: 31, w: 30, h: 8 };
    expect(lone(lead([b, b]))).toEqual(['PRINT_REGION_OVERLAP']);
    expect(lone(lead([b, { l: 20, t: 31, w: 30, h: 8 }]))).toEqual(['PRINT_REGION_OVERLAP']);
  });
  it('a box exactly 1.5 mm from the code tile is clear, closer is not', () => {
    const at = (l: number) =>
      codes((f) => {
        slotOf(f('card-landscape', 'front'), 'r-lead').boxes = [{ l, t: 16, w: 18, h: 10 }];
      });
    let [lo, hi] = [28, 40];
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid).length === 0) lo = mid;
      else hi = mid;
    }
    // the search stops at the tolerance: 1.5 mm exactly is 0.01 mm short of it
    const exact = lo - 0.01;
    expect(at(exact)).toEqual([]);
    expect(at(exact + 0.005)).toEqual([]);
    expect(at(exact + 0.05)).toEqual(['PRINT_REGION_LOCKED']);
  });
});

describe('baselines across the print and the sizes', () => {
  const notes = (p: string, n: number) => Array.from({ length: n }, (_, i) => note(`${p}${i}`));
  it('block ids are unique across faces', () => {
    const out = run((f) => {
      f('card-landscape', 'front').baseline = { lead: [note('same')] };
      f('card-landscape', 'back').baseline = { details: [note('same')] };
    });
    expect(out.map((i) => i.code)).toEqual(['PRINT_REGION_BASELINE']);
    expect(out[0]?.detail).toContain('twice in this print');
  });
  it('24 blocks at most per print, all faces and regions together', () => {
    const edit =
      (n: number): Edit =>
      (f) => {
        f('card-landscape', 'back').baseline = {
          details: notes('d', 8),
          info: notes('i', 8),
          foot: notes('f', n),
        };
        f('card-landscape', 'front').baseline = { lead: notes('l', 3) };
      };
    expect(codes(edit(8))).toEqual(['PRINT_REGION_CAP']);
    expect(codes(edit(5))).toEqual([]);
  });
  const sized = (edit: (own: FrameJson) => void) =>
    run((_, formats) => {
      const half = formats.half as { front: FrameJson; sizes?: Record<string, FrameJson> };
      half.front.baseline = { lead: [note('a')] };
      const own = structuredClone(half.front);
      edit(own);
      half.sizes = { 'half-letter': own };
    });
  it('geometry may differ by size', () => {
    expect(
      sized((own) => {
        slotOf(own, 'r-foot').boxes = [{ l: 10, t: 116, w: 120, h: 14 }];
      }).map((i) => i.code),
    ).toEqual([]);
  });
  it('PRINT_REGION_SIZES: a baseline that differs by size, in id, kind or content', () => {
    for (const list of [
      [note('b')],
      [{ id: 'a', kind: 'divider' }],
      [{ id: 'a', kind: 'note', text: 'y' }],
      [],
    ])
      expect(
        sized((own) => {
          own.baseline = { lead: list };
        }).map((i) => i.code),
      ).toEqual(['PRINT_REGION_SIZES']);
  });
});

describe('several boxes', () => {
  it('resolve in declaration order, the same every time', () => {
    const frame = (REGIONS.formats.page as { front: Frame }).front;
    const page = { x: 0, y: 0, w: 215.9, h: 279.4 };
    const info = () =>
      placeSlots(frame, page, PARTS).placed.find(
        (p) => p.slot.type === 'region' && p.slot.region === 'info',
      );
    const a = info();
    expect(a?.boxes?.map((b) => b.x)).toEqual([12, 78]);
    expect(a?.rect).toEqual(a?.boxes?.[0]);
    expect(info()).toEqual(a);
  });
  it('the fixture page declares two boxes and passes', () => {
    expect(checkDesign(REGIONS as PrintDesign, ctx)).toEqual([]);
  });
});
