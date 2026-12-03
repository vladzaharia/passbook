import { useMemo, useState } from 'react';
import {
  type Baselines,
  isUntouched,
  type StoredRegions,
} from '@/passkit/print/blocks/baseline.ts';
import { baselineForTemplate, paperBindScope } from '@/passkit/print/blocks/bind.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import { changeDesignConfirm } from '../../../lib/confirms-print.ts';
import { ConfirmDialog } from '../../../ui/index.ts';
import { usePrintDesign } from './print-design-api.ts';

type Dict = Record<string, unknown>;

const dict = (v: unknown): Dict =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : {};

/** What a design change does to what the org set (03 3.7), counted from the stored `paper` block. */
export function designSwitchFacts(paper: Dict, baseline: Baselines | undefined) {
  const regions = (dict(paper.blocks).regions ?? {}) as StoredRegions;
  let kept = 0;
  let rebuilt = 0;
  let removed = 0;
  for (const [region, list] of Object.entries(regions)) {
    removed += list?.removed?.length ?? 0;
    for (const b of list?.blocks ?? []) {
      const base = b.from
        ? baseline?.[region as keyof Baselines]?.find((x) => x.id === b.from)
        : undefined;
      if (b.from && isUntouched(b, base)) rebuilt += 1;
      else kept += 1;
    }
  }
  const custom = dict(paper.custom);
  return {
    kept,
    rebuilt,
    removed,
    slotEdits: Object.keys(dict(custom.slots)).length,
    options: Object.keys(dict(custom.options)).length,
  };
}

/** Choosing a design: straight through when nothing of the org's is at stake, else a confirm first. */
export function useDesignSwitch({
  paper,
  baseline,
  current,
  apply,
}: {
  paper: Dict;
  baseline: Baselines | undefined;
  current: string | undefined;
  apply: (design: string) => void;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const facts = designSwitchFacts(paper, baseline);
  const atStake = facts.kept + facts.slotEdits + facts.options > 0;
  return {
    pick: (id: string) => {
      if (id === current) return;
      if (current && atStake) setPending(id);
      else apply(id);
    },
    dialog: pending ? (
      <ConfirmDialog
        open
        onOpenChange={(o) => !o && setPending(null)}
        {...changeDesignConfirm(facts)}
        onConfirm={() => {
          apply(pending);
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
  apply: (design: string) => void;
}) {
  const current = typeof paper.design === 'string' ? paper.design : undefined;
  const fetched = usePrintDesign(orgId, current, size).data?.baseline;
  const scope = useMemo(() => paperBindScope(paper, passJson ?? undefined), [paper, passJson]);
  const baseline = useMemo(
    () =>
      fetched &&
      (Object.fromEntries(
        Object.entries(fetched).map(([r, list]) => [r, baselineForTemplate(list ?? [], scope)]),
      ) as Baselines),
    [fetched, scope],
  );
  return useDesignSwitch({ paper, baseline, current, apply });
}
