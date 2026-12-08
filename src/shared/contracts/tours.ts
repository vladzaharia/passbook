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

/** A page tour, or a Rehearsal lesson. The server sets it from the registry; the client never sends it. */
export const TourKindSchema = z.enum(['tour', 'lesson']);
export type TourKind = z.infer<typeof TourKindSchema>;

export const LESSON_STEP_MAX = 120;
export const LESSON_CHAPTER_MAX = 20;
export const LESSON_CONTEXT_BYTES = 256;

/** What a lesson was launched with, for example `{ deviceId }`: at most three allowlisted keys with UUID values, 256 bytes as JSON. */
const ContextId = z
  .string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);

/** The ids a lesson may be launched with. The service checks each belongs to the current org (RH2). */
export const LessonContextSchema = z
  .strictObject({
    /** Set by the server on a Test-only lesson: the org it runs in. */
    orgId: ContextId.optional(),
    deviceId: ContextId.optional(),
    scannerId: ContextId.optional(),
    sessionId: ContextId.optional(),
    templateId: ContextId.optional(),
    passId: ContextId.optional(),
    eventId: ContextId.optional(),
    bundleId: ContextId.optional(),
  })
  .refine((c) => Object.keys(c).length <= 3, 'At most three keys.')
  .refine(
    (c) => new TextEncoder().encode(JSON.stringify(c)).length <= LESSON_CONTEXT_BYTES,
    'At most 256 bytes.',
  );
export type LessonContext = z.infer<typeof LessonContextSchema>;

/** Progress in a tour or lesson (RH2 swaps it into the routes). Tours keep chapter 0 and no context. */
export const LessonProgressSchema = TourProgressSchema.extend({
  step: z.number().int().min(0).max(LESSON_STEP_MAX),
  kind: TourKindSchema,
  chapter: z.number().int().min(0).max(LESSON_CHAPTER_MAX),
  context: LessonContextSchema.nullable(),
  /** When the current run of a lesson began, in ms; null when it is not running. */
  startedAt: z.number().int().nullable().optional(),
});
export type LessonProgress = z.infer<typeof LessonProgressSchema>;

export const MyLessonProgressSchema = z.strictObject({
  items: z.array(LessonProgressSchema).max(200),
});
export type MyLessonProgress = z.infer<typeof MyLessonProgressSchema>;

export const SetLessonProgressSchema = SetTourProgressSchema.extend({
  step: z.number().int().min(0).max(LESSON_STEP_MAX),
  chapter: z.number().int().min(0).max(LESSON_CHAPTER_MAX).default(0),
  context: LessonContextSchema.nullable().optional(),
  /** A fresh start of a lesson: the server moves the run's start stamp to its own clock. A resume omits it. */
  restart: z.boolean().optional(),
});
export type SetLessonProgress = z.infer<typeof SetLessonProgressSchema>;
