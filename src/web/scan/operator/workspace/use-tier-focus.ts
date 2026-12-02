import { useEffect, useRef } from 'react';
import type { ConsoleTier } from './console-tier.ts';
import { focusOutOfCovered } from './focus.ts';

/**
 * In compact one pane is covered (inert): crossing into compact, or the front flipping without a
 * close (a list key, a live result ending), moves focus that sat in it to the record heading or the
 * field (a row on touch). Focus anywhere else stays, and the first run (mount) moves nothing.
 * `tier` is null until the Console is measured.
 */
export function useTierFocus(
  tier: ConsoleTier | null,
  front: 'list' | 'record',
  touch: boolean,
): void {
  const was = useRef<{ tier: ConsoleTier; front: 'list' | 'record' } | null>(null);
  useEffect(() => {
    if (tier === null) return;
    const before = was.current;
    was.current = { tier, front };
    if (!before || tier !== 'compact') return;
    if (before.tier === 'compact' && before.front === front) return;
    // A frame later, after open and close have placed focus themselves (Back's opener row wins).
    const id = requestAnimationFrame(() => focusOutOfCovered(front, touch));
    return () => cancelAnimationFrame(id);
  }, [tier, front, touch]);
}
