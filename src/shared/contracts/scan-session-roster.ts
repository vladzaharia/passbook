import { z } from 'zod';
import { RosterRefuseSchema } from './accepted-codes.ts';
import { QuadRosterTagSchema } from './quad-code.ts';

export const ScanRosterEntrySchema = z.object({
  h: z.string().regex(/^[0-9a-f]{32}$/),
  status: z.enum(['active', 'voided', 'removed']),
  state: z.enum(['in', 'out']).nullable(),
  /** `in` counts for one venue day (a daily check-in), not for good. */
  day: z.boolean().optional(),
  /** A delta only: the pass left the session's scope, so the device deletes the hash instead of storing it. */
  gone: z.boolean().optional(),
  /** The kinds this entry refuses on this device (`accepted-codes.ts`); absent: all accepted. */
  refuse: RosterRefuseSchema.optional(),
  /** Ordinal within this response, shared by the entries of one pass (phone code, paper code): a door admits them as one. */
  g: z
    .string()
    .regex(/^[0-9]{1,6}$/)
    .optional(),
  /** Static passes only: HMAC(quadKey, QuadCode), 6 hex. Typed quads match it offline as "listed", never as a verified pass. */
  q: QuadRosterTagSchema.optional(),
});
