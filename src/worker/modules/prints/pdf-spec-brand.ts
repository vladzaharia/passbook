/** The org's own pass colours for a design whose palette is `brand` (the pass keeps its own when none are set). */
import type { PassColours } from '../../../passkit/print/palette.ts';
import type { PaperDesign } from '../../../passkit/template/paper.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBranding } from '../passes/branding.ts';
import { getOrg } from '../passes/repo-read-issuance.ts';
import { getOrgSettings } from '../settings/service.ts';

/** The org's public site, for a print's `link: org-site` code. */
export async function orgSiteOf(ctx: ServiceContext, orgId: string): Promise<string | undefined> {
  return (await getOrgSettings(ctx, orgId))['org.website'];
}

export async function brandColours(
  ctx: ServiceContext,
  orgId: string,
  design: PaperDesign,
  pass: PassColours,
): Promise<PassColours | undefined> {
  if (design.palette !== 'brand') return undefined;
  const org = await getOrg(ctx.env.DB, orgId);
  const colors = readBranding(org?.branding).colors;
  if (!colors) return undefined;
  return {
    bg: colors.background ?? pass.bg,
    fg: colors.foreground ?? pass.fg,
    label: colors.label ?? pass.label,
  };
}
