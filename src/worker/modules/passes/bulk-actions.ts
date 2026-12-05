import {
  AppError,
  ForbiddenError,
  NotFoundError,
  UnauthenticatedError,
  ValidationError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from './http.ts';
import { resendEmail } from './pass-service-delivery.ts';
import { removePass } from './remove.ts';
import type { Pass } from './repo.ts';
import { getPass } from './repo-read-pass.ts';
import { isConnectionVoid, voidedByConnectionCheck } from './repo-void-source.ts';
import { type ScopeArg, scopeOrg } from './scope.ts';
import { type Actor, unvoidPass, voidPass } from './service.ts';

export interface BulkPassAction {
  action: 'void' | 'unvoid' | 'send_email' | 'remove';
  message?: string | undefined;
  /** Set when the selection used `voidedBy`: each write re-checks that the connection wrote the void. */
  voidedBy?: { connectionId: string; since?: number | undefined } | undefined;
  ids: string[];
  orgId?: string;
}

export interface BulkPassSelection {
  orgId: string;
  passes: Pass[];
}

/** Resolve every id before authorizing or mutating any pass. */
export async function selectBulkPasses(
  ctx: ServiceContext,
  input: BulkPassAction,
  scope: ScopeArg,
): Promise<BulkPassSelection> {
  const pinned = scopeOrg(scope) ?? input.orgId ?? null;
  const readScope =
    typeof scope === 'object' && scope !== null ? { ...scope, orgId: pinned } : pinned;
  const ids = [...new Set(input.ids)];
  const rows = await Promise.all(ids.map((id) => getPass(ctx.env.DB, id, readScope)));
  const passes = rows.filter((pass): pass is Pass => pass !== null);
  const first = passes[0];
  if (!first || passes.length !== ids.length)
    throw new NotFoundError('Some passes were not found.', 'PASS_NOT_FOUND');
  const orgId = first.orgId;
  if (passes.some((pass) => pass.orgId !== orgId))
    throw new ValidationError('Choose passes of one organization.', [], 'ORG_MIXED');
  return { orgId, passes };
}

/** Restores one voided pass at the version the selection read; null when done, else the skip code. */
async function unvoidOne(
  ctx: ServiceContext,
  actor: Actor,
  pass: Pass,
  voidedBy: BulkPassAction['voidedBy'],
  scope: ScopeArg,
  authority: TenantPassWrite | undefined,
): Promise<string | null> {
  if (pass.removedAt !== null) return 'PASS_REMOVED';
  // Already active: nothing to restore, counted as done.
  if (pass.status === 'active') return null;
  const extraChecks = voidedBy
    ? [voidedByConnectionCheck(pass.id, voidedBy.connectionId, voidedBy.since)]
    : undefined;
  try {
    // The push goes out at commit, as a single unvoid's does, even with the void-reason check.
    await unvoidPass(ctx, actor, pass.id, scope, authority, {
      expectedVersion: pass.version,
      dispatch: true,
      ...(extraChecks ? { extraChecks } : {}),
    });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    // A revoked caller or org ends the call, as it does for void.
    if (error instanceof ForbiddenError || error instanceof UnauthenticatedError) throw error;
    if (error.code !== 'VERSION_CONFLICT' && error.code !== 'SCAN_CONFIG_CHANGED')
      return error.code;
    // Name what moved: the pass (a newer version), else the void no longer being the connection's.
    const now = await getPass(ctx.env.DB, pass.id);
    if (now && now.version !== pass.version) return 'PASS_CHANGED';
    if (
      voidedBy &&
      !(await isConnectionVoid(ctx.env.DB, pass.id, voidedBy.connectionId, voidedBy.since))
    )
      return 'VOID_REASON_CHANGED';
    return error.code;
  }
  return null;
}

/**
 * Applies one action to up to 100 passes of one org, each audited as its own action. Every id must
 * exist in that org (the key's scope, the caller's `orgId`, or the one org the passes share);
 * otherwise nothing runs. Passes of another session mode are skipped as MODE_MISMATCH.
 */
export async function bulkPassAction(
  ctx: ServiceContext,
  actor: Actor,
  input: BulkPassAction,
  scope: ScopeArg,
  authority?: TenantPassWrite,
  selection?: BulkPassSelection,
  onQueued?: () => void,
): Promise<{ done: number; skipped: { id: string; code: string }[] }> {
  const { orgId, passes } = selection ?? (await selectBulkPasses(ctx, input, scope));
  if (
    authority &&
    (authority.orgId !== orgId ||
      typeof scope !== 'object' ||
      scope === null ||
      authority.mode !== scope.mode)
  ) {
    throw new ForbiddenError();
  }
  // Keep all subsequent service reads pinned to the organization actually selected.
  const pinnedScope = typeof scope === 'object' && scope !== null ? { ...scope, orgId } : orgId;
  const mode = typeof scope === 'object' && scope !== null ? scope.mode : null;
  let done = 0;
  const skipped: { id: string; code: string }[] = [];
  for (const pass of passes) {
    if (mode !== null && pass.mode !== mode) {
      skipped.push({ id: pass.id, code: 'MODE_MISMATCH' });
      continue;
    }
    if (input.action === 'void') {
      if (pass.removedAt !== null) {
        skipped.push({ id: pass.id, code: 'PASS_REMOVED' });
        continue;
      }
      if (pass.status === 'active') await voidPass(ctx, actor, pass.id, pinnedScope, authority);
      done++;
    } else if (input.action === 'unvoid') {
      const code = await unvoidOne(ctx, actor, pass, input.voidedBy, pinnedScope, authority);
      if (code) skipped.push({ id: pass.id, code });
      else done++;
    } else if (input.action === 'remove') {
      await removePass(ctx, actor, pass.id, { message: input.message }, pinnedScope, authority);
      done++;
    } else if (pass.removedAt !== null) {
      skipped.push({ id: pass.id, code: 'PASS_REMOVED' });
    } else if (pass.status !== 'active') {
      // A voided pass is not mailed: the holder would get a link to a card that no longer works.
      skipped.push({ id: pass.id, code: 'NOT_ACTIVE' });
    } else if (!pass.holderEmail) {
      skipped.push({ id: pass.id, code: 'NO_RECIPIENT' });
    } else {
      try {
        await resendEmail(ctx, actor, pass.id, {}, pinnedScope, authority);
        done++;
        onQueued?.();
      } catch (error) {
        // One refused pass (capped, changed, revoked) must not hide the passes already queued.
        if (!(error instanceof AppError)) throw error;
        skipped.push({ id: pass.id, code: error.code });
      }
    }
  }
  ctx.log.info('passes.bulk_action', {
    orgId,
    action: input.action,
    done,
    skipped: skipped.length,
  });
  return { done, skipped };
}
