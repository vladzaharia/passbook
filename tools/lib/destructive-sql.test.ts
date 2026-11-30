import { describe, expect, it } from 'vitest';
import { destructiveFailures } from './destructive-failures.ts';
import { findDestructive } from './destructive-sql.ts';

const kinds = (sql: string) => findDestructive(sql).map((d) => d.kind);

describe('findDestructive', () => {
  it.each([
    ['DROP TABLE t;', ['drop-table']],
    ['drop table if exists "t";', ['drop-table']],
    ['ALTER TABLE t DROP COLUMN c;', ['drop-column']],
    ['ALTER TABLE t RENAME COLUMN a TO b;', ['rename-column']],
    ['ALTER TABLE t RENAME TO u;', ['rename-table']],
    ['DELETE FROM t;', ['delete-no-where']],
    ['UPDATE t SET a = 1;', ['update-no-where']],
    ['UPDATE t SET a = (SELECT 1 FROM u WHERE u.id = 1);', ['update-no-where']],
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
    'CREATE TABLE t (a TEXT);',
  ])('allows %s', (sql) => {
    expect(kinds(sql)).toEqual([]);
  });

  it('ignores comments and string literals', () => {
    const sql = `-- DROP TABLE t;
      /* DELETE FROM t; */
      INSERT INTO t (a) VALUES ('DROP TABLE x; DELETE FROM y; it''s');`;
    expect(kinds(sql)).toEqual([]);
  });

  it('handles several statements per file', () => {
    expect(kinds('DELETE FROM a WHERE x = 1;\nDROP TABLE b;\nUPDATE c SET d = 1;')).toEqual([
      'drop-table',
      'update-no-where',
    ]);
  });

  it('treats a trigger body as a definition, not a statement', () => {
    const sql = `CREATE TRIGGER tr AFTER DELETE ON a BEGIN
      DELETE FROM b;
      UPDATE c SET n = CASE WHEN 1 THEN 2 ELSE 3 END;
    END;
    DROP TABLE z;`;
    expect(kinds(sql)).toEqual(['drop-table']);
  });

  it('reports a table rebuild once', () => {
    const sql = `CREATE TABLE t_new (a TEXT);
      INSERT INTO t_new SELECT a FROM t;
      DROP TABLE t;
      ALTER TABLE t_new RENAME TO t;`;
    expect(kinds(sql)).toEqual(['table-rebuild']);
  });
});

describe('destructiveFailures', () => {
  const added = [{ name: '0900_x.sql', sql: 'DROP TABLE t;' }];

  it('fails an added destructive migration', () => {
    expect(destructiveFailures(added, [])).toHaveLength(1);
  });

  it('passes when the allowlist names the file and kind', () => {
    expect(
      destructiveFailures(added, [{ file: '0900_x.sql', kind: 'drop-table', reason: 'retired' }]),
    ).toEqual([]);
  });

  it('does not accept another kind or another file', () => {
    expect(
      destructiveFailures(added, [{ file: '0900_x.sql', kind: 'drop-column', reason: 'r' }]),
    ).toHaveLength(1);
    expect(
      destructiveFailures(added, [{ file: '0901_y.sql', kind: 'drop-table', reason: 'r' }]),
    ).toHaveLength(1);
  });
});
