import { rosterHash } from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { rollingKeyMaterial } from '../passes/rolling-keys.ts';
import { rollingRowsOf } from './repo-rolling-marks.ts';

/**
 * Each rolling pass's roster hash (D14): `sha256('r:' + handle)`, 128 bits. The handle is opened from the
 * pass's own sealed seed and goes no further: the list holds the hash, never a handle, a key or a seed.
 */
export async function rollingRosterHashes(
  ctx: ServiceContext,
  orgId: string,
  mode: string,
  passIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const rows = passIds.length ? await rollingRowsOf(ctx.env.DB, orgId, mode, passIds) : [];
  if (!rows.length) return out;
  const ring = await loadKekRing(ctx.env);
  for (const row of rows) {
    const { handle } = await rollingKeyMaterial(ctx.env, ring, row, 'G');
    out.set(row.passId, await rosterHash(handle));
  }
  return out;
}
