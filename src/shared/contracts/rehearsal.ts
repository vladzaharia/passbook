import { z } from 'zod';
import { TourIdSchema } from './tours.ts';

/** Error codes of the practice routes. */
export const PRACTICE_ERROR_CODES = [
  'PRACTICE_TEST_ONLY',
  'PRACTICE_NOT_FOUND',
  'PRACTICE_TOO_OLD',
  'PRACTICE_PIECE_UNKNOWN',
] as const;

/** A lesson's id: the same space as a tour's. */
export const PracticeLessonIdSchema = TourIdSchema;

/** An entity kind a lesson can make: `template`, `pass`, `scanning-session`, `scan-staff`, `api-key`. */
export const PracticeKindSchema = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/);

/** A kit piece key: `template`, or `pass:alex`. */
export const KitPieceKeySchema = z.string().regex(/^[a-z][a-z0-9-]{0,39}(:[a-z0-9-]{1,40})?$/);

export const PracticeItemSchema = z.strictObject({
  kind: PracticeKindSchema,
  id: z.string().min(1).max(64),
  label: z.string().max(120),
  lessonId: PracticeLessonIdSchema,
  piece: KitPieceKeySchema.nullable(),
});
export type PracticeItem = z.infer<typeof PracticeItemSchema>;

export const PracticeListQuerySchema = z.strictObject({
  lessonId: PracticeLessonIdSchema.optional(),
});
export const PracticeListSchema = z.strictObject({ items: z.array(PracticeItemSchema).max(500) });
export type PracticeList = z.infer<typeof PracticeListSchema>;

export const PracticeKitRequestSchema = z.strictObject({
  lessonId: PracticeLessonIdSchema,
  pieces: z.array(KitPieceKeySchema).min(1).max(12),
});
export type PracticeKitRequest = z.infer<typeof PracticeKitRequestSchema>;

export const PracticeKitSchema = z.strictObject({
  pieces: z.record(
    KitPieceKeySchema,
    z.strictObject({ kind: PracticeKindSchema, id: z.string().min(1).max(64) }),
  ),
});
export type PracticeKit = z.infer<typeof PracticeKitSchema>;

export const PracticeMarkRequestSchema = z.strictObject({
  lessonId: PracticeLessonIdSchema,
  kind: PracticeKindSchema,
  id: z.string().min(1).max(64),
});
export type PracticeMarkRequest = z.infer<typeof PracticeMarkRequestSchema>;

export const PracticeKeepRequestSchema = z.strictObject({ lessonId: PracticeLessonIdSchema });
export type PracticeKeepRequest = z.infer<typeof PracticeKeepRequestSchema>;

export const PracticeDiscardRequestSchema = z.strictObject({
  lessonId: PracticeLessonIdSchema.optional(),
});
export type PracticeDiscardRequest = z.infer<typeof PracticeDiscardRequestSchema>;

export const PracticeDiscardSchema = z.strictObject({
  discarded: z.number().int().min(0),
  failed: z
    .array(z.strictObject({ kind: PracticeKindSchema, id: z.string(), code: z.string().max(64) }))
    .max(500),
});
export type PracticeDiscard = z.infer<typeof PracticeDiscardSchema>;
