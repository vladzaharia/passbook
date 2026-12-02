import type { SignupSpec, Target, WriteCtx } from '../types.ts';
import type { PlatformInvite } from './platform-resolve.ts';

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

/** An existing org through its paired org invitation, or a new org made at accept. */
export const platformHasOrg = (invite: PlatformInvite) =>
  invite.row.org_invitation_id !== null || invite.row.new_org !== null;

/**
 * The roles that let the person into PassBook, claimed once the address is proven: developer, support, and console
 * for an org (the membership that explains it is written at the signed-in accept). Empty for a groups-only
 * invitation, which is accepted without a PassBook sign-in.
 */
export const platformSignInRoles = (invite: PlatformInvite): Target[] => [
  ...(invite.developer ? (['developer'] as const) : []),
  ...(invite.row.support === 1 ? (['support'] as const) : []),
  ...(platformHasOrg(invite) ? (['console'] as const) : []),
];

/** What an existing account is given at once when it claims the invitation. */
export const platformTargets = (invite: PlatformInvite): Target[] => [
  ...platformSignInRoles(invite),
  ...invite.groups.map((key): Target => `g:${key}`),
];
