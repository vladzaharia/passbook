import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { all, first } from '../../platform/db.ts';
import { RACE_PAIR_CREDENTIAL } from './race-tags.ts';
import type { Credential } from './repo-scanners-pair.ts';
import { CLEAR_STAFF_BINDING } from './staff-binding-clear.ts';

export interface JoinCodeRow {
  id: string;
  org_id: string;
  mode: Mode;
  session_id: string;
  family: 'staff' | 'guest';
  created_at: number;
  expires_at: number;
  revoked_at: number | null;
}

const COLUMNS =
  'jc.id, jc.org_id, jc.mode, jc.session_id, jc.family, jc.created_at, jc.expires_at, jc.revoked_at';

/** org_id and mode come from the grant row. The caller passes the code's hash, never the code. */
export const addJoinCodeInsert = (
  g: Grant,
  row: {
    id: string;
    sessionId: string;
    hash: string;
    family: 'staff' | 'guest';
    createdBy: string | null;
    now: number;
    expiresAt: number;
  },
): GrantedStatement =>
  g.insertSelect(
    'scan_join_codes',
    ['id', 'session_id', 'code_hash', 'family', 'created_by', 'created_at', 'expires_at'],
    [row.id, row.sessionId, row.hash, row.family, row.createdBy, row.now, row.expiresAt],
  );

export const revokeJoinCodeUpdate = (g: Grant, id: string, now: number): GrantedStatement =>
  g.update('scan_join_codes', {
    set: { revoked_at: now },
    where: { id, revoked_at: null },
    require: 'one',
  });

/** The live code behind a hash, with its door still active in an active org. The join service's one read. */
export const findLiveJoinCode = (db: D1Database, hash: string, now: number) =>
  first<JoinCodeRow>(
    db,
    `SELECT ${COLUMNS} FROM scan_join_codes jc
     JOIN orgs o ON o.id = jc.org_id AND o.status = 'active'
     JOIN scanning_sessions ss ON ss.id = jc.session_id AND ss.org_id = jc.org_id
       AND ss.status = 'active' AND ss.deleted_at IS NULL AND ss.archived_at IS NULL
     WHERE jc.code_hash = ? AND jc.revoked_at IS NULL AND jc.expires_at > ?`,
    [hash, now],
  );

/** Live codes of a door: id, family and expiry only. The hash is never selected. */
export const liveJoinCodes = (db: D1Database, orgId: string, sessionId: string, now: number) =>
  all<JoinCodeRow>(
    db,
    `SELECT ${COLUMNS} FROM scan_join_codes jc
     WHERE jc.org_id = ? AND jc.session_id = ? AND jc.revoked_at IS NULL AND jc.expires_at > ?
     ORDER BY jc.created_at DESC, jc.id LIMIT 100`,
    [orgId, sessionId, now],
  );

/** How many live codes a door holds: the cap on minting counts these. */
export const liveJoinCodeCount = async (
  db: D1Database,
  orgId: string,
  sessionId: string,
  now: number,
): Promise<number> =>
  (
    await first<{ n: number }>(
      db,
      `SELECT COUNT(*) AS n FROM scan_join_codes
       WHERE org_id = ? AND session_id = ? AND revoked_at IS NULL AND expires_at > ?`,
      [orgId, sessionId, now],
    )
  )?.n ?? 0;

export const joinCodeRow = (db: D1Database, orgId: string, sessionId: string, id: string) =>
  first<JoinCodeRow>(
    db,
    `SELECT ${COLUMNS} FROM scan_join_codes jc WHERE jc.org_id = ? AND jc.session_id = ? AND jc.id = ?`,
    [orgId, sessionId, id],
  );

/**
 * Unpaired Scanner rows of a door, oldest first: the Console pair sheet's own rule. A phone, tablet or
 * desk scanner with no token, not revoked, not a replacement and not an admin's own session; never an
 * Operator, Customer or Kiosk row. Reads only: the claim below decides who gets one.
 */
export const spareScanners = async (
  db: D1Database,
  orgId: string,
  mode: Mode,
  sessionId: string,
  now: number,
  limit: number,
): Promise<string[]> =>
  (
    await all<{ id: string }>(
      db,
      `SELECT s.id FROM scanners s
       JOIN scanning_devices d ON d.scanner_id = s.id AND d.org_id = s.org_id AND d.mode = s.mode
       WHERE s.org_id = ? AND s.mode = ? AND d.session_id = ? AND s.kind = 'device'
         AND s.device_role = 'scan' AND s.token_hash IS NULL AND s.paired_at IS NULL
         AND s.revoked_at IS NULL AND s.replaces_id IS NULL AND d.surface <> 'operator'
         AND (s.pair_code_hash IS NULL OR s.pair_expires_at IS NULL OR s.pair_expires_at <= ?)
         AND NOT EXISTS (SELECT 1 FROM scanner_setups m WHERE m.scanner_id = s.id AND m.admin_session = 1)
       ORDER BY s.created_at, s.id LIMIT ?`,
      [orgId, mode, sessionId, now, limit],
    )
  ).map((r) => r.id);

/**
 * Claims one spare row for a joining device in one conditional statement: it wins only while the row is
 * still unpaired, so two joins never share a row (the loser's batch aborts on `lineage`). Writes the
 * credential and drops the pair code on screen; the row keeps its name and settings, and nothing is revoked.
 */
export const addSpareClaim = (g: Grant, id: string, c: Credential): GrantedStatement =>
  g.update('scanners', {
    tag: RACE_PAIR_CREDENTIAL,
    set: {
      token_prefix: c.tokenPrefix,
      token_hash: c.tokenHash,
      csrf_secret: c.csrfSecret,
      paired_at: c.now,
      paired_label: c.label,
      expires_at: c.expiresAt,
      last_seen_at: c.now,
      contact_at: c.now,
      updated_at: maxNow(c.now),
      pair_code_hash: null,
      pair_expires_at: null,
      pair_created_by: null,
      contact_prev_at: null,
      online_since: null,
      ...CLEAR_STAFF_BINDING,
    },
    where: {
      id,
      kind: 'device',
      device_role: 'scan',
      token_hash: null,
      paired_at: null,
      revoked_at: null,
      replaces_id: null,
    },
    require: 'one',
  });
