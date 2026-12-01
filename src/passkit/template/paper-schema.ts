/** The `paper` block's schema and design defaults (see paper.ts). */
import { z } from 'zod';
import type { Expr } from '../types.ts';
import { type PaperExtras, parseExtras } from './paper-extras.ts';
import {
  PAPER_SHEETS,
  PAPER_SIZES,
  type PaperSheet,
  type PaperSize,
  sheetApplies,
  sheetFits,
  supportsCode128,
} from './paper-sizes.ts';

export const PAPER_SCHEMA = 1;
export const PAPER_BARCODES = ['qr', 'code128'] as const;
export type PaperBarcode = (typeof PAPER_BARCODES)[number];
/** The layout family: what the door panel leads with. Absent in the manifest means derived. */
export const PAPER_KINDS = [
  'admission',
  'membership',
  'permit',
  'coupon',
  'pickup',
  'journey',
  'booking',
  'stay',
  'badge',
  'credential',
] as const;
export type PaperKind = (typeof PAPER_KINDS)[number];
export const PAPER_INKS = ['colour', 'mono'] as const;
export type PaperInk = (typeof PAPER_INKS)[number];

/** Identity kinds: a lost one is reprinted by staff, so the holder's link neither prints nor voids. */
export const STAFF_ONLY_KINDS: ReadonlySet<PaperKind> = new Set(['badge', 'credential']);

export const MAX_PAPER_FIELDS = 8;
const MAX_PAPER_EXPR = 1000;
/** A field by key (`seat`) or by path (`backFields.terms`). */
const FIELD_REF = /^[A-Za-z][A-Za-z0-9_.-]*$/;

const unique = (list: string[]) => new Set(list).size === list.length;
const expr = z.union([z.string().min(1).max(MAX_PAPER_EXPR), z.strictObject({ const: z.json() })]);

export const PaperManifestSchema = z.strictObject({
  schema: z.literal(PAPER_SCHEMA),
  size: z.enum(PAPER_SIZES),
  /** Card and strip sizes: a holder's print on an A4 or Letter sheet with cut marks. Overrides the region's sheet. */
  sheet: z.enum(PAPER_SHEETS).optional(),
  barcode: z.enum(PAPER_BARCODES),
  fields: z
    .array(z.string().min(1).max(64).regex(FIELD_REF))
    .max(MAX_PAPER_FIELDS)
    .refine(unique, 'duplicate')
    .optional(),
  terms: expr.optional(),
  /** `false`: staff print only; the holder's link offers no print. */
  holder: z.boolean().optional(),
  kind: z.enum(PAPER_KINDS).optional(),
  /** `mono` prints without colour; `colour` still falls back to mono when the greyscale check fails. */
  ink: z.enum(PAPER_INKS).optional(),
  /** Fold marks on A4 and Letter. Default on. */
  fold: z.boolean().optional(),
  /** Extra "Bring" lines: text with `{{input}}`, one line per item. */
  bring: expr.optional(),
  /** The PassBook buddy as a small cameo beside "Issued with PassBook". Default off. */
  buddy: z.boolean().optional(),
  // The additive keys: typed `unknown` here and parsed one by one in paper-extras.ts.
  design: z.unknown().optional(),
  faces: z.unknown().optional(),
  punch: z.unknown().optional(),
  palette: z.unknown().optional(),
  art: z.unknown().optional(),
  logo: z.unknown().optional(),
  add: z.unknown().optional(),
  custom: z.unknown().optional(),
  back: z.unknown().optional(),
  blocks: z.unknown().optional(),
});
export type PaperManifest = z.infer<typeof PaperManifestSchema>;

/** What the print page draws: the block with its defaults filled in. */
export interface PaperDesign extends PaperExtras {
  size: PaperSize;
  /** Card or strip on a home sheet; absent prints at its own size. */
  sheet?: PaperSheet;
  barcode: PaperBarcode;
  fields: string[];
  terms?: Expr;
  /** Who may print: the author's word, else true until `withKind` applies the class's default. */
  holder: boolean;
  /** The block says `holder`; it beats the class's default. */
  holderExplicit?: boolean;
  /** Absent: derived from the template. */
  kind?: PaperKind;
  ink: PaperInk;
  fold: boolean;
  bring?: Expr;
  buddy: boolean;
  /** No block in the manifest: the layout comes from the roles. */
  derived: boolean;
}

export const DERIVED_PAPER: PaperDesign = {
  size: 'letter',
  barcode: 'qr',
  fields: [],
  holder: true,
  ink: 'colour',
  fold: true,
  buddy: false,
  derived: true,
};

/** A derived design has no block to say who may print: an ID class is staff-only by default. */
export function withKind(design: PaperDesign, kind: PaperKind): PaperDesign {
  const holder = design.holderExplicit ?? !STAFF_ONLY_KINDS.has(kind);
  return holder === design.holder ? design : { ...design, holder };
}

/** The design for a manifest's `paper` value. An invalid block falls back to derived. */
export function resolvePaper(raw: unknown): PaperDesign {
  if (raw === undefined || raw === null) return DERIVED_PAPER;
  // A key this build does not know (a newer save) is ignored here; saving still reports it.
  const known =
    typeof raw === 'object' && !Array.isArray(raw)
      ? Object.fromEntries(
          Object.entries(raw as Record<string, unknown>).filter(([k]) =>
            Object.hasOwn(PaperManifestSchema.shape, k),
          ),
        )
      : raw;
  const parsed = PaperManifestSchema.safeParse(known);
  if (!parsed.success) {
    // A block that fails to parse still keeps a `holder: false` it says: never open what it closed.
    const closed = (raw as { holder?: unknown }).holder === false;
    return closed ? { ...DERIVED_PAPER, holder: false, holderExplicit: false } : DERIVED_PAPER;
  }
  const { size, sheet, barcode, fields, terms, holder, kind, ink, fold, bring, buddy } =
    parsed.data;
  return {
    ...parseExtras(parsed.data).value,
    size,
    ...(sheet && sheetApplies(size) && sheetFits(size, sheet) ? { sheet } : {}),
    // A card or a small strip has no room for Code 128 (a validation error); it draws QR.
    barcode: supportsCode128(size) ? barcode : 'qr',
    fields: fields ?? [],
    ...(terms === undefined ? {} : { terms }),
    // An ID is reprinted by staff only unless the author says otherwise.
    holder: holder ?? true,
    ...(holder === undefined ? {} : { holderExplicit: holder }),
    ...(kind ? { kind } : {}),
    ink: ink ?? 'colour',
    fold: fold !== false,
    ...(bring === undefined ? {} : { bring }),
    buddy: buddy === true,
    derived: false,
  };
}
