import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { QrTile } from '../../ui/qr-tile.tsx';
import { setupUrl } from './derive.ts';

/** A desktop's way on: the setup route as a QR, never the code or a fragment. */
export function PhoneQr({ badgeId }: { badgeId: string }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <QrTile
        value={setupUrl(window.location.origin, badgeId)}
        label={BADGE_SETUP_COPY.openOnPhone}
      />
      <p className="text-sm text-fg-muted">{BADGE_SETUP_COPY.openOnPhone}</p>
    </div>
  );
}
