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

/** The person's own kit template: a practice message may reach this and nothing else. */
const KIT_TEMPLATE = `SELECT entity_id FROM rehearsal_practice
  WHERE org_id = ? AND user_id = ? AND piece = 'template'`;

const PASS_ACTIONS: Record<string, string> = {
  'pass.update': 'edit',
  'pass.rotate_link': 'rotate',
  'pass.void': 'void',
  'pass.unvoid': 'unvoid',
};

/**
 * The person's own edits, link rotations, voids and unvoids of their kit passes since `since`, from the
 * audit log (one row per action, whoever else touched the pass), and the device updates on those passes.
 * Known limit: `refresh_requested_at` records no actor, so another admin's update of the same kit pass also shows.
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

/**
 * The person's own Test messages since `since`, text (`message`) or field changes (`change`), that reach
 * only their own kit template. Rule test-sends, retries and child rows are not the person's sends.
 */
export async function broadcastsSince(
  db: D1Database,
  orgId: string,
  userId: string,
  since: number,
): Promise<ObservedRow[]> {
  const rows = await all<{ id: string; kind: string; state: string; created_at: number }>(
    db,
    `SELECT b.id, b.kind, b.state, b.created_at FROM broadcasts b
     WHERE b.org_id = ? AND b.mode = 'test' AND b.created_by_type = 'user' AND b.created_by_id = ?
       AND b.created_at >= ? AND b.rule_id IS NULL AND b.parent_id IS NULL AND b.retry_of IS NULL
       AND EXISTS (SELECT 1 FROM json_each(b.target, '$.templateIds'))
       AND NOT EXISTS (SELECT 1 FROM json_each(b.target, '$.templateIds') t
         WHERE t.value NOT IN (${KIT_TEMPLATE}))
       AND json_array_length(COALESCE(json_extract(b.target, '$.passIds'), '[]')) = 0
     ORDER BY b.created_at DESC, b.id DESC LIMIT 100`,
    [orgId, userId, since, orgId, userId],
  );
  return rows.map((r) => ({ id: r.id, type: r.kind, state: r.state, at: r.created_at }));
}

/** The person's own Test automatic messages since `since` that reach only their own kit template. */
export async function rulesSince(
  db: D1Database,
  orgId: string,
  userId: string,
  since: number,
): Promise<ObservedRow[]> {
  const rows = await all<{ id: string; state: string; created_at: number }>(
    db,
    `SELECT r.id, r.state, r.created_at FROM message_rules r
     WHERE r.org_id = ? AND r.mode = 'test' AND r.created_by_type = 'user' AND r.created_by_id = ?
       AND r.created_at >= ?
       AND EXISTS (SELECT 1 FROM json_each(r.template_ids))
       AND NOT EXISTS (SELECT 1 FROM json_each(r.template_ids) t
         WHERE t.value NOT IN (${KIT_TEMPLATE}))
     ORDER BY r.created_at DESC, r.id DESC LIMIT 100`,
    [orgId, userId, since, orgId, userId],
  );
  return rows.map((r) => ({ id: r.id, type: 'rule', state: r.state, at: r.created_at }));
}

/**
 * Every Test message and automatic message the person made that reaches only their kit template, marked
 * or not: the ones Discard must stop so none keeps sending. Sent and cancelled messages are history.
 */
export async function kitMessagesOf(
  db: D1Database,
  orgId: string,
  userId: string,
): Promise<{ broadcasts: string[]; rules: string[] }> {
  const broadcasts = await all<{ id: string }>(
    db,
    `SELECT b.id FROM broadcasts b
     WHERE b.org_id = ? AND b.mode = 'test' AND b.created_by_type = 'user' AND b.created_by_id = ?
       AND b.state IN ('draft', 'scheduled') AND b.rule_id IS NULL
       AND EXISTS (SELECT 1 FROM json_each(b.target, '$.templateIds'))
       AND NOT EXISTS (SELECT 1 FROM json_each(b.target, '$.templateIds') t
         WHERE t.value NOT IN (${KIT_TEMPLATE}))
     LIMIT 100`,
    [orgId, userId, orgId, userId],
  );
  const rules = await all<{ id: string }>(
    db,
    `SELECT r.id FROM message_rules r
     WHERE r.org_id = ? AND r.mode = 'test' AND r.created_by_type = 'user' AND r.created_by_id = ?
       AND EXISTS (SELECT 1 FROM json_each(r.template_ids))
       AND NOT EXISTS (SELECT 1 FROM json_each(r.template_ids) t
         WHERE t.value NOT IN (${KIT_TEMPLATE}))
     LIMIT 100`,
    [orgId, userId, orgId, userId],
  );
  return { broadcasts: broadcasts.map((r) => r.id), rules: rules.map((r) => r.id) };
}
