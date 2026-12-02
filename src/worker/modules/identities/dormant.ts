import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { markDormantRows } from './repo-provision.ts';

/**
 * Records the first time a retired identity is dormant (retired 90 days with no active pass and no device in that
 * time): one `dormant_at` write per identity, and one `identity.dormant` audit for it. A second run finds nothing to mark.
 */
export async function markDormant(ctx: ServiceContext): Promise<number> {
  const marked = await markDormantRows(ctx.env.DB, ctx.clock.now());
  for (const row of marked)
    await recordAudit(ctx, {
      actorType: 'system',
      orgId: row.org_id,
      action: 'identity.dormant',
      targetType: 'identity',
      targetId: row.id,
      detail: { brandId: row.brand_id },
    });
  return marked.length;
}
