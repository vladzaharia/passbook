import type { ReactNode } from 'react';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import type { ScreenMedia } from './types.ts';

/** Generic art only: no Apple or Google marks. 48 grid. */
const ART: Record<ScreenMedia, ReactNode> = {
  wallet: (
    <>
      <rect x="15" y="4" width="18" height="40" rx="4" />
      <rect className="fl" x="19" y="10" width="10" height="22" rx="2" />
      <path d="M21 39h6" />
    </>
  ),
  tag: (
    <>
      <rect className="fl" x="4" y="14" width="26" height="19" rx="3.5" />
      <rect
        x="8"
        y="18"
        width="7"
        height="5"
        rx="1.5"
        fill="currentColor"
        stroke="none"
        opacity=".7"
      />
      <path d="M35 17c2.4 2.8 2.4 11.2 0 14M40 13c3.8 4.6 3.8 17.4 0 22" />
    </>
  ),
  print: (
    <>
      <path className="fl" d="M12 4h17l8 8v30a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
      <path d="M29 4v8h8" />
      <rect x="17" y="21" width="14" height="14" rx="1.5" />
      <path d="M21 25h2v2h-2zM25 29h2v2h-2z" fill="currentColor" stroke="none" />
    </>
  ),
  code: (
    <>
      <rect className="fl" x="6" y="12" width="36" height="24" rx="4" />
      <path d="M13 20h22M13 28h22M22 15l-2 18M29 15l-2 18" />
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
    <ul className="sm-tiles">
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
