import type { OrgCapability } from '../../../../shared/contracts/org-membership.ts';
import { ForbiddenError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { type ReissuePrincipal, reissuePrincipalValid } from '../../passes/repo-bulk-principal.ts';

/**
 * What a run acts as (architecture 3b): the membership that started it and the revisions captured then,
 * never a session. A run outlives any console session, so every use re-proves these against the live rows
 * (`requireCapability`) and nothing here is an `AuthContext`. Test mode only; the capability is the run's
 * own, templates author. A person starts it: a key or a platform admin does not (`runAuthorityOf`).
 */
export interface RunAuthority {
  kind: 'deferred';
  membershipId: string;
  userId: string;
  userAccessRevision: number;
  orgAccessRevision: number;
  capability: 'templates:author';
  mode: 'test';
}

/** A key runs only once AI6 adds the `assistant:run` scope and a deferred key principal. */
export const keyRunUnsupported = () =>
  new ForbiddenError(
    'The pass assistant cannot run as an API key yet. Use a signed-in member.',
    'AI_KEY_RUN_UNSUPPORTED',
  );

/** The captured principal as the run's authority. A key or a platform principal fails closed. */
export function runAuthorityOf(principal: ReissuePrincipal): RunAuthority {
  if (principal.kind === 'api_key') throw keyRunUnsupported();
  if (principal.kind === 'platform')
    throw new ForbiddenError(
      'The pass assistant runs as an organization member, not a platform admin.',
      'AI_PRINCIPAL_UNSUPPORTED',
    );
  return {
    kind: 'deferred',
    membershipId: principal.membershipId,
    userId: principal.userId,
    userAccessRevision: principal.userAccessRevision,
    orgAccessRevision: principal.orgAccessRevision,
    capability: 'templates:author',
    mode: 'test',
  };
}

/**
 * The one principal check: the membership is unrevoked, the user is active at the captured access
 * revision, the org is active at its captured revision, and a live role still grants `capability`
 * (the run's own by default; `passes:operate` for the Test pass).
 */
export function holdsCapability(
  ctx: ServiceContext,
  orgId: string,
  authority: RunAuthority,
  capability: OrgCapability = authority.capability,
): Promise<boolean> {
  return reissuePrincipalValid(
    ctx.env.DB,
    orgId,
    {
      kind: 'membership',
      membershipId: authority.membershipId,
      userId: authority.userId,
      userAccessRevision: authority.userAccessRevision,
      orgAccessRevision: authority.orgAccessRevision,
    },
    ctx.clock.now(),
    capability,
  );
}

/** As `holdsCapability`, failing with a typed 403 the loop ends the run on (0 credits). */
export async function requireCapability(
  ctx: ServiceContext,
  orgId: string,
  authority: RunAuthority,
  capability: OrgCapability = authority.capability,
): Promise<void> {
  if (!(await holdsCapability(ctx, orgId, authority, capability)))
    throw new ForbiddenError(
      'The member who started this run no longer has access.',
      'AI_PRINCIPAL_REVOKED',
    );
}
