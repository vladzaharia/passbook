import type { z } from 'zod';
import type { KioskHeartbeatSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { heartbeatScreen } from './reduce.ts';
import type { KioskState } from './types.ts';

export type KioskHeartbeat = z.input<typeof KioskHeartbeatSchema>;
export type KioskCameraState = KioskHeartbeat['camera'];

interface BatteryManager {
  level: number;
  charging: boolean;
}

/** Battery Status API (Chromium); an iPad has none, so the field is left out. */
export async function readBattery(
  nav: { getBattery?: () => Promise<BatteryManager> } = navigator as {
    getBattery?: () => Promise<BatteryManager>;
  },
): Promise<KioskHeartbeat['battery']> {
  if (!nav.getBattery) return undefined;
  try {
    const b = await nav.getBattery();
    return { pct: Math.round(b.level * 100), charging: b.charging };
  } catch {
    // The API exists but refused (permissions policy): the heartbeat just omits it.
    return undefined;
  }
}

/** The screen, battery and camera only. Nothing a guest typed, said or was shown ever goes in. */
export function heartbeatBody(
  state: KioskState,
  camera: KioskCameraState,
  battery: KioskHeartbeat['battery'],
): KioskHeartbeat {
  return { screen: heartbeatScreen(state), camera, ...(battery ? { battery } : {}) };
}
