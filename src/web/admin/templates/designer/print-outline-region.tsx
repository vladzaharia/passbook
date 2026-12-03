import { Plus, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import {
  type Block,
  type BlockKind,
  type BlockRegion,
  MAX_BLOCKS_PER_REGION,
  MAX_KEEP,
  type RegionList,
} from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { Button } from '../../../ui/index.ts';
import { PrintBlockRow, type PrintBlockRowProps } from './print-block-row.tsx';
import { OutlineSection } from './shared/outline/outline-ui.tsx';

export type RowShared = Pick<PrintBlockRowProps, 'options' | 'manifest'>;

export interface RegionPanelProps {
  region: BlockRegion;
  view: RegionList;
  baseline: readonly Block[];
  kinds: readonly BlockKind[];
  /** Why a kind cannot be added now. */
  addReason: (kind: BlockKind) => string | undefined;
  /** Why the region cannot be reset now (design loading). */
  resetReason: string | undefined;
  keepUsed: number;
  shared: RowShared;
  selected: string | null;
  /** Everything a row needs that depends on the block: built by the outline. */
  rowFor: (
    b: Block,
    index: number,
  ) => Omit<
    PrintBlockRowProps,
    keyof RowShared | 'keepFull' | 'block' | 'index' | 'length' | 'open'
  >;
  onAdd: (kind: BlockKind) => void;
  onRestore: (b: Block, index: number) => void;
  onReset: () => void;
}

/** One region: its blocks, the add palette (only what the region takes), restore and reset. */
export function PrintRegionPanel(p: RegionPanelProps) {
  const [open, setOpen] = useState(true);
  const [palette, setPalette] = useState(false);
  const gone = p.baseline.filter((b) => p.view.removed?.includes(b.id));
  const full = p.view.blocks.length >= MAX_BLOCKS_PER_REGION;
  const restoreReason = p.addReason('divider');
  return (
    <OutlineSection
      title={COPY.regionName[p.region]}
      id={`region-${p.region}`}
      open={open}
      onClick={() => setOpen(!open)}
      count={
        <span className="text-xs text-fg-muted tabular-nums">
          {p.view.blocks.length}/{MAX_BLOCKS_PER_REGION}
        </span>
      }
    >
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          className="flex-1 cursor-pointer"
          aria-expanded={palette}
          disabled={p.kinds.length === 0}
          iconStart={<Plus aria-hidden />}
          onClick={() => setPalette(!palette)}
        >
          {COPY.addBlock}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="cursor-pointer"
          disabled={!!p.resetReason}
          title={p.resetReason}
          iconStart={<RotateCcw aria-hidden />}
          aria-label={`${COPY.reset}: ${COPY.regionName[p.region]}`}
          onClick={p.onReset}
        >
          {COPY.reset}
        </Button>
      </div>
      {palette ? (
        <fieldset className="m-0 grid min-w-0 grid-cols-2 gap-2 border-0 p-0 [&>button]:w-full">
          <legend className="sr-only">{COPY.addGroup}</legend>
          {p.kinds.map((kind) => {
            const why = p.addReason(kind);
            return (
              <Button
                key={kind}
                size="sm"
                variant="outline"
                className="cursor-pointer"
                aria-label={
                  why
                    ? `${COPY.addNamed(COPY.addKind[kind])}: ${why}`
                    : COPY.addNamed(COPY.addKind[kind])
                }
                title={why}
                disabled={!!why}
                onClick={() => {
                  p.onAdd(kind);
                  setPalette(false);
                }}
              >
                {COPY.addKind[kind]}
              </Button>
            );
          })}
        </fieldset>
      ) : null}
      <ol
        className="m-0 grid list-none gap-2 p-0 empty:hidden"
        aria-label={COPY.regionName[p.region]}
      >
        {p.view.blocks.map((b, i) => (
          <PrintBlockRow
            key={b.id}
            block={b}
            index={i}
            length={p.view.blocks.length}
            open={p.selected === b.id}
            keepFull={p.keepUsed >= MAX_KEEP}
            {...p.shared}
            {...p.rowFor(b, i)}
          />
        ))}
      </ol>
      {gone.length > 0 ? (
        <div className="grid gap-1">
          <span className="text-xs font-medium text-fg-muted">{COPY.removed}</span>
          {gone.map((b) => (
            <div key={b.id} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-sm text-fg-muted">{COPY.addKind[b.kind]}</span>
              <Button
                size="sm"
                variant="ghost"
                className="cursor-pointer"
                aria-label={`${COPY.restore} ${COPY.addKind[b.kind]}`}
                disabled={full || !!restoreReason}
                iconStart={<RotateCcw aria-hidden />}
                onClick={() =>
                  p.onRestore(
                    b,
                    p.baseline.findIndex((x) => x.id === b.id),
                  )
                }
              >
                {COPY.restore}
              </Button>
            </div>
          ))}
        </div>
      ) : null}
    </OutlineSection>
  );
}
