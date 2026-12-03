import { Pencil } from 'lucide-react';
import { useState } from 'react';
import type { OrgEntitlementsDto } from '@/shared/contracts/entitlement-admin.ts';
import type { EntitlementKey } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import { PLAN_SLEEVE_COPY } from '@/shared/copy/plan-sleeve.ts';
import { type EntitlementValues, entitlementImpact } from '@/shared/entitlement-impact.ts';
import { InclusionsByArea } from '@/web/billing/inclusions/inclusions.tsx';
import { fromPlatform, type InclusionItem } from '@/web/billing/inclusions/item.ts';
import { PlanTicket } from '@/web/billing/sleeve/plan-ticket.tsx';
import { Sleeve } from '@/web/billing/sleeve/sleeve.tsx';
import { overrideConfirm, resetOverrideConfirm } from '@/web/lib/confirms-features.ts';
import { useArrivalMode } from '@/web/lib/motion.ts';
import { Button, ConfirmDialog, IconButton, SkeletonRows, toast } from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { usePassSetup } from '../../brand/api.ts';
import { UsageSection } from '../../plan/usage-section.tsx';
import { useOrgTimeZone } from '../../settings/use-org-time-zone.ts';
import { PlatformAppleCard } from '../features/apple-card.tsx';
import { PlatformChannels } from '../features/channels-card.tsx';
import { EmptyFeatures } from '../features/empty-features.tsx';
import { OverrideDialog } from '../features/override-dialog.tsx';
import { useOrgFeatures, useSetFeatures } from '../features/queries.ts';
import { type OverrideDraft, type OverrideMap, resolved, valuesOf } from '../features/values.ts';
import { useChangePlan } from './change-plan.ts';
import { ChangedCard } from './changed-card.tsx';
import { changedRows } from './changed-rows.ts';
import { liveOverridesOf, useRefetchAtExpiry } from './live-overrides.ts';
import { OverridePicker } from './override-picker.tsx';
import { PlanAside } from './plan-aside.tsx';
import { PlanChangeDialog } from './plan-change-dialog.tsx';
import {
  usePlatformOrgPlan,
  usePlatformOrgUsage,
  usePlatformOrgUsageDaily,
  usePublishedCatalogPlans,
} from './queries.ts';

/** A change to one override awaiting its confirm: `draft` null removes it. */
interface Pending {
  key: EntitlementKey;
  draft: OverrideDraft | null;
}

/** The platform org page's Plan tab: the plan, what differs for this org, then everything it includes. */
export function PlanTab({ orgId, orgName }: { orgId: string; orgName: string }) {
  const query = useOrgFeatures(orgId);
  const arrival = useArrivalMode(query.isPending);
  if (query.isPending) return <SkeletonRows label="Loading plan" />;
  if (!query.data)
    return (
      <QueryFailed error={query.error} subject="Plan" onRetry={() => query.refetch()} compact />
    );
  return <PlanBody orgId={orgId} orgName={orgName} state={query.data} arrival={arrival} />;
}

function PlanBody({
  orgId,
  orgName,
  state,
  arrival,
}: {
  orgId: string;
  orgName: string;
  state: OrgEntitlementsDto;
  arrival: false | 'rise' | 'quiet';
}) {
  const save = useSetFeatures(orgId, state.revision);
  const timeZone = useOrgTimeZone(orgId);
  const plan = usePlatformOrgPlan(orgId);
  const published = usePublishedCatalogPlans();
  const catalog = published.plans;
  const change = useChangePlan(orgId, state, plan.data, catalog);
  const loaded = plan.data !== undefined;
  const usage = usePlatformOrgUsage(orgId, loaded);
  const daily = usePlatformOrgUsageDaily(orgId, 'live_passes', loaded);
  const setup = usePassSetup(orgId);
  useRefetchAtExpiry(orgId, state.items);
  const live = () => liveOverridesOf(state.items, Date.now());
  const overrides = live();
  const presetValues = state.presets.find((p) => p.preset === state.preset)?.values ?? {};
  const [editing, setEditing] = useState<EntitlementKey | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [changing, setChanging] = useState(false);

  const withOverride = (p: Pending): OverrideMap => {
    const { [p.key]: _gone, ...rest } = live();
    return p.draft ? { ...rest, [p.key]: p.draft } : rest;
  };
  const impact = pending
    ? entitlementImpact(
        valuesOf(state.items),
        resolved(presetValues as EntitlementValues, withOverride(pending)),
      )
    : undefined;
  const label = pending ? ENTITLEMENT_LABEL[pending.key] : '';
  const item = editing ? state.items.find((i) => i.key === editing) : undefined;

  const { preset, presetLabel } = state;
  if (preset === null || presetLabel === null)
    return (
      <EmptyFeatures
        state={state}
        orgName={orgName}
        arrival={arrival}
        onApply={async (chosen) => {
          const next = await save.mutateAsync({ preset: chosen, overrides: {} });
          toast.success(`${next.presetLabel} applied`);
        }}
      />
    );
  const ready = { ...state, preset, presetLabel };
  const now = Date.now();
  const items: InclusionItem[] = fromPlatform(state).map((i) => {
    const own = state.items.find((s) => s.key === i.key);
    return own?.source === 'override' && own.expiresAt !== null && own.expiresAt <= now
      ? { ...i, expired: true }
      : i;
  });
  const usageOf = usage.isError ? null : usage.data;
  const dailyOf = daily.isError ? null : daily.data;

  const ticket = plan.isError ? (
    <QueryFailed error={plan.error} subject="Plan" onRetry={() => plan.refetch()} compact />
  ) : (
    <>
      <h2 id="org-plan-sleeve" className="sr-only">
        {PLAN_SLEEVE_COPY.plan}
      </h2>
      <Sleeve
        fill
        labelledBy="org-plan-sleeve"
        ticket={<PlanTicket plan={plan.data} usage={usageOf} />}
      />
    </>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
        <div className="flex min-w-0 flex-col gap-6 max-xl:contents">
          <div className="min-w-0 max-xl:order-1">{ticket}</div>
          <div className="flex min-w-0 flex-col gap-6 max-xl:order-3">
            <ChangedCard
              rows={changedRows(state, setup.data, now)}
              timeZone={timeZone}
              planName={presetLabel}
              busy={save.isPending}
              onEdit={setEditing}
              onReset={(key) => setPending({ key, draft: null })}
              actions={
                <OverridePicker items={items} onPick={setEditing} disabled={save.isPending} />
              }
            />
            <InclusionsByArea
              items={items}
              mode="admin"
              renderAction={(i) => (
                <IconButton
                  label={`Override ${i.option?.line.label ?? ENTITLEMENT_LABEL[i.key]}`}
                  icon={<Pencil aria-hidden />}
                  variant="ghost"
                  disabled={save.isPending}
                  onClick={() => setEditing(i.key)}
                />
              )}
            />
            {plan.data ? (
              <UsageSection plan={plan.data} usage={usageOf} daily={dailyOf} timeZone={timeZone} />
            ) : (
              <SkeletonRows label="Loading usage" rows={4} />
            )}
          </div>
        </div>
        <aside
          aria-label="Summary"
          className="flex min-w-0 flex-col gap-6 max-xl:contents xl:row-start-1 xl:col-start-2"
        >
          <div className="min-w-0 max-xl:order-2">
            <PlanAside
              orgId={orgId}
              preset={preset}
              presetLabel={presetLabel}
              plan={plan.data}
              actions={
                published.isError && !catalog && plan.data?.subscription ? (
                  <QueryFailed
                    error={published.error}
                    subject="plans"
                    onRetry={published.retry}
                    compact
                  />
                ) : (
                  <Button
                    disabled={!plan.data || (plan.data.subscription !== null && !catalog)}
                    onClick={() => setChanging(true)}
                  >
                    Change plan
                  </Button>
                )
              }
            />
          </div>
          <div className="flex min-w-0 flex-col gap-6 max-xl:order-4">
            <PlatformChannels orgId={orgId} orgName={orgName} onInclude={setEditing} />
            <PlatformAppleCard orgId={orgId} />
          </div>
        </aside>
      </div>
      {changing && plan.data ? (
        <PlanChangeDialog
          state={ready}
          orgName={orgName}
          overrides={overrides}
          plan={plan.data}
          catalog={catalog}
          onClose={() => {
            change.reset();
            setChanging(false);
          }}
          onApply={async (next) => {
            const label = await change.mutateAsync({ preset: next, overrides: live() });
            toast.success(`${label} applied`);
          }}
        />
      ) : null}
      {item ? (
        <OverrideDialog
          item={item}
          presetLabel={presetLabel}
          now={now}
          timeZone={timeZone}
          onClose={() => setEditing(null)}
          onContinue={(draft) => {
            setEditing(null);
            setPending({ key: item.key, draft });
          }}
        />
      ) : null}
      {pending && impact ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setPending(null)}
          {...(pending.draft
            ? overrideConfirm(label, impact)
            : resetOverrideConfirm(label, presetLabel, impact))}
          onConfirm={async () => {
            await save.mutateAsync({ preset, overrides: withOverride(pending) });
            toast.success(pending.draft ? `${label} overridden` : `${label} reset`);
          }}
        />
      ) : null}
    </div>
  );
}
