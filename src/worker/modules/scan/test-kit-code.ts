import { run } from '../../platform/db.ts';
import type { Kit } from '../passes/pass-test-fixtures.ts';
import { readScanCodeSeal } from '../passes/repo-scan-code-seal.ts';
import { revealScanCode } from '../passes/scan-code-seal.ts';

/** The scan code of a stored pass, opened from its seal when the column holds a digest. */
export async function revealedCode(kit: Kit, passId: string, orgId = kit.org.id): Promise<string> {
  const row = await kit.env.DB.prepare('SELECT scan_code FROM passes WHERE id = ? AND org_id = ?')
    .bind(passId, orgId)
    .first<{ scan_code: string | null }>();
  const seal = await readScanCodeSeal(kit.env.DB, orgId, passId);
  const code = await revealScanCode(
    kit.env,
    { id: passId, orgId, scanCode: row?.scan_code ?? null },
    seal,
  );
  return code ?? '';
}

/** Sets a column the service would not let a test reach, for staging a state. */
export const setPass = (kit: Kit, id: string, set: string, params: (string | number | null)[]) =>
  run(kit.env.DB, `UPDATE passes SET ${set} WHERE id = ?`, [...params, id]);

/** A camera read of a pass's code, for a pass whose `scanCode` holds the code (the column switch off, or just issued). */
export const codeOf = (pass: { scanCode: string | null }) => ({
  code: pass.scanCode ?? '',
  method: 'camera' as const,
});
