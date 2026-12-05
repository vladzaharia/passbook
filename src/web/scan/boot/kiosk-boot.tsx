import type { ScanDeviceType } from '../../../shared/contracts/scan-device-type.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { KioskStage } from '../kiosk/screens/kiosk-stage.tsx';
import { useKiosk } from '../kiosk/use-kiosk.ts';
import { scanBrandLogoUrl, scanBrandStyle } from '../platform/scan-branding.tsx';

/** Mounts the kiosk core for a paired kiosk and paints its stage. */
export function KioskBoot({
  scannerId,
  session,
  brand: typeBrand,
  api,
  onExit,
}: {
  scannerId: string;
  /** The pair answer's session, or the brand the type route gave a reloaded kiosk (none: the stage shows PassBook's). */
  session: ScanSession | null;
  brand?: ScanDeviceType['brand'];
  api: ScanApi;
  onExit: () => void;
}) {
  const branding = session?.branding ?? typeBrand ?? null;
  const kiosk = useKiosk(api, scannerId, onExit);
  if (!kiosk) return <div data-testid="kiosk-root" data-screen="loading" />;
  return (
    <KioskStage
      state={kiosk.state}
      controller={kiosk.controller}
      brand={{
        name: session?.scanner?.orgName || typeBrand?.name || 'PassBook',
        logoUrl: scanBrandLogoUrl(branding, session ?? undefined),
      }}
      accent={scanBrandStyle(branding)}
    />
  );
}
