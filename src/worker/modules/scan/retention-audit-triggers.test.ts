import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { kit } from './repo-scan-retention-proof-setup-test-fixtures.ts';
import { startRun } from './retention-audit.ts';
import { ctx, errors, send, setupAudit } from './retention-audit-test-fixtures.ts';
import { liveSchemaHashes, RETENTION_SCHEMA } from './retention-audit-triggers.ts';

beforeAll(setupAudit);
beforeEach(() => {
  errors.mockClear();
  send.mockClear();
});

const GUARD = 'scan_retention_seals_purge_only';
const NO_DELETE = 'scan_retention_checkpoints_no_delete';

const sqlOf = async (name: string) => {
  const row = await first<{ sql: string }>(
    kit.env.DB,
    "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
    [name],
  );
  if (!row) throw new Error(`no trigger ${name}`);
  return row.sql;
};

const drift = () =>
  errors.mock.calls.find(([event]) => event === 'scan.retention_audit_triggers')?.[1] as
    | { code: string; missing: string[]; extra: string[]; altered: string[] }
    | undefined;

describe('the retention trigger check', () => {
  it('matches what the migrations create; a migration that changes a trigger updates the map', async () => {
    expect(
      await liveSchemaHashes(kit.env.DB),
      'Re-take RETENTION_SCHEMA from this diff only for an intended schema change in a migration; the reviewer confirms it.',
    ).toEqual(RETENTION_SCHEMA);
    expect(Object.keys(RETENTION_SCHEMA)).toContain(GUARD);
    expect(Object.keys(RETENTION_SCHEMA)).toContain('scan_retention_seals');
    expect(Object.keys(RETENTION_SCHEMA)).toContain('sqlite_autoindex_scan_retention_seals_1');
  });

  it('alerts an extra index on a retention table', async () => {
    await run(kit.env.DB, 'CREATE INDEX audit_extra_ix ON scan_retention_seals (seq)');
    try {
      await startRun(ctx());
    } finally {
      await run(kit.env.DB, 'DROP INDEX audit_extra_ix');
    }
    expect(drift()).toMatchObject({ missing: [], extra: ['audit_extra_ix'], altered: [] });
  });

  it('alerts a guard neutered inside a string, where a comment marker hides the change', async () => {
    const sql = await sqlOf(NO_DELETE);
    const neutered = sql.replace(
      "'scan retention checkpoint is append only'",
      "'scan/*') WHERE 0; SELECT ('*/retention checkpoint is append only'",
    );
    expect(neutered).not.toBe(sql);
    await run(kit.env.DB, `DROP TRIGGER ${NO_DELETE}`);
    await run(kit.env.DB, neutered);
    try {
      await startRun(ctx());
    } finally {
      await run(kit.env.DB, `DROP TRIGGER ${NO_DELETE}`);
      await run(kit.env.DB, sql);
    }
    expect(drift()).toMatchObject({ missing: [], extra: [], altered: [NO_DELETE] });
    expect(send).toHaveBeenCalled();
  });

  it('alerts a trigger that differs only by a comment', async () => {
    const sql = await sqlOf(NO_DELETE);
    await run(kit.env.DB, `DROP TRIGGER ${NO_DELETE}`);
    await run(kit.env.DB, sql.replace(/BEGIN/i, 'BEGIN /* note */'));
    try {
      await startRun(ctx());
    } finally {
      await run(kit.env.DB, `DROP TRIGGER ${NO_DELETE}`);
      await run(kit.env.DB, sql);
    }
    expect(drift()).toMatchObject({ altered: [NO_DELETE] });
  });

  it('passes a run whose triggers are the migrations’', async () => {
    await startRun(ctx());
    expect(drift()).toBeUndefined();
  });

  it('alerts a dropped trigger', async () => {
    const sql = await sqlOf(GUARD);
    await run(kit.env.DB, `DROP TRIGGER ${GUARD}`);
    try {
      await startRun(ctx());
    } finally {
      await run(kit.env.DB, sql);
    }
    expect(drift()).toMatchObject({
      code: 'SCAN_RETENTION_TRIGGERS',
      missing: [GUARD],
      extra: [],
      altered: [],
    });
    expect(send).toHaveBeenCalled();
  });

  it('alerts an altered trigger', async () => {
    const sql = await sqlOf(NO_DELETE);
    await run(kit.env.DB, `DROP TRIGGER ${NO_DELETE}`);
    await run(kit.env.DB, sql.replace(/BEGIN/i, 'WHEN 0 BEGIN'));
    try {
      await startRun(ctx());
    } finally {
      await run(kit.env.DB, `DROP TRIGGER ${NO_DELETE}`);
      await run(kit.env.DB, sql);
    }
    expect(drift()).toMatchObject({ missing: [], extra: [], altered: [NO_DELETE] });
    expect(send).toHaveBeenCalled();
  });

  it('alerts an extra trigger on a retention table', async () => {
    await run(
      kit.env.DB,
      'CREATE TRIGGER audit_extra AFTER INSERT ON scan_retention_seals BEGIN SELECT 1; END',
    );
    try {
      await startRun(ctx());
    } finally {
      await run(kit.env.DB, 'DROP TRIGGER audit_extra');
    }
    expect(drift()).toMatchObject({ missing: [], extra: ['audit_extra'], altered: [] });
  });

  // Last: dropping the column may not restore the table's SQL byte for byte.
  it('alerts a retention table whose definition changed', async () => {
    await run(kit.env.DB, 'ALTER TABLE scan_retention_purges ADD COLUMN audit_extra TEXT');
    try {
      await startRun(ctx());
    } finally {
      await run(kit.env.DB, 'ALTER TABLE scan_retention_purges DROP COLUMN audit_extra');
    }
    expect(drift()).toMatchObject({ missing: [], extra: [], altered: ['scan_retention_purges'] });
  });
});
