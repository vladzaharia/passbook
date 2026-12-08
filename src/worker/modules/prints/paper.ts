import {
  holderMayPrint,
  type PaperDesign,
  resolvePaper,
  withKind,
} from '../../../passkit/template/paper.ts';
import { bestImage, imageSlots, printArtSlot } from '../../../passkit/template/paper-assets.ts';
import { type PaperContent, paperContent } from '../../../passkit/template/paper-content-static.ts';
import { forAudience } from '../../../passkit/template/paper-region.ts';
import type { PassJson, TemplateManifest } from '../../../passkit/types.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveTemplate } from '../passes/builder.ts';
import type { Pass } from '../passes/repo-map.ts';
import { stripQuadJson } from '../passes/scan-code-at-rest.ts';
import {
  guestInputOf,
  openStored,
  readStoredPassJson,
  scanCodeOf,
} from '../passes/stored-pass-json.ts';
import { passJsonAtVersion } from '../public/repo.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { getOrgSettings } from '../settings/service.ts';
import * as repo from './repo.ts';

const zones = new WeakMap<ServiceContext, Map<string, Promise<string | undefined>>>();

/**
 * The org's `org.timeZone`, which picks Letter over A4 and the holder's home sheet. Read once per
 * org for a context (a bulk job builds one context for all its passes).
 */
function orgZone(ctx: ServiceContext, orgId: string): Promise<string | undefined> {
  const byOrg = zones.get(ctx) ?? new Map<string, Promise<string | undefined>>();
  zones.set(ctx, byOrg);
  let hit = byOrg.get(orgId);
  if (!hit) {
    hit = getOrgSettings(ctx, orgId).then((s) => s['org.timeZone']);
    byOrg.set(orgId, hit);
  }
  return hit;
}

/** `paper.holder: false` keeps printing with staff: the holder's link neither prints nor reprints nor voids. */
export async function assertHolderMayPrint(ctx: ServiceContext, pass: Pass): Promise<void> {
  const manifest = await repo.manifestOf(ctx.env.DB, pass.templateId, pass.templateVersion);
  if (!holderMayPrint(manifest))
    throw new ForbiddenError('Printing is available from the organizer.', 'PRINT_STAFF_ONLY');
}

/** Image files the ticket draws, by file name: the template's logo and the art slot its content names. */
export interface PaperFiles {
  logo?: string;
  art?: string;
  /** The sheet leads with the holder's photo (a badge or ID). */
  photo?: true;
  /** Print art by slot (`print-front`, `print-logo`, ...): file names the engine draws at 300 dpi. */
  print?: Record<string, string>;
}

/** The template's print art by slot; `art.front` and `art.back` name another file for that face. */
export function printFiles(
  assets: readonly { name: string }[],
  art?: { front?: string; back?: string },
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of assets) {
    const slot = printArtSlot(a.name);
    if (slot) out[slot] = a.name;
  }
  const front = artFile(assets, art?.front);
  const back = artFile(assets, art?.back);
  if (front) out['print-front'] = front;
  if (back) out['print-back'] = back;
  return out;
}

/** The file an `art` name points at: the name itself or `<name>.png`. */
const artFile = (assets: readonly { name: string }[], name: string | undefined) =>
  name ? assets.find((a) => a.name === name || a.name === `${name}.png`)?.name : undefined;

/** Names in `art` that no file answers to (`print` means the face's own print art). */
export function missingPrintArt(
  assets: readonly { name: string }[],
  art?: { front?: string; back?: string },
): string[] {
  return [art?.front, art?.back].filter(
    (n): n is string => n !== undefined && n !== 'print' && !artFile(assets, n),
  );
}

export interface PaperTicket {
  design: PaperDesign;
  content: PaperContent;
  files: PaperFiles;
}

/** The ticket's words for this pass, from its stored pass.json at the current version. */
export async function paperTicket(
  ctx: ServiceContext,
  pass: Pass,
  audience: 'holder' | 'staff',
): Promise<PaperTicket | null> {
  const [manifest, raw, template, zone] = await Promise.all([
    repo.manifestOf(ctx.env.DB, pass.templateId, pass.templateVersion),
    passJsonAtVersion(ctx.env.DB, pass.id, pass.version),
    resolveTemplate(ctx, pass.orgId, pass.templateId, pass.templateVersion),
    orgZone(ctx, pass.orgId),
  ]);
  if (!raw) return null;
  // The words and the denied code are the opened ones, so the guard sees what a pre-seal print saw.
  // The pass's own QuadCode stays out: a print shows its own, and voiding it must revoke what it shows.
  const scanCode = await scanCodeOf(ctx, pass);
  const passJson: PassJson = await openStored(
    ctx,
    pass,
    stripQuadJson(readStoredPassJson(raw)),
    scanCode,
  );
  // A holder prints at home (the region's sheet); staff print the exact page.
  const base = forAudience(resolvePaper(manifest?.paper), audience, zone);
  const images = imageSlots(template.assets);
  const content = paperContent({
    passJson,
    manifest: (manifest ?? {}) as Pick<
      TemplateManifest,
      'wallets' | 'behaviors' | 'inputs' | 'lookups' | 'scan' | 'display' | 'name' | 'bindings'
    >,
    personalization: await guestInputOf(ctx, pass),
    scanCode,
    design: base,
    images,
    orgTimeZone: await readOrgTimeZone(ctx.env.DB, pass.orgId),
  });
  // One answer for who may print, the one mint, reprint, void and the print link read.
  const design = { ...withKind(base, content.kind), holder: holderMayPrint(manifest) };
  const logo = bestImage(template.assets, 'logo');
  const art = content.art ? bestImage(template.assets, content.art) : undefined;
  const print = printFiles(template.assets, design.art);
  if (missingPrintArt(template.assets, design.art).length > 0)
    ctx.log.warn('prints.art_missing', {
      code: 'PRINT_ART_MISSING',
      orgId: pass.orgId,
      templateId: pass.templateId,
    });
  return {
    design,
    content,
    files: {
      ...(logo ? { logo } : {}),
      ...(art ? { art } : {}),
      ...(Object.keys(print).length > 0 ? { print } : {}),
      ...(content.photo ? { photo: true as const } : {}),
    },
  };
}
