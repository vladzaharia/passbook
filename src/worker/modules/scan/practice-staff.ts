import { jobGrant } from '../../platform/authority.ts';
import { lt } from '../../platform/authority-expr.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { adminActorOf, adminGrant, audited } from './repo-admin-grant.ts';
import { idlePracticeStaff, practiceOwnerOf } from './repo-practice-staff.ts';
import type { StaffAuthority } from './staff-admin.ts';
import { STAFF_CODES } from './staff-statements.ts';
import { staffUsableIn } from './staff-usable.ts';

export const PRACTICE_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
const SWEEP_BATCH = 200;

/** Practice staff are made and changed in Test only; anything else, Live included, is refused. */
export const practiceTestOnly = () =>
  new ForbiddenError('Practice staff work in Test only.', 'STAFF_PRACTICE_TEST_ONLY');

/**
 * Whether the row is a practice row the caller may act on. Another learner's row reads as missing;
 * the owner's row is refused outside Test.
 */
export async function practiceGate(
  ctx: ServiceContext,
  authority: StaffAuthority,
  orgId: string,
  id: string,
): Promise<boolean> {
  const owner = await practiceOwnerOf(ctx.env.DB, orgId, id);
  if (!owner) return false;
  if (owner.created_by === null || owner.created_by !== authority.userId)
    throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
  if (staffUsableIn(authority.mode) !== 'test') throw practiceTestOnly();
  return true;
}

/**
 * Deletes the learner's own practice row with its sessions, badge links and PIN rows (they follow it by
 * foreign key). A row that is not the caller's practice row is not found.
 */
export async function discardPracticeStaff(
  ctx: ServiceContext,
  authority: StaffAuthority,
  orgId: string,
  id: string,
): Promise<void> {
  if (!(await practiceGate(ctx, authority, orgId, id)))
    throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
  const g = adminGrant(
    ctx,
    'org.scan.staff.practice_discard',
    authority.userId,
    authority,
    orgId,
    [],
    STAFF_CODES,
    id,
  );
  g.delete('scan_staff', { where: { id, practice: 1, created_by: authority.userId } });
  g.add(
    audited(g, ctx, {
      orgId,
      ...adminActorOf(authority, authority.userId),
      action: 'scan_staff.practice_discard',
      targetType: 'scan_staff',
      targetId: id,
      detail: { practice: true },
    }),
  );
  await g.commit();
}

/** Minute cron: deletes practice staff idle for 7 days (no edit, no scan). A refused row is left for the next tick. */
export async function sweepPracticeStaff(ctx: ServiceContext): Promise<void> {
  const cutoff = ctx.clock.now() - PRACTICE_IDLE_MS;
  for (const row of await idlePracticeStaff(ctx.env.DB, cutoff, SWEEP_BATCH)) {
    const g = jobGrant(ctx, {
      purpose: 'org.job.scan.practice_retention',
      job: 'scan.practice_retention',
      orgId: row.org_id,
      tables: ['scan_staff'],
      target: row.id,
    });
    g.delete('scan_staff', {
      where: { id: row.id, practice: 1, updated_at: lt(cutoff) },
    });
    g.add(
      audited(g, ctx, {
        orgId: row.org_id,
        actorType: 'system',
        action: 'scan_staff.practice_discard',
        targetType: 'scan_staff',
        targetId: row.id,
        detail: { practice: true, idle: true },
      }),
    );
    try {
      await g.commit();
    } catch (error) {
      ctx.log.warn('scan.practice_retention_skipped', {
        orgId: row.org_id,
        code: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
}
