import { useEffect, useMemo } from 'react';
import { PRINT_DESIGNS, PRINT_MOTIFS } from '@/generated/print-designs.ts';
import type { BlockLists } from '@/passkit/print/blocks/schema.ts';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import { worstContent } from '@/passkit/print/blocks/worst-case.ts';
import { layoutFaces, sceneOf } from '@/passkit/print/layout.ts';
import { printContext, resolveId } from '@/passkit/print/registry.ts';
import type { PrintDesign, PrintMotif } from '@/passkit/print/schema.ts';
import { formatOf, isCard } from '@/passkit/print/schema-base.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PRINT_STOCK_COPY as STOCK } from '@/shared/copy/print-stock.ts';
import { toSvg } from '@/shared/pass-view/barcode-svg.ts';
import {
  SAMPLE_CODE,
  sampleContent,
} from '../../../../worker/modules/print-designs/preview-sample.ts';
import { drawPaperCode } from '../../../paper/drawing.ts';
import { SceneSvg } from '../../../paper/scene-svg.tsx';
import type { PrintLook } from './print-look.ts';
import { BlockBoxes, type BoxHandlers } from './print-scene-boxes.tsx';

const MOTIFS: ReadonlyMap<string, PrintMotif> = new Map(
  PRINT_MOTIFS.flatMap((m) => [m.id, ...m.aliases].map((n) => [n, m as PrintMotif] as const)),
);

/** One design drawn from the layout engine with sample content, in the pass's colours. */
export function PrintScene({
  designId,
  size,
  look,
  face = 0,
  label,
  blocks,
  onFit,
  worst = false,
  boxes,
  design: given,
}: {
  designId: string;
  size: PaperSize;
  look: PrintLook;
  /** Which page of the scene: 0 is the front. */
  face?: number;
  label: string;
  /** The org's block lists; a region left out draws the design's own. */
  blocks?: BlockLists;
  /** Called with what fitting did to the blocks, after each draw. */
  onFit?: (events: FitEvent[]) => void;
  /** Draw with the longest data a pass can bring, not the sample's. */
  worst?: boolean;
  /** Outlines the blocks' boxes over the page; absent, the drawing is as it was. */
  boxes?: BoxHandlers;
  /** A design not in the catalogue (the visual harness's fixture). */
  design?: PrintDesign;
}) {
  const scene = useMemo(() => {
    const id = resolveId(designId, PRINT_DESIGNS);
    const design = given ?? PRINT_DESIGNS.find((d) => d.id === id);
    if (!design) return null;
    try {
      return layoutFaces({
        design,
        size,
        faces: isCard(formatOf(size)) ? look.faces : undefined,
        content: worst
          ? worstContent(Object.keys(look.fields))
          : { ...sampleContent(), fields: look.fields },
        options: look.options,
        colours: look.colours,
        ink: look.ink,
        logo: look.logo,
        mode: 'live',
        code: {
          value: SAMPLE_CODE,
          draw: (sym) => {
            const d = drawPaperCode(toSvg, sym, SAMPLE_CODE);
            if (!d) throw new Error('The sample code could not be drawn.');
            return { drawing: d, modules: d.modules };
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
  }, [designId, given, size, look, blocks, worst]);
  const fit = scene instanceof Error ? undefined : scene?.fit;
  useEffect(() => onFit?.(fit ?? []), [fit, onFit]);
  if (scene instanceof Error)
    return (
      <p role="alert" className="text-sm text-fg-muted" data-testid="print-scene-failed">
        {STOCK.sceneFailed}
      </p>
    );
  if (!scene) return null;
  const page = Math.min(face, scene.faces.length - 1);
  return (
    <div className="pds-scene" data-testid="print-scene">
      <SceneSvg scene={sceneOf(scene)} page={page} label={label}>
        {boxes ? <BlockBoxes boxes={scene.faces[page]?.blocks ?? []} {...boxes} /> : null}
      </SceneSvg>
    </div>
  );
}
