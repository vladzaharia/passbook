import { z } from 'zod';
import { BILLED_METERS } from '../catalog/types.ts';
import { IdSchema, TimestampSchema } from './common.ts';

export const STATEMENT_KINDS = ['period', 'final', 'one_off', 'credit_note'] as const;
export const STATEMENT_STATUSES = [
  'rated',
  'approved',
  'issued',
  'paid',
  'void',
  'uncollectible',
] as const;
/** The rater's line kinds plus `adjustment` (late usage of an earlier statement). `rate-statement.test.ts` pins the match. */
export const STATEMENT_LINE_KINDS = [
  'plan',
  'addon',
  'extra',
  'proration',
  'auto_up',
  'addon_included',
  'addon_mapped',
  'over_cap',
  'event_pass',
  'event_pass_extra',
  'credit',
  'credit_carry',
  'adjustment',
] as const;
export const STATEMENT_LINE_SOURCES = ['credit', 'purchase', 'event_pass', 'statement'] as const;

export const StatementKindSchema = z.enum(STATEMENT_KINDS);
export const StatementStatusSchema = z.enum(STATEMENT_STATUSES);
export const StatementLineKindSchema = z.enum(STATEMENT_LINE_KINDS);

/** A line of the final the close returns: `adjustment` is a second final's difference against the first. */
export const CloseLineSchema = z.object({
  kind: StatementLineKindSchema,
  amountMinor: z.number().int(),
  plan: z.string().optional(),
  to: z.string().optional(),
  addonId: z.string().optional(),
  meter: z.enum(BILLED_METERS).optional(),
  quantity: z.number().int().optional(),
});

export const StatementLineSchema = z.object({
  id: z.string(),
  position: z.number().int(),
  kind: StatementLineKindSchema,
  timing: z.enum(['advance', 'arrears']),
  planId: z.string().nullable(),
  /** The plan a proration or auto-up line moves to. */
  toPlanId: z.string().nullable(),
  addonId: z.string().nullable(),
  meter: z.string().nullable(),
  /** The event pass size. */
  sizeId: z.string().nullable(),
  quantity: z.number().int().nullable(),
  unitMinor: z.number().int().nullable(),
  amountMinor: z.number().int(),
  coversStartMs: TimestampSchema,
  coversEndMs: TimestampSchema,
  source: z
    .object({
      kind: z.enum(STATEMENT_LINE_SOURCES),
      id: z.string(),
      revision: z.number().int().nullable(),
    })
    .nullable(),
});

export const StatementSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  kind: StatementKindSchema,
  periodKey: z.string(),
  reissue: z.number().int(),
  replacesId: z.string().nullable(),
  status: StatementStatusSchema,
  revision: z.number().int(),
  periodStartMs: TimestampSchema,
  periodEndMs: TimestampSchema,
  timeZone: z.string().describe('IANA zone the dates render in.'),
  zoneFallback: z.boolean(),
  catalogVersion: z.number().int(),
  currency: z.literal('usd'),
  subtotalMinor: z.number().int(),
  creditsMinor: z.number().int(),
  totalMinor: z.number().int().min(0),
  ratingInputHash: z.string(),
  raterVersion: z.number().int(),
  evidence: z.record(z.string(), z.unknown()),
  note: z.string().nullable(),
  ratedAt: TimestampSchema,
  approvedAt: TimestampSchema.nullable(),
  issuedAt: TimestampSchema.nullable(),
  settledAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
});

export const StatementWithLinesSchema = StatementSchema.extend({
  lines: z.array(StatementLineSchema),
});

/** What an org sees: no admin note, rating hash, evidence or review times. Only issued statements reach it. */
export const OrgStatementSchema = StatementSchema.omit({
  note: true,
  ratingInputHash: true,
  raterVersion: true,
  evidence: true,
  ratedAt: true,
  approvedAt: true,
});

export const OrgStatementWithLinesSchema = OrgStatementSchema.extend({
  lines: z.array(StatementLineSchema),
});

export const StatementParamsSchema = z.strictObject({ id: IdSchema });

export type StatementKind = z.infer<typeof StatementKindSchema>;
export type StatementStatus = z.infer<typeof StatementStatusSchema>;
export type StatementLineKind = z.infer<typeof StatementLineKindSchema>;
export type StatementLineDto = z.infer<typeof StatementLineSchema>;
export type StatementDto = z.infer<typeof StatementSchema>;
export type StatementWithLinesDto = z.infer<typeof StatementWithLinesSchema>;
export type OrgStatementDto = z.infer<typeof OrgStatementSchema>;
export type OrgStatementWithLinesDto = z.infer<typeof OrgStatementWithLinesSchema>;
