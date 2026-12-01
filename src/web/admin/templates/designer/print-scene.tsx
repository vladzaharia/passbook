import { useEffect, useMemo } from 'react';
import { PRINT_DESIGNS, PRINT_MOTIFS } from '@/generated/print-designs.ts';
import type { BlockLists } from '@/passkit/print/blocks/schema.ts';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import { layoutScene } from '@/passkit/print/layout.ts';
import { printContext, resolveId } from '@/passkit/print/registry.ts';
import type { PrintMotif } from '@/passkit/print/schema.ts';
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
}) {
  const scene = useMemo(() => {
    const id = resolveId(designId, PRINT_DESIGNS);
    const design = PRINT_DESIGNS.find((d) => d.id === id);
    if (!design) return null;
    try {
      return layoutScene({
        design,
        size,
        faces: isCard(formatOf(size)) ? look.faces : undefined,
        content: { ...sampleContent(), fields: look.fields },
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
  }, [designId, size, look, blocks]);
  const fit = scene instanceof Error ? undefined : scene?.fit;
  useEffect(() => onFit?.(fit ?? []), [fit, onFit]);
  if (scene instanceof Error)
    return (
      <p role="alert" className="text-sm text-fg-muted" data-testid="print-scene-failed">
        {STOCK.sceneFailed}
      </p>
    );
  if (!scene) return null;
  return (
    <div className="pds-scene" data-testid="print-scene">
      <SceneSvg scene={scene} page={Math.min(face, scene.pages.length - 1)} label={label} />
    </div>
  );
}
