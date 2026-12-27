import { batch, stmt } from '../../platform/db.ts';

/** Bounded sweeps include requests that were held when their beneficiary erased the profile.
 * The desk proof and the attempt own their dependent records through cascading foreign keys. */
export async function expireVisits(db: D1Database, cutoff: number) {
  await batch(db, [
    stmt(
      db,
      `DELETE FROM profile_access_events WHERE id IN (
      SELECT e.id FROM profile_access_events e JOIN profile_retention_targets t ON t.request_id=e.request_id
      WHERE t.erased OR e.occurred_at<=? ORDER BY e.occurred_at,e.id LIMIT 100)`,
      [cutoff],
    ),
    stmt(
      db,
      `DELETE FROM profile_review_attempts WHERE id IN (
      SELECT a.id FROM profile_review_attempts a JOIN profile_retention_targets t ON t.request_id=a.request_id
      WHERE t.erased OR a.expires_at<=? ORDER BY a.expires_at,a.id LIMIT 100)`,
      [cutoff],
    ),
    stmt(
      db,
      `DELETE FROM profile_desk_proofs WHERE id IN (
      SELECT p.id FROM profile_desk_proofs p JOIN profile_retention_targets t ON t.request_id=p.request_id
      WHERE t.erased OR p.expires_at<=? ORDER BY p.expires_at,p.id LIMIT 100)`,
      [cutoff],
    ),
    stmt(
      db,
      `DELETE FROM profile_decisions WHERE id IN (
      SELECT d.id FROM profile_decisions d JOIN profile_retention_targets t ON t.request_id=d.request_id
      WHERE t.erased ORDER BY d.id LIMIT 100)`,
    ),
    stmt(
      db,
      `DELETE FROM profile_desk_challenges WHERE id IN (
      SELECT c.id FROM profile_desk_challenges c WHERE c.expires_at<=?
        AND NOT EXISTS (SELECT 1 FROM profile_desk_proofs p WHERE p.challenge_id=c.id)
        AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id=c.org_id AND h.released_at IS NULL)
      ORDER BY c.expires_at,c.id LIMIT 100)`,
      [cutoff],
    ),
  ]);
}
