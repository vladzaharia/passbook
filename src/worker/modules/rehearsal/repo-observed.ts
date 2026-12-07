import { all } from '../../platform/db.ts';

/** One thing the person did: a row a lesson check can read. */
export interface ObservedRow {
  id: string;
  type: string;
  state: string | null;
  at: number;
}

/** The person's own kit passes: the ones a pass lesson watches. */
const KIT_PASSES = `SELECT entity_id FROM rehearsal_practice
  WHERE org_id = ? AND user_id = ? AND entity_kind = 'pass' AND piece LIKE 'pass:%'`;

const PASS_ACTIONS: Record<string, string> = {
  'pass.update': 'edit',
  'pass.rotate_link': 'rotate',
  'pass.void': 'void',
  'pass.unvoid': 'unvoid',
};

/**
 * The person's own edits, link rotations, voids and unvoids of their kit passes since `since`, from the
 * audit log (one row per action, whoever else touched the pass), and the device updates they requested.
 */
export async function passActionsSince(
  db: D1Database,
  orgId: string,
  userId: string,
  since: number,
): Promise<ObservedRow[]> {
  const audits = await all<{ id: number; action: string; at: number }>(
    db,
    `SELECT id, action, at FROM audit_log
     WHERE org_id = ? AND actor_type = 'user' AND actor_id = ? AND at >= ? AND target_type = 'pass'
       AND action IN ('pass.update', 'pass.rotate_link', 'pass.void', 'pass.unvoid')
       AND target_id IN (${KIT_PASSES})
     ORDER BY at DESC, id DESC LIMIT 100`,
    [orgId, userId, since, orgId, userId],
  );
  const refreshes = await all<{ id: string; at: number }>(
    db,
    `SELECT id, refresh_requested_at AS at FROM passes
     WHERE org_id = ? AND mode = 'test' AND refresh_requested_at >= ? AND id IN (${KIT_PASSES})
     LIMIT 50`,
    [orgId, since, orgId, userId],
  );
  return [
    ...audits.map((a) => ({
      id: `audit-${a.id}`,
      type: PASS_ACTIONS[a.action] ?? a.action,
      state: null,
      at: a.at,
    })),
    ...refreshes.map((r) => ({ id: `refresh-${r.id}`, type: 'update', state: null, at: r.at })),
  ];
}

/** The person's own Test messages since `since`: text (`message`) or field changes (`change`). */
export async function broadcastsSince(
  db: D1Database,
  orgId: string,
  userId: string,
  since: number,
): Promise<ObservedRow[]> {
  const rows = await all<{ id: string; kind: string; state: string; created_at: number }>(
    db,
    `SELECT id, kind, state, created_at FROM broadcasts
     WHERE org_id = ? AND mode = 'test' AND created_by_type = 'user' AND created_by_id = ?
       AND created_at >= ?
     ORDER BY created_at DESC, id DESC LIMIT 100`,
    [orgId, userId, since],
  );
  return rows.map((r) => ({ id: r.id, type: r.kind, state: r.state, at: r.created_at }));
}

/** The person's own Test automatic messages since `since`. */
export async function rulesSince(
  db: D1Database,
  orgId: string,
  userId: string,
  since: number,
): Promise<ObservedRow[]> {
  const rows = await all<{ id: string; state: string; created_at: number }>(
    db,
    `SELECT id, state, created_at FROM message_rules
     WHERE org_id = ? AND mode = 'test' AND created_by_type = 'user' AND created_by_id = ?
       AND created_at >= ?
     ORDER BY created_at DESC, id DESC LIMIT 100`,
    [orgId, userId, since],
  );
  return rows.map((r) => ({ id: r.id, type: 'rule', state: r.state, at: r.created_at }));
}
