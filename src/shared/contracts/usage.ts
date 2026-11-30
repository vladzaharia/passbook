import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';

/** Counted meters sum over a period; `live_passes` is a gauge read as its busiest local day. */
export const USAGE_METERS = [
  'passes_issued',
  'emails',
  'ai_credits',
  'pass_updates',
  'scans',
  'api_calls',
  'webhook_deliveries',
  'live_passes',
] as const;
export const UsageMeterSchema = z.enum(USAGE_METERS);
export type UsageMeterName = z.infer<typeof UsageMeterSchema>;

/** A period key: the local month in the organization's time zone. */
export const UsagePeriodKeySchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a period like 2026-11.');

export const UsageParamsSchema = z.strictObject({ id: IdSchema });

export const UsageQuerySchema = z.strictObject({
  period: UsagePeriodKeySchema.optional().describe('Defaults to the current period.'),
});

export const UsageDailyQuerySchema = z.strictObject({
  meter: UsageMeterSchema,
  period: UsagePeriodKeySchema.optional().describe('Defaults to the current period.'),
});

export const UsagePeriodSchema = z.strictObject({
  period: UsagePeriodKeySchema,
  startMs: TimestampSchema,
  endMs: TimestampSchema,
  timeZone: z.string().describe('The IANA zone the period and its days are cut in.'),
});

export const UsageSchema = z.strictObject({
  orgId: IdSchema,
  ...UsagePeriodSchema.shape,
  meters: z.array(
    z.strictObject({
      meter: UsageMeterSchema,
      kind: z.enum(['total', 'peak']),
      value: z.number().int().nonnegative(),
    }),
  ),
});
export type Usage = z.infer<typeof UsageSchema>;

export const UsageDailySchema = z.strictObject({
  orgId: IdSchema,
  meter: UsageMeterSchema,
  ...UsagePeriodSchema.shape,
  days: z.array(
    z.strictObject({
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      value: z.number().int().nonnegative(),
    }),
  ),
});
export type UsageDaily = z.infer<typeof UsageDailySchema>;
