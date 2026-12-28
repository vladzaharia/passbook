import { z } from 'zod';
import { IdSchema, pageOf, TimestampSchema } from './common.ts';
import {
  ScanReasonSchema,
  ScanRecordKindSchema,
  ScanRecordMethodSchema,
  ScanRecordOutcomeSchema,
} from './scan.ts';
import { ScanRecordTagShape } from './tag-records.ts';

const JsonValue = z.any();

export const ScanRecordSchema = z.object({
  ...ScanRecordTagShape,
  id: IdSchema,
  at: TimestampSchema,
  outcome: ScanRecordOutcomeSchema,
  reason: ScanReasonSchema.nullable(),
  kind: ScanRecordKindSchema.nullable(),
  actionId: z.string().nullable(),
  actionLabel: z.string().nullable(),
  direction: z.enum(['in', 'out']).nullable(),
  passId: IdSchema.nullable(),
  passTitle: z.string().nullable(),
  templateId: IdSchema.nullable(),
  templateName: z.string().nullable(),
  eventId: IdSchema.nullable(),
  eventName: z.string().nullable(),
  scannerId: IdSchema.nullable(),
  scannerName: z.string().nullable(),
  staffId: IdSchema.nullable(),
  staffName: z.string().nullable(),
  /** The API key a till scanned with. */
  apiKeyId: IdSchema.nullable().default(null),
  approvedBy: z.string().nullable(),
  /** Set when the approval was made on behalf of this person; absent otherwise. */
  approvedFor: z.string().nullable().optional(),
  method: ScanRecordMethodSchema,
  amount: z.number().nullable(),
  before: JsonValue.nullable(),
  after: JsonValue.nullable(),
  passVersion: z.number().int().nullable(),
  override: z.boolean(),
  offline: z.boolean(),
  passState: z.enum(['voided', 'expired', 'suspended']).nullable().default(null),
  unverified: z.boolean().default(false),
  late: z.boolean().default(false), // A back-dated offline read: it counts at the time it synced.
  /** An offline read: who the door says made it. Unverified, never the attributed staff. */
  claimedStaffName: z.string().nullable().default(null),
  actor: z.object({ type: z.enum(['scanner', 'user']), id: z.string() }),
  undoneAt: TimestampSchema.nullable(),
  undoneBy: z.string().nullable(),
  undoes: IdSchema.nullable(),
  /** The identify this check-in was made from ("Checked in · from Identify"). */
  identifyId: IdSchema.nullable().optional(),
});
export type ScanRecordDto = z.infer<typeof ScanRecordSchema>;

/** For API keys with `scans:read`: no pass titles, no staff names. */
export const ScanFeedRowSchema = z.object({
  id: IdSchema,
  at: TimestampSchema,
  passId: IdSchema.nullable(),
  externalId: z.string().nullable(),
  templateId: IdSchema.nullable(),
  eventId: IdSchema.nullable(),
  actionId: z.string().nullable(),
  kind: ScanRecordKindSchema.nullable(),
  outcome: ScanRecordOutcomeSchema,
  reason: ScanReasonSchema.nullable(),
  amount: z.number().nullable(),
  before: z.any().nullable(),
  after: z.any().nullable(),
  method: ScanRecordMethodSchema,
  scannerId: IdSchema.nullable(),
  scannerName: z.string().nullable(),
  undoneAt: TimestampSchema.nullable(),
});
export const ScanFeedSchema = pageOf(ScanFeedRowSchema);
