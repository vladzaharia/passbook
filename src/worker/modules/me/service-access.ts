import { PLANS_V1 } from '../../../shared/catalog/v1.ts';
import {
  isOrgLevel,
  type MyAccess,
  type OrgCapability,
  type OrgRole,
} from '../../../shared/contracts/index.ts';
import type { Role } from '../../platform/auth-types.ts';
import { ROLE_GRANTS } from '../../platform/org-role-grants.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { parseRoles } from '../orgs/access.ts';
import { myAccessGrants, myAccessOrgs, myAccessStaff } from './repo-access.ts';

type Org = MyAccess['orgs'][number];
type Area = Org['areas'][number]['area'];
type Level = Org['areas'][number]['level'];
type Station = 'door' | 'desk' | 'manager';

const RANK: Record<Level, number> = { none: 0, view: 1, act: 2, manage: 3 };

/** The capability that sets each level of each area, highest first. */
const AREA_CAPS: Record<Area, [OrgCapability, Level][]> = {
  passes: [
    ['passes:operate', 'act'],
    ['passes:read', 'view'],
  ],
  templates: [
    ['templates:publish', 'manage'],
    ['templates:review', 'manage'],
    ['templates:author', 'act'],
    ['templates:read', 'view'],
  ],
  messages: [
    ['messages:manage', 'manage'],
    ['messages:read', 'view'],
  ],
  scanning: [
    ['scanning:manage', 'manage'],
    ['scanning:read', 'view'],
  ],
  team: [
    ['members:manage', 'manage'],
    ['members:read', 'view'],
  ],
  billing: [
    ['billing:manage', 'manage'],
    ['billing:read', 'view'],
  ],
  integrations: [
    ['integrations:manage', 'manage'],
    ['integrations:read', 'view'],
  ],
};
const STATION_LEVEL: Record<Station, Level> = { door: 'act', desk: 'act', manager: 'manage' };
const STATION_RANK: Record<Station, number> = { door: 1, desk: 2, manager: 3 };

function areasOf(roles: OrgRole[], station: Station | null): Org['areas'] {
  const caps = new Set<OrgCapability>(roles.flatMap((role) => ROLE_GRANTS[role]));
  const admin = roles.includes('org_admin');
  return (Object.keys(AREA_CAPS) as Area[]).map((area) => {
    if (admin) return { area, level: 'manage' as Level };
    let level: Level = AREA_CAPS[area].find(([cap]) => caps.has(cap))?.[1] ?? 'none';
    if (area === 'scanning' && station && RANK[STATION_LEVEL[station]] > RANK[level])
      level = STATION_LEVEL[station];
    return { area, level };
  });
}

const planOf = (preset: string | null): Org['plan'] => {
  if (preset === null) return null;
  return { id: preset, name: PLANS_V1.find((plan) => plan.id === preset)?.name ?? preset };
};

type Platform = MyAccess['platform'][number];

/** Everything the signed-in person holds, from their own rows only. */
export async function readMyAccess(
  ctx: ServiceContext,
  userId: string,
  sessionRoles: readonly Role[],
): Promise<MyAccess> {
  const [rows, staffRows, grants] = await Promise.all([
    myAccessOrgs(ctx.env.DB, userId),
    myAccessStaff(ctx.env.DB, userId),
    myAccessGrants(ctx.env.DB, userId),
  ]);
  const admin = sessionRoles.includes('admin');
  const grantAt = new Map(grants.map((g) => [g.role, g.created_at]));

  const staffByOrg = new Map<string, { station: Station; via: 'link' | 'badge' }>();
  for (const s of staffRows) {
    const station = s.station as Station;
    const held = staffByOrg.get(s.org_id);
    if (
      !held ||
      STATION_RANK[station] > STATION_RANK[held.station] ||
      (station === held.station && s.via === 'link')
    )
      staffByOrg.set(s.org_id, { station, via: s.via as 'link' | 'badge' });
  }

  const orgs: Org[] = rows.map((row) => {
    const roles = row.roles === null ? [] : parseRoles(row.roles);
    const staff = staffByOrg.get(row.org_id) ?? null;
    const level = roles.find((role) => isOrgLevel(role)) ?? null;
    return {
      id: row.org_id,
      name: row.personal_user_id === userId ? 'Personal' : row.name,
      kind:
        row.personal_user_id !== null ? 'personal' : row.kind === 'developer' ? 'sandbox' : 'org',
      testOnly: row.kind === 'developer',
      plan: planOf(row.preset),
      level,
      addOns: roles.filter((role) => !isOrgLevel(role)),
      areas: areasOf(roles, staff?.station ?? null),
      staff: staff ? { station: staff.station, via: staff.via } : null,
      via: {
        kind:
          row.roles === null
            ? 'staff'
            : row.personal_user_id !== null
              ? 'personal'
              : row.sponsored === 1
                ? 'sponsor'
                : 'invitation',
        at: row.at,
      },
    };
  });

  // The IdP console group counts memberships outside personal orgs only.
  const consoleRows = rows.filter((row) => row.roles !== null && row.personal_user_id === null);
  const earliestMembership = consoleRows.reduce<number | null>(
    (min, row) => (row.at === null || (min !== null && min <= row.at) ? min : row.at),
    null,
  );
  // Polaris ID grants Staff for a live link in a standard org; a badge alone does not.
  const staffLinked = staffRows.some((s) => s.via === 'link' && s.standard === 1);
  const platform: Platform[] = [];
  const add = (
    role: Platform['role'],
    opens: Platform['opens'],
    held: boolean,
    own: Partial<Platform>,
  ) => {
    if (!held) return;
    const granted = grantAt.get(role);
    platform.push({
      role,
      opens,
      via:
        own.via ??
        (granted !== undefined ? 'grant' : admin && role !== 'platform_admin' ? 'admin' : 'group'),
      since: own.since !== undefined ? own.since : (granted ?? null),
    });
  };
  add('platform_admin', ['console', 'developers', 'workbench', 'all_orgs'], admin, {});
  add('developer', ['developers', 'workbench', 'sandbox'], sessionRoles.includes('developer'), {});
  add('console', ['console'], sessionRoles.includes('console') || consoleRows.length > 0, {
    since: earliestMembership,
  });
  add('staff', ['scanner'], staffLinked, { via: 'staff_link', since: null });
  add('personal', ['personal_org'], sessionRoles.includes('personal'), {});
  add('beta', ['early_features'], sessionRoles.includes('beta'), {});
  return { platform, allOrgs: admin, orgs };
}
