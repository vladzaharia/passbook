import { z } from 'zod';
import { AcceptedOverlaySchema } from './billing-overlay.ts';
import { IsoDateSchema } from './broadcasts.ts';
import { IdSchema, PageQuerySchema, pageOf, TimestampSchema } from './common.ts';
import { QuoteFiguresSchema, QuoteInputSchema } from './quotes.ts';

export const QuoteStatusSchema = z.enum(['draft', 'sent', 'accepted', 'expired']);
export type QuoteStatus = z.infer<typeof QuoteStatusSchema>;

const NoteSchema = z.string().trim().min(1).max(500);
/** A calendar date; the one place a date is not in an org zone. */
const DateSchema = IsoDateSchema;

const WhoSchema = z.object({ at: TimestampSchema, by: z.string() });

const CustomerSchema = z.object({
  orgId: IdSchema.nullable(),
  orgName: z.string().nullable(),
  prospect: z.string().nullable(),
});

export const QuoteSchema = z.object({
  id: IdSchema,
  revision: z.number().int().positive(),
  /** Effective: a draft or sent quote past its valid-until day reads `expired`. */
  status: QuoteStatusSchema,
  customer: CustomerSchema,
  input: QuoteInputSchema,
  figures: QuoteFiguresSchema,
  quotedMinor: z.number().int().nonnegative(),
  suggestedMinor: z.number().int().nonnegative(),
  note: z.string().nullable(),
  catalogVersion: z.number().int(),
  /** The org's time zone when saved; a prospect's is the platform default. */
  zone: z.string(),
  expiresOn: DateSchema,
  expiresAt: TimestampSchema,
  created: WhoSchema,
  updated: WhoSchema,
  sent: WhoSchema.nullable(),
  accepted: WhoSchema.extend({ overlayId: IdSchema }).nullable(),
  expired: WhoSchema.nullable(),
});
export type QuoteDto = z.infer<typeof QuoteSchema>;

export const QuoteSummarySchema = z.object({
  id: IdSchema,
  status: QuoteStatusSchema,
  customer: CustomerSchema,
  suggestedMinor: z.number().int().nonnegative(),
  quotedMinor: z.number().int().nonnegative(),
  marginPct: z.number(),
  expiresOn: DateSchema,
  updatedAt: TimestampSchema,
});
export type QuoteSummaryDto = z.infer<typeof QuoteSummarySchema>;

export const CreateQuoteSchema = z.strictObject({
  input: QuoteInputSchema,
  note: NoteSchema.optional(),
  /** Defaults to 30 days out in the customer's zone; at most 180. */
  expiresOn: DateSchema.optional(),
});
export type CreateQuoteInput = z.infer<typeof CreateQuoteSchema>;

export const PatchQuoteSchema = z
  .strictObject({
    revision: z.number().int().positive(),
    input: QuoteInputSchema.optional(),
    note: NoteSchema.nullable().optional(),
    expiresOn: DateSchema.optional(),
  })
  .refine((b) => b.input !== undefined || b.note !== undefined || b.expiresOn !== undefined, {
    message: 'Change at least one field.',
    path: ['input'],
  });
export type PatchQuoteInput = z.infer<typeof PatchQuoteSchema>;

export const QuoteRevisionSchema = z.strictObject({ revision: z.number().int().positive() });
export const QuoteParamsSchema = z.strictObject({ id: IdSchema });

export const QuoteListQuerySchema = PageQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Comma-separated statuses, such as `draft,sent`. */
  status: z
    .string()
    .regex(/^(draft|sent|accepted|expired)(,(draft|sent|accepted|expired)){0,3}$/)
    .optional(),
  orgId: IdSchema.optional(),
});
export const QuoteListSchema = pageOf(QuoteSummarySchema);

export const AcceptQuoteSchema = z.strictObject({
  /** The organization that takes the terms; a quote saved for an org names that org. */
  orgId: IdSchema,
  /** Fills a quote saved without one; required when the price is now below the floor. */
  note: NoteSchema.optional(),
});
export type AcceptQuoteInput = z.infer<typeof AcceptQuoteSchema>;

export const QuoteAcceptedSchema = z.object({ quote: QuoteSchema, overlay: AcceptedOverlaySchema });
export type QuoteAcceptedDto = z.infer<typeof QuoteAcceptedSchema>;
