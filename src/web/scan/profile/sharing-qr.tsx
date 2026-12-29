import '../../pass-card/barcode-loader.ts';
import { QrTile } from '../../ui/qr-tile.tsx';
import './sharing-qr.css';

const LABELS = {
  desk: 'Open sharing review',
  visit: 'Confirm this visit',
  receipt: 'Open your account for a visit receipt',
};

export function SharingQr({ step, locator }: { step: keyof typeof LABELS; locator: string }) {
  return (
    <div className="sharing-qr" data-step={step}>
      <QrTile value={`${location.origin}/account#${step}=${locator}`} label={LABELS[step]} />
    </div>
  );
}
