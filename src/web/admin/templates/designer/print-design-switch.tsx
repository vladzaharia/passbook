import { useCallback, useMemo, useState } from 'react';
import type { Baselines } from '@/passkit/print/blocks/baseline.ts';
import { baselineForTemplate, paperBindScope } from '@/passkit/print/blocks/bind.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY } from '@/shared/copy/print-designer.ts';
import type { OpContext } from '@/shared/designer-ops/apply.ts';
import { switchSummary } from '@/shared/designer-ops/paper-switch.ts';
import { changeDesignConfirm } from '../../../lib/confirms-print.ts';
import { ConfirmDialog, toast } from '../../../ui/index.ts';
import { usePrintDesign, usePrintDesignLoader } from './print-design-api.ts';

type Dict = Record<string, unknown>;

const dict = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

/** What a design change does to what the org set (03 3.7): block counts from the shared rule, plus the dropped content edits. */
export function designSwitchFacts(paper: Dict, from: Baselines | undefined, to?: Baselines) {
  const custom = dict(paper.custom);
  return {
    ...switchSummary(paper, from as never, to as never),
    slotEdits: Object.keys(dict(custom.slots)).length,
    options: Object.keys(dict(custom.options)).length,
  };
}

type Pending = { id: string; ctx: OpContext; facts: ReturnType<typeof designSwitchFacts> };

/**
 * Choosing a design: straight through when nothing of the org's is at stake, else a confirm first.
 * `load` gives the new design's baselines: they decide the confirm's numbers and ride along with the
 * edit, so the designer rebuilds the blocks with the rule the server runs on save.
 */
export function useDesignSwitch({
  paper,
  baseline,
  current,
  load,
  apply,
}: {
  paper: Dict;
  baseline: Baselines | undefined;
  current: string | undefined;
  load: (id: string) => Promise<Baselines | undefined>;
  apply: (design: string, ctx: OpContext) => void;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  return {
    pick: async (id: string) => {
      if (id === current) return;
      let to: Baselines | undefined;
      try {
        to = await load(id);
      } catch (error) {
        toast.error(error, PRINT_DESIGNER_COPY.switchLoadFailed);
        return;
      }
      const ctx: OpContext = { baselines: baseline as never, switchTo: to as never };
      const facts = designSwitchFacts(paper, baseline, to);
      const atStake = facts.kept + facts.noPlace + facts.slotEdits + facts.options > 0;
      if (current && atStake) setPending({ id, ctx, facts });
      else apply(id, ctx);
    },
    dialog: pending ? (
      <ConfirmDialog
        open
        onOpenChange={(o) => !o && setPending(null)}
        {...changeDesignConfirm(pending.facts)}
        onConfirm={() => {
          apply(pending.id, pending.ctx);
          setPending(null);
        }}
      />
    ) : null,
  };
}

/** The design switch for a template's `paper` block: fetches the current design's baseline itself. */
export function usePaperDesignSwitch({
  orgId,
  size,
  paper,
  passJson,
  apply,
}: {
  orgId: string | undefined;
  size: PaperSize;
  paper: Dict;
  passJson: Dict | null | undefined;
  apply: (design: string, ctx: OpContext) => void;
}) {
  const current = typeof paper.design === 'string' ? paper.design : undefined;
  const fetched = usePrintDesign(orgId, current, size).data?.baseline;
  const loadDetail = usePrintDesignLoader(orgId, size);
  const scope = useMemo(() => paperBindScope(paper, passJson ?? undefined), [paper, passJson]);
  const scoped = useCallback(
    (lists: NonNullable<typeof fetched>) =>
      Object.fromEntries(
        Object.entries(lists).map(([r, list]) => [r, baselineForTemplate(list ?? [], scope)]),
      ) as Baselines,
    [scope],
  );
  const baseline = useMemo(() => fetched && scoped(fetched), [fetched, scoped]);
  return useDesignSwitch({
    paper,
    baseline,
    current,
    load: async (id) => scoped((await loadDetail(id)).baseline),
    apply,
  });
}
