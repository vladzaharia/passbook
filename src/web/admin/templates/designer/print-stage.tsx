import { useCallback, useMemo, useState } from 'react';
import type { BlockLists } from '@/passkit/print/blocks/schema.ts';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { PRINT_STAGE_COPY as WORDS } from '@/shared/copy/print-stage.ts';
import { SegmentedControl } from '../../../ui/index.ts';
import type { PrintLook } from './print-look.ts';
import { PrintSampleButton } from './print-sample.tsx';
import { PrintScene } from './print-scene.tsx';
import { PrintLeftOut } from './print-stage-left-out.tsx';

/** The block a row under the pointer or focus belongs to. */
export const blockOf = (target: EventTarget): string | null =>
  (target instanceof Element
    ? target.closest<HTMLElement>('[data-target^="print:"]')
    : null
  )?.dataset.target?.slice('print:'.length) ?? null;

/** The print mode's preview: the scene live on every edit, the longest-data toggle, block outlines, what was left out, the sample PDF. */
export function PrintStage({
  designId,
  size,
  look,
  face,
  blocks,
  paper,
  orgId,
  names,
  hover,
  selected,
  onHover,
  onPick,
  onFit,
  design,
}: {
  designId: string;
  size: PaperSize;
  look: PrintLook;
  /** The page of the scene to show: 0 is the front. */
  face: number;
  blocks: BlockLists | undefined;
  paper: Record<string, unknown>;
  orgId: string | undefined;
  names: ReadonlyMap<string, string>;
  hover: string | null;
  selected: string | null;
  onHover: (id: string | null) => void;
  onPick: (id: string) => void;
  onFit: (events: FitEvent[]) => void;
  design?: PrintDesign;
}) {
  const [worst, setWorst] = useState(false);
  const [events, setEvents] = useState<readonly FitEvent[]>([]);
  const fit = useCallback(
    (e: FitEvent[]) => {
      setEvents(e);
      onFit(e);
    },
    [onFit],
  );
  const boxes = useMemo(
    () => ({ hover, selected, names, onHover, onPick }),
    [hover, selected, names, onHover, onPick],
  );
  return (
    <div className="grid gap-3" data-testid="print-stage">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          label={WORDS.sampleLabel}
          value={worst ? 'worst' : 'sample'}
          onValueChange={(v) => setWorst(v === 'worst')}
          options={[
            { value: 'sample', label: WORDS.sample },
            { value: 'worst', label: WORDS.worst },
          ]}
        />
        <PrintSampleButton orgId={orgId} design={designId} size={size} look={look} paper={paper} />
      </div>
      <div className="w-full overflow-hidden rounded-md border border-border bg-white [&_svg]:mx-auto [&_svg]:block [&_svg]:max-h-[calc(100dvh-14rem)] [&_svg]:w-full">
        <PrintScene
          designId={designId}
          size={size}
          look={look}
          face={face}
          label={COPY.preview}
          worst={worst}
          boxes={boxes}
          {...(design ? { design } : {})}
          {...(blocks ? { blocks } : {})}
          onFit={fit}
        />
      </div>
      <PrintLeftOut events={events} names={names} selected={selected} onPick={onPick} />
    </div>
  );
}
