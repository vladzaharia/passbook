import { mintScimCaller, type ScimCaller, scimGrant } from '../../jobs/scim-ingress.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { membersLimit } from '../orgs/repo-member-writes.ts';

/** The one door to the scim-ingress factory: the rest of the module imports the caller from here. */
export { mintScimCaller, type ScimCaller };

/** An invitation nobody mailed: the person signs in through the org's sign-on and the link finds it. */
export async function inviteUnmailed(
  ctx: ServiceContext,
  caller: ScimCaller,
  row: { id: string; email: string; roles: string; hash: string; now: number; expires: number },
  audit: AuditEntry,
): Promise<void> {
  const g = scimGrant(ctx, caller, 'invite', {
    checks: [membersLimit(row.now)],
    target: row.id,
  });
  g.insertSelect(
    'org_invitations',
    ['id', 'email', 'roles', 'token_hash', 'created_at', 'expires_at'],
    [row.id, row.email, row.roles, row.hash, row.now, row.expires],
  );
  g.add(grantedAudit(g, ctx, audit));
  await g.commit();
}

/** True when this call revoked a pending invitation of the org. */
export async function uninvite(
  ctx: ServiceContext,
  caller: ScimCaller,
  id: string,
  audit: AuditEntry,
): Promise<boolean> {
  const g = scimGrant(ctx, caller, 'uninvite', { target: id });
  g.add(
    grantedAudit(g, ctx, audit, [
      exists('org_invitations', { id, revoked_at: null, accepted_at: null }),
    ]),
  );
  g.update('org_invitations', {
    set: { revoked_at: ctx.clock.now() },
    where: { id, revoked_at: null, accepted_at: null },
    returning: ['id'],
  });
  const result = (await g.commit()).at(-1);
  return (result?.results.length ?? 0) > 0;
}

/** Passes only while the target membership holds no `org_admin` role; evaluated inside the grant, so a promotion after the caller's read still stops the revoke. */
const notOrgAdmin = (membershipId: string): Check => ({
  reason: 'config',
  ok: (b) =>
    `NOT EXISTS (SELECT 1 FROM org_memberships t WHERE t.id = ${b.bind(membershipId)} AND t.org_id = a.org_id
      AND EXISTS (SELECT 1 FROM json_each(t.roles) r WHERE r.type = 'text' AND r.value = 'org_admin'))`,
});

/** True when this call revoked an active membership. An org admin stays (`SCIM_PROTECTED_MEMBER`), which also keeps the last one. */
export async function endMembership(
  ctx: ServiceContext,
  caller: ScimCaller,
  id: string,
  audit: AuditEntry,
): Promise<boolean> {
  const g = scimGrant(ctx, caller, 'revoke', {
    checks: [notOrgAdmin(id)],
    target: id,
    codes: { config: 'SCIM_PROTECTED_MEMBER' },
  });
  g.add(grantedAudit(g, ctx, audit, [exists('org_memberships', { id, revoked_at: null })]));
  g.update('org_memberships', {
    set: { revoked_at: ctx.clock.now() },
    where: { id, revoked_at: null },
    returning: ['id'],
  });
  const result = (await g.commit()).at(-1);
  return (result?.results.length ?? 0) > 0;
}
