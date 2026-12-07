import { useSyncExternalStore } from 'react';
import type { ThermalState } from '../../../shared/contracts/native-device-mode.ts';
import type { BrightnessPower } from '../../../shared/screen-brightness.ts';

let current: ThermalState = 'nominal';
const listeners = new Set<() => void>();

/** The shell's heat reading; a `power` event without one means nominal. Only a shell ever calls this. */
export function setThermalState(next: ThermalState | undefined): void {
  const value = next ?? 'nominal';
  if (value === current) return;
  current = value;
  for (const listener of listeners) listener();
}

export const getThermalState = (): ThermalState => current;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useThermalState(): ThermalState {
  return useSyncExternalStore(subscribe, getThermalState, () => 'nominal');
}

/** The shell's battery reading: absent fields are unknown, not 0 (`power` event). */
// Heat and battery share one listener set: both feed the one `usePower` snapshot, so a split would not save renders.
let battery: Pick<BrightnessPower, 'pct' | 'charging'> = {};
const NO_POWER: BrightnessPower = {};
let snapshot: BrightnessPower = NO_POWER;

/** Only a shell calls this, with each `power` event; a reading the page already holds changes nothing. */
export function setBattery(next: {
  pct?: number | undefined;
  charging?: boolean | undefined;
}): void {
  if (next.pct === battery.pct && next.charging === battery.charging) return;
  battery = {
    ...(next.pct === undefined ? {} : { pct: next.pct }),
    ...(next.charging === undefined ? {} : { charging: next.charging }),
  };
  for (const listener of listeners) listener();
}

/** A new connection starts with no reading: a stale low battery must not hold the cap. */
export function resetPower(): void {
  setThermalState(undefined);
  setBattery({});
}

const getPower = (): BrightnessPower => {
  if (
    snapshot.pct !== battery.pct ||
    snapshot.charging !== battery.charging ||
    snapshot.thermalState !== current
  )
    snapshot = { ...battery, thermalState: current };
  return snapshot;
};

/** The current reading, for code outside React and for tests. */
export const getPowerSnapshot = getPower;

/** What the brightness cap reads (G15): heat and battery, from the shell's `power` event. */
export function usePower(): BrightnessPower {
  return useSyncExternalStore(subscribe, getPower, () => NO_POWER);
}
