import { z } from 'zod';
import { TimestampSchema } from './common.ts';

const CidrSchema = z
  .string()
  .max(50)
  .regex(/^[0-9a-fA-F:.]+\/\d{1,3}$/, 'Use a range like 203.0.113.0/24.');

/** `scanners.settings.network` (D07-05): the networks a customer or monitor screen may attach from. Empty: any. */
export const ScreenNetworkSchema = z.strictObject({ cidrs: z.array(CidrSchema).max(20) });
export type ScreenNetwork = z.infer<typeof ScreenNetworkSchema>;

/** `PUT /scanning-sessions/{id}/devices/{deviceId}/network`: replaces the list. */
export const ScreenNetworkUpdateSchema = ScreenNetworkSchema.extend({
  revision: TimestampSchema.optional(),
  /** The list the caller loaded, null for an unreadable one; a different stored list is a conflict. */
  previous: z.array(CidrSchema).max(20).nullable().optional(),
});

/**
 * The screen lock stored in a scanner's `settings` JSON: no key is no lock. Null when the stored value cannot
 * be read, which the guard treats as a refusal.
 */
export function screenNetworkOf(settings: string): ScreenNetwork | null {
  let stored: unknown;
  try {
    stored = (JSON.parse(settings) as { network?: unknown } | null)?.network;
  } catch {
    // Unreadable JSON is reported by the caller as a refusal, not hidden here.
    return null;
  }
  if (stored === undefined) return { cidrs: [] };
  const parsed = ScreenNetworkSchema.safeParse(stored);
  return parsed.success ? parsed.data : null;
}
