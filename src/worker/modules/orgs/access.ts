import {
  normalizeRoles,
  type OrgCapability,
  type OrgMember,
  type OrgMembership,
  type OrgRole,
} from '../../../shared/contracts/org-membership.ts';
import { orgSsoScope } from '../../platform/auth-org-scope.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { ORG_CAPABILITIES, ROLE_GRANTS } from '../../platform/org-role-grants.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgFenced } from '../org-sso/fence.ts';
import type { OrgActor } from './org-actor.ts';
import { viewerOrgName } from './personal-names.ts';
import { activeMembership, type MembershipRow, myMemberships } from './repo-members.ts';

export { rolesGranting } from '../../platform/org-role-grants.ts';

function validRoles(value: unknown): value is OrgRole[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((role) => typeof role === 'string' && Object.hasOwn(ROLE_GRANTS, role)) &&
    new Set(value).size === value.length
  );
}
export function parseRoles(json: string): OrgRole[] {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new ForbiddenError();
  }
  if (!validRoles(value)) throw new ForbiddenError();
  return normalizeRoles(value);
}
export function memberDto(row: MembershipRow): OrgMember {
  return {
    ...membershipDto(row),
    userName: row.user_name,
    userEmail: row.user_email,
    ...(row.access_paused === 1 ? { accessPaused: true } : {}),
  };
}
/** `own`: the viewer's own membership list, where their personal org is called "Personal". */
export function membershipDto(row: MembershipRow, own = false): OrgMembership {
  const roles = parseRoles(row.roles);
  const allowed = new Set(roles.flatMap((role) => ROLE_GRANTS[role]));
  return {
    id: row.id,
    orgId: row.org_id,
    orgName: own
      ? viewerOrgName({ name: row.org_name, personal_user_id: row.personal_user_id }, row.user_id)
      : row.org_name,
    personal: row.personal_user_id !== null,
    testOnly: row.org_kind === 'developer',
    orgSlug: row.org_slug,
    userId: row.user_id,
    roles,
    capabilities: ORG_CAPABILITIES.filter((capability) => allowed.has(capability)),
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
  };
}
/** Fail closed when the request's org sign-on scope and the actor's disagree (an actor built for another principal). */
function assertSameScope(ctx: ServiceContext, actor: OrgActor): void {
  const held = ctx.orgScope?.();
  if (held && held.orgId !== actor.scopeOrg) throw orgSsoScope();
}
export async function getOrgAccess(
  ctx: ServiceContext,
  actor: OrgActor,
  orgId: string,
): Promise<OrgMembership | null> {
  assertSameScope(ctx, actor);
  if (actor.scopeOrg) {
    // Org sign-on: the session's other memberships do not exist for it.
    if (actor.scopeOrg !== orgId) return null;
    if (actor.check) actor.check.done = true;
  }
  const row = await activeMembership(ctx.env.DB, actor.userId, orgId);
  if (!row) return null;
  // An enforced org does not exist for a session that is not org sign-on (design N3).
  if (await orgFenced(ctx, actor.userId, actor.session, orgId)) return null;
  return membershipDto(row, true);
}
export async function requireOrgCapability(
  ctx: ServiceContext,
  actor: OrgActor,
  orgId: string,
  capability: OrgCapability,
): Promise<OrgMembership> {
  if (!ORG_CAPABILITIES.includes(capability)) throw new ForbiddenError();
  assertSameScope(ctx, actor);
  if (actor.scopeOrg && actor.scopeOrg !== orgId) throw new NotFoundError();
  const membership = await getOrgAccess(ctx, actor, orgId);
  if (!membership?.capabilities.includes(capability)) {
    // Members of an enforced org learn why; everyone else sees nothing different.
    if (
      !membership &&
      actor.session &&
      (await activeMembership(ctx.env.DB, actor.userId, orgId)) &&
      (await orgFenced(ctx, actor.userId, actor.session, orgId))
    )
      throw new ForbiddenError('Sign in with your organization to continue.', 'ORG_SSO_REQUIRED');
    throw new ForbiddenError();
  }
  return membership;
}
export async function listMyOrgMemberships(
  ctx: ServiceContext,
  actor: OrgActor,
): Promise<OrgMembership[]> {
  assertSameScope(ctx, actor);
  if (actor.scopeOrg && actor.check) actor.check.done = true;
  const rows = (await myMemberships(ctx.env.DB, actor.userId)).filter(
    (row) => !actor.scopeOrg || row.org_id === actor.scopeOrg,
  );
  const kept: MembershipRow[] = [];
  for (const row of rows)
    if (!(await orgFenced(ctx, actor.userId, actor.session, row.org_id))) kept.push(row);
  return kept.map((row) => membershipDto(row, true));
}
