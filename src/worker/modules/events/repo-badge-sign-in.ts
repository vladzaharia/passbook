import type { Mode } from '../../../shared/contracts/common.ts';
import { insertEventStmt } from './repo.ts';

/**
 * The internal `badge_sign_in` event: a badge's first sign-in on its pass, the "first sign-in" step of the
 * onboarding state. It writes only while this link has none, and carries ids only. The statement joins the
 * sign-in's own batch, so a refused sign-in leaves no event.
 */
export function badgeSignInEventStmt(
  db: D1Database,
  input: { id: string; orgId: string; passId: string; mode: Mode; badgeId: string; at: number },
): D1PreparedStatement {
  return insertEventStmt(
    db,
    {
      id: input.id,
      org_id: input.orgId,
      pass_id: input.passId,
      mode: input.mode,
      kind: 'badge_sign_in',
      device: null,
      actor_type: 'system',
      actor_id: null,
      data: JSON.stringify({ badgeId: input.badgeId }),
      at: input.at,
    },
    {
      sql: "NOT EXISTS (SELECT 1 FROM pass_events e WHERE e.pass_id = p.id AND e.kind = 'badge_sign_in' AND json_extract(e.data, '$.badgeId') = ?)",
      params: [input.badgeId],
    },
  );
}
