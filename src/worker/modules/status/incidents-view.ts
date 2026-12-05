import type { z } from 'zod';
import type {
  AdminIncidentSchema,
  PublicIncidentSchema,
} from '../../../shared/contracts/status.ts';
import { personalOrgLabel } from '../../../shared/copy/personal-org.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { safeLabel } from '../audit/redact.ts';
import { labelKey, loadLabels } from '../audit/repo.ts';
import {
  adminIncident,
  type IncidentRow,
  type PublicRow,
  type PublicUpdateRow,
  type TargetRow,
  type UpdateRow,
} from './repo-incidents.ts';
import { personalOwners } from './repo-personal.ts';

export type PublicIncident = z.infer<typeof PublicIncidentSchema>;
export type AdminIncident = z.infer<typeof AdminIncidentSchema>;

const byNote = <T extends { incident_id: string }>(rows: readonly T[]) => {
  const map = new Map<string, T[]>();
  for (const r of rows) map.set(r.incident_id, [...(map.get(r.incident_id) ?? []), r]);
  return map;
};

const core = (n: PublicRow, latest: string) => ({
  id: n.id,
  title: n.title,
  note: latest,
  component: n.component,
  impact: n.impact,
  status: n.status,
  startedAt: n.started_at,
  updatedAt: n.updated_at,
  resolvedAt: n.resolved_at,
  titleEditedAt: n.title_edited_at,
});
const updateOf = (u: PublicUpdateRow) => ({
  id: u.id,
  status: u.status,
  impact: u.impact,
  body: u.body,
  postedAt: u.posted_at,
  editedAt: u.edited_at,
});

/** An allowlist: the public and org views are built field by field, so no audience, target or author can ride along. */
export function toPublic(notes: PublicRow[], updates: PublicUpdateRow[]): PublicIncident[] {
  const grouped = byNote(updates);
  return notes.map((n) => {
    const mine = grouped.get(n.id) ?? [];
    return { ...core(n, mine[0]?.body ?? ''), updates: mine.slice(0, 20).map(updateOf) };
  });
}

/** Author labels the way an audit row shows its actor: a user or an API key by name, null once removed. */
export async function posterLabels(
  db: D1Database,
  updates: readonly UpdateRow[],
): Promise<Map<string, string | null>> {
  const ids = [...new Set(updates.flatMap((u) => (u.posted_by ? [u.posted_by] : [])))];
  const labels = await loadLabels(
    db,
    ids.flatMap((id) => [
      { type: 'user', id },
      { type: 'api_key', id },
    ]),
  );
  return new Map(
    ids.map((id) => [
      id,
      labels.get(labelKey('user', id)) ?? labels.get(labelKey('api_key', id)) ?? null,
    ]),
  );
}

export function toAdmin(
  notes: IncidentRow[],
  updates: UpdateRow[],
  targets: TargetRow[],
  posters: Map<string, string | null>,
): AdminIncident[] {
  const ups = byNote(updates);
  const orgs = byNote(targets);
  return notes.map((n) => {
    const mine = ups.get(n.id) ?? [];
    return {
      ...core(n, mine[0]?.body ?? ''),
      audience: n.audience,
      orgs: (orgs.get(n.id) ?? []).map((t) => ({ id: t.org_id, name: t.name })),
      withdrawnAt: n.withdrawn_at,
      updates: mine.map((u) => ({
        ...updateOf(u),
        postedBy: u.posted_by,
        postedByLabel: (u.posted_by && posters.get(u.posted_by)) || null,
      })),
    };
  });
}

/** The note as an admin sees it, or null when it does not exist (or is of a reserved audience). */
export async function loadAdmin(db: D1Database, id: string): Promise<AdminIncident | null> {
  const { notes, updates, targets } = await adminIncident(db, id);
  return toAdmin(notes, updates, targets, await posterLabels(db, updates))[0] ?? null;
}

export async function requireAdmin(db: D1Database, id: string): Promise<AdminIncident> {
  const note = await loadAdmin(db, id);
  if (!note) throw new NotFoundError('Incident not found.', 'INCIDENT_NOT_FOUND');
  return note;
}

/**
 * The one place the viewer shapes an incident: a key sees a personal organization by the audit view's label,
 * never its name, even when the owner row is gone.
 */
export async function forViewer(
  db: D1Database,
  items: AdminIncident[],
  byKey: boolean,
): Promise<AdminIncident[]> {
  if (!byKey) return items;
  const owners = await personalOwners(db, [
    ...new Set(items.flatMap((i) => i.orgs.map((o) => o.id))),
  ]);
  return items.map((i) => ({
    ...i,
    orgs: i.orgs.map((o) =>
      owners.has(o.id) ? { ...o, name: personalOrgLabel(safeLabel(owners.get(o.id) ?? null)) } : o,
    ),
  }));
}
