import { revealGuestCode } from '../../src/worker/modules/passes/guest-code-seal.ts';
import { readGuestCodeSeal } from '../../src/worker/modules/passes/repo-guest-code-seal.ts';

/** The code a guest pass was issued or rotated with: the plaintext lives only in its seal. */
export async function guestCodeOf(
  env: { DB: D1Database },
  pass: { id: string; orgId: string },
): Promise<string> {
  return revealGuestCode(env, pass, await readGuestCodeSeal(env.DB, pass.orgId, pass.id));
}
