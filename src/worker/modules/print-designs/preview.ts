import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import type { BlockLists } from '../../../passkit/print/blocks/schema.ts';
import { facesOf, frameFor, hasFrame } from '../../../passkit/print/frames.ts';
import { layoutScene } from '../../../passkit/print/layout.ts';
import { printContext } from '../../../passkit/print/registry.ts';
import { SAMPLE_CODE, sampleContent } from '../../../passkit/print/sample-content.ts';
import type { Scene } from '../../../passkit/print/scene.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { formatOf, isCard } from '../../../passkit/print/schema-base.ts';
import type { PrintDesignPreview } from '../../../shared/contracts/print-designs.ts';
import { drawPaperCode, symbolOnly } from '../../../shared/paper-drawing.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { AssetSource } from '../prints/pdf-fonts.ts';
import type { SceneDrawing } from '../prints/pdf-scene-code.ts';
import { findDesign } from './catalogue.ts';

/** The door code and its typed form: never edited. */
const LOCKED = new Set(['code', 'typed']);
const BLUE = { bg: '#1d3557', fg: '#ffffff', accent: '#e63946' };

/** The sample scene of a design: made-up content, a made-up code, no pass behind it. */
export function previewScene(
  body: PrintDesignPreview & { blocks?: BlockLists },
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): Scene<SceneDrawing> {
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
  const locked = new Set(
    facesOf(design).flatMap((f) =>
      (f.frame.slots ?? []).filter((x) => LOCKED.has(x.type)).map((x) => x.id),
    ),
  );
  const refused = Object.keys(body.edits ?? {}).filter((id) => locked.has(id));
  if (refused.length > 0)
    throw new ValidationError(
      'The door code takes no edits.',
      refused.map((id) => ({
        path: `edits.${id}`,
        message: 'Locked slot.',
        code: 'PRINT_SLOT_LOCKED',
      })),
      'PRINT_SLOT_LOCKED',
    );
  const base = sampleContent(card ? 'card' : 'paper');
  const content = {
    ...base,
    ...(body.fields ? { fields: body.fields } : {}),
    ...(body.back?.length ? { roles: { ...base.roles, back: body.back } } : {}),
  };
  const colours = body.palette ?? BLUE;
  return layoutScene<SceneDrawing>({
    design,
    size: body.size,
    faces: card ? (body.faces ?? 'both') : undefined,
    content,
    options: body.options,
    ...(body.blocks ? { blocks: body.blocks } : {}),
    ...(body.edits ? { edits: new Map(Object.entries(body.edits)) } : {}),
    colours: { pass: { bg: colours.bg, fg: colours.fg, label: colours.accent } },
    mode: 'live',
    ink: body.mono ? 'mono' : 'colour',
    code: {
      value: SAMPLE_CODE,
      draw: (sym) => {
        const d = drawPaperCode(toSvg, sym, SAMPLE_CODE);
        if (!d) throw new Error('The sample code could not be drawn.');
        return symbolOnly(d);
      },
    },
    issued: { n: 1, at: '2026-01-01T12:00:00Z', zone: 'America/Los_Angeles' },
    credentials: { printCode: SAMPLE_CODE },
    parts: printContext().parts,
  });
}

/** A sample print of a design as a PDF. */
export async function previewPdf(
  assets: AssetSource,
  body: PrintDesignPreview,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): Promise<Uint8Array> {
  const { renderScene } = await import('../prints/pdf-scene.ts');
  return renderScene(previewScene(body, designs), { assets, face: body.face, mono: body.mono });
}
