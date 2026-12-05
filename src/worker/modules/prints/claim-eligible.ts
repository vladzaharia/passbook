import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { hasClaimCode } from '../../../passkit/template/paper-design-issues.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { passReplaceable } from '../channels/replaceable.ts';
import * as repo from './repo.ts';

/**
 * The one rule for a claim code: paper `add` on, a holder-printable kind, a design with a claim slot, and a pass
 * whose credential can be replaced (a static one cannot be rotated when the print ends: neither a barcode that is
 * not the scan code nor a lookup number, which a rotation would carry over unchanged). The sheet draws the code
 * by it and the claim accepts it by it.
 */
export async function claimEligible(
  ctx: ServiceContext,
  pass: { templateId: string; templateVersion: string },
  paper: { add?: boolean | undefined; holder: boolean },
  spec: PrintDesign | undefined,
): Promise<boolean> {
  if (!spec || paper.add !== true || !paper.holder || !hasClaimCode(spec)) return false;
  if (!(await passReplaceable(ctx, pass))) return false;
  const manifest = await repo.manifestOf(ctx.env.DB, pass.templateId, pass.templateVersion);
  const scan = manifest?.scan as { lookup?: { input?: unknown } } | undefined;
  return !scan?.lookup?.input;
}
