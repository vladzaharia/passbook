import { IDP_COPY } from './idp.ts';

/** Platform words for Polaris ID: sync status, differences, the calls ledger and groups. */

/** What a difference between Polaris ID and PassBook means, by kind. */
export const DRIFT_KIND: Record<string, { label: string; hint: string }> = {
  missing: { label: 'Missing', hint: 'PassBook wants it; Polaris ID does not have it.' },
  unexpected: { label: 'Extra', hint: 'Polaris ID has it; no reason in PassBook wants it.' },
  external_added: { label: IDP_COPY.account.external, hint: 'Kept. PassBook never removes it.' },
  owner_removed: { label: 'Removed in Polaris ID', hint: 'The role is paused until restored.' },
  disabled_in_idp: { label: IDP_COPY.account.disabled, hint: 'The account is off there.' },
  admin_changed: { label: 'Admin changed', hint: 'PassBook never touches admins.' },
  unknown_member: { label: 'Unknown member', hint: 'No PassBook user has this account.' },
  apply_failed: { label: 'Change failed', hint: 'Polaris ID refused the last change.' },
};

/** The binding's call budgets, by bucket. */
export const BUDGET_LABEL: Record<string, string> = {
  snapshot: 'Group reads',
  snapshot_group: 'Group reads (one group)',
  health: 'Health reads',
  lookup: 'Lookups',
  createSignup: 'Sign-up links',
  findByVerifiedEmail: 'Email lookups',
  apply_add: 'Role adds',
  apply_add_system: 'Role adds (system)',
  apply_add_group: 'Group adds',
  apply_add_group_system: 'Group adds (system)',
  apply_remove: 'Role removals',
  apply_override: 'Forced removals',
  setDisabled: 'Account disables',
  proveSignup: 'Sign-up checks',
  deleteSignup: 'Sign-up deletes',
  preview: 'Previews',
  group_write: 'Group changes',
  claims_write: 'Claim writes',
  claims_read: 'Claim reads',
  lookup_scim: 'Sync lookups',
  setup_read: 'Set up reads',
  client_write: 'App changes',
  scim_write: 'Sync changes',
  scim_sync: 'Sync runs',
  config_write: 'Settings writes',
};

/** Findings the binding reports about itself, by code prefix. */
export const PROBLEM_LABEL: Record<string, string> = {
  client_open: 'The PassBook app in Polaris ID is open to everyone.',
  default_claims_managed: 'A managed claim is also set by default.',
  role_unplaced: 'A role is not linked to a group in Polaris ID.',
  blocked: 'Changes to this group are blocked.',
  group_name_mismatch: 'A group name differs from its setting.',
  group_not_found: 'A configured group is not in Polaris ID.',
};

const DEPLOY = ' Fix the connector config and deploy.';

/** Text for each health code; `{Role}` is the role's label. */
export const ISSUE_COPY: Record<string, string> = {
  binding_absent: 'Polaris ID is not connected.',
  binding_unreachable: 'Polaris ID is not reachable.',
  binding_outdated: 'The Polaris ID binding is out of date. It updates with the next deploy.',
  idp_auth: 'Polaris ID refused the key.',
  frozen: 'Changes are paused.',
  layout_suspect: 'Polaris ID answered in an unexpected shape.',
  role_unplaced: '{Role} group is not linked.',
  group_not_found: '{Role} group is gone from Polaris ID.',
  group_name_mismatch: '{Role} group was renamed in Polaris ID.',
  signups_not_token: 'Sign-ups are not invitation only.',
  email_verification_not_required: 'Email verification is not required.',
  require_email_off: 'Polaris ID does not require an email.',
  emails_verified_on: 'Polaris ID trusts new emails as verified.',
  default_groups_set: 'New accounts join default groups.',
  default_claims_managed: 'New accounts get a PassBook claim by default.',
  key_user_unknown: "The key's account was not found.",
  client_open: 'The app is open to every Polaris ID account.',
  custom_group_on_client: 'A custom group can sign in to the app.',
  client_not_found: 'Sign in to PassBook with Polaris ID once.',
  snapshot_failed: 'The last group read failed.',
  no_platform_admin: 'No platform admin is granted. The next admin group sign-in becomes one.',
  env_layout: `The Polaris ID version setting is invalid.${DEPLOY}`,
  env_key: `The API key is missing.${DEPLOY}`,
  env_client: `The app id is missing.${DEPLOY}`,
  env_origin: `The Polaris ID address is invalid.${DEPLOY}`,
  env_groups: `The group list is invalid.${DEPLOY}`,
  env_group_prefix: `A group name lacks the PassBook prefix.${DEPLOY}`,
  group_admin_name: `The admin group name is invalid.${DEPLOY}`,
  group_protected: `A protected group is misconfigured.${DEPLOY}`,
  env_custom_prefix: `The custom group prefix is invalid.${DEPLOY}`,
  env_custom_limit: `The custom group limit is invalid.${DEPLOY}`,
  env_adopt: `The adopt setting is invalid. Each entry is an id or { id, delegable }.${DEPLOY}`,
  env_claim_keys: `The claim keys are invalid.${DEPLOY}`,
  env_breaker: `A breaker cap is invalid.${DEPLOY}`,
};

/** One issue's sentence: the code's text with the role named by its label. */
export function issueText(code: string, role: string | null): string {
  const roles = IDP_COPY.role as Record<string, string>;
  const label = role ? (roles[role] ?? role.replace(/_/g, ' ')) : '';
  return (ISSUE_COPY[code] ?? `${code.replace(/_/g, ' ')}.`).replace('{Role}', label);
}

export const CALL_PHASE: Record<string, string> = {
  start: 'Started',
  end: 'Done',
  refused: 'Refused',
  budget: 'Over budget',
  dry_run: 'Dry run',
  breaker: 'Breaker',
};

/** Why a group cannot be written or deleted. */
export const GROUP_FLAG: Record<string, string> = {
  group_not_found: 'Not in Polaris ID yet.',
  group_name_mismatch: 'Its name in Polaris ID differs. Writes are blocked.',
};

export const GROUP_COPY = {
  keyFixed: "Group name can't change after it's created.",
  otherApps: 'Other apps that use this group lose it.',
  noRules: 'No org rules.',
  noMembers: 'No manual members.',
  hasMembers: 'Has members.',
  hasRules: 'Has org rules.',
  usedByOthers: 'Used by other apps in Polaris ID.',
  roleGroup: "A role group can't be deleted.",
  adoptedGroup: "An adopted group can't be deleted.",
} as const;

/** The Polaris ID name a custom group gets in every app's `groups` claim. */
export const groupName = (key: string): string => `passbook_g_${key}`;

/** `Group` → key suggestion: lowercase, digits and `_`, starting with a letter. */
export function keyFromName(name: string): string {
  const key = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[^a-z]+/, '');
  return key.slice(0, 40);
}
