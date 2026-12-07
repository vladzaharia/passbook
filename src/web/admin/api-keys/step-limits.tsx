import { Link } from '@tanstack/react-router';
import { CalendarClock, Gauge, Network } from 'lucide-react';
import { entitledValue, entitlementDef } from '@/shared/contracts/entitlements/registry.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { formatDayIn } from '@/web/lib/format.ts';
import { firstPlan } from '@/web/ui/included-gate.tsx';
import { ChoiceGroup, LimitMeter, SectionHead, SegmentedControl } from '@/web/ui/index.ts';
import { useOrgPlan } from '../plan/queries.ts';
import { useOrgTimeZone } from '../settings/use-org-time-zone.ts';
import { InfoTip } from './info-tip.tsx';
import { IpChips } from './ip-chips.tsx';
import { expiresAt } from './key-expiry.ts';
import { rateOptions } from './key-kind-fields.ts';
import type { KeyForm } from './use-key-form.ts';

const MODES = [
  { value: 'live', label: 'Live' },
  { value: 'test', label: 'Test' },
] as const;

const MODE_FACT = {
  test: 'Test passes. Their emails stay in the Test inbox. Switch the console to Live for a Live key.',
  live: 'Real passes and real emails. Switch the console to Test for a Test key.',
  capped: 'Test passes. Their emails stay in the Test inbox.',
} as const;

/** Whether the org's plan has the IP allowlist; unknown while the plan loads, so the section stays open. */
function ipAllowOn(preset: string | null | undefined): boolean {
  if (!preset) return true;
  const values = entitlementDef('api.ipAllow').presets as Record<string, unknown>;
  return entitledValue('api.ipAllow', values[preset] as never);
}

/** Allowed IPs, expiry, rate and the key's mode: chosen for a platform key, the console's for an organization's. */
export function StepLimits({
  form,
  orgId,
  errors,
}: {
  form: KeyForm;
  orgId: string | null;
  errors: Record<string, string | undefined>;
}) {
  const plan = useOrgPlan(orgId ?? undefined, orgId !== null);
  const zone = useOrgTimeZone(orgId ?? undefined);
  const now = Date.now();
  const keys = plan.data?.limits.find((l) => l.key === 'api.keys');
  const gated = orgId !== null && plan.data !== undefined && !ipAllowOn(plan.data.preset);
  const from = gated ? firstPlan('api.ipAllow') : undefined;
  const chooseMode = orgId === null && !form.onPlatform;
  const modeName = form.keyMode === 'test' ? 'Test' : 'Live';
  return (
    <>
      {keys && keys.limit !== null && keys.used !== null ? (
        <LimitMeter
          used={keys.used}
          limit={keys.limit}
          noun={{ one: 'key', other: 'keys' }}
          plan={
            plan.data?.preset && plan.data.label
              ? { id: plan.data.preset, name: plan.data.label }
              : undefined
          }
          error="Key limit reached. Revoke a key first."
        />
      ) : null}
      <div data-tour="ak-ips">
        <SectionHead
          icon={Network}
          title="IP allowlist"
          id="key-ips"
          {...(orgId === null || gated
            ? {}
            : { toggle: { checked: form.ipOn, onChange: form.changeIpOn, label: 'Limit to IPs' } })}
        >
          {gated ? (
            <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border bg-surface-sunken px-3 py-2 text-sm">
              <span className="min-w-0 text-fg-muted">
                Included from {from?.name ?? PRESET_LABEL.premium}
              </span>
              <Link
                to="/admin/o/$orgId/plan"
                params={{ orgId: orgId ?? '' }}
                className="shrink-0 cursor-pointer font-medium text-accent hover:underline"
              >
                Compare plans
              </Link>
            </div>
          ) : (
            <IpChips
              value={form.ips}
              onChange={form.setIps}
              draft={form.draft}
              onDraft={form.setDraft}
              required={orgId === null}
              error={errors.ipAllow ?? (form.draft ? form.errors.limits?.ipAllow : undefined)}
            />
          )}
        </SectionHead>
      </div>
      <SectionHead icon={CalendarClock} title="Expiry" id="key-expiry">
        <ChoiceGroup
          idPrefix="key-expiry"
          label="Expires"
          hideLabel
          layout="tiles"
          error={errors.expiresAt}
          value={form.expiry}
          onChange={form.setExpiry}
          sections={[
            {
              options: form.expiryOptions.map((o) => {
                const at = expiresAt(o.value, form.cap?.maxDays, now);
                return {
                  value: o.value,
                  label: o.label,
                  line: at === null ? 'No expiry' : formatDayIn(at, zone),
                };
              }),
            },
          ]}
        />
      </SectionHead>
      <SectionHead icon={Gauge} title={orgId === null ? 'Mode' : 'Rate and mode'} id="key-rate">
        {orgId !== null ? (
          <ChoiceGroup
            idPrefix="key-rate"
            label="Rate"
            layout="tiles"
            error={errors.rateTier}
            value={form.rate}
            onChange={form.setRate}
            sections={[{ options: rateOptions(plan.data?.rateTier) }]}
          />
        ) : null}
        {chooseMode ? (
          <SegmentedControl
            label="Mode"
            options={MODES}
            value={form.keyMode}
            onValueChange={form.changeMode}
          />
        ) : (
          <div className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface-sunken px-3 py-2">
            <span className="min-w-0 flex-1 text-sm font-medium text-fg-strong">{modeName}</span>
            <span className="text-xs text-fg-muted">Mode</span>
            {form.onPlatform ? null : (
              <InfoTip label="About the mode">
                {form.cap ? MODE_FACT.capped : MODE_FACT[form.keyMode]}
              </InfoTip>
            )}
          </div>
        )}
        {errors.mode ? <p className="text-xs text-danger">{errors.mode}</p> : null}
      </SectionHead>
    </>
  );
}
