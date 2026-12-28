import type { ReviewSubject } from '../../../shared/contracts/person-corrections.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { batch, first, stmt } from '../../platform/db.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { type CorrectionReceiptRow, correctionReceipt, scopeMetadata } from './correction-scope.ts';
import { type ProfileAccess, personalSessionGuard, profileGuard } from './repo-access.ts';

const receipt =
  'id AS caseId, state,created_at AS createdAt,expires_at AS expiresAt,field_mask AS mask';
export interface Proposal extends CorrectionReceiptRow {
  proposal: string;
  revision: number;
  recoveryEpoch: number;
}
export async function correctionFor(
  db: D1Database,
  session: SessionAuth,
  profile: ProfileAccess,
  now: number,
  key?: string,
) {
  const guard = profileGuard(session, profile, now, true);
  // Same-millisecond UUIDs have random suffixes. Match the prior-case ordering below.
  return first<Proposal>(
    db,
    `SELECT ${receipt},proposal_digest AS proposal,revision,recovery_epoch AS recoveryEpoch
    FROM person_corrections WHERE person_id=? AND recovery_epoch=?
    AND ${guard.sql} ${key ? 'AND request_key=?' : ''}
    ORDER BY revision DESC,created_at DESC,rowid DESC LIMIT 1`,
    [profile.id, profile.recoveryEpoch, ...guard.params, ...(key ? [key] : [])],
  );
}
export async function createCorrection(
  db: D1Database,
  session: SessionAuth,
  profile: ProfileAccess,
  now: number,
  c: { id: string; key: string; expires: number; proposal: string; mask: number },
) {
  const guard = profileGuard(session, profile, now, true);
  const birthLock =
    c.mask === 1 ? 'AND EXISTS(SELECT 1 FROM person_birth_locks WHERE person_id=?)' : '';
  const dispute = c.mask & 1 ? '' : 'AND (previous IS NULL OR (old_mask & 1)=0)';
  await batch(db, [
    stmt(
      db,
      `UPDATE person_corrections SET state='expired' WHERE person_id=? AND state IN ('pending','disputed')
        AND (expires_at<=? OR revision<>?) AND ${guard.sql}`,
      [profile.id, now, profile.revision, ...guard.params],
    ),
    stmt(
      db,
      // Editing another field invalidates the proposal. It cannot release the second-review requirement.
      `INSERT INTO person_corrections (id,person_id,revision,recovery_epoch,request_key,proposal_digest,created_at,expires_at,field_mask,state,first_review)
      SELECT ?,?,?,?,?,?,?,?,?, CASE WHEN previous IS NULL THEN 'pending' ELSE 'disputed' END, previous
      FROM (SELECT 1) LEFT JOIN (
        SELECT CASE WHEN state IN ('expired','cancelled') THEN first_review END AS previous, field_mask AS old_mask
        FROM person_corrections WHERE person_id=? AND recovery_epoch=?
        ORDER BY revision DESC,created_at DESC,rowid DESC LIMIT 1) AS prior ON 1
      WHERE ${guard.sql}
      ${birthLock} ${dispute}
      ON CONFLICT DO NOTHING`,
      [
        c.id,
        profile.id,
        profile.revision,
        profile.recoveryEpoch,
        c.key,
        c.proposal,
        now,
        c.expires,
        c.mask,
        profile.id,
        profile.recoveryEpoch,
        ...guard.params,
        ...(birthLock ? [profile.id] : []),
      ],
    ),
  ]);
}
export async function cancelCorrection(
  db: D1Database,
  session: SessionAuth,
  profile: ProfileAccess,
  now: number,
  id: string,
) {
  const guard = profileGuard(session, profile, now, true);
  const scope = `id=? AND person_id=? AND recovery_epoch=? AND ${guard.sql}`;
  const params = [id, profile.id, profile.recoveryEpoch, ...guard.params];
  // A completed correction is immutable. Recover a lost response from the same guarded case.
  const [, result] = await batch(db, [
    stmt(
      db,
      `UPDATE person_corrections SET state='cancelled'
       WHERE ${scope} AND state IN ('pending','disputed') AND revision=? AND expires_at>?`,
      [...params, profile.revision, now],
    ),
    stmt(
      db,
      `SELECT ${receipt} FROM person_corrections WHERE ${scope} AND state='cancelled'`,
      params,
    ),
  ]);
  const row = result?.results[0] as CorrectionReceiptRow | undefined;
  return row ? correctionReceipt(row) : null;
}

const adminGrant = `SELECT a.id FROM platform_role_grants a
    WHERE a.user_id=? AND a.role='platform_admin' AND a.revoked_at IS NULL`;
export async function setReviewer(
  db: D1Database,
  session: SessionAuth,
  userId: string,
  now: number,
  expires: number | null,
) {
  const guard = personalSessionGuard(session, now, true);
  const check = `EXISTS(${adminGrant}) AND ${guard.sql}`;
  const params = [session.userId, ...guard.params];
  if (expires === null) {
    return first(
      db,
      `UPDATE person_reviewers SET revoked_at=?
      WHERE grant_id IN (${adminGrant}) AND revoked_at IS NULL AND ${check} RETURNING grant_id`,
      [now, userId, ...params],
    );
  }
  return first(
    db,
    `INSERT INTO person_reviewers (grant_id,designated_by,created_at,expires_at)
    SELECT g.id,?,?,? FROM platform_role_grants g WHERE g.user_id=? AND g.role='platform_admin'
      AND g.revoked_at IS NULL AND g.user_id<>? AND ${check}
    ON CONFLICT(grant_id) DO UPDATE SET designated_by=excluded.designated_by, created_at=excluded.created_at,
      expires_at=excluded.expires_at,revoked_at=NULL
    WHERE person_reviewers.revoked_at IS NOT NULL OR person_reviewers.expires_at<=?
    RETURNING grant_id`,
    [session.userId, now, expires, userId, session.userId, ...params, now],
  );
}
export interface ReviewTarget extends ProfileAccess {
  caseId: string;
  proposal: string;
  reviewer: string;
  mask: number;
  birthId: string | null;
  nameId: string | null;
  addressId: string | null;
  mailingId: string | null;
  stage: 'pending' | 'disputed';
  firstReview: string | null;
}
export function reviewGuard(session: SessionAuth, now: number) {
  const guard = personalSessionGuard(session, now, true);
  return {
    sql: `SELECT r.grant_id FROM person_reviewers r
      JOIN platform_role_grants g ON g.id=r.grant_id AND g.role='platform_admin'
      WHERE g.user_id=? AND g.revoked_at IS NULL AND r.revoked_at IS NULL
      AND r.created_at<=? AND r.expires_at>? AND ${guard.sql}`,
    params: [session.userId, now, now, ...guard.params],
  };
}
export function reviewTarget(db: D1Database, session: SessionAuth, caseId: string, now: number) {
  const guard = reviewGuard(session, now);
  return first<ReviewTarget>(
    db,
    `SELECT c.id AS caseId, c.proposal_digest AS proposal, c.state AS stage,
      c.first_review AS firstReview,p.id, p.user_id AS userId, p.profile_revision AS revision,
      p.recovery_epoch AS recoveryEpoch,u.access_revision AS accessRevision, c.field_mask AS mask,
      f.id AS birthId, r.grant_id AS reviewer,
      (SELECT id FROM person_fields WHERE person_id=p.id AND field='full_name' AND slot='primary') AS nameId,
      (SELECT id FROM person_fields WHERE person_id=p.id AND field='address' AND slot='primary') AS addressId,
      (SELECT id FROM person_fields WHERE person_id=p.id AND field='address' AND slot='mailing') AS mailingId
    FROM person_corrections c JOIN people p ON p.id=c.person_id AND p.status='active'
    JOIN users u ON u.id=p.user_id AND u.status='active'
    LEFT JOIN person_fields f ON f.person_id=p.id AND f.field='birth_date' AND f.slot='primary'
    JOIN (${guard.sql}) r ON r.grant_id IS NOT c.first_review
    WHERE c.id=? AND p.user_id<>? AND c.state IN ('pending','disputed') AND c.expires_at>?
     AND c.revision=p.profile_revision AND c.recovery_epoch=p.recovery_epoch
     AND (c.field_mask<>1 OR f.id IS NOT NULL)
     AND NOT EXISTS(SELECT 1 FROM platform_role_grants g WHERE g.id=c.first_review AND g.user_id=?)`,
    [...guard.params, caseId, session.userId, now, session.userId],
  );
}
export async function closeReview(
  db: D1Database,
  session: SessionAuth,
  target: ReviewTarget,
  now: number,
  dispute: boolean,
) {
  const guard = reviewGuard(session, now);
  const row = await first<CorrectionReceiptRow>(
    db,
    `UPDATE person_corrections SET
     ${dispute ? "state='disputed',first_review=?" : "state='rejected',final_review=?"},reviewed_at=?
    WHERE id=? AND person_id=? AND recovery_epoch=? AND revision=? AND state=?
    AND expires_at>? AND first_review IS ? AND field_mask=? AND ? IN (${guard.sql})
    AND EXISTS(SELECT 1 FROM people p WHERE p.id=person_id AND p.profile_revision=revision
        AND p.recovery_epoch=person_corrections.recovery_epoch AND p.status='active')
    RETURNING ${receipt}`,
    [
      target.reviewer,
      now,
      target.caseId,
      target.id,
      target.recoveryEpoch,
      target.revision,
      target.stage,
      now,
      target.firstReview,
      target.mask,
      target.reviewer,
      ...guard.params,
    ],
  );
  return row ? correctionReceipt(row) : null;
}

/** A designated reviewer sees the live case only. No proposed value or private digest leaves this query. */
export async function subjectReview(
  db: D1Database,
  session: SessionAuth,
  userId: string,
  now: number,
): Promise<ReviewSubject | null> {
  const guard = personalSessionGuard(session, now, true);
  const reviewer = reviewGuard(session, now);
  const row = await first<{
    designation: ReviewSubject['designation'];
    caseId: string | null;
    revision: number;
    state: 'pending' | 'disputed';
    expiresAt: number;
    reviewUntil: number;
    mask: number;
  }>(
    db,
    `SELECT CASE WHEN g.id IS NULL THEN 'unavailable'
      WHEN d.grant_id IS NULL THEN 'eligible' ELSE 'designated' END AS designation,
      c.id AS caseId,c.revision,c.state,c.expires_at AS expiresAt,c.field_mask AS mask,
      MIN(c.expires_at, ?, (SELECT expires_at FROM person_reviewers WHERE grant_id IN (${reviewer.sql}))) AS reviewUntil
    FROM users u
    LEFT JOIN platform_role_grants g ON g.user_id=u.id AND g.role='platform_admin' AND g.revoked_at IS NULL
    LEFT JOIN person_reviewers d ON d.grant_id=g.id AND d.created_at<=? AND d.expires_at>? AND d.revoked_at IS NULL
    LEFT JOIN people p ON p.user_id=u.id AND p.status='active'
    LEFT JOIN person_corrections c ON c.person_id=p.id AND c.revision=p.profile_revision
      AND c.recovery_epoch=p.recovery_epoch AND c.state IN ('pending','disputed') AND c.expires_at>?
      AND (c.field_mask<>1 OR EXISTS(SELECT 1 FROM person_fields field WHERE field.person_id=p.id
        AND field.field='birth_date' AND field.slot='primary'))
      AND EXISTS(SELECT 1 FROM (${reviewer.sql}) rv WHERE rv.grant_id IS NOT c.first_review)
      AND NOT EXISTS(SELECT 1 FROM platform_role_grants old WHERE old.id=c.first_review AND old.user_id=?)
    WHERE u.id=? AND u.id<>? AND u.status='active' AND EXISTS(${adminGrant}) AND ${guard.sql}`,
    [
      (session.authTime ?? 0) + STEP_UP_SECONDS * 1000,
      ...reviewer.params,
      now,
      now,
      now,
      ...reviewer.params,
      session.userId,
      userId,
      session.userId,
      session.userId,
      ...guard.params,
    ],
  );
  if (!row) return null;
  return {
    designation: row.designation,
    request: row.caseId
      ? {
          caseId: row.caseId,
          revision: row.revision,
          state: row.state,
          expiresAt: row.expiresAt,
          reviewUntil: row.reviewUntil,
          ...scopeMetadata(row.mask),
        }
      : null,
  };
}
