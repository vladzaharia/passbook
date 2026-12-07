import { describe, expect, it } from 'vitest';
import { SESSION_SQL_SITES, sessionSqlImports } from './check-session-sql.ts';

const IMPORT = (names: string) =>
  `import { ${names} } from '../../platform/repo-session-strength-sql.ts';`;

describe('check-session-sql', () => {
  it('refuses a helper import from a file outside the list', () => {
    for (const name of ['STRONG_AMR_SQL', 'consoleSessionSql', 'strongForOrgSql'])
      expect(sessionSqlImports('src/worker/modules/x/repo.ts', IMPORT(name))).toHaveLength(1);
    expect(
      sessionSqlImports(
        'src/worker/modules/x/repo.ts',
        IMPORT('STRONG_AMR_SQL, consoleSessionSql'),
      ),
    ).toHaveLength(2);
  });

  it('refuses a listed file importing a helper it has no reason for', () => {
    expect(
      sessionSqlImports('src/worker/modules/workbench/repo.ts', IMPORT('STRONG_AMR_SQL')),
    ).toHaveLength(1);
  });

  it('allows a listed site, the owner, tests and a commented import', () => {
    expect(
      sessionSqlImports('src/worker/modules/workbench/repo.ts', IMPORT('strongForOrgSql')),
    ).toEqual([]);
    expect(
      sessionSqlImports(
        'src/worker/platform/repo-session-strength-sql.ts',
        IMPORT('STRONG_AMR_SQL'),
      ),
    ).toEqual([]);
    expect(sessionSqlImports('src/worker/modules/x/a.test.ts', IMPORT('STRONG_AMR_SQL'))).toEqual(
      [],
    );
    expect(
      sessionSqlImports('src/worker/modules/x/repo.ts', `// ${IMPORT('STRONG_AMR_SQL')}`),
    ).toEqual([]);
  });

  it('gives every site a reason', () => {
    for (const site of Object.values(SESSION_SQL_SITES))
      expect(site.reason.length).toBeGreaterThan(10);
  });
});
