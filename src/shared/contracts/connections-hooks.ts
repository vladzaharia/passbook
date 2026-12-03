import { z } from 'zod';

export const HookStateSchema = z.object({
  registered: z.number().int().min(0),
  expiresAt: z.number().int().nullable(),
});
export type HookState = z.infer<typeof HookStateSchema>;

export const HookActionParamSchema = z.object({
  id: z.string().min(1).max(64),
  action: z.enum(['register', 'unregister']),
});

/** Epoch milliseconds; the window the vendor is asked to replay. */
export const BackfillSchema = z
  .object({ from: z.number().int().min(0), to: z.number().int().min(0) })
  .refine((v) => v.from < v.to, { message: 'from must be before to', path: ['from'] })
  .describe(
    'One run per connection, and a backfill is never joined. The same window again while its run is open returns that run; once it finishes, the same window starts a new run. Any other request while a sync or backfill runs gets 409 CONNECTION_SYNC_RUNNING.',
  );
export type BackfillInput = z.infer<typeof BackfillSchema>;

export const BackfillResponseSchema = z.object({
  runId: z.string(),
  operationId: z.string().nullable(),
});
