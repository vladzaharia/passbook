import type {
  CorrectionReceipt,
  CorrectionReview,
} from '../../../shared/contracts/person-corrections.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { batch, first, stmt } from '../../platform/db.ts';
import { type ReviewTarget, reviewGuard } from './repo-corrections.ts';
import type { FieldWrite } from './repo-fields.ts';

interface Approval {
  writeId: string;
  keyDigest: string;
  requestDigest: string;
  field: FieldWrite;
  source: Extract<CorrectionReview, { decision: 'approve' }>['source'];
  until: number;
}
export async function commitCorrection(
  db: D1Database,
  session: SessionAuth,
  target: ReviewTarget,
  now: number,
  approved: Approval,
) {
  const guard = reviewGuard(session, now);
  const { writeId, field } = approved;
  const e = field.envelope;
  const next = target.revision + 1;
  const [, reserved, , written] = await batch(db, [
    stmt(
      db,
      `UPDATE people SET profile_revision=profile_revision+1,updated_at=?
      WHERE id=? AND user_id=? AND status='active' AND profile_revision=? AND recovery_epoch=?
      AND EXISTS (SELECT 1 FROM users u WHERE u.id=? AND u.status='active' AND u.access_revision=?)
      AND EXISTS (SELECT 1 FROM person_corrections c WHERE c.id=? AND c.person_id=people.id
        AND c.revision=people.profile_revision AND c.recovery_epoch=people.recovery_epoch
        AND c.first_review IS ? AND c.proposal_digest=? AND c.state=? AND c.expires_at>?)
      AND ?>?
      AND ? IN (${guard.sql})`,
      [
        now,
        target.id,
        target.userId,
        target.revision,
        target.recoveryEpoch,
        target.userId,
        target.accessRevision,
        target.caseId,
        target.firstReview,
        target.proposal,
        target.stage,
        now,
        approved.until,
        now,
        target.reviewer,
        ...guard.params,
      ],
    ),
    stmt(
      db,
      `INSERT INTO profile_writes(id,person_id,recovery_epoch,revision,key_digest,request_digest,created_at)
      SELECT ?,?,?,?,?,?,? WHERE changes()=1`,
      [
        writeId,
        target.id,
        target.recoveryEpoch,
        next,
        approved.keyDigest,
        approved.requestDigest,
        now,
      ],
    ),
    stmt(
      db,
      `UPDATE person_corrections SET state='approved',applied_write=?,final_review=?,reviewed_at=?,evidence=?,proof_until=?
      WHERE id=? AND EXISTS(SELECT 1 FROM profile_writes WHERE id=?)`,
      [writeId, target.reviewer, now, approved.source, approved.until, target.caseId, writeId],
    ),
    stmt(
      db,
      `INSERT INTO person_field_versions
      (id,person_id,field_id,revision,write_id,operation,assurance,created_at,kek_version,iv,wrapped_dek,ciphertext)
      SELECT ?,person_id,?,revision,id,'set','verified',?,?,?,?,?
      FROM profile_writes WHERE id=?`,
      [field.id, target.fieldId, now, e.kekVersion, e.iv, e.wrappedDek, e.ciphertext, writeId],
    ),
  ]);
  return reserved?.meta.changes === 1 && written?.meta.changes === 1;
}

export function approvedReceipt(
  db: D1Database,
  session: SessionAuth,
  caseId: string,
  now: number,
  digest: string,
) {
  const guard = reviewGuard(session, now);
  return first<CorrectionReceipt>(
    db,
    `SELECT c.id AS caseId,c.state,c.created_at AS createdAt,c.expires_at AS expiresAt
    FROM person_corrections c JOIN profile_writes w ON w.id=c.applied_write
    WHERE c.id=? AND w.request_digest=? AND c.final_review IN (${guard.sql})`,
    [caseId, digest, ...guard.params],
  );
}
