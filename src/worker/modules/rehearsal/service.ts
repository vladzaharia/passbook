import { LESSON_META } from '../../../generated/tour-index.ts';
import type { OrgCapability } from '../../../shared/contracts/org-membership.ts';
import type {
  PracticeDiscard,
  PracticeFailCode,
  PracticeItem,
  PracticeKept,
  PracticeKit,
  PracticeList,
} from '../../../shared/contracts/rehearsal.ts';
import { writeEvent } from '../../platform/analytics.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { actorOf } from '../../platform/context.ts';
import { AppError, ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { builderOf, defaultRegistry, kindOf, type PracticeRegistry } from './registry.ts';
import {
  deletePractice,
  deletePracticeOfLesson,
  insertPractice,
  lessonStartedAt,
  type PracticeRow,
  practiceOf,
  practiceOfEntity,
  practiceOfPiece,
} from './repo.ts';
import type { PracticeScope } from './types.ts';

const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');

/** Who is practising where: the lesson's own needs are proved before anything is read or made. */
async function gate(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
  lessonId: string,
): Promise<PracticeScope> {
  // The route has already proved a signed-in person; Practice is Test mode only.
  if (auth.mode !== 'test')
    throw new ConflictError('Practice works in Test mode. Switch to Test.', 'PRACTICE_TEST_ONLY');
  const meta = LESSON_META.find((l) => l.id === lessonId);
  if (!meta) throw notFound();
  const caps = new Set<string>(['org:read', ...meta.needs.caps]);
  for (const cap of caps) await tenantAuthorityOf(ctx, auth, orgId, cap as OrgCapability);
  return { ctx, auth, orgId };
}

/** The mode and org checks of the routes that name no lesson (list all, discard all). */
async function gateOrg(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
): Promise<PracticeScope> {
  if (auth.mode !== 'test')
    throw new ConflictError('Practice works in Test mode. Switch to Test.', 'PRACTICE_TEST_ONLY');
  await tenantAuthorityOf(ctx, auth, orgId, 'org:read');
  return { ctx, auth, orgId };
}

async function toItem(registry: PracticeRegistry, row: PracticeRow): Promise<PracticeItem> {
  const kind = await kindOf(registry, row.entityKind);
  return {
    kind: row.entityKind,
    id: row.entityId,
    label: kind?.label ?? row.entityKind,
    lessonId: row.lessonId,
    piece: row.piece,
  };
}

export async function listPractice(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
  lessonId: string | undefined,
  registry: PracticeRegistry = defaultRegistry,
): Promise<PracticeList> {
  const scope = lessonId ? await gate(ctx, auth, orgId, lessonId) : await gateOrg(ctx, auth, orgId);
  const rows = await practiceOf(ctx.env.DB, scope.orgId, auth.userId, lessonId);
  return { items: await Promise.all(rows.map((r) => toItem(registry, r))) };
}

/**
 * Makes each missing kit piece once per person and org. A piece whose entity is gone is made again;
 * one that still exists is returned as it is, so a reload or a second tab never makes a second.
 */
const WINNER_TRIES = 8;
const WINNER_WAIT_MS = 100;
async function winnerOf(ctx: ServiceContext, orgId: string, userId: string, piece: string) {
  for (let i = 0; i < WINNER_TRIES; i++) {
    const row = await practiceOfPiece(ctx.env.DB, orgId, userId, piece);
    if (row) return row;
    await new Promise((r) => setTimeout(r, WINNER_WAIT_MS));
  }
  return null;
}

export async function makeKit(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
  lessonId: string,
  pieces: readonly string[],
  registry: PracticeRegistry = defaultRegistry,
): Promise<PracticeKit> {
  const scope = await gate(ctx, auth, orgId, lessonId);
  const made: PracticeKit['pieces'] = {};
  let limited = false;
  for (const piece of new Set(pieces)) {
    const builder = await builderOf(registry, piece);
    if (!builder)
      throw new ValidationError('Unknown practice piece.', [], 'PRACTICE_PIECE_UNKNOWN');
    const have = await practiceOfPiece(ctx.env.DB, orgId, auth.userId, piece);
    if (have && (await stillThere(scope, registry, have))) {
      made[piece] = { kind: have.entityKind, id: have.entityId };
      continue;
    }
    if (builder.shared) {
      const entity = await builder.build(scope, piece);
      made[piece] = { kind: entity.kind, id: entity.id };
      continue;
    }
    // Only a call that builds something counts: a reload that finds every piece costs nothing.
    if (!limited) {
      await enforceRateLimit(ctx.env, 'RL_PRACTICE_KIT', `practice-kit:${orgId}:${auth.userId}`);
      limited = true;
    }
    if (have) await deletePractice(ctx.env.DB, orgId, have.entityKind, have.entityId);
    let entity: Awaited<ReturnType<typeof builder.build>>;
    try {
      entity = await builder.build(scope, piece);
    } catch (error) {
      // A concurrent build of this learner's piece took the name first: its registry row is the answer,
      // written a moment after its entity (the wait is bounded; a lone conflict still throws).
      const winner =
        error instanceof ConflictError ? await winnerOf(ctx, orgId, auth.userId, piece) : null;
      if (!winner) throw error;
      made[piece] = { kind: winner.entityKind, id: winner.entityId };
      continue;
    }
    const row: PracticeRow = {
      orgId,
      userId: auth.userId,
      lessonId,
      piece,
      entityKind: entity.kind,
      entityId: entity.id,
      createdAt: ctx.clock.now(),
    };
    if (await insertPractice(ctx.env.DB, row)) {
      await audit(ctx, auth, orgId, 'practice.kit_created', row);
      made[piece] = { kind: entity.kind, id: entity.id };
      continue;
    }
    // Another request made this piece first: keep its entity, discard ours.
    const winner = await practiceOfPiece(ctx.env.DB, orgId, auth.userId, piece);
    const kind = await kindOf(registry, entity.kind);
    await kind?.discard(scope, entity.id);
    if (!winner) throw notFound();
    made[piece] = { kind: winner.entityKind, id: winner.entityId };
  }
  writeEvent(
    ctx.env,
    { event: 'lesson.kit', outcome: lessonId, value: pieces.length, mode: 'test', orgId },
    ctx.log,
  );
  return { pieces: made };
}

async function stillThere(
  scope: PracticeScope,
  registry: PracticeRegistry,
  row: PracticeRow,
): Promise<boolean> {
  const kind = await kindOf(registry, row.entityKind);
  if (!kind) return false;
  try {
    await kind.verify(scope, row.entityId);
    return true;
  } catch (e) {
    if (e instanceof NotFoundError) return false;
    throw e;
  }
}

/**
 * Marks something the person made during the lesson, so Discard can find it. Only entities made after the
 * lesson started count, so an earlier pass of theirs is never offered for deletion.
 */
export async function markPractice(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
  input: { lessonId: string; kind: string; id: string },
  registry: PracticeRegistry = defaultRegistry,
): Promise<PracticeItem> {
  const scope = await gate(ctx, auth, orgId, input.lessonId);
  const kind = await kindOf(registry, input.kind);
  if (!kind) throw notFound();
  const started = await lessonStartedAt(ctx.env.DB, auth.userId, input.lessonId);
  if (!started) throw notFound();
  const startedAt = started.startedAt;
  if (startedAt === null)
    throw new ConflictError('Restart the lesson to practise in it.', 'PRACTICE_LESSON_NOT_STAMPED');
  // However a kind words its own miss, the caller sees one code.
  const entity = await kind.verify(scope, input.id).catch((e: unknown) => {
    throw e instanceof NotFoundError ? notFound() : e;
  });
  // Only what this person made counts; a colleague's item is not found.
  if (entity.createdBy !== auth.userId) throw notFound();
  if (entity.createdAt < startedAt)
    throw new ConflictError(
      'That was made before the lesson started, so it is not practice.',
      'PRACTICE_TOO_OLD',
    );
  const row: PracticeRow = {
    orgId,
    userId: auth.userId,
    lessonId: input.lessonId,
    piece: null,
    entityKind: input.kind,
    entityId: input.id,
    createdAt: ctx.clock.now(),
  };
  if (await insertPractice(ctx.env.DB, row)) {
    await audit(ctx, auth, orgId, 'practice.marked', row);
    return toItem(registry, row);
  }
  // Marking again is a no-op for my own row; someone else's is not mine to see.
  const mine = await practiceOfEntity(ctx.env.DB, orgId, input.kind, input.id);
  if (!mine || mine.userId !== auth.userId || mine.lessonId !== input.lessonId) throw notFound();
  return toItem(registry, mine);
}

/** Keeps what the lesson made: forgets the rows, leaves every entity as it is. */
export async function keepPractice(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
  lessonId: string,
): Promise<PracticeKept> {
  await gate(ctx, auth, orgId, lessonId);
  const kept = await deletePracticeOfLesson(ctx.env.DB, orgId, auth.userId, lessonId);
  await recordAudit(ctx, {
    orgId,
    actorType: actorOf(auth).type,
    actorId: auth.userId,
    action: 'practice.kept',
    targetType: 'lesson',
    targetId: lessonId,
    detail: { count: kept },
  });
  return { kept };
}

/**
 * Discards my practice entities, newest first, through each owner's service. One that is already gone counts as
 * discarded; one that fails keeps its row and is reported, so a retry finishes it.
 */
export async function discardPractice(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
  lessonId: string | undefined,
  registry: PracticeRegistry = defaultRegistry,
): Promise<PracticeDiscard> {
  const scope = lessonId ? await gate(ctx, auth, orgId, lessonId) : await gateOrg(ctx, auth, orgId);
  const rows = await practiceOf(ctx.env.DB, orgId, auth.userId, lessonId);
  const failed: PracticeDiscard['failed'] = [];
  let discarded = 0;
  for (const row of rows) {
    const code = await discardOne(scope, registry, row);
    if (code === null) {
      await deletePractice(ctx.env.DB, orgId, row.entityKind, row.entityId);
      discarded += 1;
    } else {
      failed.push({ kind: row.entityKind, id: row.entityId, reason: code });
    }
  }
  if (discarded > 0 || rows.length === 0) {
    await recordAudit(ctx, {
      orgId,
      actorType: actorOf(auth).type,
      actorId: auth.userId,
      action: 'practice.discarded',
      targetType: lessonId ? 'lesson' : 'org',
      targetId: lessonId ?? orgId,
      detail: { discarded, failed: failed.length },
    });
    writeEvent(
      ctx.env,
      {
        event: 'lesson.discarded',
        outcome: lessonId ?? 'all',
        value: discarded,
        mode: 'test',
        orgId,
      },
      ctx.log,
    );
  }
  return { discarded, failed };
}

/** Null when the entity is gone (discarded now or before); otherwise the stable code of why not. */
async function discardOne(
  scope: PracticeScope,
  registry: PracticeRegistry,
  row: PracticeRow,
): Promise<PracticeFailCode | null> {
  const kind = await kindOf(registry, row.entityKind);
  if (!kind) return 'FAILED';
  try {
    await kind.discard(scope, row.entityId);
    return null;
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    if (e instanceof AppError) {
      scope.ctx.log.warn('practice.discard_failed', { orgId: scope.orgId, code: e.code });
      if (e.code === 'PRACTICE_LIVE') return 'LIVE';
      return e.status === 409 ? 'IN_USE' : 'FAILED';
    }
    scope.ctx.log.error('practice.discard_failed', {
      orgId: scope.orgId,
      code: 'PRACTICE_DISCARD',
    });
    return 'FAILED';
  }
}

async function audit(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
  action: string,
  row: PracticeRow,
): Promise<void> {
  await recordAudit(ctx, {
    orgId,
    actorType: actorOf(auth).type,
    actorId: auth.userId,
    action,
    targetType: row.entityKind,
    targetId: row.entityId,
    detail: { lessonId: row.lessonId, piece: row.piece },
  });
}
