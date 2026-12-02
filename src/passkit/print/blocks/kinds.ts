/**
 * The block kinds R1b adds (03 3.3): one strict object per kind, and `blockTexts`, the one list of
 * every template text a block carries, so the allow-list (03 3.4) reaches all of them.
 */
import { z } from 'zod';
import {
  common,
  Height,
  Label,
  LIST_ROLES,
  MAX_CHIPS,
  MAX_LIST_LINES,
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
  return [...one('title'), ...one('label'), ...one('text'), ...many('lines'), ...many('items')] as {
    path: string;
    text: string;
  }[];
}
