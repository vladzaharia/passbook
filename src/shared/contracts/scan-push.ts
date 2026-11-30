import { z } from 'zod';

const b64url = z
  .string()
  .min(8)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/);

const PUSH_SUFFIXES = ['.push.services.mozilla.com', '.notify.windows.com', '.push.apple.com'];

/** Only the browser vendors' push services: the Worker posts to this URL, so it must not be any host. */
export function isPushServiceUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return (
    url.protocol === 'https:' &&
    !url.port &&
    !url.username &&
    !url.password &&
    (host === 'fcm.googleapis.com' || PUSH_SUFFIXES.some((s) => host.endsWith(s)))
  );
}

/** What `PushManager.subscribe()` returns, as `toJSON()` gives it. */
export const ScanPushSubscribeSchema = z.object({
  endpoint: z.url().max(2048).refine(isPushServiceUrl, 'Use the browser push service endpoint.'),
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
