import type { Mode } from '../../../shared/contracts/common.ts';
import { type Check, rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { all, first } from '../../platform/db.ts';
import { noOpenDispute, proofExpiry } from './repo-date-proof.ts';
import type { FieldHead } from './repo-fields.ts';

export interface OutputScope {
  orgId: string;
  mode: Mode;
  passId: string;
  relationshipId: string;
  relationshipGeneration: number;
  ownerGeneration: number;
}
export interface Beneficiary {
  id: string;
  userId: string;
  accessRevision: number;
  profileRevision: number;
  recoveryEpoch: number;
  subjectId: string;
  linkId: string;
}

export async function outputSubject(db: D1Database, scope: OutputScope) {
  const detail =
    scope.mode === 'test'
      ? 'test_people p ON p.org_id=l.org_id AND p.mode=l.mode AND p.id=l.test_person_id'
      : 'people p ON p.id=l.person_id';
  return first<Beneficiary>(
    db,
    `SELECT p.id, p.user_id AS userId, u.access_revision AS accessRevision,
       p.profile_revision AS profileRevision,p.recovery_epoch AS recoveryEpoch,
       l.subject_id AS subjectId,l.id AS linkId
     FROM profile_relationships r
     JOIN passes t ON t.id=r.pass_id AND t.org_id=r.org_id AND t.mode=r.mode
       AND t.owner_generation=r.owner_generation
     JOIN subject_links l ON l.org_id=r.org_id AND l.mode=r.mode
       AND l.subject_id=r.subject_id AND l.id=r.subject_link_id AND l.ended_at IS NULL
     JOIN credential_subjects s ON s.id=l.subject_id AND s.org_id=l.org_id AND s.mode=l.mode AND s.status='active'
     JOIN ${detail}
     JOIN users u ON u.id=p.user_id AND u.status='active'
     WHERE r.org_id=? AND r.mode=? AND r.id=? AND r.pass_id=?
       AND r.relationship_generation=? AND r.owner_generation=? AND r.ended_at IS NULL
       AND p.status='active'`,
    [
      scope.orgId,
      scope.mode,
      scope.relationshipId,
      scope.passId,
      scope.relationshipGeneration,
      scope.ownerGeneration,
    ],
  );
}

// A grant may act on the caller's tenant only. Capture the linkage again, even for a delegated decision.
export function outputChecks(scope: OutputScope, person: Beneficiary): Check[] {
  const test = scope.mode === 'test';
  return [
    rowIs('passes', scope.passId, { owner_generation: scope.ownerGeneration }),
    rowIs('profile_relationships', scope.relationshipId, {
      relationship_generation: scope.relationshipGeneration,
      owner_generation: scope.ownerGeneration,
      subject_id: person.subjectId,
      subject_link_id: person.linkId,
      ended_at: null,
    }),
    rowIs('subject_links', person.linkId, {
      [test ? 'test_person_id' : 'person_id']: person.id,
      subject_id: person.subjectId,
      ended_at: null,
    }),
    rowIs('credential_subjects', person.subjectId, { status: 'active' }),
    test
      ? rowIs(
          'test_people',
          person.id,
          {
            user_id: person.userId,
            status: 'active',
            profile_revision: person.profileRevision,
            recovery_epoch: person.recoveryEpoch,
          },
          'stale',
        )
      : rawCheck(
          'stale',
          `EXISTS(SELECT 1 FROM people WHERE id=? AND user_id=? AND status='active'
      AND profile_revision=? AND recovery_epoch=?)`,
          [person.id, person.userId, person.profileRevision, person.recoveryEpoch],
        ),
    rawCheck(
      'stale',
      "EXISTS(SELECT 1 FROM users WHERE id=? AND access_revision=? AND status='active')",
      [person.userId, person.accessRevision],
    ),
  ];
}

type Snapshot = Pick<Beneficiary, 'id' | 'userId' | 'profileRevision' | 'recoveryEpoch'>;

export async function availableHeads(
  db: D1Database,
  person: Snapshot,
  names: string[],
  now: number,
) {
  if (!names.length) return [];
  return all<FieldHead>(
    db,
    `SELECT f.id AS fieldId, f.field, f.slot, v.id AS versionId, v.revision,
      v.operation, v.assurance, v.created_at AS createdAt, v.kek_version AS kekVersion,
      ${proofExpiry} AS proofUntil, v.iv, v.wrapped_dek AS wrappedDek, v.ciphertext
     FROM person_fields f
     JOIN person_field_versions v ON f.id=v.field_id AND v.revision=(
       SELECT MAX(h.revision) FROM person_field_versions h WHERE h.field_id=f.id)
     JOIN people p ON f.person_id=p.id AND p.profile_revision=? AND p.recovery_epoch=? AND p.status='active'
     WHERE f.person_id=? AND p.user_id=? AND f.slot='primary' AND v.operation='set'
       AND (f.field<>'birth_date' OR ${noOpenDispute})
       AND f.field IN (${names.map(() => '?').join(',')})`,
    [now, person.profileRevision, person.recoveryEpoch, person.id, person.userId, ...names],
  );
}

export function dateEvidence(personId: string, head: FieldHead, now: number) {
  return rawCheck(
    'stale',
    `EXISTS(SELECT 1 FROM people p
 JOIN person_field_versions v ON v.person_id=p.id
 WHERE p.id=? AND v.id=? AND ${noOpenDispute}
 AND (v.assurance='self' OR ${proofExpiry} IS NOT NULL))`,
    [personId, head.versionId, now],
  );
}

export function contactEvidence(
  userId: string,
  ref: { email: string; verifiedAt: number; verifiedVia: string },
) {
  return rawCheck(
    'stale',
    `EXISTS(SELECT 1 FROM user_emails
 WHERE user_id=? AND email=? AND verified_at=? AND verified_via=?)`,
    [userId, ref.email, ref.verifiedAt, ref.verifiedVia],
  );
}
