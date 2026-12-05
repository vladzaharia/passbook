import { describe, expect, it } from 'vitest';
import {
  ChangeOrgMemberRolesSchema,
  InviteOrgMemberSchema,
  normalizeRoles,
  type OrgCapability,
  OrgCapabilitySchema,
} from '../../shared/contracts/org-membership.ts';
import { ADMINISTERING_ROLES, ROLE_GRANTS, rolesGranting } from './org-role-grants.ts';

const sorted = (list: readonly string[]) => [...list].sort();

describe('Manager', () => {
  it('holds the Viewer capabilities plus exactly four more', () => {
    expect(sorted(ROLE_GRANTS.manager)).toEqual(
      sorted([
        ...ROLE_GRANTS.read_only,
        'passes:operate',
        'messages:manage',
        'scanning:manage',
        'members:read',
      ]),
    );
  });

  it('lacks every capability that administers the org, its members or its money', () => {
    const lacks: OrgCapability[] = [
      'org:manage',
      'members:manage',
      'billing:manage',
      'integrations:manage',
      'templates:author',
      'templates:review',
      'templates:publish',
    ];
    for (const capability of lacks) expect(ROLE_GRANTS.manager).not.toContain(capability);
    expect(rolesGranting('org:manage')).toEqual(['org_admin']);
    expect(rolesGranting('members:manage')).toEqual(['org_admin']);
    expect(ADMINISTERING_ROLES).not.toContain('manager');
  });

  it('is the only level besides Admin that holds scanning:manage', () => {
    expect(rolesGranting('scanning:manage')).toEqual(['org_admin', 'manager']);
  });
});

describe('add-ons', () => {
  it('Approver gains templates:publish, Billing holds the money capabilities', () => {
    expect(rolesGranting('templates:publish')).toEqual(['org_admin', 'template_reviewer']);
    expect(ROLE_GRANTS.template_reviewer).toContain('templates:review');
    expect(ROLE_GRANTS.billing).toEqual(['org:read', 'billing:read', 'billing:manage']);
    expect(rolesGranting('billing:manage')).toEqual(['org_admin', 'billing']);
    expect(ADMINISTERING_ROLES).toContain('billing');
  });

  it('Admin still holds every capability', () => {
    expect(sorted(ROLE_GRANTS.org_admin)).toEqual(sorted(OrgCapabilitySchema.options));
  });
});

describe('level and add-on rules', () => {
  const email = 'a@example.com';
  const valid = (roles: unknown[]) =>
    ChangeOrgMemberRolesSchema.safeParse({ roles }).success &&
    InviteOrgMemberSchema.safeParse({ email, roles }).success;

  it('accepts one level, a level with add-ons, or add-ons alone', () => {
    expect(valid(['read_only'])).toBe(true);
    expect(valid(['manager', 'billing', 'template_author'])).toBe(true);
    expect(valid(['template_reviewer'])).toBe(true);
    expect(valid(['org_admin'])).toBe(true);
  });

  it('refuses two levels, Admin with an add-on, an empty set and the removed role', () => {
    expect(valid(['read_only', 'pass_operator'])).toBe(false);
    expect(valid(['org_admin', 'manager'])).toBe(false);
    expect(valid(['org_admin', 'billing'])).toBe(false);
    expect(valid([])).toBe(false);
    expect(valid(['template_publisher'])).toBe(false);
  });

  it('reads a row that holds several levels as its highest level', () => {
    expect(normalizeRoles(['read_only', 'pass_operator', 'billing'])).toEqual([
      'pass_operator',
      'billing',
    ]);
    expect(normalizeRoles(['pass_operator', 'manager'])).toEqual(['manager']);
    expect(normalizeRoles(['template_author', 'org_admin', 'read_only'])).toEqual(['org_admin']);
    expect(normalizeRoles(['template_author'])).toEqual(['template_author']);
  });
});
