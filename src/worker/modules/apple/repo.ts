import { batch, first, placeholders, stmt } from '../../platform/db.ts';
import { type SealedPushToken, sealedColumns } from './push-token-seal.ts';
import {
  type AppleCredential,
  appleCredentialParams,
  appleCredentialSql,
} from './repo-credential.ts';

export interface IdentityRef {
  id: string;
  nfcEnabled: boolean;
}

export async function identityByPassType(
  db: D1Database,
  passTypeId: string,
): Promise<IdentityRef | null> {
  const row = await first<{ id: string; nfc_enabled: number }>(
    db,
    'SELECT id, nfc_enabled FROM signing_identities WHERE pass_type_identifier = ?',
    [passTypeId],
  );
  return row ? { id: row.id, nfcEnabled: row.nfc_enabled === 1 } : null;
}

export async function registrationExists(
  db: D1Database,
  deviceId: string,
  pass: AppleCredential,
): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    `SELECT 1 AS n FROM registrations r
     WHERE r.device_id = ? AND r.identity_id = ? AND r.pass_id = ?
       AND r.credential_generation = ?
       AND EXISTS (SELECT 1 FROM passes p WHERE ${appleCredentialSql})`,
    [deviceId, pass.identityId, pass.id, pass.credentialGeneration, ...appleCredentialParams(pass)],
  );
  return row !== null;
}

/** New registrations on a pass since `since`, for the per-pass new-device limit. */
export async function registrationsSince(
  db: D1Database,
  passId: string,
  since: number,
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    'SELECT count(*) AS n FROM registrations WHERE pass_id = ? AND created_at >= ?',
    [passId, since],
  );
  return row?.n ?? 0;
}

export function registrationCountStmt(db: D1Database, passId: string) {
  return stmt(
    db,
    `SELECT count(*) AS n FROM registrations r JOIN passes p ON p.id = r.pass_id
     WHERE r.pass_id = ? AND r.credential_generation = p.credential_generation
       AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t
         WHERE t.pass_id = p.id AND t.state = 'pending')`,
    [passId],
  );
}

/**
 * Device and registration in one transaction. A pass at the cap refuses new devices (the
 * `registrations_cap` trigger aborts the batch); nothing is evicted.
 * The push token is stored on the registration: one identity serves every org, so the device row
 * is shared and a token written there by one pass would redirect the others.
 */
export async function addRegistration(
  db: D1Database,
  r: {
    deviceId: string;
    pass: AppleCredential;
    /** The token sealed for the shared device row (empty pass id) and for this registration. */
    pushToken: { device: SealedPushToken; registration: SealedPushToken };
    now: number;
  },
): Promise<{ created: boolean; superseded: string[] }> {
  const { pass } = r;
  const held = `EXISTS (SELECT 1 FROM scan_staff_badges b WHERE b.pass_id = ? AND b.ended_at IS NULL)`;
  const mine = `EXISTS (SELECT 1 FROM registrations n WHERE n.pass_id = ? AND n.device_id = ? AND n.identity_id = ?)`;
  const results = await batch(db, [
    stmt(
      db,
      `INSERT INTO devices (device_id, identity_id, push_token, kek_version, iv, wrapped_dek, ciphertext, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM passes p WHERE ${appleCredentialSql} AND p.deleted_at IS NULL)
       ON CONFLICT (device_id, identity_id) DO UPDATE SET updated_at = excluded.updated_at,
         push_token = CASE WHEN devices.kek_version IS NULL THEN excluded.push_token ELSE devices.push_token END,
         iv = CASE WHEN devices.kek_version IS NULL THEN excluded.iv ELSE devices.iv END,
         wrapped_dek = CASE WHEN devices.kek_version IS NULL THEN excluded.wrapped_dek ELSE devices.wrapped_dek END,
         ciphertext = CASE WHEN devices.kek_version IS NULL THEN excluded.ciphertext ELSE devices.ciphertext END,
         kek_version = COALESCE(devices.kek_version, excluded.kek_version)`,
      [
        r.deviceId,
        pass.identityId,
        ...sealedColumns(r.pushToken.device),
        r.now,
        ...appleCredentialParams(pass),
      ],
    ),
    stmt(
      db,
      `DELETE FROM registrations WHERE device_id = ? AND identity_id = ? AND pass_id = ?
       AND credential_generation != ?
       AND EXISTS (SELECT 1 FROM passes p WHERE ${appleCredentialSql} AND p.deleted_at IS NULL)`,
      [
        r.deviceId,
        pass.identityId,
        pass.id,
        pass.credentialGeneration,
        ...appleCredentialParams(pass),
      ],
    ),
    stmt(
      db,
      `INSERT INTO registrations (device_id, identity_id, pass_id, push_token, kek_version, iv, wrapped_dek, ciphertext, created_at, credential_generation)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM passes p WHERE ${appleCredentialSql} AND p.deleted_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM badge_device_supersedes s JOIN scan_staff_badges b ON b.id = s.badge_id AND b.ended_at IS NULL
           WHERE s.pass_id = ? AND s.device_id = ?)`,
      [
        r.deviceId,
        pass.identityId,
        pass.id,
        ...sealedColumns(r.pushToken.registration),
        r.now,
        pass.credentialGeneration,
        ...appleCredentialParams(pass),
        pass.id,
        r.deviceId,
      ],
    ),
    // A badge pass is held to one device. The displacement rides in the registration's own batch, guarded by
    // the new row existing, so concurrent registrations leave exactly the last one and a failed one displaces nothing.
    stmt(
      db,
      `INSERT OR IGNORE INTO badge_device_supersedes (pass_id, device_id, badge_id, superseded_at)
       SELECT r.pass_id, r.device_id, b.id, ? FROM registrations r
       JOIN scan_staff_badges b ON b.pass_id = r.pass_id AND b.ended_at IS NULL
       WHERE r.pass_id = ? AND r.device_id != ? AND ${mine}
       RETURNING device_id`,
      [r.now, pass.id, r.deviceId, pass.id, r.deviceId, pass.identityId],
    ),
    stmt(
      db,
      `DELETE FROM registrations WHERE pass_id = ? AND device_id != ? AND ${held} AND ${mine}`,
      [pass.id, r.deviceId, pass.id, pass.id, r.deviceId, pass.identityId],
    ),
  ]);
  const superseded = (results[3]?.results ?? []) as { device_id: string }[];
  return {
    created: (results[2]?.meta.changes ?? 0) > 0,
    superseded: superseded.map((row) => row.device_id),
  };
}

export async function removeRegistration(
  db: D1Database,
  deviceId: string,
  pass: AppleCredential,
): Promise<'removed' | 'missing' | 'stale'> {
  const params = appleCredentialParams(pass);
  const results = await batch(db, [
    stmt(
      db,
      `DELETE FROM registrations
      WHERE device_id = ? AND identity_id = ? AND pass_id = ? AND credential_generation = ?
        AND EXISTS (SELECT 1 FROM passes p WHERE ${appleCredentialSql})`,
      [deviceId, pass.identityId, pass.id, pass.credentialGeneration, ...params],
    ),
    stmt(
      db,
      `DELETE FROM devices WHERE device_id = ? AND identity_id = ?
       AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.device_id = ? AND r.identity_id = ?)
       AND EXISTS (SELECT 1 FROM passes p WHERE ${appleCredentialSql})`,
      [deviceId, pass.identityId, deviceId, pass.identityId, ...params],
    ),
    stmt(db, `SELECT 1 FROM passes p WHERE ${appleCredentialSql}`, params),
  ]);
  if (!results[2]?.results.length) return 'stale';
  return (results[0]?.meta.changes ?? 0) > 0 ? 'removed' : 'missing';
}

/** True when one of these Wallet device ids is registered to the pass. */
export async function anyRegisteredDevice(
  db: D1Database,
  pass: Pick<AppleCredential, 'id' | 'serial' | 'credentialGeneration'>,
  deviceIds: string[],
): Promise<boolean> {
  const ids = deviceIds.slice(0, 20);
  if (ids.length === 0) return false;
  const row = await first(
    db,
    `SELECT 1 AS x FROM registrations r JOIN passes p ON p.id = r.pass_id
       AND r.credential_generation = p.credential_generation
     WHERE r.pass_id = ? AND p.serial = ? AND p.credential_generation = ?
       AND r.device_id IN (${placeholders(ids.length)}) AND p.test_data_quarantined = 0
       AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t
         WHERE t.pass_id = p.id AND t.state = 'pending') LIMIT 1`,
    [pass.id, pass.serial, pass.credentialGeneration, ...ids],
  );
  return row !== null;
}
