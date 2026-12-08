import { NotFoundError } from '../../../platform/errors.ts';
import { tenantAuthorityOf } from '../../passes/http.ts';
import { findPracticeManager } from '../../scan/practice-manager.ts';
import { ensurePracticeManagerRow } from '../../scan/practice-manager-make.ts';
import { ownPracticeStaffId } from '../../scan/repo-practice-staff.ts';
import { practiceKind } from '../kinds/scan-staff.ts';
import { requireTest } from '../kit-support.ts';
import { deletePractice, lessonStartedAt } from '../repo.ts';
import type { KitBuilder } from '../types.ts';

/**
 * Sam Practice is the org's one `practice = 1` manager row, shared by everyone and kept out of seats
 * and Live lists, so it is never registered or discarded. The lesson adds Dana Practice by hand.
 * `staff:fresh` runs when the Add staff chapter starts and is destructive: it discards only the caller's
 * own practice row (matched on org and creator, Test only) left by an earlier run, so a replay adds it as
 * new. A run in progress (a resume) keeps what it made: the row goes only when it predates this run's
 * `started_at`, or when no run is in progress and a new one is starting. Sam is never touched.
 */
export const kitBuilder: KitBuilder = {
  shared: true,
  destructive: true,
  async build(scope, piece) {
    requireTest(scope);
    const { ctx, auth, orgId } = scope;
    const setupAuthority = await tenantAuthorityOf(ctx, auth, orgId, 'scanning:manage');
    if (piece === 'staff:sam') {
      const authority = await tenantAuthorityOf(ctx, auth, orgId, 'passes:operate');
      await ensurePracticeManagerRow(
        ctx,
        { userId: auth.userId, authority, setupAuthority },
        orgId,
      );
      const sam = await findPracticeManager(ctx, orgId);
      return { kind: 'scan-staff', id: sam.id };
    }
    if (piece === 'staff:fresh') {
      const own = await ownPracticeStaffId(ctx.env.DB, orgId, auth.userId);
      if (!own) return { kind: 'scan-staff', id: 'none' };
      const run = scope.lessonId
        ? await lessonStartedAt(ctx.env.DB, auth.userId, scope.lessonId)
        : null;
      // No stamp on a run in progress: its start is unknown, so what it made stays.
      const earlier = run
        ? run.startedAt !== null && own.created_at < run.startedAt
        : !!scope.lessonId;
      if (!earlier) return { kind: 'scan-staff', id: own.id };
      await practiceKind.discard(scope, own.id);
      await deletePractice(ctx.env.DB, orgId, 'scan-staff', own.id);
      return { kind: 'scan-staff', id: 'none' };
    }
    throw new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');
  },
};
