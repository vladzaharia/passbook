import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { isDismissible } from './notices.ts';
import { dismissStmt, noticeState } from './repo-notices.ts';

/**
 * Closes a note's banner for one person at one update. The write is conditional on the note being visible to the
 * org, not an open outage, and `updateId` being its latest; when it writes nothing the state says why. Not audited:
 * a display preference.
 */
export async function dismissNotice(
  ctx: ServiceContext,
  o: { orgId: string; userId: string; noticeId: string; updateId: string },
): Promise<void> {
  const db = ctx.env.DB;
  const done = await dismissStmt(db, { ...o, at: ctx.clock.now() }).run();
  if (done.meta.changes > 0) return;
  const state = await noticeState(db, o.orgId, o.noticeId);
  if (!state) throw new NotFoundError('Notice not found.', 'NOTICE_NOT_FOUND');
  if (!isDismissible(state))
    throw new ConflictError('An open outage cannot be dismissed.', 'NOTICE_NOT_DISMISSABLE');
  throw new ConflictError('The notice has a newer update.', 'NOTICE_CHANGED');
}
