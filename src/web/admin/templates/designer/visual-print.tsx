/** The print mode outline with the `fixture-regions` design and no sign-in, on any app path (`/` is the marketing page): `/login?visual=print-designer&size=cr80|letter`. Dev and e2e builds only. */
import { useCallback, useMemo, useState } from 'react';
import { BLOCK_REGIONS, type Block, type BlockLists } from '@/passkit/print/blocks/schema.ts';
import { REGIONS } from '@/passkit/print/layout-fixtures.ts';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { regionView } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { getDesign } from '@/worker/modules/print-designs/catalogue.ts';
import './designer.css';
import { toast } from '../../../ui/index.ts';
import { blockIssues } from './print-issues.tsx';
import { layoutPrint } from './print-layout.ts';
import { printLook } from './print-look.ts';
import { PrintOutline } from './print-outline.tsx';
import { type FitNote, fitNotes } from './print-outline-fit.ts';
import type { FaceName } from './print-outline-model.ts';
import { nameOf } from './print-outline-model.ts';
import { blockOf, PrintStage } from './print-stage.tsx';
import type { Manifest } from './scan/scan-fields.tsx';

type Size = 'cr80' | 'letter';

/** The fixture with a roomy card back: details and info side by side, the foot below. */
const roomy = (): PrintDesign => {
  const d = structuredClone(REGIONS) as PrintDesign;
  const box = (id: string, b: object) => {
    const slot = (d.formats['card-landscape']?.back?.slots ?? []).find((s) => s.id === id);
    if (slot && 'boxes' in slot) slot.boxes = [b] as never;
    else if (slot && 'box' in slot) slot.box = b as never;
  };
  box('terms', { l: 4, t: 4, r: 4, h: 20 });
  box('r-details', { l: 4, t: 26, w: 38, h: 16 });
  box('r-info', { l: 44, t: 26, w: 22, h: 16 });
  box('r-foot', { l: 4, t: 44, w: 60, h: 6 });
  return d;
};
const FIXTURE = roomy();
const own = (id: string, b: Record<string, unknown>) => ({ id, ...b }) as unknown as Block;

const start = (size: Size, removed: boolean): DesignDoc =>
  ({
    passJson: {},
    assets: [],
    manifest: {
      paper: {
        schema: 1,
        size,
        design: 'fixture-regions',
        blocks: {
          regions: {
            details: {
              blocks: [
                { id: 'deh', kind: 'heading', text: 'Details', from: 'deh' },
                own('seat', { kind: 'note', title: 'Seat', text: 'Row 12, seat 4', keep: true }),
                own('menu', {
                  kind: 'columns',
                  pairs: [
                    { label: 'Doors', text: '7 pm' },
                    { label: 'Show', text: '8 pm' },
                  ],
                }),
                own('bring', { kind: 'list', lines: ['Photo ID', 'This pass'], style: 'bullet' }),
                { id: 'den', kind: 'note', text: 'Kept as the design left it.', from: 'den' },
              ],
              ...(removed ? { removed: [] } : {}),
            },
            info: {
              blocks: [
                { id: 'inh', kind: 'heading', text: 'Info', from: 'inh' },
                own('park', { kind: 'note', text: 'Parking opens at 5 pm in the east lot.' }),
                own('bag', { kind: 'note', text: 'Bags over 12 inches stay at the coat check.' }),
                own('late', { kind: 'note', text: 'Late entry is by the side door only.' }),
              ],
            },
            foot: { blocks: [], removed: removed ? ['foh'] : [] },
          },
        },
      },
    },
  }) as unknown as DesignDoc;

/** The outline over a local document: the same ops and refusals as print mode. */
export function PrintDesignerVisual() {
  const q = new URLSearchParams(location.search);
  const size: Size = q.get('size') === 'letter' ? 'letter' : 'cr80';
  const [doc, setDoc] = useState(() => start(size, true));
  const [face, setFace] = useState<FaceName>(size === 'letter' ? 'front' : 'back');
  // The fixture admits every kind everywhere; Stub is narrowed so the palette shows an allow-list.
  const detail = useMemo(() => {
    const real = getDesign('fixture-regions', size, [FIXTURE]);
    return {
      ...real,
      regionRules: {
        ...real.regionRules,
        stub: { allow: ['note', 'field', 'divider'] as never[], cap: 2 },
      },
    };
  }, [size]);
  const baselines = detail.baseline as BlockLists;
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const paper = doc.manifest.paper as Record<string, unknown>;
  const look = useMemo(() => printLook(paper, {}, null), [paper]);
  const drawn = useMemo(
    () =>
      Object.fromEntries(
        BLOCK_REGIONS.filter((r) => r in detail.regionFaces).map((r) => [
          r,
          regionView(paper, r, baselines).blocks,
        ]),
      ) as BlockLists,
    [paper, baselines, detail],
  );
  const names = useMemo(
    () => new Map(Object.values(drawn).flatMap((l) => (l ?? []).map((b) => [b.id, nameOf(b)]))),
    [drawn],
  );
  const stageLook = useMemo(() => ({ ...look, faces: 'both' as const }), [look]);
  const notes = useMemo<FitNote[]>(() => {
    const r = layoutPrint(
      { designId: 'fixture-regions', size, look: stageLook, blocks: drawn, design: FIXTURE },
      true,
    );
    return [
      ...blockIssues(doc.manifest as never, doc.passJson as never).map((i) => ({
        block: String(i.params?.name),
        text: i.message,
        tone: (i.severity === 'error' ? 'danger' : 'warning') as FitNote['tone'],
      })),
      ...(r && !(r instanceof Error) ? fitNotes(r.fit, drawn) : []),
    ];
  }, [size, stageLook, drawn, doc]);
  const run = useCallback(
    (op: PaperBlockOp) => {
      try {
        setDoc((d) =>
          applyOpWith(d, op, { baselines, faces: detail.regionFaces, rules: detail.regionRules }),
        );
        return true;
      } catch (e) {
        toast.error(String(e), 'Block not changed');
        return false;
      }
    },
    [baselines, detail],
  );
  return (
    <main
      className="mx-auto grid max-w-5xl gap-6 p-4 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]"
      data-testid="print-visual"
    >
      <div
        onPointerOver={(e) => {
          const id = blockOf(e.target);
          if (id) setHover(id);
        }}
        onPointerLeave={() => setHover(null)}
      >
        <PrintOutline
          paper={doc.manifest.paper as Record<string, unknown>}
          size={size}
          baselines={baselines as never}
          regionFaces={detail.regionFaces}
          regionRules={detail.regionRules}
          options={[]}
          manifest={doc.manifest as unknown as Manifest}
          notes={notes}
          face={face}
          onFace={setFace}
          actions={{ run, remove: (id) => void run({ op: 'paper-block-remove', id }) }}
          selected={selected}
          onSelect={setSelected}
        />
      </div>
      <div className="self-start">
        <PrintStage
          designId="fixture-regions"
          design={FIXTURE}
          size={size}
          look={stageLook}
          face={face === 'back' && size === 'cr80' ? 1 : 0}
          blocks={drawn}
          paper={paper}
          orgId={undefined}
          names={names}
          hover={hover}
          selected={selected}
          onHover={setHover}
          onPick={setSelected}
        />
      </div>
    </main>
  );
}
