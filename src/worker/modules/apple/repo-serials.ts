import type { Mode } from '../../../shared/contracts/common.ts';
import { all, chunk, placeholders, run } from '../../platform/db.ts';
import { ORG_SERVES_SQL } from '../orgs/repo.ts';

export interface UpdatedSerial {
  serial: string;
  revision: number;
  passId: string;
  orgId: string;
  mode: Mode;
  version: number;
  credentialGeneration: number;
}

export async function serialsSince(
  db: D1Database,
  deviceId: string,
  identityId: string,
  since: number,
  limit: number,
  step = 0,
): Promise<UpdatedSerial[]> {
  const rows = await all<{
    serial: string;
    tag: number;
    pass_id: string;
    org_id: string;
    mode: Mode;
    version: number;
    credential_generation: number;
  }>(
    db,
    // A timed render of the current artifact (pass_boundaries) carries a later tag than its publish. A rolling
    // pass is listed once per Apple step for each device (seen_step), with its ordinary tag: no row per step.
    `SELECT p.serial, MAX(p.revision, COALESCE(b.stamp, 0)) AS tag, p.id AS pass_id, p.org_id,
       p.mode, p.version, p.credential_generation
     FROM registrations r JOIN passes p ON p.id = r.pass_id
       AND r.credential_generation = p.credential_generation
     JOIN orgs o ON o.id = p.org_id AND ${ORG_SERVES_SQL}
     LEFT JOIN pass_boundaries b ON b.pass_id = p.id AND b.object_key = p.object_key
     LEFT JOIN pass_rolling pr ON pr.pass_id = p.id
     WHERE r.device_id = ? AND r.identity_id = ? AND p.identity_id = r.identity_id
       AND (p.revision > ? OR b.stamp > ?
         OR (pr.pass_id IS NOT NULL AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL AND r.seen_step < ?))
       AND p.test_data_quarantined = 0
       AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t
         WHERE t.pass_id = p.id AND t.state = 'pending')
     ORDER BY tag LIMIT ?`,
    [deviceId, identityId, since, since, step, limit],
  );
  if (rows.length > 0)
    await run(
      db,
      `UPDATE registrations SET seen_step = ?, push_failures = 0
       WHERE device_id = ? AND identity_id = ? AND pass_id IN (${rows.map(() => '?').join(',')})`,
      [step, deviceId, identityId, ...rows.map((r) => r.pass_id)],
    );
  return rows.map((r) => ({
    serial: r.serial,
    revision: r.tag,
    passId: r.pass_id,
    orgId: r.org_id,
    mode: r.mode,
    version: r.version,
    credentialGeneration: r.credential_generation,
  }));
}

/** Revalidate the captured page after asynchronous event recording, without adding newer rows. */
export async function currentSerials(
  db: D1Database,
  deviceId: string,
  identityId: string,
  captured: UpdatedSerial[],
): Promise<UpdatedSerial[]> {
  if (captured.length === 0) return [];
  const rows = await all<{ pass_id: string }>(
    db,
    `SELECT p.id AS pass_id FROM json_each(?) expected
     JOIN passes p ON p.id = json_extract(expected.value, '$.passId')
       AND p.serial = json_extract(expected.value, '$.serial')
       AND p.credential_generation = json_extract(expected.value, '$.credentialGeneration')
     JOIN registrations r ON r.pass_id = p.id AND r.identity_id = p.identity_id
       AND r.credential_generation = p.credential_generation
     JOIN orgs o ON o.id = p.org_id AND ${ORG_SERVES_SQL}
     WHERE r.device_id = ? AND r.identity_id = ? AND p.test_data_quarantined = 0
       AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t
         WHERE t.pass_id = p.id AND t.state = 'pending')`,
    [JSON.stringify(captured), deviceId, identityId],
  );
  const current = new Set(rows.map((row) => row.pass_id));
  return captured.filter((row) => current.has(row.passId));
}

/** Passes of one identity with one of these serials, for attaching device log lines. */
export async function passesBySerials(
  db: D1Database,
  identityId: string,
  serials: string[],
): Promise<
  { id: string; orgId: string; mode: Mode; serial: string; credentialGeneration: number }[]
> {
  const out: {
    id: string;
    orgId: string;
    mode: Mode;
    serial: string;
    credentialGeneration: number;
  }[] = [];
  // identity id + serials stay under D1's 100 bound parameters.
  for (const part of chunk(serials, 99)) {
    const rows = await all<{
      id: string;
      org_id: string;
      mode: Mode;
      serial: string;
      credential_generation: number;
    }>(
      db,
      `SELECT p.id, p.org_id, p.mode, p.serial, p.credential_generation FROM passes p
       WHERE p.identity_id = ? AND p.serial IN (${placeholders(part.length)}) AND p.deleted_at IS NULL
         AND p.test_data_quarantined = 0
         AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t
           WHERE t.pass_id = p.id AND t.state = 'pending')`,
      [identityId, ...part],
    );
    out.push(
      ...rows.map((r) => ({
        id: r.id,
        orgId: r.org_id,
        mode: r.mode,
        serial: r.serial,
        credentialGeneration: r.credential_generation,
      })),
    );
  }
  return out;
}
