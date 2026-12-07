import type { Mode } from '../../../shared/contracts/common.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanCodeOf, scanCodesOf } from '../passes/stored-pass-json.ts';
import { quadOf } from './derive.ts';

type PassRow = { gen: number; salt: number; keyVersion: number };

/** A row under a retired key root, or a seal gone missing, costs that pass its code: it logs and answers null. */
function unavailable(ctx: ServiceContext, orgId: string, error: unknown): null {
  if (
    !(error instanceof AppError) ||
    (error.code !== 'SCAN_CODE_SEAL_MISSING' && error.code !== 'MAC_ROOT_UNAVAILABLE')
  )
    throw error;
  ctx.log.error('quad.code_unavailable', { code: error.code, orgId });
  return null;
}

async function quadOfKey(
  ctx: ServiceContext,
  pass: { orgId: string; mode: Mode },
  row: PassRow,
  fullKey: string | null,
): Promise<string | null> {
  if (fullKey === null) return null;
  try {
    return await quadOf(ctx.env, {
      source: 'pass',
      orgId: pass.orgId,
      mode: pass.mode,
      fullKey,
      ...row,
    });
  } catch (error) {
    return unavailable(ctx, pass.orgId, error);
  }
}

/**
 * The canonical Q of a pass from its row, with the full key opened through the seam; null when the pass has
 * no code. A row under a retired key root, or a seal gone missing, costs that pass its code: it logs and answers null.
 */
export async function quadOfPassRow(
  ctx: ServiceContext,
  pass: { id: string; orgId: string; mode: Mode; scanCodeDigest: string | null },
  row: PassRow,
): Promise<string | null> {
  let fullKey: string | null;
  try {
    fullKey = await scanCodeOf(ctx, pass);
  } catch (error) {
    return unavailable(ctx, pass.orgId, error);
  }
  return quadOfKey(ctx, pass, row, fullKey);
}

/**
 * `quadOfPassRow` for many passes of one org and mode, the seals read in chunks rather than one by one.
 * Each pass answers as the single form does; a pass with no entry in `rows` is left out.
 */
export async function quadsOfPassRows(
  ctx: ServiceContext,
  scope: { orgId: string; mode: Mode },
  passes: readonly { id: string; scanCodeDigest: string | null }[],
  rows: ReadonlyMap<string, PassRow>,
): Promise<Map<string, string | null>> {
  const wanted = passes.filter((p) => rows.has(p.id));
  const keys = await scanCodesOf(ctx, scope, wanted);
  const out = new Map<string, string | null>();
  for (const p of wanted) {
    const result = keys.get(p.id);
    const row = rows.get(p.id);
    if (!result || !row) continue;
    out.set(
      p.id,
      result.status === 'rejected'
        ? unavailable(ctx, scope.orgId, result.reason)
        : await quadOfKey(ctx, { ...scope }, row, result.value),
    );
  }
  return out;
}
