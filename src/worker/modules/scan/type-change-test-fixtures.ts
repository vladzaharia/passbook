import { run } from '../../platform/db.ts';

export interface SeededChange {
  from: string;
  to: string;
  at: number;
  epochBefore?: number;
  contactBefore?: number | null;
}

/**
 * A history row for a scanner built with `makeScanner`, which has no session. The tenant trigger wants a
 * session and a device row at insert, so both exist for that one statement and go again: the scanner keeps
 * the settings it was made with.
 */
export async function seedTypeChange(
  db: D1Database,
  scanner: { id: string; orgId: string; mode?: string },
  c: SeededChange,
): Promise<string> {
  const mode = scanner.mode ?? 'live';
  const sessionId = `seed-session-${scanner.id}`;
  const id = `chg-${scanner.id}-${c.at}`;
  await run(
    db,
    `INSERT INTO scanning_sessions (id, org_id, mode, name, settings, time_zone, created_at, updated_at)
     VALUES (?, ?, ?, 'seed', '{}', 'UTC', ?, ?)`,
    [sessionId, scanner.orgId, mode, c.at, c.at],
  );
  await run(
    db,
    'INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode) VALUES (?, ?, ?, ?)',
    [scanner.id, sessionId, scanner.orgId, mode],
  );
  await run(
    db,
    `INSERT INTO scanner_type_changes (id, org_id, mode, scanner_id, session_id, from_type, to_type, epoch_before, contact_before, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      scanner.orgId,
      mode,
      scanner.id,
      sessionId,
      c.from,
      c.to,
      c.epochBefore ?? 0,
      c.contactBefore ?? null,
      c.at,
    ],
  );
  await run(db, 'DELETE FROM scanning_devices WHERE scanner_id = ?', [scanner.id]);
  await run(db, 'DELETE FROM scanning_sessions WHERE id = ?', [sessionId]);
  return id;
}
