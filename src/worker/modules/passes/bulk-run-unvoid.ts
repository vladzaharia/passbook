import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { RunVoidBy } from './bulk-run-core.ts';
import type { RunWrite } from './bulk-write.ts';
import type { Pass } from './repo.ts';
import { getPass } from './repo-read-pass.ts';
import { isConnectionVoid, voidedByConnectionCheck } from './repo-void-source.ts';
import { type Actor, unvoidPass } from './service.ts';

/**
 * One pass of an unvoid run: 'done' or the skip code. The write is pinned to the run's version and, when the
 * selection used `voidedBy`, re-checks in the same write that the connection still wrote the void.
 */
export async function unvoidInRun(
  ctx: ServiceContext,
  actor: Actor,
  pass: Pass,
  scope: { orgId: string; mode: 'live' | 'test'; principal: 'session' },
  write: RunWrite,
  by: RunVoidBy,
): Promise<'done' | string> {
  if (pass.removedAt !== null) return 'PASS_REMOVED';
  if (pass.status === 'active') return 'done';
  const connectionId = by.connectionId;
  try {
    await unvoidPass(ctx, actor, pass.id, scope, undefined, {
      runWrite: write,
      // The first refusal names itself instead of going through three signed retries.
      expectedVersion: write.version,
      ...(connectionId
        ? { extraChecks: [voidedByConnectionCheck(pass.id, connectionId, by.since)] }
        : {}),
    });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    if (error.code === 'PASS_CHANGED') return 'PASS_CHANGED';
    if (error.code !== 'VERSION_CONFLICT' && error.code !== 'SCAN_CONFIG_CHANGED')
      return error.code;
    // Name what moved: the pass (a newer version), else the void no longer being the connection's.
    const now = await getPass(ctx.env.DB, pass.id);
    if (now && now.version !== write.version) return 'PASS_CHANGED';
    if (connectionId && !(await isConnectionVoid(ctx.env.DB, pass.id, connectionId, by.since)))
      return 'VOID_REASON_CHANGED';
    return error.code;
  }
  return 'done';
}
