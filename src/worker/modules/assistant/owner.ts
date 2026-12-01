import type { OrgCapability } from '../../../shared/contracts/org-membership.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { tenantOrgAccessRevision } from '../passes/repo-authority.ts';
import { keyTestOnly } from '../templates/access.ts';
import { keyActor } from '../templates/repo-key-creator.ts';
import { keyRunHolds } from './repo-owner.ts';
import type { KeyRunPrincipal } from './tools/authority.ts';

/** Who owns a run and its thread: a member (`user:{id}`) or the key that started it (`key:{id}`). */
export interface RunOwner {
  userId: string;
  keyId: string | null;
}

export const ownerTag = (o: RunOwner): string => (o.keyId ? `key:${o.keyId}` : `user:${o.userId}`);

function parse(principal: string | null): KeyRunPrincipal | null {
  if (!principal) return null;
  try {
    const p = JSON.parse(principal) as KeyRunPrincipal;
    return p.kind === 'api_key' ? p : null;
  } catch {
    return null;
  }
}

/** The owner a stored run principal names; a session run belongs to the thread's creator. */
export function principalTag(principal: string | null, createdBy: string): string {
  const key = parse(principal);
  return key ? `key:${key.keyId}` : `user:${createdBy}`;
}

/**
 * The caller as a run owner. A session needs the capability now; a key must be a Test key, and acts for
 * its creator's threads. Whether it still holds the run's rights is `proveOwner`, after the run is found.
 */
export async function ownerOf(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  capability: OrgCapability,
): Promise<RunOwner> {
  if (auth.kind === 'session') {
    await tenantAuthorityOf(ctx, auth, orgId, capability);
    return { userId: auth.userId, keyId: null };
  }
  if (auth.kind !== 'api_key') throw new ForbiddenError();
  if (auth.mode !== 'test') throw keyTestOnly();
  await tenantAuthorityOf(ctx, auth, orgId, capability);
  const { userId } = await keyActor(ctx.env.DB, auth.keyId);
  if (!userId) throw new NotFoundError('Run not found.', 'AI_RUN_NOT_FOUND');
  return { userId, keyId: auth.keyId };
}

/** The owner of a stored run or thread is the caller, else it is absent. */
export function assertOwns(owner: RunOwner, principal: string | null, createdBy: string): boolean {
  return createdBy === owner.userId && principalTag(principal, createdBy) === ownerTag(owner);
}

/**
 * A key keeps its run only while it is live, Test, unrestricted, holds both scopes and its creator
 * still holds `templates:author` (the same proof a key run makes at commit).
 */
export async function proveOwner(
  ctx: ServiceContext,
  orgId: string,
  owner: RunOwner,
  principal: string | null,
): Promise<void> {
  if (!owner.keyId) return;
  const stored = parse(principal);
  const revision = await tenantOrgAccessRevision(ctx.env.DB, orgId);
  const ok =
    stored?.creator &&
    revision !== null &&
    (await keyRunHolds(ctx.env.DB, orgId, revision, owner.keyId, stored.creator, ctx.clock.now()));
  if (!ok)
    throw new ForbiddenError(
      'The key needs the assistant:run and templates:write scopes, must be live, and its creator must still author templates.',
      'AI_KEY_SCOPE_MISSING',
    );
}

/** The capability a run needs: a pass run takes `passes:operate`, a template run `templates:author`. */
export const runCapability = (target: 'template' | 'pass' | 'new'): OrgCapability =>
  target === 'pass' ? 'passes:operate' : 'templates:author';

/**
 * The caller as owner of a run whose target is not known yet: a member holding either run capability
 * (a key holds the template one only). The run's own capability is then proved with `proveRunCapability`.
 */
export async function ownerOfRun(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
): Promise<RunOwner> {
  try {
    return await ownerOf(ctx, auth, orgId, 'templates:author');
  } catch (error) {
    if (auth.kind !== 'session' || !(error instanceof ForbiddenError)) throw error;
    return ownerOf(ctx, auth, orgId, 'passes:operate');
  }
}

/** The stored run's own capability, checked now: a member who only operates passes cannot touch a template run. */
export async function proveRunCapability(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  target: 'template' | 'pass' | 'new',
): Promise<void> {
  await tenantAuthorityOf(ctx, auth, orgId, runCapability(target));
}
