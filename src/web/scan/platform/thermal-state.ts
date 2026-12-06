import { useSyncExternalStore } from 'react';
import type { ThermalState } from '../../../shared/contracts/native-device-mode.ts';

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
