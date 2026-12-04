import type { DeviceType } from '../../../shared/scan-roles.ts';
import type { ScanActor } from './actor.ts';
import { type OpenTypeChange, openTypeChanges } from './repo-device-type.ts';

/** Scanner and Operator are one trust class; the other types are their own. */
const trustClass = (t: DeviceType) => (t === 'scanner' || t === 'operator' ? 'scan' : t);

/**
 * A read queued while the device's type was switched was made under the old type. The first change the
 * device had not yet applied at the read's date decides it: across a trust class every such read is
 * refused; within one, only a read dated between the last contact before the switch and the switch stands.
 */
export type TypeWindow = (clientTs: number) => OpenTypeChange | null;

export async function loadTypeWindow(
  db: D1Database,
  actor: ScanActor,
  oldestTs: number,
  slackMs: number,
): Promise<TypeWindow> {
  const scanner = actor.scanner;
  const changes = scanner ? await openTypeChanges(db, scanner, oldestTs) : [];
  return (ts) => {
    const c = changes.find((x) => ts < (x.applied_at ?? Number.POSITIVE_INFINITY));
    if (!c) return null;
    const inside = (c.contact_before === null || c.contact_before - slackMs <= ts) && ts <= c.at;
    return trustClass(c.from_type) === trustClass(c.to_type) && inside ? null : c;
  };
}
