/**
 * The per-pass PDF through the print engine (01 2.5): when the template's paper design names a
 * design of the registry, the scene is laid out once and drawn with the PDF pen. Any refusal
 * returns nothing, after a logged `PRINT_SPEC_FALLBACK`, and the caller draws the legacy way.
 */
import type { PDFDocument } from 'pdf-lib';
import type { Scene } from '../../../passkit/print/scene.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { formatOf, isCard } from '../../../passkit/print/schema-base.ts';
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
import { imageRefs, type SpecSheet } from './pdf-spec-input.ts';
import { specDesignOf, specScene } from './pdf-spec-scene.ts';
import { logSpecFallback } from './pdf-spec-sheet.ts';

export type { SpecSheet } from './pdf-spec-input.ts';
export { specDesignOf };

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
export interface SpecPlan {
  scene: Scene<SceneDrawing>;
  sources: Map<string, ImageSource>;
  mono: boolean;
}

/** Logs a refusal with its stable code and answers it; an error makes it an engine failure. */
export const specRefuser =
  (ctx: ServiceContext, pass: Pass, spec: PrintDesign) =>
  (reason: string, error?: unknown): { refused: string; engineFailure: boolean } => {
    // An engine failure is a bug to fix, not a setting the engine declines: it logs at error, never its message.
    logSpecFallback(ctx, 'prints.pdf_spec_fallback', pass, spec, reason, error);
    return { refused: reason, engineFailure: error !== undefined };
  };

/** The print laid out through the shared scene, or a logged refusal. The per-pass and the bulk PDF both start here. */
export function specPlan(
  ctx: ServiceContext,
  pass: Pass,
  spec: PrintDesign,
  sheet: SpecSheet,
  zone: string,
): SpecPlan | { refused: string; engineFailure: boolean } {
  const refuse = specRefuser(ctx, pass, spec);
  try {
    const made = specScene(pass, sheet, spec, zone);
    if ('refused' in made) return refuse(made.refused);
    return {
      scene: made.scene,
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
  const planned = specPlan(ctx, pass, spec, sheet, options.zone);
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
