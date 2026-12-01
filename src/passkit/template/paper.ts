/**
 * The optional `paper` block of `wallet.template.json` (delivery channels design, section 4): how a
 * printed ticket looks. Versioned design, strict zod. Absent means "derived": the layout reads the
 * shared pass-view roles (paper-content.ts). Paper never prints the scan lookup field or the scan
 * code; the door credential on paper is the print code.
 */
import type { PassStyle, TemplateManifest } from '../types.ts';
import { kindOf } from './paper-kinds.ts';
import { type PaperKind, resolvePaper, withKind } from './paper-schema.ts';

export { lookupIsPublic, paperManifestIssues } from './paper-issues.ts';
export * from './paper-schema.ts';
export {
  CODE128_MIN_MM,
  PAPER_SHEETS,
  PAPER_SIZES,
  PAPER_SPECS,
  type PaperLayout,
  type PaperSheet,
  type PaperSize,
  type PaperSpec,
  pageSizeOf,
  sheetApplies,
  sheetFits,
  supportsCode128,
} from './paper-sizes.ts';

/**
 * Whether the holder's link may print, from the manifest alone: the block's `holder`, else the
 * class's default (an ID is staff-only), the class being the block's or the derived one.
 */
type ClassSource =
  | {
      paper?: unknown;
      display?: unknown;
      scan?: unknown;
      bindings?: TemplateManifest['bindings'];
    }
  | null
  | undefined;

/** The class paper reads a template as: the block's `kind`, else the one derived from the manifest. */
export function holderClassOf(manifest: ClassSource, style?: PassStyle): PaperKind {
  return (
    resolvePaper(manifest?.paper).kind ?? (manifest ? kindOf(manifest, style, {}) : 'admission')
  );
}

export function holderMayPrint(manifest: ClassSource, style?: PassStyle): boolean {
  return withKind(resolvePaper(manifest?.paper), holderClassOf(manifest, style)).holder;
}
