import { type RefObject, useLayoutEffect, useState } from 'react';

/** Container widths (px) where the Console gains a pane: list+record from SPLIT_MIN, the floor from WIDE_MIN. */
export const SPLIT_MIN = 1024;
export const WIDE_MIN = 1280;

export type ConsoleTier = 'compact' | 'split' | 'wide';

export const tierOf = (width: number): ConsoleTier =>
  width >= WIDE_MIN ? 'wide' : width >= SPLIT_MIN ? 'split' : 'compact';

const noSubgrid = (): boolean =>
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  !CSS.supports('grid-template-rows', 'subgrid');

/**
 * The Console's tier from its own width, not the viewport's: a Console is often one region of a
 * bigger screen. The CSS reads the same numbers through `@container op-app`. Until the element is
 * measured (before the first paint) the tier is a guess from the viewport, and `measured` is false.
 * Without subgrid the compact rows need the field zone's height, set here as `--op-cmd-h`.
 */
export function useConsoleTier(ref: RefObject<HTMLElement | null>): {
  tier: ConsoleTier;
  measured: boolean;
} {
  const [seen, setSeen] = useState<ConsoleTier | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = (width: number) => {
      if (width > 0) setSeen(tierOf(width));
    };
    read(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1];
      if (box) read(box.contentRect.width);
    });
    watch.observe(el);
    const zone = noSubgrid() ? el.querySelector('.op-command') : null;
    const rows = zone
      ? new ResizeObserver((entries) => {
          const h = entries[entries.length - 1]?.borderBoxSize?.[0]?.blockSize;
          if (h) el.style.setProperty('--op-cmd-h', `${Math.ceil(h)}px`);
        })
      : null;
    if (zone) rows?.observe(zone);
    return () => {
      watch.disconnect();
      rows?.disconnect();
    };
  }, [ref]);
  return { tier: seen ?? tierOf(window.innerWidth), measured: seen !== null };
}
