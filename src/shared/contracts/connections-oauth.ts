import { z } from 'zod';

/** Where to send the person. The redirect URI is fixed by the server and never part of the request. */
export const OAuthStartSchema = z.object({ url: z.string().url() });
export type OAuthStart = z.infer<typeof OAuthStartSchema>;

export const OAuthRevokeSchema = z.object({ revoked: z.literal(true) });

/** The callback redirects to the connection with `?oauth=` set to one of these. */
export const OAuthOutcomeSchema = z.enum(['connected', 'failed', 'refused', 'expired']);
export type OAuthOutcome = z.infer<typeof OAuthOutcomeSchema>;

/** The callback's query. Anything else a vendor adds is ignored. */
export const OAuthCallbackQuerySchema = z.object({
  state: z.string().min(16).max(200),
  code: z.string().min(1).max(2000).optional(),
  error: z.string().max(200).optional(),
});
