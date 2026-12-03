import { z } from 'zod';
import { EmailSchema } from './common.ts';
import { MagicPreferSchema } from './session.ts';

/** A path the server built for the browser to follow: under /auth/, same origin, never absolute. */
export const SameOriginAuthPath = z
  .string()
  .max(1024)
  .refine(
    (value) => value.startsWith('/auth/') && !value.includes('//') && !value.includes('\\'),
    'Not a same-origin /auth/ path.',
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
