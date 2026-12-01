import type { ServiceContext } from '../../platform/service-context.ts';
import type { OpTally } from './ops-fail.ts';
import { finishRun, insertRun } from './repo-runs.ts';

/** D1 queries the end-of-tick run write costs per connection, outside the per-op reserve. */
export const OP_RUN_QUERIES = 3;

export function tallyOf(m: Map<string, OpTally>, connectionId: string, orgId: string): OpTally {
  let t = m.get(connectionId);
  if (!t) {
    t = { orgId, sent: 0, failed: 0, dead: 0 };
    m.set(connectionId, t);
  }
  return t;
}

/**
 * One finished run per connection that sent, failed or dead-lettered ops this tick. The counts land
 * in the batch that finishes the run, so the ops themselves cost no extra query. Never throws.
 */
export async function recordOpRuns(ctx: ServiceContext, tallies: Map<string, OpTally>) {
  for (const [connectionId, t] of tallies) {
    if (t.sent + t.failed + t.dead === 0) continue;
    try {
      const id = ctx.ids.id();
      const actor = { orgId: t.orgId };
      const startedAt = ctx.clock.now();
      if (!(await insertRun(ctx, { id, connectionId, trigger: 'schedule', startedAt }, actor)))
        continue;
      const bad = t.failed + t.dead > 0;
      await finishRun(
        ctx,
        {
          id,
          connectionId,
          finishedAt: ctx.clock.now(),
          outcome: bad ? 'error' : 'changed',
          recordsSeen: t.sent + t.failed + t.dead,
          passesChanged: 0,
          errorCode: bad ? 'OPS_FAILED' : null,
          errorDetail: null,
          httpStatus: null,
          opsSent: t.sent,
          opsFailed: t.failed,
          opsDead: t.dead,
        },
        actor,
      );
    } catch {
      ctx.log.error('connection.op_run_failed', { code: 'CONNECTION_OP_RUN_FAILED', connectionId });
    }
  }
}
