import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { cn } from '../../lib/cn.ts';
import { prefersReducedMotion } from '../../lib/motion.ts';
import { useLogoHello } from '../use-logo-motion.ts';
import { BrandMark } from './brand-mark.tsx';
import './wordmark.css';

/** The old word going back into the bar (wl-lk-back); a cross-fade is two halves of 75. */
export const OUT_MS = 240;
export const FADE_MS = 75;
/** The new word coming out (wl-lk-flow on a switch). */
export const IN_MS = 431;
/** To the bare wordmark: the word goes back (OUT_MS), then the bar retracts. From it: the bar grows, the word follows at 129. */
export const TO_BARE_MS = 360;
export const FROM_BARE_MS = 591;
/** Under reduced motion both are one cross-fade. */
export const BARE_FADE_MS = 150;

const QUERY = '(prefers-reduced-motion: reduce)';
const subscribeReduced = (notify: () => void) => {
  if (typeof matchMedia !== 'function') return () => {};
  const mq = matchMedia(QUERY);
  mq.addEventListener?.('change', notify);
  return () => mq.removeEventListener?.('change', notify);
};
const readReduced = () => prefersReducedMotion();
function useReduced() {
  return useSyncExternalStore(subscribeReduced, readReduced, () => false);
}

type Motion = 'hold' | 'hello' | 'arrive' | 'out' | 'in' | 'tobare' | 'frombare' | undefined;
let arrived = false;

/**
 * Mark, "PassBook", foil bar, surface word. A changed `surface` sends the old word back into the bar and the new one out.
 * No `surface` is the bare wordmark; going to or from it is the bar and word leaving or arriving.
 * `mono`: one colour (currentColor), a solid bar. `stack`: the mark above the name, bar and word on a third line.
 */
export function SurfaceLockup({
  surface,
  hello,
  nameClassName,
  mono = false,
  stack = false,
}: {
  surface?: string | undefined;
  hello: boolean;
  nameClassName?: string;
  mono?: boolean;
  stack?: boolean;
}) {
  const [motion, setMotion] = useState<Motion>(() => {
    if (surface === undefined) return undefined;
    if (hello) return prefersReducedMotion() ? 'hello' : 'hold';
    if (arrived) return undefined;
    return 'arrive';
  });
  const [word, setWord] = useState(surface);
  const [pin, setPin] = useState<number>();
  const root = useRef<HTMLSpanElement>(null);
  const motionNow = useRef(motion);
  motionNow.current = motion;
  // The bar and word wait while the mark plays, and start the moment it is at rest.
  const markRef = useLogoHello(hello, () => setMotion((m) => (m === 'hold' ? 'hello' : m)));
  const reduced = useReduced();
  const outMs = reduced ? FADE_MS : OUT_MS;
  const inMs = reduced ? FADE_MS : IN_MS;
  const toBareMs = reduced ? BARE_FADE_MS : TO_BARE_MS;
  const fromBareMs = reduced ? BARE_FADE_MS : FROM_BARE_MS;

  useEffect(() => {
    arrived = true;
  }, []);

  // A new surface: the old word goes back first, the width pinned so nothing re-centres.
  // Back to the word still shown, mid-way out: bring it back in.
  useEffect(() => {
    if (surface === word) {
      if (motionNow.current === 'out' || motionNow.current === 'tobare') setMotion('in');
      return;
    }
    if (word === undefined) {
      // From the bare wordmark: the bar and word arrive.
      setWord(surface);
      setMotion('frombare');
      return;
    }
    setPin((p) => p ?? root.current?.offsetWidth);
    if (surface === undefined) {
      setMotion('tobare');
      const t = setTimeout(() => {
        setWord(undefined);
        setMotion(undefined);
        setPin(undefined);
      }, toBareMs);
      return () => clearTimeout(t);
    }
    setMotion('out');
    const t = setTimeout(() => {
      setWord(surface);
      setMotion('in');
    }, outMs);
    return () => clearTimeout(t);
  }, [surface, word, outMs, toBareMs]);

  // The incoming word's motion has run its course: settle.
  useEffect(() => {
    if (motion !== 'in' && motion !== 'frombare') return;
    const t = setTimeout(
      () => {
        setMotion(undefined);
        setPin(undefined);
      },
      motion === 'in' ? inMs : fromBareMs,
    );
    return () => clearTimeout(t);
  }, [motion, inMs, fromBareMs]);

  const tag =
    word === undefined ? null : (
      <>
        <span aria-hidden className="wl-lk-bar" />
        <span aria-hidden className="wl-lk-word">
          <span>{word}</span>
        </span>
      </>
    );

  return (
    <span
      ref={root}
      className="wl-lk"
      data-motion={motion}
      data-mono={mono || undefined}
      data-stack={stack || undefined}
      style={
        {
          '--wl-lk-out': reduced ? `${outMs}ms` : undefined,
          '--wl-lk-bare': reduced ? `${BARE_FADE_MS}ms` : undefined,
          minWidth: pin,
        } as React.CSSProperties
      }
    >
      <BrandMark ref={markRef} hello={hello} className={mono ? undefined : 'text-accent-fg'} />
      <span className={cn('wl-lk-name', nameClassName)}>PassBook</span>
      {/* The space keeps the visible text inside the link's accessible name ("PassBook Console"). */}
      {tag && ' '}
      {stack && tag ? <span className="wl-lk-tag">{tag}</span> : tag}
    </span>
  );
}
