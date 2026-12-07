import { ConflictError, NotFoundError } from '../../../platform/errors.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { findPracticeManager } from '../../scan/practice-manager.ts';
import { discardPracticeStaff } from '../../scan/practice-staff.ts';
import { practiceOwnerOf } from '../../scan/repo-practice-staff.ts';
import { staffTarget, updateStaff } from '../../scan/staff-admin.ts';
import { staffCreator, staffInLive } from '../repo-kit.ts';
import type { PracticeKind, PracticeScope } from '../types.ts';

const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');

const live = () => new ConflictError('That staff member is in Live use.', 'PRACTICE_LIVE');

async function isSam({ ctx, orgId }: PracticeScope, id: string) {
  try {
    return (await findPracticeManager(ctx, orgId)).id === id;
  } catch (e) {
    if (e instanceof NotFoundError) return false;
    throw e;
  }
}

/**
 * Sam Practice is shared by the whole org and holds no seat, so discard leaves it. A row the learner
 * added is deleted whole when it is a practice row, else disabled, which frees the seat and keeps the history.
 */
export const practiceKind: PracticeKind = {
  label: 'Practice staff',
  async verify(scope, id) {
    const { ctx, auth, orgId } = scope;
    await tenantAuthorityOf(ctx, auth, orgId, 'scanning:read');
    const made = await staffCreator(ctx.env.DB, orgId, id);
    if (!made) throw notFound();
    if (await staffInLive(ctx.env.DB, orgId, id)) throw live();
    // Sam has no human creator; the caller already holds the grant to run the kit that makes it.
    if (await isSam(scope, id)) return { createdAt: made.createdAt, createdBy: auth.userId };
    return made;
  },
  async discard(scope, id) {
    const { ctx, auth, orgId } = scope;
    const authority = await tenantAuthorityOf(ctx, auth, orgId, 'scanning:manage');
    if (authority.kind !== 'session') throw notFound();
    if (await staffInLive(ctx.env.DB, orgId, id)) throw live();
    if (await isSam(scope, id)) return;
    const row = await staffTarget(ctx, orgId, id, auth.userId);
    if (!row) throw notFound();
    // The learner's own practice row goes whole, with its sessions, links and PIN rows.
    if (await practiceOwnerOf(ctx.env.DB, orgId, id)) {
      await discardPracticeStaff(ctx, authority, orgId, id);
      return;
    }
    if (row.disabledAt !== null) return;
    await updateStaff(ctx, auth, authority, row, 'test', { disabled: true });
  },
};
