import { quadText } from '../../../shared/quad-code.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { quadOf, quadRefOf } from './derive.ts';
import { livePassQuadRow, staticQuadEligible } from './repo.ts';

/**
 * `XXXX XXXX` of a pass's live static row for a scan code, derived at emit; null when the pass has no row, rolls
 * or holds a guest code, or when the row was made for another scan code (a rotation not yet written).
 * Pure reads: no key material is stored.
 */
export async function passQuadText(
  ctx: Pick<ServiceContext, 'env'>,
  pass: { id: string; orgId: string },
  fullKey: string,
): Promise<string | null> {
  const row = await livePassQuadRow(ctx.env.DB, pass.orgId, pass.id);
  if (!row || !(await staticQuadEligible(ctx.env.DB, pass.orgId, pass.id))) return null;
  const q = await quadOf(ctx.env, {
    source: 'pass',
    orgId: pass.orgId,
    mode: row.mode,
    fullKey,
    gen: row.gen,
    salt: row.salt,
    keyVersion: row.key_version,
  });
  return (await quadRefOf(ctx.env, pass.orgId, row.mode, q, row.key_version)) === row.ref
    ? quadText(q)
    : null;
}
