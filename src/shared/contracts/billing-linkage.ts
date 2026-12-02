import { z } from 'zod';
import { IdSchema, PageQuerySchema, pageOf, TimestampSchema } from './common.ts';

export const LinkageSignalSchema = z.enum(['admin', 'contact', 'identity', 'domain']);
export const LinkageStatusSchema = z.enum(['open', 'combined', 'dismissed']);

export const LinkageOrgSchema = z.object({ id: IdSchema, name: z.string(), slug: z.string() });

export const LinkageFindingSchema = z.object({
  id: IdSchema,
  signal: LinkageSignalSchema,
  /** The shared value: a user id, a contact address, a signing identity id or a domain. */
  key: z.string(),
  status: LinkageStatusSchema,
  orgs: z.array(LinkageOrgSchema),
  payerOrgId: IdSchema.nullable(),
  firstSeenAt: TimestampSchema,
  decidedAt: TimestampSchema.nullable(),
});

export const LinkageListQuerySchema = PageQuerySchema.extend({
  status: LinkageStatusSchema.optional(),
});
export const LinkageListSchema = pageOf(LinkageFindingSchema);

export const LinkageParamsSchema = z.strictObject({ id: IdSchema });
/** The org the others are billed through. It must be one of the finding's orgs. */
export const LinkageCombineSchema = z.strictObject({ payerOrgId: IdSchema });

export type LinkageFindingDto = z.infer<typeof LinkageFindingSchema>;
export type LinkageSignal = z.infer<typeof LinkageSignalSchema>;
