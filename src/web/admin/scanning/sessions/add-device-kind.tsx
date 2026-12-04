import { Monitor, MonitorCheck, Smartphone, Tablet, UserRound } from 'lucide-react';
import { ChoiceGroup, LimitMeter } from '@/web/ui/index.ts';
import { TileFace } from '@/web/ui/tile-face.tsx';
import { type DeviceTile, TILE_LABEL } from './add-device-draft.ts';

export interface DeviceLimit {
  used: number;
  limit: number;
  plan?: { id: string; name: string } | undefined;
}

/** Two staff layouts and two screens as tiles, the device count, and Kiosk, which has its own wizard. */
export function KindStep({
  value,
  onChange,
  onKiosk,
  limit,
}: {
  value: DeviceTile;
  onChange: (tile: DeviceTile) => void;
  onKiosk: () => void;
  limit?: DeviceLimit | undefined;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {limit ? (
        <LimitMeter
          used={limit.used}
          limit={limit.limit}
          plan={limit.plan}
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
        sections={[
          {
            label: 'Staff device',
            options: [
              { value: 'phone', label: TILE_LABEL.phone, icon: Smartphone },
              { value: 'operator', label: TILE_LABEL.operator, icon: MonitorCheck },
            ],
          },
          {
            label: 'Screen',
            options: [
              { value: 'customer', label: TILE_LABEL.customer, icon: UserRound },
              { value: 'monitor', label: TILE_LABEL.monitor, icon: Monitor },
            ],
          },
        ]}
      />
      <button
        type="button"
        onClick={onKiosk}
        className="group w-full min-w-0 cursor-pointer rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <TileFace label="Kiosk" icon={Tablet} checked={false} mark={false} />
      </button>
    </div>
  );
}
