import type { ProfileSharingPolicy } from '../../../shared/contracts/profile-sharing.ts';
import { grant } from '../../platform/authority.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { membershipCapability, tenantPrincipal } from '../passes/repo-authority.ts';

export async function listProfilePolicies(
  db: D1Database,
  orgId: string,
  afterId: string,
  afterVersion: number,
  limit: number,
): Promise<string[]> {
  const rows = await all<{ terms_json: string }>(
    db,
    `SELECT terms_json FROM profile_sharing_policies WHERE org_id = ? AND mode = 'test' AND retired_at IS NULL AND (policy_id,version)>(?,?) ORDER BY policy_id, version LIMIT ?`,
    [orgId, afterId, afterVersion, limit],
  );
  return rows.map((row) => row.terms_json);
}

export async function insertProfilePolicy(
  ctx: ServiceContext,
  orgId: string,
  policy: ProfileSharingPolicy,
  authority: Extract<TenantPassWrite, { kind: 'session' }>,
): Promise<void> {
  const now = ctx.clock.now();
  const g = grant(ctx, {
    purpose: 'org_mode.template.profile_policy_approve',
    principal: tenantPrincipal(authority),
    target: policy.policyId,
    tables: ['profile_sharing_policies'],
    checks: [
      membershipCapability(authority.membershipId, 'templates:review'),
      tenantCheck(
        'stale',
        `NOT EXISTS (SELECT 1 FROM profile_sharing_families f WHERE f.org_id = {org} AND f.mode = {mode} AND f.family_id = ? AND (f.recipient_id != ? OR f.purpose != ? OR f.action != ? OR f.use_kind != ?))`,
        [policy.familyId, policy.recipientId, policy.purpose, policy.action, policy.use],
      ),
      tenantCheck(
        'stale',
        `NOT EXISTS (SELECT 1 FROM profile_sharing_families f WHERE f.org_id = {org} AND f.mode = {mode} AND f.recipient_id = ? AND f.purpose = ? AND f.action = ? AND f.use_kind = ? AND f.family_id != ?)`,
        [policy.recipientId, policy.purpose, policy.action, policy.use, policy.familyId],
      ),
      tenantCheck(
        'stale',
        `? = 1 + COALESCE((SELECT MAX(p.version) FROM profile_sharing_policies p WHERE p.org_id = {org} AND p.mode = {mode} AND p.policy_id = ?), 0)`,
        [policy.version, policy.policyId],
      ),
    ],
    codes: { stale: 'TEMPLATE_RELEASE_CONFLICT' },
  });
  g.insertSelect(
    'profile_sharing_policies',
    ['policy_id', 'version', 'terms_json', 'approved_by', 'approved_at'],
    [policy.policyId, policy.version, JSON.stringify(policy), authority.userId, now],
  );
  g.assert('stale', [
    exists('profile_sharing_policies', { policy_id: policy.policyId, version: policy.version }),
  ]);
  g.audit({
    at: now,
    orgId,
    actorType: 'user',
    actorId: authority.userId,
    action: 'template.profile_policy_approve',
    targetType: 'profile_policy',
    targetId: policy.policyId,
    requestId: ctx.requestId,
    ipPrefix: null,
    detail: JSON.stringify({ version: policy.version, mode: 'test' }),
  });
  await g.commit();
}

export async function readProfilePolicy(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  policyId: string,
  version: number,
): Promise<string | null> {
  const rows = await all<{ terms_json: string }>(
    db,
    `SELECT terms_json FROM profile_sharing_policies WHERE org_id = ? AND mode = ? AND policy_id = ? AND version = ? AND retired_at IS NULL`,
    [orgId, mode, policyId, version],
  );
  return rows[0]?.terms_json ?? null;
}
