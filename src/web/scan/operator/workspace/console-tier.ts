import { type RefObject, useLayoutEffect, useState } from 'react';

/** Container widths (px) where the Console gains a pane: list+record from SPLIT_MIN, the floor from WIDE_MIN. */
export const SPLIT_MIN = 1024;
export const WIDE_MIN = 1280;

export type ConsoleTier = 'compact' | 'split' | 'wide';

export const tierOf = (width: number): ConsoleTier =>
  width >= WIDE_MIN ? 'wide' : width >= SPLIT_MIN ? 'split' : 'compact';

/**
 * The Console's tier from its own width, not the viewport's: a Console is often one region of a
 * bigger screen. The CSS reads the same numbers through `@container op-app`.
 */
export function useConsoleTier(ref: RefObject<HTMLElement | null>): ConsoleTier {
  const [tier, setTier] = useState<ConsoleTier>(() => tierOf(window.innerWidth));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = (width: number) => {
      if (width > 0) setTier(tierOf(width));
    };
    read(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1];
      if (box) read(box.contentRect.width);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return tier;
}
