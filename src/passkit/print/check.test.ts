import { describe, expect, it } from 'vitest';
import { checkDesign } from './check.ts';
import {
  type PrintDesign,
  type PrintDesignInput,
  PrintDesignSchema,
  PrintPartSchema,
} from './schema.ts';

const code = { id: 'code', type: 'code', symbology: 'qr', box: { r: 4, w: 34, b: 4, h: 34 } };
const title = {
  id: 'title',
  type: 'text',
  bind: { role: 'title' },
  font: 'bold',
  size: [13, 8],
  colour: 'fg',
  box: { l: 4, t: 4, w: 40, h: 8 },
};
const terms = {
  id: 'terms',
  type: 'text',
  bind: { role: 'terms' },
  font: 'regular',
  size: [8, 7],
  colour: 'ink',
  box: { l: 4, t: 4, r: 4, h: 10 },
};
const bg = { id: 'bg', type: 'fill', role: 'bg', bleed: true, box: { l: 0, t: 0, r: 0, b: 0 } };

function card(
  front: unknown[] = [],
  back: unknown[] = [],
  extra: Record<string, unknown> = {},
): PrintDesign {
  return PrintDesignSchema.parse({
    id: 'test-card',
    name: 'Test',
    fits: { kinds: ['admission'] },
    formats: {
      'card-landscape': {
        front: { slots: [bg, title, code, ...front] },
        back: { slots: [terms, ...back] },
      },
    },
    ...extra,
  } as PrintDesignInput);
}

/** Region declarations have their own tests (`check-regions.test.ts`); these designs declare none. */
const codes = (d: PrintDesign, ctx?: Parameters<typeof checkDesign>[1]) =>
  checkDesign(d, ctx)
    .map((i) => i.code)
    .filter((c) => !c.startsWith('PRINT_REGION_'));

describe('checkDesign', () => {
  it('rejects a door code or typed code that an option can hide', () => {
    const when = { option: 'tone', in: ['dark'] };
    const options = { options: [{ id: 'tone', values: ['dark', 'light'], default: 'light' }] };
    const typed = {
      id: 'typed',
      type: 'typed',
      lines: 2,
      size: 8,
      box: { l: 4, b: 4, w: 60, h: 10 },
    };
    const gated = card([], [], options);
    expect(codes(gated)).not.toContain('PRINT_CODE_WHEN');
    const hidden = PrintDesignSchema.parse({
      ...gated,
      formats: {
        'card-landscape': {
          front: { slots: [bg, title, { ...code, when }, { ...typed, when }] },
          back: { slots: [terms] },
        },
      },
    } as PrintDesignInput);
    const found = checkDesign(hidden).filter((i) => i.code === 'PRINT_CODE_WHEN');
    expect(found.map((i) => i.at).join()).toMatch(/code.*typed|typed.*code/);
  });

  it('passes a clean two-sided card and a clean half sheet', () => {
    expect(codes(card())).toEqual([]);
    const half = PrintDesignSchema.parse({
      id: 'test-half',
      name: 'Half',
      fits: { kinds: ['admission'] },
      formats: {
        half: {
          front: {
            slots: [
              { ...code, box: { r: 10, w: 44, b: 10, h: 44 } },
              { ...terms, box: { l: 10, t: 10, w: 100, h: 10 } },
            ],
          },
        },
      },
    });
    expect(codes(half)).toEqual([]);
  });

  it('fails a slot drawn over the code and anything but a fill under it', () => {
    const over = { ...terms, id: 'over', z: 1, box: { r: 10, w: 20, b: 10, h: 10 } };
    expect(codes(card([over]))).toContain('PRINT_CODE_OVERLAP');
    const under = { id: 'logo', type: 'logo', z: -1, box: { r: 10, w: 20, b: 10, h: 10 } };
    expect(codes(card([under]))).toContain('PRINT_CODE_UNDER');
    const tiled = {
      id: 'tile',
      type: 'motif',
      motif: 'rosette',
      z: -1,
      repeat: { gap: 2, angle: 0, opacity: 0.2 },
      box: { l: 0, t: 0, r: 0, b: 0 },
    };
    expect(codes(card([tiled]), { motifs: new Set(['rosette']), parts: new Map() })).toEqual([]);
  });

  it('enforces the code and text floors', () => {
    const small = card();
    const slot = small.formats['card-landscape']?.front?.slots?.find((s) => s.id === 'code');
    if (slot?.type === 'code') slot.dots = 9;
    expect(codes(small)).toContain('PRINT_CODE_SIZE');
    const cramped = card();
    const box = cramped.formats['card-landscape']?.front?.slots?.find((s) => s.id === 'code');
    if (box?.type === 'code') box.box = { r: 4, w: 30, b: 4, h: 30 };
    expect(codes(cramped)).toContain('PRINT_CODE_FIT');
    const bars = card();
    const c128 = bars.formats['card-landscape']?.front?.slots?.find((s) => s.id === 'code');
    if (c128?.type === 'code') c128.symbology = 'code128';
    expect(codes(bars)).toContain('PRINT_CODE_SYMBOLOGY');
    const tiny = { ...title, id: 'tiny', size: [6, 6], box: { l: 4, t: 20, w: 30, h: 5 } };
    expect(codes(card([tiny]))).toEqual(
      expect.arrayContaining(['PRINT_TEXT_INK', 'PRINT_TEXT_REVERSED']),
    );
    const thin = { ...title, id: 'thin', font: 'regular', box: { l: 4, t: 20, w: 30, h: 5 } };
    expect(codes(card([thin]))).toContain('PRINT_TEXT_REVERSED');
    const big = { ...terms, id: 'big', size: [60, 60], box: { l: 4, t: 20, w: 30, h: 20 } };
    expect(codes(card([], [big]))).toContain('PRINT_TEXT_SIZE');
  });

  it('places exactly one door code, on the door face, with the typed code on solo', () => {
    expect(codes(card([], [{ ...code, id: 'code-2' }]))).toContain('PRINT_CODE_FACE');
    expect(codes(card([{ ...code, id: 'code-2', box: { l: 4, w: 34, b: 4, h: 34 } }]))).toContain(
      'PRINT_CODE_COUNT',
    );
    const solo = PrintDesignSchema.parse({
      id: 'test-solo',
      name: 'Solo',
      fits: { kinds: ['admission'] },
      formats: { 'card-landscape': { solo: { slots: [bg, code] } } },
    });
    expect(codes(solo)).toContain('PRINT_CODE_TYPED');
  });

  it('needs a door face', () => {
    const noBack = PrintDesignSchema.parse({
      id: 'no-door',
      name: 'No door',
      fits: { kinds: ['admission'] },
      formats: { 'card-landscape': { front: { slots: [bg, title] }, codeFace: 'back' } },
    } as PrintDesignInput);
    expect(codes(noBack)).toContain('PRINT_CODE_COUNT');
    const onlyBack = PrintDesignSchema.parse({
      id: 'only-back',
      name: 'Only back',
      fits: { kinds: ['admission'] },
      formats: { 'card-landscape': { back: { slots: [terms] } } },
    } as PrintDesignInput);
    expect(codes(onlyBack)).toContain('PRINT_CODE_COUNT');
  });

  it('labels a text bound to a print-time count', () => {
    const uses = { ...terms, id: 'n', bind: { role: 'uses' }, box: { l: 4, t: 14, w: 20, h: 5 } };
    expect(codes(card([uses]))).toContain('PRINT_SNAPSHOT');
    const at = {
      ...terms,
      id: 'at',
      bind: undefined,
      label: 'at-print',
      for: 'n',
      box: { l: 4, t: 20, w: 20, h: 5 },
    };
    expect(codes(card([uses, at]))).toEqual([]);
  });

  it('holds a Code 39 secondary to 60 % of the door symbol', () => {
    const c39 = {
      id: 'c39',
      type: 'barcode',
      symbology: 'code39',
      bind: { field: 'idNumber' },
      box: { l: 4, w: 70, b: 4, h: 6 },
    };
    expect(codes(card([c39]))).toContain('PRINT_SECOND_SIZE');
  });

  it('sizes and spaces secondary codes', () => {
    const qr = (l: number, w: number) => ({
      id: 'site',
      type: 'barcode',
      symbology: 'qr',
      link: 'org-site',
      box: { l, w, b: 4, h: w },
    });
    expect(codes(card([qr(4, 10)]))).toContain('PRINT_SECOND_SIZE');
    expect(codes(card([qr(4, 16)]))).toContain('PRINT_SECOND_SIZE');
    expect(codes(card([qr(26, 14)]))).toContain('PRINT_SECOND_GAP');
    expect(codes(card([qr(4, 14)]))).toEqual([]);
    expect(
      codes(
        card(
          [],
          [{ ...qr(4, 14), symbology: 'code128', link: undefined, bind: { role: 'title' } }],
        ),
      ),
    ).toContain('PRINT_CODE_SYMBOLOGY');
  });

  it('keeps slots out of the safe margin and the lanyard keep-out', () => {
    expect(codes(card([{ ...terms, id: 'edge', box: { l: 1, t: 20, w: 30, h: 5 } }]))).toContain(
      'PRINT_MARGIN',
    );
    const punched = codes(card([], [], { punch: true }));
    expect(punched).toContain('PRINT_PUNCH');
    expect(
      checkDesign(card([], [], { punch: true })).find((i) => i.code === 'PRINT_PUNCH')?.at,
    ).toBe('test-card/cr80/front/title');
  });

  it('needs "at print" beside a filled snapshot state', () => {
    const grid = {
      id: 'uses',
      type: 'grid',
      cols: 5,
      rows: 2,
      state: { from: 'uses', styles: { filled: { fill: 'accent' } } },
      box: { l: 4, t: 14, w: 30, h: 12 },
    };
    expect(codes(card([grid]))).toContain('PRINT_SNAPSHOT');
    expect(codes(card([{ ...grid, label: 'at-print' }]))).toEqual([]);
    const label = {
      ...terms,
      id: 'at',
      bind: undefined,
      label: 'at-print',
      for: 'uses',
      box: { l: 4, t: 28, w: 30, h: 5 },
    };
    expect(codes(card([grid, label]))).toEqual([]);
    const days = { ...grid, state: { from: 'days', styles: { filled: { fill: 'accent' } } } };
    expect(codes(card([days]))).toEqual([]);
  });

  it('refuses reserved keys and bad option ids in a spec built in code', () => {
    const d = card();
    Object.defineProperty(d, 'constructor', { value: {}, enumerable: true });
    expect(codes(d)).toContain('PRINT_KEY');
    const slot = card();
    const first = slot.formats['card-landscape']?.front?.slots?.[0] as Record<string, unknown>;
    Object.defineProperty(first, '__proto__', { value: { x: 1 }, enumerable: true });
    expect(codes(slot)).toContain('PRINT_KEY');
    const opt = card();
    opt.options = [{ id: 'prototype', values: ['a'], default: 'a' }];
    expect(codes(opt)).toContain('PRINT_ID');
  });

  it('checks ids, references and bindings', () => {
    const withText = (bind: unknown) =>
      card([{ ...title, id: 'x', bind, box: { l: 4, t: 14, w: 30, h: 8 } }]);
    expect(codes(withText({ role: 'nope' }))).toContain('PRINT_BIND');
    expect(codes(withText({ role: 'facts' }))).toContain('PRINT_BIND');
    expect(codes(withText({ field: 'anything' }))).toEqual([]);
    expect(codes(card([{ ...title, box: { l: 4, t: 14, w: 30, h: 8 } }]))).toContain(
      'PRINT_SLOT_DUP',
    );
    expect(
      codes(card([{ id: 'm', type: 'motif', motif: 'nope', box: { l: 4, t: 14, w: 10, h: 10 } }])),
    ).toContain('PRINT_MOTIF');
    expect(
      codes(card([{ id: 'art', type: 'art', fallback: 'title', box: { l: 0, t: 0, r: 0, b: 0 } }])),
    ).toContain('PRINT_REF');
    expect(
      codes(
        card([
          {
            ...title,
            id: 'w',
            when: { option: 'band', in: ['wide'] },
            box: { l: 4, t: 14, w: 30, h: 8 },
          },
        ]),
      ),
    ).toContain('PRINT_OPTION');
    const parts = card([], [], {});
    const front = parts.formats['card-landscape']?.front;
    if (front) front.parts = [{ part: 'code-tile', box: { l: 0, t: 0, r: 0, b: 0 } }];
    expect(codes(parts)).toContain('PRINT_PART');
    const tile = PrintPartSchema.parse({ id: 'code-tile', slots: [bg] });
    expect(codes(parts, { motifs: new Set(), parts: new Map([['code-tile', tile]]) })).toContain(
      'PRINT_SLOT_DUP',
    );
    expect(
      codes(
        PrintDesignSchema.parse({
          id: 'empty',
          name: 'E',
          fits: { kinds: ['admission'] },
          formats: {},
        }),
      ),
    ).toEqual(['PRINT_FORMAT']);
  });
});

describe('card back drop order', () => {
  const org = { id: 'org', type: 'back', box: { l: 4, t: 4, w: 40, h: 10 } };
  const contact = { ...terms, id: 'contact', bind: { role: 'contact' } };
  const stack = (drops: [number, number, number]) => ({
    id: 'column',
    type: 'stack',
    from: 'top',
    items: [
      { slot: 'org', drop: drops[0] },
      { slot: 'contact', drop: drops[1] },
      { slot: 'terms', drop: drops[2] },
    ],
    box: { l: 4, t: 4, w: 40, h: 30 },
  });
  const back = (drops: [number, number, number]) =>
    card([bg, code], [bg, org, contact, terms, stack(drops)]);
  const stackIssues = (d: PrintDesign) =>
    checkDesign(d, { motifs: new Set(), parts: new Map() }).filter((i) => i.code === 'PRINT_STACK');

  it('accepts terms dropping first, then contact, then the org blocks', () => {
    expect(stackIssues(back([4, 5, 6]))).toEqual([]);
  });

  it('refuses a stack that drops the org blocks before the terms', () => {
    expect(stackIssues(back([6, 5, 4]))).toHaveLength(1);
    expect(stackIssues(back([4, 6, 5]))).toHaveLength(1);
  });
});
