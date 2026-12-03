import { describe, expect, it } from 'vitest';
import { destructiveFailures, missingBaseVerdict, normalizeRef } from './destructive-failures.ts';
import { findDestructive } from './destructive-sql.ts';

const kinds = (sql: string) => findDestructive(sql).map((d) => d.kind);

describe('findDestructive', () => {
  it.each([
    ['DROP TABLE t;', ['drop-table']],
    ['drop table if exists "t";', ['drop-table']],
    ['ALTER TABLE t DROP COLUMN c;', ['drop-column']],
    ['ALTER TABLE t DROP c;', ['drop-column']],
    ['ALTER TABLE t RENAME COLUMN a TO b;', ['rename-column']],
    ['ALTER TABLE t RENAME a TO b;', ['rename-column']],
    ['ALTER TABLE t RENAME TO u;', ['rename-table']],
    ['DELETE FROM t;', ['delete-no-where']],
    ['UPDATE t SET a = 1;', ['update-no-where']],
    ['UPDATE t SET a = (SELECT 1 FROM u WHERE u.id = 1);', ['update-no-where']],
    ['REPLACE INTO t (a) VALUES (1);', ['replace']],
    ['INSERT OR REPLACE INTO t (a) VALUES (1);', ['replace']],
    ['UPDATE OR REPLACE t SET a = 1 WHERE b = 2;', ['replace']],
    ['INSERT INTO t SELECT * FROM u ON CONFLICT (a) DO UPDATE SET b = NULL;', ['upsert-select']],
  ])('flags %s', (sql, expected) => {
    expect(kinds(sql)).toEqual(expected);
  });

  it.each([
    'DELETE FROM t WHERE id = 1;',
    'UPDATE t SET a = 1 WHERE b = 2;',
    'DROP INDEX i;',
    'DROP TRIGGER tr;',
    'DROP VIEW v;',
    'ALTER TABLE t ADD COLUMN c TEXT;',
    'INSERT INTO t (a) VALUES (1) ON CONFLICT (a) DO UPDATE SET a = 2;',
    'INSERT INTO t SELECT * FROM u ON CONFLICT (a) DO UPDATE SET b = 1 WHERE t.b < 1;',
    'CREATE TABLE t (a TEXT);',
    'DELETE FROM t WHERE id IS NOT NULL;',
  ])('allows %s', (sql) => {
    expect(kinds(sql)).toEqual([]);
  });

  it.each([
    'DELETE FROM t WHERE 1;',
    'DELETE FROM t WHERE true;',
    'DELETE FROM t WHERE 1 = 1;',
    "DELETE FROM t WHERE id = 'x' OR 1;",
    'DELETE FROM t WHERE id = 2 OR (1=1);',
    'UPDATE t SET e = NULL WHERE 1;',
  ])('treats an always-true filter as none: %s', (sql) => {
    expect(kinds(sql)).toHaveLength(1);
  });

  it('ignores comments and string literals', () => {
    const sql = `-- DROP TABLE t;
      /* DELETE FROM t; */
      INSERT INTO t (a) VALUES ('DROP TABLE x; DELETE FROM y; it''s');`;
    expect(kinds(sql)).toEqual([]);
  });

  it('does not let a quoted identifier hide a statement or stand in for WHERE', () => {
    expect(
      kinds('CREATE TRIGGER tr AFTER INSERT ON s BEGIN SELECT 1 AS "case"; END; DELETE FROM orgs;'),
    ).toEqual(['delete-no-where']);
    expect(kinds('DELETE FROM orgs AS "where";')).toEqual(['delete-no-where']);
    expect(kinds('UPDATE orgs AS [where] SET name = NULL;')).toEqual(['update-no-where']);
    expect(kinds('CREATE TABLE "x;DROP TABLE orgs" (a);')).toEqual([]);
    expect(kinds('CREATE VIEW v_end AS SELECT 1 AS end; DELETE FROM `t`;')).toEqual([
      'delete-no-where',
    ]);
  });

  it('handles several statements per file', () => {
    expect(kinds('DELETE FROM a WHERE x = 1;\nDROP TABLE b;\nUPDATE c SET d = 1;')).toEqual([
      'drop-table',
      'update-no-where',
    ]);
  });

  it('checks the body of a trigger, but not the trigger itself', () => {
    expect(
      kinds(
        'CREATE TRIGGER t AFTER INSERT ON s BEGIN DELETE FROM orgs; END; INSERT INTO s VALUES (1);',
      ),
    ).toEqual(['delete-no-where']);
    const ok = `CREATE TRIGGER tr AFTER DELETE ON a BEGIN
      DELETE FROM b WHERE a_id = OLD.id;
      UPDATE c SET n = CASE WHEN 1 THEN 2 ELSE 3 END WHERE id = OLD.c;
    END;`;
    expect(kinds(ok)).toEqual([]);
  });

  it('fails closed on an unterminated trigger', () => {
    expect(kinds('CREATE TRIGGER tr AFTER INSERT ON s BEGIN SELECT 1;')).toEqual(['unparsed']);
  });

  it('reports a rename-style rebuild once, naming the table', () => {
    const sql = `CREATE TABLE t_new (a TEXT);
      INSERT INTO t_new SELECT a FROM t;
      DROP TABLE t;
      ALTER TABLE t_new RENAME TO t;`;
    expect(findDestructive(sql)).toMatchObject([{ kind: 'table-rebuild', table: 't' }]);
  });

  it('reports a _keep_ rebuild once and ignores the temporary copy', () => {
    const sql = `CREATE TABLE _keep_t AS SELECT * FROM t;
      DROP TABLE t;
      CREATE TABLE t (a TEXT);
      INSERT INTO t SELECT a FROM _keep_t;
      DROP TABLE _keep_t;`;
    expect(findDestructive(sql)).toMatchObject([{ kind: 'table-rebuild', table: 't' }]);
  });

  it('does not suppress a rename by a similarly named drop', () => {
    expect(kinds('DROP TABLE xorgs; ALTER TABLE a RENAME TO orgs;')).toEqual([
      'drop-table',
      'rename-table',
    ]);
    expect(() => findDestructive('ALTER TABLE a RENAME TO "o(rg";')).not.toThrow();
  });
});

describe('tables the migration did not create', () => {
  it('IF NOT EXISTS does not make a table new', () => {
    expect(kinds('CREATE TABLE IF NOT EXISTS orgs (id); DROP TABLE orgs;')).toEqual(['drop-table']);
    expect(
      kinds('CREATE TABLE IF NOT EXISTS orgs (id); ALTER TABLE orgs RENAME TO orgs_gone;'),
    ).toEqual(['rename-table']);
  });

  it('a TEMP table is another schema', () => {
    expect(kinds('CREATE TEMP TABLE orgs (id); DROP TABLE main.orgs;')).toEqual(['drop-table']);
    expect(kinds('CREATE TABLE temp.orgs (id); DROP TABLE orgs;')).toEqual(['drop-table']);
  });

  it('a plain CREATE TABLE is new, with or without main.', () => {
    expect(kinds('CREATE TABLE a (id); DROP TABLE a;')).toEqual([]);
    expect(kinds('CREATE TABLE main.a (id); DROP TABLE a;')).toEqual([]);
  });
});

describe('upsert from a select', () => {
  it('allows a filtered source select (the trigger pattern)', () => {
    const sql =
      'INSERT INTO dirty (i, n) SELECT id, 1 FROM inst WHERE pass_id = NEW.id ON CONFLICT (i) DO UPDATE SET n = n + 1;';
    expect(kinds(sql)).toEqual([]);
  });

  it('allows a join and a filtered DO UPDATE, refuses WHERE true', () => {
    expect(
      kinds(
        'INSERT INTO d SELECT a.id FROM a JOIN b ON b.x = a.x WHERE true ON CONFLICT (i) DO UPDATE SET n = 1 WHERE d.n < 1;',
      ),
    ).toEqual([]);
    expect(
      kinds('INSERT INTO d SELECT id FROM a WHERE true ON CONFLICT (i) DO UPDATE SET n = 1;'),
    ).toEqual(['upsert-select']);
  });
});

describe('destructiveFailures', () => {
  const added = [{ name: '0900_x.sql', sql: 'DROP TABLE t;\nALTER TABLE u DROP COLUMN c;' }];
  const allow = { file: '0900_x.sql', kind: 'drop-table', table: 't', reason: 'retired' } as const;

  it('fails an added destructive migration', () => {
    expect(destructiveFailures(added, [])).toHaveLength(2);
  });

  it('allows only the named statement, not the rest of the file', () => {
    expect(destructiveFailures(added, [allow])).toHaveLength(1);
  });

  it('does not accept another table, column, kind or file', () => {
    expect(destructiveFailures(added, [{ ...allow, table: 'other' }])).toHaveLength(2);
    expect(destructiveFailures(added, [{ ...allow, kind: 'drop-column' }])).toHaveLength(2);
    expect(destructiveFailures(added, [{ ...allow, file: '0901_y.sql' }])).toHaveLength(2);
    const col = { file: '0900_x.sql', kind: 'drop-column', table: 'u', reason: 'r' } as const;
    expect(destructiveFailures(added, [allow, col])).toHaveLength(1);
    expect(destructiveFailures(added, [allow, { ...col, column: 'c' }])).toEqual([]);
  });
});

describe('base ref handling', () => {
  it('fails, not skips, when the base is missing in CI', () => {
    expect(missingBaseVerdict({ CI: 'true' })).toBe('fail');
    expect(missingBaseVerdict({})).toBe('skip');
  });

  it('falls back to the parent commit for the all-zero ref of a first push', () => {
    expect(normalizeRef('0000000000000000000000000000000000000000')).toBe('HEAD^');
    expect(normalizeRef('origin/main')).toBe('origin/main');
  });

  it('covers an auxiliary Worker migration by its workers/ path', () => {
    const aux = [{ name: 'workers/w/0001_x.sql', sql: 'DROP TABLE t;' }];
    const [line] = destructiveFailures(aux, []);
    expect(line).toMatch(/^workers\/w\/0001_x\.sql: drop-table on t/);
    expect(
      destructiveFailures(aux, [
        { file: 'workers/w/0001_x.sql', kind: 'drop-table', table: 't', reason: 'r' },
      ]),
    ).toEqual([]);
    expect(
      destructiveFailures(aux, [
        { file: '0001_x.sql', kind: 'drop-table', table: 't', reason: 'r' },
      ]),
    ).toHaveLength(1);
  });
});
