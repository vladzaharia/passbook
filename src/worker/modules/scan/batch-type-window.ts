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
const closeOf = (c: OpenTypeChange) =>
  Math.min(
    c.applied_at ?? Number.POSITIVE_INFINITY,
    c.next_at ?? Number.POSITIVE_INFINITY,
    c.at + MAX_WINDOW_MS,
  );

export async function loadTypeWindow(
  db: D1Database,
  actor: ScanActor,
  oldestTs: number,
  slackMs: number,
): Promise<TypeWindow> {
  const scanner = actor.scanner;
  const changes = scanner ? await openTypeChanges(db, scanner, oldestTs, MAX_WINDOW_MS) : [];
  return (ts) => {
    const c = changes.find((x) => ts < closeOf(x));
    if (!c) return null;
    const inside = (c.contact_before === null || c.contact_before - slackMs <= ts) && ts <= c.at;
    return trustClass(c.from_type) === trustClass(c.to_type) && inside ? null : c;
  };
}
