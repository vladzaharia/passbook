import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { LiveCodeMark } from '../../ui/live-code-mark.tsx';
import { MediaTiles } from './media-tiles.tsx';
import { PassFan } from './pass-fan.tsx';
import {
  ACCEPTED_CAP,
  type AcceptedPass,
  CARD_WIDTH,
  type ModuleSize,
  type ScreenMedia,
} from './types.ts';
import './accepted.css';
import './accepted-inline.css';

export interface AcceptedHereProps {
  /** Forms the door takes, in display order. Empty hides the module. */
  media: ScreenMedia[];
  /** Pass types, in the door's order. Opaque keys plus render data; never ids or holder data. */
  passes: AcceptedPass[];
  /** Templates the server left out past its own cap. */
  more: number;
  size?: ModuleSize;
  /** Card width in px; the full PassCard render shows only when the card is at least 120 px tall. */
  cardWidth?: number;
  /** 'tile' (default) shows boxed tiles; 'inline' is flat, small information text. */
  look?: 'tile' | 'inline';
  /** The door accepts LiveCode: a plain mark beside the title. */
  liveCodeMark?: boolean;
  className?: string;
}

const more = (n: number) => CUSTOMER_COPY.acceptedMore.replace('{n}', String(n));

/**
 * M1. Leads with the forms a person can bring (illustrated tiles), then the pass types as mini cards
 * (a one-line list of names on S). Never text chips; empty media renders nothing.
 */
export function AcceptedHere({
  media,
  passes,
  more: extra,
  size = 'M',
  cardWidth,
  look = 'tile',
  liveCodeMark = false,
  className,
}: AcceptedHereProps) {
  if (media.length === 0) return null;
  const shown = passes.slice(0, ACCEPTED_CAP[size]);
  const rest = Math.max(0, passes.length - shown.length) + Math.max(0, extra);
  const names = shown.map((p) => p.name).join(', ');
  return (
    <section
      className={[
        'sm-mod sm-acc',
        `sm-acc-${size}`,
        look === 'inline' ? 'sm-acc-inline' : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label={CUSTOMER_COPY.acceptedHere}
    >
      <b className="sm-title">
        {liveCodeMark ? (
          <LiveCodeMark size={20} tone="mono" state="open" decorative className="sm-title-mark" />
        ) : null}
        {CUSTOMER_COPY.acceptedHere}
      </b>
      <MediaTiles media={media} />
      {shown.length === 0 ? null : size === 'S' ? (
        <p className="sm-names">{rest > 0 ? `${names} ${more(rest)}` : names}</p>
      ) : (
        <>
          <div role="img" aria-label={rest > 0 ? `${names}, ${more(rest)}` : names}>
            <PassFan
              shown={shown}
              passes={passes}
              rest={rest}
              cardWidth={cardWidth ?? CARD_WIDTH[size]}
            />
          </div>
          <p className="sm-names" aria-hidden="true">
            {names}
          </p>
        </>
      )}
    </section>
  );
}
