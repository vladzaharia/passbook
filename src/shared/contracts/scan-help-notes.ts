import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { NOTE_MAX, NoteSchema } from './scan-history.ts';

/** Notes one help request keeps. */
export const HELP_NOTE_CAP = 10;

/** `POST /scan/help/{id}/notes`: the requester device, or a Desk-and-up responder, while open or claimed. */
export const ScanHelpNoteRequestSchema = z.strictObject({
  body: NoteSchema,
  idempotencyKey: IdSchema,
});

/** One note on a help request. It lives with the request and never reaches the person's record. */
export const ScanHelpNoteSchema = z.object({
  id: IdSchema,
  at: TimestampSchema,
  body: z.string().max(NOTE_MAX),
  by: z.string().max(120),
  side: z.enum(['requester', 'responder']),
  /** Written after the raise, while the request was in flight. */
  inFlight: z.boolean(),
});
export type ScanHelpNote = z.infer<typeof ScanHelpNoteSchema>;
export const ScanHelpNotesSchema = z.array(ScanHelpNoteSchema).max(HELP_NOTE_CAP);
