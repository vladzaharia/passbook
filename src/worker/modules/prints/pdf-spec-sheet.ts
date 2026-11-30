/** What a spec design needs beyond the print itself: the org's brand and site, the door secrets and the zone. */
import type { PassColours } from '../../../passkit/print/palette.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import type { PaperDesign } from '../../../passkit/template/paper.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { brandColours, orgSiteOf } from './pdf-spec-brand.ts';
import type { SpecSheet } from './pdf-spec-input.ts';
import { doorSecrets } from './pdf-spec-secrets.ts';

export const SPEC_FALLBACK = 'PRINT_SPEC_FALLBACK';

export interface SpecContext {
  zone: string;
  brand?: PassColours | undefined;
  orgSite?: string | undefined;
}

/** The org's zone, brand colours and site: read once, they key the PDF cache and shape the sheet. */
export async function specContext(
  ctx: ServiceContext,
  pass: Pass,
  paper: PaperDesign,
  colors: PassColours,
): Promise<SpecContext> {
  return {
    zone: await readOrgTimeZone(ctx.env.DB, pass.orgId),
    brand: await brandColours(ctx, pass.orgId, paper, colors),
    orgSite: await orgSiteOf(ctx, pass.orgId),
  };
}

/** The sheet the engine takes: the print, its images and the context. */
export async function specSheetFor(
  ctx: ServiceContext,
  pass: Pass,
  base: Omit<SpecSheet, 'images' | 'secrets' | 'brand' | 'orgSite'>,
  images: SpecSheet['images'],
  known?: SpecContext,
): Promise<{ sheet: SpecSheet; zone: string }> {
  const { zone, brand, orgSite } =
    known ?? (await specContext(ctx, pass, base.design, base.content.colors));
  return {
    zone,
    sheet: {
      ...base,
      images,
      secrets: await doorSecrets(ctx, pass),
      ...(brand ? { brand } : {}),
      ...(orgSite ? { orgSite } : {}),
    },
  };
}

/**
 * The one log of a design the engine did not draw. A refusal is a setting it declines (warn); a
 * failure (`error` given) is a bug to fix (error). Never the message, never a value of the print.
 */
export function logSpecFallback(
  ctx: ServiceContext,
  event: 'prints.pdf_spec_fallback' | 'prints.page_spec_fallback',
  pass: Pass,
  spec: PrintDesign,
  reason: string,
  error?: unknown,
): void {
  const fields = {
    code: SPEC_FALLBACK,
    reason,
    design: spec.id,
    passId: pass.id,
    orgId: pass.orgId,
    ...(error instanceof Error ? { errorClass: error.name } : {}),
  };
  if (error === undefined) ctx.log.warn(event, fields);
  else ctx.log.error(event, fields);
}
