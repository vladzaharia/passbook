import { LayoutTemplate, MoreHorizontal, Plus, RotateCcw } from 'lucide-react';
import { useId, useState } from 'react';
import type { Block, BlockKind, BlockRegion, RegionList } from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
} from '../../../ui/index.ts';
import { PrintBlockRow, type PrintBlockRowProps } from './print-block-row.tsx';
import { summaryOf } from './print-outline-model.ts';
import { PrintPalette } from './print-palette.tsx';
import { OutlineSection } from './shared/outline/outline-ui.tsx';

export type RowShared = Pick<PrintBlockRowProps, 'options' | 'manifest'>;

export interface RegionPanelProps {
  region: BlockRegion;
  open: boolean;
  onOpen: (open: boolean) => void;
  view: RegionList;
  baseline: readonly Block[];
  kinds: readonly BlockKind[];
  cap: number;
  /** Why a kind cannot be added now. */
  addReason: (kind: BlockKind) => string | undefined;
  /** Why a removed block cannot come back now. */
  restoreReason: (b: Block) => string | undefined;
  /** Why the region cannot be reset now (design loading). */
  resetReason: string | undefined;
  keepFull: boolean;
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
  onReset: (to: 'baseline' | 'design') => void;
}

/** One region: its blocks, restore, and at the foot Add block and the panel menu. */
export function PrintRegionPanel(p: RegionPanelProps) {
  const [palette, setPalette] = useState(false);
  const paletteId = useId();
  const gone = p.baseline.filter((b) => p.view.removed?.includes(b.id));
  const name = COPY.regionName[p.region];
  return (
    <OutlineSection
      title={name}
      id={`region-${p.region}`}
      open={p.open}
      onClick={() => p.onOpen(!p.open)}
      count={
        <span className="text-xs text-fg-muted tabular-nums">
          {p.view.blocks.length}/{p.cap}
        </span>
      }
    >
      <ol className="m-0 grid list-none gap-2 p-0 empty:hidden" aria-label={name}>
        {p.view.blocks.map((b, i) => (
          <PrintBlockRow
            key={b.id}
            block={b}
            index={i}
            length={p.view.blocks.length}
            open={p.selected === b.id}
            keepFull={p.keepFull}
            {...p.shared}
            {...p.rowFor(b, i)}
          />
        ))}
      </ol>
      {gone.length > 0 ? (
        <div className="grid gap-2">
          <span className="text-xs font-medium text-fg-muted">{COPY.removed}</span>
          {gone.map((b) => {
            const why = p.restoreReason(b);
            const label = `${COPY.addKind[b.kind]}${summaryOf(b) ? `, ${summaryOf(b)}` : ''}`;
            return (
              <div key={b.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-fg-muted">{label}</span>
                  {why ? <span className="block text-xs text-fg-muted">{why}</span> : null}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="cursor-pointer"
                  aria-label={COPY.restoreOf(label)}
                  disabled={!!why}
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
            );
          })}
        </div>
      ) : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          className="flex-1 cursor-pointer"
          aria-expanded={palette}
          aria-controls={palette ? paletteId : undefined}
          disabled={p.kinds.length === 0}
          iconStart={<Plus aria-hidden />}
          onClick={() => setPalette(!palette)}
        >
          {COPY.addBlock}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              label={COPY.panelMenuOf(name)}
              icon={<MoreHorizontal aria-hidden />}
              variant="outline"
              size="sm"
              className="cursor-pointer"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuItem disabled={!!p.resetReason} onSelect={() => p.onReset('baseline')}>
              <RotateCcw aria-hidden />
              {COPY.reset}
              {p.resetReason ? (
                <span className="ml-auto pl-3 text-xs text-fg-muted">{p.resetReason}</span>
              ) : null}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!!p.resetReason} onSelect={() => p.onReset('design')}>
              <LayoutTemplate aria-hidden />
              {COPY.useDesign}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {palette ? (
        <PrintPalette
          id={paletteId}
          region={p.region}
          kinds={p.kinds}
          reasonOf={p.addReason}
          onAdd={(kind) => {
            p.onAdd(kind);
            setPalette(false);
          }}
        />
      ) : null}
    </OutlineSection>
  );
}
