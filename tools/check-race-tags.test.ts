import { describe, expect, it } from 'vitest';
import { reachedTags, sqlTextMatchers, tagProblems } from './check-race-tags.ts';

const tpl = (name: string) => `db.prepare(\`\${${name}} SELECT 1\`);`;
const rel = 'src/worker/modules/scan/x.test.ts';
const file = (...lines: string[]) => ['const db = new Proxy(real, {});', ...lines].join('\n');

describe('sqlTextMatchers', () => {
  it('flags an interceptor that matches SQL text', () => {
    expect(
      sqlTextMatchers(rel, file('if (sql.includes("INSERT INTO scans")) fire();')),
    ).toHaveLength(1);
    expect(sqlTextMatchers(rel, file('if (/UPDATE scans/.test(sql)) fire();'))).toHaveLength(1);
    expect(sqlTextMatchers(rel, file('if (String(sql).includes("x")) fire();'))).toHaveLength(1);
  });

  it('reports file and line', () => {
    expect(sqlTextMatchers(rel, file('if (sql.includes("x")) fire();'))[0]).toMatch(
      /^src\/.*x\.test\.ts:2: /,
    );
  });

  it('accepts a tag match', () => {
    expect(sqlTextMatchers(rel, file('if (sql.includes(RACE_GATE_WRITE)) fire();'))).toEqual([]);
    expect(sqlTextMatchers(rel, file('if (sql.includes(tag)) fire();'))).toEqual([]);
  });

  it('exempts a line marked sql-shape and comment lines', () => {
    expect(sqlTextMatchers(rel, file('if (sql.includes("x")) shape(); // sql-shape'))).toEqual([]);
    expect(sqlTextMatchers(rel, file('// sql.includes("x") is not allowed'))).toEqual([]);
  });

  it('ignores a file with no interceptor machinery', () => {
    expect(sqlTextMatchers(rel, 'if (sql.includes("x")) fire();')).toEqual([]);
  });
});

describe('matcher edges', () => {
  it('accepts a tag after a space and flags SQL under another name', () => {
    expect(sqlTextMatchers(rel, file('if (sql.includes( RACE_GATE_WRITE)) fire();'))).toEqual([]);
    expect(sqlTextMatchers(rel, file('if (batchSql.includes("x")) fire();'))).toHaveLength(1);
    expect(sqlTextMatchers(rel, file('if (/x/i.test(statementText)) fire();'))).toHaveLength(1);
  });
});

describe('tagProblems', () => {
  const defs = 'src/worker/platform/race-tag.ts';
  const def = (...tags: string[]) => tags.map((t) => `export const ${t};`).join('\n');
  const src = tpl('RACE_A');
  const test = 'const m = (sql: string) => sql.includes(RACE_A);';
  const imp = "import { RACE_A } from './race-tags.ts';";
  const used = { 'src/a.ts': src, 'src/a.test.ts': test };

  it('accepts a tag used in production and in a test', () => {
    const files = { [defs]: def("RACE_A = '/* race:a */'"), ...used };
    expect(tagProblems(files, [defs])).toEqual([]);
  });

  it('flags a duplicate value', () => {
    const files = { [defs]: def("RACE_A = '/* race:a */'", "RACE_B = '/* race:a */'"), ...used };
    expect(tagProblems(files, [defs]).some((p) => p.includes('share the value'))).toBe(true);
  });

  it('flags a tag with no production use or no test use', () => {
    const d = def("RACE_A = '/* race:a */'");
    expect(tagProblems({ [defs]: d, 'src/a.test.ts': test }, [defs])).toEqual([
      'RACE_A has no production use',
    ]);
    expect(tagProblems({ [defs]: d, 'src/a.ts': src }, [defs])).toEqual(['RACE_A has no test use']);
  });

  it('rejects a bare import for both rules', () => {
    const d = def("RACE_A = '/* race:a */'");
    const files = { [defs]: d, 'src/a.ts': imp, 'src/a.test.ts': `${imp}\nvoid 0;` };
    expect(tagProblems(files, [defs])).toEqual([
      'RACE_A has no production use',
      'RACE_A has no test use',
    ]);
  });

  it('accepts a builder use and an interceptor use', () => {
    const d = def("RACE_A = '/* race:a */'");
    const files = {
      [defs]: d,
      'src/a.ts': `${imp}\nimport { writePart } from './w.ts';\nwritePart(sql, params, RACE_A);`,
      'src/a.test.ts': `${imp}\nimport { beforeBatch } from './t.ts';\nbeforeBatch(env, RACE_A, hook);`,
    };
    expect(tagProblems(files, [defs])).toEqual([]);
  });
});

describe('reachedTags', () => {
  const imports = "import { RACE_A } from './t.ts';\nexport { RACE_B } from './t.ts';";

  it('ignores imports, exports and bare mentions', () => {
    for (const test of [false, true]) {
      expect([...reachedTags(imports, test)]).toEqual([]);
      expect([...reachedTags('RACE_A;', test)]).toEqual([]);
    }
  });

  it('rejects expect(RACE_X) and log(RACE_X) in source and tests', () => {
    for (const test of [false, true]) {
      expect([...reachedTags('expect(RACE_A).toBeDefined(); log(RACE_B);', test)]).toEqual([]);
      expect([...reachedTags(tpl('RACE_A').replace('prepare', 'log'), test)]).toEqual([]);
    }
  });

  it('counts builder arguments and templates in source', () => {
    const decl = "import { update, writePart, stmt } from './b.ts';";
    const text = `${decl} f({ at: RACE_A }); ${tpl('RACE_B')} const c = RACE_C; update(db, { tag: RACE_D });`;
    expect([...reachedTags(text, false)].sort()).toEqual(['RACE_B', 'RACE_D']);
    expect([...reachedTags(`${decl} const t = RACE_A; writePart(sql, [], t);`, false)]).toEqual([
      'RACE_A',
    ]);
    expect([
      ...reachedTags(
        `${decl} const s = (x: string) => \`\${RACE_A} SELECT 1\`; stmt(db, s('x'));`,
        false,
      ),
    ]).toEqual(['RACE_A']);
  });

  it('rejects generic callee names and unresolved builders', () => {
    const decl = "import { writePart } from './b.ts';";
    for (const text of [
      'cache.first(RACE_A);',
      'arr.all(RACE_A);',
      'list.update(RACE_A);',
      'writePart(sql, [], RACE_A);',
      `${decl} cache.writePart(RACE_A);`,
      `${decl} const q = (x: string) => \`\${RACE_A} SELECT 1\`; log(q('x'));`,
      `${decl} const q = (x: string) => \`\${RACE_A} SELECT 1\`;`,
    ]) {
      expect([...reachedTags(text, false)]).toEqual([]);
    }
    expect([...reachedTags('function f(d: D1Database) { d.first(RACE_A); }', false)]).toEqual([
      'RACE_A',
    ]);
    expect([...reachedTags('env.DB.prepare(RACE_A);', false)]).toEqual(['RACE_A']);
  });

  it('counts interceptor helper arguments, objects, aliases and loops in tests', () => {
    const decl = "import { beforeBatch, raceGate, hook } from './t.ts';";
    const text = `${decl} beforeBatch(env, RACE_A, h); raceGate({ at: RACE_B }); const c = RACE_C; hook(c);`;
    expect([...reachedTags(text, true)].sort()).toEqual(['RACE_A', 'RACE_B', 'RACE_C']);
    const loop = `${decl} for (const t of [RACE_A, RACE_B]) beforeBatch(env, t, h);`;
    expect([...reachedTags(loop, true)].sort()).toEqual(['RACE_A', 'RACE_B']);
    const map = `${decl} [RACE_A].map((t) => beforeBatch(env, t, h));`;
    expect([...reachedTags(map, true)]).toEqual(['RACE_A']);
  });

  it('rejects unresolved helpers and non-interceptor includes in tests', () => {
    const decl = "import { beforeBatch } from './t.ts';";
    for (const text of [
      'beforeBatch(env, RACE_A, h);',
      `${decl} prepare(RACE_A);`,
      `${decl} [RACE_A].includes(RACE_A);`,
      `${decl} const list = ['x']; list.includes(RACE_A);`,
      `${decl} expect(RACE_A).toBeDefined(); log(RACE_A);`,
    ]) {
      expect([...reachedTags(text, true)]).toEqual([]);
    }
    expect([...reachedTags('const m = (sql: string) => sql.includes(RACE_A);', true)]).toEqual([
      'RACE_A',
    ]);
  });
});
