import {
  PRACTICE_ROUND_IDS,
  type PracticeChapterId,
  type PracticeProgress,
  type PracticeProgressUpdate,
  type PracticeRound,
} from '../../../shared/contracts/scan-practice.ts';
import type {
  TrainingDetail,
  TrainingFilter,
  TrainingStaffRow,
} from '../../../shared/contracts/scan-training-progress.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { scopeSessionId } from './actor.ts';
import type { ScanActor } from './guard.ts';
import { archivePracticePasses } from './practice-device.ts';
import { kitByMirror } from './repo-practice.ts';
import { decodeStaffCursor, encodeStaffCursor, STAFF_PAGE_LIMIT } from './repo-staff-page.ts';
import {
  getProgress,
  listProgress,
  listProgressFor,
  listSignOffs,
  resetProgressStatement,
  type SignOffRow,
  saveProgress,
  signOffStatements,
  type TrainingStaffRaw,
  trainingStaffPage,
  undoSignOffStatement,
} from './repo-training.ts';
import { applyUpdate, emptyProgress, neededRounds, stepBelongsTo } from './training-progress.ts';

type StaffAuthority = Extract<TenantPassWrite, { kind: 'session' }>;

/** The signed-in person on this device writes their own progress; no key, admin or terminal does. */
export async function recordProgress(
  ctx: ServiceContext,
  actor: ScanActor,
  update: PracticeProgressUpdate,
): Promise<PracticeProgress> {
  const staff = actor.staff;
  if (!staff || actor.principal !== 'scanner' || actor.apiKeyId || actor.terminal)
    throw new AppError('STAFF_NOT_BOUND', 403, 'Sign in to practise.');
  if ('step' in update && !stepBelongsTo(update.round, update.step))
    throw new AppError('PRACTICE_STEP_NOT_IN_ROUND', 400, 'That step is not part of this round.');
  // Read, apply, then write only if nobody wrote in between; once more on a clash, then give up.
  for (let attempt = 0; attempt < 2; attempt++) {
    const now = ctx.clock.now();
    const stored = await getProgress(ctx.env.DB, actor.orgId, staff.id, update.round);
    const prev = stored?.progress ?? emptyProgress(staff.id, update.round, now);
    const next = applyUpdate(prev, update, now);
    if (await saveProgress(ctx.env.DB, actor.orgId, next, stored?.version ?? null)) {
      if (update.kind === 'chapter_reset')
        await retirePassesAtReset(ctx, actor, staff.id, update.chapter);
      return next;
    }
  }
  throw new AppError('TRAINING_PROGRESS_CONFLICT', 409, 'Practice progress changed. Try again.');
}

/** A chapter reset starts the next practice passes: the person's current ones in this kit are retired. */
async function retirePassesAtReset(
  ctx: ServiceContext,
  actor: ScanActor,
  staffId: string,
  chapter: PracticeChapterId,
) {
  const sessionId = scopeSessionId(actor);
  const kit = sessionId ? await kitByMirror(ctx.env.DB, actor.orgId, sessionId) : null;
  // Only the kit this device practises in: no mirror, no passes to retire.
  if (!kit) return;
  await archivePracticePasses(ctx, {
    orgId: actor.orgId,
    staffId,
    liveSessionId: kit.live_session_id,
    chapter,
    actor: { type: 'scanner', id: actor.scanner?.id ?? staffId },
  });
}

export async function ownProgress(ctx: ServiceContext, actor: ScanActor, round?: PracticeRound) {
  if (!actor.staff || actor.principal !== 'scanner' || actor.apiKeyId || actor.terminal)
    throw new AppError('STAFF_NOT_BOUND', 403, 'Sign in to practise.');
  const items = await listProgress(ctx.env.DB, actor.orgId, actor.staff.id);
  return { items: round ? items.filter((p) => p.round === round) : items };
}

function rowFor(
  staff: TrainingStaffRaw,
  progress: readonly PracticeProgress[],
  signOffs: readonly SignOffRow[],
): TrainingStaffRow {
  const needed = neededRounds(staff.role);
  const rounds = PRACTICE_ROUND_IDS.flatMap((round) => {
    const p = progress.find((x) => x.staffId === staff.id && x.round === round);
    const s = signOffs.find((x) => x.staffId === staff.id && x.round === round);
    const isNeeded = needed.includes(round);
    if (!isNeeded && !p && !s) return [];
    return [
      {
        round,
        needed: isNeeded,
        state: p?.state ?? ('not_started' as const),
        practisedAt: p?.practisedAt ?? null,
        signedOff: s ? { by: s.signedOffBy, byName: s.byName, at: s.signedOffAt } : null,
      },
    ];
  });
  return {
    staffId: staff.id,
    name: staff.name,
    role: staff.role,
    disabledAt: staff.disabled_at,
    rounds,
  };
}

export async function listTraining(
  ctx: ServiceContext,
  orgId: string,
  query: {
    q?: string | undefined;
    limit?: number | undefined;
    cursor?: string | undefined;
    filter?: TrainingFilter | undefined;
  },
) {
  const limit = query.limit ?? STAFF_PAGE_LIMIT;
  const found = await trainingStaffPage(ctx.env.DB, orgId, {
    q: query.q,
    limit,
    filter: query.filter,
    cursor: decodeStaffCursor(query.cursor),
  });
  const hasMore = found.length > limit;
  const page = found.slice(0, limit);
  const ids = page.map((s) => s.id);
  const [progress, signOffs] = await Promise.all([
    listProgressFor(ctx.env.DB, orgId, ids),
    listSignOffs(ctx.env.DB, orgId, ids),
  ]);
  const last = page[page.length - 1];
  return {
    items: page.map((s) => rowFor(s, progress, signOffs)),
    ...(hasMore && last
      ? {
          hasMore: true as const,
          nextCursor: encodeStaffCursor({
            disabledAt: last.disabled_at,
            name: last.name,
            id: last.id,
          }),
        }
      : {}),
  };
}

export async function trainingDetail(
  ctx: ServiceContext,
  orgId: string,
  staff: TrainingStaffRaw,
): Promise<TrainingDetail> {
  const [progress, signOffs] = await Promise.all([
    listProgress(ctx.env.DB, orgId, staff.id),
    listSignOffs(ctx.env.DB, orgId, [staff.id]),
  ]);
  return {
    ...rowFor(staff, progress, signOffs),
    progress,
    signOffs: signOffs.map(({ byName: _name, ...s }) => s),
  };
}

export type TrainingAction = 'signoff' | 'signoff_undo' | 'reset';
const ACTIONS: Record<TrainingAction, string> = {
  signoff: 'scan_staff.training_signoff',
  signoff_undo: 'scan_staff.training_signoff_undo',
  reset: 'scan_staff.training_reset',
};

/** Sign off, undo a sign-off or reset practice on rounds, with the audit row in the same batch. */
export async function changeTraining(
  ctx: ServiceContext,
  authority: StaffAuthority,
  staff: TrainingStaffRaw & { orgId: string },
  action: TrainingAction,
  rounds: readonly PracticeRound[],
): Promise<TrainingDetail> {
  const db = ctx.env.DB;
  const unique = [...new Set(rounds)];
  const writes =
    action === 'signoff'
      ? signOffStatements(db, staff.orgId, staff.id, unique, authority.userId, ctx.clock.now())
      : [
          action === 'signoff_undo'
            ? undoSignOffStatement(db, staff.orgId, staff.id, unique)
            : resetProgressStatement(db, staff.orgId, staff.id, unique),
        ];
  await db.batch([
    ...writes,
    auditStmt(db, ctx, {
      orgId: staff.orgId,
      actorType: 'user',
      actorId: authority.userId,
      action: ACTIONS[action],
      targetType: 'scan_staff',
      targetId: staff.id,
      detail: { rounds: unique },
    }),
  ]);
  if (action === 'reset')
    await archivePracticePasses(ctx, {
      orgId: staff.orgId,
      staffId: staff.id,
      liveSessionId: null,
      chapter: null,
      actor: { type: 'user', id: authority.userId },
    });
  return trainingDetail(ctx, staff.orgId, staff);
}
