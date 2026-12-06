import { useLayoutEffect, useRef } from 'react';
import { HELLO_DEADLINE_MS } from '@/web/lib/brand-timing.ts';
import { prefersReducedMotion, watchReducedMotion } from '@/web/lib/motion.ts';
import { loadBrandMotion } from './use-brand-motion.ts';

/**
 * The logo's hello (Clasp, a hold, the wink) from the lazy brand motion chunk. Put `ref` on the
 * mark's svg; the word is its next sibling. The mark and word wait hidden (space kept) until the
 * chunk is ready, then play from empty. A chunk later than HELLO_DEADLINE_MS, or one that fails,
 * shows the rest pose at once and skips the hello this load. Reduced motion and no hello show the
 * rest pose. `onSettled` fires once the mark is at rest, played or not. No particles, ever.
 */
export function useLogoHello(play: boolean, onSettled?: () => void) {
  const ref = useRef<SVGSVGElement>(null);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  // biome-ignore lint/correctness/useExhaustiveDependencies: plays once per mount
  useLayoutEffect(() => {
    const svg = ref.current;
    if (!play || !svg) return;
    let live = true;
    let done = false;
    let started = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let m: Awaited<ReturnType<typeof loadBrandMotion>> = null;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      svg.removeAttribute('data-logo-motion');
      settled.current?.();
    };
    const unwatch = watchReducedMotion(() => {
      m?.stopBrandMotion(svg);
      finish();
    });
    if (prefersReducedMotion()) {
      finish();
      return unwatch;
    }
    svg.setAttribute('data-logo-motion', 'wait');
    timer = setTimeout(finish, HELLO_DEADLINE_MS);
    void loadBrandMotion().then((c) => {
      m = c;
      if (!live || done || !c) return c ? undefined : finish();
      started = true;
      clearTimeout(timer);
      c.playLogo(svg, 'in', {
        word: svg.nextElementSibling,
        onStart: () => svg.setAttribute('data-logo-motion', ''),
      }).then(finish, finish);
    });
    return () => {
      live = false;
      unwatch();
      if (started) m?.stopBrandMotion(svg);
      done = true;
      clearTimeout(timer);
      svg.removeAttribute('data-logo-motion');
    };
  }, []);
  return ref;
}
