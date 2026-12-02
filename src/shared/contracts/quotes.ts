import { z } from 'zod';
import { IdSchema } from './common.ts';

/** Integer minor units (cents, USD). */
const Minor = z.number().int().nonnegative();
const Count = z.number().int().nonnegative().max(100_000_000);
const Pct = z.number().min(0).max(100);

/** The Enterprise guide's editable defaults (`billing.quoteGuide`, 10-plan.md §5a.4). */
export const QuoteGuideSchema = z
  .strictObject({
    /** Floor = cost ÷ (1 − this); the minimum is the catalog's Enterprise `quoteFloorMinor`. */
    floorMarginPct: Pct,
    /** List-equivalent bands, lowest first; the last has no upper bound. */
    bands: z
      .array(z.strictObject({ belowMinor: Minor.nullable(), factor: z.number().min(0).max(2) }))
      .min(1)
      .max(10),
    uplifts: z.strictObject({ uptime999Minor: Minor, namedContactMinor: Minor }),
    /** Off the value, by term length. */
    termDiscountPct: z.strictObject({ 12: Pct, 24: Pct, 36: Pct }),
    /** A rate's floor = unit cost ÷ this share. */
    rateCostSharePct: z.number().min(1).max(100),
    /** Allowances = volume × this, rounded up to the step. */
    allowanceHeadroom: z.number().min(1).max(5),
    allowanceStep: z.strictObject({ live_passes: Count, passes_issued: Count, emails: Count }),
    /** A quote below this gross margin is refused. */
    minMarginPct: Pct,
  })
  .refine((g) => g.floorMarginPct < 100, {
    message: 'The floor margin must be under 100%.',
    path: ['floorMarginPct'],
  })
  .refine(
    (g) =>
      g.bands.every((b, i) =>
        i === g.bands.length - 1
          ? b.belowMinor === null
          : b.belowMinor !== null && (i === 0 || b.belowMinor > (g.bands[i - 1]?.belowMinor ?? 0)),
      ),
    { message: 'Bands go up by limit, and only the last has none.', path: ['bands'] },
  )
  .refine((g) => g.minMarginPct <= g.floorMarginPct, {
    message: 'The refusal margin is above the floor margin.',
    path: ['minMarginPct'],
  });
export type QuoteGuide = z.infer<typeof QuoteGuideSchema>;

export const QUOTE_GUIDE_DEFAULT: QuoteGuide = {
  floorMarginPct: 70,
  bands: [
    { belowMinor: 300_000, factor: 1 },
    { belowMinor: 1_000_000, factor: 0.9 },
    { belowMinor: 2_500_000, factor: 0.8 },
    { belowMinor: null, factor: 0.7 },
  ],
  uplifts: { uptime999Minor: 50_000, namedContactMinor: 25_000 },
  termDiscountPct: { 12: 0, 24: 5, 36: 10 },
  rateCostSharePct: 30,
  allowanceHeadroom: 1.2,
  allowanceStep: { live_passes: 5_000, passes_issued: 10_000, emails: 10_000 },
  minMarginPct: 50,
};

/** What serving an Enterprise org costs PassBook, in fractional minor units (`billing.costModel`). */
export const CostModelSchema = z.strictObject({
  livePassMonthMinor: z.number().nonnegative(),
  emailMinor: z.number().nonnegative(),
  scannerMonthMinor: z.number().nonnegative(),
  supportHourMinor: z.number().nonnegative(),
  supportHours: z.number().nonnegative(),
  namedContactHours: z.number().nonnegative(),
  paymentFeePct: Pct,
  /** Per invoice. */
  paymentFeeCapMinor: z.number().nonnegative(),
});
export type CostModel = z.infer<typeof CostModelSchema>;

export const COST_MODEL_DEFAULT: CostModel = {
  livePassMonthMinor: 0.0174,
  emailMinor: 0.035,
  scannerMonthMinor: 4,
  supportHourMinor: 4_000,
  supportHours: 2,
  namedContactHours: 4,
  paymentFeePct: 0.8,
  paymentFeeCapMinor: 500,
};

export const QuoteVolumesSchema = z.strictObject({
  /** Live passes on the busiest day. */
  livePeak: Count,
  /** Months a year near that peak. */
  peakMonths: z.number().int().min(1).max(12),
  issuedPerMonth: Count,
  emailsPerMonth: Count,
  scanners: Count,
  doorStaff: Count,
  teamMembers: Count,
  developerSeats: Count,
  orgs: z.number().int().min(1).max(10_000),
  webAddresses: Count,
  managedIds: Count,
  apiPeakPerMinute: Count,
});
export type QuoteVolumes = z.infer<typeof QuoteVolumesSchema>;

export const QuoteFeaturesSchema = z.strictObject({
  uptimePct: z.enum(['99.5', '99.9']),
  teamSync: z.boolean(),
  auditSevenYears: z.boolean(),
  namedContact: z.boolean(),
  dpa: z.boolean(),
  stagingOrgs: z.boolean(),
  orgApi: z.boolean(),
});
export type QuoteFeatures = z.infer<typeof QuoteFeaturesSchema>;

export const QuoteTermsSchema = z.strictObject({
  termMonths: z.union([z.literal(12), z.literal(24), z.literal(36)]),
  billing: z.enum(['annual', 'monthly']),
  netDays: z.union([z.literal(30), z.literal(45), z.literal(60)]),
});
export type QuoteTerms = z.infer<typeof QuoteTermsSchema>;

export const QuoteCustomerSchema = z
  .strictObject({
    orgId: IdSchema.nullable(),
    prospect: z.string().trim().min(1).max(120).nullable(),
    /** Stated budget, monthly. */
    budget: z.strictObject({ lowMinor: Minor, highMinor: Minor }).nullable(),
    discountClass: z.boolean(),
  })
  .refine((c) => (c.orgId === null) !== (c.prospect === null), {
    message: 'Name an organization or a prospect, not both.',
    path: ['orgId'],
  })
  .refine((c) => !c.budget || c.budget.lowMinor <= c.budget.highMinor, {
    message: 'The low end is above the high end.',
    path: ['budget'],
  });
export type QuoteCustomer = z.infer<typeof QuoteCustomerSchema>;

export const QuoteInputSchema = z.strictObject({
  customer: QuoteCustomerSchema,
  volumes: QuoteVolumesSchema,
  features: QuoteFeaturesSchema,
  terms: QuoteTermsSchema,
  /** Monthly; absent means Suggested. */
  quotedMinor: Minor.optional(),
});
export type QuoteInput = z.infer<typeof QuoteInputSchema>;

const QuoteMeterSchema = z.enum(['live_passes', 'passes_issued', 'emails']);
const RateSchema = z.object({ per: z.number().int().positive(), minor: Minor });
const PerMeter = <T extends z.ZodType>(t: T) =>
  z.object({ live_passes: t, passes_issued: t, emails: t });

/** The Price step's figures, all monthly. */
export const QuoteFiguresSchema = z.object({
  cost: z.object({
    totalMinor: Minor,
    lines: z.array(
      z.object({
        line: z.enum(['live_passes', 'emails', 'scanners', 'support', 'payment']),
        minor: Minor,
      }),
    ),
  }),
  floorMinor: Minor,
  /** The cheapest self-serve plan covering the volumes, in a peak month; null when none does. */
  listEquivalent: z
    .object({
      plan: z.string(),
      totalMinor: Minor,
      addons: z.array(z.object({ id: z.string(), quantity: z.number().int().positive() })),
    })
    .nullable(),
  valueMinor: Minor.nullable(),
  suggestedMinor: Minor,
  quotedMinor: Minor,
  rates: PerMeter(RateSchema),
  rateFloors: PerMeter(RateSchema),
  allowances: PerMeter(Count),
  marginPct: z.object({ suggested: z.number(), quoted: z.number() }),
  flags: z.object({
    /** Needs a note and step-up (or `platform:billing.money`). */
    belowFloor: z.boolean(),
    belowBudget: z.boolean(),
    /** Refused. */
    marginTooLow: z.boolean(),
    /** The API peak is above every self-serve rate tier; the list equivalent is the top plan that covers the rest. */
    apiAboveTiers: z.boolean(),
  }),
});
export type QuoteFigures = z.infer<typeof QuoteFiguresSchema>;
export type QuoteMeter = z.infer<typeof QuoteMeterSchema>;
