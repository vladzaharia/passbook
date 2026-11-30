import { z } from 'zod';

/** Confirm lets the held voids through for an hour; discard clears the hold and the next sync re-checks. */
export const VoidHoldActionSchema = z.object({ action: z.enum(['confirm', 'discard']) });
export type VoidHoldAction = z.infer<typeof VoidHoldActionSchema>;

/** A sync held for voiding too many passes, until an admin confirms or discards it. */
export const VoidHoldStateSchema = z
  .object({
    heldAt: z.number().int(),
    /** Passes the held run would void. */
    planned: z.number().int(),
    /** Live passes linked to the connection when it was held. */
    live: z.number().int(),
  })
  .nullable();
