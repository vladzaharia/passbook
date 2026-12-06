import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from '@/web/lib/motion.ts';

/** `in` draws the mark in; `signature` plays the brand's own motion (at most 480 ms, once). */
export type BrandMotion = 'in' | 'signature' | 'none';
/** When it plays: on mount, on hover or focus, or each time `motionKey` changes after mount. */
export type BrandMotionTrigger = 'mount' | 'hover' | 'state';
type Kind = 'in' | 'signature' | 'out';

export interface BrandMotionProps {
  motion?: BrandMotion;
  trigger?: BrandMotionTrigger;
  /** With trigger="state": plays when this value changes. */
  motionKey?: string | number | boolean;
  /** With trigger="hover": the row, card or nav item whose hover or focus plays it (default the mark). */
  hoverTarget?: RefObject<HTMLElement | null>;
  /** Set to play the out (Ask Buddy always tucks); unmount on `onMotionEnd`. */
  leaving?: 'retract' | 'trace-off';
  onMotionEnd?: () => void;
}

type Chunk = typeof import('@/web/lib/brand-motion/brand-motion.ts');
let chunk: Chunk | null = null;
let loading: Promise<Chunk | null> | null = null;
const load = () =>
  (loading ??= import('@/web/lib/brand-motion/brand-motion.ts').then(
    (m) => (chunk = m),
    () => {
      // chunk-reload.ts reloads a stale deploy; offline, marks stay at rest for this page load.
      loading = null;
      return null;
    },
  ));

/** The lazy chunk for other motion hooks (logo, Buddy); null when it cannot load. */
export const loadBrandMotion = load;
/** The chunk once loaded, so a caller can start synchronously, before paint. */
export const loadedBrandMotion = () => chunk;

const svgOf = (host: HTMLElement | null) => host?.querySelector('svg') ?? null;

/**
 * Plays a mark's motion from the lazy brand-motion chunk. Put `ref` on an element that holds the
 * mark's svg; `play` starts a motion from anywhere. Under reduced motion the chunk is never loaded:
 * the mark shows its rest pose and `onMotionEnd` fires at once.
 */
export function useBrandMotion(brand: string, props: BrandMotionProps = {}) {
  const { motion = 'none', trigger = 'mount', motionKey, leaving, hoverTarget } = props;
  const ref = useRef<HTMLSpanElement>(null);
  const latest = useRef(props);
  const run = useRef(0);
  const busy = useRef(false);
  const lastKey = useRef(motionKey);
  useLayoutEffect(() => {
    latest.current = props;
  });

  const play = (kind: Kind) => {
    const host = ref.current;
    const id = ++run.current;
    const done = () => {
      if (id !== run.current) return;
      busy.current = false;
      host?.removeAttribute('data-brand-motion');
      latest.current.onMotionEnd?.();
    };
    if (!svgOf(host) || prefersReducedMotion()) return done();
    busy.current = true;
    void load().then((m) => {
      const svg = svgOf(host);
      if (id !== run.current) return;
      if (!m || !svg) return done();
      host?.setAttribute('data-brand-motion', 'playing');
      return m.playBrandMotion(svg, brand, kind, latest.current.leaving).then(done);
    });
  };

  // Hidden from the first paint until an in starts, so the rest pose never flashes first.
  // biome-ignore lint/correctness/useExhaustiveDependencies: first paint only
  useLayoutEffect(() => {
    if (motion === 'in' && trigger === 'mount' && !prefersReducedMotion())
      ref.current?.setAttribute('data-brand-motion', 'pending');
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: plays once per mount
  useEffect(() => {
    const host = ref.current;
    if (motion !== 'none' && trigger === 'mount') play(motion);
    return () => {
      run.current++;
      busy.current = false;
      const svg = svgOf(host);
      if (chunk && svg) chunk.stopBrandMotion(svg);
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: plays when the key changes
  useEffect(() => {
    if (lastKey.current === motionKey) return;
    lastKey.current = motionKey;
    if (motion !== 'none' && trigger === 'state') play(motion);
  }, [motionKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: plays when leaving is set
  useEffect(() => {
    if (leaving) play('out');
  }, [leaving]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: listeners follow the trigger and target
  useEffect(() => {
    const el = hoverTarget?.current ?? ref.current;
    if (trigger !== 'hover' || motion === 'none' || !el) return;
    const hover = () => {
      if (!busy.current && !latest.current.leaving) play(motion);
    };
    el.addEventListener('pointerenter', hover);
    el.addEventListener('focusin', hover);
    return () => {
      el.removeEventListener('pointerenter', hover);
      el.removeEventListener('focusin', hover);
    };
  }, [trigger, motion, hoverTarget]);

  return { ref, play };
}
