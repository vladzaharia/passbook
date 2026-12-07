import type { z } from 'zod';
import type { OrgNoticeSchema } from '../../../shared/contracts/status.ts';
import { PUBLIC_RESOLVED_DAYS } from '../../../shared/notices.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { toPublic } from './incidents-view.ts';
import { orgNoticeRows } from './repo-notices.ts';

export type OrgNotice = z.infer<typeof OrgNoticeSchema>;

const DAY = 86_400_000;
/** An open outage stays until it is resolved. */
export const isDismissible = (n: { impact: string; resolved_at: number | null }): boolean =>
  !(n.impact === 'outage' && n.resolved_at === null);

/**
 * The notes an organization may read: platform-wide ones and those aimed at it, never withdrawn. `userId` is null for
 * a key, which has nothing dismissed. The view is built from the public allowlist, so no target or author is in it.
 */
export async function listOrgNotices(
  ctx: ServiceContext,
  orgId: string,
  userId: string | null,
): Promise<{ items: OrgNotice[] }> {
  const { notes, updates, dismissed } = await orgNoticeRows(
    ctx.env.DB,
    orgId,
    userId,
    ctx.clock.now() - PUBLIC_RESOLVED_DAYS * DAY,
  );
  const seen = new Map(dismissed.map((d) => [d.incident_id, d.update_id]));
  const views = toPublic(notes, updates);
  return {
    items: views.map((v, i) => {
      const n = notes[i];
      return {
        ...v,
        audience: n?.audience === 'all' ? ('platform' as const) : ('org' as const),
        dismissible: n ? isDismissible(n) : false,
        dismissed: v.updates[0] !== undefined && seen.get(v.id) === v.updates[0].id,
      };
    }),
  };
}
