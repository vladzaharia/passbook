import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';

export const OrgIdParamsSchema = z.strictObject({ id: IdSchema });
export const PurchaseParamsSchema = z.strictObject({ id: IdSchema, pid: IdSchema });

const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Minor = z.number().int();

export const AddonListItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['pack', 'feature', 'timeboxed', 'one_off']),
  iconKey: z.string(),
  priceMinor: Minor,
  perUnit: z.boolean(),
  /** Add-on ids a purchase brings with it on this plan (not yet held). */
  needs: z.array(z.string()),
  held: z.number().int(),
});

export const AddonListSchema = z.object({
  orgId: IdSchema,
  planId: z.string(),
  /** Add-ons the plan itself includes: never sold on it. */
  includedIds: z.array(z.string()),
  addons: z.array(AddonListItemSchema),
  /** The shared event pass definition, for the picker. */
  eventPassDefinition: z.string(),
});
export type AddonListDto = z.infer<typeof AddonListSchema>;

export const PurchaseBodySchema = z.strictObject({
  addonId: z.string().min(1).max(64),
  quantity: z.number().int().min(1).max(100).default(1),
});
export type PurchaseBody = z.output<typeof PurchaseBodySchema>;

export const PurchaseCreateSchema = PurchaseBodySchema.extend({
  /** The preview total the customer saw: a different total now is refused (`PREVIEW_CHANGED`). */
  acceptedTotalMinor: Minor.nonnegative().optional(),
  /** Take the AutoUp move a preview offered instead of buying. */
  autoUp: z.boolean().optional(),
});
export type PurchaseCreate = z.output<typeof PurchaseCreateSchema>;

const RateLineSchema = z.object({
  kind: z.string(),
  amountMinor: Minor,
  timing: z.enum(['advance', 'arrears']),
  plan: z.string().optional(),
  to: z.string().optional(),
  addonId: z.string().optional(),
  meter: z.string().optional(),
  quantity: z.number().int().optional(),
  creditId: z.string().optional(),
  size: z.string().optional(),
});

export const PurchasePreviewSchema = z.object({
  /** What the purchase buys: the add-on and the add-ons it requires, priced together. */
  buys: z.array(
    z.object({ addonId: z.string(), quantity: z.number().int(), required: z.boolean() }),
  ),
  lines: z.array(RateLineSchema),
  /** This month's total with the purchase. */
  totalMinor: Minor,
  /** What the purchase adds to this month's total. */
  deltaMinor: Minor,
  /** AutoUp off: the next plan costs less with the add-on. */
  nudge: z
    .object({
      plan: z.string(),
      reason: z.enum(['extras', 'addons']),
      savesMinor: Minor,
      actions: z.array(z.enum(['turn_on_autoup', 'upgrade'])),
    })
    .nullable(),
  /** AutoUp on and the add-on tips the trigger: sending `autoUp: true` moves the plan and buys nothing. */
  autoUpInstead: z.object({ plan: z.string(), gapMinor: Minor }).nullable(),
});
export type PurchasePreviewDto = z.infer<typeof PurchasePreviewSchema>;

export const PurchaseSchema = z.object({
  id: z.string(),
  addonId: z.string(),
  quantity: z.number().int(),
  status: z.enum(['active', 'scheduled', 'ended', 'refunded']),
  renews: z.boolean(),
  requiredBy: z.string().nullable(),
  acceptedTotalMinor: Minor.nullable(),
  startsAt: TimestampSchema,
  startsOn: LocalDate,
  endsAt: TimestampSchema.nullable(),
  endsOn: LocalDate.nullable(),
});
export type PurchaseDto = z.infer<typeof PurchaseSchema>;

export const PurchaseResultSchema = z.object({ purchases: z.array(PurchaseSchema) });
export const PurchaseListSchema = PurchaseResultSchema;
export type PurchaseResultDto = z.infer<typeof PurchaseResultSchema>;

export const EventPassCreateSchema = z.strictObject({
  size: z.enum(['S', 'M', 'L', 'XL']),
  templateIds: z.array(IdSchema).min(1).max(50),
  onSaleFrom: LocalDate,
  doorDays: z.array(LocalDate).min(1).max(10),
  acceptedTotalMinor: Minor.nonnegative().optional(),
});
export type EventPassCreate = z.output<typeof EventPassCreateSchema>;

export const EventPassParamsSchema = z.strictObject({ id: IdSchema, pid: IdSchema });

export const EventPassSchema = z.object({
  id: z.string(),
  orgId: IdSchema,
  size: z.string(),
  status: z.enum(['pending', 'active', 'ended']),
  timeZone: z.string(),
  onSaleFrom: LocalDate,
  templateIds: z.array(z.string()),
  /** Door days still held; empty once the pass has ended and released them. */
  doorDays: z.array(LocalDate),
  releasedDoorDays: z.array(LocalDate),
  feeMinor: Minor,
  acceptedTotalMinor: Minor,
  startsAt: TimestampSchema.nullable(),
  endsAt: TimestampSchema,
  /** Passes issued to attendees so far, from the usage meter. */
  attendees: z.number().int().nonnegative(),
  /** Emails sent for those passes so far, outside the plan's email meter. */
  emails: z.number().int().nonnegative(),
});
export type EventPassDto = z.infer<typeof EventPassSchema>;
