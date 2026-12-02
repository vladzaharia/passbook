import { batch, stmt } from '../../platform/db.ts';

const OWNED_LIVE = `org_id = ? AND mode = 'live' AND owner_connection_id IS NOT NULL`;

/**
 * The org's plan no longer includes the Zapier connector: its Live owned hooks stop, with their pending deliveries
 * (Test is waived, so Test hooks stay). One batch with one audit row, each conditional on the disable having happened.
 * Returns how many hooks it disabled.
 */
export async function disableOwnedForPlan(
  db: D1Database,
  orgId: string,
  now: number,
): Promise<number> {
  const mine = `${OWNED_LIVE} AND status = 'disabled' AND disabled_reason = 'plan' AND disabled_at = ?`;
  const [disabled] = await batch(db, [
    stmt(
      db,
      `UPDATE webhook_endpoints SET status = 'disabled', disabled_at = ?, disabled_reason = 'plan',
         lane_token = NULL, lane_until = NULL
       WHERE ${OWNED_LIVE} AND status = 'active'`,
      [now, orgId],
    ),
    stmt(
      db,
      `UPDATE webhook_deliveries SET state = 'cancelled', finished_at = ?, last_error = 'PLAN'
       WHERE org_id = ? AND mode = 'live' AND state = 'pending' AND endpoint_id IN
         (SELECT id FROM webhook_endpoints WHERE ${mine})`,
      [now, orgId, orgId, now],
    ),
    stmt(
      db,
      `INSERT INTO audit_log (at, org_id, actor_type, action, target_type, target_id, detail)
       SELECT ?, ?, 'system', 'zapier.hooks_disabled', 'org', ?,
         json_object('reason', 'plan', 'count', (SELECT count(*) FROM webhook_endpoints WHERE ${mine}))
       WHERE EXISTS (SELECT 1 FROM webhook_endpoints WHERE ${mine})`,
      [now, orgId, orgId, orgId, now, orgId, now],
    ),
  ]);
  return disabled?.meta.changes ?? 0;
}

/**
 * The plan includes the connector again: the Live hooks it disabled come back, and only those (a revoked key or a
 * dead receiver stays off), and only while their connection still holds an open Live key. Counters start over.
 */
export async function resumeOwnedForPlan(
  db: D1Database,
  orgId: string,
  now: number,
): Promise<number> {
  const [resumed] = await batch(db, [
    stmt(
      db,
      `UPDATE webhook_endpoints SET status = 'active', disabled_at = NULL, disabled_reason = NULL,
         consecutive_failures = 0, failing_since = NULL
       WHERE ${OWNED_LIVE} AND status = 'disabled' AND disabled_reason = 'plan'
         AND EXISTS (SELECT 1 FROM api_key_connections b JOIN api_keys k ON k.id = b.key_id
           WHERE b.connection_id = webhook_endpoints.owner_connection_id AND k.mode = 'live'
             AND k.revoked_at IS NULL AND k.retire_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > ?))`,
      [orgId, now],
    ),
  ]);
  return resumed?.meta.changes ?? 0;
}
