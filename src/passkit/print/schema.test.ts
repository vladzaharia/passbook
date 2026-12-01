import { describe, expect, it } from 'vitest';
import { PrintDesignSchema, PrintMotifSchema, PrintPartSchema } from './schema.ts';

const minimal = () => ({
  id: 'demo',
  name: 'Demo',
  fits: { kinds: ['admission'] },
  formats: {
    'card-landscape': {
      solo: {
        slots: [
          { id: 'code', type: 'code', symbology: 'qr', box: { r: 3, t: 3, w: 29, h: 29 } },
          { id: 'typed', type: 'typed', lines: 2, size: 8, box: { l: 3, b: 3, w: 40, h: 8 } },
        ],
      },
    },
  },
});

const withSlot = (slot: Record<string, unknown>) => {
  const d = minimal();
  (d.formats['card-landscape'].solo.slots as unknown[]).push({
    id: 'extra',
    box: { l: 3, t: 3, w: 10, h: 10 },
    ...slot,
  });
  return d;
};

const parses = (v: unknown) => PrintDesignSchema.safeParse(v).success;

describe('PrintDesignSchema', () => {
  it('parses a minimal design and fills the defaults', () => {
    const d = PrintDesignSchema.parse(minimal());
    expect(d.aliases).toEqual([]);
    expect(d.fits).toEqual({ kinds: ['admission'], blueprints: [], only: false, needs: [] });
    expect(d.rank).toBe(50);
    expect(d.defaultFor).toEqual([]);
  });

  it('refuses unknown keys at every level', () => {
    expect(parses({ ...minimal(), colour: 'red' })).toBe(false);
    expect(parses({ ...minimal(), fits: { kinds: ['admission'], extra: 1 } })).toBe(false);
    expect(parses(withSlot({ type: 'fill', role: 'bg', glow: true }))).toBe(false);
  });

  it('refuses reserved keys and ids', () => {
    const proto = JSON.parse('{"id":"demo","name":"Demo","__proto__":{"x":1}}');
    expect(parses({ ...minimal(), ...proto })).toBe(false);
    expect(parses({ ...minimal(), id: 'constructor' })).toBe(false);
    expect(parses(withSlot({ id: 'prototype', type: 'fill', role: 'bg' }))).toBe(false);
    expect(
      parses(
        withSlot({
          type: 'text',
          font: 'bold',
          size: [10, 8],
          colour: 'ink',
          bind: { field: 'constructor' },
        }),
      ),
    ).toBe(false);
    expect(
      parses({
        ...minimal(),
        options: [{ id: 'shape', values: ['__proto__'], default: '__proto__' }],
      }),
    ).toBe(false);
  });

  it('needs exactly two box values per axis and accepts percentage lengths', () => {
    expect(
      parses(withSlot({ type: 'fill', role: 'bg', box: { l: 0, r: 0, t: 0, h: '50%-3' } })),
    ).toBe(true);
    expect(
      parses(withSlot({ type: 'fill', role: 'bg', box: { l: 0, r: 0, w: 5, t: 0, h: 4 } })),
    ).toBe(false);
    expect(parses(withSlot({ type: 'fill', role: 'bg', box: { l: 0, t: 0, h: 4 } }))).toBe(false);
    expect(
      parses(withSlot({ type: 'fill', role: 'bg', box: { l: 0, w: '50 %', t: 0, h: 4 } })),
    ).toBe(false);
  });

  it('covers every slot type and extension of 01 2.6', () => {
    const slots = [
      {
        type: 'fill',
        role: 'bg',
        gradient: { to: 'accent', angle: 90 },
        stroke: { width: 0.4, role: 'ink' },
        bleed: true,
      },
      { type: 'art', fallback: 'm', protect: true, focal: [0.5, 0.3] },
      { type: 'logo', plate: 'paper' },
      { type: 'photo', shape: { option: 'photo-shape' } },
      {
        type: 'text',
        bind: { role: 'title' },
        font: 'bold',
        size: [42, 17],
        colour: 'fg',
        rotate: 270,
      },
      { type: 'stack', from: 'top', items: [{ slot: 'code', drop: 1 }] },
      { type: 'facts', max: 3 },
      { type: 'seat', parts: ['section', 'row', 'seat'] },
      {
        type: 'list',
        over: 'stops',
        rowH: 6,
        max: 5,
        row: [{ key: 'time', box: { l: 0, w: 10, t: 0, h: 5 } }],
      },
      {
        type: 'grid',
        cols: 5,
        rows: 2,
        state: { from: 'uses', styles: { filled: { fill: 'ink' } } },
        label: 'at-print',
        icon: { motif: 'rosette', rotate: -12 },
      },
      {
        type: 'chips',
        bind: { role: 'days' },
        state: { from: 'days', styles: { struck: { mark: 'ink' } } },
      },
      { type: 'lines', bind: { role: 'bring' }, size: 8 },
      { type: 'back', max: 6 },
      { type: 'rule', role: 'accent', weight: 1.5, dir: 'h' },
      { type: 'perf', dir: 'v', notch: true },
      { type: 'fold', dir: 'h' },
      { type: 'credit', size: 6 },
      { type: 'meta', size: 6 },
      { type: 'buddy' },
      {
        type: 'motif',
        motif: 'rosette',
        repeat: { gap: 2, angle: 30, opacity: 0.1 },
        rotate: 15,
        mono: 'stroke',
        highlight: { role: 'section' },
      },
      { type: 'motif', motif: 'glyph:blueprint' },
      {
        type: 'gauge',
        shape: 'ring',
        scale: 'clock',
        from: 'validFrom',
        to: 'validUntil',
        ticks: 12,
        role: 'accent',
      },
      { type: 'barcode', symbology: 'code39', bind: { field: 'idNumber' } },
      { type: 'barcode', symbology: 'qr', link: 'claim' },
    ];
    for (const slot of slots) expect(parses(withSlot(slot)), slot.type).toBe(true);
  });

  it('allows a link only on a QR, and needs one of bind or link', () => {
    expect(parses(withSlot({ type: 'barcode', symbology: 'code128', link: 'org-site' }))).toBe(
      false,
    );
    expect(parses(withSlot({ type: 'barcode', symbology: 'qr' }))).toBe(false);
    expect(
      parses(
        withSlot({ type: 'barcode', symbology: 'qr', link: 'claim', bind: { role: 'title' } }),
      ),
    ).toBe(false);
  });

  it('keeps text on the type scale with max at or above min', () => {
    expect(
      parses(
        withSlot({
          type: 'text',
          bind: { role: 'title' },
          font: 'bold',
          size: [12, 8],
          colour: 'ink',
        }),
      ),
    ).toBe(false);
    expect(
      parses(
        withSlot({
          type: 'text',
          bind: { role: 'title' },
          font: 'bold',
          size: [8, 10],
          colour: 'ink',
        }),
      ),
    ).toBe(false);
    expect(
      parses(
        withSlot({
          type: 'text',
          bind: { role: 'title' },
          font: 'bold',
          size: [10, 8],
          colour: 'ink',
          rotate: 45,
        }),
      ),
    ).toBe(false);
  });

  it('keeps faces and sizes to their formats', () => {
    const frame = { slots: [] };
    expect(parses({ ...minimal(), formats: { page: { front: frame, back: frame } } })).toBe(false);
    expect(
      parses({ ...minimal(), formats: { strip: { front: frame, sizes: { a4: frame } } } }),
    ).toBe(false);
    expect(
      parses({ ...minimal(), formats: { strip: { front: frame, sizes: { atb: frame } } } }),
    ).toBe(true);
    expect(
      parses({
        ...minimal(),
        formats: { 'card-portrait': { front: frame, sizes: { cr80p: frame } } },
      }),
    ).toBe(false);
  });

  it('needs an option default among its values', () => {
    expect(
      parses({
        ...minimal(),
        options: [{ id: 'photo-shape', values: ['rounded'], default: 'circle' }],
      }),
    ).toBe(false);
  });
});

describe('motifs and parts', () => {
  it('parses a motif and refuses path data that is not path data', () => {
    expect(
      PrintMotifSchema.safeParse({ id: 'ring', paths: [{ d: 'M0 0L100 100Z', role: 'accent' }] })
        .success,
    ).toBe(true);
    expect(
      PrintMotifSchema.safeParse({ id: 'ring', paths: [{ d: 'url(#x)', role: 'accent' }] }).success,
    ).toBe(false);
  });

  it('parses a part of slots', () => {
    const part = {
      id: 'code-tile',
      slots: [{ id: 'code', type: 'code', symbology: 'qr', box: { l: 0, t: 0, r: 0, b: 0 } }],
    };
    expect(PrintPartSchema.safeParse(part).success).toBe(true);
    expect(PrintPartSchema.safeParse({ ...part, slots: [] }).success).toBe(false);
  });
});
