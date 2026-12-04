import type { ServiceContext } from '../../platform/service-context.ts';
import { runnerOf } from './registry.ts';
import { activeWorkflowsOfOrg } from './repo.ts';

/**
 * A suspended org's running Workflows stop now instead of at their next step. Best effort: an instance that
 * is gone or finished is skipped, and the org's status fence still refuses whatever it writes next.
 */
export async function terminateOrgWorkflows(ctx: ServiceContext, orgId: string): Promise<void> {
  for (const row of await activeWorkflowsOfOrg(ctx.env.DB, orgId)) {
    const find = runnerOf(row.kind)?.workflow;
    if (!find || !row.workflow_instance_id) continue;
    try {
      await (await find(ctx, row.workflow_instance_id)).terminate?.();
    } catch {
      ctx.log.info('org.suspend_terminate_skipped', { orgId, code: 'WORKFLOW_GONE' });
    }
  }
}
