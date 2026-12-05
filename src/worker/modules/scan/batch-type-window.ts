import type { ScanActor } from './actor.ts';
import { CONTACT_GRACE_MS } from './repo-device.ts';
import { type OpenTypeChange, openTypeChanges } from './repo-device-type.ts';

/**
 * A read queued while the device's type was switched was made under the old type. Each change whose window
 * is still open at the read's date must cover it: only a read dated between the last contact before the
 * switch and the switch stands, within a trust class or across one (a Customer screen never makes a new scan:
 * nothing dated after the switch stands). `open` is the first such change whether or not the read is inside it.
 */
export type TypeWindow = ((clientTs: number) => OpenTypeChange | null) & {
  open(clientTs: number): OpenTypeChange | null;
};

/**
 * A change's window closes at the earliest of the device's answer, the next change, and this bound. The
 * server keeps no first-contact stamp (`contact_at` moves on every contact), so the bound stands in for it.
 */
export const MAX_WINDOW_MS = 24 * 60 * 60 * 1000;
/**
 * `floor` is the server's own last contact with the device (see `syncBatch`): a contact after the switch closes
 * the window a slack later. A read dated before the switch is never closed by it (`close >= at`).
 */
const closeOf = (c: OpenTypeChange, floor: number, slackMs: number) =>
  Math.min(
    c.applied_at ?? Number.POSITIVE_INFINITY,
    c.next_at ?? Number.POSITIVE_INFINITY,
    c.at + MAX_WINDOW_MS,
    floor > c.at ? floor + slackMs : Number.POSITIVE_INFINITY,
  );

export async function loadTypeWindow(
  db: D1Database,
  actor: ScanActor,
  oldestTs: number,
  slackMs: number,
  floor: number,
): Promise<TypeWindow> {
  const scanner = actor.scanner;
  const changes = scanner ? await openTypeChanges(db, scanner, oldestTs, MAX_WINDOW_MS) : [];
  const open = (ts: number) => changes.find((x) => ts < closeOf(x, floor, slackMs)) ?? null;
  const judge: TypeWindow = Object.assign(
    (ts: number) => {
      // Every change still open at the read's date must cover it: a later change refuses what an earlier one would accept.
      for (const c of changes) {
        if (ts >= closeOf(c, floor, slackMs)) continue;
        // With no `contact_before` there is no lower bound on a back-dated read.
        const inside =
          (c.contact_before === null || c.contact_before - slackMs <= ts) && ts <= c.at;
        if (!inside) return c;
      }
      return null;
    },
    { open },
  );
  return judge;
}

/**
 * A screen or kiosk drains the queue it held at the switch, and only while the switch is unanswered, inside the
 * hold the device itself keeps (`HOLD_MAX_MS` in `type-switch/switch.ts`, 24 h) and inside `CONTACT_GRACE_MS` of
 * the server's first contact after the switch (`reached_at`): a device that never reports still loses the window.
 * An unstamped change means the first contact is this request (the stamp trails the request by up to one
 * last-seen throttle). The device flushes before it reports the new type, so an answered switch has no queue
 * left. With no `contact_before` the reads have no lower bound, so none is admitted.
 */
export const drainAdmitted = (c: OpenTypeChange | null, now: number): boolean =>
  c !== null &&
  c.applied_at === null &&
  c.contact_before !== null &&
  now - c.at <= MAX_WINDOW_MS &&
  (c.reached_at === null || now <= c.reached_at + CONTACT_GRACE_MS);
