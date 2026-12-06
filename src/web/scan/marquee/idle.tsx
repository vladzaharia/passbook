import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { Buddy } from '../../ui/art/index.ts';
import { CustomerBuddy } from '../live/customer-buddy.tsx';
import { Cue } from './cue.tsx';
import { type ReaderEdge, welcomeOf } from './idle.ts';

/**
 * Buddy asleep, behind one name. The sleep pose does not exist yet; MQ6 builds it and changes only
 * this constant. Until then the calm pose (tucked in, flat mood) stands in.
 */
export const SLEEP_POSE = { scene: 'tuck', mood: 'flat' } as const;

/** The idle body: the welcome, Buddy, and the reader cue on the edge that faces the reader. */
export function IdleBody({
  words,
  replay,
  edge,
  nfc,
}: {
  /** The session welcome, when it set one. */
  words?: string | undefined;
  replay: number;
  edge: ReaderEdge;
  nfc: boolean;
}) {
  return (
    <>
      <div className="bdy">
        <div className="tx">
          <h1 className="hl">{welcomeOf(nfc, words)}</h1>
        </div>
        <div aria-hidden="true" className="cstage-buddy">
          <CustomerBuddy className="cstage-buddy-art" status="ready" replay={replay} />
        </div>
      </div>
      <Cue edge={edge} nfc={nfc} />
    </>
  );
}

/** "Back soon": neutral, Buddy asleep, no data, no cue, and the screen does not dim. */
export function PausedBody({ replay }: { replay: number }) {
  return (
    <div className="bdy" data-testid="mq-paused">
      <div className="tx">
        <h1 className="hl">{CUSTOMER_COPY.backSoon}</h1>
      </div>
      <div aria-hidden="true" className="cstage-buddy">
        <Buddy
          className="cstage-buddy-art"
          scene={SLEEP_POSE.scene}
          mood={SLEEP_POSE.mood}
          size="xl-scan"
          replay={replay}
        />
      </div>
    </div>
  );
}
