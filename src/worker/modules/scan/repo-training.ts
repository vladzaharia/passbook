import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type {
  PracticeProgress,
  PracticeRound,
  PracticeSignOff,
} from '../../../shared/contracts/scan-practice.ts';
import { PRACTICE_ROUND_IDS } from '../../../shared/contracts/scan-practice.ts';
import type { TrainingFilter } from '../../../shared/contracts/scan-training-progress.ts';
import { all, first, type SqlValue, stmt } from '../../platform/db.ts';
import { afterCursorSql, staffNameMatch } from './repo-staff-page.ts';
import { NEEDED_BY } from './training-progress.ts';

type Db = D1Database;

interface ProgressRaw {
  staff_id: string;
  round: PracticeRound;
  state: PracticeProgress['state'];
  run: PracticeProgress['run'];
  current_step: string | null;
  chapter: string | null;
  steps_done: string;
  kit_edition: string | null;
  practised_at: number | null;
  updated_at: number;
  version: number;
}

const PROGRESS_COLUMNS =
  'staff_id, round, state, run, current_step, chapter, steps_done, kit_edition, practised_at, updated_at';

/** The person is in this org: every query below carries it, so no id from another org reaches a row. */
const IN_ORG = 'staff_id IN (SELECT id FROM scan_staff WHERE org_id = ?)';

function stepsOf(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

export const toProgress = (r: ProgressRaw): PracticeProgress => ({
  staffId: r.staff_id,
  round: r.round,
  state: r.state,
  run: r.run,
  currentStep: r.current_step,
  chapter: r.chapter,
  stepsDone: stepsOf(r.steps_done),
  kitEdition: r.kit_edition,
  practisedAt: r.practised_at,
  updatedAt: r.updated_at,
});

/** The stored progress and the version a write must still find. */
export async function getProgress(
  db: Db,
  orgId: string,
  staffId: string,
  round: PracticeRound,
): Promise<{ progress: PracticeProgress; version: number } | null> {
  const r = await first<ProgressRaw>(
    db,
    `SELECT ${PROGRESS_COLUMNS}, version FROM scan_training_progress WHERE staff_id = ? AND round = ? AND ${IN_ORG}`,
    [staffId, round, orgId],
  );
  return r ? { progress: toProgress(r), version: r.version } : null;
}

export async function listProgress(
  db: Db,
  orgId: string,
  staffId: string,
): Promise<PracticeProgress[]> {
  const rows = await all<ProgressRaw>(
    db,
    `SELECT ${PROGRESS_COLUMNS} FROM scan_training_progress WHERE staff_id = ? AND ${IN_ORG} ORDER BY round`,
    [staffId, orgId],
  );
  return rows.map(toProgress);
}

/**
 * Writes the progress only if the row still has the version the caller read (null: still no row), and
 * returns whether it did. Practised never goes back in SQL: the state and its time stay once set.
 */
export async function saveProgress(
  db: Db,
  orgId: string,
  p: PracticeProgress,
  version: number | null,
): Promise<boolean> {
  const values: SqlValue[] = [
    p.state,
    p.run,
    p.currentStep,
    p.chapter,
    JSON.stringify(p.stepsDone),
    p.kitEdition,
    p.practisedAt,
    p.updatedAt,
  ];
  const result =
    version === null
      ? await stmt(
          db,
          `INSERT INTO scan_training_progress (staff_id, round, state, run, current_step, chapter, steps_done, kit_edition, practised_at, updated_at, version)
           SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0 FROM scan_staff WHERE id = ? AND org_id = ?
           ON CONFLICT (staff_id, round) DO NOTHING`,
          [p.round, ...values, p.staffId, orgId],
        ).run()
      : await stmt(
          db,
          `UPDATE scan_training_progress SET
             state = CASE WHEN state = 'practised' THEN 'practised' ELSE ? END,
             run = ?, current_step = ?, chapter = ?, steps_done = ?, kit_edition = ?,
             practised_at = COALESCE(practised_at, ?), updated_at = ?, version = version + 1
           WHERE staff_id = ? AND round = ? AND version = ? AND ${IN_ORG}`,
          [...values, p.staffId, p.round, version, orgId],
        ).run();
  return result.meta.changes > 0;
}

export interface SignOffRow extends PracticeSignOff {
  byName: string | null;
}

interface SignOffRaw {
  staff_id: string;
  round: PracticeRound;
  signed_off_by: string;
  signed_off_at: number;
  by_name: string | null;
}

const toSignOff = (r: SignOffRaw): SignOffRow => ({
  staffId: r.staff_id,
  round: r.round,
  signedOffBy: r.signed_off_by,
  signedOffAt: r.signed_off_at,
  byName: r.by_name,
});

export async function listSignOffs(
  db: Db,
  orgId: string,
  staffIds: readonly string[],
): Promise<SignOffRow[]> {
  if (!staffIds.length) return [];
  const rows = await all<SignOffRaw>(
    db,
    `SELECT s.staff_id, s.round, s.signed_off_by, s.signed_off_at, u.name AS by_name
     FROM scan_training_signoffs s LEFT JOIN users u ON u.id = s.signed_off_by
     WHERE s.staff_id IN (SELECT value FROM json_each(?))
       AND s.staff_id IN (SELECT id FROM scan_staff WHERE org_id = ?)`,
    [JSON.stringify(staffIds), orgId],
  );
  return rows.map(toSignOff);
}

export async function listProgressFor(
  db: Db,
  orgId: string,
  staffIds: readonly string[],
): Promise<PracticeProgress[]> {
  if (!staffIds.length) return [];
  const rows = await all<ProgressRaw>(
    db,
    `SELECT ${PROGRESS_COLUMNS} FROM scan_training_progress
     WHERE staff_id IN (SELECT value FROM json_each(?)) AND ${IN_ORG}`,
    [JSON.stringify(staffIds), orgId],
  );
  return rows.map(toProgress);
}

const roundsJson = (rounds: readonly PracticeRound[]) => JSON.stringify(rounds);

export const signOffStatements = (
  db: Db,
  orgId: string,
  staffId: string,
  rounds: readonly PracticeRound[],
  by: string,
  now: number,
): D1PreparedStatement[] =>
  rounds.map((round) =>
    stmt(
      db,
      `INSERT INTO scan_training_signoffs (staff_id, round, signed_off_by, signed_off_at)
       SELECT id, ?, ?, ? FROM scan_staff WHERE id = ? AND org_id = ?
       ON CONFLICT (staff_id, round) DO UPDATE SET signed_off_by = excluded.signed_off_by, signed_off_at = excluded.signed_off_at`,
      [round, by, now, staffId, orgId],
    ),
  );

export const undoSignOffStatement = (
  db: Db,
  orgId: string,
  staffId: string,
  rounds: readonly PracticeRound[],
): D1PreparedStatement =>
  stmt(
    db,
    `DELETE FROM scan_training_signoffs WHERE staff_id = ? AND round IN (SELECT value FROM json_each(?)) AND ${IN_ORG}`,
    [staffId, roundsJson(rounds), orgId],
  );

export const resetProgressStatement = (
  db: Db,
  orgId: string,
  staffId: string,
  rounds: readonly PracticeRound[],
): D1PreparedStatement =>
  stmt(
    db,
    `DELETE FROM scan_training_progress WHERE staff_id = ? AND round IN (SELECT value FROM json_each(?)) AND ${IN_ORG}`,
    [staffId, roundsJson(rounds), orgId],
  );

export interface TrainingStaffRaw {
  id: string;
  name: string;
  role: ScanRole;
  disabled_at: number | null;
}

/** A round the person's role needs: the same table as `neededRounds`, so a row and its filter agree. */
const NEEDED_SQL = (round: PracticeRound): string => {
  const roles = NEEDED_BY[round];
  return roles.length ? `st.role IN (${roles.map((r) => `'${r}'`).join(', ')})` : '0';
};

function filterSql(filter: TrainingFilter | undefined): string {
  if (!filter) return '';
  const table =
    filter === 'not_practised'
      ? "scan_training_progress WHERE state = 'practised'"
      : 'scan_training_signoffs WHERE 1';
  const open = PRACTICE_ROUND_IDS.map(
    (r) =>
      `(${NEEDED_SQL(r)} AND NOT EXISTS (SELECT 1 FROM ${table} AND staff_id = st.id AND round = '${r}'))`,
  );
  return `AND st.disabled_at IS NULL AND (${open.join(' OR ')})`;
}

/** One page of an org's staff in the Staff tab's order, with the Trained filter applied. */
export async function trainingStaffPage(
  db: Db,
  orgId: string,
  page: {
    q?: string | undefined;
    limit: number;
    filter?: TrainingFilter | undefined;
    cursor?: Parameters<typeof afterCursorSql>[0];
  },
): Promise<TrainingStaffRaw[]> {
  const match = staffNameMatch(page.q);
  const after = afterCursorSql(page.cursor);
  const params: SqlValue[] = [orgId, ...match.params, ...after.params, page.limit + 1];
  return all<TrainingStaffRaw>(
    db,
    `SELECT st.id, st.name, st.role, st.disabled_at FROM scan_staff st
     WHERE st.org_id = ? AND st.practice = 0 AND ${match.sql} ${after.sql} ${filterSql(page.filter)}
     ORDER BY (st.disabled_at IS NOT NULL), st.name COLLATE NOCASE, st.id LIMIT ?`,
    params,
  );
}
