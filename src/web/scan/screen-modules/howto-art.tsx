import type { ReactNode } from 'react';
import { NfcWave } from './nfc-wave.tsx';
import type { ScreenWay } from './types.ts';

type PhoneScreen = 'qr' | 'pass';

/** A phone floating on its own: rounded slab, inset screen, island, and a code or a pass on the glass (22x40). */
function Phone({ screen, x, y }: { screen: PhoneScreen; x: number; y: number }) {
  return (
    <g className="ph">
      <g transform={`translate(${x} ${y})`}>
        <g className="bob">
          <rect className="pf" x="0" y="0" width="22" height="40" rx="6" />
          <rect x="2" y="2" width="18" height="36" rx="4" strokeWidth="1" opacity="0.55" />
          <rect className="isl" x="8.5" y="4.4" width="5" height="1.8" rx="0.9" strokeWidth="0" />
          {screen === 'qr' ? (
            <g strokeWidth="1.2">
              <rect x="5.5" y="13" width="4" height="4" rx="0.6" />
              <rect x="12.5" y="13" width="4" height="4" rx="0.6" />
              <rect x="5.5" y="20" width="4" height="4" rx="0.6" />
              <path
                d="M13 20.5h.01M16.4 20.5h.01M13 23.8h.01M15 22.2h.01M16.4 24h.01"
                strokeWidth="1.6"
              />
              <path d="M6 31h10" />
            </g>
          ) : (
            <g strokeWidth="1.2">
              <rect x="5" y="12" width="12" height="16" rx="2" />
              <path d="M7.5 16h7M7.5 19.5h5" />
              <path d="M8 24.5h.01M11 24.5h.01M14 24.5h.01" strokeWidth="1.6" />
              <path d="M6 32h10" />
            </g>
          )}
        </g>
      </g>
    </g>
  );
}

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
      <Phone screen="qr" x={24} y={8} />
      <path className="br" d="M26 21v-4h4M42 21v-4h-4M26 35v4h4M42 35v4h-4" />
    </>
  ),
  nfc: (
    <>
      <rect x="56" y="12" width="22" height="32" rx="6" />
      <path className="tp" d="M67 28h.01" strokeWidth="5" />
      <circle className="rp" cx="67" cy="28" r="5" />
      <circle className="rp r2" cx="67" cy="28" r="5" />
      <Phone screen="pass" x={26} y={8} />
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
      <Phone screen="pass" x={10} y={8} />
    </>
  ),
};

/** Simplified: one glyph, 48 grid. NFC wave, the camera's four corners, a light line, a person. */
const SIMPLE: Record<ScreenWay, ReactNode> = {
  nfc: <NfcWave />,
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
