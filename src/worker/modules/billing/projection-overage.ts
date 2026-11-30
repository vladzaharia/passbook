import type { ServiceContext } from '../../platform/service-context.ts';
import type { ProjectedGrant } from './projection-packs.ts';
import { overageRow } from './repo-overage.ts';

/**
 * The projection source for the overage pause: `passes.issuePaused` raised to 1 while the org's cap is reached,
 * until the period ends. A raised cap or the new month stops returning it, and the projection removes the row.
 */
export async function overageGrants(
  ctx: ServiceContext,
  orgId: string,
  now: number,
): Promise<ProjectedGrant[]> {
  const row = await overageRow(ctx.env.DB, orgId);
  if (row?.paused !== 1 || row.period_end <= now) return [];
  return [
    {
      key: 'passes.issuePaused',
      kind: 'raise',
      value: '1',
      sourceId: `overage:${row.period_start}`,
      expiresAt: row.period_end,
      requires: [],
    },
  ];
}
