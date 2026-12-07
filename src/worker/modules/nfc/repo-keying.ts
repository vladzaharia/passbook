import type { Mode } from '../../../shared/contracts/common.ts';
import { TAG_JOB_STARTS_PER_TAG } from '../../../shared/contracts/nfc-tag-jobs-core.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { tenantSql } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';

export const KEYING_STATUS = ['started', 'keyed', 'failed', 'replaced'] as const;
/** Device keyings one scanner may start in 24 hours; the 201st is refused. */
export const KEYING_DAILY_CAP = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface KeyingRow {
  id: string;
  orgId: string;
  mode: Mode;
  tagRef: string;
  hint: string;
  tagId: string | null;
  via: 'device' | 'station' | 'supplier';
  scannerId: string | null;
  apiKeyId: string | null;
  transport: 'builtin' | 'usb' | 'bluetooth' | null;
  jobId: string | null;
  creatorId: string | null;
  keysetId: string | null;
  programId: string | null;
  challenge: string | null;
  part2Sha256: string | null;
  attempts: number;
  status: (typeof KEYING_STATUS)[number];
  startedAt: number;
  expiresAt: number;
  keyedAt: number | null;
}

interface Raw {
  id: string;
  org_id: string;
  mode: Mode;
  tag_ref: string;
  hint: string;
  tag_id: string | null;
  via: KeyingRow['via'];
  scanner_id: string | null;
  api_key_id: string | null;
  transport: KeyingRow['transport'];
  job_id: string | null;
  creator_id: string | null;
  keyset_id: string | null;
  program_id: string | null;
  challenge: string | null;
  part2_sha256: string | null;
  attempts: number;
  status: KeyingRow['status'];
  started_at: number;
  expires_at: number;
  keyed_at: number | null;
}

const COLUMNS = `id, org_id, mode, tag_ref, hint, tag_id, via, scanner_id, api_key_id, transport, job_id, creator_id,
  keyset_id, program_id, challenge, part2_sha256, attempts, status, started_at, expires_at, keyed_at`;

const rowOf = (r: Raw): KeyingRow => ({
  id: r.id,
  orgId: r.org_id,
  mode: r.mode,
  tagRef: r.tag_ref,
  hint: r.hint,
  tagId: r.tag_id,
  via: r.via,
  scannerId: r.scanner_id,
  apiKeyId: r.api_key_id,
  transport: r.transport,
  jobId: r.job_id,
  creatorId: r.creator_id,
  keysetId: r.keyset_id,
  programId: r.program_id,
  challenge: r.challenge,
  part2Sha256: r.part2_sha256,
  attempts: r.attempts,
  status: r.status,
  startedAt: r.started_at,
  expiresAt: r.expires_at,
  keyedAt: r.keyed_at,
});

/** A keying row of this tenant; another tenant's id reads as no row. */
export async function keyingById(
  db: D1Database,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<KeyingRow | null> {
  const r = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM nfc_tag_keying WHERE id = ? AND org_id = ? AND mode = ?`,
    [id, orgId, mode],
  );
  return r && rowOf(r);
}

/** The job's row for this tag that is still `started` inside its window: the same start again reuses it. */
export async function openKeyingOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  jobId: string,
  tagRef: string,
  now: number,
): Promise<KeyingRow | null> {
  const r = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM nfc_tag_keying WHERE org_id = ? AND mode = ? AND job_id = ? AND tag_ref = ?
       AND status = 'started' AND program_id IS NULL AND expires_at > ? ORDER BY started_at DESC, id DESC LIMIT 1`,
    [orgId, mode, jobId, tagRef, now],
  );
  return r && rowOf(r);
}

/** How many keyings this job has made for this tag, failed or not. */
export async function keyingCountOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  jobId: string,
  tagRef: string,
): Promise<number> {
  const r = await first<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM nfc_tag_keying WHERE org_id = ? AND mode = ? AND job_id = ? AND tag_ref = ?',
    [orgId, mode, jobId, tagRef],
  );
  return r?.n ?? 0;
}

/** The keying a program was bound to, in any state: a result retried after the commit still finds it. */
export async function keyingOfProgram(
  db: D1Database,
  orgId: string,
  mode: Mode,
  programId: string,
): Promise<KeyingRow | null> {
  const r = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM nfc_tag_keying WHERE org_id = ? AND mode = ? AND program_id = ? ORDER BY (status IN ('failed', 'replaced')), started_at DESC, id DESC LIMIT 1`,
    [orgId, mode, programId],
  );
  return r && rowOf(r);
}

export async function keyingByProgram(
  db: D1Database,
  orgId: string,
  mode: Mode,
  programId: string,
): Promise<KeyingRow | null> {
  const r = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM nfc_tag_keying WHERE org_id = ? AND mode = ? AND program_id = ? AND status = 'started'`,
    [orgId, mode, programId],
  );
  return r && rowOf(r);
}

export interface NewKeying {
  id: string;
  tagRef: string;
  hint: string;
  scannerId: string;
  transport: 'builtin' | 'usb';
  jobId: string;
  creatorId: string;
  keysetId: string;
  now: number;
  expiresAt: number;
}

/**
 * The device keying row, `started`. The cap is counted in the same statement that inserts: the 201st row of the
 * scanner in 24 hours inserts nothing (the caller reads zero rows as the cap).
 */
export function insertKeying(g: Grant, k: NewKeying): GrantedStatement {
  const row = {
    id: k.id,
    tag_ref: k.tagRef,
    hint: k.hint,
    via: 'device',
    scanner_id: k.scannerId,
    transport: k.transport,
    job_id: k.jobId,
    creator_id: k.creatorId,
    keyset_id: k.keysetId,
    attempts: 0,
    status: 'started',
    started_at: k.now,
    expires_at: k.expiresAt,
  };
  return g.insertSelect('nfc_tag_keying', Object.keys(row), Object.values(row), {
    returning: ['id'],
    when: [
      tenantSql(
        `(SELECT COUNT(*) FROM nfc_tag_keying k WHERE k.org_id = {org} AND k.mode = {mode}
           AND k.scanner_id = ? AND k.via = 'device' AND k.started_at > ?) < ?`,
        [k.scannerId, k.now - DAY_MS, KEYING_DAILY_CAP],
      ),
      tenantSql(
        `(SELECT COUNT(*) FROM nfc_tag_keying k WHERE k.org_id = {org} AND k.mode = {mode}
           AND k.job_id = ? AND k.tag_ref = ?) < ?`,
        [k.jobId, k.tagRef, TAG_JOB_STARTS_PER_TAG],
      ),
    ],
  });
}

/** The keyset facts a key job needs, read once at create and again at every step. */
export interface PageKeyset {
  id: string;
  perTag: boolean;
  programmable: boolean;
  disabled: boolean;
  pageKeying: boolean;
  /** A station key is bound to it (`api_key_keysets`). */
  bound: boolean;
}

export async function pageKeysetOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  id: string,
): Promise<PageKeyset | null> {
  const r = await first<{
    id: string;
    per_tag: number;
    programmable: number;
    disabled_at: number | null;
    page_keying: number;
    bound: number;
  }>(
    db,
    `SELECT s.id, s.per_tag, s.programmable, s.disabled_at, s.page_keying,
       EXISTS (SELECT 1 FROM api_key_keysets b WHERE b.keyset_id = s.id) AS bound
       FROM nfc_tag_keysets s WHERE s.id = ? AND s.org_id = ? AND s.mode = ?`,
    [id, orgId, mode],
  );
  return (
    r && {
      id: r.id,
      perTag: r.per_tag === 1,
      programmable: r.programmable === 1,
      disabled: r.disabled_at !== null,
      pageKeying: r.page_keying === 1,
      bound: r.bound === 1,
    }
  );
}

/** The org's only live page-keying keyset in this mode, when a create names none. */
export async function onlyPageKeyset(
  db: D1Database,
  orgId: string,
  mode: Mode,
): Promise<string | null> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT id FROM nfc_tag_keysets WHERE org_id = ? AND mode = ? AND page_keying = 1 AND disabled_at IS NULL LIMIT 2`,
    [orgId, mode],
  );
  return rows.length === 1 ? (rows[0]?.id ?? null) : null;
}

/** Started rows past their window with no program: the sweep fails them. They still count toward the cap. */
export async function lapsedKeyings(
  db: D1Database,
  now: number,
  limit: number,
): Promise<{ id: string; orgId: string; mode: Mode }[]> {
  const rows = await all<{ id: string; org_id: string; mode: Mode }>(
    db,
    `SELECT id, org_id, mode FROM nfc_tag_keying WHERE status = 'started' AND program_id IS NULL AND expires_at <= ?
       ORDER BY expires_at LIMIT ?`,
    [now, limit],
  );
  return rows.map((r) => ({ id: r.id, orgId: r.org_id, mode: r.mode }));
}

/** A `started` keying to `failed`, or to `keyed` with its tag; a row that moved matches nothing. */
export function moveKeying(
  g: Grant,
  id: string,
  to: { status: 'failed' } | { status: 'keyed'; tagId: string; at: number },
): GrantedStatement {
  return g.update('nfc_tag_keying', {
    set:
      to.status === 'keyed'
        ? { status: 'keyed', tag_id: to.tagId, keyed_at: to.at }
        : { status: 'failed' },
    where: { id, status: 'started' },
    returning: ['id'],
  });
}

/** The program's bind, written with the attempt that carries it. */
export function bindKeying(
  g: Grant,
  id: string,
  bind: { programId: string; challenge: string; part2Sha256: string; expiresAt: number },
  /** The program already bound (a resume), or null for the first bind. */
  from: string | null,
): GrantedStatement {
  return g.update('nfc_tag_keying', {
    set: {
      program_id: bind.programId,
      challenge: bind.challenge,
      part2_sha256: bind.part2Sha256,
      expires_at: bind.expiresAt,
    },
    inc: ['attempts'],
    where: { id, status: 'started', program_id: from },
    returning: ['id'],
  });
}

/** Active tags whose current keying record is this device: what a revoke or replace leaves exposed. */
export async function keyedTagCount(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
): Promise<number> {
  const r = await first<{ n: number }>(
    db,
    `SELECT count(*) AS n FROM nfc_tag_keying k JOIN nfc_tags t ON t.id = k.tag_id
     WHERE k.org_id = ? AND k.mode = ? AND k.scanner_id = ? AND k.status = 'keyed' AND t.status = 'active'`,
    [orgId, mode, scannerId],
  );
  return r?.n ?? 0;
}
