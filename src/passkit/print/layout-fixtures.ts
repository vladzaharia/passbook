/** Test inputs for the layout engine: the fixture designs and one design with every drawn slot. */

import { DEMO_PRINT_CODE } from '../../shared/print-code.ts';
import { DEMO_QUAD_CODE } from '../../shared/quad-code.ts';
import type { PaperSize } from '../template/paper-sizes.ts';
import { C128_MODULES } from './check-types.ts';
import alternate from './fixtures/designs/fixture-alternate/design.json' with { type: 'json' };
import regions from './fixtures/designs/fixture-regions/design.json' with { type: 'json' };
import signature from './fixtures/designs/fixture-signature/design.json' with { type: 'json' };
import codeTile from './fixtures/parts/code-tile.json' with { type: 'json' };
import type { LayoutInput } from './layout-types.ts';
import { resolveDesigns } from './resolve.ts';
import {
  type PrintDesign,
  type PrintDesignInput,
  PrintDesignSchema,
  type PrintPart,
  PrintPartSchema,
} from './schema.ts';

const parse = (d: unknown) => PrintDesignSchema.parse(d as PrintDesignInput);
const resolved = resolveDesigns([parse(signature), parse(alternate)]).designs;
export const SIGNATURE = resolved[0] as PrintDesign;
export const ALTERNATE = resolved[1] as PrintDesign;
/** All six regions on all five formats, with baselines. */
export const REGIONS = parse(regions);
export const PARTS: ReadonlyMap<string, PrintPart> = new Map([
  ['code-tile', PrintPartSchema.parse(codeTile)],
]);

const all = { l: 0, t: 0, r: 0, b: 0 };
const text = (id: string, role: string, box: object, more: object = {}) => ({
  id,
  type: 'text',
  bind: { role },
  font: 'regular',
  size: [8, 7],
  colour: 'fg',
  box,
  ...more,
});

const region = (id: string, name: string, box: object) => ({
  id,
  type: 'region',
  region: name,
  boxes: [box],
  base: 8,
  max: 10,
});

/** Every slot type this package draws, on card (both faces and solo) and on a half sheet. */
export const EVERY: PrintDesign = parse({
  id: 'fixture-every',
  name: 'Every slot',
  fits: { kinds: ['admission'] },
  options: [{ id: 'shape', values: ['circle', 'rounded'], default: 'circle' }],
  formats: {
    'card-landscape': {
      front: {
        slots: [
          { id: 'bg', type: 'fill', role: 'bg', bleed: true, box: all },
          {
            id: 'art',
            type: 'art',
            protect: true,
            opacity: 0.9,
            focal: [0.5, 0.3],
            bleed: true,
            box: { l: 0, t: 0, r: 0, h: 14 },
          },
          { id: 'logo', type: 'logo', plate: 'bg', box: { l: 4, t: 4, w: 10, h: 10 } },
          text(
            'title',
            'title',
            { l: 16, t: 4, w: 28, h: 10 },
            {
              font: 'bold',
              size: [13, 10],
              lines: 2,
            },
          ),
          text(
            'side',
            'venue',
            { r: 3, t: 16, w: 4, h: 32 },
            { size: [7, 7], font: 'medium', rotate: 90 },
          ),
          {
            id: 'details',
            type: 'lines',
            bind: { role: 'bring' },
            size: 7,
            max: 3,
            box: { l: 4, t: 26, w: 38, h: 24 },
          },
          { id: 'code', type: 'code', symbology: 'qr', box: { r: 8, w: 34, b: 4, h: 34 } },
          region('r-lead', 'lead', { l: 4, t: 15, w: 36, h: 10 }),
        ],
        regions: { details: 'none', stub: 'none', info: 'none', foot: 'none', cutout: 'none' },
      },
      back: {
        slots: [
          { id: 'ground', type: 'fill', role: 'paper', box: all },
          {
            id: 'band',
            type: 'fill',
            role: 'accent',
            gradient: { to: 'bg', angle: 90 },
            stroke: { width: 0.3, role: 'ink' },
            radius: 1,
            box: { l: 2, t: 2, w: 2, b: 2 },
          },
          {
            id: 'column',
            type: 'stack',
            from: 'top',
            gap: 1,
            items: [{ slot: 'heading' }, { slot: 'terms', drop: 2 }, { slot: 'where', drop: 1 }],
            box: { l: 6, t: 4, w: 48, h: 40 },
          },
          text('heading', 'title', { l: 6, t: 4, w: 48, h: 10 }, { colour: 'ink', size: [10, 8] }),
          text('terms', 'terms', { l: 6, t: 4, w: 48, h: 20 }, { colour: 'ink', lines: 4 }),
          text('where', 'venue', { l: 6, t: 4, w: 48, h: 6 }, { colour: 'ink' }),
          {
            id: 'photo',
            type: 'photo',
            shape: { option: 'shape' },
            box: { r: 4, t: 4, w: 22, h: 22 },
          },
          { id: 'meta', type: 'meta', size: 6, box: { l: 6, b: 3, w: 50, h: 4 } },
          { id: 'credit', type: 'credit', size: 6, box: { r: 4, b: 3, w: 24, h: 4 } },
          region('r-details', 'details', { l: 57, t: 27, w: 24, h: 6 }),
          region('r-info', 'info', { l: 57, t: 34, w: 24, h: 6 }),
          region('r-foot', 'foot', { l: 57, t: 41, w: 24, h: 5.5 }),
        ],
        regions: { lead: 'none', stub: 'details', cutout: 'none' },
      },
      solo: {
        slots: [
          { id: 'ground', type: 'fill', role: 'paper', box: all },
          text('title', 'title', { l: 4, t: 4, w: 40, h: 10 }, { colour: 'ink', font: 'bold' }),
          { id: 'code', type: 'code', symbology: 'qr', box: { r: 4, w: 30, t: 4, h: 30 } },
          { id: 'typed', type: 'typed', lines: 2, size: 8, box: { r: 3, w: 36, b: 3, h: 13 } },
          { id: 'meta', type: 'meta', size: 6, box: { l: 4, b: 3, w: 40, h: 4 } },
          region('r-lead', 'lead', { l: 4, t: 15, w: 40, h: 8 }),
          region('r-details', 'details', { l: 4, t: 24, w: 40, h: 12 }),
          region('r-foot', 'foot', { l: 4, t: 37, w: 40, h: 9 }),
        ],
        regions: { stub: 'details', info: 'details', cutout: 'none' },
      },
    },
    half: {
      front: {
        slots: [
          text(
            'title',
            'title',
            { l: 10, t: 10, w: 120, h: 20 },
            {
              font: 'bold',
              size: [30, 13],
              colour: 'ink',
            },
          ),
          { id: 'logo', type: 'logo', plate: 'paper', box: { r: 10, t: 10, w: 16, h: 16 } },
          {
            id: 'details',
            type: 'lines',
            bind: { role: 'bring' },
            label: 'at-print',
            size: 8,
            box: { l: 10, t: 34, w: 80, h: 22 },
          },
          { id: 'photo', type: 'photo', shape: 'rounded', box: { l: 10, t: 60, w: 30, h: 40 } },
          { id: 'art', type: 'art', slot: 'hero', box: { l: 50, t: 60, w: 40, h: 30 } },
          {
            id: 'section',
            type: 'text',
            bind: { field: 'section' },
            font: 'regular',
            size: [10, 8],
            colour: 'ink',
            box: { l: 100, t: 34, w: 50, h: 8 },
          },
          { id: 'code', type: 'code', symbology: 'qr', box: { r: 10, w: 44, b: 38, h: 44 } },
          { id: 'typed', type: 'typed', lines: 1, size: 10, box: { r: 10, w: 80, b: 22, h: 12 } },
          { id: 'meta', type: 'meta', size: 7, box: { l: 10, b: 8, w: 110, h: 5 } },
          { id: 'credit', type: 'credit', size: 7, box: { r: 10, b: 8, w: 50, h: 5 } },
          region('r-lead', 'lead', { l: 100, t: 44, w: 50, h: 10 }),
          region('r-details', 'details', { l: 100, t: 56, w: 50, h: 30 }),
          region('r-info', 'info', { l: 10, t: 104, w: 100, h: 10 }),
          region('r-foot', 'foot', { l: 10, t: 115, w: 100, h: 10 }),
        ],
        regions: { stub: 'none', cutout: 'none' },
      },
    },
  },
});

/** EVERY plus a buddy on each front and a `back` flow on the card back. */
const withExtras = (): PrintDesign => {
  const card = EVERY.formats['card-landscape'];
  const half = EVERY.formats.half;
  const buddy = (pose: string, box: object) => ({ id: 'buddy', type: 'buddy', pose, box });
  return PrintDesignSchema.parse({
    ...EVERY,
    formats: {
      ...EVERY.formats,
      'card-landscape': {
        ...card,
        front: {
          ...card?.front,
          slots: [...(card?.front?.slots ?? []), buddy('coupon', { l: 20, b: 4, w: 14, h: 12 })],
        },
        back: {
          ...card?.back,
          baseline: {
            details: [
              { id: 'rule', kind: 'divider' },
              { id: 'sect', kind: 'field', label: 'Section', text: '{{fields.section}}' },
              { id: 'note', kind: 'note', title: 'Entry', text: 'One entry per card.' },
            ],
          },
          slots: [
            ...(card?.back?.slots ?? []).filter((x) => x.id !== 'r-details'),
            { id: 'org', type: 'back', box: { l: 6, t: 32, w: 40, h: 12 } },
            region('more', 'details', { r: 6, t: 16, w: 36, h: 24 }),
            buddy('ready', { r: 6, b: 10, w: 14, h: 12 }),
          ],
        },
      },
      half: {
        ...half,
        front: {
          ...half?.front,
          baseline: {
            info: [
              { id: 'head', kind: 'heading', text: 'Before you go' },
              { id: 'doors', kind: 'note', text: 'Doors open at 7 pm.' },
            ],
          },
          slots: [
            ...(half?.front?.slots ?? []).filter((x) => x.id !== 'r-info'),
            buddy('happy', { l: 100, t: 100, w: 14, h: 12 }),
            region('info', 'info', { l: 10, t: 108, w: 90, h: 40 }),
          ],
        },
      },
    },
  });
};
export const EXTRAS = withExtras();

export const CODE = DEMO_PRINT_CODE;
export const QUAD = DEMO_QUAD_CODE;
export const LOOKUP = 'LK-77219';
export const CAP_URL = 'https://passbook.mobile/p/abcdefgh12';
export const SCAN = 'SCAN-9F3K2';
export const SERIAL = '0193a4b2-7c1d-7e00-8000-00000000abcd';

/** One print's input; the drawing is a stand-in, the pens are not under test here. */
export function inputFor(
  design: PrintDesign,
  size: PaperSize,
  over: Partial<LayoutInput<string>> = {},
): LayoutInput<string> {
  return {
    design,
    size,
    mode: 'live',
    content: {
      roles: {
        title: 'Harbour Lights: Night Two',
        venue: 'Pier 4, Wellington',
        terms: 'Valid for one entry. No re-entry after 9 pm. Keep this card dry.',
        bring: ['Door 3', 'Row F', 'Seat 12'],
      },
      fields: { section: 'Block C' },
      brand: 'Harbour Lights',
    },
    colours: { pass: { bg: '#1d3557', fg: '#ffffff', label: '#e63946' } },
    images: { logo: 'logo', photo: 'photo', art: { 'print-front': 'art-front', hero: 'art-hero' } },
    code: {
      value: CODE,
      quad: QUAD,
      draw: (sym) =>
        sym === 'qr' ? { drawing: 'qr', modules: 25 } : { drawing: 'c128', modules: C128_MODULES },
    },
    issued: { n: 2, at: '2026-11-19T01:02:00Z', zone: 'Pacific/Auckland' },
    credit: 'Made with PassBook',
    credentials: {
      scanCode: SCAN,
      serial: SERIAL,
      lookup: LOOKUP,
      printCode: CODE,
      capabilityUrls: [CAP_URL],
    },
    parts: PARTS,
    ...over,
  };
}
