import { eventAttendeesMeter, eventEmailsMeter } from '../../../shared/contracts/usage-event.ts';
import { first } from '../../platform/db.ts';

/** Attendees counted on an event pass so far, over every local day. */
export async function eventAttendees(
  db: D1Database,
  orgId: string,
  eventPassId: string,
): Promise<number> {
  return eventMeterTotal(db, orgId, eventAttendeesMeter(eventPassId));
}

/** Emails sent for an event pass's attendees so far, over every local day. */
export async function eventEmails(
  db: D1Database,
  orgId: string,
  eventPassId: string,
): Promise<number> {
  return eventMeterTotal(db, orgId, eventEmailsMeter(eventPassId));
}

async function eventMeterTotal(db: D1Database, orgId: string, meter: string): Promise<number> {
  const row = await first<{ n: number | null }>(
    db,
    'SELECT SUM(quantity) AS n FROM usage_daily WHERE org_id = ? AND meter = ?',
    [orgId, meter],
  );
  return row?.n ?? 0;
}
