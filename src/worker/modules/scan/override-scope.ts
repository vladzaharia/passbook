// Who may let in whose refusal (SA §20.6). The device that refused may; an admin for a session-less scan.
// Everyone else gets the answer of an unknown id. Held scans reach other devices through Requests (SD1).
import { classifyD1Error } from '../../platform/db.ts';
import type { ScanActor } from './guard.ts';
import type { CoveredRow } from './repo-watch-cover.ts';

/** The live window: a refusal older than this can no longer be let through (SA 10 widens to 15). */
export const OVERRIDE_WINDOW_MS = 15 * 60_000;

export interface OverrideTarget extends CoveredRow {
  actorKey: string;
}

export function mayOverrideScan(actor: ScanActor, target: OverrideTarget): boolean {
  if (target.actorKey === actor.actorKey) return true;
  // Act evaluates at the actor's own session and places, so only scans of that session can be let in there.
  return actor.principal === 'admin' && !target.sessionId;
}

/** The same rule in SQL over `scans q`: own scans, an admin's session-less scans. */
export function overrideScopeSql(actor: ScanActor): {
  sql: string;
  params: (string | number | null)[];
} {
  if (actor.principal === 'admin')
    return { sql: '(q.actor_key = ? OR q.session_id IS NULL)', params: [actor.actorKey] };
  return { sql: 'q.actor_key = ?', params: [actor.actorKey] };
}

/** The one device told that its refusal was let in: the refusing one, and never the device that did it. */
export const resolvedTarget = (
  actor: ScanActor,
  target: { scannerId: string | null },
): string | null =>
  target.scannerId && target.scannerId !== actor.scanner?.id ? target.scannerId : null;

/** A claim met `scans_override_once`: another scan holds this heads-up or refusal, pending or won. */
export function isOverrideOnceViolation(error: unknown): boolean {
  const info = classifyD1Error(error);
  return info?.kind === 'unique' && /scans_override_once|scans\.override_of/.test(info.detail);
}
