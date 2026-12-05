import type { OrgRole } from '../contracts/org-membership.ts';

export const ROLE_LABELS: Record<OrgRole, string> = {
  org_admin: 'Admin',
  manager: 'Manager',
  pass_operator: 'Issuer',
  read_only: 'Viewer',
  template_author: 'Designer',
  template_reviewer: 'Approver',
  integration_admin: 'Integrations',
  billing: 'Billing',
};

/** What each role allows, one line, worded from its grants in `worker/platform/org-role-grants.ts`. */
export const ROLE_BLURBS: Record<OrgRole, string> = {
  org_admin: 'Everything, including members.',
  manager: 'Runs passes, doors and messages.',
  pass_operator: 'Issue and manage passes and messages.',
  read_only: 'View only.',
  integration_admin: 'Connections and API keys.',
  template_author: 'Create and edit templates.',
  template_reviewer: 'Review and publish templates.',
  billing: 'Plan, invoices and payment.',
};

export const ROLE_NOTES = {
  org_admin: 'Admin covers every role.',
} as const;

/** One line for the roles a picker holds that an org rule also maps to a Polaris ID group; null when none does. */
export function idpRoleNotice(
  roles: readonly OrgRole[],
  withRule: readonly OrgRole[] | undefined,
): string | null {
  const names = roles.filter((role) => withRule?.includes(role)).map((role) => ROLE_LABELS[role]);
  if (names.length === 0) return null;
  const last = names.pop();
  const subject = names.length ? `${names.join(', ')} and ${last}` : last;
  return `${subject} also ${names.length ? 'add' : 'adds'} them to a Polaris ID group.`;
}
