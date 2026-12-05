import {
  type OrgCapability,
  OrgCapabilitySchema,
  type OrgRole,
} from '../../shared/contracts/org-membership.ts';

export const ORG_CAPABILITIES: OrgCapability[] = [...OrgCapabilitySchema.options];

const VIEWER_GRANTS: OrgCapability[] = [
  'org:read',
  'integrations:read',
  'templates:read',
  'passes:read',
  'messages:read',
  'scanning:read',
  'audit:read',
  'logs:read',
  'billing:read',
];

export const ROLE_GRANTS: Record<OrgRole, OrgCapability[]> = {
  org_admin: ORG_CAPABILITIES,
  manager: [
    ...VIEWER_GRANTS,
    'passes:operate',
    'messages:manage',
    'scanning:manage',
    'members:read',
  ],
  pass_operator: [
    'org:read',
    'templates:read',
    'passes:read',
    'passes:operate',
    'messages:read',
    'messages:manage',
    'scanning:read',
    'audit:read',
  ],
  read_only: VIEWER_GRANTS,
  integration_admin: [
    'org:read',
    'integrations:read',
    'integrations:manage',
    'templates:read',
    'logs:read',
  ],
  template_author: ['org:read', 'templates:read', 'templates:author'],
  template_reviewer: ['org:read', 'templates:read', 'templates:review', 'templates:publish'],
  billing: ['org:read', 'billing:read', 'billing:manage'],
};

/** Roles whose current membership grants a capability, for commit-time predicates. */
export function rolesGranting(capability: OrgCapability): OrgRole[] {
  return (Object.keys(ROLE_GRANTS) as OrgRole[]).filter((role) =>
    ROLE_GRANTS[role].includes(capability),
  );
}

/** Capabilities that administer the org, its members or its credentials: granting one needs a recent sign-in. */
const ADMIN_CAPABILITIES: OrgCapability[] = [
  'org:manage',
  'members:manage',
  'integrations:manage',
  'billing:manage',
];

/** Roles that hold an administering capability, read from the grants above so a new role is covered. */
export const ADMINISTERING_ROLES: readonly OrgRole[] = (
  Object.keys(ROLE_GRANTS) as OrgRole[]
).filter((role) => ROLE_GRANTS[role].some((capability) => ADMIN_CAPABILITIES.includes(capability)));
