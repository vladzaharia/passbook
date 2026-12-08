import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { all, first } from '../../platform/db.ts';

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

export const joinCodeRow = (db: D1Database, orgId: string, sessionId: string, id: string) =>
  first<JoinCodeRow>(
    db,
    `SELECT ${COLUMNS} FROM scan_join_codes jc WHERE jc.org_id = ? AND jc.session_id = ? AND jc.id = ?`,
    [orgId, sessionId, id],
  );
