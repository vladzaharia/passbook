import { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn.ts';
import { BrandMark } from './brand-mark.tsx';
import './wordmark.css';

/** The mark's own entrance (brand-mark.css: pop, then the wink) ends here; the word starts after it. */
const LOGO_MS = 840;
/** The old word going back into the bar; a cross-fade is two halves of 75. */
const OUT_MS = 240;
const OUT_REDUCED_MS = 75;

const reduced = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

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

  useEffect(() => {
    arrived = true;
  }, []);

  // A new surface: the old word goes back first, the width pinned so nothing re-centres.
  useEffect(() => {
    if (surface === word) return;
    setPin(root.current?.offsetWidth);
    setMotion('out');
    const t = setTimeout(
      () => {
        setWord(surface);
        setMotion('in');
      },
      reduced() ? OUT_REDUCED_MS : OUT_MS,
    );
    return () => clearTimeout(t);
  }, [surface, word]);

  // The incoming word's motion has run its course: settle.
  useEffect(() => {
    if (motion !== 'in') return;
    const t = setTimeout(
      () => {
        setMotion(undefined);
        setPin(undefined);
      },
      reduced() ? OUT_REDUCED_MS : 431,
    );
    return () => clearTimeout(t);
  }, [motion]);

  return (
    <span
      ref={root}
      className="wl-lk"
      data-motion={motion}
      style={
        {
          '--wl-lk-wait': hello ? `${LOGO_MS}ms` : undefined,
          '--wl-lk-out': `${reduced() ? OUT_REDUCED_MS : OUT_MS}ms`,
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
