import { z } from 'zod';

/**
 * The live code of a rolling pass for its holder (`/p/{token}/code`, `/b/{token}/{passId}/code`,
 * `/me/passes/{id}/code`). Times are durations from the server's clock at the response, never wall-clock
 * values: a wrong phone clock changes nothing. No step, handle, interval or channel is returned.
 */
export const HolderCodeSchema = z.object({
  /** The drawing only: no text, title or code string. */
  svg: z.string(),
  /** Fetch the next code in this many ms. */
  refreshInMs: z.number().int().nonnegative(),
  /** Show this code for at most this many ms. */
  validForMs: z.number().int().positive(),
});
export type HolderCodeDto = z.infer<typeof HolderCodeSchema>;
