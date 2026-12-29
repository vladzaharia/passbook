import { z } from 'zod';
import { IdSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { ScanInputSchema } from './scan-act.ts';
import { UuidV7Schema } from './scan-base.ts';
import { PresentationReferenceSchema } from './scan-credentials.ts';

export const ProfilePreflightSchema = z.strictObject({
  idempotencyKey: UuidV7Schema,
  partyApproval: IdSchema.optional(),
  input: z.union([
    PresentationReferenceSchema,
    ScanInputSchema.options[0].strict(),
    ScanInputSchema.options[1].strict(),
    ScanInputSchema.options[2].strict(),
  ]),
  actionId: z.string().min(1).max(32),
});
export const ProfileReviewSchema = z.strictObject({
  attemptId: IdSchema,
  termsDigest: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  recipient: PlainLineSchema(80),
  audience: PlainLineSchema(80),
  purpose: z.literal('day_pass_eligibility'),
  required: z.literal(true),
  askAt: z.enum(['when_added', 'first_scan']),
  outputs: z
    .array(
      z.enum([
        'full_name',
        'age_threshold',
        'age_range',
        'age',
        'birth_date',
        'email',
        'city',
        'address',
        'portrait',
      ]),
    )
    .min(1)
    .max(9),
  use: z.enum(['once', 'ongoing']),
  history: z.enum([
    'none',
    'permitted_names',
    'permitted_portraits',
    'permitted_names_and_portraits',
  ]),
  updates: z.enum(['reauthorize', 'follow_updates']),
  durationSeconds: z.number().int().positive().max(31536000),
  retention: PlainLineSchema(240),
  necessity: PlainLineSchema(240).optional(),
  alternative: PlainLineSchema(240).optional(),
  ageThreshold: z.number().int().min(0).max(120).optional(),
  expiresAt: TimestampSchema,
});
export const ProfilePreflightResultSchema = z.discriminatedUnion('step', [
  z.strictObject({ step: z.literal('none') }),
  z.strictObject({ step: z.literal('retap') }),
  z.strictObject({ step: z.literal('desk'), attemptId: IdSchema.optional() }),
  z.strictObject({ step: z.literal('review'), request: ProfileReviewSchema }),
  z.strictObject({ step: z.literal('wait'), attemptId: IdSchema }),
  z.strictObject({ step: z.literal('continue'), continuation: IdSchema }),
]);
export type ProfilePreflight = z.infer<typeof ProfilePreflightSchema>;
export type ProfilePreflightResult = z.infer<typeof ProfilePreflightResultSchema>;

export const ProfileOutcomeSchema = z.strictObject({
  receiptId: IdSchema,
  outcome: z.enum(['matched', 'mismatch']),
  idempotencyKey: UuidV7Schema,
});
export const ProfileOutcomeResultSchema = z.strictObject({ step: z.enum(['recorded', 'desk']) });
export type ProfileOutcome = z.infer<typeof ProfileOutcomeSchema>;
