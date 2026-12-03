import type { ScanCounts } from '../../../../shared/contracts/scan.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { allConfirmed } from '../../roll-call/roll-call-model.ts';
import { DevicesCard, InNowCard } from './floor-cards.tsx';
import { ByZoneCard, OnCallCard, RollCallActions } from './roll-call-cards.tsx';
import type { RollControls } from './roll-call-dialogs.tsx';
import type { Floor as FloorData } from './use-floor.ts';
import { useZones } from './use-zones.ts';
import './floor.css';

/**
 * The floor, at 1280 and up: what is happening around this desk. While a roll call runs it gives
 * way to the call's own cards. A Door scanner has the count only.
 */
export function Floor({
  floor,
  online,
  counts,
  now,
  timeZone,
  controls,
}: {
  floor: FloorData;
  online: boolean;
  counts: ScanCounts;
  now: number;
  timeZone?: string | undefined;
  controls: RollControls;
}) {
  const { roll, inside, devices, hub, desk } = floor;
  const call = roll.call;
  const places = useZones(inside, desk ? null : counts);
  if (call)
    return (
      <aside className="op-floor" aria-label={OPERATOR_COPY.floor.landmark}>
        <ByZoneCard call={call} />
        <OnCallCard call={call} />
        <RollCallActions
          finished={allConfirmed(call)}
          busy={roll.busy}
          onPrint={() => controls.setPrinting(true)}
          onEnd={() => controls.setConfirm('end')}
        />
      </aside>
    );
  return (
    <aside className="op-floor" aria-label={OPERATOR_COPY.floor.landmark}>
      {places.length ? (
        <InNowCard
          places={places}
          lead={counts.place?.name ?? null}
          live={hub.up}
          asOf={desk ? inside.state.asOf : null}
          timeZone={timeZone}
          onStartRoll={desk ? () => controls.setConfirm('start') : undefined}
          rollDisabled={roll.busy || !online}
        />
      ) : null}
      {desk ? <DevicesCard items={devices.items} failed={devices.failed} now={now} /> : null}
    </aside>
  );
}
