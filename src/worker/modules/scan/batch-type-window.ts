import type { DeviceType } from '../../../shared/scan-roles.ts';
import type { ScanActor } from './actor.ts';
import { type OpenTypeChange, openTypeChanges } from './repo-device-type.ts';

/** Scanner and Operator are one trust class; the other types are their own. */
const trustClass = (t: DeviceType) => (t === 'scanner' || t === 'operator' ? 'scan' : t);

/**
 * A read queued while the device's type was switched was made under the old type. The first change whose window
 * is still open at the read's date decides it: across a trust class every such read is
 * refused; within one, only a read dated between the last contact before the switch and the switch stands.
 */
export type TypeWindow = (clientTs: number) => OpenTypeChange | null;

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
  return (ts) => {
    const open = changes.filter((x) => ts < closeOf(x, floor, slackMs));
    // The oldest open change decides, unless a later one (made at or after the read) crosses class.
    const c =
      open.find((x) => x.at >= ts && trustClass(x.from_type) !== trustClass(x.to_type)) ?? open[0];
    if (!c) return null;
    // With no `contact_before` there is no lower bound on a same-class back-dated read.
    const inside = (c.contact_before === null || c.contact_before - slackMs <= ts) && ts <= c.at;
    return trustClass(c.from_type) === trustClass(c.to_type) && inside ? null : c;
  };
}
