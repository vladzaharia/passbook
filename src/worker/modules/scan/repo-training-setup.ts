import { first, stmt } from '../../platform/db.ts';

export interface TrainingSetupRow {
  session_id: string;
  org_id: string;
  setup: string;
  controls: string;
  printed_edition: string | null;
  updated_at: number;
  updated_by: string;
}

const COLS = 'session_id,org_id,setup,controls,printed_edition,updated_at,updated_by';

export const trainingSetupRow = (db: D1Database, orgId: string, sessionId: string) =>
  first<TrainingSetupRow>(
    db,
    `SELECT ${COLS} FROM scan_training_setups WHERE org_id=? AND session_id=?`,
    [orgId, sessionId],
  );

/** The org's most recent controls in this mode, for a session that has none yet. */
export const latestControls = (db: D1Database, orgId: string, mode: string) =>
  first<{ controls: string }>(
    db,
    `SELECT t.controls FROM scan_training_setups t
     JOIN scanning_sessions s ON s.id=t.session_id AND s.org_id=t.org_id
     WHERE t.org_id=? AND s.mode=? ORDER BY t.updated_at DESC LIMIT 1`,
    [orgId, mode],
  );

export const upsertTrainingSetup = (db: D1Database, row: TrainingSetupRow) =>
  stmt(
    db,
    `INSERT INTO scan_training_setups (${COLS}) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT (session_id) DO UPDATE SET setup=excluded.setup, controls=excluded.controls,
       printed_edition=excluded.printed_edition, updated_at=excluded.updated_at, updated_by=excluded.updated_by
     WHERE org_id=excluded.org_id`,
    [
      row.session_id,
      row.org_id,
      row.setup,
      row.controls,
      row.printed_edition,
      row.updated_at,
      row.updated_by,
    ],
  );
