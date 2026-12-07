import { type Grant, jobGrant } from '../platform/authority.ts';
import type { Check } from '../platform/authority-checks.ts';
import type { DenialOptions } from '../platform/errors.ts';
import { createJobContext, type ServiceContext } from '../platform/service-context.ts';

declare const verified: unique symbol;
/** An org whose SCIM bearer token was verified for this request. Only `mintScimCaller` makes one. */
export interface ScimCaller {
  readonly [verified]: true;
  readonly orgId: string;
  /** The id of the token that was verified; every audit row of the request names it. */
  readonly tokenId: string;
}

const minted = new WeakSet<object>();

/** Called by the bearer check of `modules/org-scim/auth.ts` and nothing else (import allowlist). */
export function mintScimCaller(orgId: string, tokenId: string): ScimCaller {
  const token = Object.freeze({ orgId, tokenId });
  minted.add(token);
  return token as unknown as ScimCaller;
}

export type ScimPurpose = 'invite' | 'uninvite' | 'revoke';

const PURPOSES = {
  invite: 'org_mode.job.org_scim.invite',
  uninvite: 'org_mode.job.org_scim.uninvite',
  revoke: 'org_mode.job.org_scim.revoke',
} as const;
const ALLOWED = Object.values(PURPOSES);

/**
 * The `system:` grant of a verified SCIM request: live, in the token's org, one of three fixed purposes on the
 * invitation and membership tables. The job context never leaves this function; `tools/authority-scope.ts`
 * allows only `org-scim/repo-grants.ts` to import it.
 */
export function scimGrant(
  ctx: ServiceContext,
  caller: ScimCaller,
  purpose: ScimPurpose,
  input: { checks?: Check[]; target?: string; codes?: DenialOptions['codes'] },
): Grant {
  if (!minted.has(caller)) throw new Error('A verified SCIM caller is required.');
  const job: ServiceContext = {
    ...createJobContext(ctx.env, 'org-scim', {
      clock: ctx.clock,
      log: ctx.log,
      allowedPurposes: ALLOWED,
    }),
    ids: ctx.ids,
    requestId: ctx.requestId,
    waitUntil: ctx.waitUntil,
  };
  return jobGrant(job, {
    job: 'org-scim',
    purpose: PURPOSES[purpose],
    orgId: caller.orgId,
    mode: 'live',
    tables: purpose === 'revoke' ? ['org_memberships'] : ['org_invitations'],
    ...(input.checks ? { checks: input.checks } : {}),
    ...(input.target ? { target: input.target } : {}),
    ...(input.codes ? { codes: input.codes } : {}),
  });
}
