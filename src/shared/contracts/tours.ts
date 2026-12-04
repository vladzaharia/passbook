import { z } from 'zod';

/** A tour's id: its file name under `src/shared/tours/`. */
export const TourIdSchema = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/);

export const TourStatusSchema = z.enum(['offered', 'started', 'done', 'dismissed']);
export type TourStatus = z.infer<typeof TourStatusSchema>;

/** One person's progress in one tour. `version` is the tour version it was recorded against. */
export const TourProgressSchema = z.strictObject({
  tourId: TourIdSchema,
  status: TourStatusSchema,
  step: z.number().int().min(0).max(50),
  version: z.number().int().min(1).max(10_000),
  updatedAt: z.number().int(),
});
export type TourProgress = z.infer<typeof TourProgressSchema>;

export const MyToursSchema = z.strictObject({ items: z.array(TourProgressSchema).max(100) });
export type MyTours = z.infer<typeof MyToursSchema>;

export const SetTourProgressSchema = TourProgressSchema.pick({
  status: true,
  step: true,
  version: true,
});
export type SetTourProgress = z.infer<typeof SetTourProgressSchema>;
