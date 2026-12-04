/**
 * The additive keys of the `paper` block (print designs 01 section 3.1). Each key parses on its
 * own: the strict core types them as `unknown`, so one bad key is dropped and reported instead of
 * sending the whole block back to the A4 default.
 */
import { z } from 'zod';
import { Block as BlockSchema, BlocksExtra } from '../print/blocks/schema.ts';
import { DesignId, Id, RESERVED, RoleName } from '../print/schema-base.ts';

export const MAX_CUSTOM_SLOTS = 16;
export const MAX_BACK_BLOCKS = 6;
export const MAX_BACK_FIELDS = 6;
export const MAX_BACK_TEXT = 500;
/** The whole `paper` block, as stored. */
export const MAX_PAPER_BYTES = 16384;

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
const FIELD = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_.-]*$/);
const expr = z.string().min(1).max(1000);

/** One binding per slot edit: a content role, a template field, an expression or fixed text. */
export const SlotEdit = z
  .strictObject({
    role: RoleName.optional(),
    field: FIELD.optional(),
    expr: expr.optional(),
    text: z.string().min(1).max(MAX_BACK_TEXT).optional(),
    hide: z.literal(true).optional(),
    label: z.string().trim().min(1).max(40).optional(),
  })
  .refine(
    (e) => [e.role, e.field, e.expr, e.text].filter((v) => v !== undefined).length <= 1,
    'one binding',
  );
export type SlotEdit = z.infer<typeof SlotEdit>;

export const Block = z.union([
  z.strictObject({
    title: z.string().trim().min(1).max(40).optional(),
    text: z.string().min(1).max(MAX_BACK_TEXT),
  }),
  z.strictObject({
    title: z.string().trim().min(1).max(40).optional(),
    fields: z.array(FIELD).min(1).max(MAX_BACK_FIELDS),
  }),
]);
export type BackBlock = z.infer<typeof Block>;

const Custom = z.strictObject({
  slots: z
    .record(Id, SlotEdit)
    .refine((s) => Object.keys(s).length <= MAX_CUSTOM_SLOTS, 'too many slots')
    .optional(),
  options: z.record(Id, Id).optional(),
});

const Unit = z.number().min(0).max(1);
export const EXTRA_SCHEMAS = {
  design: DesignId,
  faces: z.enum(['both', 'front']),
  punch: z.boolean(),
  palette: z.union([z.enum(['pass', 'brand']), z.strictObject({ bg: hex, fg: hex, accent: hex })]),
  art: z.strictObject({
    front: Id.optional(),
    back: Id.optional(),
    focus: z.tuple([Unit, Unit]).optional(),
  }),
  logo: z.enum(['show', 'hide']),
  add: z.boolean(),
  custom: Custom,
  back: z.array(Block).max(MAX_BACK_BLOCKS),
  blocks: BlocksExtra,
} as const;
export const EXTRA_KEYS = Object.keys(EXTRA_SCHEMAS) as ExtraKey[];
export type ExtraKey = keyof typeof EXTRA_SCHEMAS;

/** The resolved keys. `custom` is read through Maps: no key can reach a prototype. */
export interface PaperExtras {
  design?: string;
  faces?: 'both' | 'front';
  punch?: boolean;
  palette?: 'pass' | 'brand' | { bg: string; fg: string; accent: string };
  art?: { front?: string; back?: string; focus?: [number, number] };
  logo?: 'show' | 'hide';
  add?: boolean;
  custom?: { slots: ReadonlyMap<string, SlotEdit>; options: ReadonlyMap<string, string> };
  back?: BackBlock[];
  blocks?: BlocksExtra;
}

export interface BadKey {
  key: ExtraKey;
  /** `custom` held a `__proto__`, `constructor` or `prototype` key. */
  reserved: boolean;
}

const hasReserved = (v: unknown): boolean =>
  v !== null &&
  typeof v === 'object' &&
  Object.getOwnPropertyNames(v).some(
    (k) => RESERVED.has(k) || hasReserved((v as Record<string, unknown>)[k]),
  );

export interface SkippedBlock {
  region: string;
  /** The block's id when it has one, else its position. */
  id: string;
  path: string;
  /** The raw block carried `keep: true`; read before parsing, since it did not parse. */
  keep: boolean;
}

const isRec = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Lists parse block by block: a block this version cannot read (a newer kind or option) is skipped
 * and reported, and the rest of its region still draws. Anything else wrong drops the key.
 */
function parseBlocks(raw: unknown): { value?: BlocksExtra; skipped: SkippedBlock[] } {
  const skipped: SkippedBlock[] = [];
  if (!isRec(raw) || !isRec(raw.regions)) return { skipped };
  const regions: Record<string, unknown> = {};
  for (const [region, list] of Object.entries(raw.regions)) {
    if (!isRec(list) || !Array.isArray(list.blocks)) {
      regions[region] = list;
      continue;
    }
    const blocks: unknown[] = [];
    list.blocks.forEach((b: unknown, i: number) => {
      if (BlockSchema.safeParse(b).success) blocks.push(b);
      else {
        const id = isRec(b) && typeof b.id === 'string' ? b.id : String(i);
        skipped.push({
          region,
          id,
          path: `paper.blocks.regions.${region}.blocks.${i}`,
          keep: isRec(b) && b.keep === true,
        });
      }
    });
    regions[region] = { ...list, blocks };
  }
  const parsed = BlocksExtra.safeParse({ ...raw, regions });
  return parsed.success ? { value: parsed.data, skipped } : { skipped: [] };
}

/** Parses every extra key present in a raw `paper` block, one by one. */
export function parseExtras(raw: Record<string, unknown>): {
  value: PaperExtras;
  bad: BadKey[];
  skipped: SkippedBlock[];
} {
  const value: Record<string, unknown> = {};
  const bad: BadKey[] = [];
  let skipped: SkippedBlock[] = [];
  for (const key of EXTRA_KEYS) {
    if (!Object.hasOwn(raw, key) || raw[key] === undefined) continue;
    if (key === 'blocks') {
      const b = parseBlocks(raw[key]);
      if (b.value) {
        value[key] = b.value;
        skipped = b.skipped;
      } else bad.push({ key, reserved: false });
      continue;
    }
    const parsed = EXTRA_SCHEMAS[key].safeParse(raw[key]);
    // zod's record skips a `__proto__` key without failing, so look for it first.
    if (key === 'custom' && hasReserved(raw[key])) {
      bad.push({ key, reserved: true });
      continue;
    }
    if (!parsed.success) {
      bad.push({ key, reserved: false });
      continue;
    }
    if (key === 'custom') {
      const c = parsed.data as z.infer<typeof Custom>;
      value[key] = {
        slots: new Map(Object.entries(c.slots ?? {})),
        options: new Map(Object.entries(c.options ?? {})),
      };
    } else value[key] = parsed.data;
  }
  return { value: value as PaperExtras, bad, skipped };
}
