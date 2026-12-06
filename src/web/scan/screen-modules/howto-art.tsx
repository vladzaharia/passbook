import type { ReactNode } from 'react';
import type { ScreenWay } from './types.ts';

/** Line art for a hand holding a phone; the moving part of the full drawings. */
const HAND = (
  <g className="hd">
    <path d="M17 31V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v24" />
    <path d="M22 8h4" />
    <path d="M13 31v7a7 7 0 0 0 7 7h8a7 7 0 0 0 7-7v-7" />
    <path d="M31 17h4a3 3 0 0 1 0 6h-4" />
    <path d="M17 22l-4 9" />
  </g>
);

const hand = (transform: string) => (
  <g className="ph">
    <g transform={transform} strokeWidth="3">
      <rect className="pf" x="17" y="4" width="14" height="27" rx="3" stroke="none" />
      {HAND}
    </g>
  </g>
);

const PERSON = (
  <g className="pn">
    <circle cx="12" cy="5.5" r="3" />
    <path d="M7 14v-1.5a5 5 0 0 1 10 0V14" />
  </g>
);

/** Full: a person acts out the way (84x56). The phone or code is the moving part; the base pose is the end pose. */
const FULL: Record<ScreenWay, ReactNode> = {
  camera: (
    <>
      <rect x="58" y="8" width="22" height="20" rx="5" />
      <circle cx="69" cy="18" r="4.5" />
      <circle className="lp" cx="69" cy="18" r="4.5" />
      <path d="M63 34v6M75 34v6M60 40h18" />
      {hand('translate(6 4)')}
      <path className="br" d="M20 11v-5h5M42 11v-5h-5M20 32v5h5M42 32v5h-5" />
    </>
  ),
  nfc: (
    <>
      <g transform="translate(24 4)" strokeWidth="3">
        <rect x="36" y="6" width="9" height="26" rx="2.5" />
        <path d="M40.5 27h.01" />
        <g className="wv">
          <path d="M28 14h4" />
          <path d="M28 22h4" />
        </g>
      </g>
      <circle className="rp" cx="60" cy="22" r="5" />
      <circle className="rp r2" cx="60" cy="22" r="5" />
      {hand('translate(14 4)')}
    </>
  ),
  reader: (
    <>
      <rect x="22" y="2" width="40" height="11" rx="5" />
      <path d="M36 13h12" />
      <path className="beam" d="M34 13l-10 19h36l-10-19z" />
      <g className="cd">
        <g transform="translate(22.8 22) scale(1.6)" strokeWidth="1.75">
          <rect className="pf" x="2" y="5" width="20" height="14" rx="2" />
          <rect x="5.5" y="8.5" width="5" height="5" />
          <path d="M14 9h5M14 12.5h5M14 16h3M5.5 16h5" />
        </g>
      </g>
      <path className="sl" d="M20 40h44" />
    </>
  ),
  typed: (
    <>
      <g className="sf">
        <g transform="translate(42 8) scale(1.75)" strokeWidth="1.6">
          {PERSON}
          <rect x="2" y="14" width="20" height="7" rx="1.5" />
        </g>
      </g>
      <path className="ok" d="M40 8l3 3 6-6" />
      {hand('translate(0 6) scale(.95)')}
    </>
  ),
};

/** Simplified: one glyph, 48 grid. NFC wave, the camera's four corners, a light line, a person. */
const SIMPLE: Record<ScreenWay, ReactNode> = {
  nfc: (
    <g transform="scale(2)" strokeWidth="1.5">
      <circle cx="9" cy="15" r="6" />
      <path d="M9 15h.01" />
      <g className="wv">
        <path d="M16.5 11a6 6 0 0 1 0 8" />
        <path d="M20 8a10 10 0 0 1 0 14" />
      </g>
    </g>
  ),
  camera: (
    <g className="cm">
      <path d="M7 18V9a2 2 0 0 1 2-2h9M30 7h9a2 2 0 0 1 2 2v9M41 30v9a2 2 0 0 1-2 2h-9M18 41H9a2 2 0 0 1-2-2v-9" />
    </g>
  ),
  reader: (
    <>
      <rect x="11" y="6" width="26" height="9" rx="3" />
      <path className="gw" d="M15 15L6 40h36l-9-25z" />
      <path className="sl" d="M7 40h34" />
    </>
  ),
  typed: (
    <g transform="translate(-7.2 3) scale(2.6)" strokeWidth="1.15">
      {PERSON}
    </g>
  ),
};

export function WayArt({ way, simple }: { way: ScreenWay; simple?: boolean }) {
  return simple ? (
    <svg className={`sm-hws sm-hws-${way}`} viewBox="0 0 48 48" aria-hidden="true">
      {SIMPLE[way]}
    </svg>
  ) : (
    <svg className={`sm-hw sm-hw-${way}`} viewBox="0 0 84 56" aria-hidden="true">
      {FULL[way]}
    </svg>
  );
}

/** The arrow of the reader cue, drawn pointing right; CSS rotates it toward the edge. */
export function CueArrow() {
  return (
    <svg className="sm-arrow" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 12h15M13 6l6 6-6 6" />
    </svg>
  );
}
