import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { cn } from '../../lib/cn.ts';
import { prefersReducedMotion } from '../../lib/motion.ts';
import { BrandMark } from './brand-mark.tsx';
import './wordmark.css';

/** Where the word and bar motion waits for the mark: brand-mark.css ends its pop (420 ms from 120) and wink (200 ms from 640) at 840. */
export const LOGO_MS = 840;
/** The old word going back into the bar (wl-lk-back); a cross-fade is two halves of 75. */
export const OUT_MS = 240;
export const FADE_MS = 75;
/** The new word coming out (wl-lk-flow on a switch). */
export const IN_MS = 431;
/** The first word, after the hello wait or on arrival (wl-lk-flow). */
export const ARRIVE_MS = 462;
/** The bar growing at hello (wl-lk-grow). */
export const GROW_MS = 240;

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

type Motion = 'hello' | 'arrive' | 'out' | 'in' | undefined;
let arrived = false;

/**
 * Mark, "PassBook", foil bar, surface word. A changed `surface` sends the old word back into the bar and the new one out.
 */
export function SurfaceLockup({
  surface,
  hello,
  nameClassName,
}: {
  surface: string;
  hello: boolean;
  nameClassName?: string;
}) {
  const [motion, setMotion] = useState<Motion>(() => {
    if (hello) return 'hello';
    if (arrived) return undefined;
    return 'arrive';
  });
  const [word, setWord] = useState(surface);
  const [pin, setPin] = useState<number>();
  const root = useRef<HTMLSpanElement>(null);
  const motionNow = useRef(motion);
  motionNow.current = motion;
  const reduced = useReduced();
  const outMs = reduced ? FADE_MS : OUT_MS;
  const inMs = reduced ? FADE_MS : IN_MS;

  useEffect(() => {
    arrived = true;
  }, []);

  // A new surface: the old word goes back first, the width pinned so nothing re-centres.
  // Back to the word still shown, mid-way out: bring it back in.
  useEffect(() => {
    if (surface === word) {
      if (motionNow.current === 'out') setMotion('in');
      return;
    }
    setPin((p) => p ?? root.current?.offsetWidth);
    setMotion('out');
    const t = setTimeout(() => {
      setWord(surface);
      setMotion('in');
    }, outMs);
    return () => clearTimeout(t);
  }, [surface, word, outMs]);

  // The incoming word's motion has run its course: settle.
  useEffect(() => {
    if (motion !== 'in') return;
    const t = setTimeout(() => {
      setMotion(undefined);
      setPin(undefined);
    }, inMs);
    return () => clearTimeout(t);
  }, [motion, inMs]);

  return (
    <span
      ref={root}
      className="wl-lk"
      data-motion={motion}
      style={
        {
          '--wl-lk-wait': hello ? `${LOGO_MS}ms` : undefined,
          '--wl-lk-out': `${outMs}ms`,
          '--wl-lk-in': `${inMs}ms`,
          '--wl-lk-arrive': `${ARRIVE_MS}ms`,
          '--wl-lk-grow-ms': `${GROW_MS}ms`,
          minWidth: pin,
        } as React.CSSProperties
      }
    >
      <BrandMark hello={hello} className={'text-accent-fg'} />
      <span className={cn('wl-lk-name', nameClassName)}>PassBook</span>
      <span aria-hidden className="wl-lk-bar" />
      <span aria-hidden className="wl-lk-word">
        <span>{word}</span>
      </span>
    </span>
  );
}
