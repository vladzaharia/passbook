import { lazy, Suspense, useEffect, useMemo } from 'react';
import type { BlockLists } from '@/passkit/print/blocks/schema.ts';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import { sceneOf } from '@/passkit/print/layout.ts';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PRINT_STOCK_COPY as STOCK } from '@/shared/copy/print-stock.ts';
import { SceneSvg } from '../../../paper/scene-svg.tsx';
import { useDesign } from './print-design-load.ts';
import { layoutPrint } from './print-layout.ts';
import type { PrintLook } from './print-look.ts';
import { BlockBoxes, type BoxHandlers } from './print-scene-boxes.tsx';

const DesignPending = lazy(() =>
  import('./print-design-pending.tsx').then((m) => ({ default: m.DesignPending })),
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
  const { design: loaded, loading, failed, retry } = useDesign(given ? undefined : designId);
  const scene = useMemo(
    () => layoutPrint({ designId, size, look, blocks, design: given ?? loaded }, worst),
    [designId, size, look, blocks, given, loaded, worst],
  );
  const fit = scene instanceof Error ? undefined : scene?.fit;
  useEffect(() => onFit?.(fit ?? []), [fit, onFit]);
  if (scene instanceof Error)
    return (
      <p role="alert" className="text-sm text-fg-muted" data-testid="print-scene-failed">
        {STOCK.sceneFailed}
      </p>
    );
  if (!scene)
    return (
      <Suspense fallback={null}>
        <DesignPending size={size} failed={failed} loading={loading} retry={retry} />
      </Suspense>
    );
  const page = Math.min(face, scene.faces.length - 1);
  const drawing = sceneOf(scene);
  const p = drawing.pages[page];
  // Scales by width with the page's own aspect; the height cap narrows it instead of letterboxing.
  const ratio = p ? p.wMm / p.hMm : 1;
  return (
    <div
      className="pds-scene mx-auto"
      data-testid="print-scene"
      style={{ aspectRatio: `${ratio}`, maxWidth: `calc((100dvh - 16rem) * ${ratio})` }}
    >
      <SceneSvg scene={drawing} page={page} label={label}>
        {boxes ? <BlockBoxes boxes={scene.faces[page]?.blocks ?? []} {...boxes} /> : null}
      </SceneSvg>
    </div>
  );
}
