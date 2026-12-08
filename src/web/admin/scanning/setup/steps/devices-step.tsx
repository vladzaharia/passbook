import { Barcode, Monitor, Smartphone, TabletSmartphone } from 'lucide-react';
import { useState } from 'react';
import type { EntitlementKey } from '@/shared/contracts/entitlements/registry.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { firstPlan } from '@/web/ui/included-gate.tsx';
import { AddRow, ChoiceGroup, LimitMeter, RepeatCard, SegmentedControl } from '@/web/ui/index.ts';
import {
  type DeviceDraft,
  DIRECTION_LABEL,
  type Direction,
  LAYOUT_LABEL,
  type Layout,
  newDevice,
} from '../draft.ts';
import { deviceNames } from '../summary.ts';
import type { StepProps } from './step-props.ts';

const MAX_DEVICES = 10;
const ICON = {
  phone: Smartphone,
  operator: TabletSmartphone,
  customer: Monitor,
  barcode: Barcode,
} as const satisfies Record<Layout, unknown>;
const GATE_KEY: Partial<Record<Layout, EntitlementKey>> = {
  operator: 'scanning.desk',
  customer: 'scanning.display',
};
const LAYOUTS = (Object.keys(LAYOUT_LABEL) as Layout[]).map((value) => ({
  value,
  label: LAYOUT_LABEL[value],
  icon: ICON[value],
}));

function Device({
  n,
  name,
  device,
  derived,
  open,
  layout,
  href,
  canManage,
  onToggle,
  onChange,
  onRemove,
}: {
  n: number;
  name: string;
  device: DeviceDraft;
  /** The direction the planner derived; the dot marks it until the admin picks one. */
  derived: Direction;
  open: boolean;
  layout: (layout: Layout) => boolean;
  href: string;
  canManage: boolean;
  onToggle: () => void;
  onChange: (d: DeviceDraft) => void;
  onRemove: (() => void) | undefined;
}) {
  const shown = device.direction ?? derived;
  const customer = device.layout === 'customer';
  return (
    <RepeatCard
      n={n}
      title={name}
      placeholder={`Device ${n}`}
      summary={[LAYOUT_LABEL[device.layout], ...(customer ? [] : [DIRECTION_LABEL[shown]])]}
      open={open}
      onToggle={onToggle}
      onRemove={onRemove}
    >
      <ChoiceGroup<Layout>
        label={`Layout of ${name}`}
        idPrefix={`setup-layout-${device.id}`}
        layout="tiles"
        columns={2}
        value={device.layout}
        sections={[
          {
            // A layout the plan lacks stays in view, gated with the plan that includes it.
            options: LAYOUTS.map((o) => {
              const key = GATE_KEY[o.value];
              const plan = key && !layout(o.value) ? firstPlan(key) : undefined;
              return plan ? { ...o, gate: { plan, href, canManage } } : o;
            }),
          },
        ]}
        onChange={(layout) =>
          // A barcode reader cannot tell in from out.
          onChange({
            ...device,
            layout,
            direction:
              layout === 'barcode' && device.direction === 'both' ? 'in' : device.direction,
          })
        }
      />
      {customer ? null : (
        <SegmentedControl
          label={`Direction of ${name}`}
          block
          value={shown}
          options={(['in', 'out', 'both'] as const).map((value) => ({
            value,
            label: `${DIRECTION_LABEL[value]}${device.direction === undefined && value === derived ? ' •' : ''}`,
            title: DIRECTION_LABEL[value],
            disabled: device.layout === 'barcode' && value === 'both',
          }))}
          onValueChange={(direction) => onChange({ ...device, direction })}
        />
      )}
    </RepeatCard>
  );
}

/** Devices: a layout and a direction each. The direction shows what the answers derive. */
export function DevicesStep({
  draft,
  set,
  directions,
  layout,
  orgId,
  meter,
  planName,
}: StepProps & {
  layout: (layout: Layout) => boolean;
  directions: readonly Direction[];
  orgId: string;
  meter: { used: number; limit: number } | undefined;
  planName: { id: string; name: string } | undefined;
}) {
  const names = deviceNames(draft);
  const [open, setOpen] = useState<string | undefined>(draft.devices[0]?.id);
  const scope = useOrgScope();
  const room = !meter || meter.used < meter.limit;
  const canManage = scope.membership?.capabilities.includes('billing:manage') === true;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {meter ? (
        <LimitMeter
          used={meter.used}
          limit={meter.limit}
          noun={{ one: 'device', other: 'devices' }}
          plan={planName}
          error={meter.used > meter.limit ? 'Remove a device or upgrade.' : undefined}
          upgradeHref={canManage ? `/admin/o/${orgId}/plan` : undefined}
        />
      ) : null}
      {draft.devices.map((d, i) => (
        <Device
          key={d.id}
          n={i + 1}
          name={names[i] ?? ''}
          device={d}
          derived={directions[i] ?? 'in'}
          open={open === d.id}
          layout={layout}
          href={`/admin/o/${orgId}/plan`}
          canManage={canManage}
          onToggle={() => setOpen(open === d.id ? undefined : d.id)}
          onChange={(next) =>
            set({ devices: draft.devices.map((x) => (x.id === d.id ? next : x)) })
          }
          onRemove={
            draft.devices.length > 1
              ? () => set({ devices: draft.devices.filter((x) => x.id !== d.id) })
              : undefined
          }
        />
      ))}
      {draft.devices.length < MAX_DEVICES && room ? (
        <AddRow
          label="Add device"
          onAdd={() => {
            const next = newDevice('phone');
            set({ devices: [...draft.devices, next] });
            setOpen(next.id);
          }}
        />
      ) : null}
    </div>
  );
}
