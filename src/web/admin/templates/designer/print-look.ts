import type { SlotEdit as LayoutEdit } from '@/passkit/print/layout-edits.ts';
import type { PaletteSource, PassColours } from '@/passkit/print/palette.ts';
import { parseColor, toHex } from './contrast.ts';
import type { OrgBrand } from './org-brand.ts';
import { editsOf, type FieldValue } from './print-look-edits.ts';

type Dict = Record<string, unknown>;

/** What the preview needs from the draft's `paper` block, in the layout engine's own terms. */
export interface PrintLook {
  faces: 'both' | 'front';
  options: Record<string, string>;
  colours: PaletteSource;
  ink: 'colour' | 'mono';
  logo: 'show' | 'hide';
  edits: ReadonlyMap<string, LayoutEdit>;
  /** Template fields the edits bind: the pass's own, literal text and evaluated expressions. */
  fields: Readonly<Record<string, FieldValue>>;
}

const dict = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

const hex = (v: unknown, fallback: string): string => {
  const rgb = typeof v === 'string' ? parseColor(v) : null;
  return rgb ? toHex(rgb) : fallback;
};

/** The pass's own colours; a sample blue until the pass sets any. */
export function passColours(passJson: Dict | null | undefined): PassColours {
  return {
    bg: hex(passJson?.backgroundColor, '#1d3557'),
    fg: hex(passJson?.foregroundColor, '#ffffff'),
    label: hex(passJson?.labelColor, '#e63946'),
  };
}

/** The org's brand colours, where it sets any. */
export function brandColours(brand: OrgBrand['colors'] | null | undefined, pass: PassColours) {
  return brand
    ? {
        bg: hex(brand.background, pass.bg),
        fg: hex(brand.foreground, pass.fg),
        label: hex(brand.label, pass.label),
      }
    : undefined;
}

export function printLook(
  paper: Dict,
  passJson: Dict | null | undefined,
  brand: OrgBrand['colors'] | null | undefined,
  lookups: Dict = {},
): PrintLook {
  const pass = passColours(passJson);
  const custom = dict(paper.palette);
  const picked = paper.palette === 'brand' ? brandColours(brand, pass) : undefined;
  const hasCustom = typeof custom.bg === 'string';
  const options = dict(dict(paper.custom).options);
  const bound = editsOf(dict(dict(paper.custom).slots), passJson, lookups);
  return {
    faces: paper.faces === 'front' ? 'front' : 'both',
    options: Object.fromEntries(
      Object.entries(options).filter((e): e is [string, string] => typeof e[1] === 'string'),
    ),
    colours: {
      pass: picked ?? pass,
      ...(picked ? { brand: picked } : {}),
      ...(hasCustom
        ? {
            custom: {
              bg: custom.bg as string,
              fg: custom.fg as string,
              accent: custom.accent as string,
            },
          }
        : {}),
    },
    ink: paper.ink === 'mono' ? 'mono' : 'colour',
    logo: paper.logo === 'hide' ? 'hide' : 'show',
    edits: bound.edits,
    fields: bound.fields,
  };
}
