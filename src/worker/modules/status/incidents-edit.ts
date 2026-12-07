import type { z } from 'zod';
import type {
  EditIncidentSchema,
  EditIncidentUpdateSchema,
} from '../../../shared/contracts/status.ts';
import type { Actor as PlatformActor } from '../../platform/actor.ts';
import { tenantSql } from '../../platform/authority-cond.ts';
import type { Actor } from '../../platform/context.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { auditActor } from '../audit/service.ts';
import { assertNoOrgNames } from './incidents-guard.ts';
import { type AdminIncident, requireAdmin } from './incidents-view.ts';
import { clearPublicStatusMemo } from './public.ts';
import { EDIT_WINDOW_MS, editTitlePart, TITLE_EDITED_CONDITION } from './repo-incidents.ts';
import {
  addTarget,
  existingOrgIds,
  incidentGrant,
  openOrgsNote,
  removeTarget,
  targetIds,
} from './repo-targets.ts';
import { editUpdateStmt, getUpdate, UPDATE_EDITED_CONDITION } from './repo-updates.ts';

const closed = () => new ConflictError('This can no longer be edited.', 'INCIDENT_EDIT_CLOSED');
const entryOf = (actor: Actor, id: string) => ({
  ...auditActor(actor),
  targetType: 'status_incident',
  targetId: id,
});

/** Title (open, or a day after resolve) and the org list of an open `orgs` note. Audience kind never changes. */
export async function editIncident(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  input: z.infer<typeof EditIncidentSchema>,
  who: PlatformActor,
): Promise<AdminIncident> {
  const db = ctx.env.DB;
  const note = await requireAdmin(db, id);
  const at = ctx.clock.now();
  if (note.withdrawnAt !== null) throw closed();
  const wantsOrgs = input.orgIds !== undefined;
  const newTitle = input.title !== undefined && input.title !== note.title ? input.title : null;
  if (newTitle !== null && note.resolvedAt !== null && at - note.resolvedAt > EDIT_WINDOW_MS)
    throw closed();
  const next = wantsOrgs ? [...new Set(input.orgIds)] : null;
  if (next) {
    if (note.audience !== 'orgs')
      throw new ConflictError(
        'A platform-wide note cannot be targeted. Withdraw it and open a new note.',
        'INCIDENT_AUDIENCE_FIXED',
      );
    if (note.resolvedAt !== null) throw closed();
    const found = await existingOrgIds(db, next);
    const missing = next.filter((o) => !found.has(o));
    if (missing.length > 0)
      throw new ValidationError(
        'An organization was not found.',
        [{ path: 'orgIds', message: `Unknown organization ${missing[0]}.` }],
        'ORG_NOT_FOUND',
      );
  }
  const current = next ? await targetIds(db, id) : [];
  const added = next ? next.filter((o) => !current.includes(o)) : [];
  const removed = next ? current.filter((o) => !next.includes(o)) : [];
  if (newTitle === null && added.length === 0 && removed.length === 0) return note;
  // The text must clear the guard against the list it will have, so a note naming its one org cannot widen.
  const orgsChanged = added.length + removed.length > 0;
  const finalOrgs = next ?? note.orgs.map((o) => o.id);
  const texts = [{ field: 'title', text: newTitle ?? note.title }];
  if (orgsChanged) texts.push(...note.updates.map((u) => ({ field: 'body', text: u.body })));
  await assertNoOrgNames(
    db,
    newTitle === null && !orgsChanged ? [] : texts,
    note.audience === 'orgs' && finalOrgs.length === 1 ? (finalOrgs[0] ?? null) : null,
    actor.type === 'api_key',
  );
  const g = incidentGrant(ctx, who, 'platform.status.incident_edit', id);
  if (newTitle !== null) {
    g.include(editTitlePart(id, newTitle, at));
    grantedAudit(
      g,
      ctx,
      {
        ...entryOf(actor, id),
        action: 'status.incident.edit',
        detail: { fields: ['title'], previousTitle: note.title },
      },
      [tenantSql(TITLE_EDITED_CONDITION, [id, at])],
    );
  }
  for (const o of removed) removeTarget(g, id, o);
  for (const o of added) addTarget(g, id, o, at);
  if (added.length + removed.length > 0)
    // Only while the note is still open, like the statements it records.
    grantedAudit(
      g,
      ctx,
      {
        ...entryOf(actor, id),
        action: 'status.incident.targets',
        detail: { added, removed },
      },
      [openOrgsNote(id)],
    );
  try {
    await g.commit();
  } catch (error) {
    // A concurrent edit added the same org after targetIds was read; the batch rolled back whole.
    if (added.length > 0 && classifyD1Error(error)?.detail.startsWith('status_incident_orgs.'))
      throw new ConflictError(
        "The note's organizations changed. Read it again.",
        'INCIDENT_TARGETS_CHANGED',
      );
    throw error;
  }
  clearPublicStatusMemo(db);
  return requireAdmin(db, id);
}

/** A body changes within a day of its posting, on a note that is not withdrawn. Status and impact never change. */
export async function editUpdate(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  updateId: string,
  input: z.infer<typeof EditIncidentUpdateSchema>,
): Promise<AdminIncident> {
  const db = ctx.env.DB;
  const note = await requireAdmin(db, id);
  const update = await getUpdate(db, id, updateId);
  if (!update) throw new NotFoundError('Update not found.', 'INCIDENT_UPDATE_NOT_FOUND');
  const at = ctx.clock.now();
  if (note.withdrawnAt !== null || at - update.posted_at > EDIT_WINDOW_MS) throw closed();
  if (input.body === update.body) return note;
  const orgs = note.orgs.map((o) => o.id);
  await assertNoOrgNames(
    db,
    [{ field: 'body', text: input.body }],
    orgs.length === 1 ? (orgs[0] ?? null) : null,
    actor.type === 'api_key',
  );
  await db.batch([
    editUpdateStmt(db, id, updateId, input.body, at),
    auditStmtWhere(
      db,
      ctx,
      {
        ...entryOf(actor, id),
        action: 'status.incident.update.edit',
        detail: { updateId, previousBody: update.body },
      },
      UPDATE_EDITED_CONDITION,
      [updateId, at],
    ),
  ]);
  clearPublicStatusMemo(db);
  const after = await requireAdmin(db, id);
  if (after.updates.find((u) => u.id === updateId)?.body !== input.body) throw closed();
  return after;
}
