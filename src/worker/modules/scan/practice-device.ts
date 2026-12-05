import type { PracticeChapterId } from '../../../shared/contracts/scan-practice.ts';
import type { PracticeKit } from '../../../shared/contracts/scan-practice-kit.ts';
import { batch } from '../../platform/db.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import type { ScanActor } from './actor.ts';
import { kitView, noKit, type PracticeActor, syncPracticeKit, testOnly } from './practice-kit.ts';
import { claimOwnPasses } from './practice-passes.ts';
import { archiveStaffStmt, kitByMirror, kitRow, staffExists } from './repo-practice.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';

/**
 * Retires a person's practice passes so the next claim starts a fresh generation: at a chapter start,
 * from the scanner or the console. SK4's `chapter_reset` calls this. Archive and audit commit together.
 */
export async function archivePracticePasses(
  ctx: ServiceContext,
  input: {
    orgId: string;
    staffId: string;
    /** Null: every kit of the org. */
    liveSessionId: string | null;
    chapter: PracticeChapterId | null;
    actor: { type: 'user' | 'scanner'; id: string };
  },
) {
  const db = ctx.env.DB;
  await batch(db, [
    archiveStaffStmt(db, input.orgId, input.staffId, input.liveSessionId, ctx.clock.now()),
    auditStmt(db, ctx, {
      orgId: input.orgId,
      actorType: input.actor.type,
      actorId: input.actor.id,
      action: 'scan.practice_reset',
      targetType: 'scan_staff',
      targetId: input.staffId,
      detail: { sessionId: input.liveSessionId, chapter: input.chapter },
    }),
  ]);
  ctx.log.info('scan.practice_reset', { orgId: input.orgId });
}

/** The console's reset of one person: retire, then sync, which also refills and claims. */
export async function resetPractice(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  staffId: string,
  actor: PracticeActor,
  chapter: PracticeChapterId | undefined,
): Promise<PracticeKit> {
  if (!(await kitRow(ctx.env.DB, live.org_id, live.id))) throw noKit();
  if (!(await staffExists(ctx.env.DB, live.org_id, staffId)))
    throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
  if (actor.authority.mode !== 'test' || actor.authority.orgId !== live.org_id) throw testOnly();
  await archivePracticePasses(ctx, {
    orgId: live.org_id,
    staffId,
    liveSessionId: live.id,
    chapter: chapter ?? null,
    actor: { type: 'user', id: actor.userId },
  });
  return syncPracticeKit(ctx, live, actor, staffId);
}

/** A paired scanner with a signed-in person, in Test, on a practice mirror. */
async function deviceKit(ctx: ServiceContext, actor: ScanActor) {
  if (!actor.staff || actor.principal !== 'scanner' || actor.apiKeyId || actor.terminal)
    throw new AppError('STAFF_NOT_BOUND', 403, 'Sign in to practise.');
  if (actor.mode !== 'test') throw testOnly();
  const sessionId = actor.scanningSession?.id;
  const kit = sessionId ? await kitByMirror(ctx.env.DB, actor.orgId, sessionId) : null;
  if (!kit) throw noKit();
  return { kit, staffId: actor.staff.id };
}

const extra = { unmirrored: [], dropped: false };

/**
 * Round start on the scanner: the signed-in person claims their own passes from the spares. The
 * scanner cannot sign passes; `refill` asks for a console sync when the spares ran out.
 */
export async function syncDeviceKit(ctx: ServiceContext, actor: ScanActor): Promise<PracticeKit> {
  const { kit, staffId } = await deviceKit(ctx, actor);
  if (kit.template_id)
    await claimOwnPasses(
      ctx,
      { orgId: kit.org_id, liveSessionId: kit.live_session_id, templateId: kit.template_id },
      staffId,
    );
  return kitView(ctx, kit, extra, staffId);
}

/** Chapter start on the scanner: the person's passes retire and fresh ones are claimed. */
export async function resetDeviceKit(
  ctx: ServiceContext,
  actor: ScanActor,
  chapter: PracticeChapterId,
): Promise<PracticeKit> {
  const { kit, staffId } = await deviceKit(ctx, actor);
  await archivePracticePasses(ctx, {
    orgId: kit.org_id,
    staffId,
    liveSessionId: kit.live_session_id,
    chapter,
    actor: actor.actor,
  });
  return syncDeviceKit(ctx, actor);
}
