import { z } from 'zod';

/**
 * Messages the pre-cutover Worker may still have queued. They carry no tenant binding, so they are
 * never run: the consumer logs them, retains a connection.webhook as ignored, and acknowledges.
 */
export const LegacyJobSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('connection.webhook'),
      connectionId: z.string(),
      eventId: z.string(),
      refs: z.array(z.string()),
    })
    .strict(),
  z
    .object({
      kind: z.literal('pass.refresh'),
      passId: z.string(),
      trigger: z.string(),
      actorId: z.string().nullable(),
    })
    .strict(),
]);
export type LegacyJob = z.infer<typeof LegacyJobSchema>;
