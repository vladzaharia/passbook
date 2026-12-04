import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type {
  PracticeProgress,
  PracticeRound,
  PracticeSignOff,
} from '../../../shared/contracts/scan-practice.ts';
import { all, first, type SqlValue, stmt } from '../../platform/db.ts';
import { afterCursorSql, staffNameMatch } from './repo-staff-page.ts';
import type { TrainingFilter } from './training-dto.ts';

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
}

const PROGRESS_COLUMNS =
  'staff_id, round, state, run, current_step, chapter, steps_done, kit_edition, practised_at, updated_at';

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

export async function getProgress(
  db: Db,
  staffId: string,
  round: PracticeRound,
): Promise<PracticeProgress | null> {
  const r = await first<ProgressRaw>(
    db,
    `SELECT ${PROGRESS_COLUMNS} FROM scan_training_progress WHERE staff_id = ? AND round = ?`,
    [staffId, round],
  );
  return r ? toProgress(r) : null;
}

export async function listProgress(db: Db, staffId: string): Promise<PracticeProgress[]> {
  const rows = await all<ProgressRaw>(
    db,
    `SELECT ${PROGRESS_COLUMNS} FROM scan_training_progress WHERE staff_id = ? ORDER BY round`,
    [staffId],
  );
  return rows.map(toProgress);
}

export const saveProgress = (db: Db, p: PracticeProgress): Promise<unknown> =>
  stmt(
    db,
    `INSERT INTO scan_training_progress (${PROGRESS_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (staff_id, round) DO UPDATE SET state = excluded.state, run = excluded.run,
       current_step = excluded.current_step, chapter = excluded.chapter, steps_done = excluded.steps_done,
       kit_edition = excluded.kit_edition, practised_at = excluded.practised_at, updated_at = excluded.updated_at`,
    [
      p.staffId,
      p.round,
      p.state,
      p.run,
      p.currentStep,
      p.chapter,
      JSON.stringify(p.stepsDone),
      p.kitEdition,
      p.practisedAt,
      p.updatedAt,
    ],
  ).run();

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

export async function listSignOffs(db: Db, staffIds: readonly string[]): Promise<SignOffRow[]> {
  if (!staffIds.length) return [];
  const rows = await all<SignOffRaw>(
    db,
    `SELECT s.staff_id, s.round, s.signed_off_by, s.signed_off_at, u.name AS by_name
     FROM scan_training_signoffs s LEFT JOIN users u ON u.id = s.signed_off_by
     WHERE s.staff_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(staffIds)],
  );
  return rows.map(toSignOff);
}

export async function listProgressFor(
  db: Db,
  staffIds: readonly string[],
): Promise<PracticeProgress[]> {
  if (!staffIds.length) return [];
  const rows = await all<ProgressRaw>(
    db,
    `SELECT ${PROGRESS_COLUMNS} FROM scan_training_progress
     WHERE staff_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(staffIds)],
  );
  return rows.map(toProgress);
}

const roundsJson = (rounds: readonly PracticeRound[]) => JSON.stringify(rounds);

export const signOffStatements = (
  db: Db,
  staffId: string,
  rounds: readonly PracticeRound[],
  by: string,
  now: number,
): D1PreparedStatement[] =>
  rounds.map((round) =>
    stmt(
      db,
      `INSERT INTO scan_training_signoffs (staff_id, round, signed_off_by, signed_off_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (staff_id, round) DO UPDATE SET signed_off_by = excluded.signed_off_by, signed_off_at = excluded.signed_off_at`,
      [staffId, round, by, now],
    ),
  );

export const undoSignOffStatement = (
  db: Db,
  staffId: string,
  rounds: readonly PracticeRound[],
): D1PreparedStatement =>
  stmt(
    db,
    'DELETE FROM scan_training_signoffs WHERE staff_id = ? AND round IN (SELECT value FROM json_each(?))',
    [staffId, roundsJson(rounds)],
  );

export const resetProgressStatement = (
  db: Db,
  staffId: string,
  rounds: readonly PracticeRound[],
): D1PreparedStatement =>
  stmt(
    db,
    'DELETE FROM scan_training_progress WHERE staff_id = ? AND round IN (SELECT value FROM json_each(?))',
    [staffId, roundsJson(rounds)],
  );

export interface TrainingStaffRaw {
  id: string;
  name: string;
  role: ScanRole;
  disabled_at: number | null;
}

/** A round the person's role needs, or kiosk once any progress exists for it. */
const NEEDED_SQL: Record<PracticeRound, string> = {
  scanner: '1',
  desk: "st.role IN ('desk', 'manager')",
  approval: "st.role = 'manager'",
  kiosk:
    "EXISTS (SELECT 1 FROM scan_training_progress k WHERE k.staff_id = st.id AND k.round = 'kiosk')",
};
const ROUND_ORDER = ['scanner', 'desk', 'approval', 'kiosk'] as const;

function filterSql(filter: TrainingFilter | undefined): string {
  if (!filter) return '';
  const table =
    filter === 'not_practised'
      ? "scan_training_progress WHERE state = 'practised'"
      : 'scan_training_signoffs WHERE 1';
  const open = ROUND_ORDER.map(
    (r) =>
      `(${NEEDED_SQL[r]} AND NOT EXISTS (SELECT 1 FROM ${table} AND staff_id = st.id AND round = '${r}'))`,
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
     WHERE st.org_id = ? AND ${match.sql} ${after.sql} ${filterSql(page.filter)}
     ORDER BY (st.disabled_at IS NOT NULL), st.name COLLATE NOCASE, st.id LIMIT ?`,
    params,
  );
}
