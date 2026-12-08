import { run } from '../../platform/db.ts';

/** A note built through the same triggers as production: an open note, its first update, and a closing update. */
export async function seedNote(
  db: D1Database,
  o: {
    id: string;
    title?: string;
    body?: string;
    component?: string | null;
    audience?: string;
    impact?: string;
    startedAt: number;
    resolvedAt?: number | null;
    withdrawnAt?: number | null;
    orgIds?: string[];
  },
): Promise<void> {
  const impact = o.impact ?? 'notice';
  await run(
    db,
    `INSERT INTO status_incidents (id, title, component, audience, status, impact, updated_at, started_at)
     VALUES (?, ?, ?, ?, 'investigating', ?, ?, ?)`,
    [
      o.id,
      o.title ?? o.id,
      o.component ?? null,
      o.audience ?? 'all',
      impact,
      o.startedAt,
      o.startedAt,
    ],
  );
  await run(
    db,
    `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at)
     VALUES (?, ?, 'investigating', ?, ?, ?)`,
    [`${o.id}-u1`, o.id, impact, o.body ?? 'n', o.startedAt],
  );
  if (o.resolvedAt)
    await run(
      db,
      `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at)
       VALUES (?, ?, 'resolved', ?, 'Resolved.', ?)`,
      [`${o.id}-u2`, o.id, impact, o.resolvedAt],
    );
  for (const org of o.orgIds ?? [])
    await run(
      db,
      'INSERT INTO status_incident_orgs (incident_id, org_id, added_at) VALUES (?, ?, ?)',
      [o.id, org, o.startedAt],
    );
  if (o.withdrawnAt)
    await run(db, 'UPDATE status_incidents SET withdrawn_at = ? WHERE id = ?', [
      o.withdrawnAt,
      o.id,
    ]);
}
