import { z } from 'zod';
import { IdSchema, PageQuerySchema, pageOf, TimestampSchema } from './common.ts';

export const OpStateSchema = z.enum(['pending', 'done', 'dead']);

/** One outbound write: what was sent, how often it was tried and why it stopped. */
export const OpSchema = z.object({
  id: IdSchema,
  connectionId: IdSchema,
  passId: IdSchema.nullable(),
  objectType: z.string(),
  kind: z.enum(['create', 'update', 'delete']),
  externalId: z.string().nullable(),
  state: OpStateSchema,
  attempts: z.number().int(),
  /** When a pending operation is next tried; null once it is done or dead. */
  dueAt: TimestampSchema.nullable(),
  lastErrorCode: z.string().nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type OpDto = z.infer<typeof OpSchema>;
export const OpListSchema = pageOf(OpSchema);

export const OpListQuerySchema = PageQuerySchema.extend({ status: OpStateSchema.optional() });
export const OpParamSchema = z.object({ id: IdSchema, opId: IdSchema });

/** The sync rules of the outbound side. Left out, `deleteOnVoid` keeps what is set. */
export const OutboundBodySchema = z.object({
  enabled: z.boolean(),
  /** A voided or removed pass deletes the vendor record. Off (the default) keeps it. */
  deleteOnVoid: z.boolean().optional(),
});
export const OutboundSchema = z.object({
  enabled: z.boolean(),
  deleteOnVoid: z.boolean(),
  pending: z.number().int(),
  dead: z.number().int(),
});
