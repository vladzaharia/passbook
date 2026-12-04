import type { SetupItemKey } from '@/shared/contracts/idp-setup.ts';

/** Words for the Platform › Polaris ID page itself; the codes, roles and set up items live in `shared/copy/idp*.ts`. */
export const PAGE_COPY = {
  title: 'Polaris ID',
  tabs: {
    overview: 'Overview',
    setup: 'Set up',
    groups: 'Groups',
    sync: 'Sync',
    activity: 'Activity',
  },
  badge: {
    absent: 'Not connected',
    unreachable: 'Unreachable',
    auth: 'Key refused',
    paused: 'Paused',
    running: 'Setting up',
    attention: 'Needs attention',
    healthy: 'Healthy',
  },
  banner: {
    unreachable: 'Polaris ID is not reachable.',
    auth: 'Polaris ID refused the key.',
    paused: 'Changes paused.',
    outdated: 'Waiting for the next deploy to update the Polaris ID binding.',
  },
  absent: { title: 'Polaris ID is not connected', action: 'How to connect' },
  noIssues: 'No issues',
  actions: {
    check: 'Check now',
    pause: 'Pause changes',
    paused: 'Paused',
    retry: 'Retry',
    howRotate: 'How to rotate',
    howResume: 'How to resume',
    openIdp: 'Open Polaris ID',
    how: 'How',
    fixInSetup: 'Fix in Set up',
  },
  fix: { setup: 'Set up', owner: 'Open Polaris ID', deploy: 'How' },
  severity: { blocks_setup: 'Blocks set up', warning: 'Warning' },
} as const;

export const RUNBOOK_BASE = 'https://github.com/vladzaharia/passbook/blob/main/docs/runbooks';
export const RUNBOOK = {
  turnOn: `${RUNBOOK_BASE}/polaris-binding-turn-on.md`,
  rotate: `${RUNBOOK_BASE}/polaris-binding-key-rotation.md`,
  thaw: `${RUNBOOK_BASE}/polaris-binding-thaw.md`,
  goLive: `${RUNBOOK_BASE}/polaris-binding-go-live.md`,
} as const;

export const CONNECTION_LABEL = {
  address: 'Address',
  version: 'Version',
  transport: 'Transport',
  key: 'API key',
  writeMode: 'Write mode',
  goLive: 'Go live',
  changes: 'Changes',
  lastCheck: 'Last check',
  lastPush: 'Last change from Polaris ID',
  differences: 'Differences',
} as const;

/** What the sign-in app card says when there is no app to show. */
export const APP_COPY = { notRead: 'Not read yet.', notFound: 'Not found in Polaris ID.' } as const;

export const APP_LABEL = {
  app: 'App',
  restricted: 'Restricted',
  groups: 'Allowed groups',
  logo: 'Logo',
  callbacks: 'Callbacks',
} as const;

const SIGNUP_VALUE: Record<string, string> = {
  disabled: 'Off',
  withToken: 'Invitation only',
  open: 'Open',
  required: 'Required',
  optional: 'Optional',
};
export const signupValue = (v: string): string => SIGNUP_VALUE[v] ?? v;

/** The sign-up policy keys Set up writes, as the page names them. */
export const SIGNUP_KEY: Record<string, string> = {
  allowUserSignups: 'Sign-ups',
  emailVerification: 'Email verification',
  requireUserEmail: 'Require email',
  emailsVerified: 'Emails verified by default',
};

export const SIGNUP_LABEL = {
  signups: 'Sign-ups',
  verification: 'Email verification',
  requireEmail: 'Require email',
  verified: 'Emails verified by default',
  groups: 'Default groups',
  mail: 'Mail server',
} as const;

export const SETUP_COPY = {
  changes: 'Set up changes',
  members: 'Member changes',
  sent: 'Sent',
  notSent: 'Not sent (dry run)',
  preview: 'Preview',
  apply: 'Apply',
  running: 'Running…',
  done: 'Done',
  todo: 'To do',
  blocked: 'Blocked',
  owner: 'Owner step',
  waiting: 'Runs after',
  ownerOpen: 'Not done yet. Use Check now after.',
  ownerTitle: 'Finish in Polaris ID',
  ownerWhere: 'In Polaris ID',
  runbookFor: 'Runbook for {item}',
  ownerSteps: '{item} steps',
  applied: 'Set up applied.',
  stepUp: {
    preview: { label: 'Previewing set up', retry: 'Preview' },
    apply: { label: 'Applying set up', retry: 'Apply' },
    rotate: { label: 'Rotating the token', retry: 'Rotate' },
    clear: { label: 'Clearing the breaker', retry: 'Clear' },
  },
  noBlock: 'Nothing is blocking set up.',
  confirmTitle: 'Apply set up?',
  confirmBody: 'This changes Polaris ID now.',
  confirmLabel: 'Apply',
  unverified: (n: number) =>
    `${n} ${n === 1 ? 'account' : 'accounts'} must verify their email before they can sign in.`,
  couldNotPreview: 'Could not preview',
  couldNotApply: 'Could not apply',
} as const;

/** The steps a person sees, in order; the gate items (`binding`, `polaris_settings`) show as blockers. */
export const SETUP_STEPS: readonly SetupItemKey[] = [
  'signup_settings',
  'client',
  'groups',
  'client_groups',
  'client_restricted',
  'client_logo',
  'scim_token',
  'scim_provider',
  'scim_sync',
  'scim_mirror',
];
