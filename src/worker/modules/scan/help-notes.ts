import type { z } from 'zod';
import {
  HELP_NOTE_CAP,
  type ScanHelpNote,
  type ScanHelpNoteRequestSchema,
} from '../../../shared/contracts/scan-help-notes.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { isKioskDevice } from '../kiosk/help-view.ts';
import type { ScanActor } from './guard.ts';
import { assertLive, helpInReach } from './help-claim.ts';
import { helpError, ringHelp } from './help-raise-errors.ts';
import { type HelpNoteRow, helpNoteByKey, helpNotesOf, insertHelpNote } from './repo-help-notes.ts';

const noteOf = (n: HelpNoteRow, by: string): ScanHelpNote => ({
  id: n.id,
  at: n.at,
  body: n.body,
  by,
  side: 'requester',
  inFlight: true,
});

/** The notes a request holds, oldest first; `by` is the requester device's name. */
export async function helpNotesFor(
  ctx: ServiceContext,
  orgId: string,
  requestId: string,
  by: string,
): Promise<ScanHelpNote[]> {
  return (await helpNotesOf(ctx.env.DB, orgId, requestId)).map((n) => noteOf(n, by));
}

/**
 * The requester's own device adds a line to its request while it is open or claimed. Only the doorbell
 * goes out (the claimer, or the session while open): the text is read with the request, never pushed
 * and never logged. A kiosk writes none.
 */
export async function addHelpNote(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string,
  req: z.infer<typeof ScanHelpNoteRequestSchema>,
): Promise<ScanHelpNote> {
  if (
    actor.principal !== 'scanner' ||
    !actor.scanner ||
    isKioskDevice(actor) ||
    !isStaffDeviceRole(actor.scanner.deviceRole)
  )
    throw helpError('HELP_NOTE_DEVICE', 'This device cannot add a note.');
  const row = await helpInReach(ctx, actor, id);
  if (actor.scanner.id !== row.requester_scanner_id)
    throw helpError('HELP_NOT_YOURS', 'This is not your request.');
  const by = actor.name;
  const again = await helpNoteByKey(ctx.env.DB, row.org_id, id, req.idempotencyKey);
  if (again) return noteOf(again, by);
  if (row.state === 'expired') assertLive(row);
  if (row.state !== 'open' && row.state !== 'claimed')
    throw helpError('HELP_CLOSED', 'The request is closed. Ask again.');
  const note = { id: ctx.ids.id(), at: ctx.clock.now(), body: req.body };
  const written = await insertHelpNote(
    ctx.env.DB,
    { ...note, orgId: row.org_id, requestId: id, idempotencyKey: req.idempotencyKey },
    HELP_NOTE_CAP,
  );
  if (!written) {
    const raced = await helpNoteByKey(ctx.env.DB, row.org_id, id, req.idempotencyKey);
    if (raced) return noteOf(raced, by);
    throw helpError('HELP_LIMIT', 'This request holds as many notes as it can.');
  }
  ctx.log.info('scan.help.note_added', { orgId: row.org_id, code: row.topic });
  const to = row.claimed_by_scanner_id
    ? { scannerId: row.claimed_by_scanner_id }
    : { sessionId: row.session_id };
  await ringHelp(ctx, actor, to, { id, noteId: note.id });
  return noteOf(note, by);
}
