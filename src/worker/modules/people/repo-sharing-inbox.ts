import type { SessionAuth } from '../../platform/auth.ts';
import { all } from '../../platform/db.ts';
import { personalSessionGuard } from './repo-access.ts';
import { receiptState } from './repo-first-use.ts';

interface SharingRow {
  requestId: string;
  delegation: 'list' | 'preview' | null;
  allowBy: string | null;
  declineBy: string | null;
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
  query: {
    cursor?: string | undefined;
    passId?: string | undefined;
    limit: number;
    previewId?: string;
  },
  prompts: string[] | null,
) {
  const guard = personalSessionGuard(session, now, false);
  return all<SharingRow>(
    db,
    `WITH rights AS (
      SELECT d.org_id,d.mode,d.pass_id,d.request_id,d.relationship_id,d.relationship_generation,
        max(d.action='list') AS listed,max(d.action='preview') AS preview,
        max(CASE WHEN d.action='accept' THEN d.id END) AS allow_by,
        max(CASE WHEN d.action='decline' THEN d.id END) AS decline_by,
        d.purpose,d.audience_ref,d.outputs_json
      FROM person_delegations d
      WHERE d.delegate_user_id=? AND d.accepted_at IS NOT NULL AND d.revoked_at IS NULL
        AND d.expires_at>? AND d.action IN ('list','preview','accept','decline')
      GROUP BY d.org_id,d.mode,d.pass_id,d.request_id,d.relationship_id,d.relationship_generation,
               d.purpose,d.audience_ref,d.outputs_json
    )
    SELECT CASE WHEN p.user_id=? THEN NULL WHEN rights.preview=1 THEN 'preview' ELSE 'list' END AS delegation,
      rights.allow_by AS allowBy,rights.decline_by AS declineBy,
      q.id AS requestId,q.pass_id AS passId,template.name AS templateName,
      CASE WHEN p.user_id=? THEN ${receiptState} ELSE q.state END AS state,t.required,t.ask_at AS askAt,t.terms_json AS termsJson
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
      AND p.status='active'
    JOIN users beneficiary ON beneficiary.id=p.user_id AND beneficiary.status='active'
    JOIN pass_profile_policies t ON t.org_id=q.org_id AND t.mode=q.mode AND t.pass_id=q.pass_id AND t.id=q.pass_policy_id
    LEFT JOIN rights ON rights.org_id=q.org_id AND rights.mode=q.mode AND rights.pass_id=q.pass_id
      AND rights.request_id=q.id AND rights.relationship_id=q.relationship_id
      AND rights.relationship_generation=q.relationship_generation
      AND rights.purpose=json_extract(t.terms_json,'$.purpose')
      AND rights.audience_ref=json_extract(t.terms_json,'$.recipientId')
      AND rights.outputs_json=json_extract(t.terms_json,'$.outputs')
    WHERE q.mode='test' AND ${query.previewId ? 'q.id=? AND rights.preview=1' : '(p.user_id=? OR rights.listed=1)'}
      ${prompts === null ? '' : "AND (q.state NOT IN ('upcoming','pending') OR q.org_id IN (SELECT value FROM json_each(?)))"}
      AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=pass.id AND x.state='pending')
      ${query.passId ? 'AND q.pass_id=?' : ''} ${query.cursor ? 'AND q.id>?' : ''} AND ${guard.sql}
    ORDER BY q.id LIMIT ?`,
    [
      session.userId,
      now,
      session.userId,
      session.userId,
      query.previewId ?? session.userId,
      ...(prompts === null ? [] : [JSON.stringify(prompts)]),
      ...(query.passId ? [query.passId] : []),
      ...(query.cursor ? [query.cursor] : []),
      ...guard.params,
      query.limit + 1,
    ],
  );
}
