/** Words for the Groups, Sync and Activity tabs of Platform › Polaris ID. */
export const GROUPS_TAB = {
  title: 'Groups',
  group: 'Group',
  linked: 'Linked',
  notLinked: 'Not linked',
  renamed: 'Renamed',
  open: 'Open',
  onApp: 'On app',
  members: 'Members',
  yes: 'Yes',
  no: 'No',
  link: 'Link',
  none: 'No groups.',
  managed: 'Managed',
  protectedNames: { platformAdmin: 'Platform admin', users: 'Users' },
  custom: (n: number) => `Custom groups: ${n}`,
  manage: 'Manage',
  signIn: 'Sign-in groups',
  signInNames: {
    platformAdmin: 'Platform admin group',
    admin: 'Admin group',
    developer: 'Developer group',
    user: 'User group',
    pinned: 'Pinned platform admins',
    consoleRequired: 'Console group required',
  },
  off: 'Off',
  on: 'On',
  noPins: 'None',
} as const;

export const SYNC_TAB = {
  title: 'Sync',
  connection: 'Connection',
  token: 'Token',
  firstSync: 'First sync',
  mirror: 'Directory copy',
  lastChange: 'Last change from Polaris ID',
  breaker: 'Breaker',
  set: 'Set',
  notSet: 'Not set',
  issued: 'Issued',
  notIssued: 'Not issued',
  done: 'Done',
  pending: 'Pending',
  never: 'Never',
  closed: 'Closed',
  open: 'Open',
  rotate: 'Rotate token',
  syncNow: 'Sync now',
  clear: 'Clear breaker',
  rotateConfirm: {
    title: 'Rotate the sync token?',
    confirmLabel: 'Rotate',
    description: 'Polaris ID gets the new token first, then PassBook switches. No gap.',
  },
  rotated: 'Token rotated.',
  notRead: 'Not read yet.',
} as const;

export const ACTIVITY_TAB = {
  budgets: 'Budgets',
  calls: 'Calls',
  breaker: 'Breaker',
  breakerOpen: 'Open: sessions it held back stay held.',
  breakerClosed: 'Closed',
  used: (day: number, limit: number) => `${day} of ${limit} today`,
  noBudgets: 'No budgets',
  outcome: { ok: 'OK', absent: 'Not found', failed: 'Failed' },
  filter: 'Phase',
  allPhases: 'All phases',
} as const;

/** The outcome of a ledgered call: a handled absence is not a failure. */
export function callOutcome(status: string | null): 'ok' | 'absent' | 'failed' | 'none' {
  if (status === null || status === '') return 'none';
  if (/^2\d\d$/.test(status) || status === 'ok') return 'ok';
  if (status === '404' || status === 'IDP_NOT_FOUND') return 'absent';
  return 'failed';
}
