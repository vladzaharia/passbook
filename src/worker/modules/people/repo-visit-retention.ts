import { jobGrant } from '../../platform/authority.ts';
import { tenantSql } from '../../platform/authority-cond.ts';
import { isNotNull } from '../../platform/authority-expr.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** Only the platform retention clock may purge. Every statement checks live holds in the same batch.
 * Erasure includes requests released from hold after their beneficiary left. */
export async function expireVisits(ctx: ServiceContext, cutoff: number) {
  const g = jobGrant(ctx, {
    job: 'photos.retention',
    purpose: 'platform.job.profile.retention',
    tables: [
      'shared_sun_claims',
      'profile_access_events',
      'profile_review_attempts',
      'profile_desk_proofs',
      'profile_decisions',
      'profile_desk_challenges',
    ],
  });
  const where = { id: isNotNull() };
  g.delete('profile_access_events', {
    where,
    when: [
      tenantSql(
        `{row}.id IN (
      SELECT e.id FROM profile_access_events e JOIN profile_retention_targets t ON t.request_id=e.request_id
      WHERE t.erased OR e.occurred_at<=? ORDER BY e.occurred_at,e.id LIMIT 100)`,
        [cutoff],
      ),
    ],
  });
  g.delete('profile_review_attempts', {
    where,
    when: [
      tenantSql(
        `{row}.id IN (
      SELECT attempt.id FROM profile_review_attempts attempt JOIN profile_retention_targets t ON t.request_id=attempt.request_id
      WHERE t.erased OR attempt.expires_at<=? ORDER BY attempt.expires_at,attempt.id LIMIT 100)`,
        [cutoff],
      ),
    ],
  });
  g.delete('profile_desk_proofs', {
    where,
    when: [
      tenantSql(
        `{row}.id IN (
      SELECT p.id FROM profile_desk_proofs p JOIN profile_retention_targets t ON t.request_id=p.request_id
      WHERE t.erased OR p.expires_at<=? ORDER BY p.expires_at,p.id LIMIT 100)`,
        [cutoff],
      ),
    ],
  });
  g.delete('profile_decisions', {
    where,
    when: [
      tenantSql(`{row}.id IN (
      SELECT d.id FROM profile_decisions d JOIN profile_retention_targets t ON t.request_id=d.request_id
      WHERE t.erased ORDER BY d.id LIMIT 100)`),
    ],
  });
  g.delete('profile_desk_challenges', {
    where,
    when: [
      tenantSql(
        `{row}.id IN (
      SELECT id FROM profile_unheld_challenges WHERE expires_at<=? ORDER BY expires_at,id LIMIT 100)`,
        [cutoff],
      ),
    ],
  });
  g.delete('shared_sun_claims', {
    where,
    when: [
      tenantSql(
        `{row}.id IN (SELECT id FROM profile_unheld_sun_claims
           WHERE erased OR expires_at<=? ORDER BY expires_at,id LIMIT 100)`,
        [cutoff],
      ),
    ],
  });
  await g.commit();
}
