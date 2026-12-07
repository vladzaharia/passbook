import type { PracticeDiscard, PracticeFailCode } from '../../../shared/contracts/rehearsal.ts';
import { writeEvent } from '../../platform/analytics.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { actorOf } from '../../platform/context.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { KIT_TEMPLATE_PIECE } from './kit-support.ts';
import { defaultRegistry, kindOf, type PracticeRegistry } from './registry.ts';
import { deletePractice, type PracticeRow, practiceOf } from './repo.ts';
import { kitMessagesOf } from './repo-observed.ts';
import { gate, gateOrg } from './service.ts';
import type { PracticeScope } from './types.ts';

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
  // A message the lesson never marked (the mark failed) must not keep sending. Runs before the kit template goes,
  // on every path that discards it.
  if (
    !lessonId ||
    lessonId === 'send-messages' ||
    rows.some((r) => r.piece === KIT_TEMPLATE_PIECE)
  ) {
    const found = await kitMessagesOf(ctx.env.DB, orgId, auth.userId);
    const swept = [
      ...found.broadcasts.map((id) => ({ kind: 'broadcast', id })),
      ...found.rules.map((id) => ({ kind: 'message-rule', id })),
    ];
    for (const { kind, id } of swept) {
      const code = await discardOne(scope, registry, {
        entityKind: kind,
        entityId: id,
      } as PracticeRow);
      if (code !== null) failed.push({ kind, id, reason: code });
    }
  }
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
