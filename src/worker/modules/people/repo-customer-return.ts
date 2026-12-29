import type { SessionAuth } from '../../platform/auth.ts';
import { first } from '../../platform/db.ts';
import { personalSessionGuard } from './repo-access.ts';

// The locator only narrows an authenticated query. An unrelated user receives no venue data.
export function privateReturn(db: D1Database, session: SessionAuth, hash: string, now: number) {
  const guard = personalSessionGuard(session, now, true);
  return first<{
    attemptId: string;
    requestId: string;
    orgId: string;
    sessionId: string;
    revision: number;
    passId: string;
    templateName: string;
    device: string;
    lobby: number;
    site: string;
    expiresAt: number;
    decided: number;
  }>(
    db,
    `SELECT a.id AS attemptId,a.request_id AS requestId,h.org_id AS orgId,a.session_id AS sessionId,h.request_revision AS revision,
   p.id AS passId,template.name AS templateName,s.name AS device,s.device_role='kiosk' AS lobby,ss.name AS site,a.expires_at AS expiresAt,
   EXISTS(SELECT 1 FROM profile_decisions done WHERE done.return_attempt=h.id) AS decided
 FROM profile_customer_returns h JOIN profile_review_attempts a ON a.id=h.id AND a.request_id=h.request_id
 JOIN profile_relationships r ON r.id=a.relationship_id AND r.ended_at IS NULL
   AND r.relationship_generation=a.relationship_generation
 JOIN subject_links l ON l.id=r.subject_link_id AND l.ended_at IS NULL
 JOIN test_people t ON t.id=l.test_person_id AND t.status='active' AND t.user_id=?
 JOIN scanners s ON s.id=a.scanner_id AND s.org_id=h.org_id AND s.mode=h.mode AND s.revoked_at IS NULL
   AND (s.device_role<>'kiosk' OR (s.paused_at IS NULL AND s.staff_id IS NULL))
   AND s.credential_epoch=h.scanner_epoch AND s.config_epoch=h.config_epoch
   AND (s.expires_at IS NULL OR s.expires_at>?) AND s.staff_id IS h.staff_id AND s.staff_since IS h.staff_since
 JOIN scanning_devices d ON d.scanner_id=a.scanner_id AND d.session_id=a.session_id
 JOIN scanning_sessions ss ON ss.id=d.session_id AND ss.config_epoch=h.session_epoch AND ss.status='active'
 JOIN passes p ON p.id=h.pass_id AND p.credential_generation=a.credential_generation
   AND p.owner_generation=a.owner_generation AND p.lifecycle_generation=a.lifecycle_generation
 JOIN templates template ON template.id=p.template_id
 JOIN pass_profile_policy_epochs ep ON ep.pass_id=p.id AND ep.epoch=a.policy_epoch
 WHERE h.locator_hash=? AND h.mode='test' AND a.state='waiting' AND a.expires_at>?
  AND (h.staff_id IS NULL OR EXISTS(SELECT 1 FROM scan_staff st WHERE st.id=h.staff_id AND st.auth_epoch=h.staff_epoch))
  AND ${guard.sql}`,
    [session.userId, now, hash, now, ...guard.params],
  );
}
