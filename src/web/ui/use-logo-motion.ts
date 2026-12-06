import { useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from '@/web/lib/motion.ts';
import { loadBrandMotion, loadedBrandMotion } from './use-brand-motion.ts';

/**
 * The logo's hello (Clasp, a hold, the wink) from the lazy brand motion chunk. Put `ref` on the
 * mark's svg. The rest pose is the first paint and the fallback: reduced motion never loads the
 * chunk, and a chunk that fails to load leaves the mark as it is. No particles, ever.
 */
export function useLogoHello(play: boolean) {
  const ref = useRef<SVGSVGElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: plays once per mount
  useLayoutEffect(() => {
    const svg = ref.current;
    if (!play || !svg || prefersReducedMotion()) return;
    let live = true;
    let m = loadedBrandMotion();
    svg.setAttribute('data-logo-motion', '');
    const end = () => svg.removeAttribute('data-logo-motion');
    const go = (c: NonNullable<typeof m>) => (live ? c.playLogo(svg, 'in').then(end, end) : end());
    if (m) void go(m);
    else
      void loadBrandMotion().then((c) => {
        m = c;
        return c ? go(c) : end();
      });
    return () => {
      live = false;
      m?.stopBrandMotion(svg);
      end();
    };
  }, []);
  return ref;
}
