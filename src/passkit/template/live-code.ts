import {
  type LiveCodeClash,
  type LiveCodePlacement,
  liveCodeClashes,
  liveCodePlacementSchema,
} from '../art/placement.ts';
import type { TemplateManifest, ValidationIssue } from '../types.ts';

const CLASH: Record<LiveCodeClash, string> = {
  poster: 'The LiveCode lockup leaves the poster.',
  header: 'The LiveCode lockup overlaps the header row. Keep it at least 68 pt from the top.',
  plate: 'The LiveCode lockup overlaps the barcode. Move it above 106 pt or beside the barcode.',
  footer: 'The LiveCode lockup overlaps the name and fields at the bottom.',
};

/**
 * The `liveCode` block: where the lockup sits on poster art. A placement that collides with the header
 * row or any position of the barcode plate is a build error (`LIVE_CODE_PLACEMENT`), never moved for you.
 */
export function liveCodeIssues(manifest: TemplateManifest): ValidationIssue[] {
  const block = manifest.liveCode as unknown;
  if (block === undefined) return [];
  const parsed = liveCodePlacementSchema.safeParse(block);
  if (!parsed.success)
    return parsed.error.issues.map((i) => ({
      severity: 'error',
      code: 'LIVE_CODE_BLOCK',
      message: `liveCode: ${i.message}`,
      path: ['liveCode', ...i.path].join('/'),
    }));
  return liveCodeClashes(parsed.data).map((clash) => ({
    severity: 'error',
    code: 'LIVE_CODE_PLACEMENT',
    message: CLASH[clash],
    path: 'liveCode',
  }));
}

/** The template's lockup placement with defaults filled. Throws on a block the build would refuse. */
export function liveCodePlacementOf(manifest: TemplateManifest): LiveCodePlacement {
  const parsed = liveCodePlacementSchema.safeParse(manifest.liveCode ?? {});
  if (!parsed.success || liveCodeClashes(parsed.data).length > 0)
    throw new Error('The template has an invalid liveCode block.');
  return parsed.data;
}
