import { useState } from 'react';
import { ladderPlans } from '@/shared/catalog/offers.ts';
import { CATALOG_V1 } from '@/shared/catalog/v1.ts';
import { PLAN_SWITCH_COPY as COPY } from '@/shared/copy/plan-switch.ts';
import { Button } from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import { SwitchPlanDialog, type SwitchTarget } from './switch-plan-dialog.tsx';

/** The plans below the current one, each with Switch; a downgrade goes through the same checks as the API. */
export function PlansCard({ orgId, preset }: { orgId: string; preset: string | null }) {
  const [target, setTarget] = useState<SwitchTarget | null>(null);
  const ladder = ladderPlans(CATALOG_V1);
  const rank = ladder.find((p) => p.id === preset)?.rank;
  const lower =
    rank === undefined || rank === null ? [] : ladder.filter((p) => (p.rank ?? 0) < rank);
  if (lower.length === 0) return null;
  return (
    <section aria-labelledby="plan-switch" className="flex min-w-0 flex-col gap-3">
      <h2 id="plan-switch" className="text-base font-semibold text-fg-strong">
        {COPY.plans}
      </h2>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {lower.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="flex items-center gap-2 text-sm font-medium text-fg-strong">
              <PlanIcon id={p.id} className="size-5" />
              {p.name}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setTarget({ id: p.id, name: p.name })}
            >
              {COPY.switch}
            </Button>
          </li>
        ))}
      </ul>
      <SwitchPlanDialog orgId={orgId} target={target} onClose={() => setTarget(null)} />
    </section>
  );
}
