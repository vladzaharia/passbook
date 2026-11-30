import { z } from 'zod';

const b64url = z
  .string()
  .min(8)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/);

/** What `PushManager.subscribe()` returns, as `toJSON()` gives it. */
export const ScanPushSubscribeSchema = z.object({
  endpoint: z.url().max(2048).startsWith('https://'),
  keys: z.object({ p256dh: b64url, auth: b64url }),
});

export const ScanPushStateSchema = z.object({
  /** Null when the platform has no VAPID keys: push is off. */
  publicKey: z.string().nullable(),
  subscribed: z.boolean(),
});

/** The only thing a push carries: ids, never a name or pass data. */
export const ScanPushPayloadSchema = z.object({
  type: z.literal('help'),
  id: z.string(),
  scannerId: z.string(),
});
export type ScanPushPayload = z.infer<typeof ScanPushPayloadSchema>;
