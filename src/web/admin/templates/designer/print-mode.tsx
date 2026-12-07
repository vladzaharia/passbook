import { useCallback, useMemo, useState } from 'react';
import { baselineForTemplate, paperBindScope } from '@/passkit/print/blocks/bind.ts';
import { BLOCK_REGIONS, type BlockLists } from '@/passkit/print/blocks/schema.ts';
import { textProblem } from '@/passkit/print/blocks/scope.ts';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import { stockOf } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { BlockOpError, regionView } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { detailError } from '../../../ui/detail-error.tsx';
import { Callout, toast } from '../../../ui/index.ts';
import { StateView } from '../../../ui/state-view.tsx';
import { useDesigner } from './context.tsx';
import { DesignerLayout } from './layout.tsx';
import { useOrgBrand } from './org-brand.ts';
import { usePrintDesign } from './print-design-api.ts';
import { useDesign } from './print-design-load.ts';
import { blockIssues, PrintIssues, useIssueDesigns } from './print-issues.tsx';
import { layoutPrint } from './print-layout.ts';
import { printLook } from './print-look.ts';
import { usePrintTop } from './print-mode-top.tsx';
import { PrintOutline } from './print-outline.tsx';
import { type FitNote, fitNotes } from './print-outline-fit.ts';
import { type FaceName, nameOf } from './print-outline-model.ts';
import { useRemovalUndo } from './print-removal.ts';
import { blockOf, PrintStage } from './print-stage.tsx';
import { type Manifest, scanBindingOptions } from './scan/scan-fields.tsx';

type Dict = Record<string, unknown>;

const dict = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

/** The designer's Card or Paper mode: the blocks of every region of a face beside a live preview. */
export function PrintMode({
  templateId,
  orgId,
  issues,
}: {
  templateId: string;
  orgId: string | undefined;
  issues: React.ReactNode;
}) {
  const { doc, dispatch, readOnly, state, select } = useDesigner();
  const removal = useRemovalUndo(doc, dispatch);
  const brand = useOrgBrand(orgId);
  const [face, setFace] = useState<FaceName>('front');
  const [tick, setTick] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const paper = useMemo(() => dict(doc.manifest.paper), [doc.manifest.paper]);
  const size = (typeof paper.size === 'string' ? paper.size : 'letter') as Parameters<
    typeof stockOf
  >[0];
  const designId = typeof paper.design === 'string' ? paper.design : undefined;
  const card = stockOf(size) === 'card';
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
  const apply = useCallback(
    (ops: PaperBlockOp[], merge?: string): boolean => {
      if (readOnly) return false;
      try {
        let next = doc;
        for (const op of ops) next = applyOpWith(next, op, { baselines: known, faces, rules });
      } catch (e) {
        if (!(e instanceof BlockOpError)) throw e;
        toast.error(COPY.blockError[e.code], COPY.blockFailed);
        return false;
      }
      for (const op of ops)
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
  const actions = useMemo(
    () => ({
      run: (op: PaperBlockOp, merge?: string) => apply([op], merge),
      remove: (id: string) => {
        removal.arm();
        if (apply([{ op: 'paper-block-remove', id }])) toast.undo(COPY.removedToast, removal.undo);
        else removal.disarm();
      },
    }),
    [apply, removal],
  );

  const drawn: BlockLists | undefined = baselines
    ? Object.fromEntries(
        BLOCK_REGIONS.filter((r) => faces && r in faces).map((r) => [
          r,
          regionView(paper, r, known).blocks,
        ]),
      )
    : undefined;
  const labels = useMemo(
    () =>
      new Map(
        BLOCK_REGIONS.flatMap((r) => regionView(paper, r, known).blocks).map((b) => [
          b.id,
          nameOf(b),
        ]),
      ),
    [paper, known],
  );
  const selected = state.select.section === 'print-blocks' ? (state.select.key ?? null) : null;
  const pick = useCallback(
    (id: string | null) => select({ section: 'print-blocks', ...(id ? { key: id } : {}) }),
    [select],
  );
  const solo = faces ? Object.values(faces).every((f) => f === 'solo') : false;
  const stageLook = useMemo(
    () => ({ ...look, faces: solo ? ('front' as const) : ('both' as const) }),
    [look, solo],
  );
  // Badges always describe the longest data; the stage and its left-out list follow the toggle.
  const { design: loaded } = useDesign(designId);
  const issueDesigns = useIssueDesigns(doc.manifest as Dict);
  const worstFit = useMemo<readonly FitEvent[]>(() => {
    if (!designId) return [];
    const r = layoutPrint({ designId, size, look: stageLook, blocks: drawn, design: loaded }, true);
    return r && !(r instanceof Error) ? r.fit : [];
  }, [designId, size, stageLook, drawn, loaded]);
  const flagged = useMemo<FitNote[]>(
    () => [
      ...blockIssues(doc.manifest as Dict, doc.passJson as Dict, issueDesigns).map((i) => ({
        block: String(i.params?.name),
        text: i.message,
        tone: (i.severity === 'error' ? 'danger' : 'warning') as FitNote['tone'],
      })),
      ...fitNotes(worstFit, drawn),
    ],
    [doc.manifest, doc.passJson, issueDesigns, worstFit, drawn],
  );
  const parts = usePrintTop({
    orgId,
    templateId,
    detail: detail.data,
    designId,
    size,
    paper,
    look,
    card,
    tick,
    bump: () => setTick((t) => t + 1),
  });
  const pageFace = card && face === 'back' ? 1 : 0;
  if (designId && detail.isError)
    return detailError(detail, { entity: 'template', noun: 'Design', to: '/admin/templates' });
  const bare = !designId || (detail.data && Object.keys(detail.data.regionFaces).length === 0);
  return (
    <DesignerLayout
      templateId={templateId}
      readOnly={readOnly}
      wideStage
      empty={!designId}
      structure={
        bare ? (
          <div className="grid gap-3">
            {parts.top}
            {designId ? <Callout tone="info">{COPY.noRegion}</Callout> : null}
          </div>
        ) : (
          // biome-ignore lint/a11y/noStaticElementInteractions: delegates the rows' own hover and focus; it adds no control
          <div
            className="contents"
            onPointerOver={(e) => {
              const id = blockOf(e.target);
              if (id) setHover(id);
            }}
            onPointerLeave={() => setHover(null)}
            onFocus={(e) => setHover(blockOf(e.target))}
            onBlur={() => setHover(null)}
          >
            <PrintOutline
              paper={paper}
              size={size}
              baselines={known}
              regionFaces={faces}
              regionRules={rules}
              options={options}
              manifest={doc.manifest as unknown as Manifest}
              notes={flagged}
              face={face}
              onFace={setFace}
              actions={actions}
              selected={selected}
              onSelect={pick}
              revealTick={tick}
              top={parts.top}
              fixed={parts.fixed}
            />
          </div>
        )
      }
      preview={
        designId ? (
          <PrintStage
            designId={designId}
            size={size}
            look={stageLook}
            face={pageFace}
            blocks={drawn}
            paper={paper}
            orgId={orgId}
            names={labels}
            hover={hover}
            selected={selected}
            onHover={setHover}
            onPick={(id) => {
              pick(id);
              setTick((t) => t + 1);
            }}
          />
        ) : (
          <StateView size="inline" art="stub" title={COPY.pickDesign} />
        )
      }
      issues={
        <div className="grid gap-3">
          <PrintIssues
            manifest={doc.manifest as Dict}
            passJson={doc.passJson as Dict}
            labelOf={(id) => labels.get(id)}
            onPick={(id) => {
              pick(id);
              setTick((t) => t + 1);
            }}
            onTarget={parts.reveal}
          />
          {parts.wizard}
          {issues}
        </div>
      }
    />
  );
}
