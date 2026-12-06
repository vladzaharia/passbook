import { ScanQrCode } from 'lucide-react';
import { setReaderSheet } from './reader-store.ts';
import './hardware.css';

/** The monitor's way into the hardware sheet: it has no input bar, so a plain button stands in. */
export function HardwareOpen() {
  return (
    <button
      type="button"
      className="hw-open"
      aria-label="Hardware"
      aria-haspopup="dialog"
      data-testid="hardware-open"
      onClick={() => setReaderSheet(true)}
    >
      <ScanQrCode aria-hidden size={18} />
    </button>
  );
}
