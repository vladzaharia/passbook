import { describe, expect, it } from 'vitest';
import { scanCodeViolations, unclassifiedPassJson } from './check-scan-code.ts';

const OUTSIDE = 'src/worker/modules/me/service.ts';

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

  it('refuses the scanner side, except its test kit', () => {
    const call = 'await revealScanCode(env, pass, seal);';
    expect(scanCodeViolations('src/worker/modules/scan/act.ts', call)).toHaveLength(1);
    expect(scanCodeViolations('src/worker/modules/scan/test-kit.ts', call)).toHaveLength(0);
  });

  it('allows the seam, its reviewed callers, tests and comments', () => {
    const call = 'await mintScanCode(ctx, owner);';
    expect(scanCodeViolations('src/worker/modules/passes/scan-code-seal.ts', call)).toHaveLength(0);
    expect(scanCodeViolations('src/worker/modules/passes/create-row.ts', call)).toHaveLength(0);
    expect(scanCodeViolations('src/worker/modules/me/service.test.ts', call)).toHaveLength(0);
    expect(scanCodeViolations(OUTSIDE, '// revealScanCode opens it')).toHaveLength(0);
  });

  it('fails a new pass_json reader and passes a classified one', () => {
    const sql = 'SELECT pass_json FROM pass_versions WHERE pass_id = ?';
    expect(unclassifiedPassJson('src/worker/modules/foo/repo-new.ts', sql)).toHaveLength(1);
    expect(unclassifiedPassJson('tools/dev/new.ts', sql)).toHaveLength(1);
    expect(unclassifiedPassJson('src/worker/modules/passes/repo-history.ts', sql)).toHaveLength(0);
    expect(unclassifiedPassJson('src/worker/modules/foo/repo-new.test.ts', sql)).toHaveLength(0);
    expect(unclassifiedPassJson('src/worker/modules/foo/new-fixtures.ts', sql)).toHaveLength(0);
  });
});
