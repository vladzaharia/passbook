import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { ScanReasonSchema } from './scan.ts';

export const LinkedLastScanSchema = z.object({
  verdict: z.enum(['ok', 'out', 'heads_up', 'refused', 'undone']),
  reason: ScanReasonSchema.nullable(),
  at: TimestampSchema,
});
export type LinkedLastScan = z.infer<typeof LinkedLastScanSchema>;

/** One Scanner screen in an Operator's session. */
export const ScanLinkedSchema = z.object({
  id: IdSchema,
  name: z.string(),
  role: z.literal('scanner'),
  /** Seen within the online window. */
  online: z.boolean(),
  /** Its newest finished scan; absent when it has none. */
  lastScan: LinkedLastScanSchema.optional(),
});
