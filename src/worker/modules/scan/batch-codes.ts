import { first } from '../../platform/db.ts';
import type { ScanActor } from './actor.ts';

/**
 * When a door-side accepted-codes set last changed: this scanner's or any of its events' (`accepted_codes_at`,
 * moved only by a change to that set, never by another edit). 0 when none ever changed.
 */
export async function codesChangedAt(db: D1Database, actor: ScanActor): Promise<number> {
  const ids = (actor.events ?? (actor.event ? [{ event: actor.event }] : [])).map(
    (e) => e.event.id,
  );
  const row = await first<{ at: number | null }>(
    db,
    `SELECT MAX(
       COALESCE((SELECT accepted_codes_at FROM scanners WHERE id = ?), 0),
       COALESCE((SELECT MAX(accepted_codes_at) FROM scan_events WHERE id IN (SELECT value FROM json_each(?))), 0)
     ) AS at`,
    [actor.scanner?.id ?? '', JSON.stringify(ids)],
  );
  return row?.at ?? 0;
}

/**
 * A queued read is judged by the set in force when it syncs, never with a layer dropped: a narrowing since the
 * read can refuse what the door took, but the replay never admits a kind the current set refuses (fail closed).
 * The history of a set is not kept, so "the set as of the read" is not recoverable. True when a door-side set
 * changed after the read; the caller records it.
 */
export const codesChangedAfter = (changedAt: number, clientTs: number): boolean =>
  changedAt > clientTs;
