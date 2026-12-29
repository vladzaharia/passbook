import { ScanApiError } from '../api/scan-api.ts';
import type { ClockPort } from '../machine/ports.ts';
import type { KioskApi } from './api.ts';
import type { KioskCameraState, KioskHeartbeat } from './heartbeat.ts';
import type { KioskManagerPort } from './manager-port.ts';
import type { KioskOfflineStores } from './offline-store.ts';

export interface KioskDeps {
  api: KioskApi;
  manager?: KioskManagerPort;
  managerReaderReady?: () => boolean;
  clock: ClockPort;
  scannerId: string;
  /** Where the offline queue and list are kept; memory when absent. */
  offlineStores?: KioskOfflineStores;
  newId?: () => string;
  camera?: () => KioskCameraState;
  battery?: () => Promise<KioskHeartbeat['battery']>;
  /** A call with no screen to tell failed. Classified by `code`; carries no guest data. */
  report?: (code: string, error: unknown) => void;
  /** The kiosk left kiosk mode: the owner of the app unpairs or reloads. */
  onExit?: () => void;
}

/** Only a dead connection means offline; a 4xx or 5xx answer proves the network is up. */
export const unreachable = (error: unknown): boolean =>
  !(error instanceof ScanApiError) || error.status === 0;
