import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { OrgEntitlementsDto, PresetOptionDto } from '@/shared/contracts/entitlement-admin.ts';
import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import { PLAN_COPY } from '@/shared/copy/plans.ts';
import { entitlementImpact, reducing } from '@/shared/entitlement-impact.ts';
import { applyPresetConfirm } from '@/web/lib/confirms-features.ts';
import { Button, Callout, ConfirmDialog, Dialog, DialogContent } from '@/web/ui/index.ts';
import { ImpactList, ImpactSummary } from '../features/impact-view.tsx';
import { PlanCompareSheet } from '../features/plan-compare-sheet.tsx';
import { PlanPicker } from '../features/plan-picker.tsx';
import { type OverrideMap, resolved, valuesOf } from '../features/values.ts';
import { FeaturesNotSaved } from './change-plan.ts';
import { billingEffect, billingLine, type CatalogPrice } from './plan-billing.ts';

/**
 * Picks the org's plan. A different pick shows what it would change (against the values the org has now,
 * overrides included) before anything is saved; Apply asks once more with the same counts.
 */
export function PlanChangeDialog({
  state,
  orgName,
  overrides,
  plan,
  catalog,
  onClose,
  onApply,
}: {
  state: OrgEntitlementsDto & { preset: string; presetLabel: string };
  orgName: string;
  overrides: OverrideMap;
  plan: OrgPlanDto;
  catalog: readonly CatalogPrice[] | undefined;
  onClose: () => void;
  onApply: (preset: string) => Promise<void>;
}) {
  const [picked, setPicked] = useState(state.preset);
  const [confirming, setConfirming] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [retry, setRetry] = useState(false);
  const target: PresetOptionDto | undefined = state.presets.find((p) => p.preset === picked);
  const moving = target !== undefined && picked !== state.preset;
  const impact = target
    ? entitlementImpact(valuesOf(state.items), resolved(target.values, overrides))
    : undefined;
  const billing = target ? billingLine(billingEffect(plan, catalog, target.preset)) : null;
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent
          size="lg"
          title="Change plan"
          footer={
            <>
              <Button
                variant="ghost"
                iconEnd={<ChevronRight aria-hidden />}
                onClick={() => setComparing(true)}
              >
                {PLAN_COPY.compare}
              </Button>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={!moving} onClick={() => setConfirming(true)}>
                {target && moving ? PLAN_COPY.applyTarget(target.label) : PLAN_COPY.apply}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <PlanPicker
              plans={state.presets}
              current={state.preset}
              picked={picked}
              onPick={(next) => {
                setPicked(next);
                setRetry(false);
              }}
            />
            {moving && target && impact ? (
              <Callout
                tone={reducing(impact) > 0 ? 'warning' : 'info'}
                title={PLAN_COPY.insteadOf(target.label, state.presetLabel)}
              >
                <div className="flex flex-col gap-3">
                  <ImpactSummary impact={impact} />
                  <ImpactList impact={impact} />
                </div>
              </Callout>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
      {moving && target && impact ? (
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          {...applyPresetConfirm(target.label, orgName, impact)}
          description={
            <>
              {billing ? <span className="mb-2 block text-fg">{billing}</span> : null}
              {applyPresetConfirm(target.label, orgName, impact).description}
            </>
          }
          {...(retry ? { confirmLabel: 'Retry' } : {})}
          onConfirm={async () => {
            try {
              await onApply(target.preset);
            } catch (cause) {
              setRetry(cause instanceof FeaturesNotSaved);
              throw cause;
            }
            onClose();
          }}
        />
      ) : null}
      {comparing ? (
        <PlanCompareSheet
          plans={state.presets}
          current={state.preset}
          picked={picked}
          updatedAt={state.updatedAt}
          onClose={() => setComparing(false)}
        />
      ) : null}
    </>
  );
}
