import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BLOCK_REGIONS,
  type Block,
  type BlockKind,
  type BlockRegion,
  MAX_BLOCKS_PER_PRINT,
  MAX_BLOCKS_PER_REGION,
} from '@/passkit/print/blocks/schema.ts';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import { type PaperSize, stockOf } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { regionView } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { resetRegionConfirm } from '../../../lib/confirms-print.ts';
import { ConfirmDialog, SegmentedControl } from '../../../ui/index.ts';
import type { BlockNote } from './print-block-row.tsx';
import {
  addReason,
  type FaceName,
  facesOf,
  NEW_BLOCK,
  type RegionFaceMap,
  type RegionRuleMap,
  regionsOn,
  stockFor,
  storedIds,
  summaryOf,
} from './print-outline-model.ts';
import { PrintRegionPanel } from './print-outline-region.tsx';
import type { Manifest, Option } from './scan/scan-fields.tsx';

type Dict = Record<string, unknown>;
type Baselines = Partial<Record<BlockRegion, Block[]>>;

/** What the outline asks of the designer; each returns false when the op was refused. */
export interface OutlineActions {
  run: (op: PaperBlockOp, merge?: string) => boolean;
  remove: (id: string) => void;
}

export interface FitNote {
  block: string;
  text: string;
  badge?: string;
  tone: 'warning' | 'danger';
}

const focusTarget = (key: string) =>
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-target="${CSS.escape(key)}"]`)?.focus(),
    ),
  );

export function fitNotes(events: readonly FitEvent[]): FitNote[] {
  return events.map((e) => ({
    block: e.block,
    text: COPY.fit[e.event],
    badge: COPY.fitBadge[e.event],
    tone: 'warning',
  }));
}

/** The six regions of one face, each with its blocks, add palette, move and reset. */
export function PrintOutline({
  paper,
  size,
  baselines,
  regionFaces,
  regionRules,
  options,
  manifest,
  notes,
  face,
  onFace,
  actions,
}: {
  paper: Dict;
  size: PaperSize;
  baselines: Baselines;
  /** Undefined while the design detail loads. */
  regionFaces: RegionFaceMap | undefined;
  /** What each region takes; undefined while the design detail loads. */
  regionRules: RegionRuleMap | undefined;
  options: Option[];
  manifest: Manifest;
  notes: readonly FitNote[];
  face: FaceName;
  onFace: (face: FaceName) => void;
  actions: OutlineActions;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [resetting, setResetting] = useState<BlockRegion | null>(null);
  const pending = useRef<{ before: Set<string> | null; id: string | null } | null>(null);
  const ready = regionFaces !== undefined && regionRules !== undefined;
  const faces = regionFaces ? facesOf(regionFaces) : [];
  const current = faces.includes(face) ? face : (faces[0] ?? face);
  const stored = (paper.blocks as { regions?: Dict } | undefined)?.regions ?? {};
  const regions = regionFaces
    ? regionsOn(regionFaces, current)
    : BLOCK_REGIONS.filter((r) => r in stored);
  const views = useMemo(
    () =>
      Object.fromEntries(BLOCK_REGIONS.map((r) => [r, regionView(paper, r, baselines)])) as Record<
        BlockRegion,
        ReturnType<typeof regionView>
      >,
    [paper, baselines],
  );
  const drawn = (r: BlockRegion) =>
    regionFaces ? r in regionFaces : r in stored || r in baselines;
  const all = BLOCK_REGIONS.filter(drawn).flatMap((r) => views[r].blocks);
  const faceBlocks = regions.flatMap((r) => views[r].blocks);

  // After an op: select what it created and keep focus on the block it moved.
  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const fresh = p.before ? [...storedIds(paper)].find((id) => !p.before?.has(id)) : undefined;
    const id = fresh ?? p.id;
    if (fresh) setSelected(fresh);
    if (id) focusTarget(`print:${id}`);
  }, [paper]);

  const run = (op: PaperBlockOp, id: string | null, created = false, merge?: string) => {
    pending.current = { before: created ? storedIds(paper) : null, id };
    const ok = actions.run(op, merge);
    if (!ok) pending.current = null;
    return ok;
  };

  const kindsOf = (region: BlockRegion): BlockKind[] => regionRules?.[region]?.allow ?? [];
  const capOf = (region: BlockRegion) =>
    Math.min(MAX_BLOCKS_PER_REGION, regionRules?.[region]?.cap ?? MAX_BLOCKS_PER_REGION);
  const reasonOf = (region: BlockRegion, kind: BlockKind) =>
    addReason(kind, {
      region,
      stock: stockFor(size, current),
      regionBlocks: views[region].blocks.length,
      cap: capOf(region),
      printBlocks: all.length,
      face: faceBlocks,
    });

  const targetsOf = (b: Block, from: BlockRegion) =>
    ready
      ? regions
          .filter((r) => r !== from)
          .map((r) => {
            const reason = !kindsOf(r).includes(b.kind)
              ? COPY.moveNo
              : views[r].blocks.length >= capOf(r)
                ? COPY.moveFull
                : undefined;
            return { region: r, label: COPY.regionName[r], reason };
          })
      : [];
  const notesOf = (id: string): BlockNote[] => {
    return notes
      .filter((n) => n.block === id)
      .map((n) => ({ tone: n.tone, text: n.text, badge: n.badge }));
  };
  const keepUsed = all.filter((b) => b.keep).length;
  const resetBlocks = resetting ? views[resetting].blocks : [];

  return (
    <div className="grid gap-3">
      {faces.length > 1 ? (
        <SegmentedControl
          label={COPY.faceLabel}
          block
          value={current}
          onValueChange={(f) => {
            setSelected(null);
            onFace(f);
          }}
          options={faces.map((f) => ({
            value: f,
            label: f === 'back' ? COPY.face.back : COPY.face.front,
          }))}
        />
      ) : null}
      <ul
        className="m-0 grid list-none gap-2 p-0"
        aria-label={COPY.blocksOf(stockOf(size) === 'card')}
      >
        {regions.map((region) => (
          <PrintRegionPanel
            key={`${current}:${region}`}
            region={region}
            view={views[region]}
            baseline={baselines[region] ?? []}
            kinds={kindsOf(region)}
            cap={capOf(region)}
            addReason={(k) =>
              !ready
                ? COPY.why.designLoading
                : all.length >= MAX_BLOCKS_PER_PRINT
                  ? COPY.why.printFull
                  : reasonOf(region, k)
            }
            resetReason={ready ? undefined : COPY.why.designLoading}
            keepUsed={keepUsed}
            shared={{ options, manifest }}
            selected={selected}
            rowFor={(b, i) => {
              const own = notesOf(b.id);
              const keepIssue = own.find((n) => n.tone === 'danger');
              return {
                name: `${COPY.addKind[b.kind]} ${i + 1}`,
                targets: targetsOf(b, region),
                moveReason: ready ? undefined : COPY.why.designLoading,
                notes: own,
                badge: keepIssue ? undefined : own.find((n) => n.badge)?.badge,
                duplicateReason:
                  views[region].blocks.length >= MAX_BLOCKS_PER_REGION
                    ? COPY.why.regionFull
                    : all.length >= MAX_BLOCKS_PER_PRINT
                      ? COPY.why.printFull
                      : b.kind === 'code' || b.kind === 'image'
                        ? reasonOf(region, b.kind)
                        : undefined,
                onToggle: () => setSelected(selected === b.id ? null : b.id),
                set: (patch, merge) =>
                  actions.run({ op: 'paper-block-set', id: b.id, patch }, merge),
                onNudge: (delta) => run({ op: 'paper-block-nudge', id: b.id, delta }, b.id),
                onDuplicate: () => run({ op: 'paper-block-duplicate', id: b.id }, null, true),
                onRemove: () => {
                  const neighbour = views[region].blocks[i + 1] ?? views[region].blocks[i - 1];
                  actions.remove(b.id);
                  setSelected(null);
                  focusTarget(
                    neighbour ? `print:${neighbour.id}` : `scan-display:region-${region}`,
                  );
                },
                onMove: (to) =>
                  run(
                    {
                      op: 'paper-block-move',
                      id: b.id,
                      region: to,
                      index: views[to].blocks.length,
                    },
                    b.id,
                    true,
                  ),
              };
            }}
            onAdd={(kind) =>
              run({ op: 'paper-block-add', region, block: NEW_BLOCK[kind] as never }, null, true)
            }
            onRestore={(b, index) =>
              run(
                {
                  op: 'paper-block-add',
                  region,
                  index: Math.min(index, views[region].blocks.length),
                  block: { ...b, from: b.id } as never,
                },
                b.id,
              )
            }
            onReset={() => setResetting(region)}
          />
        ))}
      </ul>
      {resetting ? (
        <ConfirmDialog
          open
          destructive
          onOpenChange={(o) => !o && setResetting(null)}
          {...resetRegionConfirm(
            COPY.regionName[resetting],
            resetBlocks.map(
              (b) => `${COPY.addKind[b.kind]}${summaryOf(b) ? ` ${summaryOf(b)}` : ''}`,
            ),
          )}
          onConfirm={() => {
            actions.run({ op: 'paper-region-reset', region: resetting, to: 'design' });
            setSelected(null);
          }}
        />
      ) : null}
    </div>
  );
}
