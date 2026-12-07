import type { z } from 'zod';
import type { PostIncidentUpdateSchema } from '../../../shared/contracts/status.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import { auditActor } from '../audit/service.ts';
import { assertNoOrgNames } from './incidents-guard.ts';
import { type AdminIncident, requireAdmin } from './incidents-view.ts';
import { clearPublicStatusMemo } from './public.ts';
import {
  insertUpdateStmt,
  MAX_UPDATES,
  MAX_UPDATES_WITH_CLOSE,
  UPDATE_EXISTS_CONDITION,
} from './repo-updates.ts';

type Input = z.infer<typeof PostIncidentUpdateSchema>;

function refuse(note: AdminIncident): never {
  if (note.withdrawnAt !== null)
    throw new ConflictError('This note was withdrawn.', 'INCIDENT_WITHDRAWN');
  if (note.resolvedAt !== null)
    throw new ConflictError('This note is resolved. Open a new note.', 'INCIDENT_RESOLVED');
  throw new ConflictError('This note holds the most updates it can.', 'INCIDENT_UPDATES_FULL');
}

/**
 * Posts an update. One batch: the insert (conditional on an open note below the cap), its audit row (only when the
 * insert landed) and, for a resolving update, the resolve audit row. The note's state follows by trigger.
 */
export async function postUpdate(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  input: Input,
  options: { tolerateResolved?: boolean } = {},
): Promise<AdminIncident> {
  const db = ctx.env.DB;
  const note = await requireAdmin(db, id);
  const cap = input.status === 'resolved' ? MAX_UPDATES_WITH_CLOSE : MAX_UPDATES;
  if (note.withdrawnAt !== null || note.resolvedAt !== null || note.updates.length >= cap)
    return options.tolerateResolved && note.resolvedAt !== null && note.withdrawnAt === null
      ? note
      : refuse(note);
  const orgs = note.orgs.map((o) => o.id);
  await assertNoOrgNames(
    db,
    [{ field: 'body', text: input.body }],
    orgs.length === 1 ? (orgs[0] ?? null) : null,
    actor.type === 'api_key',
  );
  const updateId = ctx.ids.id();
  const impact = input.impact ?? note.impact;
  // Strictly after the note's latest update, so the trigger applies it and the timeline order agrees.
  const at = Math.max(ctx.clock.now(), note.updatedAt + 1);
  const resolving = input.status === 'resolved';
  await db.batch([
    insertUpdateStmt(db, {
      id: updateId,
      incidentId: id,
      status: input.status,
      impact,
      body: input.body,
      at,
      by: actor.id ?? null,
    }),
    // One audit row per write: a resolving update is audited as the resolve.
    auditStmtWhere(
      db,
      ctx,
      {
        ...auditActor(actor),
        targetType: 'status_incident',
        targetId: id,
        action: resolving ? 'status.incident.resolve' : 'status.incident.update',
        detail: { updateId, status: input.status, impact },
      },
      UPDATE_EXISTS_CONDITION,
      [updateId],
    ),
  ]);
  clearPublicStatusMemo(db);
  const after = await requireAdmin(db, id);
  if (after.updates.some((u) => u.id === updateId)) return after;
  // The insert was skipped: another call closed or filled the note first.
  if (options.tolerateResolved && after.resolvedAt !== null && after.withdrawnAt === null)
    return after;
  return refuse(after);
}
