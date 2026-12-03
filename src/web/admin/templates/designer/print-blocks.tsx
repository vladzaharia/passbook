import { Plus, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import {
  type Block,
  type BlockKind,
  type BlockRegion,
  MAX_BLOCKS_PER_PRINT,
  MAX_BLOCKS_PER_REGION,
  MAX_KEEP,
  type RegionList,
} from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { Button, Callout } from '../../../ui/index.ts';
import { PrintBlockRow, type RunOp } from './print-block-row.tsx';
import type { Manifest, Option } from './scan/scan-fields.tsx';
import { OutlineSection } from './shared/outline/outline-ui.tsx';

/** The kinds the designer adds; the others are shown and moved, not edited here. */
const KINDS = ['heading', 'note', 'field', 'divider'] as const satisfies readonly BlockKind[];

const NEW: Record<(typeof KINDS)[number], Record<string, unknown>> = {
  heading: { kind: 'heading', text: 'Heading' },
  note: { kind: 'note', text: 'Note' },
  field: { kind: 'field', label: 'Label', text: 'Value' },
  divider: { kind: 'divider' },
};

const summary = (b: Block) => ('text' in b ? b.text : COPY.addKind[b.kind]);

/** One region's blocks: add, move, edit and remove, then the baseline blocks that were removed. */
export function PrintBlocks({
  region,
  view,
  baseline,
  printTotal,
  keepUsed,
  options,
  manifest,
  error,
  run,
  onRemove,
}: {
  region: BlockRegion;
  view: RegionList;
  baseline: readonly Block[];
  /** Blocks stored in the whole print, for the 24 cap. */
  printTotal: number;
  keepUsed: number;
  options: Option[];
  manifest: Manifest;
  error: string | null;
  run: RunOp;
  onRemove: (id: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const regionFull = view.blocks.length >= MAX_BLOCKS_PER_REGION;
  const printFull = Math.max(printTotal, view.blocks.length) >= MAX_BLOCKS_PER_PRINT;
  const gone = baseline.filter((b) => view.removed?.includes(b.id));
  return (
    <ul className="m-0 grid list-none gap-2 p-0" aria-label={COPY.blocksLabel}>
      <OutlineSection
        title={COPY.region[region as 'details' | 'info']}
        id={region}
        open={open}
        onClick={() => setOpen(!open)}
        count={
          <span className="text-xs text-fg-muted tabular-nums">
            {view.blocks.length}/{MAX_BLOCKS_PER_REGION}
          </span>
        }
      >
        {error ? (
          <div role="alert">
            <Callout tone="danger">{error}</Callout>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-2 [&>button]:w-full">
          {KINDS.map((kind) => (
            <Button
              key={kind}
              size="sm"
              variant="outline"
              aria-label={`Add ${kind}`}
              disabled={regionFull || printFull}
              iconStart={<Plus aria-hidden />}
              onClick={() =>
                run({
                  op: 'paper-block-add',
                  region: region as 'details' | 'info',
                  block: NEW[kind] as never,
                })
              }
            >
              {COPY.addKind[kind]}
            </Button>
          ))}
        </div>
        <ol
          className="m-0 grid list-none gap-2 p-0"
          aria-label={COPY.region[region as 'details' | 'info']}
        >
          {view.blocks.map((b, i) => (
            <PrintBlockRow
              key={b.id}
              block={b}
              index={i}
              length={view.blocks.length}
              options={options}
              manifest={manifest}
              keepFull={keepUsed >= MAX_KEEP}
              run={run}
              onRemove={() => onRemove(b.id)}
            />
          ))}
        </ol>
        {gone.length > 0 ? (
          <div className="grid gap-1">
            <span className="text-xs font-medium text-fg-muted">{COPY.removed}</span>
            {gone.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-sm text-fg-muted">{summary(b)}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${COPY.restore} ${summary(b)}`}
                  disabled={regionFull || printFull}
                  iconStart={<RotateCcw aria-hidden />}
                  onClick={() =>
                    run({
                      op: 'paper-block-add',
                      region: region as 'details' | 'info',
                      index: Math.min(
                        baseline.findIndex((x) => x.id === b.id),
                        view.blocks.length,
                      ),
                      block: { ...b, from: b.id } as never,
                    })
                  }
                >
                  {COPY.restore}
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </OutlineSection>
    </ul>
  );
}
