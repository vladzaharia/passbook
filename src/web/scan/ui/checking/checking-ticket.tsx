import { Camera, Keyboard, Nfc, ScanLine } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type { SCAN_CHECKING_COPY } from '../../../../shared/copy/scan-checking.ts';
import { CHECKING_LABEL_MS } from './checking-timing.ts';
import { useCheckingLabel, usePrefersReducedMotion } from './use-checking-label.ts';
import './checking-tokens.css';
import './checking-ticket.css';

export type CheckingGlyph = 'camera' | 'tag' | 'reader' | 'typed' | 'pass';

export type CheckingSurface = keyof typeof SCAN_CHECKING_COPY.offline;

/** The moment a check started: stamped when `active` turns true, null while inactive. */
export function useCheckingSince(active: boolean, now: () => number = Date.now): number | null {
  const [since, setSince] = useState<number | null>(() => (active ? now() : null));
  useEffect(() => {
    if (!active) setSince(null);
    else setSince((s) => s ?? now());
  }, [active, now]);
  return active ? (since ?? now()) : null;
}

function PassLines() {
  return (
    <svg viewBox="0 0 24 24" className="chk-pass" aria-hidden>
      <path d="M5 8h14M5 12h14M5 16h8" />
    </svg>
  );
}

function Glyph({ glyph }: { glyph: CheckingGlyph }) {
  switch (glyph) {
    case 'camera':
      return <Camera aria-hidden className="chk-ic" data-glyph="camera" />;
    case 'tag':
      return <Nfc aria-hidden className="chk-ic" data-glyph="tag" />;
    case 'reader':
      return <ScanLine aria-hidden className="chk-ic" data-glyph="reader" />;
    case 'typed':
      return <Keyboard aria-hidden className="chk-ic" data-glyph="typed" />;
    case 'pass':
      return <PassLines />;
  }
}

/**
 * The shared "Checking pass" indicator: a ticket outline with a neutral sweep, held in the slot where the
 * verdict will appear. Nothing shows for 120 ms; the label follows at 300 ms, "Still checking…" at 1.5 s and
 * the offline ticket at 5 s. Staff surfaces pass the input as `glyph`; customer-facing ones pass `pass`.
 * Size comes from `--chk-m` x `--chk-k` on an ancestor. The verdict takes over through `CheckingHandoff`;
 * unmounting stops the timer. The offline words come from `surface`. No sound or haptics, ever.
 */
export function CheckingTicket({
  since,
  glyph,
  offline = false,
  surface = 'scanner',
  stack = false,
  bare = false,
  labelDelay = CHECKING_LABEL_MS,
  now = Date.now,
}: {
  since: number;
  glyph: CheckingGlyph;
  offline?: boolean;
  surface?: CheckingSurface;
  /** Label under the ticket instead of beside it. */
  stack?: boolean;
  /** The mark alone, for surfaces that keep their own words beside it. */
  bare?: boolean;
  labelDelay?: number;
  now?: () => number;
}) {
  const reduced = usePrefersReducedMotion();
  const { phase, label, labelShown } = useCheckingLabel(since, offline, surface, labelDelay, now);
  const id = useId();
  return (
    <div
      className="chk"
      role="status"
      aria-live="polite"
      data-phase={phase}
      data-glyph={glyph}
      data-stack={stack || undefined}
      data-reduced={reduced || undefined}
    >
      <span className="chk-mark" aria-hidden>
        <svg viewBox="0 0 56 36" className="chk-tk" role="presentation" aria-hidden="true">
          <defs>
            <clipPath id={`${id}-c`}>
              <path d={TICKET} />
            </clipPath>
            <linearGradient id={`${id}-g`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="currentColor" stopOpacity="0" />
              <stop offset="0.5" stopColor="currentColor" stopOpacity="0.32" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path className="chk-fill" d={TICKET} />
          <g clipPath={`url(#${id}-c)`}>
            <rect className="chk-band" x="0" y="0" width="26" height="36" fill={`url(#${id}-g)`} />
          </g>
          <path className="chk-line" d={TICKET} />
        </svg>
        <span className="chk-glyph">
          {phase === 'offline' ? (
            <span className="chk-dots">
              <i />
              <i />
              <i />
            </span>
          ) : (
            <Glyph glyph={glyph} />
          )}
        </span>
      </span>
      {labelShown && !bare ? <span className="chk-label">{label}</span> : null}
    </div>
  );
}

/** A 56 x 36 ticket with a semicircular notch on each side. */
const TICKET =
  'M6 1.5H50A4.5 4.5 0 0 0 54.5 6V13A5 5 0 0 0 54.5 23V30A4.5 4.5 0 0 0 50 34.5H6A4.5 4.5 0 0 0 1.5 30V23A5 5 0 0 0 1.5 13V6A4.5 4.5 0 0 0 6 1.5Z';
