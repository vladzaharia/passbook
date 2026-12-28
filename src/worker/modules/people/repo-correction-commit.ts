import type { CorrectionReview } from '../../../shared/contracts/person-corrections.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { batch, first, stmt } from '../../platform/db.ts';
import { type CorrectionReceiptRow, correctionReceipt } from './correction-scope.ts';
import { type ReviewTarget, reviewGuard } from './repo-corrections.ts';
import type { FieldWrite } from './repo-fields.ts';

interface Approval {
  writeId: string;
  keyDigest: string;
  requestDigest: string;
  fields: FieldWrite[];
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
  const { writeId } = approved;
  const next = target.revision + 1;
  const birthLock =
    target.mask === 1
      ? 'AND EXISTS(SELECT 1 FROM person_birth_locks WHERE person_id=people.id)'
      : '';
  const statements = [
    stmt(
      db,
      `UPDATE people SET profile_revision=profile_revision+1,updated_at=?
      WHERE id=? AND user_id=? AND status='active' AND profile_revision=? AND recovery_epoch=?
      AND EXISTS (SELECT 1 FROM users u WHERE u.id=? AND u.status='active' AND u.access_revision=?)
      AND EXISTS (SELECT 1 FROM person_corrections c WHERE c.id=? AND c.person_id=people.id
        AND c.revision=people.profile_revision AND c.recovery_epoch=people.recovery_epoch
        AND c.first_review IS ? AND c.proposal_digest=? AND c.field_mask=? AND c.state=? AND c.expires_at>?)
      ${birthLock}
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
        target.mask,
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
      WHERE id=? AND changes()=1 AND EXISTS(SELECT 1 FROM profile_writes WHERE id=?)`,
      [writeId, target.reviewer, now, approved.source, approved.until, target.caseId, writeId],
    ),
  ];
  // Only this case's successful revision may create slots or encrypted versions.
  for (const { fieldId, field, slot, id, assurance, envelope: e } of approved.fields) {
    statements.push(
      stmt(
        db,
        `INSERT INTO person_fields (id,person_id,field,slot,created_at)
        SELECT ?,person_id,?,?,? FROM person_corrections WHERE id=? AND applied_write=?
        ON CONFLICT(person_id,field,slot) DO NOTHING`,
        [fieldId, field, slot, now, target.caseId, writeId],
      ),
      stmt(
        db,
        `INSERT INTO person_field_versions
        (id,person_id,field_id,revision,write_id,operation,assurance,created_at,kek_version,iv,wrapped_dek,ciphertext)
        SELECT ?,person_id,?,revision+1,applied_write,'set',?,?,?,?,?,?
        FROM person_corrections WHERE id=? AND applied_write=?`,
        [
          id,
          fieldId,
          assurance,
          now,
          e.kekVersion,
          e.iv,
          e.wrappedDek,
          e.ciphertext,
          target.caseId,
          writeId,
        ],
      ),
    );
  }
  await batch(db, statements);
}

export async function approvedReceipt(
  db: D1Database,
  session: SessionAuth,
  caseId: string,
  now: number,
  digest: string,
) {
  const guard = reviewGuard(session, now);
  const row = await first<CorrectionReceiptRow>(
    db,
    `SELECT c.id AS caseId,c.state,c.created_at AS createdAt,c.expires_at AS expiresAt,c.field_mask AS mask
    FROM person_corrections c JOIN profile_writes w ON w.id=c.applied_write
    WHERE c.id=? AND w.request_digest=? AND c.final_review IN (${guard.sql})`,
    [caseId, digest, ...guard.params],
  );
  return row ? correctionReceipt(row) : null;
}
