import type { Mode } from '../../../shared/contracts/common.ts';
import { first } from '../../platform/db.ts';

/**
 * Room for one more active rule under the plan's `messages.rules`: a missing value refuses, `null` has no
 * cap. Rules count per organization and mode, so Test rules do not use up the Live allowance. Binds: org,
 * mode, org.
 */
export const RULE_ROOM = `COALESCE((SELECT CASE json_type(v.value) WHEN 'null' THEN 1
    WHEN 'integer' THEN (SELECT COUNT(*) FROM message_rules WHERE org_id = ? AND mode = ? AND state = 'on')
      < CAST(v.value AS INTEGER) ELSE 0 END
  FROM org_entitlement_values v WHERE v.org_id = ? AND v.key = 'messages.rules'), 0) = 1`;

export const activeRules = async (db: D1Database, orgId: string, mode: Mode): Promise<number> =>
  (
    await first<{ n: number }>(
      db,
      "SELECT COUNT(*) AS n FROM message_rules WHERE org_id = ? AND mode = ? AND state = 'on'",
      [orgId, mode],
    )
  )?.n ?? 0;
