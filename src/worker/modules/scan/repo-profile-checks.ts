import { type Check, rowIs } from '../../platform/authority-checks.ts';
import { condCheck, tenantCheck, tenantSql } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { delegatedUntilSql } from '../people/repo-delegation-sql.ts';
import type { ScanActor } from './actor.ts';
import { type CandidateMatchInput, candidateMatchPredicate } from './repo-resolve-candidates.ts';
import type { Found } from './resolve.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

/** Group and kiosk admission must discover a protected member before admitting its neighbors. */
export async function hasProtectedMember(db: D1Database, actor: ScanActor, passIds: string[]) {
  if (actor.mode !== 'test') return false;
  return !!(await first(
    db,
    `SELECT 1 FROM passes WHERE org_id=? AND mode=? AND profile_required=1
     AND id IN (SELECT value FROM json_each(?)) LIMIT 1`,
    [actor.orgId, actor.mode, JSON.stringify(passIds)],
  ));
}

/** The ordinary grant must never open a ledger claim for a gated candidate, even on a stale cache hit. */
export function profileCandidateChecks(
  actor: ScanActor,
  input: CandidateMatchInput | null,
  expectedPass?: string,
) {
  if (!input || actor.mode !== 'test')
    return expectedPass ? [tenantCheck('lineage', '0=1', [])] : [];
  const match = candidateMatchPredicate(input);
  const predicate = match.sql.replace(
    'org_id=p.org_id AND mode=p.mode',
    'pass_quad_codes.org_id={org} AND pass_quad_codes.mode={mode}',
  );
  return [
    tenantCheck(
      'lineage',
      `${expectedPass ? '' : 'NOT '}EXISTS (SELECT 1 FROM passes p WHERE p.org_id={org} AND p.mode={mode}
      AND (p.profile_required=1 ${
        expectedPass
          ? ''
          : `OR EXISTS (SELECT 1 FROM admission_allocations unit
        WHERE unit.org_id={org} AND unit.mode={mode} AND unit.pass_id=p.id AND unit.state='active')`
      })
      AND p.deleted_at IS NULL AND (${predicate})
      ${expectedPass ? 'AND p.id=?' : ''})`,
      expectedPass ? [...match.params, expectedPass] : match.params,
    ),
  ];
}

export interface Review {
  passId: string;
  policyEpoch: number;
  requestId: string;
  passPolicyId: string;
  profileId: string;
  linkId: string;
  userAccessRevision: number;
  relationshipId: string;
  relationshipGeneration: number;
  ownerGeneration: number;
  credentialGeneration: number;
  lifecycleGeneration: number;
  subjectId: string;
  requestRevision: number;
  state: string;
  terms: string;
  askAt: 'when_added' | 'first_scan';
  decisionId: string | null;
  boundAttempt: string | null;
  lobbyDeadline: number | null;
  checkRevision: number | null;
  suppressed: number | null;
  approvedAt: number | null;
  delegationUntil: number | null;
  profileRevision: number;
  recoveryEpoch: number;
  actorUserId: string;
}

// Only the unique, required check for the actual beneficiary may start a review. Multiple seats or
// multiple necessary checks need an explicit selection. There is no fallback to the holder's account.
// A family suppresses later prompts. Only the current request can withdraw its own grant.
function profileScope(required: boolean, includeVisit = false) {
  return `FROM passes p JOIN pass_profile_policy_epochs e ON e.pass_id=p.id AND e.org_id=p.org_id AND e.mode=p.mode
  JOIN pass_profile_policies pin ON pin.pass_id=p.id AND pin.org_id=p.org_id AND pin.mode=p.mode
    AND pin.required=${required ? 1 : 0} AND pin.action='check_in'
  JOIN profile_sharing_policies policy ON policy.policy_id=pin.policy_id AND policy.version=pin.policy_version
    AND policy.org_id=pin.org_id AND policy.mode=pin.mode AND policy.terms_json=pin.terms_json AND policy.retired_at IS NULL
  JOIN profile_requests req ON req.pass_policy_id=pin.id AND req.pass_id=p.id AND req.org_id=p.org_id AND req.mode=p.mode
  JOIN profile_relationships r ON r.id=req.relationship_id AND r.relationship_generation=req.relationship_generation
    AND r.owner_generation=p.owner_generation AND r.ended_at IS NULL
  JOIN subject_links l ON l.id=r.subject_link_id AND l.subject_id=r.subject_id AND l.ended_at IS NULL
  JOIN credential_subjects subject ON subject.id=r.subject_id AND subject.status='active'
  JOIN test_people person ON person.id=l.test_person_id AND person.status='active'
  JOIN users u ON u.id=person.user_id AND u.status='active'
  LEFT JOIN profile_checks c ON c.subject_id=r.subject_id AND c.family_id=pin.family_id AND c.action=pin.action
    AND c.recipient_id=json_extract(pin.terms_json,'$.recipientId') AND c.org_id=p.org_id AND c.mode=p.mode
  LEFT JOIN profile_decisions d ON d.request_id=req.id AND d.request_revision=req.revision AND d.operation='accept'
    AND d.check_revision<=c.revision AND COALESCE(d.beneficiary_user_id,d.actor_user_id)=u.id
    AND EXISTS(SELECT 1 FROM profile_view_outbox dest WHERE dest.id=d.id AND dest.check_id=c.id
      AND dest.org_id=p.org_id AND dest.mode=p.mode AND dest.pass_id=p.id AND dest.request_id=req.id
      AND dest.owner_generation=p.owner_generation AND dest.policy_epoch=e.epoch AND dest.relationship_id=r.id
      AND dest.person_id=person.id AND dest.recovery_epoch=person.recovery_epoch
      AND dest.desired_revision=person.profile_revision AND dest.closed=0)
  ${includeVisit ? 'JOIN scans v ON v.pass_id=p.id' : ''}
  WHERE p.org_id=? AND p.mode=? ${includeVisit ? '' : 'AND p.id=?'} AND p.profile_required=${required ? 1 : 0} AND p.status='active'
    AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined=0
    AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id=p.id AND t.state='pending')
    ${required ? 'AND (SELECT count(*) FROM pass_profile_policies x WHERE x.pass_id=p.id AND x.required=1)=1' : ''}
    AND (SELECT count(*) FROM profile_relationships x WHERE x.pass_id=p.id AND x.ended_at IS NULL)=1`;
}

export const reviewFields = `SELECT p.id AS passId,e.epoch AS policyEpoch,req.id AS requestId,
    r.id AS relationshipId,r.relationship_generation AS relationshipGeneration,p.owner_generation AS ownerGeneration,
    p.credential_generation AS credentialGeneration,p.lifecycle_generation AS lifecycleGeneration,r.subject_id AS subjectId,
    req.pass_policy_id AS passPolicyId,person.id AS profileId,l.id AS linkId,u.access_revision AS userAccessRevision,
    req.revision AS requestRevision, req.state, pin.terms_json AS terms,pin.ask_at AS askAt,
    d.id AS decisionId,CASE WHEN json_extract(pin.terms_json,'$.use')='ongoing' AND EXISTS(
      SELECT 1 FROM profile_completed_returns ret WHERE ret.decision_id=d.id
    ) THEN NULL ELSE d.return_attempt END AS boundAttempt,COALESCE(d.check_revision,c.revision) AS checkRevision,
    CASE WHEN d.id IS NULL THEN c.suppressed ELSE 0 END AS suppressed,d.created_at AS approvedAt,
    ${delegatedUntilSql} AS delegationUntil,
    (SELECT source.expires_at FROM profile_lobby_returns source WHERE source.decision_id=d.id
      AND source.session_id=?) AS lobbyDeadline,
    person.profile_revision AS profileRevision, person.recovery_epoch AS recoveryEpoch,u.id AS actorUserId`;

export async function reviewOf(db: D1Database, actor: ScanActor, passId: string) {
  const rows = await all<Review>(db, `${reviewFields} ${profileScope(true)} LIMIT 2`, [
    actor.staff && ['manager', 'desk'].includes(actor.role ?? '')
      ? (actor.scanningSession?.id ?? null)
      : null,
    actor.orgId,
    actor.mode,
    passId,
  ]);
  return rows.length === 1 ? rows[0] : null;
}

function scopedScope(required: boolean) {
  return profileScope(required)
    .replace(/(\w+)\.org_id=\w+\.org_id/g, '$1.org_id={org}')
    .replace(/(\w+)\.mode=\w+\.mode/g, '$1.mode={mode}')
    .replace('p.org_id=? AND p.mode=?', 'p.org_id={org} AND p.mode={mode}');
}

export const reviewScope = scopedScope(true);
export const optionalScope = profileScope(false, true);
export const scopedOptionalScope = scopedScope(false);

export function currentReview(row: Review) {
  return condCheck('lineage', currentReviewCondition(row, true));
}

export function currentReviewCondition(row: Review, required: boolean) {
  // The complete review shares one bounded statement with the guest, manager and card checks.
  const snapshot = [
    row.policyEpoch,
    row.requestId,
    row.requestRevision,
    row.state,
    row.relationshipId,
    row.relationshipGeneration,
    row.ownerGeneration,
    row.credentialGeneration,
    row.lifecycleGeneration,
    row.subjectId,
    row.checkRevision,
    row.suppressed,
    row.decisionId,
    row.profileRevision,
    row.recoveryEpoch,
    row.actorUserId,
    row.userAccessRevision,
    row.profileId,
    row.linkId,
    row.terms,
  ];
  return tenantSql(
    `EXISTS (SELECT 1 ${required ? reviewScope : scopedOptionalScope}
    AND json_array(e.epoch, req.id, req.revision, req.state, r.id, r.relationship_generation,
      p.owner_generation, p.credential_generation, p.lifecycle_generation, r.subject_id,
      COALESCE(d.check_revision,c.revision), CASE WHEN d.id IS NULL THEN c.suppressed ELSE 0 END,
      d.id, person.profile_revision, person.recovery_epoch, u.id, u.access_revision,
      person.id, l.id, pin.terms_json)
      = ?)`,
    [row.passId, JSON.stringify(snapshot)],
  );
}

export interface Attempt {
  id: string;
  scannerId: string;
  sessionId: string;
  actorDigest: string;
  inputDigest: string;
  operationKey: string;
  actionId: string;
  expiresAt: number;
  state: 'waiting' | 'ready' | 'closed' | 'used';
  sourceKind: 'unknown' | 'code' | 'local' | 'shared';
  sourceId: string | null;
  sourceActionId: string | null;
}

export function attemptOf(db: D1Database, actor: ScanActor, operationKey: string) {
  return first<Attempt & { passId: string; requestId: string; policyEpoch: number }>(
    db,
    `SELECT id,pass_id AS passId,request_id AS requestId,policy_epoch AS policyEpoch,scanner_id AS scannerId,
      session_id AS sessionId,actor_digest AS actorDigest,input_digest AS inputDigest,operation_key AS operationKey,
      action_id AS actionId,expires_at AS expiresAt,state,source_kind AS sourceKind,source_id AS sourceId,source_action_id AS sourceActionId FROM profile_review_attempts
     WHERE org_id=? AND mode=? AND scanner_id=? AND session_id=? AND operation_key=?`,
    [actor.orgId, actor.mode, actor.scanner?.id, actor.scanningSession?.id, operationKey],
  );
}

export async function reserveReview(
  ctx: ServiceContext,
  actor: ScanActor,
  found: Found,
  row: Review,
  a: Attempt,
  proofs: Check[] = [],
) {
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_check',
    now,
    target: row.passId,
    tables: ['profile_review_attempts'],
    pass: { id: row.passId, facts: { pass: found.pass, credential: {} } },
    credentialRefs: found.credentialTombstoneRefs,
    checks: [
      ...proofs,
      currentReview(row),
      rowIs('passes', row.passId, { row_version: found.pass.rowVersion }),
    ],
  });
  g.insertSelect(
    'profile_review_attempts',
    [
      'id',
      'pass_id',
      'request_id',
      'relationship_id',
      'relationship_generation',
      'policy_epoch',
      'owner_generation',
      'credential_generation',
      'lifecycle_generation',
      'scanner_id',
      'session_id',
      'operation_key',
      'actor_digest',
      'input_digest',
      'action_id',
      'state',
      'source_kind',
      'source_id',
      'source_action_id',
      'created_at',
      'expires_at',
    ],
    [
      a.id,
      row.passId,
      row.requestId,
      row.relationshipId,
      row.relationshipGeneration,
      row.policyEpoch,
      row.ownerGeneration,
      row.credentialGeneration,
      row.lifecycleGeneration,
      a.scannerId,
      a.sessionId,
      a.operationKey,
      a.actorDigest,
      a.inputDigest,
      a.actionId,
      'waiting',
      a.sourceKind,
      a.sourceId,
      a.sourceActionId,
      now,
      a.expiresAt,
    ],
  );
  await g.commit();
}
