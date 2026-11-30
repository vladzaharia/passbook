/**
 * The per-pass PDF through the print engine (01 2.5): when the template's paper design names a
 * design of the registry, the scene is laid out once and drawn with the PDF pen. Any refusal
 * returns nothing, after a logged `PRINT_SPEC_FALLBACK`, and the caller draws the legacy way.
 */
import type { PDFDocument } from 'pdf-lib';
import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { composeSheet } from '../../../passkit/print/compose.ts';
import { hasFrame } from '../../../passkit/print/frames.ts';
import { layoutScene } from '../../../passkit/print/layout.ts';
import { resolveId } from '../../../passkit/print/registry.ts';
import type { Scene } from '../../../passkit/print/scene.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { formatOf, isCard } from '../../../passkit/print/schema-base.ts';
import { type PaperDesign, sheetApplies } from '../../../passkit/template/paper.ts';
import { sheetLayout } from '../../../passkit/template/paper-geometry.ts';
import type { PaperSize } from '../../../passkit/template/paper-sizes.ts';
import type { PrintFace, PrintTurn } from '../../../shared/contracts/prints.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { pdfFingerprint } from './pdf-cache.ts';
import type { AssetSource } from './pdf-fonts.ts';
import { embedSceneImages } from './pdf-images-scene.ts';
import type { ImageSource } from './pdf-images-types.ts';
import { renderScene } from './pdf-scene.ts';
import type { SceneDrawing } from './pdf-scene-code.ts';
import { imageRefs, type SpecSheet, specInput } from './pdf-spec-input.ts';
import { incompleteScene, unsupportedKey } from './pdf-spec-refuse.ts';

export type { SpecSheet } from './pdf-spec-input.ts';

export const SPEC_FALLBACK = 'PRINT_SPEC_FALLBACK';

/** The registry design the paper block names (by id or alias) and the size has a frame for. */
export function specDesignOf(
  paper: PaperDesign,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): PrintDesign | undefined {
  const id = paper.design ? resolveId(paper.design, designs) : undefined;
  const found = id ? designs.find((d) => d.id === id) : undefined;
  return found && hasFrame(found, paper.size) ? found : undefined;
}

/** The full hash of the resolved design: an edit to it is a new version for every cache. */
export const designHash = (design: PrintDesign): Promise<string> => pdfFingerprint(design);

export interface SpecOptions {
  assets: AssetSource;
  zone: string;
  face: PrintFace;
  turn: PrintTurn;
}

/** The engine's answer: the PDF, or why it refused. An engine failure is not cached by the caller. */
export type SpecResult = Uint8Array | { refused: string; engineFailure: boolean };

/** A laid-out print and what its pen needs: the scene, the image sources by ref and the ink. */
export interface SpecScene {
  scene: Scene<SceneDrawing>;
  sources: Map<string, ImageSource>;
  mono: boolean;
}

/** Logs a refusal with its stable code and answers it; an error makes it an engine failure. */
export const specRefuser =
  (ctx: ServiceContext, pass: Pass, spec: PrintDesign) =>
  (reason: string, error?: unknown): { refused: string; engineFailure: boolean } => {
    const fields = {
      code: SPEC_FALLBACK,
      reason,
      design: spec.id,
      passId: pass.id,
      orgId: pass.orgId,
      ...(error instanceof Error ? { errorClass: error.name } : {}),
    };
    // An engine failure is a bug to fix, not a setting the engine declines: it logs at error, never its message.
    if (error === undefined) ctx.log.warn('prints.pdf_spec_fallback', fields);
    else ctx.log.error('prints.pdf_spec_fallback', fields);
    return { refused: reason, engineFailure: error !== undefined };
  };

/**
 * The print laid out through the engine, or a refusal (logged) when it cannot draw it: a setting
 * the engine cannot take is never dropped quietly. The per-pass and the bulk PDF both start here.
 */
export async function specScene(
  ctx: ServiceContext,
  pass: Pass,
  spec: PrintDesign,
  sheet: SpecSheet,
  zone: string,
): Promise<SpecScene | { refused: string; engineFailure: boolean }> {
  const refuse = specRefuser(ctx, pass, spec);
  const { design: paper } = sheet;
  const unsupported = unsupportedKey(paper, spec);
  if (unsupported) return refuse(unsupported);
  try {
    const home = paper.sheet && sheetApplies(paper.size) ? paper.sheet : undefined;
    const base = specInput(pass, sheet, spec, zone);
    // The home sheet places the faces it has boxes for: a card's two, or the one a strip or a solo card has.
    const input = home
      ? {
          ...base,
          faces:
            sheetLayout(paper.size, home).faces.length > 1 ? ('both' as const) : ('front' as const),
        }
      : base;
    const laid = layoutScene(input);
    const incomplete = incompleteScene(laid, spec, paper);
    if (incomplete) return refuse(incomplete);
    const scene: Scene<SceneDrawing> = home
      ? {
          ...laid,
          pages: [
            composeSheet({
              size: paper.size,
              sheet: home,
              faces: laid.pages,
              carrier: { brand: sheet.content.brand },
              credentials: input.credentials,
            }),
          ],
        }
      : laid;
    return {
      scene,
      sources: imageRefs(sheet) as Map<string, ImageSource>,
      mono: sheet.content.ink === 'mono',
    };
  } catch (error) {
    return refuse('engine', error);
  }
}

/** The pictures of scenes for one PDF: 300 dpi on a card and 150 on paper, each image decoded once. */
export function scenePictures(
  ctx: ServiceContext,
  scenes: readonly Scene[],
  sources: ReadonlyMap<string, ImageSource>,
  size: PaperSize,
  mono: boolean,
  photos: ReadonlySet<string> = new Set(['photo']),
  art?: ReadonlySet<string>,
) {
  return (doc: PDFDocument) =>
    embedSceneImages(doc, scenes, sources, {
      dpi: isCard(formatOf(size)) ? 300 : 150,
      art: art ?? new Set([...sources.keys()].filter((r) => r === 'art' || r.startsWith('art:'))),
      photos,
      mono,
      onImageError: (_id, why) =>
        ctx.log.warn('prints.pdf_image_refused', {
          code: why === 'limit' ? 'PRINT_PDF_IMAGE_LIMIT' : 'PRINT_PDF_IMAGE_INVALID',
        }),
    }).pictureOf;
}

/** The PDF of a print through the engine, or a refusal (logged); a face the design lacks is a refusal. */
export async function renderSpecPdf(
  ctx: ServiceContext,
  pass: Pass,
  spec: PrintDesign,
  sheet: SpecSheet,
  options: SpecOptions,
): Promise<SpecResult> {
  const planned = await specScene(ctx, pass, spec, sheet, options.zone);
  if ('refused' in planned) return planned;
  const { scene, sources, mono } = planned;
  try {
    return await renderScene(scene, {
      assets: options.assets,
      face: options.face,
      turn: options.turn,
      mono,
      onLossy: () => ctx.log.warn('prints.pdf_lossy_text', { code: 'PRINT_PDF_TEXT_LOSSY' }),
      onMissingImage: (ref) =>
        ctx.log.warn('prints.pdf_image_missing', { code: 'PRINT_PDF_IMAGE_MISSING', ref }),
      pictures: scenePictures(ctx, [scene], sources, sheet.design.size, mono),
    });
  } catch (error) {
    return specRefuser(ctx, pass, spec)('engine', error);
  }
}
