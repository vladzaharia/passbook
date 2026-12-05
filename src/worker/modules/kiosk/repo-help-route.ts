import { first } from '../../platform/db.ts';
import { ONLINE_MS } from '../scan/dto-console.ts';
import { liveBindingSql } from '../scan/repo-staff-binding-check.ts';

/** An enabled Connections endpoint is subscribed to `help_request.opened` (K-D20), and the feed would carry it: the `scan_help_opened_feed` trigger's own conditions. */
export async function helpEndpointOn(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
): Promise<boolean> {
  const row = await first(
    db,
    `SELECT 1 FROM webhook_endpoints e
     WHERE e.org_id = ? AND e.mode = ? AND e.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM settings WHERE scope = 'platform' AND key = 'events.feed' AND value = '"off"')
       AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = e.org_id AND o.status = 'active' AND NOT (o.kind = 'developer' AND e.mode = 'live'))
       AND EXISTS (SELECT 1 FROM json_each(e.event_types) t WHERE t.value = 'help_request.opened')
     LIMIT 1`,
    [orgId, mode],
  );
  return row !== null;
}

/** A scan device of the session, online in the console's sense, holds a live sign-in of a person who can answer: a Manager, or a Desk when `needs` is desk. */
export async function answererSignedIn(
  db: D1Database,
  r: {
    orgId: string;
    mode: 'live' | 'test';
    sessionId: string;
    needs: 'desk' | 'manager';
    now: number;
  },
): Promise<boolean> {
  const live = liveBindingSql('d', 's', r.now);
  const row = await first(
    db,
    `SELECT 1 FROM scanning_devices sd
     JOIN scanners d ON d.id = sd.scanner_id
     JOIN scan_staff s ON s.id = d.staff_id AND s.org_id = d.org_id
     WHERE sd.session_id = ? AND sd.org_id = ? AND sd.mode = ?
       AND d.device_role = 'scan' AND d.revoked_at IS NULL AND d.last_seen_at >= ?
       AND s.role IN (${r.needs === 'manager' ? "'manager'" : "'desk','manager'"})
       AND ${live.sql}
     LIMIT 1`,
    [r.sessionId, r.orgId, r.mode, r.now - ONLINE_MS, ...live.params],
  );
  return row !== null;
}
