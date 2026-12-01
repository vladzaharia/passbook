import { z } from 'zod';
import { IdSchema, JsonSchema, PageQuerySchema, pageOf, TimestampSchema } from './common.ts';

export const ConflictSideSchema = z.enum(['platform', 'external']);

/** A field both sides changed. `winner` is the side the rule kept; `kept` is what an admin chose after. */
export const ConflictSchema = z.object({
  id: IdSchema,
  connectionId: IdSchema,
  passId: IdSchema,
  objectType: z.string(),
  field: z.string(),
  platformValue: JsonSchema.nullable(),
  externalValue: JsonSchema.nullable(),
  winner: ConflictSideSchema,
  rule: z.enum(['master', 'lock']),
  state: z.enum(['open', 'resolved']),
  kept: ConflictSideSchema.nullable(),
  createdAt: TimestampSchema,
  resolvedAt: TimestampSchema.nullable(),
});
export type ConflictDto = z.infer<typeof ConflictSchema>;
export const ConflictListSchema = pageOf(ConflictSchema);
export const ConflictListQuerySchema = PageQuerySchema.extend({
  status: z.enum(['open', 'resolved']).optional(),
});
export const ConflictParamSchema = z.object({ id: IdSchema, cid: IdSchema });
/** `platform` locks the field on the platform side; `external` lifts any lock so the next sync applies the other side. */
export const ResolveConflictSchema = z.object({ keep: ConflictSideSchema });
