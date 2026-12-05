export interface SweepCond {
  table: string;
  sql: string;
  params: (c: { cutoff: number; failedCutoff: number }) => number[];
  idExpr?: string;
  /** Key columns of a composite key; the id is then a JSON array of them. */
  cols?: string[];
}

/** True for a row scoped to an event that closed before the cutoff (the next `?`). */
const endedEvent = (table: string) =>
  `EXISTS (SELECT 1 FROM scan_events ev WHERE ev.id = substr(${table}.scope, 7)
     AND ev.org_id = ${table}.org_id AND ev.closes_at < ?)`;

export const ATTENDANCE_COND: Record<'scan_gates' | 'scan_presence', SweepCond> = {
  // Only gates that cannot gate again age out: a day's gate once its day is past the cutoff, an event's gate once
  // the event ended before it. '' and 'access' gates hold once-only and visit-count state and are never swept.
  scan_gates: {
    table: 'scan_gates',
    idExpr: 'json_array(scan_gates.pass_id, scan_gates.action_id, scan_gates.scope)',
    cols: ['pass_id', 'action_id', 'scope'],
    sql: `scan_gates.mode = 'live' AND scan_gates.last_at < ?
      AND (substr(scan_gates.scope, 1, 4) = 'day:'
        OR (substr(scan_gates.scope, 1, 6) = 'event:' AND ${endedEvent('scan_gates')}))`,
    params: (c) => [c.cutoff, c.cutoff],
  },
  // Presence only of an event that ended before the cutoff: a running event reads it for capacity and re-entry.
  scan_presence: {
    table: 'scan_presence',
    idExpr: 'json_array(scan_presence.pass_id, scan_presence.scope)',
    cols: ['pass_id', 'scope'],
    sql: `scan_presence.mode = 'live' AND scan_presence.last_entry_at < ?
      AND substr(scan_presence.scope, 1, 6) = 'event:' AND ${endedEvent('scan_presence')}`,
    params: (c) => [c.cutoff, c.cutoff],
  },
};
