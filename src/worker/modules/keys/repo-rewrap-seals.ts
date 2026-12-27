import { type SqlValue, stmt } from '../../platform/db.ts';
import type { Move } from './repo-rewrap.ts';

// The envelope places of the holder push tokens (devices, registrations) and of connection file data
// keys: the same compare-and-set moves as repo-rewrap.ts, in their own file for its size limit. The
// push rows have no single key column, so `pk` is the rowid as zero-padded text (it sorts as it counts).

export const SEALS_SELECT = {
  person_field_versions: `SELECT t.id AS pk, t.kek_version, t.wrapped_dek, t.person_id AS x1, t.field_id AS x2, t.revision AS x3, NULL AS x4
    FROM person_field_versions t WHERE t.id > ? AND t.kek_version < ? ORDER BY t.id LIMIT ?`,
  org_sso_configs: `SELECT t.id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, NULL AS x2, NULL AS x3, NULL AS x4
    FROM org_sso_configs t WHERE t.id > ? AND t.kek_version < ? ORDER BY t.id LIMIT ?`,
  org_scim_tokens: `SELECT t.id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, NULL AS x2, NULL AS x3, NULL AS x4
    FROM org_scim_tokens t WHERE t.id > ? AND t.kek_version < ? ORDER BY t.id LIMIT ?`,
  devices: `SELECT printf('%020d', t.rowid) AS pk, t.kek_version, t.wrapped_dek, t.identity_id AS x1,
      t.device_id AS x2, '' AS x3, NULL AS x4
    FROM devices t WHERE t.rowid > CAST(? AS INTEGER) AND t.kek_version < ? ORDER BY t.rowid LIMIT ?`,
  registrations: `SELECT printf('%020d', t.rowid) AS pk, t.kek_version, t.wrapped_dek, t.identity_id AS x1,
      t.device_id AS x2, t.pass_id AS x3, NULL AS x4
    FROM registrations t WHERE t.rowid > CAST(? AS INTEGER) AND t.kek_version < ? ORDER BY t.rowid LIMIT ?`,
  device_pass_devices: `SELECT printf('%020d', t.rowid) AS pk, t.kek_version, t.wrapped_dek, t.device_pass_id AS x1,
      t.device_id AS x2, '' AS x3, NULL AS x4
    FROM device_pass_devices t WHERE t.rowid > CAST(? AS INTEGER) AND t.kek_version < ? ORDER BY t.rowid LIMIT ?`,
  connection_file_keys: `SELECT t.file_id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, NULL AS x2, NULL AS x3, NULL AS x4
    FROM connection_file_keys t WHERE t.file_id > ? AND t.kek_version < ? ORDER BY t.file_id LIMIT ?`,
  scan_tag_seal_keys: `SELECT t.id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, t.kid AS x2, t.purpose AS x3, NULL AS x4
    FROM scan_tag_seal_keys t WHERE t.id > ? AND t.kek_version < ? ORDER BY t.id LIMIT ?`,
  scan_offline_seal_keys: `SELECT t.scanner_id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, NULL AS x2, NULL AS x3, NULL AS x4
    FROM scan_offline_seal_keys t WHERE t.scanner_id > ? AND t.kek_version < ? ORDER BY t.scanner_id LIMIT ?`,
};

const params = (m: Move): SqlValue[] => [m.nextKek, m.nextWrapped, m.pk, m.kek, m.wrapped];

export const SEALS_CAS = {
  person_field_versions: (db: D1Database, m: Move) =>
    stmt(
      db,
      `UPDATE person_field_versions SET kek_version = ?, wrapped_dek = ?
     WHERE id = ? AND kek_version = ? AND wrapped_dek = ? RETURNING id`,
      params(m),
    ),
  org_sso_configs: (db: D1Database, m: Move) =>
    stmt(
      db,
      `UPDATE org_sso_configs SET kek_version = ?, wrapped_dek = ?
       WHERE id = ? AND kek_version = ? AND wrapped_dek = ? RETURNING id`,
      params(m),
    ),
  org_scim_tokens: (db: D1Database, m: Move) =>
    stmt(
      db,
      `UPDATE org_scim_tokens SET kek_version = ?, wrapped_dek = ?
       WHERE id = ? AND kek_version = ? AND wrapped_dek = ? RETURNING id`,
      params(m),
    ),
  devices: (db: D1Database, m: Move) =>
    stmt(
      db,
      `UPDATE devices SET kek_version = ?, wrapped_dek = ?
       WHERE rowid = CAST(? AS INTEGER) AND kek_version = ? AND wrapped_dek = ? RETURNING rowid`,
      params(m),
    ),
  registrations: (db: D1Database, m: Move) =>
    stmt(
      db,
      `UPDATE registrations SET kek_version = ?, wrapped_dek = ?
       WHERE rowid = CAST(? AS INTEGER) AND kek_version = ? AND wrapped_dek = ? RETURNING rowid`,
      params(m),
    ),
  device_pass_devices: (db: D1Database, m: Move) =>
    stmt(
      db,
      `UPDATE device_pass_devices SET kek_version = ?, wrapped_dek = ?
       WHERE rowid = CAST(? AS INTEGER) AND kek_version = ? AND wrapped_dek = ? RETURNING rowid`,
      params(m),
    ),
  connection_file_keys: (db: D1Database, m: Move) =>
    stmt(
      db,
      `UPDATE connection_file_keys SET kek_version = ?, wrapped_dek = ?
       WHERE file_id = ? AND kek_version = ? AND wrapped_dek = ? RETURNING file_id`,
      params(m),
    ),
  scan_tag_seal_keys: (db: D1Database, m: Move) =>
    stmt(
      db,
      `UPDATE scan_tag_seal_keys SET kek_version = ?, wrapped_dek = ?
       WHERE id = ? AND kek_version = ? AND wrapped_dek = ? RETURNING id`,
      params(m),
    ),
  scan_offline_seal_keys: (db: D1Database, m: Move) =>
    stmt(
      db,
      `UPDATE scan_offline_seal_keys SET kek_version = ?, wrapped_dek = ?
       WHERE scanner_id = ? AND kek_version = ? AND wrapped_dek = ? RETURNING scanner_id`,
      params(m),
    ),
};
