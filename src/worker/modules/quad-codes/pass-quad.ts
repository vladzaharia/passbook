import type { Mode } from '../../../shared/contracts/common.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import { quadOf } from './derive.ts';

/**
 * The canonical Q of a pass from its row, with the full key opened through the seam; null when the pass has
 * no code. A row under a retired key root, or a seal gone missing, costs that pass its code: it logs and answers null.
 */
export async function quadOfPassRow(
  ctx: ServiceContext,
  pass: { id: string; orgId: string; mode: Mode; scanCodeDigest: string | null },
  row: { gen: number; salt: number; keyVersion: number },
): Promise<string | null> {
  try {
    const fullKey = await scanCodeOf(ctx, pass);
    if (fullKey === null) return null;
    return await quadOf(ctx.env, {
      source: 'pass',
      orgId: pass.orgId,
      mode: pass.mode,
      fullKey,
      ...row,
    });
  } catch (error) {
    if (
      !(error instanceof AppError) ||
      (error.code !== 'SCAN_CODE_SEAL_MISSING' && error.code !== 'MAC_ROOT_UNAVAILABLE')
    )
      throw error;
    ctx.log.error('quad.code_unavailable', { code: error.code, orgId: pass.orgId });
    return null;
  }
}
