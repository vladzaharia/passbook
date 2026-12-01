import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';

type Migration = { name: string; queries: string[] };
const migrations = (env as unknown as { TEST_MIGRATIONS: Migration[] }).TEST_MIGRATIONS;
const number = (m: Migration) => Number.parseInt(m.name.slice(0, 4), 10);
const db = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_30 as D1Database;
const rows = async <T>(sql: string, ...args: unknown[]) =>
  (
    await db
      .prepare(sql)
      .bind(...args)
      .all<T>()
  ).results;
const exec = (sql: string, ...args: unknown[]) =>
  db
    .prepare(sql)
    .bind(...args)
    .run();

const pass = (id: string, org: string, serial: string) =>
  `INSERT INTO passes (id, owner_user_id, org_id, identity_id, serial, template_id, template_version, auth_token, download_token, web_service_url, object_key, modified_at, created_at) VALUES ('${id}', 'u1', '${org}', 'sid-${org}', '${serial}', 't-${org}', 'v1', 'h1:${id}', 'h1:d${id}', 'https://x.test', 'k-${id}', 1, 1)`;
const org = (id: string) => [
  `INSERT INTO orgs (id, slug, name, status, created_at, updated_at) VALUES ('${id}', '${id}', 'O', 'active', 1, 1)`,
  `INSERT INTO signing_identities (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, created_at) VALUES ('sid-${id}', '${id}', 'L', 'pass.${id}', 'T', 'env', 'X', 1)`,
  `INSERT INTO templates (id, org_id, slug, name, origin, created_at, updated_at) VALUES ('t-${id}', '${id}', 't', 'T', 'uploaded', 1, 1)`,
  `INSERT INTO template_versions (template_id, version, manifest, pass_json, created_at) VALUES ('t-${id}', 'v1', '{}', '{}', 1)`,
];
const feed = (id: string, orgId: string, passId: string, type: string) =>
  `INSERT INTO event_feed (event_id, org_id, mode, pass_id, template_id, external_id, type, kind, data, at) VALUES ('${id}', '${orgId}', 'live', '${passId}', 't-${orgId}', 'x-${id}', '${type}', '${type}', '{"version":${id.length}}', 100)`;
const endpoint = (id: string, orgId: string, types: string) =>
  `INSERT INTO webhook_endpoints (id, org_id, mode, url, event_types, api_version, created_at, updated_at) VALUES ('${id}', '${orgId}', 'live', 'https://hook.test/${id}', '${types}', '2026-11-20', 1, 1)`;

const SEED = [
  ...org('o1'),
  ...org('o2'),
  `INSERT INTO users (id, name, primary_email, created_at) VALUES ('u1', 'U', 'u1@example.test', 1)`,
  pass('p1', 'o1', 's1'),
  pass('p2', 'o2', 's2'),
  endpoint('e1', 'o1', '["pass.issued","pass.updated","connection.run_failed"]'),
  endpoint('e2', 'o1', '["pass.issued"]'),
  `INSERT INTO connections (id, org_id, connector_type, name, created_at, updated_at) VALUES ('c1', 'o1', 'sheets', 'C', 1, 1)`,
  feed('ev1', 'o1', 'p1', 'pass.issued'),
  feed('ev2', 'o1', 'p1', 'pass.updated'),
  feed('ev3', 'o2', 'p2', 'pass.issued'),
  `INSERT INTO event_feed (event_id, org_id, mode, connection_id, type, kind, data, at) VALUES ('ev4', 'o1', 'live', 'c1', 'connection.run_failed', 'k', '{}', 1)`,
  `DELETE FROM event_feed WHERE event_id = 'ev3'`,
  `INSERT INTO webhook_deliveries (endpoint_id, event_seq, org_id, mode, state, attempts, next_at, last_status, last_attempt_at, finished_at, replays) VALUES ('e1', 1, 'o1', 'live', 'delivered', 2, 5, 200, 6, 7, 1)`,
  `INSERT INTO webhook_deliveries (endpoint_id, event_seq, org_id, mode) VALUES ('e1', 2, 'o1', 'live')`,
  `INSERT INTO webhook_deliveries (endpoint_id, event_seq, org_id, mode) VALUES ('e2', 1, 'o1', 'live')`,
  `INSERT INTO webhook_attempts (id, endpoint_id, org_id, mode, event_seq, attempt, trigger, status, duration_ms, at, sample_type) VALUES ('a1', 'e1', 'o1', 'live', 1, 1, 'event', 200, 12, 6, NULL)`,
  `INSERT INTO webhook_attempts (id, endpoint_id, org_id, mode, event_seq, attempt, trigger, status, duration_ms, at, sample_type) VALUES ('a2', 'e1', 'o1', 'live', NULL, 1, 'test', 200, 12, 6, 'pass.issued')`,
];

const TABLES = ['event_feed', 'webhook_deliveries', 'webhook_attempts'];
const dump = async (): Promise<Record<string, Record<string, unknown>[]>> =>
  Object.fromEntries(
    await Promise.all(
      TABLES.map(async (t) => [t, await rows(`SELECT * FROM ${t} ORDER BY rowid`)]),
    ),
  );
const sequence = async () =>
  (await rows<{ seq: number }>("SELECT seq FROM sqlite_sequence WHERE name = 'event_feed'"))[0]
    ?.seq;

let before: Awaited<ReturnType<typeof dump>>;
let schemaBefore: Map<string, string | null>;
const schema = async () =>
  new Map(
    (
      await rows<{ k: string; sql: string | null }>(
        `SELECT type || '|' || name AS k, sql FROM sqlite_master
         WHERE name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' AND name <> 'd1_migrations'`,
      )
    ).map((r) => [r.k, r.sql]),
  );

beforeAll(async () => {
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) < 350),
  );
  for (const sql of SEED) await exec(sql);
  before = await dump();
  schemaBefore = await schema();
  expect(await sequence()).toBe(4);
  await applyD1Migrations(
    db,
    migrations.filter((m) => number(m) <= 350),
  );
});

describe('0350 rebuilds the event feed for help and scanner rows', () => {
  it('keeps every feed row, delivery and attempt exactly, with the same seq', async () => {
    const after = await dump();
    const strip = (rs: Record<string, unknown>[] = []) =>
      rs.map((r) => ({ ...r, help_request_id: undefined, scanner_id: undefined }));
    expect(strip(after.event_feed)).toEqual(strip(before.event_feed));
    expect(after.webhook_deliveries).toEqual(before.webhook_deliveries);
    expect(after.webhook_attempts).toEqual(before.webhook_attempts);
    expect((before.event_feed ?? []).map((r) => r.seq)).toEqual([1, 2, 4]);
    expect(after.webhook_deliveries).toHaveLength(4);
  });

  it('keeps the AUTOINCREMENT mark, so a deleted seq is never reused', async () => {
    expect(await sequence()).toBe(4);
    await exec(feed('ev5', 'o1', 'p1', 'pass.issued'));
    expect(
      (await rows<{ seq: number }>("SELECT seq FROM event_feed WHERE event_id = 'ev5'"))[0]?.seq,
    ).toBe(5);
  });

  it('keeps every foreign key whole and leaves no scratch table', async () => {
    expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
    expect(
      await rows("SELECT name FROM sqlite_master WHERE name LIKE '\\_keep\\_%' ESCAPE '\\'"),
    ).toEqual([]);
  });

  it('keeps every earlier schema object, changing only the rebuilt ones and adding the new', async () => {
    const after = await schema();
    for (const k of schemaBefore.keys()) expect(after.has(k), k).toBe(true);
    const changed = [...schemaBefore.keys()]
      .filter((k) => schemaBefore.get(k) !== after.get(k))
      .toSorted();
    expect(changed).toEqual([
      'table|event_feed',
      'table|scan_help_requests',
      'trigger|event_feed_tenant',
    ]);
    for (const k of [
      'trigger|event_feed_connection_fanout',
      'trigger|event_feed_scan_fanout',
      'trigger|scan_help_opened_feed',
      'trigger|scanners_status_feed',
    ])
      expect(after.has(k), k).toBe(true);
  });

  it('keeps the connection fan-out and event_feed_tenant isolating orgs', async () => {
    await exec(
      `INSERT INTO event_feed (event_id, org_id, mode, connection_id, type, kind, data, at) VALUES ('ev6', 'o1', 'live', 'c1', 'connection.run_failed', 'k', '{}', 1)`,
    );
    expect(
      await rows(
        `SELECT d.endpoint_id FROM webhook_deliveries d JOIN event_feed f ON f.seq = d.event_seq WHERE f.event_id = 'ev6'`,
      ),
    ).toEqual([{ endpoint_id: 'e1' }]);
    await expect(exec(feed('x1', 'o2', 'p1', 'pass.issued'))).rejects.toThrow('event feed tenant');
    await expect(
      exec(
        `INSERT INTO event_feed (event_id, org_id, mode, help_request_id, type, kind, data, at) VALUES ('x2', 'o1', 'live', 'nope', 'help_request.opened', 'k', '{}', 1)`,
      ),
    ).rejects.toThrow('event feed tenant');
  });
});
