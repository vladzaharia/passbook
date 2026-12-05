import type { OffboardPlan } from '../../../shared/contracts/idp-access.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { liveSponsorsOfUser } from '../dev-access/repo-sponsors.ts';
import { sandboxOfUser } from '../developer/repo.ts';
import { keptLinkOrgs } from '../scan/repo-staff-link.ts';
import { requireUser } from '../users/service.ts';
import { isLiveAdmin } from './platform-admin.ts';
import { activePlatformGrants } from './repo-role-grants.ts';
import { statesOfUser } from './repo-state.ts';
import {
  livePersonalKeyCount,
  liveSessionCount,
  membershipsOfUser,
  orgInfo,
  platformKeysMadeBy,
} from './repo-user-access.ts';
import { usersMemberOfUser } from './repo-users-member.ts';
import { WRITABLE_ROLES } from './types.ts';

/** Orgs whose memberships offboarding ends: a suspended org's too, or re-enabling the user or the org would restore them. */
const REVOCABLE = ['active', 'suspended'];

/**
 * What offboarding a user ends (design 1 section 4.4), read from D1 alone. The dry run returns this; the real
 * run ends exactly these and nothing else. A platform admin is refused before this is asked.
 */
export async function offboardPlan(ctx: ServiceContext, userId: string): Promise<OffboardPlan> {
  const db = ctx.env.DB;
  const [memberships, sponsors, grants, states, keys, sandbox] = await Promise.all([
    membershipsOfUser(db, userId),
    liveSponsorsOfUser(db, userId),
    activePlatformGrants(db, userId),
    statesOfUser(db, userId),
    platformKeysMadeBy(db, userId),
    sandboxOfUser(db, userId),
  ]);
  const keptLinks = await keptLinkOrgs(db, userId);
  const keptOrgs = new Map(
    memberships
      .filter((m) => !REVOCABLE.includes(m.org_status))
      .map((m) => [m.org_id, m.org_name] as const),
  );
  for (const o of keptLinks) keptOrgs.set(o.id, o.name);
  const revoked = memberships.filter((m) => REVOCABLE.includes(m.org_status));
  const orgs = await orgInfo(
    db,
    sponsors.map((s) => s.org_id),
  );
  const sponsorOrgs = sponsors.filter((s) => REVOCABLE.includes(orgs.get(s.org_id)?.status ?? ''));
  const removes = WRITABLE_ROLES.filter((role) =>
    states.some((s) => s.target === role && s.observed === 1 && s.presence === 'passbook'),
  );
  const external = WRITABLE_ROLES.filter((role) =>
    states.some((s) => s.target === role && s.observed === 1 && s.presence === 'external'),
  );
  return {
    userId,
    memberships: revoked.map((m) => ({
      membershipId: m.membership_id,
      org: { id: m.org_id, name: m.org_name },
    })),
    kept: [...keptOrgs].map(([id, name]) => ({ org: { id, name } })),
    sponsorships: sponsorOrgs.map((s) => ({
      org: { id: s.org_id, name: orgs.get(s.org_id)?.name ?? '' },
    })),
    grants: grants.map((g) => g.role),
    personalKeys: await livePersonalKeyCount(
      db,
      memberships.map((m) => m.membership_id),
    ),
    platformKeys: keys,
    sessions: await liveSessionCount(db, userId, ctx.clock.now()),
    sandboxOrgId: sandbox && sandbox.closed_at === null ? sandbox.org_id : null,
    removes,
    usersGroup: (await usersMemberOfUser(db, userId)) !== null,
    external,
    blockers: revoked
      .filter((m) => m.last_admin === 1)
      .map((m) => ({
        org: { id: m.org_id, name: m.org_name },
        code: 'LAST_ORG_ADMIN' as const,
      })),
  };
}

/** The user row, refused for a platform admin: they keep everything implied and the binding refuses them. */
export async function offboardable(ctx: ServiceContext, userId: string) {
  const user = await requireUser(ctx, userId);
  return { user, admin: await isLiveAdmin(ctx, userId, user.last_roles) };
}
