import { useCallback, useMemo, useState } from 'react';
import { baselineForTemplate, paperBindScope } from '@/passkit/print/blocks/bind.ts';
import type { Block, BlockLists, BlockRegion } from '@/passkit/print/blocks/schema.ts';
import { textProblem } from '@/passkit/print/blocks/scope.ts';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import { stockOf } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { BlockOpError, regionView } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { Callout, toast } from '../../../ui/index.ts';
import { useDesigner } from './context.tsx';
import { DesignerLayout } from './layout.tsx';
import { useOrgBrand } from './org-brand.ts';
import { PrintBlocks } from './print-blocks.tsx';
import { usePrintDesign } from './print-design-api.ts';
import { PrintIssues } from './print-issues.tsx';
import { printLook } from './print-look.ts';
import { PrintScene } from './print-scene.tsx';
import { type Manifest, scanBindingOptions } from './scan/scan-fields.tsx';

type Dict = Record<string, unknown>;

const dict = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

/** The region this slice edits on each stock: the card back's details, the paper page's info. */
export const regionOf = (card: boolean): 'details' | 'info' => (card ? 'details' : 'info');

function FitIssues({
  events,
  labels,
}: {
  events: readonly FitEvent[];
  labels: Map<string, string>;
}) {
  if (events.length === 0) return null;
  return (
    <div className="grid gap-2" data-testid="print-fit-issues">
      {events.map((e) => (
        <Callout key={`${e.block}:${e.event}:${e.face}`} tone="warning">
          {labels.get(e.block) ?? e.block}: {COPY.fit[e.event]}
        </Callout>
      ))}
    </div>
  );
}

/** The designer's Card or Paper mode: the blocks of the face's region beside a live preview. */
export function PrintMode({
  templateId,
  orgId,
  issues,
}: {
  templateId: string;
  orgId: string | undefined;
  issues: React.ReactNode;
}) {
  const { doc, dispatch, readOnly } = useDesigner();
  const brand = useOrgBrand(orgId);
  const [error, setError] = useState<string | null>(null);
  const [fit, setFit] = useState<readonly FitEvent[]>([]);
  const paper = useMemo(() => dict(doc.manifest.paper), [doc.manifest.paper]);
  const size = (typeof paper.size === 'string' ? paper.size : 'letter') as Parameters<
    typeof stockOf
  >[0];
  const designId = typeof paper.design === 'string' ? paper.design : undefined;
  const card = stockOf(size) === 'card';
  const region: BlockRegion = regionOf(card);
  const detail = usePrintDesign(
    orgId,
    designId,
    size,
    paper.faces === 'front' || paper.faces === 'both' ? paper.faces : undefined,
  );
  const faces = detail.data?.regionFaces;
  const rules = detail.data?.regionRules;
  const fetched = detail.data?.baseline;
  // The same filter the draw path and the server's ops use, over the document being edited.
  const scope = useMemo(
    () => paperBindScope(doc.manifest.paper, doc.passJson),
    [doc.manifest.paper, doc.passJson],
  );
  const baselines = useMemo(
    () =>
      fetched &&
      (Object.fromEntries(
        Object.entries(fetched).map(([r, list]) => [r, baselineForTemplate(list ?? [], scope)]),
      ) as typeof fetched),
    [fetched, scope],
  );
  const known = useMemo(() => baselines ?? {}, [baselines]);
  const view = regionView(paper, region, known);
  const stored = dict(dict(paper.blocks).regions) as Record<
    string,
    { blocks: Block[] } | undefined
  >;
  // Lists for regions this design does not draw stay saved but do not count.
  const lists = Object.entries(stored).flatMap(([r, l]) =>
    baselines && !(r in known) ? [] : (l?.blocks ?? []),
  );
  const printTotal = lists.length + (stored[region] ? 0 : view.blocks.length);
  const keepUsed = (stored[region] ? lists : view.blocks).filter((b) => b.keep).length;
  const look = useMemo(
    () => printLook(paper, doc.passJson, brand.colors, dict(doc.manifest.lookups)),
    [paper, doc.passJson, doc.manifest.lookups, brand.colors],
  );
  const options = useMemo(
    () =>
      scanBindingOptions(doc.manifest as unknown as Manifest, 'door', doc.passJson as never).filter(
        (o) => textProblem(`{{${o.value}}}`) === null,
      ),
    [doc.manifest, doc.passJson],
  );
  const run = useCallback(
    (op: PaperBlockOp, merge?: string): boolean => {
      if (readOnly) return false;
      try {
        applyOpWith(doc, op, { baselines: known, faces, rules });
      } catch (e) {
        if (!(e instanceof BlockOpError)) throw e;
        setError(COPY.blockError[e.code]);
        return false;
      }
      setError(null);
      dispatch({
        type: 'edit',
        op,
        at: Date.now(),
        baselines: known,
        faces,
        rules,
        ...(merge ? { merge } : {}),
      });
      return true;
    },
    [doc, dispatch, known, faces, rules, readOnly],
  );
  const remove = (id: string) => {
    if (run({ op: 'paper-block-remove', id }))
      toast.undo('Removed', () => dispatch({ type: 'undo' }));
  };
  const drawn: BlockLists | undefined = baselines ? { [region]: view.blocks } : undefined;
  const labels = new Map(view.blocks.map((b, i) => [b.id, `${COPY.addKind[b.kind]} ${i + 1}`]));
  const ready = detail.data !== undefined;
  const editable = ready && region in known;
  return (
    <DesignerLayout
      templateId={templateId}
      readOnly={readOnly}
      wideStage
      structure={
        !designId || (ready && !editable) ? (
          <Callout tone="info">{COPY.noRegion}</Callout>
        ) : editable ? (
          <PrintBlocks
            region={region}
            view={view}
            baseline={known[region] ?? []}
            printTotal={printTotal}
            keepUsed={keepUsed}
            options={options}
            manifest={doc.manifest as unknown as Manifest}
            error={error}
            run={run}
            onRemove={remove}
          />
        ) : null
      }
      preview={
        designId ? (
          <div className="w-full overflow-hidden rounded-md border border-border bg-white [&_svg]:mx-auto [&_svg]:block [&_svg]:max-h-[calc(100dvh-9rem)] [&_svg]:w-full">
            <PrintScene
              designId={designId}
              size={size}
              look={{ ...look, faces: 'both' }}
              face={card ? 1 : 0}
              label={`${COPY.preview}: ${COPY.region[region as 'details' | 'info']}`}
              {...(drawn ? { blocks: drawn } : {})}
              onFit={setFit}
            />
          </div>
        ) : null
      }
      issues={
        <div className="grid gap-3">
          <FitIssues events={fit} labels={labels} />
          <PrintIssues manifest={doc.manifest as Dict} passJson={doc.passJson as Dict} />
          {issues}
        </div>
      }
    />
  );
}
