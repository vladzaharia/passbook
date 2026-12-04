import type { OrgRole } from '../contracts/org-membership.ts';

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
