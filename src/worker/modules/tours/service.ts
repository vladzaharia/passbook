import type { MyTours, SetTourProgress, TourProgress } from '../../../shared/contracts/tours.ts';
import { TOUR_IDS } from '../../../shared/tours/ids.ts';
import { writeEvent } from '../../platform/analytics.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { toursOfUser, upsertTour } from './repo.ts';

const KNOWN: readonly string[] = TOUR_IDS;

const EVENT_OF = {
  started: 'tour.started',
  done: 'tour.finished',
  dismissed: 'tour.dismissed',
} as const;

export async function listMyTours(ctx: ServiceContext, userId: string): Promise<MyTours> {
  return { items: await toursOfUser(ctx.env.DB, userId) };
}

/** Records progress; a change of status to started, done or dismissed is counted, a step within one is not. */
export async function setMyTour(
  ctx: ServiceContext,
  userId: string,
  tourId: string,
  input: SetTourProgress,
): Promise<TourProgress> {
  if (!KNOWN.includes(tourId)) throw new NotFoundError('Tour not found.', 'TOUR_NOT_FOUND');
  const before = (await toursOfUser(ctx.env.DB, userId)).find((t) => t.tourId === tourId);
  const progress: TourProgress = { tourId, ...input, updatedAt: ctx.clock.now() };
  await upsertTour(ctx.env.DB, userId, progress);
  if (input.status !== 'offered' && before?.status !== input.status) {
    writeEvent(
      ctx.env,
      { event: EVENT_OF[input.status], outcome: tourId, value: input.step },
      ctx.log,
    );
  }
  return progress;
}
