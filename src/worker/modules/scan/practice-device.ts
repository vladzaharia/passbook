import type { PracticeChapterId } from '../../../shared/contracts/scan-practice.ts';
import type { PracticeKit } from '../../../shared/contracts/scan-practice-kit.ts';
import { batch } from '../../platform/db.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt, auditStmtWhere } from '../audit/repo.ts';
import type { ScanActor } from './actor.ts';
import {
  kitExtras,
  kitView,
  noKit,
  type PracticeActor,
  syncPracticeKit,
  testOnly,
} from './practice-kit.ts';
import { claimOwnPasses, swapOwnPasses } from './practice-passes.ts';
import {
  archiveForms,
  archiveStaffStmt,
  currentPasses,
  kitByMirror,
  kitRow,
  type PracticeKitRow,
  staffExists,
} from './repo-practice.ts';
import { retiredAt } from './repo-practice-claims.ts';
import { type ScanningSessionRow, scanningSessionRow } from './repo-scanning-sessions.ts';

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

/**
 * Retires one person's passes in a kit, audits it and claims the next generation, in one transaction.
 * With a spare missing the current passes stay; true then, so the view asks for a console sync.
 */
async function resetOwn(
  ctx: ServiceContext,
  kit: PracticeKitRow,
  staffId: string,
  chapter: PracticeChapterId | null,
  actor: { type: 'user' | 'scanner'; id: string },
) {
  if (!kit.template_id) return false;
  const place = {
    orgId: kit.org_id,
    liveSessionId: kit.live_session_id,
    templateId: kit.template_id,
  };
  const db = ctx.env.DB;
  const hadOwn = (
    await currentPasses(db, kit.org_id, kit.live_session_id, kit.template_id, staffId)
  ).some((p) => p.staff_id === staffId);
  const now = ctx.clock.now();
  const audit = auditStmtWhere(
    db,
    ctx,
    {
      orgId: kit.org_id,
      actorType: actor.type,
      actorId: actor.id,
      action: 'scan.practice_reset',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { sessionId: kit.live_session_id, chapter },
    },
    ...retiredAt({ ...place, staffId }, now),
  );
  if (await swapOwnPasses(ctx, place, staffId, now, [audit])) {
    ctx.log.info('scan.practice_reset', { orgId: kit.org_id });
    return false;
  }
  if (hadOwn)
    ctx.log.info('scan.practice_reset_held', { orgId: kit.org_id, code: 'PRACTICE_REFILL' });
  return hadOwn;
}

/** The console's reset of one person: a sync tops up the spares, then the person's passes swap. */
export async function resetPractice(
  ctx: ServiceContext,
  live: ScanningSessionRow,
  staffId: string,
  actor: PracticeActor,
  chapter: PracticeChapterId | undefined,
): Promise<PracticeKit> {
  const db = ctx.env.DB;
  if (!(await kitRow(db, live.org_id, live.id))) throw noKit();
  if (!(await staffExists(db, live.org_id, staffId)))
    throw new NotFoundError('Staff member not found.', 'SCAN_STAFF_NOT_FOUND');
  if (actor.authority.mode !== 'test' || actor.authority.orgId !== live.org_id) throw testOnly();
  await archiveForms(db, live.org_id, live.id, ctx.clock.now());
  const synced = await syncPracticeKit(ctx, live, actor, null);
  const kit = await kitRow(db, live.org_id, live.id);
  if (!kit) throw noKit();
  const held = await resetOwn(ctx, kit, staffId, chapter ?? null, {
    type: 'user',
    id: actor.userId,
  });
  if (!held) await syncOwn(ctx, kit, staffId);
  return kitView(
    ctx,
    kit,
    { unmirrored: synced.unmirroredTemplateIds, dropped: synced.droppedEvents, held },
    staffId,
  );
}

/** A paired scanner with a signed-in person, in Test, on a practice mirror that has not ended. */
async function deviceKit(ctx: ServiceContext, actor: ScanActor) {
  if (!actor.staff || actor.principal !== 'scanner' || actor.apiKeyId || actor.terminal)
    throw new AppError('STAFF_NOT_BOUND', 403, 'Sign in to practise.');
  if (actor.mode !== 'test') throw testOnly();
  const session = actor.scanningSession;
  const db = ctx.env.DB;
  const kit =
    session && session.status !== 'ended' ? await kitByMirror(db, actor.orgId, session.id) : null;
  const live = kit ? await scanningSessionRow(db, actor.orgId, kit.live_session_id) : null;
  if (!kit || !live || live.deleted_at !== null) throw noKit();
  return { kit, live, staffId: actor.staff.id };
}

/** Claims the person's missing passes from the spares (a first round, or after a refill). */
async function syncOwn(ctx: ServiceContext, kit: PracticeKitRow, staffId: string) {
  if (kit.template_id)
    await claimOwnPasses(
      ctx,
      { orgId: kit.org_id, liveSessionId: kit.live_session_id, templateId: kit.template_id },
      staffId,
    );
}

/**
 * Round start on the scanner: the signed-in person claims their own passes from the spares. The
 * scanner cannot sign passes; `refill` asks for a console sync when the spares ran out.
 */
export async function syncDeviceKit(ctx: ServiceContext, actor: ScanActor): Promise<PracticeKit> {
  const { kit, live, staffId } = await deviceKit(ctx, actor);
  await syncOwn(ctx, kit, staffId);
  return kitView(ctx, kit, await kitExtras(ctx, live), staffId);
}

/**
 * Chapter start on the scanner: the person's passes retire and fresh ones are claimed, together. With
 * no spare left the current passes stay and `refill` is true.
 */
export async function resetDeviceKit(
  ctx: ServiceContext,
  actor: ScanActor,
  chapter: PracticeChapterId,
): Promise<PracticeKit> {
  const { kit, live, staffId } = await deviceKit(ctx, actor);
  const held = await resetOwn(ctx, kit, staffId, chapter, actor.actor);
  if (!held) await syncOwn(ctx, kit, staffId);
  return kitView(ctx, kit, { ...(await kitExtras(ctx, live)), held }, staffId);
}
