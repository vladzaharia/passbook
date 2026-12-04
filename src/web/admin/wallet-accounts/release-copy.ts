import type {
  WalletReleaseBlock,
  WalletReleaseEnrolment,
  WalletReleaseMode,
} from '@/shared/contracts/wallet-release.ts';
import { ApiError } from '@/web/lib/errors.ts';

/** What a mode is doing, from the release state and its credentials, not the code gate alone. */
export type Headline =
  | 'issuing'
  | 'ready'
  | 'no_organizations'
  | 'all_blocked'
  | 'needs_credentials'
  | 'credential_failing'
  | 'credential_unchecked'
  | 'draining'
  | 'off';

export const HEADLINE_WORDS: Record<Headline, string> = {
  issuing: 'Issuing',
  ready: 'Ready',
  no_organizations: 'No organizations',
  all_blocked: 'All blocked',
  needs_credentials: 'Needs credentials',
  credential_failing: 'Credential failing',
  credential_unchecked: 'Not checked',
  draining: 'Draining',
  off: 'Off',
};

export const HEADLINE_TONE = {
  issuing: 'success',
  ready: 'success',
  no_organizations: 'neutral',
  all_blocked: 'warning',
  needs_credentials: 'warning',
  credential_failing: 'danger',
  credential_unchecked: 'warning',
  draining: 'warning',
  off: 'neutral',
} as const satisfies Record<Headline, string>;

export function headlineOf(release: WalletReleaseMode): Headline {
  if (release.state === 'dark') return 'off';
  if (release.state === 'draining') return 'draining';
  const { credentials } = release;
  if (credentials.length === 0) return 'needs_credentials';
  if (credentials.some((c) => c.lastCheck?.ok === false)) return 'credential_failing';
  if (credentials.some((c) => !c.lastCheck)) return 'credential_unchecked';
  const { enrolments } = release;
  if (enrolments.length === 0) return 'no_organizations';
  if (enrolments.some((e) => e.status === 'issuing')) return 'issuing';
  return enrolments.some((e) => e.status === 'ready') ? 'ready' : 'all_blocked';
}

export const BLOCK_WORDS: Record<WalletReleaseBlock, string> = {
  plan: 'Plan lacks the wallet',
  source: 'No source picked',
  verified: 'Credentials not verified',
  check: 'Check has not passed',
  round_trip: 'No Test pass saved',
  hold: 'Held by PassBook',
  revoked: 'Revoked',
  legacy: 'Legacy account with no source',
  channel_off: 'Organization blocked the channel',
  org: 'Organization not active',
  org_off: 'Organization turned it Off',
  hold_released: 'Hold released; the organization turns it On',
};

export const blockedWords = (e: WalletReleaseEnrolment) =>
  e.blocks.map((b) => BLOCK_WORDS[b]).join(', ');

export const RELEASE_COPY = {
  title: 'Release',
  none: 'None',
  nothingReady: 'Nothing is ready to turn on',
  dryRun: 'Run dry run',
  apply: 'Apply',
  runAgain: 'Run the dry run again',
  stepUp: {
    dryRun: { label: 'Running the dry run', retry: 'Run dry run' },
    apply: { label: 'Turning accounts on', retry: 'Turn on' },
  },
  wouldOnceReleased: 'These turn on once it is released.',
  changed:
    'The ready list changed since the dry run, or part of it was already applied. Run the dry run again.',
} as const;

export const MODE_WORDS = { live: 'Live', test: 'Test' } as const;

export const FACT_WORDS = {
  credential: 'Credential',
  templates: 'Templates',
  copies: 'Copies',
  organizations: 'Organizations',
} as const;

export const COUNT_WORDS = {
  open: 'open',
  retired: 'retired',
  openCopies: 'open copies',
  organization: 'organization',
  organizations: 'organizations',
  organizationsReady: 'organizations ready',
} as const;

export const GROUP_WORDS = {
  issuing: 'Issuing',
  ready: 'Ready',
  blocked: 'Blocked',
} as const;

export const templateRows = [
  ['ready', 'Ready'],
  ['withOmissions', 'With omissions'],
  ['awaitingReview', 'Awaiting review'],
  ['none', 'No wallet version'],
] as const;

export const PARTIAL = 'Some may already be on. Run the dry run again to see what is left.';

export const isReadyChanged = (cause: unknown) =>
  cause instanceof ApiError && cause.code === 'WALLET_RELEASE_READY_CHANGED';
