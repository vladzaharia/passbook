/** The print mode outline with the `fixture-regions` design and no sign-in, on any app path (`/` is the marketing page): `/login?visual=print-designer&size=cr80|letter`. Dev and e2e builds only. */
import { useCallback, useMemo, useState } from 'react';
import { PRINT_DESIGNS } from '@/generated/print-designs.ts';
import type { Block, BlockLists } from '@/passkit/print/blocks/schema.ts';
import { ALTERNATE, EVERY, REGIONS, SIGNATURE } from '@/passkit/print/layout-fixtures.ts';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import { holderClassOf, resolvePaper } from '@/passkit/template/paper.ts';
import type { SlotEdit } from '@/passkit/template/paper-extras.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { keepNoFit } from '@/shared/copy/issues-paper.ts';
import { applyOpWith, type OpContext } from '@/shared/designer-ops/apply.ts';
import type { PaperPatch } from '@/shared/designer-ops/apply-paper.ts';
import type { DesignDoc, Selection } from '@/shared/designer-ops/doc.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { getDesign, listDesigns } from '@/worker/modules/print-designs/catalogue.ts';
import './designer.css';
import { toast } from '../../../ui/index.ts';
import { DesignerProvider } from './context.tsx';
import { PrintCustomise } from './print-customise.tsx';
import { printLook } from './print-look.ts';
import { type FitNote, fitNotes, PrintOutline } from './print-outline.tsx';
import type { FaceName } from './print-outline-model.ts';
import { PrintFixedSection, PrintOutlineTop } from './print-outline-top.tsx';
import { useDisclosures } from './print-reveal.ts';
import type { Manifest } from './scan/scan-fields.tsx';

type Size = 'cr80' | 'letter';

const FIXTURES: PrintDesign[] = [REGIONS, SIGNATURE, ALTERNATE, EVERY];
// Dev only: the generated registry is empty here, so the previews draw the fixture designs.
for (const d of FIXTURES)
  if (!PRINT_DESIGNS.some((x) => x.id === d.id)) (PRINT_DESIGNS as PrintDesign[]).push(d);

const LOCKED = [
  { id: 'v-code', type: 'code', label: 'Door code' },
  { id: 'v-typed', type: 'typed', label: 'Pass code' },
  { id: 'v-footer', type: 'credit', label: 'Footer' },
];

/** The design as the API gives it, with locked rows on every face and no regions for `plain`. */
function detailOf(id: string, size: Size, plain: boolean) {
  const real = getDesign(id, size, FIXTURES);
  // A card shows both faces: the solo frame is the front-only print.
  const own = real.slots.filter((x) => x.face !== 'solo');
  const slots = [
    ...own,
    ...(['front', 'back'] as const).flatMap((face, f) =>
      LOCKED.filter((l) => !own.some((x) => x.face === face && x.type === l.type)).map((l, i) => ({
        id: `${l.id}-${face}`,
        type: l.type,
        face,
        bind: null,
        label: l.label,
        order: 90 + f * 10 + i,
        locked: true,
        hideable: false,
        editable: false,
      })),
    ),
  ];
  return plain
    ? { ...real, slots, baseline: {}, regionFaces: {}, regionRules: {} }
    : { ...real, slots };
}

/** Answers the two print-design reads the designer makes, so the wizard grid and the switch have data. */
function stubDesignApi(size: Size) {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      location.href,
    );
    const json = (b: unknown) =>
      new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
    if (url.pathname.endsWith('/print-designs'))
      return json(
        listDesigns(
          { kind: 'admission', size: (url.searchParams.get('size') as Size) ?? size },
          FIXTURES,
        ),
      );
    const id = url.pathname.split('/print-designs/')[1];
    if (id) return json(detailOf(id, (url.searchParams.get('size') as Size) ?? size, false));
    return real(input, init);
  }) as typeof fetch;
}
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
            foot: { blocks: [], removed: removed ? ['foh'] : [] },
          },
        },
      },
    },
  }) as unknown as DesignDoc;

const NOTES: FitNote[] = [
  ...fitNotes([{ block: 'menu', event: 'ellipsized' } as never]),
  { block: 'seat', text: keepNoFit('Seat'), tone: 'danger' },
];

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
  const paper = doc.manifest.paper as Record<string, unknown>;
  const saved = useMemo(() => resolvePaper(paper), [paper]);
  const look = useMemo(() => printLook(paper, {}, null, {}), [paper]);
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
      <main className="mx-auto max-w-md p-4" data-testid="print-visual">
        <PrintOutline
          paper={doc.manifest.paper as Record<string, unknown>}
          size={size}
          baselines={baselines as never}
          regionFaces={detail.regionFaces}
          regionRules={detail.regionRules}
          options={[]}
          manifest={doc.manifest as unknown as Manifest}
          notes={NOTES}
          face={face}
          onFace={setFace}
          actions={{ run, remove: (id) => void run({ op: 'paper-block-remove', id }) }}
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
