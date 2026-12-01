import { eventAttendeesMeter } from '../../../shared/contracts/usage-event.ts';
import { first } from '../../platform/db.ts';

/** Attendees counted on an event pass so far, over every local day. */
export async function eventAttendees(
  db: D1Database,
  orgId: string,
  eventPassId: string,
): Promise<number> {
  const row = await first<{ n: number | null }>(
    db,
    'SELECT SUM(quantity) AS n FROM usage_daily WHERE org_id = ? AND meter = ?',
    [orgId, eventAttendeesMeter(eventPassId)],
  );
  return row?.n ?? 0;
}
