import { useCallback, useMemo, useState } from 'react';
import type { Baselines } from '@/passkit/print/blocks/baseline.ts';
import { baselineForTemplate, paperBindScope } from '@/passkit/print/blocks/bind.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY } from '@/shared/copy/print-designer.ts';
import type { OpContext } from '@/shared/designer-ops/apply.ts';
import {
  type DesignOffer,
  pruneCustom,
  switchSummary,
} from '@/shared/designer-ops/paper-switch.ts';
import { changeDesignConfirm } from '../../../lib/confirms-print.ts';
import { ConfirmDialog, toast } from '../../../ui/index.ts';
import { usePrintDesign, usePrintDesignLoader } from './print-design-api.ts';

type Dict = Record<string, unknown>;

/** What a design change does to what the org set (03 3.7): block counts from the shared rule, plus the dropped content edits. */
export function designSwitchFacts(
  paper: Dict,
  from: Baselines | undefined,
  to?: Baselines,
  offer?: DesignOffer,
) {
  const dropped = offer ? pruneCustom(paper.custom, offer) : { slotEdits: 0, options: 0 };
  return {
    ...switchSummary(paper, from as never, to as never),
    slotEdits: dropped.slotEdits,
    options: dropped.options,
  };
}

/** The new design as the picker loads it: its baselines, and what it offers content edits. */
export interface LoadedDesign {
  baselines: Baselines | undefined;
  offer?: DesignOffer | undefined;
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
  load: (id: string) => Promise<LoadedDesign>;
  apply: (design: string, ctx: OpContext) => void;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  return {
    pick: async (id: string) => {
      if (id === current) return;
      let loaded: LoadedDesign;
      try {
        loaded = await load(id);
      } catch (error) {
        toast.error(error, PRINT_DESIGNER_COPY.switchLoadFailed);
        return;
      }
      const { baselines: to, offer } = loaded;
      const ctx: OpContext = { baselines: baseline as never, switchTo: to as never, offer };
      const facts = designSwitchFacts(paper, baseline, to, offer);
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

/** What a design offers the org's edits: every slot it draws at any size, not just the ones at this size. */
export const offerOf = (detail: {
  offered: DesignOffer['slots'];
  options?: DesignOffer['options'];
}) => ({
  slots: detail.offered,
  options: detail.options,
});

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
    load: async (id) => {
      const detail = await loadDetail(id);
      return {
        baselines: scoped(detail.baseline),
        offer: offerOf(detail),
      };
    },
    apply,
  });
}
