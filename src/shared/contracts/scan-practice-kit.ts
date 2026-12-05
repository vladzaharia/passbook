import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { KitEditionSchema, PracticeChapterSchema } from './scan-practice.ts';

export const PracticeKitBodySchema = z.object({
  sessionId: IdSchema,
  staffId: IdSchema.optional(),
});

export const PracticeKitPassSchema = z.object({
  passId: IdSchema,
  personaId: z.string(),
  templateId: IdSchema,
  /** `null`: a shared printed pass. */
  staffId: IdSchema.nullable(),
  generation: z.number().int().min(1),
  /** `practiceCodeDigest(codeSalt, scan code)`: the scanner checks a scan against it. No code leaves the server. */
  codeDigest: z.string().nullable(),
  mark: z.literal('Practice'),
});

export const PracticeKitSchema = z.object({
  liveSessionId: IdSchema,
  testSessionId: IdSchema,
  edition: KitEditionSchema,
  syncedAt: TimestampSchema,
  /** The shared persona passes, and the `staffId`'s own when one is asked for. */
  passes: z.array(PracticeKitPassSchema),
  /** Pass types the door accepts that the mirror cannot (no approved Test release). */
  unmirroredTemplateIds: z.array(IdSchema),
  /** Events and a check-in event stay Live; the mirror drops them. */
  droppedEvents: z.boolean(),
  /** A scan code no pass holds: P4's card. */
  notFoundCode: z.string(),
  /** Per-kit random salt of every pass's `codeDigest`. */
  codeSalt: z.string(),
  /** The person's own passes ran out: a console sync refills them. */
  refill: z.boolean(),
});
export type PracticeKit = z.infer<typeof PracticeKitSchema>;

/** HMAC-SHA-256 of a scanned code under the kit's salt, lowercase hex: whether a scan is a kit pass. */
export async function practiceCodeDigest(salt: string, code: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(salt),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(code)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('');
}

export const PracticeKitQuerySchema = z.object({ staffId: IdSchema.optional() });
export const PracticeKitParamSchema = z.object({ sessionId: IdSchema });

export const PracticeStaffParamSchema = z.object({ sessionId: IdSchema, staffId: IdSchema });

export const PracticeResetBodySchema = z.object({ chapter: PracticeChapterSchema.optional() });

export const PracticeDeviceResetBodySchema = z.object({ chapter: PracticeChapterSchema });

export const PracticeHistoryItemSchema = z.object({
  scanId: IdSchema,
  at: TimestampSchema,
  personaId: z.string().nullable(),
  outcome: z.enum(['ok', 'heads_up', 'refused']).nullable(),
  reason: z.string().nullable(),
  mark: z.literal('Practice'),
});
export const PracticeHistorySchema = z.object({
  scans: z.array(PracticeHistoryItemSchema),
  /** Retired generations of this person's passes: one per chapter reset. */
  resets: z.number().int().min(0),
});
