import { z } from 'zod';
import { IdSchema } from './common.ts';
import { REMOVE_MESSAGE_MAX } from './events.ts';
import { BulkPassActionNameSchema } from './pass-bulk-actions.ts';

export const BULK_PASS_LIMIT = 100;
export const BulkPassActionSchema = z.object({
  action: BulkPassActionNameSchema,
  /** For `remove`: shown to holders on the lock screen. */
  message: z.string().trim().max(REMOVE_MESSAGE_MAX).optional(),
  ids: z.array(IdSchema).min(1).max(BULK_PASS_LIMIT),
  /** The caller's view: every id must belong to this org. */
  orgId: IdSchema.optional(),
});
export const BulkPassActionResponseSchema = z.object({
  /** Passes the action applied to (already voided ones count). */
  done: z.number().int(),
  /** Passes skipped, with the reason code (NO_RECIPIENT for send_email without a holder). */
  skipped: z.array(z.object({ id: IdSchema, code: z.string() })),
});
