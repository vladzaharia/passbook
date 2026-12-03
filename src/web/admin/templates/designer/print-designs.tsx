import { useState } from 'react';
import { PAPER_SPECS, type PaperSize } from '@/passkit/template/paper-sizes.ts';
import type { PrintDesignSummary } from '@/shared/contracts/print-designs.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { usePrintFonts } from '../../../paper/use-print-fonts.ts';
import { Badge, Button, OptionTile, Skeleton } from '../../../ui/index.ts';
import { StateView } from '../../../ui/state-view.tsx';
import { usePrintDesigns } from './print-design-api.ts';
import { isDrawable, NoPreview } from './print-drawable.tsx';
import type { PrintLook } from './print-look.ts';
import { PrintScene } from './print-scene.tsx';

const SHOWN = 9;

/** One design as it prints, in the stock's proportions so the grid does not move as it draws. */
export function PrintThumb({
  design,
  size,
  look,
}: {
  design: Pick<PrintDesignSummary, 'id' | 'name'>;
  size: PaperSize;
  look: PrintLook;
}) {
  const { widthMm, heightMm } = PAPER_SPECS[size];
  return (
    <span
      className="block w-full overflow-hidden rounded-md border border-border bg-white [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
      style={{ aspectRatio: `${widthMm} / ${heightMm}` }}
    >
      {isDrawable(design.id) ? (
        <PrintScene designId={design.id} size={size} look={look} label={design.name} />
      ) : (
        <NoPreview />
      )}
    </span>
  );
}

/**
 * The designs that fit the template, its signature first. Choosing one writes `paper.design`; the
 * tile is the design drawn with sample content in the pass's colours.
 */
export function PrintDesignPicker({
  orgId,
  templateId,
  size,
  current,
  look,
  onPick,
}: {
  orgId: string | undefined;
  templateId: string | undefined;
  size: PaperSize;
  current: string | undefined;
  look: PrintLook;
  onPick: (id: string) => void;
}) {
  usePrintFonts();
  const list = usePrintDesigns(orgId, templateId, size);
  const [all, setAll] = useState(false);
  if (list.isPending) return <Skeleton className="h-40 w-full rounded-xl" />;
  if (list.isError) return <StateView size="inline" art="unplugged" title={COPY.loadFailed} />;
  const designs = list.data.designs;
  if (designs.length === 0)
    return (
      <StateView
        size="inline"
        art="stub"
        title={list.data.total === 0 ? COPY.noDesigns : COPY.noneFit}
      />
    );
  const shown = all ? designs : designs.slice(0, SHOWN);
  const chosen = designs.find((d) => d.id === current || d.aliases.includes(current ?? ''))?.id;
  return (
    <div className="flex w-full flex-col gap-2" data-testid="print-designs">
      <ul className="grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-3" aria-label={COPY.design}>
        {shown.map((d) => (
          <li key={d.id} className="flex min-w-0">
            <OptionTile
              name="print-design"
              value={d.id}
              label={
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                  <span className="min-w-0 break-words">{d.name}</span>
                  {d.signature ? <Badge tone="neutral">{COPY.signature}</Badge> : null}
                </span>
              }
              media={<PrintThumb design={d} size={size} look={look} />}
              checked={chosen === d.id}
              onSelect={onPick}
              className="h-full w-full flex-col items-stretch gap-2 p-2"
            />
          </li>
        ))}
      </ul>
      {designs.length > SHOWN ? (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setAll(!all)}>
          {all ? COPY.fewer : COPY.all(designs.length)}
        </Button>
      ) : null}
    </div>
  );
}
