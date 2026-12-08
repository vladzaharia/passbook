import { PRINT_MOTIFS } from '@/generated/print-designs.ts';
import type { BlockLists } from '@/passkit/print/blocks/schema.ts';
import { worstContent } from '@/passkit/print/blocks/worst-case.ts';
import { type Faces, layoutFaces } from '@/passkit/print/layout.ts';
import { printContext } from '@/passkit/print/registry.ts';
import { SAMPLE_CODE, SAMPLE_QUAD, sampleContent } from '@/passkit/print/sample-content.ts';
import type { PrintDesign, PrintMotif } from '@/passkit/print/schema.ts';
import { formatOf, isCard } from '@/passkit/print/schema-base.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { toSvg } from '@/shared/pass-view/barcode-svg.ts';
import { drawPaperCode, symbolOnly } from '../../../paper/drawing.ts';
import type { SceneCodeDrawing } from '../../../paper/scene-svg.tsx';
import { peekDesign } from './print-design-load.ts';
import type { PrintLook } from './print-look.ts';

const MOTIFS: ReadonlyMap<string, PrintMotif> = new Map(
  PRINT_MOTIFS.flatMap((m) => [m.id, ...m.aliases].map((n) => [n, m as PrintMotif] as const)),
);

type PrintLayoutArgs = {
  designId: string;
  size: PaperSize;
  look: PrintLook;
  blocks?: BlockLists | undefined;
  /** A design not in the catalogue (the visual harness's fixture). */
  design?: PrintDesign | undefined;
};

/** One design laid out with the sample's content, or the longest data a pass can bring. Null when the design is unknown or not loaded yet (`useDesigns`); an Error when it cannot be laid out. */
export function layoutPrint(
  { designId, size, look, blocks, design: given }: PrintLayoutArgs,
  worst: boolean,
): Faces<SceneCodeDrawing> | Error | null {
  const design = given ?? peekDesign(designId);
  if (!design) return null;
  try {
    return layoutFaces({
      design,
      size,
      faces: isCard(formatOf(size)) ? look.faces : undefined,
      content: worst
        ? worstContent(Object.keys(look.fields))
        : { ...sampleContent(isCard(formatOf(size)) ? 'card' : 'paper'), fields: look.fields },
      options: look.options,
      colours: look.colours,
      ink: look.ink,
      logo: look.logo,
      mode: 'live',
      code: {
        value: SAMPLE_CODE,
        quad: SAMPLE_QUAD,
        draw: (sym) => {
          const d = drawPaperCode(toSvg, sym, SAMPLE_CODE);
          if (!d) throw new Error('The sample code could not be drawn.');
          return symbolOnly(d);
        },
      },
      edits: look.edits,
      ...(blocks ? { blocks } : {}),
      motifs: MOTIFS,
      issued: { n: 1, at: '2026-01-01T12:00:00Z', zone: 'America/Los_Angeles' },
      credentials: { printCode: SAMPLE_CODE },
      parts: printContext().parts,
    });
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}
