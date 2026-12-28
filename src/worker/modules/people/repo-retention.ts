import type { SessionAuth } from '../../platform/auth.ts';
import { all, first, run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type ProfileAccess, personalSessionGuard } from './repo-access.ts';

import { expireVisits } from './repo-visit-retention.ts';

export const HISTORY_MS = 90 * 86_400_000;
export type PrivacyState = 'active' | 'suspended' | 'erased';

export interface PrivacyAccess extends ProfileAccess {
  status: PrivacyState;
}

/** The account holder, including a suspended holder entitled to erase their profile. */
export function privacyAccess(db: D1Database, session: SessionAuth, now: number) {
  const guard = personalSessionGuard(session, now, true);
  return first<PrivacyAccess>(
    db,
    `SELECT p.id,p.user_id AS userId,p.status,p.profile_revision AS revision,
    p.recovery_epoch AS recoveryEpoch,u.access_revision AS accessRevision
    FROM people p JOIN users u ON u.id=p.user_id WHERE p.user_id=? AND ${guard.sql}`,
    [session.userId, ...guard.params],
  );
}

export async function changePrivacy(
  db: D1Database,
  session: SessionAuth,
  profile: PrivacyAccess,
  now: number,
  state: 'suspended' | 'erased',
) {
  const guard = personalSessionGuard(session, now, true);
  const result = await first<{ id: string }>(
    db,
    `UPDATE people SET status=?,recovery_epoch=recovery_epoch+1,
    profile_revision=profile_revision+1,updated_at=?
    WHERE id=? AND user_id=? AND status=? AND recovery_epoch=? AND profile_revision=?
      AND EXISTS (SELECT 1 FROM users WHERE id=? AND access_revision=?)
      AND ${guard.sql} RETURNING id`,
    [
      state,
      now,
      profile.id,
      session.userId,
      profile.status,
      profile.recoveryEpoch,
      profile.revision,
      session.userId,
      profile.accessRevision,
      ...guard.params,
    ],
  );
  return result?.id === profile.id;
}

/** Only superseded, inaccessible versions leave. A removed head remains a tombstone. */
export async function expireHistory(ctx: ServiceContext) {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  await expireVisits(ctx, now - HISTORY_MS);
  const gone = await run(
    db,
    `DELETE FROM person_field_versions WHERE id IN (
    SELECT v.id FROM person_field_versions v
    LEFT JOIN retained_person_versions r ON r.id=v.id
    WHERE r.id IS NULL OR (r.rank>1 AND r.created_at<=?)
    ORDER BY v.created_at,v.id LIMIT 100)`,
    [now - HISTORY_MS],
  );
  const media = await run(
    db,
    `DELETE FROM person_media WHERE id IN (
    SELECT m.id FROM person_media m WHERE m.state='history'
      AND NOT EXISTS (SELECT 1 FROM person_field_versions v WHERE v.id=m.id)
    ORDER BY m.created_at,m.id LIMIT 100)`,
  );
  await run(
    db,
    `UPDATE person_corrections SET state='expired' WHERE id IN (
    SELECT id FROM person_corrections WHERE state IN ('pending','disputed')
      AND expires_at<=? ORDER BY expires_at,id LIMIT 100)`,
    [now],
  );
  return { versions: gone.changes, portraits: media.changes };
}

/** No disclosed value, claim evidence or media key is included in the sharing index. */
export async function sharingIndex(
  db: D1Database,
  session: SessionAuth,
  profile: PrivacyAccess,
  now: number,
) {
  const guard = personalSessionGuard(session, now, true);
  return all<{
    orgId: string;
    passId: string;
    state: string;
    createdAt: number;
    lastAccess: number | null;
  }>(
    db,
    `SELECT q.org_id AS orgId,q.pass_id AS passId,q.state,q.created_at AS createdAt,
      (SELECT max(accessed_at) FROM (
        SELECT e.occurred_at AS accessed_at FROM profile_access_events e WHERE e.request_id=q.id
          AND e.org_id=q.org_id AND e.mode=q.mode AND e.pass_id=q.pass_id
        UNION ALL SELECT v.opened_at FROM profile_reset_views v WHERE v.request_id=q.id
          AND v.org_id=q.org_id AND v.mode=q.mode AND v.pass_id=q.pass_id
        UNION ALL SELECT h.created_at FROM profile_history_views h JOIN profile_access_events e ON e.id=h.view_id
          WHERE e.request_id=q.id AND h.org_id=q.org_id AND h.mode=q.mode AND h.pass_id=q.pass_id
      ) WHERE accessed_at>?) AS lastAccess
    FROM profile_requests q JOIN profile_relationships r ON r.org_id=q.org_id AND r.mode=q.mode
      AND r.pass_id=q.pass_id AND r.id=q.relationship_id AND r.relationship_generation=q.relationship_generation
    JOIN subject_links l ON l.org_id=r.org_id AND l.mode=r.mode AND l.id=r.subject_link_id
    JOIN test_people p ON p.org_id=l.org_id AND p.mode=l.mode AND p.id=l.test_person_id
    WHERE p.user_id=? AND p.status='active' AND l.ended_at IS NULL AND r.ended_at IS NULL
      AND ${guard.sql}
    ORDER BY q.created_at DESC,q.id LIMIT 100`,
    [now - HISTORY_MS, profile.userId, ...guard.params],
  );
}
