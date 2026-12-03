import type { SetupItemKey } from '../contracts/idp-setup.ts';

/** Words for the Polaris ID Set up card: the 12 items, why one waits or stops, and the owner's runbooks. */
export const SETUP_LABEL: Record<SetupItemKey, string> = {
  binding: 'Polaris ID reachable',
  polaris_settings: 'Polaris ID settings',
  signup_settings: 'Sign-up settings',
  client: 'PassBook app in Polaris ID',
  groups: 'Groups',
  client_groups: 'Allowed groups',
  client_restricted: 'Only these groups',
  client_logo: 'App logo',
  scim_token: 'SCIM token',
  scim_provider: 'SCIM connection',
  scim_sync: 'First sync',
  scim_mirror: 'Directory copy',
  write_mode: 'Write mode',
};

/** Why an item is blocked, by the binding's stable word. A `:role` suffix is added by the card. */
export const SETUP_REASON: Record<string, string> = {
  frozen: 'Changes are paused.',
  layout_suspect: 'Polaris ID is not laid out as expected.',
  binding_absent: 'The connector is not deployed.',
  idp_auth: 'Polaris ID refused the key.',
  client_not_found: 'Sign in with Polaris ID once.',
  client_not_cimd: 'The app is not set up from a metadata URL.',
  client_not_ours: 'The app belongs to something else.',
  client_foreign_callbacks: 'The app has callbacks outside PassBook.',
  group_in_use: 'is used by another app.',
  group_missing: 'group is missing.',
  rename_unsigned: 'sign-in does not accept the new group name.',
  admin_group_missing: 'The platform admin group is missing.',
  scim_endpoint_foreign: 'The connection points elsewhere.',
  scim_mirror_empty: 'No users or groups have arrived.',
  client_lockout: 'Restricting now would lock out every admin. Add an admin to the group first.',
  signup_needs_mail: 'Set the mail server and sender in Polaris ID, then run again.',
  signup_needs_email_policy:
    'In Polaris ID, require emails and turn off "Emails verified", then run again.',
  signup_default_groups:
    'In Polaris ID, clear the default groups for new accounts, then run again.',
  users_unreadable: 'Polaris ID would not list its accounts. Try again.',
  unverified_users: 'Some accounts must verify their email first.',
  config_layout: 'Polaris ID settings have an unexpected shape. Update the connector.',
  config_readback: 'Polaris ID did not keep the change. Changes are paused.',
  no_scim_provider: 'No sync provider exists yet. Run Set up.',
  config_ui_disabled: 'Polaris ID settings are locked by its environment. Change them there.',
};

/** The reason with its count, such as `unverified_users:3`. */
export function setupReasonText(reason: string): string {
  const [word = '', arg] = reason.split(':');
  if (word === 'unverified_users' && arg) {
    const n = Number(arg);
    return `${n} ${n === 1 ? 'account' : 'accounts'} must verify their email first.`;
  }
  return SETUP_REASON[word] ?? `${word.replace(/_/g, ' ')}.`;
}

/** What Set up does with a group, as the chip's word. A rename adds `from <old name>`. */
export const SETUP_GROUP_ACTION: Record<string, string> = {
  done: 'Done',
  create: 'Create',
  use: 'Use existing',
  rename: 'Rename',
  keep: 'Kept',
  blocked: 'Blocked',
};

/** The summary line's words, in its fixed order. Done and kept groups need nothing, so they are not counted. */
export const SETUP_GROUP_SUMMARY: Record<string, string> = {
  create: 'Create',
  use: 'Use',
  rename: 'Rename',
  blocked: 'Blocked',
};

/** Why a rename is not done, by the binding's reason word. */
export function groupBlockText(reason: string | undefined): string {
  const [word = '', arg] = (reason ?? '').split(':');
  if (word === 'rename_shared') {
    const n = Number(arg);
    return n === 1
      ? 'Used by 1 other app'
      : `Used by ${Number.isFinite(n) && n > 0 ? n : 'other'} other apps`;
  }
  const text: Record<string, string> = {
    rename_ldap: 'Synced from LDAP',
    rename_recorded: 'Already linked',
    rename_unadoptable: 'Not safe to rename',
    in_use: 'Used by another app',
  };
  return text[word] ?? 'Blocked';
}

export const SETUP_ROW_STATE: Record<string, string> = {
  placed: 'Placed',
  allowed: 'Allowed',
  needed: 'Needed',
};

const RUNBOOKS = 'https://github.com/vladzaharia/passbook/blob/main/docs/runbooks';
const runbook = (name: string) => `${RUNBOOKS}/${name}.md`;

/** The runbook for a step only the owner can do, by item and reason word. */
export function setupRunbook(key: SetupItemKey, reason: string | undefined): string | null {
  const word = (reason ?? '').split(':')[0] ?? '';
  if (key === 'write_mode') return runbook('polaris-binding-go-live');
  if (word === 'frozen') return runbook('polaris-binding-thaw');
  if (word === 'idp_auth') return runbook('polaris-binding-key-rotation');
  if (word === 'binding_absent' || word === 'layout_suspect' || word === 'admin_group_missing')
    return runbook('polaris-binding-turn-on');
  if (word === 'scim_endpoint_foreign') return runbook('scim-receiver-setup');
  if (key === 'polaris_settings' || key === 'client' || word.startsWith('group_'))
    return runbook('go-live-polaris-id');
  return null;
}
