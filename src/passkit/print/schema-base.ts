/** Leaf shapes of a print design (01 2.3): ids, lengths, boxes, colours, bindings, the type scale. */
import { z } from 'zod';
import type { PaperSize } from '../template/paper-sizes.ts';

/** Keys that would reach an object's prototype if a spec value were ever used as one. */
export const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const notReserved = (v: string) => !RESERVED.has(v);

/** Slot, option, part and motif ids. */
export const Id = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,31}$/)
  .refine(notReserved, 'reserved');
/** Design ids: global and kebab-case; a signature is the blueprint slug plus the design name. */
export const DesignId = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,63}$/)
  .refine(notReserved, 'reserved');
/** A copy key in `src/shared/copy/print*.ts`: the only words a spec carries apart from `name`. */
export const CopyKey = Id;

/** Millimetres, or a percentage of the parent with an optional mm offset: `"50%-3"`. */
export const Len = z.union([
  z.number().finite(),
  z.string().regex(/^-?\d+(\.\d+)?%([+-]\d+(\.\d+)?)?$/),
]);
export type Len = z.infer<typeof Len>;

/** Insets or positions, exactly two per axis. */
export const Box = z
  .strictObject({ l: Len, t: Len, r: Len, b: Len, w: Len, h: Len })
  .partial()
  .refine(
    (b) =>
      [b.l, b.r, b.w].filter((v) => v !== undefined).length === 2 &&
      [b.t, b.b, b.h].filter((v) => v !== undefined).length === 2,
    'two of l, r, w and two of t, b, h',
  );
export type Box = z.infer<typeof Box>;

export const COLOUR_ROLES = ['bg', 'fg', 'accent', 'ink', 'paper'] as const;
export const Colour = z.enum(COLOUR_ROLES);
export type Colour = z.infer<typeof Colour>;

/** A palette source: the pass's or the brand's colour, or a fixed hex. */
export const PaletteRef = z.union([
  z.string().regex(/^(pass|brand)\.(bg|fg|label)$/),
  z.string().regex(/^#[0-9A-Fa-f]{6}$/),
]);

export const FONTS = ['regular', 'medium', 'semibold', 'bold', 'mono'] as const;
export const Font = z.enum(FONTS);

/** The one type scale, in pt (02 1.1). */
export const STEPS = [6, 7, 8, 10, 13, 17, 22, 30, 42, 60, 88, 140, 200] as const;
export const Step = z
  .number()
  .refine((n) => (STEPS as readonly number[]).includes(n), 'not a scale step');
/** `[max, min]`: too-long text steps down the scale to `min`. */
export const Size = z.tuple([Step, Step]).refine(([max, min]) => max >= min, 'max below min');

export const RoleName = z
  .string()
  .regex(/^[a-z][A-Za-z0-9.]{0,31}$/)
  .refine(notReserved, 'reserved');
const FieldKey = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
  .refine(notReserved, 'reserved');
/** A content role (checked against `roles.ts`) or a template field. */
export const Binding = z.union([
  z.strictObject({ role: RoleName }),
  z.strictObject({ field: FieldKey }),
]);
export type Binding = z.infer<typeof Binding>;

/** A slot shows only while a design option holds one of these values. */
export const When = z.strictObject({ option: Id, in: z.array(Id).min(1) });

/** The ink a print face uses; a slot's `ink` restricts it to one. */
export const Ink = z.enum(['colour', 'mono']);
export type InkName = z.infer<typeof Ink>;

export const FORMATS = ['page', 'half', 'strip', 'card-portrait', 'card-landscape'] as const;
export type PrintFormat = (typeof FORMATS)[number];
export const Format = z.enum(FORMATS);

export const FORMAT_SIZES = {
  page: ['letter', 'legal', 'tabloid', 'ledger', 'a4'],
  half: ['half-letter', 'half'],
  strip: ['third-letter', 'postcard', 'stub', 'atb', 'a6', 'dl'],
  'card-portrait': ['cr80p'],
  'card-landscape': ['cr80'],
} as const satisfies Record<PrintFormat, readonly PaperSize[]>;

export const formatOf = (size: PaperSize): PrintFormat =>
  (Object.keys(FORMAT_SIZES) as PrintFormat[]).find((f) =>
    (FORMAT_SIZES[f] as readonly string[]).includes(size),
  ) as PrintFormat;

export const isCard = (format: PrintFormat): boolean => format.startsWith('card-');
