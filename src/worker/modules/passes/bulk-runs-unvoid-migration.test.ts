/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';
import first184 from '../../../../migrations/0184_pass_bulk_runs.sql?raw';
import rebuild from '../../../../migrations/0553_pass_bulk_runs_unvoid.sql?raw';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { setupKit } from './pass-test-fixtures.ts';

const MIGRATION_NAME = '0553_pass_bulk_runs_unvoid.sql';

const statements = (sql: string) =>
  sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);

/** The statements of 0184 that build pass_bulk_runs: its table, indexes and developer trigger. */
const oldShape = statements(first184).filter((s) =>
  /^(CREATE TABLE pass_bulk_runs \(|CREATE INDEX pass_bulk_runs_|CREATE TRIGGER pass_bulk_runs_)/.test(
    s,
  ),
);

const schemaOf = async (db: D1Database) =>
  all<{ type: string; name: string }>(
    db,
    `SELECT type, name FROM sqlite_master WHERE tbl_name = 'pass_bulk_runs' AND name NOT LIKE 'sqlite_%' ORDER BY type, name`,
  );

const insertRow = (db: D1Database, id: string, orgId: string, action: string) =>
  run(
    db,
    `INSERT INTO pass_bulk_runs (id, org_id, mode, action, state, total, starter, created_at, moved_at)
     VALUES (?, ?, 'test', ?, 'done', 3, '{}', 1, 2)`,
    [id, orgId, action],
  );

describe(MIGRATION_NAME, () => {
  it('keeps rows, indexes and the trigger, and accepts unvoid but not an unknown action', async () => {
    const { env, fx } = await setupKit();
    const db = env.DB;
    const org = await makeOrg(fx, { slug: 'runs-migration', name: 'Runs' });
    const names = [
      { type: 'index', name: 'pass_bulk_runs_org' },
      { type: 'index', name: 'pass_bulk_runs_state' },
      { type: 'table', name: 'pass_bulk_runs' },
      { type: 'trigger', name: 'pass_bulk_runs_developer_no_live' },
    ];
    // Back to the shape before the migration, with rows in it.
    await run(db, 'DROP TABLE pass_bulk_runs');
    for (const step of oldShape) await run(db, step);
    expect(await schemaOf(db)).toEqual(names);
    await insertRow(db, 'old-void', org.id, 'void');
    await insertRow(db, 'old-remove', org.id, 'remove');
    await expect(insertRow(db, 'old-unvoid', org.id, 'unvoid')).rejects.toThrow(/CHECK/);
    const before = await all(db, 'SELECT * FROM pass_bulk_runs ORDER BY id');

    for (const step of statements(rebuild)) await run(db, step);

    expect(await all(db, 'SELECT * FROM pass_bulk_runs ORDER BY id')).toEqual(before);
    expect(await schemaOf(db)).toEqual(names);
    await insertRow(db, 'new-unvoid', org.id, 'unvoid');
    await expect(insertRow(db, 'new-other', org.id, 'archive')).rejects.toThrow(/CHECK/);
    expect(await first(db, "SELECT action FROM pass_bulk_runs WHERE id = 'new-unvoid'")).toEqual({
      action: 'unvoid',
    });
  });

  it('keeps the developer-org guard: no Live run for a developer org', async () => {
    const { env, fx } = await setupKit();
    const dev = await makeOrg(fx, { slug: 'runs-dev', name: 'Dev', kind: 'developer' });
    await expect(
      run(
        env.DB,
        `INSERT INTO pass_bulk_runs (id, org_id, mode, action, state, total, starter, created_at, moved_at)
         VALUES ('dev-live', ?, 'live', 'unvoid', 'done', 1, '{}', 1, 2)`,
        [dev.id],
      ),
    ).rejects.toThrow(/no Live data/);
  });
});
