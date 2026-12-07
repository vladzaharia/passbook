import type { z } from 'zod';
import type { PassNote, PassNoteEditSchema } from '../../../shared/contracts/scan-history.ts';
import { condCheck, exists, notExists } from '../../platform/authority-cond.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { isPassHeld } from '../retention/holds.ts';
import type { ScanActor } from './actor.ts';
import { isManager, mayWriteNotes } from './history-scope.ts';
import { noteOf, passFor, passIs } from './notes.ts';
import { noteById } from './repo-notes.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

/** The where of a change: this note on this pass and holder, and for anyone below Manager, theirs. */
function changeWhere(actor: ScanActor, passId: string, noteId: string, generation: number) {
  const mine = isManager(actor)
    ? {}
    : actor.staff
      ? { author_staff_id: actor.staff.id }
      : { author_staff_id: null, scanner_id: actor.scanner?.id ?? null };
  return { id: noteId, pass_id: passId, credential_generation: generation, ...mine };
}

async function changeGrant(ctx: ServiceContext, actor: ScanActor, passId: string, now: number) {
  if (!mayWriteNotes(actor, now, true))
    throw new ForbiddenError('Only the author or a manager can change a note.', 'NOTE_ROLE');
  await enforceRateLimit(ctx.env, 'RL_SCAN_LOOKUP', `note:${actor.scanner?.id ?? actor.actorKey}`);
  const pass = await passFor(ctx, actor, passId);
  // Edits and deletes destroy text a hold preserves; adds do not, so they stay open.
  if (await isPassHeld(ctx, actor.orgId, passId))
    throw new ConflictError('This pass is on hold, so its notes cannot change.', 'NOTE_HELD');
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.note',
    now,
    templateId: pass.templateId,
    tables: ['pass_notes'],
    codes: { lineage: 'SCAN_PASS_CHANGED', retention: 'NOTE_HELD' },
    // A hold placed after the read above still stops the write: the check rides the grant's own batch.
    checks: [
      passIs(passId, pass),
      condCheck(
        'retention',
        notExists('retention_holds', { released_at: null, pass_id: null }),
        notExists('retention_holds', { released_at: null, pass_id: passId }),
      ),
    ],
  });
  return { g, pass };
}

const missing = () => new NotFoundError('Note not found.', 'NOTE_NOT_FOUND');

/** `PATCH /scan/passes/{id}/notes/{noteId}`: the author, or a Manager. The audit row has the length, not the text. */
export async function editNote(
  ctx: ServiceContext,
  actor: ScanActor,
  passId: string,
  noteId: string,
  input: z.infer<typeof PassNoteEditSchema>,
): Promise<PassNote> {
  const now = ctx.clock.now();
  const { g, pass } = await changeGrant(ctx, actor, passId, now);
  const changed = g.update('pass_notes', {
    set: { body: input.body, edited_at: now },
    where: changeWhere(actor, passId, noteId, pass.credentialGeneration),
    returning: ['id'],
  });
  grantedAudit(
    g,
    ctx,
    {
      orgId: actor.orgId,
      actorType: actor.actor.type,
      actorId: actor.actor.id,
      action: 'scan.note.edit',
      targetType: 'pass',
      targetId: passId,
      detail: { via: actor.scanner ? 'scanner' : 'console', chars: input.body.length },
    },
    [exists('pass_notes', { id: noteId, edited_at: now })],
  );
  const results = await g.commit();
  if (!(results[g.indexOf(changed)]?.results ?? []).length) throw missing();
  const row = await noteById(
    ctx.env.DB,
    { orgId: actor.orgId, mode: actor.mode, passId, generation: pass.credentialGeneration },
    noteId,
  );
  if (!row) throw missing();
  return noteOf(actor, row);
}

/** `DELETE /scan/passes/{id}/notes/{noteId}`: the author, or a Manager. Audited without the text. */
export async function deleteNote(
  ctx: ServiceContext,
  actor: ScanActor,
  passId: string,
  noteId: string,
): Promise<void> {
  const now = ctx.clock.now();
  const { g, pass } = await changeGrant(ctx, actor, passId, now);
  const where = changeWhere(actor, passId, noteId, pass.credentialGeneration);
  // Before the delete: "did the note exist for this person to remove".
  grantedAudit(
    g,
    ctx,
    {
      orgId: actor.orgId,
      actorType: actor.actor.type,
      actorId: actor.actor.id,
      action: 'scan.note.delete',
      targetType: 'pass',
      targetId: passId,
      detail: { via: actor.scanner ? 'scanner' : 'console' },
    },
    [exists('pass_notes', where)],
  );
  const removed = g.delete('pass_notes', { where, returning: ['id'] });
  const results = await g.commit();
  if (!(results[g.indexOf(removed)]?.results ?? []).length) throw missing();
}
