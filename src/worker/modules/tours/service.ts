import { LESSON_META, TOUR_IDS } from '../../../generated/tour-index.ts';
import type {
  LessonProgress,
  MyLessonProgress,
  SetLessonProgress,
} from '../../../shared/contracts/tours.ts';
import { writeEvent } from '../../platform/analytics.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { CONTEXT_KEYS, contextIdInOrg, tourOfUser, toursOfUser, upsertTour } from './repo.ts';

const EVENT_OF = {
  started: 'tour.started',
  done: 'tour.finished',
  dismissed: 'tour.dismissed',
} as const;

const LESSON_EVENT_OF = {
  started: 'lesson.started',
  done: 'lesson.finished',
  dismissed: 'tour.dismissed',
} as const;

export async function listMyTours(ctx: ServiceContext, userId: string): Promise<MyLessonProgress> {
  return { items: await toursOfUser(ctx.env.DB, userId) };
}

/**
 * A launch context holds ids that belong to one org; progress spans orgs, so each id is checked against the
 * org the lesson runs in before it is stored.
 */
async function checkContext(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string | undefined,
  context: NonNullable<SetLessonProgress['context']>,
): Promise<void> {
  const entries = Object.entries(context).filter(([key]) => key !== 'orgId');
  if (entries.length === 0) return;
  if (!orgId) throw new ValidationError('A lesson context needs the org it runs in.');
  await tenantAuthorityOf(ctx, auth, orgId, 'org:read');
  for (const [key, id] of entries) {
    const known = CONTEXT_KEYS.includes(key);
    const owned = known && (await contextIdInOrg(ctx.env.DB, orgId, key as never, id));
    if (!owned) throw new NotFoundError('Lesson context not found.', 'LESSON_CONTEXT_NOT_FOUND');
  }
}

/**
 * Records progress; a change of status to started, done or dismissed is counted, a step within one is not.
 * Lessons also count each chapter finished. `kind` comes from the registry, never from the client.
 */
export async function setMyTour(
  ctx: ServiceContext,
  auth: AuthContext,
  userId: string,
  tourId: string,
  input: SetLessonProgress,
  orgId?: string,
): Promise<LessonProgress> {
  if (!TOUR_IDS.includes(tourId)) throw new NotFoundError('Tour not found.', 'TOUR_NOT_FOUND');
  const meta = LESSON_META.find((l) => l.id === tourId);
  const isLesson = Boolean(meta);
  if (meta && 'testOnly' in meta && input.status === 'started' && auth.mode !== 'test')
    throw new ConflictError(
      'This lesson works in Test mode. Switch to Test.',
      'PRACTICE_TEST_ONLY',
    );
  const given = input.context ?? null;
  if (given) await checkContext(ctx, auth, orgId, given);
  const before = isLesson ? await tourOfUser(ctx.env.DB, userId, tourId) : null;
  // A Test-only lesson remembers the org it runs in, so its guards reach that org alone.
  const { orgId: _client, ...ids } = given ?? {};
  const runsIn = meta && 'testOnly' in meta ? (orgId ?? before?.context?.orgId) : undefined;
  const hasIds = Object.keys(ids).length > 0;
  const context = runsIn ? { ...ids, orgId: runsIn } : hasIds ? ids : null;
  const progress: LessonProgress = {
    tourId,
    status: input.status,
    step: input.step,
    version: input.version,
    updatedAt: ctx.clock.now(),
    kind: isLesson ? 'lesson' : 'tour',
    chapter: isLesson ? input.chapter : 0,
    context: isLesson ? context : null,
  };
  const changed = await upsertTour(
    ctx.env.DB,
    userId,
    progress,
    isLesson && input.restart === true,
  );
  if (changed && input.status !== 'offered') {
    const event = (isLesson ? LESSON_EVENT_OF : EVENT_OF)[input.status];
    writeEvent(ctx.env, { event, outcome: tourId, value: input.step }, ctx.log);
  }
  if (changed && isLesson && input.status === 'started' && input.chapter > (before?.chapter ?? 0)) {
    writeEvent(
      ctx.env,
      { event: 'lesson.chapter_done', outcome: tourId, value: input.chapter },
      ctx.log,
    );
  }
  return (await tourOfUser(ctx.env.DB, userId, tourId)) ?? progress;
}
