import {
  type Block,
  type BlockKind,
  type BlockRegion,
  MAX_BLOCKS_PER_PRINT,
  MAX_BLOCKS_PER_REGION,
  type RegionList,
} from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import type { BlockNote, PrintBlockRowProps } from './print-block-row.tsx';
import { differs, nameOf, resetPatch } from './print-outline-model.ts';

export interface RowContext {
  views: Record<BlockRegion, RegionList>;
  baselines: Partial<Record<BlockRegion, Block[]>>;
  notes: readonly {
    block: string;
    text: string;
    badge?: string | undefined;
    tone: 'warning' | 'danger';
  }[];
  names: ReadonlyMap<string, string>;
  ready: boolean;
  /** The regions of the face on show. */
  regions: readonly BlockRegion[];
  all: readonly Block[];
  selected: string | null;
  actions: {
    run: (op: PaperBlockOp, merge?: string) => boolean;
    remove: (id: string) => void;
  };
  kindsOf: (region: BlockRegion) => BlockKind[];
  capOf: (region: BlockRegion) => number;
  reasonOf: (region: BlockRegion, kind: BlockKind) => string | undefined;
  select: (id: string | null) => void;
  run: (op: PaperBlockOp, id: string | null, created?: boolean) => boolean;
  say: (message: string) => void;
  /** Open a region's panel. */
  reveal: (region: BlockRegion) => void;
  focus: (key: string) => void;
}

type Row = Omit<
  PrintBlockRowProps,
  'options' | 'manifest' | 'keepFull' | 'block' | 'index' | 'length' | 'open'
>;

/** What one block's row needs beyond the block: names, targets, notes, and each action. */
export function rowModel(c: RowContext, region: BlockRegion, b: Block, i: number): Row {
  const list = c.views[region].blocks;
  const len = list.length;
  const own: BlockNote[] = c.notes
    .filter((n) => n.block === b.id)
    .map((n) => ({ tone: n.tone, text: n.text, badge: n.badge }));
  const keepIssue = own.find((n) => n.tone === 'danger');
  const base = b.from ? (c.baselines[region] ?? []).find((x) => x.id === b.from) : undefined;
  const name = c.names.get(b.id) ?? nameOf(b);
  return {
    name,
    targets: c.ready
      ? c.regions
          .filter((r) => r !== region)
          .map((r) => ({
            region: r,
            label: COPY.regionName[r],
            reason: !c.kindsOf(r).includes(b.kind)
              ? COPY.moveNo
              : c.views[r].blocks.length >= c.capOf(r)
                ? COPY.moveFull
                : undefined,
          }))
      : [],
    moveReason: c.ready ? undefined : COPY.why.designLoading,
    notes: own,
    badge: keepIssue ? undefined : own.find((n) => n.badge)?.badge,
    duplicateReason:
      len >= MAX_BLOCKS_PER_REGION
        ? COPY.why.regionFull
        : c.all.length >= MAX_BLOCKS_PER_PRINT
          ? COPY.why.printFull
          : b.kind === 'code' || b.kind === 'image'
            ? c.reasonOf(region, b.kind)
            : undefined,
    reset: base
      ? {
          unchanged: !differs(b, base),
          run: () => {
            const patch = resetPatch(b, base) as never;
            if (c.actions.run({ op: 'paper-block-set', id: b.id, patch }))
              c.say(`${COPY.dispatched.reset}: ${name}`);
          },
        }
      : undefined,
    onToggle: () => c.select(c.selected === b.id ? null : b.id),
    set: (patch, merge) => c.actions.run({ op: 'paper-block-set', id: b.id, patch }, merge),
    onNudge: (delta) => {
      const to = i + delta;
      if (to < 0 || to >= len) return;
      if (c.run({ op: 'paper-block-nudge', id: b.id, delta }, b.id))
        c.say(COPY.movedTo(to + 1, len));
    },
    onDuplicate: () => {
      if (c.run({ op: 'paper-block-duplicate', id: b.id }, null, true))
        c.say(`${COPY.dispatched.duplicated}: ${name}`);
    },
    onRemove: () => {
      const next = list[i + 1] ?? list[i - 1];
      c.actions.remove(b.id);
      c.select(null);
      c.say(`${COPY.removedToast}: ${name}`);
      c.focus(next ? `print:${next.id}` : `scan-display:region-${region}`);
    },
    onMove: (to) => {
      const op = {
        op: 'paper-block-move',
        id: b.id,
        region: to,
        index: c.views[to].blocks.length,
      } as const;
      if (c.run(op, b.id, true)) {
        c.say(`${COPY.dispatched.moved}: ${name}, ${COPY.regionName[to]}`);
        c.reveal(to);
      }
    },
  };
}
