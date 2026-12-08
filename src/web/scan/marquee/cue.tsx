import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { NfcWave } from '../screen-modules/nfc-wave.tsx';
import { type ReaderEdge, type Way, waysOf } from './idle.ts';

const WORDS: Record<Way, string> = { scan: CUSTOMER_COPY.cueScan, tap: CUSTOMER_COPY.cueTap };

/** A phone-sized frame with corner brackets: hold the code inside it. */
function ScanMark() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path d="M8 18V10a2 2 0 0 1 2-2h8M30 8h8a2 2 0 0 1 2 2v8M40 30v8a2 2 0 0 1-2 2h-8M18 40h-8a2 2 0 0 1-2-2v-8" />
      <path d="M16 24h16" />
    </svg>
  );
}

/** The contactless symbol: arcs opening toward the reader. */
function TapMark() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <NfcWave />
    </svg>
  );
}

function Chevron() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M5 9l7 7 7-7" />
    </svg>
  );
}

/**
 * The reader cue: one element. The how-to illustrations sit on the interior side and the arrow
 * points from them to the edge that faces the reader. It is a picture and a line of words, so it is
 * announced once as the idle headline's neighbour and never moves focus.
 */
export function Cue({ edge, nfc, bare }: { edge: ReaderEdge; nfc: boolean; bare?: boolean }) {
  if (edge === 'none') return null;
  const ways = waysOf(nfc);
  return (
    <div className="cue" data-edge={edge} data-testid="mq-cue" data-ways={ways.join(' ')}>
      {bare ? null : (
        <ul className="cue-ways">
          {ways.map((way) => (
            <li key={way} className="cue-way" data-way={way}>
              {way === 'scan' ? <ScanMark /> : <TapMark />}
              <span>{WORDS[way]}</span>
            </li>
          ))}
        </ul>
      )}
      <span className="cue-ar">
        <Chevron />
      </span>
    </div>
  );
}
