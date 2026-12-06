import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { CueArrow, WayArt } from './howto-art.tsx';
import type { ReaderEdge, ScreenWay } from './types.ts';
import './howto.css';
import './howto-motion.css';

export interface HowToScanProps {
  /** In rank order. Empty renders nothing. */
  ways: ScreenWay[];
  simple?: boolean;
  /** Side of the screen the reader sits on. The arrow is part of the drawing and points to it. */
  edge?: ReaderEdge;
  className?: string;
}

type WayKey = 'tap' | 'camera' | 'reader' | 'staff';
const KEY: Record<ScreenWay, WayKey> = {
  nfc: 'tap',
  camera: 'camera',
  reader: 'reader',
  typed: 'staff',
};
const LINE: Record<WayKey, string> = {
  tap: CUSTOMER_COPY.wayTap,
  camera: CUSTOMER_COPY.wayCamera,
  reader: CUSTOMER_COPY.wayReader,
  staff: CUSTOMER_COPY.wayStaff,
};

/** M2. One item per way; NFC is one "Tap" whatever the tier. Empty input renders nothing. */
export function HowToScan({ ways, simple, edge, className }: HowToScanProps) {
  const items = [...new Set(ways.map((w) => KEY[w]))].map(
    (k) => ways.find((w) => KEY[w] === k) as ScreenWay,
  );
  if (items.length === 0) return null;
  return (
    <section
      className={[
        'sm-mod sm-how',
        simple ? 'sm-simple' : '',
        edge ? `sm-edge-${edge}` : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label={CUSTOMER_COPY.howToScan}
    >
      {items.map((w) => (
        <div key={w} className="sm-way" data-way={w}>
          <span className="sm-cue">
            <WayArt way={w} simple={simple} />
            {edge ? <CueArrow /> : null}
          </span>
          <b>{LINE[KEY[w]]}</b>
        </div>
      ))}
    </section>
  );
}
