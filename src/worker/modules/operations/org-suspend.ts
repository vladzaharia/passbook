import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { progressOf } from './progress.ts';
import { kindOf, runnerOf } from './registry.ts';
import { activeWorkflowsOfOrg, type OperationRow } from './repo.ts';
import { isNotFound } from './stalls.ts';

const PAGE = 100;

const suspended = () => new AppError('ORG_SUSPENDED', 403, 'The organization was suspended.');

async function stop(ctx: ServiceContext, orgId: string, row: OperationRow): Promise<void> {
  const find = runnerOf(row.kind)?.workflow;
  if (!find || !row.workflow_instance_id || kindOf(row.kind)?.keepOnSuspend) return;
  try {
    await (await find(ctx, row.workflow_instance_id)).terminate?.();
  } catch (error) {
    if (!isNotFound(error)) {
      ctx.log.warn('org.suspend_terminate_failed', {
        orgId,
        code: 'ORG_SUSPEND_TERMINATE_FAILED',
        operationId: row.id,
        cause: error instanceof Error ? error.name : 'unknown',
      });
      return;
    }
    ctx.log.info('org.suspend_terminate_skipped', { orgId, code: 'WORKFLOW_GONE' });
  }
  await progressOf(ctx, row.id, row.attempt).fail(suspended());
}

/**
 * A suspended org's running Workflows stop now instead of at their next step, and their rows fail with
 * ORG_SUSPENDED. Best effort and never throws: the org's status fence still refuses whatever an instance writes next.
 */
export async function terminateOrgWorkflows(ctx: ServiceContext, orgId: string): Promise<void> {
  try {
    let after = '';
    for (;;) {
      const rows = await activeWorkflowsOfOrg(ctx.env.DB, orgId, after, PAGE);
      await Promise.all(rows.map((row) => stop(ctx, orgId, row)));
      const last = rows.at(-1);
      if (!last || rows.length < PAGE) return;
      after = last.id;
    }
  } catch (error) {
    ctx.log.warn('org.suspend_terminate_failed', {
      orgId,
      code: 'ORG_SUSPEND_TERMINATE_FAILED',
      cause: error instanceof Error ? error.name : 'unknown',
    });
  }
}
