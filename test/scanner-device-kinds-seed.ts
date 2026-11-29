/** Scanner rows of every kind as the schema before 0297 holds them, for the 0297 migration test. */
const device = (id: string, role: string, kind: string, settings = '{}', extra = '') =>
  `INSERT INTO scanners (id, org_id, mode, kind, device_role, name, settings, time_zone, created_at, updated_at${extra ? ', token_prefix, token_hash, staff_id, staff_since' : ''})
   VALUES ('${id}', 'o1', 'live', '${kind}', '${role}', '${id}', '${settings}', 'America/Los_Angeles', 1, 1${extra})`;
const surface = (id: string, s: string, effective: string, overrides = '{}', session = 'ss1') =>
  `INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode, surface, effective_surface, overrides)
   VALUES ('${id}', '${session}', 'o1', 'live', '${s}', '${effective}', '${overrides}')`;
// Every pre-0297 column set, epochs past 1: nothing may fall out in the copy.
const FULL = `INSERT INTO scanners (id, org_id, mode, kind, device_role, name, event_id, settings, time_zone, token_prefix, token_hash, csrf_secret, pair_code_hash, pair_expires_at, pair_created_by, paired_at, paired_label, expires_at, last_seen_at, last_ip_prefix, staff_id, staff_since, staff_seen_at, created_by, created_at, updated_at, revoked_at, credential_epoch, config_epoch, contact_at, contact_prev_at, online_since)
   VALUES ('full', 'o1', 'live', 'device', 'scan', 'full', 'ev1', '{"sound":true}', 'America/New_York', 'tpf', 'thf', 'csrf', 'pch', 50, 'u1', 11, 'iPhone', 60, 12, '10.0', 'st1', 13, 14, 'u1', 3, 4, 15, 4, 3, 16, 17, 18)`;

export const PRE_0297_SEED = [
  `INSERT INTO orgs (id, slug, name, status, created_at, updated_at) VALUES ('o1', 'o1', 'O', 'active', 1, 1)`,
  `INSERT INTO signing_identities (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, created_at) VALUES ('sid', 'o1', 'L', 'pass.o1', 'T', 'env', 'X', 1)`,
  `INSERT INTO templates (id, org_id, slug, name, origin, created_at, updated_at) VALUES ('t1', 'o1', 't', 'T', 'uploaded', 1, 1)`,
  `INSERT INTO template_versions (template_id, version, manifest, pass_json, created_at) VALUES ('t1', 'v1', '{}', '{}', 1)`,
  `INSERT INTO users (id, name, primary_email, created_at) VALUES ('u1', 'U', 'u1@example.test', 1)`,
  `INSERT INTO passes (id, owner_user_id, org_id, identity_id, serial, template_id, template_version, auth_token, download_token, web_service_url, object_key, modified_at, created_at) VALUES ('p1', 'u1', 'o1', 'sid', 's1', 't1', 'v1', 'h1:a', 'h1:d', 'https://x.test', 'k1', 1, 1)`,
  `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, created_at, updated_at) VALUES ('st1', 'o1', 'Sam', 'desk', 'h', 1, 1, 1)`,
  `INSERT INTO scanning_sessions (id, org_id, mode, name, settings, time_zone, created_at, updated_at) VALUES ('ss1', 'o1', 'live', 'Door', '{"deskActions":true,"sound":true}', 'America/Los_Angeles', 1, 1)`,
  `INSERT INTO scanning_sessions (id, org_id, mode, name, settings, time_zone, created_at, updated_at) VALUES ('ss2', 'o1', 'live', 'Gate', '{"deskActions":false}', 'America/Los_Angeles', 1, 1)`,
  `INSERT INTO scan_events (id, org_id, mode, name, opens_at, closes_at, time_zone, created_at, updated_at) VALUES ('ev1', 'o1', 'live', 'E', 1, 9, 'America/Los_Angeles', 1, 1)`,
  `INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, hint, created_at) VALUES ('tg1', 'o1', 'live', '${'ab'.repeat(32)}', 'uid', 'ABAB', 1)`,
  `INSERT INTO tag_bindings (id, tag_id, scope, pass_id, source, bound_at, bound_by_type, bound_by, holder_generation) VALUES ('b1', 'tg1', 'pass', 'p1', 'scanner', 1, 'staff', 'st1', 1)`,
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
  device('m-stale', 'monitor', 'display', '{"deskActions":true}'),
  FULL,
  surface('s-desk', 'desk', 'desk'),
  surface('s-customer', 'customer', 'customer'),
  surface('s-phone', 'auto', 'phone', '{"deskActions":false,"sound":false}'),
  surface('c-auto', 'auto', 'phone'),
  surface('c-customer', 'customer', 'customer'),
  surface('m-plain', 'desk', 'desk'),
  surface('m-acting', 'desk', 'desk', '{"deskActions":true}'),
  surface('m-off', 'desk', 'desk'),
  surface('m-stale', 'desk', 'desk', '{}', 'ss2'),
  `INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode, surface, effective_surface, overrides, capabilities, reported_at, admin_user_id, device_key) VALUES ('full', 'ss2', 'o1', 'live', 'auto', 'phone', '{"sound":false}', '{"camera":true}', 19, 'u1', 'dk1')`,
  `INSERT INTO scanner_templates (scanner_id, template_id) VALUES ('full', 't1')`,
  `INSERT INTO scanner_setups (scanner_id, org_id, mode, admin_session, admin_user_id, watch) VALUES ('full', 'o1', 'live', 1, 'u1', '{"w":1}')`,
  `INSERT INTO scanner_templates (scanner_id, template_id) VALUES ('s-phone', 't1')`,
  `INSERT INTO scanner_setups (scanner_id, org_id, mode) VALUES ('s-phone', 'o1', 'live')`,
  `INSERT INTO api_key_terminals (key_id, scanner_id) VALUES ('k1', 'term')`,
  `UPDATE api_keys SET last_used_at = 2 WHERE id = 'k1'`,
  `INSERT INTO tag_enrollments (id, org_id, mode, pass_id, scanner_id, requested_by, scope, user_id, created_at, expires_at, holder_generation, holder_owner, shown_at, binding_id) VALUES ('e1', 'o1', 'live', 'p1', 's-phone', 'st1', 'user', 'u1', 1, 100, 1, 'u1', 3, 'b1')`,
  `UPDATE tag_enrollments SET state = 'done', ended_at = 2 WHERE id = 'e1'`,
  `INSERT INTO tag_enrollments (id, org_id, mode, pass_id, scanner_id, requested_by, scope, created_at, expires_at, holder_generation) VALUES ('e2', 'o1', 'live', 'p1', 's-desk', 'st1', 'pass', 4, 100, 2)`,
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
  /** Every row of every rebuilt table, as JSON, minus the columns a test names. */
  const dump = async (
    skip: Record<string, string[]> = {},
  ): Promise<Record<string, Record<string, unknown>[]>> =>
    Object.fromEntries(
      await Promise.all(
        CLOSURE.map(async (t) => [
          t,
          (
            await rows<Record<string, unknown>>(
              `SELECT * FROM ${t} ORDER BY ${t === 'api_key_terminals' ? 'key_id, scanner_id' : 'rowid'}`,
            )
          ).map((r) =>
            Object.fromEntries(Object.entries(r).filter(([k]) => !(skip[t] ?? []).includes(k))),
          ),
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
  return { rows, exec, schema, triggers, epochs, counts, dump, epochOf, addScanner };
}
