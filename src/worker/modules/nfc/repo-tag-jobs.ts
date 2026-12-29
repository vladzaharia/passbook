import type { Mode } from '../../../shared/contracts/common.ts';
import {
  TAG_JOB_IDLE_MS,
  TAG_JOB_MAX_MS,
  TAG_JOB_PENDING_MS,
  type TagJob,
  type TagJobKind,
  type TagJobState,
} from '../../../shared/contracts/nfc-tag-jobs.ts';
import { all, first } from '../../platform/db.ts';

type Db = D1Database;
type Lock = 'none' | 'password' | 'permanent';

export interface JobRow {
  id: string;
  orgId: string;
  mode: Mode;
  kind: TagJobKind;
  state: TagJobState;
  scannerId: string;
  createdByType: 'user' | 'api_key';
  createdById: string;
  createdByName: string;
  creatorEpoch: string;
  passId: string | null;
  tagId: string | null;
  binding: 'pass' | 'user' | null;
  lock: Lock;
  targetCount: number;
  compact: boolean;
  doneCount: number;
  takeOver: boolean;
  createdAt: number;
  shownAt: number | null;
  lastDeviceAt: number | null;
  endedAt: number | null;
  endedBy: 'creator' | 'device' | 'system' | null;
  errorCode: string | null;
  /** A `key` job's page keyset; null for the other kinds. */
  keysetId: string | null;
  scannerName: string;
}

interface Raw {
  id: string;
  org_id: string;
  mode: Mode;
  kind: TagJobKind;
  state: TagJobState;
  scanner_id: string;
  created_by_type: 'user' | 'api_key';
  created_by_id: string;
  created_by_name: string;
  creator_epoch: string;
  pass_id: string | null;
  tag_id: string | null;
  binding: 'pass' | 'user' | null;
  lock: Lock;
  target_count: number;
  compact: number;
  done_count: number;
  take_over: number;
  created_at: number;
  shown_at: number | null;
  last_device_at: number | null;
  ended_at: number | null;
  ended_by: 'creator' | 'device' | 'system' | null;
  error_code: string | null;
  keyset_id: string | null;
  scanner_name: string;
}

const SELECT = `SELECT j.id, j.org_id, j.mode, j.kind, j.state, j.scanner_id, j.created_by_type, j.created_by_id,
    j.created_by_name, j.creator_epoch, j.pass_id, j.tag_id, j.binding, j.lock, j.target_count, j.done_count,
    j.compact, j.take_over, j.created_at, j.shown_at, j.last_device_at, j.ended_at, j.ended_by, j.error_code, j.keyset_id,
    s.name AS scanner_name
  FROM nfc_tag_jobs j JOIN scanners s ON s.id = j.scanner_id`;

const toRow = (r: Raw): JobRow => ({
  id: r.id,
  orgId: r.org_id,
  mode: r.mode,
  kind: r.kind,
  state: r.state,
  scannerId: r.scanner_id,
  createdByType: r.created_by_type,
  createdById: r.created_by_id,
  createdByName: r.created_by_name,
  creatorEpoch: r.creator_epoch,
  passId: r.pass_id,
  tagId: r.tag_id,
  binding: r.binding,
  lock: r.lock,
  targetCount: r.target_count,
  compact: r.compact === 1,
  doneCount: r.done_count,
  takeOver: r.take_over === 1,
  createdAt: r.created_at,
  shownAt: r.shown_at,
  lastDeviceAt: r.last_device_at,
  endedAt: r.ended_at,
  endedBy: r.ended_by,
  errorCode: r.error_code,
  keysetId: r.keyset_id,
  scannerName: r.scanner_name,
});

/** A job of this org and mode by id; any other tenant's or mode's reads as none. */
export async function jobRow(
  db: Db,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<JobRow | null> {
  const r = await first<Raw>(db, `${SELECT} WHERE j.id = ? AND j.org_id = ? AND j.mode = ?`, [
    id,
    orgId,
    mode,
  ]);
  return r ? toRow(r) : null;
}

/** The org, kind and pass of a job by id alone: the Console route needs the org to prove authority before it reads the job. */
export async function jobScopeOf(
  db: Db,
  id: string,
): Promise<{ orgId: string; kind: TagJobKind; passId: string | null } | null> {
  const r = await first<{ org_id: string; kind: TagJobKind; pass_id: string | null }>(
    db,
    'SELECT org_id, kind, pass_id FROM nfc_tag_jobs WHERE id = ?',
    [id],
  );
  return r ? { orgId: r.org_id, kind: r.kind, passId: r.pass_id } : null;
}

/** The scanner is a live scan device of this org and mode: not revoked, still of the scan role. */
export async function scanDeviceLive(
  db: Db,
  orgId: string,
  mode: Mode,
  scannerId: string,
): Promise<boolean> {
  const r = await first<{ ok: number }>(
    db,
    `SELECT 1 AS ok FROM scanners WHERE id = ? AND org_id = ? AND mode = ? AND kind = 'device'
       AND device_role = 'scan' AND revoked_at IS NULL`,
    [scannerId, orgId, mode],
  );
  return r !== null;
}

/**
 * SQL: the live job row `j` has not lapsed at `?` (one bind: now). The same rule as `jobExpiresAt`: 90 s unshown,
 * then 120 s since the device, never past 15 min.
 */
export const jobUnlapsedSql = (j: string): string =>
  `(${j}.state IN ('pending', 'active') AND (CASE WHEN ${j}.shown_at IS NULL
      THEN MIN(${j}.created_at + ${TAG_JOB_PENDING_MS}, ${j}.created_at + ${TAG_JOB_MAX_MS})
      ELSE MIN(COALESCE(${j}.last_device_at, ${j}.shown_at) + ${TAG_JOB_IDLE_MS}, ${j}.created_at + ${TAG_JOB_MAX_MS})
    END) > ?)`;

/** The device's live job (`pending` or `active`), if any; it may be past its expiry until it is settled. */
export async function liveJobOf(
  db: Db,
  orgId: string,
  mode: Mode,
  scannerId: string,
): Promise<JobRow | null> {
  const r = await first<Raw>(
    db,
    `${SELECT} WHERE j.org_id = ? AND j.mode = ? AND j.scanner_id = ? AND j.state IN ('pending', 'active')`,
    [orgId, mode, scannerId],
  );
  return r ? toRow(r) : null;
}

/** The live job of each device, read once (D1 caps the parameters, so ids go in chunks of 50). */
export async function liveJobsOf(
  db: Db,
  orgId: string,
  mode: Mode,
  scannerIds: readonly string[],
): Promise<JobRow[]> {
  const rows: JobRow[] = [];
  for (let i = 0; i < scannerIds.length; i += 50) {
    const ids = scannerIds.slice(i, i + 50);
    const found = await all<Raw>(
      db,
      `${SELECT} WHERE j.org_id = ? AND j.mode = ? AND j.state IN ('pending', 'active')
        AND j.scanner_id IN (${ids.map(() => '?').join(', ')})`,
      [orgId, mode, ...ids],
    );
    rows.push(...found.map(toRow));
  }
  return rows;
}

/** When a live job lapses: 90 s unshown, then 120 s without the device, never past 15 min. */
export function jobExpiresAt(job: Pick<JobRow, 'createdAt' | 'shownAt' | 'lastDeviceAt'>): number {
  const cap = job.createdAt + TAG_JOB_MAX_MS;
  if (job.shownAt === null) return Math.min(job.createdAt + TAG_JOB_PENDING_MS, cap);
  return Math.min((job.lastDeviceAt ?? job.shownAt) + TAG_JOB_IDLE_MS, cap);
}

/** The terminal state a lapsed job takes: `failed` once an item opened and the target was not reached. */
export async function lapsedState(db: Db, job: JobRow): Promise<'expired' | 'failed' | 'done'> {
  if (job.doneCount >= job.targetCount) return 'done';
  const r = await first<{ n: number }>(
    db,
    `SELECT (SELECT count(*) FROM nfc_tag_writes w WHERE w.job_id = ?1 AND w.org_id = ?2) +
            (SELECT count(*) FROM nfc_tag_programs p WHERE p.job_id = ?1 AND p.org_id = ?2) AS n`,
    [job.id, job.orgId],
  );
  return (r?.n ?? 0) > 0 ? 'failed' : 'expired';
}

type Item = NonNullable<TagJob['lastItem']>;

/** What a job shows beyond its row: the pass title, tag hints, the newest item. */
export interface JobFacts {
  passTitle: string | null;
  holderName: string | null;
  tagHint: string | null;
  hints: string[];
  lastItem: Item | null;
}

export async function jobFacts(db: Db, job: JobRow): Promise<JobFacts> {
  const org = job.orgId;
  const pass = job.passId
    ? await first<{ title: string | null; holder: string | null }>(
        db,
        `SELECT p.display_title AS title, u.name AS holder FROM passes p
         LEFT JOIN users u ON u.id = p.owner_user_id WHERE p.id = ? AND p.org_id = ?`,
        [job.passId, org],
      )
    : null;
  const tag = job.tagId
    ? await first<{ hint: string }>(db, 'SELECT hint FROM nfc_tags WHERE id = ? AND org_id = ?', [
        job.tagId,
        org,
      ])
    : null;
  const hints = await all<{ hint: string }>(
    db,
    "SELECT hint FROM nfc_tag_writes WHERE job_id = ? AND org_id = ? AND state = 'completed' ORDER BY created_at, id LIMIT 50",
    [job.id, org],
  );
  const write = await first<{
    state: Item['state'];
    refusal: string | null;
    at: number;
  }>(
    db,
    'SELECT state, refusal, updated_at AS at FROM nfc_tag_writes WHERE job_id = ? AND org_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
    [job.id, org],
  );
  const program = await first<{
    state: string;
    error_code: string | null;
    at: number;
  }>(
    db,
    'SELECT state, error_code, updated_at AS at FROM nfc_tag_programs WHERE job_id = ? AND org_id = ? ORDER BY created_at DESC, id DESC LIMIT 1',
    [job.id, org],
  );
  return {
    passTitle: pass?.title ?? null,
    holderName: pass?.holder ?? null,
    tagHint: tag?.hint ?? null,
    hints: hints.map((h) => h.hint),
    lastItem: newestItem(write, program),
  };
}

function newestItem(
  write: { state: Item['state']; refusal: string | null; at: number } | null,
  program: { state: string; error_code: string | null; at: number } | null,
): Item | null {
  if (program && (!write || program.at > write.at)) {
    const state: Item['state'] =
      program.state === 'programmed'
        ? 'completed'
        : program.state === 'started' || program.state === 'scripted'
          ? 'started'
          : 'aborted';
    return {
      via: 'program',
      state,
      reason: state === 'aborted' ? 'failed' : null,
      errorCode: (program.error_code ?? null) as Item['errorCode'],
      at: program.at,
    };
  }
  if (!write) return null;
  return {
    via: 'write',
    state: write.state,
    reason: write.state === 'aborted' || write.state === 'expired' ? 'failed' : null,
    errorCode: (write.refusal ?? null) as Item['errorCode'],
    at: write.at,
  };
}

/** The job still takes work: pending or active. */
export const isLiveJob = (job: Pick<JobRow, 'state'>): boolean =>
  job.state === 'pending' || job.state === 'active';

/** The `tag_ref` of one of the org's tags, or null. */
export async function tagRefOfTag(
  db: Db,
  orgId: string,
  mode: Mode,
  tagId: string,
): Promise<string | null> {
  const r = await first<{ tag_ref: string }>(
    db,
    'SELECT tag_ref FROM nfc_tags WHERE id = ? AND org_id = ? AND mode = ?',
    [tagId, orgId, mode],
  );
  return r?.tag_ref ?? null;
}
