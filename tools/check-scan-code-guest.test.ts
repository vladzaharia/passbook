import { describe, expect, it } from 'vitest';
import { guestCodeViolations } from './check-scan-code-guest.ts';

const OUTSIDE = 'src/worker/modules/me/repo.ts';
const LISTED = 'src/worker/modules/passes/publish-flow-prepare.ts';
const SEAM_FILE = 'src/worker/modules/passes/guest-code-seal.ts';

describe('check-scan-code guest seals', () => {
  it('refuses an unlisted file that reveals a guest code, and passes a listed one', () => {
    const call = 'await revealGuestCode(env, pass, seal);';
    expect(guestCodeViolations(OUTSIDE, call)).toHaveLength(1);
    expect(guestCodeViolations(LISTED, call)).toEqual([]);
    expect(guestCodeViolations(SEAM_FILE, call)).toEqual([]);
    expect(guestCodeViolations('src/worker/modules/me/x.test.ts', call)).toEqual([]);
  });

  it('refuses every guest opener, minter and writer outside the listed callers', () => {
    for (const name of [
      'readGuestCodeSeal',
      'sealGuestCode',
      'guestCodeDigest',
      'guestBuildInput',
      'newGuestCode',
      'reserveGuestCode',
      'withGuestCode',
      'insertGuestCodeSeal',
      'upsertGuestCodeSeal',
      'openGuestMark',
      'holderViewJson',
    ])
      expect(guestCodeViolations(OUTSIDE, `${name}(ctx);`), name).toHaveLength(1);
  });

  it('refuses an unlisted writer of pass_guest_code_seals and passes a listed one', () => {
    const sql = "db.prepare('INSERT INTO pass_guest_code_seals (pass_id) VALUES (?)');";
    expect(guestCodeViolations(OUTSIDE, sql)).toHaveLength(1);
    expect(
      guestCodeViolations('src/worker/modules/passes/repo-guest-code-at-rest.ts', sql),
    ).toEqual([]);
    expect(guestCodeViolations(OUTSIDE, "g.upsert('pass_guest_codes', c, v);")).toHaveLength(1);
  });

  it('refuses the mark literal outside the seam', () => {
    expect(guestCodeViolations(OUTSIDE, "const m = '[[pb-guest-code]]';")).toHaveLength(1);
  });

  it('refuses an unlisted export of a listed caller that calls an opener', () => {
    const text = 'export async function leak(ctx) {\n  return revealGuestCode(ctx);\n}\n';
    expect(guestCodeViolations(LISTED, text)).toHaveLength(1);
  });

  it('ignores comments', () => {
    expect(guestCodeViolations(OUTSIDE, '// revealGuestCode(x)')).toEqual([]);
  });
});
