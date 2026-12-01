import { useEffect, useRef } from 'react';
import type { ConsoleTier } from './console-tier.ts';
import { focusOutOfCovered } from './focus.ts';

/**
 * Crossing into compact (a rotation, a fold, a region change) covers one pane. Focus that sat in
 * it moves to the record heading or the field; focus anywhere else stays. Nothing remounts.
 */
export function useTierFocus(tier: ConsoleTier, front: 'list' | 'record'): void {
  const was = useRef(tier);
  useEffect(() => {
    const before = was.current;
    was.current = tier;
    if (tier === 'compact' && before !== 'compact') focusOutOfCovered(front);
  }, [tier, front]);
}
