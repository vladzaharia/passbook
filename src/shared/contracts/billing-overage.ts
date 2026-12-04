import { z } from 'zod';
import { OrgBillingParamsSchema } from './billing-accounts.ts';
import { TimestampSchema } from './common.ts';

export const OverageParamsSchema = OrgBillingParamsSchema;

const Minor = z.number().int().min(0);

/** The org's overage cap: the custom one, the one in force, and where the month stands against it. */
export const OverageCapSchema = z.object({
  /** The cap the org set; null follows the plan's default (the next plan's price). */
  capMinor: Minor.nullable(),
  /** The cap in force; null when the plan has none. */
  effectiveCapMinor: Minor.nullable(),
  alerts: z.boolean(),
  /** Extras billed so far this period, never past the cap. */
  extrasMinor: Minor,
  /** Whole percent of the cap, 0 to 100. */
  percent: z.number().int().min(0).max(100),
  /** The highest alert (50, 80 or 100) sent this period; 0 when none. */
  alertLevel: z.number().int().min(0).max(100),
  /** New passes are paused until the cap is raised or the period ends. */
  paused: z.boolean(),
  planId: z.string().nullable(),
  periodStart: TimestampSchema.nullable(),
  periodEnd: TimestampSchema.nullable(),
});

export const SetOverageCapSchema = z.strictObject({
  capMinor: Minor.max(100_000_000).nullable(),
  alerts: z.boolean(),
});

const ProjectionLineSchema = z.object({
  kind: z.string(),
  amountMinor: z.number().int(),
  meter: z.string().optional(),
  addonId: z.string().optional(),
  quantity: z.number().int().optional(),
});

/** The month so far, rated on the org's plan: what the statement would be if the period ended now. */
export const BillingProjectionSchema = z.object({
  planId: z.string().nullable(),
  periodStart: TimestampSchema.nullable(),
  periodEnd: TimestampSchema.nullable(),
  lines: z.array(ProjectionLineSchema),
  totalMinor: z.number().int(),
  extrasMinor: Minor,
  capMinor: Minor.nullable(),
  percent: z.number().int().min(0).max(100),
  paused: z.boolean(),
});

export type OverageCap = z.infer<typeof OverageCapSchema>;
export type BillingProjection = z.infer<typeof BillingProjectionSchema>;
