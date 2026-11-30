/**
 * The per-pass PDF through the print engine (01 2.5): when the template's paper design names a
 * design of the registry, the scene is laid out once and drawn with the PDF pen. Any refusal
 * returns nothing, after a logged `PRINT_SPEC_FALLBACK`, and the caller draws the legacy way.
 */
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { formatOf, isCard } from '../../../passkit/print/schema-base.ts';
import type { PrintFace, PrintTurn } from '../../../shared/contracts/prints.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { pdfFingerprint } from './pdf-cache.ts';
import type { AssetSource } from './pdf-fonts.ts';
import { embedSceneImages } from './pdf-images-scene.ts';
import type { ImageSource } from './pdf-images-types.ts';
import { renderScene } from './pdf-scene.ts';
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

/**
 * The PDF of a print through the engine, or a refusal (logged) when it cannot draw the print: a face
 * the design lacks is no PDF, and a setting the engine cannot take is never dropped quietly.
 */
export async function renderSpecPdf(
  ctx: ServiceContext,
  pass: Pass,
  spec: PrintDesign,
  sheet: SpecSheet,
  options: SpecOptions,
): Promise<SpecResult> {
  const refuse = (reason: string, error?: unknown) => {
    // An engine failure is a bug to fix, not a setting the engine declines: it logs at error, never its message.
    logSpecFallback(ctx, 'prints.pdf_spec_fallback', pass, spec, reason, error);
    return { refused: reason, engineFailure: error !== undefined };
  };
  const { design: paper } = sheet;
  try {
    const made = specScene(pass, sheet, spec, options.zone);
    if ('refused' in made) return refuse(made.refused);
    const { scene } = made;
    const sources = imageRefs(sheet);
    const mono = sheet.content.ink === 'mono';
    return await renderScene(scene, {
      assets: options.assets,
      face: options.face,
      turn: options.turn,
      mono,
      onLossy: () => ctx.log.warn('prints.pdf_lossy_text', { code: 'PRINT_PDF_TEXT_LOSSY' }),
      onMissingImage: (ref) =>
        ctx.log.warn('prints.pdf_image_missing', { code: 'PRINT_PDF_IMAGE_MISSING', ref }),
      pictures: (doc) =>
        embedSceneImages(doc, [scene], sources as Map<string, ImageSource>, {
          dpi: isCard(formatOf(paper.size)) ? 300 : 150,
          art: new Set([...sources.keys()].filter((r) => r === 'art' || r.startsWith('art:'))),
          photos: new Set(['photo']),
          mono,
          onImageError: (_id, why) =>
            ctx.log.warn('prints.pdf_image_refused', {
              code: why === 'limit' ? 'PRINT_PDF_IMAGE_LIMIT' : 'PRINT_PDF_IMAGE_INVALID',
            }),
        }).pictureOf,
    });
  } catch (error) {
    return refuse('engine', error);
  }
}
