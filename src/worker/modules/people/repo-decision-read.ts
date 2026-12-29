import type { SessionAuth } from '../../platform/auth.ts';
import { first } from '../../platform/db.ts';
import { personalSessionGuard } from './repo-access.ts';
import { receiptState } from './repo-first-use.ts';

export interface DecisionRequest {
  id: string;
  orgId: string;
  mode: 'test';
  passId: string;
  passPolicyId: string;
  relationshipId: string;
  relationshipGeneration: number;
  ownerGeneration: number;
  subjectId: string;
  linkId: string;
  profileId: string;
  state: 'upcoming' | 'pending' | 'approved' | 'declined' | 'withdrawn' | 'used' | 'expired';
  revision: number;
  required: number;
  askAt: 'when_added' | 'first_scan';
  termsJson: string;
  policyEpoch: number;
  beneficiaryUserId?: string;
}
export type DelegatedChoice = { id: string; operation: 'accept' | 'decline' };

export function decisionRequest(
  db: D1Database,
  session: SessionAuth,
  now: number,
  id: string,
  write: boolean,
  delegated?: DelegatedChoice,
) {
  const guard = personalSessionGuard(session, now, write);
  return first<DecisionRequest>(
    db,
    `SELECT q.id,q.org_id AS orgId,q.mode,q.pass_id AS passId,
    q.pass_policy_id AS passPolicyId,q.relationship_id AS relationshipId,
    q.relationship_generation AS relationshipGeneration,r.owner_generation AS ownerGeneration,
    r.subject_id AS subjectId,r.subject_link_id AS linkId,p.id AS profileId,
    ${delegated ? 'q.state' : receiptState} AS state,q.revision,t.required,t.ask_at AS askAt,t.terms_json AS termsJson,
    COALESCE(e.epoch,0) AS policyEpoch, p.user_id AS beneficiaryUserId
    FROM profile_requests q
    JOIN profile_relationships r ON r.org_id=q.org_id AND r.mode=q.mode AND r.pass_id=q.pass_id
      AND r.id=q.relationship_id AND r.relationship_generation=q.relationship_generation AND r.ended_at IS NULL
    JOIN passes pass ON pass.id=q.pass_id AND pass.org_id=q.org_id AND pass.mode=q.mode
      AND pass.owner_generation=r.owner_generation AND pass.status='active' AND pass.deleted_at IS NULL
      AND pass.removed_at IS NULL AND pass.test_data_quarantined=0
    JOIN orgs o ON o.id=q.org_id AND o.status='active'
    JOIN subject_links l ON l.org_id=r.org_id AND l.mode=r.mode AND l.id=r.subject_link_id
      AND l.subject_id=r.subject_id AND l.ended_at IS NULL
    JOIN credential_subjects s ON s.org_id=l.org_id AND s.mode=l.mode AND s.id=l.subject_id AND s.status='active'
    JOIN test_people p ON p.org_id=l.org_id AND p.mode=l.mode AND p.id=l.test_person_id
      AND p.status='active'
    JOIN users subject_account ON subject_account.id=p.user_id AND subject_account.status='active'
    JOIN pass_profile_policies t ON t.org_id=q.org_id AND t.mode=q.mode AND t.pass_id=q.pass_id AND t.id=q.pass_policy_id
    LEFT JOIN pass_profile_policy_epochs e ON e.org_id=q.org_id AND e.mode=q.mode AND e.pass_id=q.pass_id
    WHERE ${
      delegated
        ? `p.user_id<>? AND EXISTS(SELECT 1 FROM person_delegations d
      JOIN person_delegations preview ON preview.request_id=d.request_id AND preview.relationship_id=d.relationship_id
       AND preview.relationship_generation=d.relationship_generation AND preview.action='preview'
       AND preview.delegate_user_id=d.delegate_user_id AND preview.revoked_at IS NULL
       AND preview.accepted_at<=? AND preview.expires_at>?
      WHERE d.org_id=q.org_id AND d.mode=q.mode AND d.pass_id=q.pass_id AND d.request_id=q.id
        AND d.relationship_id=r.id AND d.relationship_generation=r.relationship_generation
        AND d.delegate_user_id=? AND d.id=? AND d.action=? AND d.revoked_at IS NULL
        AND d.accepted_at<=? AND d.expires_at>?
        AND d.purpose=json_extract(t.terms_json,'$.purpose') AND d.audience_ref=json_extract(t.terms_json,'$.recipientId')
        AND d.outputs_json=json_extract(t.terms_json,'$.outputs'))`
        : 'p.user_id=?'
    }
      AND q.id=? AND q.mode='test'
      AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=pass.id AND x.state='pending')
      AND ${guard.sql}`,
    [
      session.userId,
      ...(delegated ? [now, now, session.userId, delegated.id, delegated.operation, now, now] : []),
      id,
      ...guard.params,
    ],
  );
}

export function decisionReceipt(
  db: D1Database,
  session: SessionAuth,
  now: number,
  row: DecisionRequest,
  keyHash: string,
) {
  const guard = personalSessionGuard(session, now, true);
  return first<{
    id: string;
    bodyDigest: string;
    operation: 'accept' | 'decline' | 'withdraw';
    revision: number;
  }>(
    db,
    `SELECT id,body_digest AS bodyDigest,operation,request_revision AS revision FROM profile_decisions
     WHERE org_id=? AND mode=? AND pass_id=? AND request_id=? AND actor_user_id=? AND key_hash=? AND ${guard.sql}`,
    [row.orgId, row.mode, row.passId, row.id, session.userId, keyHash, ...guard.params],
  );
}
