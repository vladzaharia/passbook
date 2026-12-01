import { AppError } from '../../../platform/errors-core.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import type { ReissuePrincipal } from '../../passes/repo-bulk-principal.ts';
import { holdsCapability, runAuthorityOf, type ToolScope } from '../tools/index.ts';
import type { LoopRun } from './repo-loop.ts';

/** The principal captured when the run started, or null when none was stored or it does not parse. */
export function principalOf(
  ctx: ServiceContext,
  run: LoopRun,
  runId: string,
): ReissuePrincipal | null {
  if (!run.principal) return null;
  try {
    return JSON.parse(run.principal) as ReissuePrincipal;
  } catch {
    ctx.log.error('ai.run.principal_unreadable', { runId, code: 'AI_PRINCIPAL_UNREADABLE' });
    return null;
  }
}

/**
 * The starter still holds what it started with (architecture 3b): an unrevoked membership at its captured
 * revisions that still grants the run's own capability (templates:author), the same proof the tools and the
 * apply run. Checked at the start of every step. A missing principal, a key and a platform admin fail closed.
 */
export async function principalLive(
  ctx: ServiceContext,
  orgId: string,
  runId: string,
  run: LoopRun,
): Promise<boolean> {
  const principal = principalOf(ctx, run, runId);
  if (!principal) return false;
  let live = false;
  try {
    live = await holdsCapability(
      ctx,
      orgId,
      runAuthorityOf(principal, run.targetKind === 'pass' ? 'pass' : 'template'),
    );
  } catch (error) {
    if (!(error instanceof AppError && error.status < 500)) throw error;
    ctx.log.warn('ai.run.principal_refused', { orgId, runId, code: error.code });
    return false;
  }
  if (!live)
    ctx.log.warn('ai.run.principal_revoked', { orgId, runId, code: 'AI_PRINCIPAL_REVOKED' });
  return live;
}

/**
 * What the tools and the apply run as: the starter's deferred authority, always in Test mode, never a
 * session. Null when no principal was stored; a key or platform principal throws a typed refusal.
 */
export function scopeOf(
  ctx: ServiceContext,
  orgId: string,
  runId: string,
  run: LoopRun,
): ToolScope | null {
  const principal = principalOf(ctx, run, runId);
  if (!principal) return null;
  return {
    runId,
    orgId,
    authority: runAuthorityOf(principal, run.targetKind === 'pass' ? 'pass' : 'template'),
    kind: run.kind,
    templateId: run.targetKind === 'template' ? run.targetId : null,
    passId: run.targetKind === 'pass' ? run.targetId : null,
  };
}
