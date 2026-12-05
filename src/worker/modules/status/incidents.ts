import type { z } from 'zod';
import type {
  IncidentListQuerySchema,
  OpenIncidentSchema,
} from '../../../shared/contracts/status.ts';
import type { Actor } from '../../platform/context.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt, auditStmtWhere, personalOrgLabels } from '../audit/repo.ts';
import { auditActor } from '../audit/service.ts';
import { assertNoOrgNames } from './incidents-guard.ts';
import { postUpdate } from './incidents-update.ts';
import { type AdminIncident, posterLabels, requireAdmin, toAdmin } from './incidents-view.ts';
import { clearPublicStatusMemo } from './public.ts';
import {
  getIncident as getIncidentRow,
  insertIncidentStmt,
  WITHDRAWN_CONDITION,
  withdrawStmt,
} from './repo-incidents.ts';
import { type IncidentCursor, listIncidentRows } from './repo-incidents-list.ts';
import { existingOrgIds, insertTargetStmt } from './repo-targets.ts';
import { insertFirstUpdateStmt } from './repo-updates.ts';

const decodeCursor = (cursor: string | undefined): IncidentCursor | null => {
  if (!cursor) return null;
  const m = /^([01])\.(\d{1,15})\.(\S{1,64})$/.exec(cursor);
  if (!m) throw new ValidationError('Invalid cursor.', [], 'INVALID_CURSOR');
  return { open: m[1] === '1' ? 1 : 0, startedAt: Number(m[2]), id: m[3] as string };
};

/** A key sees a personal organization by the audit view's label, never its name. */
async function hidePersonal(db: D1Database, items: AdminIncident[], byKey: boolean) {
  if (!byKey) return items;
  const labels = await personalOrgLabels(db, [
    ...new Set(items.flatMap((i) => i.orgs.map((o) => o.id))),
  ]);
  return items.map((i) => ({
    ...i,
    orgs: i.orgs.map((o) => ({ ...o, name: labels.get(o.id) ?? o.name })),
  }));
}

/** Every incident, open first then newest, one keyset page. The cursor is `open.startedAt.id` of the last row. */
export async function listIncidents(
  ctx: ServiceContext,
  query: z.infer<typeof IncidentListQuerySchema>,
  byKey = false,
): Promise<{ items: AdminIncident[]; nextCursor: string | null }> {
  const { cursor, limit, ...filter } = query;
  const { notes, updates, targets } = await listIncidentRows(
    ctx.env.DB,
    filter,
    decodeCursor(cursor),
    limit + 1,
  );
  const page = notes.slice(0, limit);
  const last = page.at(-1);
  const open = last && last.resolved_at === null && last.withdrawn_at === null ? 1 : 0;
  return {
    items: await hidePersonal(
      ctx.env.DB,
      toAdmin(page, updates, targets, await posterLabels(ctx.env.DB, updates)),
      byKey,
    ),
    nextCursor: notes.length > limit && last ? `${open}.${last.started_at}.${last.id}` : null,
  };
}

/** One incident as an admin sees it; 404 `INCIDENT_NOT_FOUND`. */
export const getIncident = async (
  ctx: ServiceContext,
  id: string,
  byKey = false,
): Promise<AdminIncident> =>
  (await hidePersonal(ctx.env.DB, [await requireAdmin(ctx.env.DB, id)], byKey))[0] as AdminIncident;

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
  if (!(await getIncidentRow(db, id)))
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
