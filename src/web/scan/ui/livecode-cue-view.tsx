import { useEffect, useState } from 'react';
import type { LiveCodeCueStatus } from '../../../shared/copy/scan-livecode-cue.ts';
import { CueMark } from '../result/livecode-cue-mark.tsx';
import { cueWords } from '../result/livecode-cue-status.ts';
import '../result/livecode-cue.css';
import './livecode-cue-view.css';

const reduced = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The LiveCode pill, shared by the scanner and the Marquee: the round mark enters, then unfolds
 * leftward to the wordmark and status once the mark's own animation is over, and stays open. Not
 * interactive; a polite status line reads the words once, after the unfold. `expanded` shows the open
 * end state at once (reduced motion does the same). It never delays a verdict.
 */
export function LiveCodeCueView({
  status,
  admit,
  expanded = false,
}: {
  status: LiveCodeCueStatus;
  admit: boolean;
  expanded?: boolean;
}) {
  const [open, setOpen] = useState(() => expanded || reduced());
  const [btn, setBtn] = useState<HTMLDivElement | null>(null);
  // A native listener: React's onAnimationEnd is not wired where AnimationEvent is missing (jsdom).
  useEffect(() => {
    if (!btn) return;
    const done = (e: Event) => {
      if ((e as AnimationEvent).animationName === 'lcr-unfold') setOpen(true);
    };
    btn.addEventListener('animationend', done);
    return () => btn.removeEventListener('animationend', done);
  }, [btn]);
  const { word, text } = cueWords(status);
  return (
    <>
      <div
        ref={setBtn}
        className="lcr"
        data-testid="scan-livecode-cue"
        data-lc={status}
        data-expanded={open ? 'true' : undefined}
        aria-hidden
      >
        <span className="lcr-mark">
          <CueMark status={status} admit={admit && status === 'verified'} />
        </span>
        <span className="lcr-text">
          <span className="lcr-words">
            {word ? <b>{word}</b> : null} <span className="lcr-status">{text}</span>
          </span>
        </span>
      </div>
      {/* Set once, when the pill unfolds: after the verdict's own announcement, never before it. */}
      <span role="status" aria-live="polite" className="scan-sr" data-testid="scan-livecode-status">
        {open ? [word, text].filter(Boolean).join(' ') : ''}
      </span>
    </>
  );
}
