import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useCueSlot } from './cue-slot.tsx';
import { CueMark } from './livecode-cue-mark.tsx';
import { type CueOutcome, cueStatus, cueWords } from './livecode-cue-status.ts';
import './livecode-cue.css';

const reduced = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The LiveCode cue: the round mark enters with the sheet, then unfolds leftward to the wordmark and
 * status once the mark's own animation is over (200 ms ease-out; the verified mark runs first). It
 * stays open: the next scan or a sheet retract unmounts it. A tap toggles it and wins from then on.
 * It reads `liveCode` and the reason only, and the verdict never waits for it.
 */
export function LiveCodeCue({ outcome, admit }: { outcome: CueOutcome; admit: boolean }) {
  const slot = useCueSlot();
  const status = cueStatus(outcome);
  // Reduced motion shows the open end state at once; otherwise the unfold's animationend opens it.
  const [auto, setAuto] = useState(reduced);
  const [manual, setManual] = useState<boolean | null>(null);
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null);
  // A native listener: React's onAnimationEnd is not wired where AnimationEvent is missing (jsdom).
  useEffect(() => {
    if (!btn) return;
    const done = (e: Event) => {
      if ((e as AnimationEvent).animationName === 'lcr-unfold') setAuto(true);
    };
    btn.addEventListener('animationend', done);
    return () => btn.removeEventListener('animationend', done);
  }, [btn]);
  if (!status) return null;
  const open = manual ?? auto;
  const { word, text } = cueWords(status);
  const node = (
    <button
      ref={setBtn}
      type="button"
      className="lcr"
      data-testid="scan-livecode-cue"
      data-lc={status}
      data-expanded={manual === null && !auto ? undefined : String(open)}
      aria-expanded={open}
      onClick={() => setManual(!open)}
    >
      <span className="lcr-mark">
        <CueMark status={status} admit={admit && status === 'verified'} />
      </span>
      <span className="lcr-text">
        <span className="lcr-words">
          {word ? <b>{word}</b> : null} <span className="lcr-status">{text}</span>
        </span>
      </span>
    </button>
  );
  if (!slot) return node;
  return slot.el ? createPortal(node, slot.el) : null;
}
