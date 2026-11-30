import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { frameFor, hasFrame } from '../../../passkit/print/frames.ts';
import { layoutScene } from '../../../passkit/print/layout.ts';
import { printContext } from '../../../passkit/print/registry.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { formatOf, isCard } from '../../../passkit/print/schema-base.ts';
import type { PrintDesignPreview } from '../../../shared/contracts/print-designs.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { drawPaperCode } from '../../../web/paper/drawing.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { AssetSource } from '../prints/pdf-fonts.ts';
import { renderScene } from '../prints/pdf-scene.ts';
import type { SceneDrawing } from '../prints/pdf-scene-code.ts';
import { findDesign } from './catalogue.ts';
import { SAMPLE_CODE, sampleContent } from './preview-sample.ts';

const BLUE = { bg: '#1d3557', fg: '#ffffff', accent: '#e63946' };

/** A sample print of a design as a PDF: made-up content, a made-up code, no pass behind it. */
export async function previewPdf(
  assets: AssetSource,
  body: PrintDesignPreview,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): Promise<Uint8Array> {
  const design = findDesign(body.design, designs);
  if (!hasFrame(design, body.size))
    throw new ValidationError(
      'This design has no frame for that size.',
      [{ path: 'size', message: 'No frame at this size.', code: 'PRINT_DESIGN_SIZE' }],
      'PRINT_DESIGN_SIZE',
    );
  const card = isCard(formatOf(body.size));
  if (
    body.face === 'back' &&
    (!card || body.faces === 'front' || !frameFor(design, body.size, 'back'))
  )
    throw new ValidationError(
      'This print has no back.',
      [{ path: 'face', message: 'No back face.', code: 'PRINT_DESIGN_FACE' }],
      'PRINT_DESIGN_FACE',
    );
  const colours = body.palette ?? BLUE;
  const scene = layoutScene<SceneDrawing>({
    design,
    size: body.size,
    faces: card ? (body.faces ?? 'both') : undefined,
    content: sampleContent(),
    options: body.options,
    colours: { pass: { bg: colours.bg, fg: colours.fg, label: colours.accent } },
    mode: 'live',
    ink: body.mono ? 'mono' : 'colour',
    code: {
      value: SAMPLE_CODE,
      draw: (sym) => {
        const d = drawPaperCode(toSvg, sym, SAMPLE_CODE);
        if (!d) throw new Error('The sample code could not be drawn.');
        return { drawing: d as SceneDrawing, modules: d.modules };
      },
    },
    issued: { n: 1, at: '2026-01-01T12:00:00Z', zone: 'America/Los_Angeles' },
    credentials: { printCode: SAMPLE_CODE },
    parts: printContext().parts,
  });
  return renderScene(scene, { assets, face: body.face, mono: body.mono });
}
