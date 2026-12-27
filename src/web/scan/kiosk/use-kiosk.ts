import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ScanApi } from '../api/scan-api.ts';
import { scanId } from '../platform/id.ts';
import { logNativeCode } from '../platform/native-shell-log.ts';
import { systemClock as clock } from '../platform/system-clock.ts';
import { createKioskApi } from './api.ts';
import { createKioskController, type KioskController } from './controller.ts';
import { readBattery } from './heartbeat.ts';
import { managerDesk } from './manager-desk.ts';
import { createKioskStores } from './offline-store.ts';
import { managerReaderAvailable } from './screens/use-manager-reader.ts';

/** Starts the kiosk's headless core for one paired device and follows its state. Null until built. */
export function useKiosk(
  api: ScanApi,
  scannerId: string,
  onExit: () => void,
): { controller: KioskController; state: ReturnType<KioskController['getState']> } | null {
  const [controller, setController] = useState<KioskController | null>(null);
  useEffect(() => {
    const c = createKioskController({
      api: createKioskApi(api),
      // The controller requires a Test refusal from this visit and a configured, available reader.
      manager: managerDesk(api, scanId, () => clock.now(), true),
      managerReaderReady: managerReaderAvailable,
      clock,
      scannerId,
      offlineStores: createKioskStores(undefined, logNativeCode),
      report: (code) => logNativeCode(code),
      battery: readBattery,
      onExit,
    });
    setController(c);
    void c.start();
    const hide = () => {
      if (document.visibilityState === 'hidden') c.hide();
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      c.stop();
    };
  }, [api, scannerId, onExit]);
  const state = useSyncExternalStore(
    (l) => controller?.subscribe(l) ?? (() => undefined),
    () => controller?.getState() ?? null,
  );
  return controller && state ? { controller, state } : null;
}
