import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScannerRow } from './repo-device.ts';
import { touchStepUp } from './repo-device-step.ts';
import { STAFF_TOUCH_EVERY_MS } from './staff-limits.ts';

/**
 * The scanner writes a person makes by a gesture (a tap, a typed search, a sign-in), by method and the
 * full route template under `/scan`. Only a successful one of these moves a step-up's idle clock.
 * Everything else is not listed and never counts: default deny. That covers a resend (`PUT /draft`),
 * a report (`POST /device`), a sync (`POST /batch`), a poll, the automatic `POST /resolve`, the kiosk's
 * routes (a guest's taps) and any route added later. `POST /actions` counts through `personAct`, not
 * this list. A test pins every entry to a registered route; keep it in step with `bl5-notes.md`.
 */
export const GESTURES: readonly (readonly [string, string])[] = [
  ['POST', '/lookup'],
  ['POST', '/mark-out'],
  ['POST', '/overrides'],
  ['POST', '/session/open-now'],
  ['POST', '/scans/:scanId/undo'],
  ['POST', '/tags/inspect'],
  ['POST', '/tags/bind'],
  ['POST', '/tags/bindings/:bindingId/undo'],
  ['POST', '/passes/:passId/photo'],
  ['POST', '/passes/:passId/notes'],
  ['POST', '/notes/sync'],
  ['PATCH', '/passes/:passId/notes/:noteId'],
  ['DELETE', '/passes/:passId/notes/:noteId'],
  ['POST', '/staff/pin'],
  ['POST', '/staff/extend'],
];

const compiled = GESTURES.map(
  ([method, template]) =>
    [
      method,
      new RegExp(`^/api(?:/v\\d+)?/scan${template.replace(/:[A-Za-z]+/g, '[^/]+')}$`),
    ] as const,
);

export const isGesture = (method: string, path: string): boolean =>
  compiled.some(([m, re]) => m === method && re.test(path));

const acts = new WeakSet<object>();

/**
 * Called by the `/actions` handler with the body it validated. The server cannot see a gesture: the
 * rule is that the client says a person did this (`actionId` is not `auto`, no approval rides on it)
 * and that it is a first-time act (a replayed idempotency key is never one). A scripted client can
 * claim it; a camera read, a reconnect resend and an auto-redeemed approval do not.
 */
export function personAct<T extends { replay?: boolean }>(
  c: object,
  req: { actionId: string; approval?: unknown },
  outcome: T,
): T {
  if (req.actionId !== 'auto' && !req.approval && !outcome.replay) acts.add(c);
  return outcome;
}

const guestRoutes = new WeakSet<object>();

/**
 * A kiosk guest route answers as the guest device. A signed-in person's binding is still on the row,
 * so only the route flag, not the binding, keeps guest traffic from stamping their step-up.
 */
export const markGuestRoute = (c: object): void => {
  guestRoutes.add(c);
};

/** For tests: whether `personAct` marked this request. */
export const wasPersonAct = (c: object): boolean => acts.has(c);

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
  if (
    ok &&
    !keepIdle &&
    !guestRoutes.has(c) &&
    scanner?.staffStepLevel != null &&
    (acts.has(c) || isGesture(c.req.method, c.req.path))
  )
    await touchStepUp(ctx.env.DB, scanner, ctx.clock.now(), STAFF_TOUCH_EVERY_MS);
}
