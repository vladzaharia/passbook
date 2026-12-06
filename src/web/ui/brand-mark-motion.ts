import { useEffect, useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from '@/web/lib/motion.ts';

/** `in` draws the mark in; `signature` plays the brand's own motion (at most 480 ms, once). */
export type BrandMotion = 'in' | 'signature' | 'none';
/** When it plays: on mount, on hover or focus, or each time `motionKey` changes after mount. */
export type BrandMotionTrigger = 'mount' | 'hover' | 'state';

export interface BrandMotionProps {
  motion?: BrandMotion;
  trigger?: BrandMotionTrigger;
  /** With trigger="state": plays when this value changes. */
  motionKey?: string | number | boolean;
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

const svgOf = (host: HTMLElement | null) => host?.querySelector('svg') ?? null;

/**
 * Plays a mark's motion from the lazy brand-motion chunk. Under reduced motion the chunk is never
 * loaded: the mark shows its rest pose and `onMotionEnd` fires at once.
 */
export function useBrandMotion(brand: string, props: BrandMotionProps) {
  const { motion = 'none', trigger = 'mount', motionKey, leaving } = props;
  const ref = useRef<HTMLSpanElement>(null);
  const end = useRef(props.onMotionEnd);
  const run = useRef(0);
  const busy = useRef(false);
  const lastKey = useRef(motionKey);
  useLayoutEffect(() => {
    end.current = props.onMotionEnd;
  });

  const play = (kind: 'in' | 'signature' | 'out') => {
    const host = ref.current;
    const id = ++run.current;
    const done = () => {
      if (id !== run.current) return;
      busy.current = false;
      host?.removeAttribute('data-brand-motion');
      end.current?.();
    };
    if (!svgOf(host) || prefersReducedMotion()) return done();
    busy.current = true;
    void load().then((m) => {
      const svg = svgOf(host);
      if (id !== run.current) return;
      if (!m || !svg) return done();
      host?.setAttribute('data-brand-motion', 'playing');
      return m.playBrandMotion(svg, brand, kind, leaving).then(done);
    });
  };

  // Hidden from the first paint until an in starts, so the rest pose never flashes first.
  // biome-ignore lint/correctness/useExhaustiveDependencies: first paint only
  useLayoutEffect(() => {
    if (motion === 'in' && trigger === 'mount' && !prefersReducedMotion())
      ref.current?.setAttribute('data-brand-motion', 'pending');
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: plays once on mount
  useEffect(() => {
    const host = ref.current;
    if (motion !== 'none' && trigger === 'mount') play(motion);
    return () => {
      run.current++;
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

  const hover = () => {
    if (!busy.current && !leaving && motion !== 'none') play(motion);
  };
  return {
    ref,
    ...(trigger === 'hover' && motion !== 'none' ? { onPointerEnter: hover, onFocus: hover } : {}),
  };
}
