import type { OperationRunners } from '../operations/registry.ts';
import { runIdOfOperation } from './repo-ops.ts';
import { settleRun } from './settle.ts';

/**
 * The run's own row says when it stops. A cancel from the operations page settles the run as cancelled
 * (the actual cost is charged); the Workflow then finds it closed at its next step.
 */
export const operationRunners: OperationRunners = {
  'assistant.run': {
    cancel: async (ctx, op) => {
      if (!op.orgId) return;
      const runId = await runIdOfOperation(ctx.env.DB, op.orgId, op.id);
      if (!runId) return;
      await settleRun(ctx, {
        orgId: op.orgId,
        runId,
        outcome: 'cancelled',
        stopReason: 'cancelled',
      });
    },
    workflow: async (ctx, instanceId) => ctx.env.AI_ASSIST.get(instanceId),
  },
};
