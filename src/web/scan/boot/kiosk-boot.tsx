import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { useKiosk } from '../kiosk/use-kiosk.ts';

/** Mounts the kiosk core for a paired kiosk. The screens (K10) read `useKiosk`; this paints nothing. */
export function KioskBoot({
  session,
  api,
  onExit,
}: {
  session: ScanSession;
  api: ScanApi;
  onExit: () => void;
}) {
  const kiosk = useKiosk(api, session.scanner?.id ?? '', onExit);
  return <div data-testid="kiosk-root" data-screen={kiosk?.state.screen.s ?? 'loading'} />;
}
