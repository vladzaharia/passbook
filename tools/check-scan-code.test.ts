import { describe, expect, it } from 'vitest';
import {
  contractCodeFields,
  scanCodeViolations,
  unclassifiedPassJson,
  unreviewedScanCodeCompare,
  unreviewedScanCodeRead,
} from './check-scan-code.ts';

// Not a reviewed caller (me/service.ts became one with the QuadCode display).
const OUTSIDE = 'src/worker/modules/orgs/service.ts';

describe('check-scan-code', () => {
  it('refuses a reveal, open or mint outside the reviewed callers', () => {
    expect(scanCodeViolations(OUTSIDE, 'await revealScanCode(env, pass, seal);')).toHaveLength(1);
    expect(scanCodeViolations(OUTSIDE, 'openPassJson(json, code);')).toHaveLength(1);
    expect(scanCodeViolations(OUTSIDE, 'await mintScanCode(ctx, owner);')).toHaveLength(1);
  });

  it('refuses the sentinel literal and the code bytes outside the seam', () => {
    expect(scanCodeViolations(OUTSIDE, "const s = '[[pb-scan-code]]';")).toHaveLength(1);
    expect(scanCodeViolations(OUTSIDE, 'toBase32(fromBase64Url(x));')).toHaveLength(1);
  });

  it('refuses every seam function outside the reviewed callers', () => {
    for (const name of [
      'freshScanCode',
      'newScanCode',
      'sealScanCode',
      'readScanCodeSeal',
      'readScanCodeSeals',
    ])
      expect(scanCodeViolations(OUTSIDE, `${name}(ctx);`), name).toHaveLength(1);
  });

  it('refuses a scanner file that opens a code through the QuadCode readers, but not the roster', () => {
    for (const name of ['quadOfPassRow', 'quadsOfPassRows', 'scanCodesOf', 'scanCodeOf'])
      expect(
        scanCodeViolations('src/worker/modules/scan/other.ts', `await ${name}(ctx);`),
        name,
      ).toHaveLength(1);
    expect(
      scanCodeViolations('src/worker/modules/scan/roster-quad.ts', 'await quadsOfPassRows(ctx);'),
    ).toEqual([]);
  });

  it('refuses the at-rest test switch in any non-test file, even a reviewed caller', () => {
    const caller = 'src/worker/modules/passes/create-row.ts';
    for (const text of [
      "import { setAtRestForTests } from './scan-code-at-rest.ts';",
      "import { setAtRestForTests as flip } from './scan-code-at-rest.ts';",
      "import { setAtRest } from '../../../../test/helpers/at-rest.ts';",
    ]) {
      expect(scanCodeViolations(OUTSIDE, text), text).toHaveLength(1);
      expect(scanCodeViolations(caller, text), text).toHaveLength(1);
    }
    expect(
      scanCodeViolations(
        'src/worker/modules/passes/x.test.ts',
        "import { setAtRest } from '../../../../test/helpers/at-rest.ts';",
      ),
    ).toEqual([]);
  });

  it('refuses the practice mirror, which takes its not-found code from the seam helper', () => {
    expect(
      scanCodeViolations('src/worker/modules/scan/practice-mirror.ts', 'newScanCode(ctx);'),
    ).toHaveLength(1);
    expect(
      scanCodeViolations('src/worker/modules/scan/practice-mirror.ts', 'absentScanCode(ctx);'),
    ).toHaveLength(0);
  });

  it('refuses the scanner side, except its test kit and the legacy mint in jobs', () => {
    const call = 'await revealScanCode(env, pass, seal);';
    expect(scanCodeViolations('src/worker/modules/scan/act.ts', call)).toHaveLength(1);
    expect(scanCodeViolations('src/worker/modules/scan/test-kit.ts', call)).toHaveLength(0);
    expect(scanCodeViolations('src/worker/modules/scan/jobs.ts', 'newScanCode(ctx);')).toHaveLength(
      0,
    );
  });

  it('refuses the stored-pass-json openers on the scanner side, except the practice kit', () => {
    for (const name of ['scanCodeOf', 'openStored', 'openStoredPassJson']) {
      const call = `await ${name}(ctx, pass);`;
      expect(scanCodeViolations('src/worker/modules/scan/lookup.ts', call), name).toHaveLength(1);
      expect(
        scanCodeViolations('src/worker/modules/scan/practice-kit.ts', call),
        name,
      ).toHaveLength(0);
      expect(scanCodeViolations(OUTSIDE, call), name).toHaveLength(0);
    }
  });

  it('names the backfill, not a parameter, as the caller', () => {
    expect(
      scanCodeViolations(
        'src/worker/modules/passes/scan-code-at-rest-job.ts',
        'sealScanCode(c, o);',
      ),
    ).toHaveLength(0);
    expect(
      scanCodeViolations('src/worker/modules/passes/repo-other.ts', 'mintScanCode(c, o);'),
    ).toHaveLength(1);
  });

  it('exempts only tests from the seam rule, not a production fixtures file', () => {
    const call = 'await mintScanCode(ctx, owner);';
    expect(scanCodeViolations('src/worker/modules/me/service.test.ts', call)).toHaveLength(0);
    expect(scanCodeViolations('test/helpers/factories.ts', call)).toHaveLength(0);
    expect(scanCodeViolations('e2e/support/pass.ts', call)).toHaveLength(0);
    expect(scanCodeViolations('src/worker/modules/me/pass-fixtures.ts', call)).toHaveLength(1);
    expect(scanCodeViolations('src/worker/modules/me/pass-test-fixtures.ts', call)).toHaveLength(1);
  });

  it('allows the seam, its reviewed callers, tests and comments', () => {
    const call = 'await mintScanCode(ctx, owner);';
    expect(scanCodeViolations('src/worker/modules/passes/scan-code-seal.ts', call)).toHaveLength(0);
    expect(scanCodeViolations('src/worker/modules/passes/create-row.ts', call)).toHaveLength(0);
    expect(scanCodeViolations('src/worker/modules/me/service.test.ts', call)).toHaveLength(0);
    expect(scanCodeViolations(OUTSIDE, '// revealScanCode opens it')).toHaveLength(0);
  });

  it('fails a new SQL compare of scan_code with a parameter and passes a reviewed one', () => {
    const sql = 'SELECT id FROM passes p WHERE p.scan_code = ?';
    expect(unreviewedScanCodeCompare('src/worker/modules/foo/repo-new.ts', sql)).toHaveLength(1);
    expect(
      unreviewedScanCodeCompare(
        'src/worker/modules/foo/repo-new.ts',
        'WHERE p.scan_code IN (?, ?)',
      ),
    ).toHaveLength(1);
    expect(unreviewedScanCodeCompare('tools/dev/new.ts', 'p.scan_code IS ?')).toHaveLength(1);
    expect(
      unreviewedScanCodeCompare('src/worker/modules/scan/repo-spec-pass.ts', sql),
    ).toHaveLength(0);
    expect(unreviewedScanCodeCompare('src/worker/modules/foo/repo-new.test.ts', sql)).toHaveLength(
      0,
    );
    expect(unreviewedScanCodeCompare('src/worker/modules/foo/new-fixtures.ts', sql)).toHaveLength(
      0,
    );
    expect(
      unreviewedScanCodeCompare(
        'src/worker/modules/foo/repo-new.ts',
        'SELECT scan_code FROM passes',
      ),
    ).toHaveLength(0);
    expect(
      unreviewedScanCodeCompare('src/worker/modules/foo/repo-new.ts', `// scan_code = ?\nSELECT 1`),
    ).toHaveLength(0);
  });

  it('catches the other spellings of a scan_code compare', () => {
    const file = 'src/worker/modules/foo/repo-new.ts';
    for (const sql of [
      'WHERE p.scan_code = ?1',
      'WHERE ? = p.scan_code',
      'WHERE ?2 = scan_code',
      'exists("passes", { id, scan_code: digest })',
    ])
      expect(unreviewedScanCodeCompare(file, sql), sql).toHaveLength(1);
    expect(unreviewedScanCodeCompare(file, 'row: { scan_code: string | null }')).toHaveLength(0);
  });

  it('fails a new pass_json reader and passes a classified one', () => {
    const sql = 'SELECT pass_json FROM pass_versions WHERE pass_id = ?';
    expect(unclassifiedPassJson('src/worker/modules/foo/repo-new.ts', sql)).toHaveLength(1);
    expect(unclassifiedPassJson('tools/dev/new.ts', sql)).toHaveLength(1);
    expect(unclassifiedPassJson('src/worker/modules/passes/repo-history.ts', sql)).toHaveLength(0);
    expect(unclassifiedPassJson('src/worker/modules/foo/repo-new.test.ts', sql)).toHaveLength(0);
    expect(unclassifiedPassJson('src/worker/modules/foo/new-fixtures.ts', sql)).toHaveLength(0);
  });

  it('fails a hash, digest or scan-code field in a scanner or tag contract, except the reviewed two', () => {
    const rel = 'src/shared/contracts/scan-act.ts';
    expect(
      contractCodeFields(rel, 'z.object({ code: z.string(), codeHash: z.string() })'),
    ).toHaveLength(1);
    expect(contractCodeFields(rel, 'z.object({ rosterDigest: z.string() })')).toHaveLength(1);
    expect(contractCodeFields(rel, 'z.object({ scanCode: z.string() })')).toHaveLength(1);
    expect(
      contractCodeFields(
        'src/shared/contracts/tag-records.ts',
        'z.object({ entryHash: z.string(), requestHash: z.string() })',
      ),
    ).toHaveLength(0);
    const digest = 'z.object({ codeDigest: z.string(), hash: z.string() })';
    expect(contractCodeFields('src/shared/contracts/scan-practice-kit.ts', digest)).toHaveLength(0);
    expect(contractCodeFields('src/shared/contracts/scan.ts', digest)).toHaveLength(2);
    for (const other of ['nfc-tags.ts', 'guest-codes.ts', 'scan-help.ts', 'scanners.ts'])
      expect(
        contractCodeFields(`src/shared/contracts/${other}`, 'a: { passHash: 1 }'),
        other,
      ).toHaveLength(1);
  });

  it('leaves tests, comments and other contracts alone', () => {
    const field = 'z.object({ codeHash: z.string() })';
    expect(contractCodeFields('src/shared/contracts/scan-act.test.ts', field)).toHaveLength(0);
    expect(contractCodeFields('src/shared/contracts/billing.ts', field)).toHaveLength(0);
    expect(
      contractCodeFields('src/shared/contracts/scan-act.ts', '// codeHash: removed'),
    ).toHaveLength(0);
  });

  it('fails a new SELECT of the scan_code column and passes a reviewed one', () => {
    const sql = 'SELECT pp.persona_id, p.scan_code FROM passes p';
    const file = 'src/worker/modules/foo/repo-new.ts';
    expect(unreviewedScanCodeRead(file, sql)).toHaveLength(1);
    expect(unreviewedScanCodeRead(file, 'SELECT p.scan_code AS c\nFROM passes p')).toHaveLength(1);
    expect(
      unreviewedScanCodeRead('src/worker/modules/scan/repo-practice-codes.ts', sql),
    ).toHaveLength(0);
    expect(unreviewedScanCodeRead('src/worker/modules/foo/repo-new.test.ts', sql)).toHaveLength(0);
    expect(unreviewedScanCodeRead(file, 'SELECT id FROM passes WHERE scan_code = ?')).toHaveLength(
      0,
    );
    expect(
      unreviewedScanCodeRead(
        file,
        'SELECT 1 FROM x WHERE EXISTS (SELECT 1 FROM passes WHERE scan_code = ?)',
      ),
    ).toHaveLength(0);
  });

  it('fails a star select over passes, bare or aliased, and passes the rest', () => {
    const file = 'src/worker/modules/foo/repo-new.ts';
    for (const sql of [
      'SELECT * FROM passes WHERE id = ?',
      'SELECT p.* FROM passes p WHERE p.id = ?',
      'SELECT DISTINCT p.* FROM bundles b JOIN passes AS p ON p.id = b.pass_id',
      'SELECT passes.*, (SELECT count(*) FROM registrations r) AS n FROM passes',
      'SELECT *,\n  (SELECT count(*) FROM registrations r WHERE r.pass_id = passes.id) AS n\n FROM passes',
    ])
      expect(unreviewedScanCodeRead(file, sql), sql).toHaveLength(1);
    for (const sql of [
      'SELECT * FROM templates WHERE id = ?',
      'SELECT t.* FROM templates t JOIN passes p ON p.template_id = t.id',
      'SELECT count(*) FROM passes',
      'SELECT id, org_id FROM passes',
      '// SELECT * FROM passes\nSELECT 1',
    ])
      expect(unreviewedScanCodeRead(file, sql), sql).toHaveLength(0);
    expect(
      unreviewedScanCodeRead('src/worker/modules/passes/repo-map.ts', 'SELECT * FROM passes'),
    ).toHaveLength(0);
    expect(
      unreviewedScanCodeRead('src/worker/platform/new.ts', 'SELECT * FROM passes'),
    ).toHaveLength(1);
  });

  it('catches scan_code after a scalar subquery and a constant holding the column name', () => {
    const file = 'src/worker/modules/foo/repo-new.ts';
    expect(
      unreviewedScanCodeRead(
        file,
        'SELECT (SELECT count(*) FROM registrations r WHERE r.pass_id = p.id) AS n, p.scan_code FROM passes p',
      ),
    ).toHaveLength(1);
    expect(unreviewedScanCodeRead(file, "const COL = 'scan_code';")).toHaveLength(1);
    expect(unreviewedScanCodeRead(file, 'const COL = `p.scan_code`;')).toHaveLength(1);
    expect(unreviewedScanCodeRead(file, "const KIND = 'scan_codes';")).toHaveLength(0);
    expect(unreviewedScanCodeRead(file, "// const COL = 'scan_code';\nSELECT 1")).toHaveLength(0);
    expect(
      unreviewedScanCodeRead(
        'src/worker/modules/scan/repo-practice.ts',
        "const COL = 'scan_code';",
      ),
    ).toHaveLength(0);
  });

  it('treats a listed wrapper as an opener, so importers must be reviewed callers', () => {
    const wrappers = { 'src/worker/modules/passes/create-row.ts': ['practiceCodeOf'] };
    const use = "import { practiceCodeOf } from './create-row.ts';\npracticeCodeOf(kit);";
    expect(scanCodeViolations(OUTSIDE, use, wrappers)).toHaveLength(1);
    expect(scanCodeViolations(OUTSIDE, use, {})).toHaveLength(0);
    expect(scanCodeViolations('src/worker/modules/passes/rolling-emit.ts', use, wrappers)).toEqual(
      [],
    );
    expect(scanCodeViolations(OUTSIDE, '// practiceCodeOf', wrappers)).toHaveLength(0);
  });

  it('fails an unlisted export that calls an opener, and passes a listed one', () => {
    const file = 'src/worker/modules/passes/create-row.ts';
    const text = 'export async function practiceCodeOf(k: Kit) {\n  return revealScanCode(k);\n}\n';
    expect(scanCodeViolations(file, text, {})).toHaveLength(1);
    expect(scanCodeViolations(file, text, { [file]: ['practiceCodeOf'] })).toHaveLength(0);
    expect(
      scanCodeViolations(file, 'export const codeOf = async (k: Kit) => revealScanCode(k);\n', {}),
    ).toHaveLength(1);
    expect(
      scanCodeViolations(
        file,
        'export function plain() {\n  return 1;\n}\nfunction helper() {\n  return revealScanCode(1);\n}\n',
        {},
      ),
    ).toHaveLength(0);
  });

  it('ends an export at the next top-level statement, so a route registration is not its body', () => {
    const file = 'src/worker/modules/passes/create-row.ts';
    const quad = { 'src/worker/modules/quad-codes/service.ts': ['quadCodeOfPass'] };
    const route = 'register(r, spec, async () => quadCodeOfPass(x));\n';
    const plain = "export function langOf() {\n  return 'en';\n}\n";
    expect(scanCodeViolations(file, plain + route, quad)).toHaveLength(0);
    const wrapper = 'export function langOf() {\n  return quadCodeOfPass(x);\n}\n';
    expect(scanCodeViolations(file, wrapper + route, quad)).toEqual([
      expect.stringContaining('exports langOf'),
    ]);
  });

  it('refuses a non-seam file that re-exports an opener or a whole seam file', () => {
    for (const text of [
      "export { scanCodeOf } from './stored-pass-json.ts';",
      "export { scanCodeOf as codeOf } from './stored-pass-json.ts';",
      "export * from './scan-code-seal.ts';",
    ])
      expect(scanCodeViolations(OUTSIDE, text, {}), text).toHaveLength(1);
    for (const text of [
      "export { other } from './stored-pass-json.ts';",
      "export * from './unrelated.ts';",
    ])
      expect(scanCodeViolations(OUTSIDE, text, {}), text).toHaveLength(0);
    expect(
      scanCodeViolations(
        'src/worker/modules/passes/scan-code.ts',
        "export * from './scan-code-seal.ts';",
        {},
      ),
    ).toHaveLength(0);
  });
});
