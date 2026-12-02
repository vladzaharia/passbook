import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScannerRow } from './repo-device.ts';
import { touchStepUp } from './repo-device-step.ts';
import { STAFF_TOUCH_EVERY_MS } from './staff-limits.ts';

/**
 * The scanner writes a person makes by a gesture (a tap, a scan, a sign-in), by method and path
 * suffix. Only a successful one of these moves a step-up's idle clock. Everything else, a resend
 * (`PUT /draft`), a report (`POST /device`), a sync (`POST /batch`), a push subscription, a poll or a
 * heartbeat added later, is not listed and so never counts: default deny. Keep this list in step with
 * the route table and with `bl5-notes.md`.
 */
const GESTURES: readonly (readonly [string, RegExp])[] = [
  [
    'POST',
    /\/(?:actions|resolve|lookup|mark-out|overrides|role|sign-out|session|session\/open-now)$/,
  ],
  ['POST', /\/scans\/[^/]+\/undo$/],
  ['POST', /\/tags\/(?:inspect|bind|bindings\/[^/]+\/undo)$/],
  ['POST', /\/passes\/[^/]+\/(?:photo|notes)$/],
  ['PATCH', /\/passes\/[^/]+\/notes\/[^/]+$/],
  ['DELETE', /\/passes\/[^/]+\/notes\/[^/]+$/],
  ['POST', /\/overrides\/[^/]+\/note$/],
  ['POST', /\/staff\/(?:pin|extend)$/],
  ['POST', /\/help(?:\/[^/]+\/(?:claim|release|resolve|cancel))?$/],
];

export const isGesture = (method: string, path: string): boolean =>
  GESTURES.some(([m, re]) => m === method && re.test(path));

/** Runs the handler, then stamps the step-up's idle clock only when a gesture succeeded (2xx). */
export async function nextStamping(
  c: { req: { method: string; path: string }; res: { status: number } },
  next: () => Promise<void>,
  ctx: ServiceContext,
  scanner: ScannerRow | null,
  keepIdle?: boolean,
): Promise<void> {
  await next();
  const ok = c.res.status >= 200 && c.res.status < 300;
  if (ok && !keepIdle && scanner?.staffStepLevel != null && isGesture(c.req.method, c.req.path))
    await touchStepUp(ctx.env.DB, scanner, ctx.clock.now(), STAFF_TOUCH_EVERY_MS);
}
