import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { LOGO_IN_MS } from '../../lib/brand-timing.ts';
import { cn } from '../../lib/cn.ts';
import { prefersReducedMotion } from '../../lib/motion.ts';
import { useLogoHello } from '../use-logo-motion.ts';
import { BrandMark } from './brand-mark.tsx';
import './wordmark.css';

/** Where the word and bar motion waits for the mark: the logo's Clasp, hold and wink end here (lib/brand-timing.ts). */
export const LOGO_MS = LOGO_IN_MS;
/** The old word going back into the bar (wl-lk-back); a cross-fade is two halves of 75. */
export const OUT_MS = 240;
export const FADE_MS = 75;
/** The new word coming out (wl-lk-flow on a switch). */
export const IN_MS = 431;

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
  const markRef = useLogoHello(hello);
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
          '--wl-lk-out': reduced ? `${outMs}ms` : undefined,
          minWidth: pin,
        } as React.CSSProperties
      }
    >
      <BrandMark ref={markRef} hello={hello} className={'text-accent-fg'} />
      <span className={cn('wl-lk-name', nameClassName)}>PassBook</span>
      {/* The space keeps the visible text inside the link's accessible name ("PassBook Console"). */}{' '}
      <span aria-hidden className="wl-lk-bar" />
      <span aria-hidden className="wl-lk-word">
        <span>{word}</span>
      </span>
    </span>
  );
}
