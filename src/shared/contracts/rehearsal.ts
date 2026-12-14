import { z } from 'zod';
import { TourIdSchema } from './tours.ts';

/** Error codes of the practice routes. */
export const PRACTICE_ERROR_CODES = [
  'PRACTICE_TEST_ONLY',
  'PRACTICE_NOT_FOUND',
  'PRACTICE_TOO_OLD',
  'PRACTICE_PIECE_UNKNOWN',
  'PRACTICE_LESSON_NOT_STAMPED',
  'PRACTICE_LIVE',
  'PRACTICE_NOT_OBSERVED',
] as const;

/** A lesson's id: the same space as a tour's. */
export const PracticeLessonIdSchema = TourIdSchema;

/** An entity kind a lesson can make: `template`, `pass`, `scanning-session`, `scan-staff`, `api-key`. */
export const PracticeKindSchema = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/);

/** A kit piece key: `template`, or `pass:alex`. */
export const KitPieceKeySchema = z.string().regex(/^[a-z][a-z0-9-]{0,39}(:[a-z0-9-]{1,40})?$/);

/** An entity id as the module that owns the kind stores it. */
export const PracticeIdSchema = z.string().min(1).max(64);

/** Why a discard left an item: it is Live, in use, or the delete failed. */
export const PracticeFailCodeSchema = z.enum(['LIVE', 'IN_USE', 'FAILED']);
export type PracticeFailCode = z.infer<typeof PracticeFailCodeSchema>;

export const PracticeItemSchema = z.strictObject({
  kind: PracticeKindSchema,
  id: PracticeIdSchema,
  label: z.string().max(120),
  lessonId: PracticeLessonIdSchema,
  piece: KitPieceKeySchema.nullable(),
});
export type PracticeItem = z.infer<typeof PracticeItemSchema>;

/** Every practice route names the org it works in: a session carries a mode, not an org. */
export const PracticeOrgQuerySchema = z.strictObject({ orgId: z.string().min(1).max(64) });

export const PracticeListQuerySchema = PracticeOrgQuerySchema.extend({
  lessonId: PracticeLessonIdSchema.optional(),
});
export const PracticeListSchema = z.strictObject({
  items: z.array(PracticeItemSchema).max(500),
  /** When the person started the asked lesson; null when no lesson was asked, it is not started, or the start was not stamped. */
  startedAt: z.number().int().nullable(),
});
export type PracticeList = z.infer<typeof PracticeListSchema>;

export const PracticeKitRequestSchema = z.strictObject({
  lessonId: PracticeLessonIdSchema,
  pieces: z.array(KitPieceKeySchema).min(1).max(12),
});
export type PracticeKitRequest = z.infer<typeof PracticeKitRequestSchema>;

export const PracticeKitSchema = z.strictObject({
  pieces: z.record(
    KitPieceKeySchema,
    z.strictObject({ kind: PracticeKindSchema, id: PracticeIdSchema }),
  ),
});
export type PracticeKit = z.infer<typeof PracticeKitSchema>;

export const PracticeMarkRequestSchema = z.strictObject({
  lessonId: PracticeLessonIdSchema,
  kind: PracticeKindSchema,
  id: PracticeIdSchema,
});
export type PracticeMarkRequest = z.infer<typeof PracticeMarkRequestSchema>;

export const PracticeKeepRequestSchema = z.strictObject({ lessonId: PracticeLessonIdSchema });
export type PracticeKeepRequest = z.infer<typeof PracticeKeepRequestSchema>;

export const PracticeKeptSchema = z.strictObject({ kept: z.number().int().min(0) });
export type PracticeKept = z.infer<typeof PracticeKeptSchema>;

export const PracticeDiscardRequestSchema = z.strictObject({
  lessonId: PracticeLessonIdSchema.optional(),
});
export type PracticeDiscardRequest = z.infer<typeof PracticeDiscardRequestSchema>;

export const PracticeDiscardSchema = z.strictObject({
  discarded: z.number().int().min(0),
  failed: z
    .array(
      z.strictObject({
        kind: PracticeKindSchema,
        id: PracticeIdSchema,
        reason: PracticeFailCodeSchema,
      }),
    )
    .max(500),
});
export type PracticeDiscard = z.infer<typeof PracticeDiscardSchema>;

/** What a lesson may watch the person do: a pass action, a message, an automatic message. */
export const PRACTICE_OBSERVED_KINDS = ['pass-action', 'broadcast', 'message-rule'] as const;
export const PracticeObservedKindSchema = z.enum(PRACTICE_OBSERVED_KINDS);
export type PracticeObservedKind = z.infer<typeof PracticeObservedKindSchema>;

export const PracticeObservedQuerySchema = PracticeOrgQuerySchema.extend({
  lessonId: PracticeLessonIdSchema,
  kind: PracticeObservedKindSchema,
});

/**
 * Things the signed-in person did in Test since the lesson started. `type` is the pass action
 * (`edit`, `update`, `rotate`, `void`, `unvoid`), the message kind (`message`, `change`) or `rule`.
 */
export const PracticeObservedSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        id: PracticeIdSchema,
        type: z.string().max(40),
        state: z.string().max(40).nullable(),
        at: z.number().int(),
      }),
    )
    .max(200),
});
export type PracticeObserved = z.infer<typeof PracticeObservedSchema>;
