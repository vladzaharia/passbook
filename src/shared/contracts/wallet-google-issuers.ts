import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';

/** Google managed issuer: a child issuer PassBook makes for the org ("<Org> via PassBook"). */
export const GoogleManagedIssuerRequestSchema = z.strictObject({
  mode: z.literal('live'),
  /** A brand of the org; absent is the organization's own issuer. */
  brandId: IdSchema.optional(),
});

/** A platform admin finishes a parked run with an issuer made in the Google Pay & Wallet Console. */
export const CompleteGoogleManagedIssuerSchema = z.strictObject({
  issuerId: z.string().regex(/^[0-9]{1,32}$/),
  brandId: IdSchema.optional(),
});

export const GoogleManagedStatusQuerySchema = z.strictObject({ brandId: IdSchema.optional() });

export const GoogleIssuerRetireParamsSchema = z.strictObject({
  orgId: IdSchema,
  credentialId: IdSchema,
});

/** A managed Google issuer retired for good: its brand gets no replacement, existing objects keep updating. */
export const GoogleIssuerRetiredSchema = z.strictObject({
  credentialId: IdSchema,
  brandId: IdSchema.nullable(),
  retiredAt: TimestampSchema,
});

export type GoogleIssuerRetired = z.infer<typeof GoogleIssuerRetiredSchema>;
