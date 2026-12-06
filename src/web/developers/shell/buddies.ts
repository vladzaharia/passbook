const REDUCED = '(prefers-reduced-motion: reduce)';

/**
 * The prerendered pages draw their Buddies at build time, with no React to give them Inflate
 * (ui/use-buddy-inflate.ts). This plays it on each one from the lazy motion chunk; with no chunk
 * or with reduced motion the CSS entrance runs as drawn. It must not import lib/motion.ts: that
 * pulls React into the portal's entry.
 */
export function initBuddies(): void {
  const svgs = [
    ...document.querySelectorAll<SVGSVGElement>('svg[data-art="wallet"]:not([data-still])'),
  ];
  if (svgs.length === 0 || matchMedia(REDUCED).matches) return;
  for (const svg of svgs) svg.setAttribute('data-inflate', 'pending');
  const settle = () => {
    for (const svg of svgs) svg.setAttribute('data-inflate', 'done');
  };
  void import('../../lib/brand-motion/brand-motion.ts').then((m) => {
    matchMedia(REDUCED).addEventListener('change', (e) => {
      if (!e.matches) return;
      for (const svg of svgs) {
        m.stopBrandMotion(svg);
        svg.removeAttribute('data-inflate');
      }
    });
    for (const svg of svgs)
      void m
        .playBuddy(svg, 'in', () => svg.setAttribute('data-inflate', 'run'))
        .then(() => svg.setAttribute('data-inflate', 'done'));
  }, settle);
}
