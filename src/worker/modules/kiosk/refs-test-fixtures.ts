import { run } from '../../platform/db.ts';

/** A minimal template row of this org (the kiosk only checks that it exists). */
export async function insertTemplate(db: D1Database, orgId: string): Promise<string> {
  const id = crypto.randomUUID();
  await run(
    db,
    `INSERT INTO templates (id, org_id, slug, name, origin, created_at, updated_at)
     VALUES (?, ?, ?, 'Walk-in', 'uploaded', 1, 1)`,
    [id, orgId, id],
  );
  return id;
}

/** A minimal agreement of this org and mode. */
export async function insertAgreement(
  db: D1Database,
  orgId: string,
  mode: 'live' | 'test',
  archivedAt: number | null = null,
): Promise<string> {
  const id = crypto.randomUUID();
  await run(
    db,
    `INSERT INTO scan_agreements (id, org_id, mode, kind, title, created_at, updated_at, archived_at)
     VALUES (?, ?, ?, 'agreement', 'Rules', 1, 1, ?)`,
    [id, orgId, mode, archivedAt],
  );
  return id;
}
