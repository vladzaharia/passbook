import { z } from 'zod';

/** Confirm lets the held voids through for an hour; discard clears the hold and the next sync re-checks. */
export const VoidHoldActionSchema = z.object({ action: z.enum(['confirm', 'discard']) });
export type VoidHoldAction = z.infer<typeof VoidHoldActionSchema>;
