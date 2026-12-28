import { STEP_UP_SECONDS } from '../../../shared/sign-in.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ScanActor } from '../scan/actor.ts';
import { type Review, reviewScope } from '../scan/repo-profile-checks.ts';

export interface CardAssignment {
  bindingId: string;
  assignmentId: string;
  generation: number;
  credentialId: string;
  hint: string;
  system: 'uid' | 'sun';
}

const current = `FROM credential_bindings b
  JOIN carrier_assignments assignment ON assignment.id=b.assignment_id AND assignment.generation=b.assignment_generation
    AND assignment.kind='registered' AND assignment.closed_at IS NULL
  JOIN carriers carrier ON carrier.id=b.carrier_id AND carrier.generation=assignment.generation
    AND carrier.custody_state='assigned'
  JOIN carrier_environments environment ON environment.id=b.credential_id AND environment.state='commissioned'
  JOIN nfc_tags tag ON tag.id=environment.tag_id AND tag.status='active' AND tag.lost_at IS NULL
  JOIN carrier_handoffs h ON h.id=assignment.handoff_id AND h.pass_id=b.pass_id AND h.used_at=assignment.starts_at
  JOIN profile_relationships rel ON rel.id=h.relationship_id AND rel.relationship_generation=h.relationship_generation
    AND rel.subject_id=b.subject_id AND rel.ended_at IS NULL
  JOIN subject_links link ON link.id=rel.subject_link_id AND link.ended_at IS NULL AND link.test_person_id=assignment.test_person_id
  WHERE b.org_id=? AND b.mode=? AND b.pass_id=? AND b.state='active'
    AND tag.org_id=b.org_id AND tag.mode=b.mode AND tag.system=environment.system
    AND assignment.org_id=b.org_id AND assignment.mode=b.mode AND environment.org_id=b.org_id AND environment.mode=b.mode
    AND b.owner_generation=? AND b.credential_generation=? AND rel.id=? AND rel.relationship_generation=?
    AND rel.subject_id=? AND link.test_person_id=?`;
function parameters(row: Review) {
  return [
    row.passId,
    row.ownerGeneration,
    row.credentialGeneration,
    row.relationshipId,
    row.relationshipGeneration,
    row.subjectId,
    row.profileId,
  ];
}
export async function hasCard(db: D1Database, actor: ScanActor, row: Review) {
  return !!(await first(db, `SELECT 1 ${current} LIMIT 1`, [
    actor.orgId,
    actor.mode,
    ...parameters(row),
  ]));
}

export function matchingCard(
  db: D1Database,
  actor: ScanActor,
  row: Review,
  match: { ref: string } | { bindingId: string; system?: 'uid' },
) {
  const selector =
    'ref' in match
      ? "tag.tag_ref=? AND environment.system='uid' AND carrier.profile='basic'"
      : match.system === 'uid'
        ? "b.id=? AND environment.system='uid' AND carrier.profile='basic'"
        : "b.id=? AND environment.system='sun'";
  return first<CardAssignment>(
    db,
    `SELECT b.id AS bindingId,assignment.id AS assignmentId,assignment.generation,
    environment.id AS credentialId,tag.hint,environment.system ${current} AND ${selector}`,
    [actor.orgId, actor.mode, ...parameters(row), 'ref' in match ? match.ref : match.bindingId],
  );
}

export function currentCard(row: Review, card: CardAssignment): Check {
  const joined = current
    .slice(0, current.indexOf('WHERE b.org_id'))
    .replaceAll('=b.org_id', '={org}')
    .replaceAll('=b.mode', '={mode}');
  return tenantCheck(
    'lineage',
    `EXISTS(SELECT 1 ${joined}
    WHERE b.org_id={org} AND b.mode={mode} AND b.state='active' AND tag.org_id={org} AND tag.mode={mode} AND tag.system=environment.system
    AND assignment.org_id={org} AND assignment.mode={mode} AND environment.org_id={org} AND environment.mode={mode}
    AND json_array(b.pass_id,b.owner_generation,b.credential_generation,rel.id,rel.relationship_generation,rel.subject_id,
      link.test_person_id,b.id,assignment.id,assignment.generation,environment.id,environment.system)=?)`,
    [
      JSON.stringify([
        ...parameters(row),
        card.bindingId,
        card.assignmentId,
        card.generation,
        card.credentialId,
        card.system,
      ]),
    ],
  );
}

export function currentCardReview(row: Review): Check {
  return tenantCheck(
    'lineage',
    `EXISTS (SELECT 1 ${reviewScope}
    AND json_array(e.epoch,req.id,req.revision,req.state,r.id,r.relationship_generation,p.owner_generation,
      p.credential_generation,p.lifecycle_generation,r.subject_id,c.revision,c.suppressed,d.id,person.profile_revision,
      person.recovery_epoch,u.id,u.access_revision,person.id,l.id,pin.terms_json)=?)`,
    [
      row.passId,
      JSON.stringify([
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
      ]),
    ],
  );
}

export function cardCaseCheck(
  row: Review,
  caseId: string,
  presentationId: string,
  actorDigest: string,
  revision: number,
  now: number,
  resolved = false,
): Check {
  return tenantCheck(
    'lineage',
    `EXISTS(SELECT 1 FROM profile_desk_cases d
    JOIN profile_desk_presentations present ON present.case_id=d.id AND present.pass_id=d.pass_id AND present.consumed_at IS ${resolved ? 'NOT ' : ''}NULL
    JOIN profile_desk_proofs proof ON proof.id=d.proof_id AND proof.consumed_at IS NOT NULL
    JOIN profile_desk_challenges challenge ON challenge.id=proof.challenge_id AND challenge.cancelled_at IS NULL
    JOIN profile_desk_permissions permission ON permission.staff_id=d.staff_id AND permission.org_id={org} AND permission.mode={mode}
      AND permission.revision=challenge.permission_revision AND permission.may_open=1 AND permission.may_card=1
    JOIN sessions session ON session.id_hash=proof.session_id_hash AND session.user_id=proof.actor_user_id
    JOIN users account ON account.id=session.user_id AND account.status='active'
    WHERE d.org_id={org} AND d.mode={mode} AND d.state='${resolved ? 'resolved' : 'open'}'
      AND json_array(d.id,d.pass_id,d.request_id,d.actor_digest,d.revision,present.id,
        proof.relationship_id,proof.relationship_generation,proof.check_revision,proof.owner_generation,
        proof.credential_generation,proof.lifecycle_generation,proof.policy_epoch,proof.request_revision,
        proof.actor_user_id,proof.recovery_epoch,proof.profile_revision,proof.access_revision)=?
      AND d.expires_at>? AND present.expires_at>? AND proof.expires_at>? AND challenge.expires_at>?
      AND NOT EXISTS(SELECT 1 FROM profile_reset_invitations reset WHERE reset.org_id={org} AND reset.mode={mode}
        AND reset.request_id=d.request_id AND reset.state IN ('open','approved') AND reset.expires_at>?)
      AND session.revoked_at IS NULL AND session.client='web' AND session.amr='oidc' AND session.scope_org_id IS NULL
      AND session.expires_at>? AND session.idle_expires_at>? AND session.auth_time BETWEEN ? AND ? AND EXISTS(
        SELECT 1 FROM auth_identities login WHERE login.user_id=account.id AND login.provider='pocketid'
          AND login.created_at<=session.created_at))`,
    [
      JSON.stringify([
        caseId,
        row.passId,
        row.requestId,
        actorDigest,
        revision,
        presentationId,
        row.relationshipId,
        row.relationshipGeneration,
        row.checkRevision ?? 0,
        row.ownerGeneration,
        row.credentialGeneration,
        row.lifecycleGeneration,
        row.policyEpoch,
        row.requestRevision,
        row.actorUserId,
        row.recoveryEpoch,
        row.profileRevision,
        row.userAccessRevision,
      ]),
      now,
      now,
      now,
      now,
      now,
      now,
      now,
      now - STEP_UP_SECONDS * 1000,
      now,
    ],
  );
}

export interface CardRecord {
  id: string;
  expiresAt: number;
  kekVersion: number;
  iv: ArrayBuffer | number[];
  wrappedDek: ArrayBuffer | number[];
  ciphertext: ArrayBuffer | number[];
}
export function localRecord(
  db: D1Database,
  actor: ScanActor,
  row: Review,
  card: CardAssignment,
  now: number,
) {
  return first<CardRecord>(
    db,
    `SELECT id,expires_at AS expiresAt,kek_version AS kekVersion,iv,wrapped_dek AS wrappedDek,ciphertext
    FROM profile_card_details WHERE org_id=? AND mode=? AND pass_id=? AND request_id=? AND relationship_id=?
    AND relationship_generation=? AND binding_id=? AND assignment_id=? AND assignment_generation=? AND credential_id=?
    AND owner_generation=? AND credential_generation=? AND lifecycle_generation=? AND policy_epoch=?
    AND request_revision=? AND check_revision=? AND ended_at IS NULL AND expires_at>?`,
    [
      actor.orgId,
      actor.mode,
      row.passId,
      row.requestId,
      row.relationshipId,
      row.relationshipGeneration,
      card.bindingId,
      card.assignmentId,
      card.generation,
      card.credentialId,
      row.ownerGeneration,
      row.credentialGeneration,
      row.lifecycleGeneration,
      row.policyEpoch,
      row.requestRevision,
      row.checkRevision ?? 0,
      now,
    ],
  );
}
