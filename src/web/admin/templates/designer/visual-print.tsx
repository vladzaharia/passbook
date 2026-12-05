/** The print mode outline with the `fixture-regions` design and no sign-in, on any app path (`/` is the marketing page): `/login?visual=print-designer&size=cr80|letter`. Dev and e2e builds only. */
import { useCallback, useMemo, useState } from 'react';
import { BLOCK_REGIONS, type Block, type BlockLists } from '@/passkit/print/blocks/schema.ts';
import { holderClassOf, resolvePaper } from '@/passkit/template/paper.ts';
import type { SlotEdit } from '@/passkit/template/paper-extras.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { applyOpWith, type OpContext } from '@/shared/designer-ops/apply.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import { regionView } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { DesignDoc, Selection } from '@/shared/designer-ops/doc.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import './designer.css';
import { toast } from '../../../ui/index.ts';
import { DesignerProvider } from './context.tsx';
import { PrintCustomise } from './print-customise.tsx';
import { blockIssues, useIssueDesigns } from './print-issues.tsx';
import { layoutPrint } from './print-layout.ts';
import { printLook } from './print-look.ts';
import { PrintOutline } from './print-outline.tsx';
import { type FitNote, fitNotes } from './print-outline-fit.ts';
import type { FaceName } from './print-outline-model.ts';
import { nameOf } from './print-outline-model.ts';
import { PrintFixedSection, PrintOutlineTop } from './print-outline-top.tsx';
import { useDisclosures } from './print-reveal.ts';
import { blockOf, PrintStage } from './print-stage.tsx';
import type { Manifest } from './scan/scan-fields.tsx';

import { detailOf, FIXTURE, FIXTURES, type Size, stubDesignApi } from './visual-print-designs.ts';

const own = (id: string, b: Record<string, unknown>) => ({ id, ...b }) as unknown as Block;

const start = (size: Size, removed: boolean, design: string): DesignDoc =>
  ({
    passJson: {},
    assets: [],
    manifest: {
      paper: {
        schema: 1,
        size,
        design,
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
  const plain = q.get('regions') === '0';
  const [doc, setDoc] = useState(() =>
    start(size, true, plain ? 'fixture-every' : 'fixture-regions'),
  );
  const [face, setFace] = useState<FaceName>(q.get('face') === 'back' ? 'back' : 'front');
  useState(() => stubDesignApi(size));
  // The fixture admits every kind everywhere; Stub is narrowed so the palette shows an allow-list.
  const detail = useMemo(() => {
    const real = detailOf(plain ? 'fixture-every' : 'fixture-regions', size, plain);
    return {
      ...real,
      regionRules: {
        ...real.regionRules,
        stub: { allow: ['note', 'field', 'divider'] as never[], cap: 2 },
      },
    };
  }, [size, plain]);
  const baselines = detail.baseline as BlockLists;
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const paper = doc.manifest.paper as Record<string, unknown>;
  const look = useMemo(() => printLook(paper, {}, null, {}), [paper]);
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
  const stageDesign = useMemo(
    () => FIXTURES.find((d) => d.id === paper.design) ?? FIXTURE,
    [paper.design],
  );
  const issueDesigns = useIssueDesigns(doc.manifest as never);
  const notes = useMemo<FitNote[]>(() => {
    const r = layoutPrint(
      { designId: String(paper.design), size, look: stageLook, blocks: drawn, design: stageDesign },
      true,
    );
    return [
      ...blockIssues(doc.manifest as never, doc.passJson as never, issueDesigns).map((i) => ({
        block: String(i.params?.name),
        text: i.message,
        tone: (i.severity === 'error' ? 'danger' : 'warning') as FitNote['tone'],
      })),
      ...(r && !(r instanceof Error) ? fitNotes(r.fit, drawn) : []),
    ];
  }, [size, stageLook, drawn, doc, paper.design, stageDesign, issueDesigns]);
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
  const [choosing, setChoosing] = useState(false);
  const [selection] = useState<Selection>({ section: 'print-design' });
  const disclosures = useDisclosures(selection, 0);
  const saved = useMemo(() => resolvePaper(paper), [paper]);
  const edit = useCallback(
    (op: Parameters<typeof applyOpWith>[1]) =>
      setDoc((d) =>
        applyOpWith(d, op, { baselines, faces: detail.regionFaces, rules: detail.regionRules }),
      ),
    [baselines, detail],
  );
  const onEdit = useCallback(
    (patch: PaperPatch, ctx?: OpContext) =>
      setDoc((d) =>
        applyOpWith(
          d,
          { op: 'paper', patch },
          { baselines, faces: detail.regionFaces, rules: detail.regionRules, ...ctx },
        ),
      ),
    [baselines, detail],
  );
  const slots = ((paper.custom as { slots?: Record<string, SlotEdit> } | undefined)?.slots ??
    {}) as Record<string, SlotEdit>;
  const provided = {
    state: {} as never,
    doc,
    edit,
    select: () => undefined,
    focusTarget: () => undefined,
    dispatch: () => undefined,
    assetBase: '',
    readOnly: false,
    orgId: 'visual',
    stamps: { count: 0, setCount: () => undefined },
  };
  return (
    <DesignerProvider value={provided}>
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
            top={
              <PrintOutlineTop
                designId={String(paper.design)}
                detail={detail}
                size={size}
                paper={paper}
                saved={saved}
                kind={saved.kind ?? holderClassOf(doc.manifest as never)}
                look={look}
                card={size === 'cr80'}
                hasBrand={false}
                readOnly={false}
                disclosures={disclosures}
                onChange={() => setChoosing(true)}
                onEdit={onEdit}
              />
            }
            fixed={(f) => (
              <PrintFixedSection
                detail={detail}
                face={f}
                edits={slots}
                disclosures={disclosures}
                onEdit={(slot, next) => edit({ op: 'paper-slot', slot, edit: next })}
              />
            )}
          />
        </div>
        <div className="self-start">
          <PrintStage
            designId={String(paper.design)}
            design={stageDesign}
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
        {choosing ? (
          <PrintCustomise
            open
            onOpenChange={setChoosing}
            orgId="visual"
            templateId="visual"
            size={size as PaperSize}
            paper={paper}
            manifest={doc.manifest as never}
            passJson={{}}
            look={look}
            card={size === 'cr80'}
            onEdit={onEdit}
            onSize={(to) => onEdit({ size: to })}
          />
        ) : null}
      </main>
    </DesignerProvider>
  );
}
