import { type RefObject, useContext, useLayoutEffect } from 'react';
import { prefersReducedMotion, watchReducedMotion } from '@/web/lib/motion.ts';
import { BuddyMotionContext } from './art/buddy-motion-context.ts';

/**
 * Inflate for every Buddy mount (art/base.tsx puts it on the wallet art). Hidden from the first
 * paint, then the lazy chunk plays it; the CSS entrance is off while `data-inflate` is set
 * (art.css). Without a provider (the scanner, SSR, tests), or under reduced motion, the CSS
 * entrance runs as before. Turning reduced motion on mid-play stops it at the rest pose.
 */
export function useBuddyInflate(
  ref: RefObject<SVGSVGElement | null>,
  enabled: boolean,
  still: boolean,
) {
  const motion = useContext(BuddyMotionContext);
  // biome-ignore lint/correctness/useExhaustiveDependencies: plays once per mount
  useLayoutEffect(() => {
    const svg = ref.current;
    if (!enabled || !motion || !svg) return;
    let live = true;
    const unwatch = watchReducedMotion(() => {
      motion.stop(svg);
      svg.removeAttribute('data-inflate');
    });
    if (!still && !prefersReducedMotion()) {
      svg.setAttribute('data-inflate', 'pending');
      const end = () => live && svg.setAttribute('data-inflate', 'done');
      void motion
        .inflate(svg, () => live && svg.setAttribute('data-inflate', 'run'))
        .then(end, end);
    }
    return () => {
      live = false;
      unwatch();
      motion.stop(svg);
      svg.removeAttribute('data-inflate');
    };
  }, []);
}
