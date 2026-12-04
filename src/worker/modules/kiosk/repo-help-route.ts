import { first } from '../../platform/db.ts';

/** An enabled Connections endpoint is subscribed to `help_request.opened` (K-D20). */
export async function helpEndpointOn(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
): Promise<boolean> {
  const row = await first(
    db,
    `SELECT 1 FROM webhook_endpoints e
     WHERE e.org_id = ? AND e.mode = ? AND e.status = 'active'
       AND EXISTS (SELECT 1 FROM json_each(e.event_types) t WHERE t.value = 'help_request.opened')
     LIMIT 1`,
    [orgId, mode],
  );
  return row !== null;
}
