import { z } from 'zod';
import { EmailSchema } from './common.ts';
import { MagicPreferSchema } from './session.ts';

/**
 * A path the server built for the browser to follow: the Polaris or an org SSO start route, with at
 * most a percent-encoded `next`. Never absolute, never anything else under /auth/.
 */
export const SameOriginAuthPath = z
  .string()
  .max(1024)
  .regex(
    /^\/auth\/(oidc|org-sso\/[a-z0-9-]+)\/start(\?next=[A-Za-z0-9%._~!*'()-]*)?$/,
    'Not a sign-in start path.',
  );

export const SignInRequestSchema = z.object({
  email: EmailSchema,
  turnstileToken: z.string().min(1).max(2048),
  next: z.string().max(2048).optional(),
  /** Passed to the email branch. */
  prefer: MagicPreferSchema.optional(),
});
export type SignInRequest = z.infer<typeof SignInRequestSchema>;

export const SignInProviderRefSchema = z.object({ id: z.string(), label: z.string() });
export const SignInResponseSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('email') }),
  z.object({
    method: z.literal('redirect'),
    provider: SignInProviderRefSchema,
    url: SameOriginAuthPath,
  }),
  z.object({
    method: z.literal('choose'),
    providers: z.array(SignInProviderRefSchema.extend({ url: SameOriginAuthPath })).min(1),
    /** Show the "email me a link" row. */
    email: z.boolean(),
  }),
]);
export type SignInResponse = z.infer<typeof SignInResponseSchema>;
