/** Scanner rows of every kind as the schema before 0297 holds them, for the 0297 migration test. */
const device = (id: string, role: string, kind: string, settings = '{}', extra = '') =>
  `INSERT INTO scanners (id, org_id, mode, kind, device_role, name, settings, time_zone, created_at, updated_at${extra ? ', token_prefix, token_hash, staff_id, staff_since' : ''})
   VALUES ('${id}', 'o1', 'live', '${kind}', '${role}', '${id}', '${settings}', 'America/Los_Angeles', 1, 1${extra})`;
const surface = (id: string, s: string, effective: string, overrides = '{}') =>
  `INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode, surface, effective_surface, overrides)
   VALUES ('${id}', 'ss1', 'o1', 'live', '${s}', '${effective}', '${overrides}')`;

export const PRE_0297_SEED = [
  `INSERT INTO orgs (id, slug, name, status, created_at, updated_at) VALUES ('o1', 'o1', 'O', 'active', 1, 1)`,
  `INSERT INTO signing_identities (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, created_at) VALUES ('sid', 'o1', 'L', 'pass.o1', 'T', 'env', 'X', 1)`,
  `INSERT INTO templates (id, org_id, slug, name, origin, created_at, updated_at) VALUES ('t1', 'o1', 't', 'T', 'uploaded', 1, 1)`,
  `INSERT INTO template_versions (template_id, version, manifest, pass_json, created_at) VALUES ('t1', 'v1', '{}', '{}', 1)`,
  `INSERT INTO passes (id, org_id, identity_id, serial, template_id, template_version, auth_token, download_token, web_service_url, object_key, modified_at, created_at) VALUES ('p1', 'o1', 'sid', 's1', 't1', 'v1', 'h1:a', 'h1:d', 'https://x.test', 'k1', 1, 1)`,
  `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, created_at, updated_at) VALUES ('st1', 'o1', 'Sam', 'desk', 'h', 1, 1, 1)`,
  `INSERT INTO scanning_sessions (id, org_id, mode, name, settings, time_zone, created_at, updated_at) VALUES ('ss1', 'o1', 'live', 'Door', '{"deskActions":true,"sound":true}', 'America/Los_Angeles', 1, 1)`,
  `INSERT INTO api_keys (id, org_id, name, prefix, key_hash, scopes, mode, created_at, kind) VALUES ('k1', 'o1', 'Till', 'kp1', 'kh1', '["scans:write"]', 'live', 1, 'service')`,
  device('s-desk', 'scan', 'device'),
  device('s-customer', 'scan', 'device'),
  device('s-phone', 'scan', 'device', '{}', ", 'tp1', 'th1', 'st1', 1"),
  device('c-auto', 'customer', 'display'),
  device('c-customer', 'customer', 'display'),
  device('m-plain', 'monitor', 'display', '{"a":1}'),
  device('m-acting', 'monitor', 'display', '{"deskActions":true,"a":1}'),
  device('m-acting-bare', 'monitor', 'device', '{"deskActions":true}'),
  device('m-off', 'monitor', 'display', '{"deskActions":false}'),
  device('term', 'scan', 'terminal'),
  surface('s-desk', 'desk', 'desk'),
  surface('s-customer', 'customer', 'customer'),
  surface('s-phone', 'auto', 'phone', '{"deskActions":false,"sound":false}'),
  surface('c-auto', 'auto', 'phone'),
  surface('c-customer', 'customer', 'customer'),
  surface('m-plain', 'desk', 'desk'),
  surface('m-acting', 'desk', 'desk', '{"deskActions":true}'),
  surface('m-off', 'desk', 'desk'),
  `INSERT INTO scanner_templates (scanner_id, template_id) VALUES ('s-phone', 't1')`,
  `INSERT INTO scanner_setups (scanner_id, org_id, mode) VALUES ('s-phone', 'o1', 'live')`,
  `INSERT INTO api_key_terminals (key_id, scanner_id) VALUES ('k1', 'term')`,
  `UPDATE api_keys SET last_used_at = 2 WHERE id = 'k1'`,
  `INSERT INTO tag_enrollments (id, org_id, mode, pass_id, scanner_id, requested_by, scope, created_at, expires_at, holder_generation) VALUES ('e1', 'o1', 'live', 'p1', 's-phone', 'st1', 'pass', 1, 100, 1)`,
  `UPDATE tag_enrollments SET state = 'done', ended_at = 2 WHERE id = 'e1'`,
];

/** Reads and writes for the 0297 migration test, against one isolated database. */
export function scannerKit(db: D1Database) {
  const CLOSURE = [
    'scanners',
    'scanner_templates',
    'scanner_setups',
    'scanning_devices',
    'api_key_terminals',
    'tag_enrollments',
  ];
  const rows = async <T>(sql: string, ...binds: unknown[]) =>
    (
      await db
        .prepare(sql)
        .bind(...binds)
        .all<T>()
    ).results;
  const exec = (sql: string, ...binds: unknown[]) =>
    db
      .prepare(sql)
      .bind(...binds)
      .run();
  const schema = async () =>
    new Map(
      (
        await rows<{ k: string; sql: string | null }>(
          `SELECT type || '|' || name AS k, sql FROM sqlite_master
           WHERE name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' AND name <> 'd1_migrations'`,
        )
      ).map((r) => [r.k, r.sql]),
    );
  const triggers = async () =>
    rows<{ name: string; tbl_name: string; sql: string }>(
      `SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger'
       AND tbl_name IN (${CLOSURE.map(() => '?').join(', ')}) ORDER BY name`,
      ...CLOSURE,
    );
  const epochs = async () =>
    Object.fromEntries(
      (
        await rows<{ id: string; c: number; k: number }>(
          'SELECT id, config_epoch AS c, credential_epoch AS k FROM scanners',
        )
      ).map((r) => [r.id, [r.c, r.k]]),
    );
  const counts = async () =>
    Object.fromEntries(
      await Promise.all(
        [...CLOSURE, 'retired_scanner_ids'].map(async (t) => [
          t,
          (await rows<{ n: number }>(`SELECT count(*) AS n FROM ${t}`))[0]?.n,
        ]),
      ),
    );
  const epochOf = async (id: string) =>
    (
      await rows<{ c: number; k: number }>(
        'SELECT config_epoch AS c, credential_epoch AS k FROM scanners WHERE id = ?',
        id,
      )
    )[0];
  const addScanner = (id: string, values: Record<string, string>) => {
    const columns = Object.keys(values);
    return exec(
      `INSERT INTO scanners (id, org_id, mode, name, settings, time_zone, created_at, updated_at, ${columns.join(', ')})
       VALUES (?, 'o1', 'live', ?, '{}', 'America/Los_Angeles', 1, 1, ${columns.map(() => '?').join(', ')})`,
      id,
      id,
      ...Object.values(values),
    );
  };
  return { rows, exec, schema, triggers, epochs, counts, epochOf, addScanner };
}
