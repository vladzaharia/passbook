import { entitlementsOf } from '../../../platform/entitlements.ts';
import { ConflictError, FeatureLimitError } from '../../../platform/errors.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { requireCapability } from './authority.ts';
import { countTemplates } from './repo-draft.ts';
import type { ApplyResult, ToolScope } from './types.ts';

/**
 * The template limit, checked when a run starts so a full org is refused before any credit is held. `null`
 * is no cap, a missing value is 0 (fails closed). Throws `FeatureLimitError`.
 */
export async function assertTemplateSlot(ctx: ServiceContext, orgId: string): Promise<void> {
  const value = (await entitlementsOf(ctx, orgId)).templates;
  const limit = typeof value === 'number' ? value : value === null ? null : 0;
  if (limit === null) return;
  const used = await countTemplates(ctx.env.DB, orgId);
  if (used >= limit) throw new FeatureLimitError({ key: 'templates', limit, used });
}

/**
 * The create apply runs as the run's deferred authority (no session). The authority is proved here; the
 * deferred fork, Test release and Test pass (`passes:operate`, else the run ends at the template) land
 * with wp/AI5b-apply, so until then the apply is refused and the run fails with 0 credits.
 */
export async function applyCreate(ctx: ServiceContext, scope: ToolScope): Promise<ApplyResult> {
  await requireCapability(ctx, scope.orgId, scope.authority);
  throw new ConflictError('The apply is not available yet.', 'AI_APPLY_PENDING');
}
