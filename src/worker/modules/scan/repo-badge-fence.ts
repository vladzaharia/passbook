import type { Mode } from '../../../shared/contracts/common.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { BadgeFence } from './badge-commit.ts';
import { passActive } from './badge-pass-active.ts';
import { badgePassById, staffFacts } from './repo-badge-reads.ts';

/**
 * The fence of a link already resolved, rebuilt from the rows at the PIN step. The challenge consumed a
 * Secure read's counter at the first read, so this fence has no SUN and no tag binding: the link and
 * the person's epoch still cover an unlinked or reset badge, and the PIN step reads the pass anew.
 * Null when the link ended, the person is gone or disabled, or the pass is no longer active.
 */
export async function fenceOfBadge(
  ctx: ServiceContext,
  scope: { orgId: string; mode: Mode },
  badgeId: string,
  configRevision: number,
): Promise<BadgeFence | null> {
  const db = ctx.env.DB;
  const link = await first<{ staff_id: string; pass_id: string; created_at: number }>(
    db,
    `SELECT staff_id, pass_id, created_at FROM scan_staff_badges
     WHERE id = ? AND org_id = ? AND mode = ? AND ended_at IS NULL`,
    [badgeId, scope.orgId, scope.mode],
  );
  if (!link) return null;
  const [facts, staff] = await Promise.all([
    badgePassById(db, scope.orgId, scope.mode, link.pass_id),
    staffFacts(db, scope.orgId, link.staff_id, scope.mode),
  ]);
  if (!facts || !staff || !passActive(ctx, scope.orgId, facts)) return null;
  if (facts.printStatus !== undefined && facts.printStatus !== 'active') return null;
  return {
    orgId: scope.orgId,
    linkId: badgeId,
    linkCreatedAt: link.created_at,
    staffId: link.staff_id,
    staffEpoch: staff.authEpoch,
    badgePinSetAt: staff.badgePinSetAt,
    passId: facts.id,
    credentialGeneration: facts.credentialGeneration,
    lifecycleGeneration: facts.lifecycleGeneration,
    configRevision,
    bindingId: null,
  };
}
