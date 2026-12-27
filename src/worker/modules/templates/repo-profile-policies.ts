import type { ProfileSharingPolicy } from '../../../shared/contracts/profile-sharing.ts';
import { all, batch, stmt } from '../../platform/db.ts';
import type { TemplateAuthority } from './access.ts';
import { templateAuthorityPredicate } from './repo-authority.ts';

export async function listProfilePolicies(db: D1Database, orgId: string): Promise<string[]> {
  const rows = await all<{ terms_json: string }>(
    db,
    `SELECT terms_json FROM profile_sharing_policies WHERE org_id = ? AND mode = 'test' AND retired_at IS NULL ORDER BY policy_id, version`,
    [orgId],
  );
  return rows.map((row) => row.terms_json);
}

export async function insertProfilePolicy(
  db: D1Database,
  orgId: string,
  policy: ProfileSharingPolicy,
  authority: TemplateAuthority,
  now: number,
  requestId: string | null,
): Promise<boolean> {
  const guard = templateAuthorityPredicate(authority, '?', now);
  const [result] = await batch(db, [
    stmt(
      db,
      `INSERT INTO profile_sharing_policies (org_id, mode, policy_id, version, terms_json, approved_by, approved_at)
      SELECT ?, 'test', ?, ?, ?, ?, ? WHERE (${guard.sql})
      AND ? = 1 + COALESCE((SELECT MAX(version) FROM profile_sharing_policies WHERE org_id = ? AND mode = 'test' AND policy_id = ?), 0)
      ON CONFLICT (org_id, mode, policy_id, version) DO NOTHING RETURNING policy_id`,
      [
        orgId,
        policy.policyId,
        policy.version,
        JSON.stringify(policy),
        authority.userId,
        now,
        orgId,
        ...guard.params,
        policy.version,
        orgId,
        policy.policyId,
      ],
    ),
    stmt(
      db,
      `INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, request_id, detail)
      SELECT ?, ?, 'user', ?, 'template.profile_policy_approve', 'profile_policy', ?, ?, ? WHERE changes() = 1`,
      [
        now,
        orgId,
        authority.userId,
        policy.policyId,
        requestId,
        JSON.stringify({ version: policy.version, mode: 'test' }),
      ],
    ),
  ]);
  return (result?.results.length ?? 0) === 1;
}
