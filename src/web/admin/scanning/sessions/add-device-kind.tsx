import { ChevronRight, Monitor, MonitorCheck, Smartphone, Tablet, UserRound } from 'lucide-react';
import { ChoiceGroup, type ChoiceOption, LimitMeter } from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import { TileFace } from '@/web/ui/tile-face.tsx';
import { type DeviceTile, TILE_LABEL } from './add-device-draft.ts';

export interface DeviceLimit {
  used: number;
  limit: number;
  /** The org's own plan. */
  plan?: { id: string; name: string } | undefined;
  /** Only for who manages the plan, and only used up shows it. */
  upgradeHref?: string | undefined;
  error?: string | undefined;
}

type Gate = NonNullable<ChoiceOption<string>['gate']>;

/** Two staff layouts and two screens as tiles, the device count, and Kiosk, which has its own wizard. */
export function KindStep({
  value,
  onChange,
  onKiosk,
  limit,
  gates = {},
  kioskGate,
  onCommit,
}: {
  value: DeviceTile;
  onChange: (tile: DeviceTile) => void;
  onKiosk: () => void;
  limit?: DeviceLimit | undefined;
  /** A kind the plan lacks: shown with its plan, not pickable. */
  gates?: Partial<Record<DeviceTile, Gate>>;
  kioskGate?: Gate | undefined;
  /** A double click on a tile. */
  onCommit?: (() => void) | undefined;
}) {
  const gate = (tile: DeviceTile) => (gates[tile] ? { gate: gates[tile] } : {});
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {limit ? (
        <LimitMeter
          used={limit.used}
          limit={limit.limit}
          plan={limit.plan}
          upgradeHref={limit.upgradeHref}
          error={limit.error}
          noun={{ one: 'device', other: 'devices' }}
        />
      ) : null}
      <ChoiceGroup<DeviceTile>
        label="Kind"
        hideLabel
        idPrefix="add-kind"
        layout="tiles"
        columns={2}
        value={value}
        onChange={onChange}
        onCommit={onCommit}
        sections={[
          {
            label: 'Staff device',
            options: [
              { value: 'phone', label: TILE_LABEL.phone, icon: Smartphone, ...gate('phone') },
              {
                value: 'operator',
                label: TILE_LABEL.operator,
                icon: MonitorCheck,
                ...gate('operator'),
              },
            ],
          },
          {
            label: 'Screen',
            options: [
              {
                value: 'customer',
                label: TILE_LABEL.customer,
                icon: UserRound,
                ...gate('customer'),
              },
              { value: 'monitor', label: TILE_LABEL.monitor, icon: Monitor, ...gate('monitor') },
            ],
          },
        ]}
      />
      <div className="flex min-w-0 flex-col gap-2">
        <span className="text-xs font-medium text-fg-muted">Guest device</span>
        <button
          type="button"
          onClick={onKiosk}
          className="group relative w-full min-w-0 cursor-pointer rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          <TileFace
            label="Kiosk"
            icon={Tablet}
            checked={false}
            mark={false}
            extra={
              kioskGate ? (
                <span className="mt-1 inline-flex items-center gap-1 text-xs whitespace-nowrap text-fg-muted">
                  <PlanIcon id={kioskGate.plan.id} className="size-4" />
                  Included from {kioskGate.plan.name}
                </span>
              ) : undefined
            }
            className="items-center pr-10"
          />
          <ChevronRight
            aria-hidden
            className="pointer-events-none absolute top-1/2 right-3 size-5 -translate-y-1/2 text-fg-muted"
          />
        </button>
      </div>
    </div>
  );
}
