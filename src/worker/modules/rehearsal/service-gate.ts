import { LESSON_META } from '../../../generated/tour-index.ts';
import { blockedNow } from '../../../shared/blocked-markers.ts';
import type { OrgCapability } from '../../../shared/contracts/org-membership.ts';
import type { PracticeItem } from '../../../shared/contracts/rehearsal.ts';
import type { LessonMeta } from '../../../shared/tours/lesson-types.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { actorOf } from '../../platform/context.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { kindOf, type PracticeRegistry } from './registry.ts';
import type { PracticeRow } from './repo.ts';
import type { PracticeScope } from './types.ts';

export const notFound = () => new NotFoundError('Practice item not found.', 'PRACTICE_NOT_FOUND');

/** Who is practising where: the lesson's own needs are proved before anything is read or made. */
export async function gate(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
  lessonId: string,
): Promise<PracticeScope> {
  // The route has already proved a signed-in person; Practice is Test mode only.
  if (auth.mode !== 'test')
    throw new ConflictError('Practice works in Test mode. Switch to Test.', 'PRACTICE_TEST_ONLY');
  const meta = (LESSON_META as readonly LessonMeta[]).find((l) => l.id === lessonId);
  if (!meta || blockedNow(meta.blockedUntil)) throw notFound();
  const caps = new Set<string>(['org:read', ...meta.needs.caps]);
  for (const cap of caps) await tenantAuthorityOf(ctx, auth, orgId, cap as OrgCapability);
  return { ctx, auth, orgId, lessonId };
}

/** The mode and org checks of the routes that name no lesson (list all, discard all). */
export async function gateOrg(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
): Promise<PracticeScope> {
  if (auth.mode !== 'test')
    throw new ConflictError('Practice works in Test mode. Switch to Test.', 'PRACTICE_TEST_ONLY');
  await tenantAuthorityOf(ctx, auth, orgId, 'org:read');
  return { ctx, auth, orgId };
}

export async function toItem(registry: PracticeRegistry, row: PracticeRow): Promise<PracticeItem> {
  const kind = await kindOf(registry, row.entityKind);
  return {
    kind: row.entityKind,
    id: row.entityId,
    label: kind?.label ?? row.entityKind,
    lessonId: row.lessonId,
    piece: row.piece,
  };
}

export async function audit(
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
