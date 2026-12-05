import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { KioskStage } from '../kiosk/screens/kiosk-stage.tsx';
import { useKiosk } from '../kiosk/use-kiosk.ts';
import { scanBrandLogoUrl, scanBrandStyle } from '../platform/scan-branding.tsx';

/** Mounts the kiosk core for a paired kiosk and paints its stage. */
export function KioskBoot({
  scannerId,
  session,
  api,
  onExit,
}: {
  scannerId: string;
  /** Null for a kiosk that booted from the type route: no brand, the stage shows PassBook's. */
  session: ScanSession | null;
  api: ScanApi;
  onExit: () => void;
}) {
  const kiosk = useKiosk(api, scannerId, onExit);
  if (!kiosk) return <div data-testid="kiosk-root" data-screen="loading" />;
  return (
    <KioskStage
      state={kiosk.state}
      controller={kiosk.controller}
      brand={{
        name: session?.scanner?.orgName || 'PassBook',
        logoUrl: session ? scanBrandLogoUrl(session.branding ?? null, session) : null,
      }}
      accent={scanBrandStyle(session?.branding ?? null)}
    />
  );
}
