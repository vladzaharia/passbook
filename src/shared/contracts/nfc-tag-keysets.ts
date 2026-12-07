import { z } from 'zod';
import { IdSchema, PlainLineSchema, pageOf, TimestampSchema } from './common.ts';

export const TagKeysetSchema = z.object({
  id: IdSchema,
  name: z.string(),
  /** The 8-character path of the tag URL, `/t/{slug}`. */
  slug: z.string().regex(/^[a-z0-9]{8}$/),
  diversify: z.boolean(),
  /** The tags carry their own file keys, imported from the supplier. */
  perTag: z.boolean(),
  createdAt: TimestampSchema,
  disabledAt: TimestampSchema.nullable(),
  /** Absent means false. Reserved for tags keyed through the page (`key` jobs); no station key may use or bind it. Set at create, never changed. */
  pageKeying: z.boolean().optional(),
});
export const KeyHexSchema = z.string().regex(/^[0-9a-fA-F]{32}$/, 'A key is 32 hex digits.');
const keysetName = {
  name: PlainLineSchema(40),
  diversify: z.boolean().default(true),
  /** Required with `diversify: false`: one leaked key then forges every tag of the keyset. */
  confirmShared: z.literal(true).optional(),
  /** Accepted and ignored: only a per-tag keyset can be reserved for keying through the page. */
  pageKeying: z.boolean().optional(),
};
/** Entered keys, `generate: true` (recommended), or `perTag`: the shared meta key only, each tag's own file key comes by import. */
export const CreateTagKeysetSchema = z.union([
  z.strictObject({ ...keysetName, generate: z.literal(true) }),
  z.strictObject({ ...keysetName, metaKey: KeyHexSchema, fileKey: KeyHexSchema }),
  z.strictObject({
    name: PlainLineSchema(40),
    perTag: z.literal(true),
    metaKey: KeyHexSchema,
    /** Reserved for tags keyed through the page (`key` jobs). */
    pageKeying: z.boolean().optional(),
  }),
]);
/** The generated keys are shown once, in this response. */
export const CreatedTagKeysetSchema = TagKeysetSchema.extend({
  keys: z.object({ metaKey: KeyHexSchema, fileKey: KeyHexSchema }).nullable(),
});

/** Secure tag keysets. No response ever carries a key except the one that made it, once. */
export const TagKeyStateSchema = z.enum(['active', 'retiring', 'retired']);
export const TagKeyVersionSchema = z.object({
  version: z.number().int().min(1).max(255),
  state: TagKeyStateSchema,
  createdAt: TimestampSchema,
  stateAt: TimestampSchema.nullable(),
  /** Cut off at once, with tags still on it. */
  revokedAt: TimestampSchema.nullable(),
  /** Tags whose last read used this version. */
  tags: z.number().int().nonnegative(),
});
export const TagKeysetViewSchema = TagKeysetSchema.extend({
  versions: z.array(TagKeyVersionSchema),
});
/** The create and rotate answer: the keys, when generated, are in `keys` and nowhere else. */
export const MadeTagKeysetSchema = CreatedTagKeysetSchema.extend({
  versions: z.array(TagKeyVersionSchema),
});
/** An org-bound key may omit `orgId`; a session names one. */
export const TagKeysetListQuerySchema = z.object({
  orgId: IdSchema.optional().describe(
    'Optional for an org-bound key, which acts in its own organization.',
  ),
});
export const TagKeysetListSchema = pageOf(TagKeysetViewSchema);
/** Entered keys, or `generate: true` (recommended). A keyset of imported tags takes the new meta key only. */
export const RotateTagKeysetSchema = z.union([
  z.strictObject({ generate: z.literal(true) }),
  z.strictObject({ metaKey: KeyHexSchema, fileKey: KeyHexSchema }),
  z.strictObject({ metaKey: KeyHexSchema }),
]);
/** Moves the tags of the keyset in the path, those without a key of their own, to another live keyset. */
export const ReenrolTagKeysetSchema = z.strictObject({ toKeysetId: IdSchema });
export const ReenrolledTagKeysetSchema = z.object({
  /** Tags moved. They work again once written with the new keyset's keys. */
  moved: z.number().int().nonnegative(),
  /** Tags left where they are: they hold keys of their own. */
  ownKey: z.number().int().nonnegative(),
  keyset: TagKeysetViewSchema,
});

export const TAG_IMPORT_MAX_ROWS = 500;
export const TAG_IMPORT_MAX_CHARS = 60_000;
/**
 * A CSV of supplier-personalised tags: `uid` and `key` per line, a header line optional. With `replace`,
 * each line gives a new key for a tag already on this keyset (after a leak); other lines are problems.
 */
export const ImportTagsSchema = z.strictObject({
  csv: z.string().min(1).max(TAG_IMPORT_MAX_CHARS),
  dryRun: z.boolean(),
  replace: z.boolean().optional(),
});
export const TagImportProblemSchema = z.object({
  /** 1-based line of the file. */
  line: z.number().int().positive(),
  /** The tag ID as read, never the key. */
  uid: z.string().max(40).nullable(),
  reason: z.enum([
    'bad_uid',
    'bad_key',
    'weak_key',
    'dup_file',
    'dup_key',
    'meta_key',
    'exists',
    'not_on_keyset',
  ]),
});
export const TagImportResultSchema = z.object({
  dryRun: z.boolean(),
  rows: z.number().int().nonnegative(),
  /** Rows that are, or on a dry run would be, added (or re-keyed). */
  ok: z.number().int().nonnegative(),
  /** Added or re-keyed now: 0 on a dry run. */
  added: z.number().int().nonnegative(),
  problems: z.array(TagImportProblemSchema).max(50),
  /** More problems than listed. */
  moreProblems: z.number().int().nonnegative(),
});
export const TagKeyVersionParamSchema = z.object({
  id: IdSchema,
  version: z.coerce.number().int().min(1).max(255),
});
