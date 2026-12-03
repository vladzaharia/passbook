import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BLOCK_REGIONS,
  type Block,
  type BlockKind,
  type BlockLists,
  type BlockRegion,
  MAX_BLOCKS_PER_REGION,
} from '@/passkit/print/blocks/schema.ts';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import { type PaperSize, stockOf } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { regionView } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { resetRegionConfirm } from '../../../lib/confirms-print.ts';
import { ConfirmDialog, SegmentedControl } from '../../../ui/index.ts';
import {
  addReason,
  discardedBy,
  type FaceName,
  facesOf,
  idsOf,
  keepFull,
  NEW_BLOCK,
  nameOf,
  OUTLINE_ORDER,
  type RegionFaceMap,
  type RegionRuleMap,
  regionsOn,
  restoreReason,
  stockFor,
  summaryOf,
} from './print-outline-model.ts';
import { PrintRegionPanel } from './print-outline-region.tsx';
import { type RowContext, rowModel } from './print-outline-row-model.ts';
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

/** What a block ended as: a block left out says only that, and a chain of moves says its last. */
function settled(events: readonly FitEvent[]): FitEvent[] {
  const out = new Set(events.filter((e) => e.event === 'dropped').map((e) => e.block));
  const last = new Map<string, FitEvent>();
  for (const e of events) if (e.event === 'moved') last.set(e.block, e);
  return events.filter((e) =>
    out.has(e.block) ? e.event === 'dropped' : e.event !== 'moved' || last.get(e.block) === e,
  );
}

/** `blocks` lets a region the design does not map reach each of its blocks, as the left-out list does. */
export function fitNotes(events: readonly FitEvent[], blocks?: BlockLists): FitNote[] {
  const each = events.flatMap((e): FitEvent[] =>
    e.event === 'unmapped' && e.region
      ? (blocks?.[e.region as keyof BlockLists] ?? []).map((b) => ({
          ...e,
          event: 'dropped' as const,
          block: b.id,
        }))
      : [e],
  );
  return settled(each).map((e) => ({
    block: e.block,
    text: COPY.fit[e.event],
    badge: COPY.fitBadge[e.event],
    tone: 'warning',
  }));
}

/** The regions of one face, each with its blocks, add palette, move and reset. */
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
  selected: given,
  onSelect,
  revealTick = 0,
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
  /** The selected block id; the outline keeps its own when the host does not. */
  selected?: string | null;
  onSelect?: (id: string | null) => void;
  /** Bumped on each pick from elsewhere (an issue) so a repeat pick shows the block again. */
  revealTick?: number;
}) {
  const [own, setOwn] = useState<string | null>(null);
  const selected = given !== undefined ? given : own;
  const select = useCallback(
    (id: string | null) => {
      setOwn(id);
      onSelect?.(id);
    },
    [onSelect],
  );
  const [closed, setClosed] = useState<ReadonlySet<BlockRegion>>(new Set());
  const [resetting, setResetting] = useState<BlockRegion | null>(null);
  const [said, setSaid] = useState('');
  const say = (m: string) => setSaid((s) => (s === m ? `${m}\u200b` : m));
  const pending = useRef<{ before: Set<string> | null; id: string | null } | null>(null);
  const shown = useRef<string | null>(null);
  const ready = regionFaces !== undefined && regionRules !== undefined;
  const faces = regionFaces ? facesOf(regionFaces) : [];
  const current = faces.includes(face) ? face : (faces[0] ?? face);
  const stored = (paper.blocks as { regions?: Dict } | undefined)?.regions ?? {};
  const regions = regionFaces
    ? regionsOn(regionFaces, current)
    : OUTLINE_ORDER.filter((r) => r in stored);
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
  const kept = keepFull(faceBlocks);

  // After an op: select what it created (told from every block the outline showed) and focus the block it moved.
  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const fresh = p.before ? [...idsOf(views)].find((id) => !p.before?.has(id)) : undefined;
    const id = fresh ?? p.id;
    if (fresh) select(fresh);
    if (id) focusTarget(`print:${id}`);
  }, [views, select]);

  // A selection from elsewhere (an issue): show its face and region.
  useEffect(() => {
    const key = `${selected}:${revealTick}`;
    if (!selected || shown.current === key) return;
    const at = BLOCK_REGIONS.find((r) => views[r].blocks.some((b) => b.id === selected));
    if (!at) return;
    shown.current = key;
    const f = regionFaces?.[at];
    if (f && f !== current) onFace(f);
    setClosed((c) => (c.has(at) ? new Set([...c].filter((r) => r !== at)) : c));
    focusTarget(`print:${selected}`);
  }, [selected, revealTick, views, regionFaces, current, onFace]);

  const run = (op: PaperBlockOp, id: string | null, created = false, merge?: string) => {
    pending.current = { before: created ? idsOf(views) : null, id };
    const ok = actions.run(op, merge);
    if (!ok) pending.current = null;
    return ok;
  };

  const kindsOf = (region: BlockRegion): BlockKind[] => regionRules?.[region]?.allow ?? [];
  const capOf = (region: BlockRegion) =>
    Math.min(MAX_BLOCKS_PER_REGION, regionRules?.[region]?.cap ?? MAX_BLOCKS_PER_REGION);
  const factsOf = (region: BlockRegion) => ({
    region,
    stock: stockFor(size, current),
    regionBlocks: views[region].blocks.length,
    cap: capOf(region),
    printBlocks: all.length,
    face: faceBlocks,
  });
  const reasonOf = (region: BlockRegion, kind: BlockKind) =>
    !ready ? COPY.why.designLoading : addReason(kind, factsOf(region));
  // Names are unique across regions: a repeat takes its region and place.
  const names = useMemo(() => {
    const base = new Map<string, string>();
    const count = new Map<string, number>();
    for (const r of OUTLINE_ORDER)
      for (const b of views[r].blocks) count.set(nameOf(b), (count.get(nameOf(b)) ?? 0) + 1);
    for (const r of OUTLINE_ORDER)
      for (const [i, b] of views[r].blocks.entries())
        base.set(
          b.id,
          (count.get(nameOf(b)) ?? 0) > 1
            ? `${nameOf(b)}, ${COPY.regionName[r]} ${i + 1}`
            : nameOf(b),
        );
    return base;
  }, [views]);
  const ctx: RowContext = {
    views,
    baselines,
    notes,
    names,
    ready,
    regions,
    all,
    selected,
    actions,
    kindsOf,
    capOf,
    reasonOf,
    select,
    run,
    say,
    reveal: (to) => setClosed((c) => new Set([...c].filter((r) => r !== to))),
    focus: focusTarget,
  };
  const resetBlocks = resetting
    ? discardedBy(views[resetting].blocks, baselines[resetting] ?? [])
    : [];

  return (
    <div className="grid gap-3">
      {faces.length > 1 ? (
        <SegmentedControl
          label={COPY.faceLabel}
          block
          value={current}
          onValueChange={(f) => {
            select(null);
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
            open={!closed.has(region)}
            onOpen={(o) =>
              setClosed(
                (c) => new Set([...c].filter((r) => r !== region).concat(o ? [] : [region])),
              )
            }
            view={views[region]}
            baseline={baselines[region] ?? []}
            kinds={kindsOf(region)}
            cap={capOf(region)}
            addReason={(k) => reasonOf(region, k)}
            restoreReason={(b) =>
              ready ? restoreReason(b, kindsOf(region), factsOf(region)) : COPY.why.designLoading
            }
            resetReason={ready ? undefined : COPY.why.designLoading}
            keepFull={kept}
            shared={{ options, manifest }}
            selected={selected}
            rowFor={(b, i) => rowModel(ctx, region, b, i)}
            onAdd={(kind) => {
              if (
                run({ op: 'paper-block-add', region, block: NEW_BLOCK[kind] as never }, null, true)
              )
                say(COPY.added(COPY.addKind[kind]));
            }}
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
            onReset={(to) =>
              to === 'baseline'
                ? actions.run({ op: 'paper-region-reset', region, to })
                : setResetting(region)
            }
          />
        ))}
      </ul>
      <p className="sr-only" role="status" aria-live="polite">
        {said}
      </p>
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
            select(null);
          }}
        />
      ) : null}
    </div>
  );
}
