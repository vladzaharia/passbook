import type { SessionAuth } from '../../platform/auth.ts';
import { all } from '../../platform/db.ts';
import { personalSessionGuard } from './repo-access.ts';

interface SharingRow {
  requestId: string;
  passId: string;
  templateName: string;
  state: 'upcoming' | 'pending' | 'approved' | 'declined' | 'withdrawn' | 'used' | 'expired';
  required: number;
  askAt: 'when_added' | 'first_scan';
  termsJson: string;
}

export function sharingRows(
  db: D1Database,
  session: SessionAuth,
  now: number,
  query: { cursor?: string | undefined; passId?: string | undefined; limit: number },
  prompts: string[] | null,
) {
  const guard = personalSessionGuard(session, now, false);
  return all<SharingRow>(
    db,
    `SELECT q.id AS requestId,q.pass_id AS passId,template.name AS templateName,q.state,t.required,t.ask_at AS askAt,t.terms_json AS termsJson
    FROM profile_requests q
    JOIN profile_relationships r ON r.org_id=q.org_id AND r.mode=q.mode AND r.pass_id=q.pass_id
      AND r.id=q.relationship_id AND r.relationship_generation=q.relationship_generation AND r.ended_at IS NULL
    JOIN passes pass ON pass.id=q.pass_id AND pass.org_id=q.org_id AND pass.mode=q.mode
      AND pass.owner_generation=r.owner_generation AND pass.status='active' AND pass.deleted_at IS NULL
      AND pass.removed_at IS NULL AND pass.test_data_quarantined=0
    JOIN templates template ON template.id=pass.template_id
    JOIN orgs o ON o.id=q.org_id AND o.status='active'
    JOIN subject_links l ON l.org_id=r.org_id AND l.mode=r.mode AND l.id=r.subject_link_id
      AND l.subject_id=r.subject_id AND l.ended_at IS NULL
    JOIN credential_subjects s ON s.org_id=l.org_id AND s.mode=l.mode AND s.id=l.subject_id AND s.status='active'
    JOIN test_people p ON p.org_id=l.org_id AND p.mode=l.mode AND p.id=l.test_person_id
      AND p.user_id=? AND p.status='active'
    JOIN pass_profile_policies t ON t.org_id=q.org_id AND t.mode=q.mode AND t.pass_id=q.pass_id AND t.id=q.pass_policy_id
    WHERE q.mode='test' AND (q.state NOT IN ('upcoming','pending') OR ? IS NULL
        OR q.org_id IN (SELECT value FROM json_each(?))) AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=pass.id AND x.state='pending')
      ${query.passId ? 'AND q.pass_id=?' : ''} ${query.cursor ? 'AND q.id>?' : ''} AND ${guard.sql}
    ORDER BY q.id LIMIT ?`,
    [
      session.userId,
      ...(prompts === null ? [null, null] : [1, JSON.stringify(prompts)]),
      ...(query.passId ? [query.passId] : []),
      ...(query.cursor ? [query.cursor] : []),
      ...guard.params,
      query.limit + 1,
    ],
  );
}
