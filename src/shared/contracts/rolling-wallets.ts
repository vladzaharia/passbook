import { z } from 'zod';

/**
 * What each wallet does with a rolling pass's code (badge-login D11, bl15 §6). A state only: no key, step,
 * handle or value. The live Windows code stays on the `/code` routes.
 */
export const RollingWalletStateSchema = z
  .object({
    intervalS: z.union([z.literal(60), z.literal(300), z.literal(600), z.literal(1800)]),
    wallets: z.array(
      z
        .object({
          wallet: z.enum(['google', 'apple', 'samsung']),
          /** Google: the interval. Apple: at least 30 minutes. Samsung: none. */
          cadenceS: z.number().int().nullable(),
          state: z.enum(['rotating', 'refreshing', 'off', 'held', 'not_saved']),
          /** Apple `moved`: a new phone took the badge. Google `second_save`: a second save held it. */
          binding: z.enum(['moved', 'second_save']).nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type RollingWalletState = z.infer<typeof RollingWalletStateSchema>;
