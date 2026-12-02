/**
 * The block kinds R1b adds (03 3.3): one strict object per kind, and `blockTexts`, the one list of
 * every template text a block carries, so the allow-list (03 3.4) reaches all of them.
 */
import { z } from 'zod';
import {
  common,
  Height,
  IMAGE_SLOTS,
  Label,
  LIST_ROLES,
  MAX_CHIPS,
  MAX_COLUMN_PAIRS,
  MAX_LIST_LINES,
  MIN_COLUMN_PAIRS,
  Size,
  Text,
} from './limits.ts';

export const spacer = z.strictObject({
  ...common,
  kind: z.literal('spacer'),
  height: Height.optional(),
});

/** A role or fixed lines, never both: a list reads one source. */
export const list = z
  .strictObject({
    ...common,
    kind: z.literal('list'),
    title: Label.optional(),
    role: z.enum(LIST_ROLES).optional(),
    lines: z.array(Text).min(1).max(MAX_LIST_LINES).optional(),
    style: z.enum(['bullet', 'check', 'number', 'plain']).optional(),
    max: z.number().int().min(1).max(MAX_LIST_LINES).optional(),
    columns: z.union([z.literal(1), z.literal(2)]).optional(),
    size: Size.optional(),
  })
  .refine((b) => (b.role === undefined) !== (b.lines === undefined), 'a list has a role or lines');

export const chips = z.strictObject({
  ...common,
  kind: z.literal('chips'),
  items: z.array(Label).min(1).max(MAX_CHIPS),
  size: Size.optional(),
});

/** Label/value pairs, or the template's print fields (`paper.fields`): one source, never both. */
export const columns = z
  .strictObject({
    ...common,
    kind: z.literal('columns'),
    title: Label.optional(),
    pairs: z
      .array(z.strictObject({ label: Label, text: Text }))
      .min(MIN_COLUMN_PAIRS)
      .max(MAX_COLUMN_PAIRS)
      .optional(),
    source: z.literal('fields').optional(),
    columns: z
      .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal('auto')])
      .optional(),
    size: Size.optional(),
  })
  .refine(
    (b) => (b.pairs === undefined) !== (b.source === undefined),
    'columns have pairs or fields',
  );

/** The org logo, or the brand plate with its initials; sized by `height` and capped by the region's width. */
export const logo = z.strictObject({
  ...common,
  kind: z.literal('logo'),
  height: Height.optional(),
});

/** An org-uploaded art slot (never stock motifs): a venue map, a floor plan, a seating chart. */
export const image = z.strictObject({
  ...common,
  kind: z.literal('image'),
  slot: z.enum(IMAGE_SLOTS),
  fit: z.enum(['contain', 'cover']).optional(),
  height: Height.optional(),
});

/**
 * A secondary code. Only the org's site for now: a link from a field ships later, after its security
 * review, and parses so the check can refuse it with a stable error. Always a QR.
 */
export const code = z.strictObject({
  ...common,
  kind: z.literal('code'),
  link: z.union([
    z.literal('org-site'),
    z.strictObject({ field: z.string().trim().min(1).max(64) }),
  ]),
  symbology: z.literal('qr').optional(),
  size: z.enum(['s', 'm']).optional(),
});

/** The org's terms: `text`, else the template's `paper.terms`. Always the smallest step. */
export const terms = z.strictObject({ ...common, kind: z.literal('terms'), text: Text.optional() });

interface Carried {
  kind: string;
  [key: string]: unknown;
}

/** Every template text a block carries, with its path under the block, for `textProblem` and field reads. */
export function blockTexts(b: Carried): { path: string; text: string }[] {
  const one = (key: string) => (typeof b[key] === 'string' ? [{ path: key, text: b[key] }] : []);
  const many = (key: string) =>
    Array.isArray(b[key])
      ? (b[key] as string[]).map((text, i) => ({ path: `${key}.${i}`, text }))
      : [];
  const pairs = Array.isArray(b.pairs)
    ? (b.pairs as { label: string; text: string }[]).flatMap((p, i) => [
        { path: `pairs.${i}.label`, text: p.label },
        { path: `pairs.${i}.text`, text: p.text },
      ])
    : [];
  return [
    ...one('title'),
    ...one('label'),
    ...one('text'),
    ...many('lines'),
    ...many('items'),
    ...pairs,
  ] as {
    path: string;
    text: string;
  }[];
}
