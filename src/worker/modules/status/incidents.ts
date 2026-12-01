import type { z } from 'zod';
import type { OpenIncidentSchema } from '../../../shared/contracts/status.ts';
import type { Actor } from '../../platform/context.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt, auditStmtWhere } from '../audit/repo.ts';
import { auditActor } from '../audit/service.ts';
import { assertNoOrgNames } from './incidents-guard.ts';
import { postUpdate } from './incidents-update.ts';
import { type AdminIncident, requireAdmin, toAdmin } from './incidents-view.ts';
import { clearPublicStatusMemo } from './public.ts';
import {
  adminIncidents,
  getIncident,
  insertIncidentStmt,
  WITHDRAWN_CONDITION,
  withdrawStmt,
} from './repo-incidents.ts';
import { existingOrgIds, insertTargetStmt } from './repo-targets.ts';
import { insertFirstUpdateStmt } from './repo-updates.ts';

const DAY = 86_400_000;

/** Every open note and those closed in the last 14 days, with orgs and authors. */
export async function listIncidents(
  ctx: ServiceContext,
): Promise<{ items: AdminIncident[]; nextCursor: null }> {
  const { notes, updates, targets } = await adminIncidents(ctx.env.DB, ctx.clock.now() - 14 * DAY);
  // A capped set (100), so there is never a next page.
  return { items: toAdmin(notes, updates, targets), nextCursor: null };
}

export async function openIncident(
  ctx: ServiceContext,
  actor: Actor,
  input: z.infer<typeof OpenIncidentSchema>,
): Promise<AdminIncident> {
  const db = ctx.env.DB;
  const orgIds = input.audience.kind === 'orgs' ? [...new Set(input.audience.orgIds)] : [];
  if (orgIds.length > 0) {
    const found = await existingOrgIds(db, orgIds);
    const missing = orgIds.filter((id) => !found.has(id));
    if (missing.length > 0)
      throw new ValidationError(
        'An organization was not found.',
        [{ path: 'audience.orgIds', message: `Unknown organization ${missing[0]}.` }],
        'ORG_NOT_FOUND',
      );
  }
  await assertNoOrgNames(
    db,
    [
      { field: 'title', text: input.title },
      { field: 'note', text: input.note },
    ],
    orgIds.length === 1 ? (orgIds[0] ?? null) : null,
  );
  const id = ctx.ids.id();
  const at = ctx.clock.now();
  const by = actor.id ?? null;
  // One batch: a note never goes live without its first update, targets and audit row.
  await db.batch([
    insertIncidentStmt(db, {
      id,
      title: input.title,
      component: input.component,
      audience: input.audience.kind,
      status: input.status,
      impact: input.impact,
      at,
      createdBy: by,
    }),
    insertFirstUpdateStmt(db, {
      id: ctx.ids.id(),
      incidentId: id,
      status: input.status,
      impact: input.impact,
      body: input.note,
      at,
      by,
    }),
    ...orgIds.map((orgId) => insertTargetStmt(db, id, orgId, at)),
    auditStmt(db, ctx, {
      ...auditActor(actor),
      action: 'status.incident.open',
      targetType: 'status_incident',
      targetId: id,
      detail: {
        component: input.component,
        impact: input.impact,
        status: input.status,
        audience: input.audience.kind,
        orgIds,
      },
    }),
  ]);
  clearPublicStatusMemo(db);
  return requireAdmin(db, id);
}

/** Resolves with a closing update at the current impact. A second call returns the note and writes nothing. */
export async function resolveIncident(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  body?: string,
): Promise<AdminIncident> {
  const note = await requireAdmin(ctx.env.DB, id);
  if (note.resolvedAt !== null) return note;
  return postUpdate(
    ctx,
    actor,
    id,
    { status: 'resolved', body: body ?? 'Resolved.' },
    { tolerateResolved: true },
  );
}

/** Hides the note on every surface. Irreversible; the admin list keeps it, marked. */
export async function withdrawIncident(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
): Promise<AdminIncident> {
  const db = ctx.env.DB;
  if (!(await getIncident(db, id)))
    throw new NotFoundError('Incident not found.', 'INCIDENT_NOT_FOUND');
  const at = ctx.clock.now();
  await db.batch([
    withdrawStmt(db, id, at),
    auditStmtWhere(
      db,
      ctx,
      {
        ...auditActor(actor),
        action: 'status.incident.withdraw',
        targetType: 'status_incident',
        targetId: id,
      },
      WITHDRAWN_CONDITION,
      [id, at, id],
    ),
  ]);
  clearPublicStatusMemo(db);
  return requireAdmin(db, id);
}
