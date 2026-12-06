import type { TemplateManifest } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { quadText } from '../../../shared/quad-code.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { quadOf } from '../quad-codes/derive.ts';
import { passQuadText } from '../quad-codes/pass-text.ts';
import { staticQuadEligible } from '../quad-codes/repo.ts';
import { planPassQuad } from '../quad-codes/service.ts';

/** True when the manifest reads `{{pass.quadCode}}`. */
export const usesQuadCode = (manifest: TemplateManifest): boolean =>
  /pass\.quadCode\b/.test(JSON.stringify([manifest.bindings ?? [], manifest.display ?? null]));

/** True when a barcode's alt text is bound to `{{pass.scanCode}}`: the build swaps it for the typed code. */
export const altReadsScanCode = (manifest: TemplateManifest): boolean =>
  (manifest.bindings ?? []).some(
    (b) =>
      'barcode' in b.to &&
      b.to.prop === 'altText' &&
      typeof b.value === 'string' &&
      /pass\.scanCode\b/.test(b.value),
  );

/**
 * The QuadCode text for a build that reads `pass.quadCode`: the pass's live row when it was made for this scan
 * code, else the row the write that follows will plan (same generation and salt, so the signed text matches).
 * Null for a rolling or guest pass. Never stored: the stored JSON holds a sentinel.
 */
export async function quadTextForBuild(
  ctx: ServiceContext,
  req: { orgId: string; passId: string; scanCode?: string; mode?: Mode },
): Promise<string | null> {
  if (!req.scanCode) return null;
  const pass = { id: req.passId, orgId: req.orgId };
  const stored = await first<{ mode: Mode }>(
    ctx.env.DB,
    'SELECT mode FROM passes WHERE org_id = ? AND id = ?',
    [req.orgId, req.passId],
  );
  // A written pass that rolls or holds a guest code has no static code; a pass not yet written is the caller's word.
  if (stored && !(await staticQuadEligible(ctx.env.DB, req.orgId, req.passId))) return null;
  const live = await passQuadText(ctx, pass, req.scanCode);
  if (live !== null) return live;
  const mode = stored?.mode ?? req.mode;
  if (!mode) return null;
  const plan = await planPassQuad(ctx, { ...pass, mode }, req.scanCode);
  return quadText(
    await quadOf(ctx.env, {
      source: 'pass',
      orgId: req.orgId,
      mode,
      fullKey: req.scanCode,
      gen: plan.gen,
      salt: plan.salt,
      keyVersion: plan.keyVersion,
    }),
  );
}
