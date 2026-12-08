import { useEffect, useState } from 'react';
import type { Layout } from './duo-division.ts';

const HORIZONTAL = '(horizontal-viewport-segments: 2)';
const VERTICAL = '(vertical-viewport-segments: 2)';
const PROBE = { position: 'fixed', visibility: 'hidden', 'pointer-events': 'none' };

/**
 * A PWA on a dual-screen Windows or Android device has no shell to report the hinge. The CSS
 * viewport segments name it; a hidden probe turns the `env()` values into the same rect the bridge sends.
 */
export function segmentLayout(): Layout | undefined {
  if (typeof window.matchMedia !== 'function' || !document.body) return undefined;
  const horizontal = window.matchMedia(HORIZONTAL).matches;
  if (!horizontal && !window.matchMedia(VERTICAL).matches) return undefined;
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  // Property writes, not cssText: tools/check-dom-sinks.ts.
  const place = horizontal
    ? {
        top: '0',
        height: '1px',
        left: 'env(viewport-segment-right 0 0, 0px)',
        width: 'calc(env(viewport-segment-left 1 0, 0px) - env(viewport-segment-right 0 0, 0px))',
      }
    : {
        left: '0',
        width: '1px',
        top: 'env(viewport-segment-bottom 0 0, 0px)',
        height: 'calc(env(viewport-segment-top 0 1, 0px) - env(viewport-segment-bottom 0 0, 0px))',
      };
  for (const [name, value] of Object.entries({ ...PROBE, ...place }))
    probe.style.setProperty(name, value);
  document.body.append(probe);
  const box = probe.getBoundingClientRect();
  probe.remove();
  const division = horizontal
    ? { x: box.left, y: 0, width: box.width, height: window.innerHeight }
    : { x: 0, y: box.top, width: window.innerWidth, height: box.height };
  return { posture: 'unfolded', division };
}

/** The segment layout, re-read on every resize; undefined on a single-screen device. */
export function useSegmentLayout(enabled: boolean): Layout | undefined {
  const [layout, setLayout] = useState<Layout | undefined>(() =>
    enabled ? segmentLayout() : undefined,
  );
  useEffect(() => {
    if (!enabled) {
      setLayout(undefined);
      return;
    }
    // A resize that moves nothing keeps the same object, so nothing re-renders.
    const update = () =>
      setLayout((prev) => {
        const next = segmentLayout();
        return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
      });
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [enabled]);
  return layout;
}
