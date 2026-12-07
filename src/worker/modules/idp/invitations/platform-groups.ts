import type { IdpNeed } from '../../dev-access/availability.ts';
import type { SignupSpec, Target, WriteCtx } from '../types.ts';
import type { PlatformInvite } from './platform-resolve.ts';
import { rowHasConsole, rowHasStaff } from './repo-platform-row.ts';

/** Who a binding write is for, in the ledger: the invitation, and the service as the actor (no session exists yet). */
export const ledgerOfPlatform = (invite: PlatformInvite, reason: string): WriteCtx => ({
  ref: invite.row.id,
  reason,
  actor: { kind: 'system', job: 'invitations' },
});

/**
 * A forwarded link enrols nobody: the token carries no groups and no developer role, only the kind. The groups are added once the signed-up
 * address has matched the invited one (`grantPlatformGroups`), developer included.
 */
export const platformSignupSpec = (): SignupSpec => ({ kind: 'platform' });

/** A console membership: an existing org through its paired org invitation, or a new org made at accept. */
export const platformHasOrg = (invite: PlatformInvite) => rowHasConsole(invite.row);

/**
 * The roles that let the person into PassBook (and that Polaris ID must have ready), claimed once the address is proven: developer, and console for an org
 * (the membership that explains it is written at the signed-in accept). Support is never claimed: it is a platform
 * grant written only at that accept, so an invitation with support always carries one of these too. Empty for a
 * groups-only invitation, which is accepted without a PassBook sign-in.
 */
export const platformNeeds = (invite: PlatformInvite): IdpNeed[] => [
  ...(invite.developer ? (['developer'] as const) : []),
  ...(platformHasOrg(invite) ? (['console'] as const) : []),
];
/** A staff link needs the signed-in accept too: a staff-only invitation claims the staff group, which signs in to scan only. */
export const platformSignInRoles = (invite: PlatformInvite): Target[] => [
  ...platformNeeds(invite),
  ...(rowHasStaff(invite.row) ? (['staff'] as const) : []),
];

/** What an existing account is given at once when it claims the invitation. */
export const platformTargets = (invite: PlatformInvite): Target[] => [
  ...platformSignInRoles(invite),
  ...invite.groups.map((key): Target => `g:${key}`),
];
