import { Check, MonitorCheck, Smartphone, Tablet, UserRound } from 'lucide-react';
import { BRAND as LOBBY } from '@/generated/brand-marks/lobby.ts';
import { BRAND as MARQUEE } from '@/generated/brand-marks/marquee.ts';
import type { DeviceTypeOption } from '@/shared/contracts/scan-device-type.ts';
import type { DeviceTypeSwitchResult } from '@/shared/contracts/scan-device-type-switch.ts';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { DEVICE_TYPE_COPY } from '@/shared/copy/scan-device-types.ts';
import type { DeviceType } from '@/shared/scan-roles.ts';
import { cn } from '@/web/lib/cn.ts';
import { BrandMark } from '@/web/ui/brand-mark.tsx';
import { firstPlan } from '@/web/ui/included-gate.tsx';
import { Callout } from '@/web/ui/index.ts';
import { TYPE_REFUSAL, TYPE_WARNING } from './device-type-copy.ts';

/** The four types an admin picks; Monitor is the Customer screen's old feed. */
export const PICKABLE_TYPES = [
  'scanner',
  'operator',
  'customer',
  'kiosk',
] as const satisfies readonly DeviceType[];
const ICON = { scanner: Smartphone, operator: MonitorCheck, customer: UserRound, kiosk: Tablet };
const BRAND = { customer: MARQUEE, kiosk: LOBBY } as const;

/** Plan is the same for every device of an org: the first selected device's options speak for it. */
export function planOption(
  devices: readonly ScanningDevice[],
  type: DeviceType,
): DeviceTypeOption | undefined {
  const o = devices[0]?.allowedTypes?.find((a) => a.type === type);
  return o && !o.allowed && o.reason === 'plan' ? o : undefined;
}

export function TypeStep({
  devices,
  value,
  onChange,
}: {
  devices: readonly ScanningDevice[];
  value: DeviceType | undefined;
  onChange: (type: DeviceType) => void;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {PICKABLE_TYPES.map((type) => {
        const Icon = ICON[type];
        const locked = planOption(devices, type);
        const plan = locked?.key ? firstPlan(locked.key) : undefined;
        const on = value === type;
        return (
          <button
            key={type}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(type)}
            className={cn(
              'flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border p-3 text-left wl-colors',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
              on
                ? 'border-accent bg-accent-subtle'
                : 'border-border-strong bg-surface-raised hover:bg-state-hover-tint',
              locked && !on ? 'opacity-70' : '',
            )}
          >
            <span className="shrink-0 rounded-md bg-surface-sunken p-2">
              {type === 'customer' || type === 'kiosk' ? (
                <BrandMark brand={BRAND[type]} size={20} />
              ) : (
                <Icon aria-hidden className="size-5 text-fg-muted" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-sm font-semibold text-fg-strong">
                {DEVICE_TYPE_COPY.names[type]}
                {on ? <Check className="size-4 shrink-0 text-accent-fg" aria-hidden /> : null}
              </span>
              {locked ? (
                <span className="block text-xs text-fg-muted">
                  {plan ? `Included from ${plan.name}` : DEVICE_TYPE_COPY.reasons.plan}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const stays = (type: DeviceType | null | undefined) =>
  type ? `Stays ${DEVICE_TYPE_COPY.names[type]}` : 'Cannot change';

/** What the dry run found per device: refused ones first, then warnings. */
export function ReviewStep({
  type,
  results,
  names,
  current,
}: {
  type: DeviceType;
  results: readonly DeviceTypeSwitchResult[];
  names: ReadonlyMap<string, string>;
  /** Each device's type now: a refused row says it stays that. */
  current: ReadonlyMap<string, DeviceType | null>;
}) {
  const refused = results.filter((r) => r.refusal);
  const sorted = [...refused, ...results.filter((r) => !r.refusal)];
  return (
    <div className="grid gap-3">
      {refused.length ? (
        <Callout tone="warning">
          {`${refused.length} of ${results.length} cannot become ${DEVICE_TYPE_COPY.names[type]}`}
        </Callout>
      ) : null}
      <ul className="grid divide-y divide-border rounded-lg border border-border">
        {sorted.map((r) => (
          <li key={r.id} className="grid gap-1 p-3 text-sm" data-testid="type-review-row">
            <span className="flex items-center justify-between gap-3">
              <span className="truncate font-medium text-fg-strong">
                {names.get(r.id) ?? r.name}
              </span>
              <span className={r.refusal ? 'text-danger' : 'text-fg-muted'}>
                {r.refusal
                  ? stays(current.get(r.id))
                  : `Becomes ${DEVICE_TYPE_COPY.names[r.resolved.type]}`}
              </span>
            </span>
            {r.refusal ? (
              <span className="text-xs text-danger">
                {r.refusal.reason === 'no-input'
                  ? DEVICE_TYPE_COPY.reasons['no-input']
                  : TYPE_REFUSAL[r.refusal.code]}
              </span>
            ) : null}
            {r.warnings.map((w) => (
              <span key={w.code} className="text-xs text-warning">
                {TYPE_WARNING[w.code]}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}
