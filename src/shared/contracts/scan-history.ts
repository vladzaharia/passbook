import { z } from 'zod';
import { IdSchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { ScanAdminScopeSchema, ScanMethodSchema, ScanReasonSchema } from './scan.ts';
import { ScanBatchSealSchema } from './scan-batch-seal.ts';

/** How far back a person's history reads. */
export const HISTORY_DAYS = 30;
/** Notes one pass keeps. */
export const PASS_NOTE_CAP = 100;
/** Notes one device may add to one pass in a day. */
export const NOTE_DEVICE_CAP = 10;
export const NOTE_MAX = 280;
/** One plain line, capped: the only text a staff note may carry. Person and help-request notes alike. */
export const NoteSchema = PlainLineSchema(NOTE_MAX);
/** One-tap note chips an org may set (`scan.noteSuggestions`). */
export const NOTE_SUGGESTION_CAP = 8;

export const NOTE_ERROR_CODES = ['NOTE_DEVICE', 'NOTE_TARGET', 'NOTE_HOLDER_CHANGED'] as const;
export const NoteErrorCodeSchema = z.enum(NOTE_ERROR_CODES);
export type NoteErrorCode = z.infer<typeof NoteErrorCodeSchema>;
/**
 * `NOTE_DEVICE`: a kiosk, customer screen, monitor or terminal. `NOTE_TARGET`: a queued note's code
 * names no pass here, or is a static code on a rolling pass. `NOTE_HOLDER_CHANGED`: the pass changed
 * hands after the note was written; it is dropped, never given to the next holder.
 */
export const NOTE_ERROR_STATUS: Record<NoteErrorCode, 403 | 409> = {
  NOTE_DEVICE: 403,
  NOTE_TARGET: 409,
  NOTE_HOLDER_CHANGED: 409,
};

export const HistoryFilterSchema = z.enum(['all', 'visits', 'changes']);
export type HistoryFilter = z.infer<typeof HistoryFilterSchema>;

/** `GET /scan/passes/{id}/history`. `cursor` is the previous page's `nextCursor`. */
export const HistoryQuerySchema = z.object({
  filter: HistoryFilterSchema.default('all'),
  cursor: z
    .string()
    .regex(/^\d{1,15}_[A-Za-z0-9_-]{1,64}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const HistoryEventSchema = z.enum([
  'scanned',
  'checked_in',
  'checked_out',
  'refused',
  'held',
  'let_in',
  'undone',
  'value',
  'note',
]);
export type HistoryEvent = z.infer<typeof HistoryEventSchema>;

/**
 * One line of a person's history. Every field past `event` is as the viewer's role may see it: a
 * Door sees no staff, values or notes, and a line the signed policy does not vouch for shows its
 * time and result alone.
 */
export const HistoryItemSchema = z.object({
  id: IdSchema,
  at: TimestampSchema,
  event: HistoryEventSchema,
  reason: ScanReasonSchema.nullable(),
  /** The action as the pass type names it (Check in, Add stamp). */
  label: z.string().nullable(),
  /** The device that took it. */
  place: z.string().nullable(),
  /** Who: the staff member, or the author of a note. Desk and above. */
  staff: z.string().nullable(),
  /** The change a value action made. Desk and above. */
  amount: z.number().nullable(),
});
export type HistoryItem = z.infer<typeof HistoryItemSchema>;

export const HistoryPageSchema = z.object({
  items: z.array(HistoryItemSchema).max(50),
  nextCursor: z.string().nullable(),
});
export type HistoryPage = z.infer<typeof HistoryPageSchema>;

/** `POST /scan/passes/{id}/notes`. The key makes a retried tap one note. */
export const PassNoteRequestSchema = z.strictObject({
  body: NoteSchema,
  idempotencyKey: IdSchema,
});

/** Who a queued note is for: the pass, or only the code an offline identify read. */
export const PassNoteTargetSchema = z.union([
  z.strictObject({ passId: IdSchema }),
  /** `method` is how the code was read, so the server resolves it as the door would. */
  z.strictObject({ code: z.string().min(1).max(1024), method: ScanMethodSchema }),
  /** The code sealed to the device's key like a batch item's, but with AAD `note|<scannerId>|<idempotencyKey>` so neither kind of seal opens as the other: nothing persisted holds it in plain text. */
  z.strictObject({ sealed: ScanBatchSealSchema, method: ScanMethodSchema }),
]);
/** A note the device queued; sent on reconnect. A `code` target resolves under the door's rules. */
export const PassNoteSyncItemSchema = z.strictObject({
  target: PassNoteTargetSchema,
  body: NoteSchema,
  idempotencyKey: IdSchema,
  clientTs: TimestampSchema,
});
export type PassNoteSyncItem = z.infer<typeof PassNoteSyncItemSchema>;

export const NOTE_SYNC_MAX = 50;
/** `POST /scan/notes/sync`: the notes a device queued offline, oldest first. */
export const PassNoteSyncRequestSchema = z.strictObject({
  items: z.array(PassNoteSyncItemSchema).min(1).max(NOTE_SYNC_MAX),
});
export type PassNoteSyncRequest = z.infer<typeof PassNoteSyncRequestSchema>;

/** `PATCH /scan/passes/{id}/notes/{noteId}`. An admin names the org in `scope`; a scanner never sends it. */
export const PassNoteEditSchema = z.strictObject({
  body: NoteSchema,
  scope: ScanAdminScopeSchema.optional(),
});

export const PassNoteSchema = z.object({
  id: IdSchema,
  at: TimestampSchema,
  body: z.string().max(NOTE_MAX),
  by: z.string().max(120),
  /** Written by the viewer: they may change it. A Manager may change any. */
  own: z.boolean(),
  edited: z.boolean(),
});
export type PassNote = z.infer<typeof PassNoteSchema>;

/** `GET /scan/passes/{id}/notes`: newest first. Desk and above, or staff allowed to identify. */
export const PassNotesSchema = z.object({ items: z.array(PassNoteSchema).max(PASS_NOTE_CAP) });
export type PassNotes = z.infer<typeof PassNotesSchema>;

export const NOTE_SYNC_DROP_CODES = [
  'NOTE_TARGET',
  'NOTE_HOLDER_CHANGED',
  'PASS_NOT_FOUND',
  'NOTE_CAP',
  'NOTE_DEVICE_CAP',
  'NOTE_SEAL',
] as const;
/** One answer per sent item, in order: saved (or already saved under its key), dropped with a code, or limited (resend). */
export const PassNoteSyncResultSchema = z.object({
  items: z
    .array(
      z.discriminatedUnion('status', [
        z.object({ status: z.literal('saved'), idempotencyKey: IdSchema, note: PassNoteSchema }),
        z.object({
          status: z.literal('dropped'),
          idempotencyKey: IdSchema,
          code: z.enum(NOTE_SYNC_DROP_CODES),
        }),
        // The rate limit ran out before this item: nothing was decided, send it again after `retryAfterMs`.
        z.object({ status: z.literal('limited'), idempotencyKey: IdSchema }),
      ]),
    )
    .max(NOTE_SYNC_MAX),
  retryAfterMs: z.number().int().positive().optional(),
});
export type PassNoteSyncResult = z.infer<typeof PassNoteSyncResultSchema>;
