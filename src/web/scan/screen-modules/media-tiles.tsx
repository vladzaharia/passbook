import type { CSSProperties, ReactNode } from 'react';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import type { ScreenMedia } from './types.ts';

/** Generic filled art only: no Apple or Google marks. 48 grid. Fills come from tile CSS (.org, .page, .card). */
const ART: Record<ScreenMedia, ReactNode> = {
  wallet: (
    <>
      <rect className="ln" x="14" y="2.5" width="20" height="43" rx="4.5" />
      <rect className="org" x="17.5" y="7" width="13" height="30" rx="2" />
      <rect className="pg" x="21.5" y="16" width="5" height="5" rx="1" />
      <rect className="pg" x="23.5" y="22" width="3" height="3" rx=".6" />
      <path className="ln" d="M21 41.5h6" />
    </>
  ),
  tag: (
    <>
      <rect className="card" x="2" y="13" width="30" height="22" rx="4" />
      <rect className="chip" x="6" y="17" width="8" height="5.5" rx="1.6" />
      <path className="ln" d="M36 17c2.8 3.2 2.8 10.8 0 14M41 12.5c4.4 5.4 4.4 17.6 0 23" />
    </>
  ),
  print: (
    <>
      <path className="pg ln" d="M11 3h18l8 8v32a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
      <rect className="gr" x="15" y="22" width="7" height="7" rx="1" />
      <rect className="gr" x="24" y="22" width="7" height="7" rx="1" />
      <rect className="gr" x="15" y="31" width="7" height="7" rx="1" />
      <rect className="gr" x="26" y="33" width="4" height="4" rx=".8" />
    </>
  ),
  code: (
    <>
      <rect className="org" x="4" y="11" width="40" height="26" rx="5" />
      <path className="wh" d="M16 17l-2.4 14M24.5 17l-2.4 14M11.5 21.5h26M10.5 27h26" />
    </>
  ),
};

const LABEL: Record<ScreenMedia, string> = {
  wallet: CUSTOMER_COPY.mediaWallet,
  tag: CUSTOMER_COPY.mediaTag,
  print: CUSTOMER_COPY.mediaPrint,
  code: CUSTOMER_COPY.mediaCode,
};

/** The forms a person can bring: an illustration and a label each. Only forms the door takes are passed in. */
export function MediaTiles({ media }: { media: ScreenMedia[] }) {
  return (
    <ul className="sm-tiles" style={{ '--t': media.length } as CSSProperties}>
      {media.map((m) => (
        <li key={m} className="sm-tile" data-media={m}>
          <svg viewBox="0 0 48 48" aria-hidden="true">
            {ART[m]}
          </svg>
          <b>{LABEL[m]}</b>
        </li>
      ))}
    </ul>
  );
}
