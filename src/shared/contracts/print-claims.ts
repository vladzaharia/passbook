import { z } from 'zod';
import { TimestampSchema } from './common.ts';

/** What the claim page posts: the print code from the link's fragment. Typed codes may carry spaces and hyphens. */
export const PrintClaimBodySchema = z.strictObject({ code: z.string().min(1).max(64) });
export type PrintClaimBody = z.infer<typeof PrintClaimBodySchema>;

export const PRINT_CLAIM_PROVIDERS = ['apple', 'google'] as const;

/**
 * The wallet buttons for one claim. Each href uses the single-use grant and never names the pass or its
 * holder link. The grant works once, for ten minutes.
 */
export const PrintClaimSchema = z.object({
  buttons: z.array(z.object({ provider: z.enum(PRINT_CLAIM_PROVIDERS), href: z.string() })).min(1),
  expiresAt: TimestampSchema,
});
export type PrintClaim = z.infer<typeof PrintClaimSchema>;

export const PrintClaimGrantParamSchema = z.object({
  grant: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
});
