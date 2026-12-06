import type { MyAccess } from '@/shared/contracts/me-access.ts';

const AREAS = [
  'passes',
  'templates',
  'messages',
  'scanning',
  'team',
  'billing',
  'integrations',
] as const;
const NONE = 'none' as const;
const levels = (...l: Array<'none' | 'view' | 'act' | 'manage'>) =>
  AREAS.map((area, i) => ({ area, level: l[i] ?? NONE }));
const AT = Date.UTC(2026, 10, 20, 23, 5);

type Org = MyAccess['orgs'][number];
const base: Pick<Org, 'testOnly' | 'addOns' | 'staff'> = {
  testOnly: false,
  addOns: [],
  staff: null,
};

export const staffOrg: Org = {
  ...base,
  id: 'o-lantern',
  name: 'Lantern Hall Arts',
  kind: 'org',
  plan: { id: 'starter', name: 'Admit One' },
  level: null,
  areas: levels('none', 'none', 'none', 'act'),
  staff: { station: 'door', via: 'link' },
  via: { kind: 'staff', at: AT },
};
export const adminOrg: Org = {
  ...base,
  id: 'o-bright',
  name: 'Brightside Climbing',
  kind: 'org',
  plan: { id: 'standard', name: 'Season Pass' },
  level: 'org_admin',
  areas: levels('manage', 'manage', 'manage', 'manage', 'manage', 'manage', 'manage'),
  via: { kind: 'invitation', at: AT },
};
export const managerOrg: Org = {
  ...base,
  id: 'o-harbor',
  name: 'Harbor & Pine Events',
  kind: 'org',
  plan: { id: 'business', name: 'Backstage' },
  level: 'manager',
  addOns: ['template_author', 'integration_admin', 'billing', 'template_reviewer'],
  areas: levels('act', 'manage', 'manage', 'manage', 'view', 'manage', 'manage'),
  via: { kind: 'sponsor', at: AT },
};
export const viewerOrg: Org = {
  ...base,
  id: 'o-north',
  name: 'Northfield Museum',
  kind: 'org',
  plan: { id: 'starter', name: 'Admit One' },
  level: 'read_only',
  areas: levels('view', 'view', 'view', 'act'),
  staff: { station: 'desk', via: 'badge' },
  via: { kind: 'invitation', at: AT },
};
export const personalOrg: Org = {
  ...base,
  id: 'o-me',
  name: 'Personal',
  kind: 'personal',
  plan: { id: 'personal', name: 'Personal' },
  level: 'org_admin',
  areas: levels('manage', 'manage', 'manage', 'manage', 'manage', 'manage', 'manage'),
  via: { kind: 'personal', at: AT },
};
export const sandboxOrg: Org = {
  ...base,
  id: 'o-sand',
  name: 'Sandbox',
  kind: 'sandbox',
  testOnly: true,
  plan: null,
  level: 'org_admin',
  areas: levels('manage', 'manage', 'manage', 'manage', 'manage', 'manage', 'manage'),
  via: { kind: 'personal', at: AT },
};

const role = (
  r: MyAccess['platform'][number]['role'],
  opens: MyAccess['platform'][number]['opens'],
  via: MyAccess['platform'][number]['via'],
): MyAccess['platform'][number] => ({ role: r, opens, via, since: AT });

export const platformAdminAccess: MyAccess = {
  platform: [
    role('platform_admin', ['all_orgs', 'console', 'developers'], 'group'),
    role('developer', ['developers', 'workbench', 'sandbox'], 'admin'),
    role('console', ['console'], 'admin'),
    role('personal', ['personal_org'], 'admin'),
    role('beta', ['early_features'], 'admin'),
  ],
  allOrgs: true,
  orgs: [adminOrg, managerOrg, personalOrg, sandboxOrg],
};
export const staffOnlyAccess: MyAccess = {
  platform: [role('staff', ['scanner'], 'staff_link')],
  allOrgs: false,
  orgs: [staffOrg],
};
export const oneOrgAccess: MyAccess = {
  platform: [role('console', ['console'], 'group')],
  allOrgs: false,
  orgs: [viewerOrg],
};
