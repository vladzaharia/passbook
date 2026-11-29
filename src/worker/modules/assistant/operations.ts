import { first } from '../../platform/db.ts';
import type { OperationRunners } from '../operations/registry.ts';
import { settleRun } from './settle.ts';

/**
 * The run's own row says when it stops. A cancel from the operations page settles the run as cancelled
 * (the actual cost is charged); the Workflow then finds it closed at its next step.
 */
export const operationRunners: OperationRunners = {
  'assistant.run': {
    cancel: async (ctx, op) => {
      if (!op.orgId) return;
      const row = await first<{ id: string }>(
        ctx.env.DB,
        'SELECT id FROM ai_runs WHERE org_id = ? AND operation_id = ?',
        [op.orgId, op.id],
      );
      if (!row) return;
      await settleRun(ctx, {
        orgId: op.orgId,
        runId: row.id,
        outcome: 'cancelled',
        stopReason: 'cancelled',
      });
    },
    workflow: async (ctx, instanceId) => ctx.env.AI_ASSIST.get(instanceId),
  },
};
