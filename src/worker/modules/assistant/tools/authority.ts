import type { OrgCapability } from '../../../../shared/contracts/org-membership.ts';
import { first } from '../../../platform/db.ts';
import { ForbiddenError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { type ReissuePrincipal, reissuePrincipalValid } from '../../passes/repo-bulk-principal.ts';
import { keyTestOnly } from '../../templates/access.ts';
import { creatorMembership, keyActor } from '../../templates/repo-key-creator.ts';
import { type DeferredKeyRef, keyRunSql } from '../../templates/repo-key-run.ts';

/**
 * What a run acts as (architecture 3b): the membership that started it and the revisions captured then,
 * never a session. A run outlives any console session, so every use re-proves these against the live rows
 * (`requireCapability`) and nothing here is an `AuthContext`. Test mode only; the capability is the run's
 * own, templates author. A person starts it, or a Test key acting as its creator: then `membershipId` and
 * `userId` are the creator's, `key` names the key, and every proof re-checks the key (live, Test, both of
 * `KEY_RUN_SCOPES`, the org revision) and the creator's roles. A key holds the run's own capability only: it
 * never releases or makes a pass. A platform admin does not start a run (`runAuthorityOf`).
 */
export interface RunAuthority {
  kind: 'deferred';
  membershipId: string;
  userId: string;
  /** A member's revision at the start; unused for a key (the creator rule has none). */
  userAccessRevision: number;
  orgAccessRevision: number;
  /** `templates:author` for a template run; `passes:operate` for a Test pass run. */
  capability: 'templates:author' | 'passes:operate';
  mode: 'test';
  key?: DeferredKeyRef;
}

/** The creator a key's run acts as, resolved once at the start and stored with the principal. */
export interface KeyCreator {
  membershipId: string;
  userId: string;
}
export type KeyRunPrincipal = Extract<ReissuePrincipal, { kind: 'api_key' }> & {
  creator?: KeyCreator;
};

/** The captured principal as the run's authority. A platform principal, and a key with no creator, fail closed. */
export function runAuthorityOf(
  principal: ReissuePrincipal,
  target: 'template' | 'pass' = 'template',
): RunAuthority {
  const capability = target === 'pass' ? 'passes:operate' : 'templates:author';
  if (principal.kind === 'platform')
    throw new ForbiddenError(
      'The pass assistant runs as an organization member, not a platform admin.',
      'AI_PRINCIPAL_UNSUPPORTED',
    );
  if (principal.kind === 'api_key') {
    // The route table gives a key templates:write only, which does not reach a pass: a key never runs on one.
    if (target === 'pass')
      throw new ForbiddenError(
        'The pass assistant changes a pass as a signed-in member, not a key.',
        'AI_PRINCIPAL_UNSUPPORTED',
      );
    const { creator } = principal as KeyRunPrincipal;
    if (principal.mode !== 'test') throw keyTestOnly();
    if (!creator)
      throw new ForbiddenError(
        'The pass assistant cannot run as this key. Use a signed-in member.',
        'AI_PRINCIPAL_UNSUPPORTED',
      );
    return {
      kind: 'deferred',
      membershipId: creator.membershipId,
      userId: creator.userId,
      userAccessRevision: 0,
      orgAccessRevision: principal.orgAccessRevision,
      capability,
      mode: 'test',
      key: { keyId: principal.keyId },
    };
  }
  return {
    kind: 'deferred',
    membershipId: principal.membershipId,
    userId: principal.userId,
    userAccessRevision: principal.userAccessRevision,
    orgAccessRevision: principal.orgAccessRevision,
    capability,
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
  if (authority.key) return keyHoldsRun(ctx, orgId, authority, capability);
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

/** A key's run proves the run's own capability only, through `keyRunSql`: anything else (a release, a pass) is not its to do. */
async function keyHoldsRun(
  ctx: ServiceContext,
  orgId: string,
  authority: RunAuthority,
  capability: OrgCapability,
): Promise<boolean> {
  if (!authority.key || capability !== 'templates:author') return false;
  const proof = keyRunSql(
    orgId,
    authority.orgAccessRevision,
    authority.key,
    authority,
    ctx.clock.now(),
  );
  return (
    (await first<{ ok: number }>(ctx.env.DB, `SELECT 1 AS ok WHERE ${proof.sql}`, proof.params)) !==
    null
  );
}

/**
 * The principal to store at the start of a run. A member or platform principal is stored as captured. A key
 * must be a Test key of this org that holds `assistant:run` and `templates:write` and whose creator is still a
 * member who can author templates; the creator is stored with it, so the run acts as them and no one else.
 */
export async function captureRunPrincipal(
  ctx: ServiceContext,
  orgId: string,
  principal: ReissuePrincipal,
): Promise<ReissuePrincipal> {
  if (principal.kind !== 'api_key') return principal;
  if (principal.mode !== 'test') throw keyTestOnly();
  if (principal.keyOrgId !== orgId) throw new ForbiddenError();
  const { userId, membershipId: named } = await keyActor(ctx.env.DB, principal.keyId);
  const membershipId =
    userId === null
      ? null
      : await creatorMembership(ctx.env.DB, orgId, userId, 'templates:author', named);
  if (userId === null || membershipId === null)
    throw new ForbiddenError(
      userId === null
        ? "The key's creator no longer exists. Create a new key."
        : "The key's creator is not a member of this organization who can do this. Create a new key.",
      userId === null ? 'KEY_CREATOR_GONE' : 'KEY_CREATOR_NOT_MEMBER',
    );
  const captured: KeyRunPrincipal = { ...principal, creator: { membershipId, userId } };
  if (!(await holdsCapability(ctx, orgId, runAuthorityOf(captured))))
    throw new ForbiddenError(
      'The key needs the assistant:run and templates:write scopes, and must be live.',
      'AI_KEY_SCOPE_MISSING',
    );
  return captured;
}
