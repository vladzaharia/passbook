import { type Dispatch, useEffect, useRef } from 'react';
import type { OperatorEvent } from '../operator-model.ts';

/**
 * Fresh results highlight the first row, or the one that was highlighted when it is still there
 * (a scan restoring the field re-runs the search), so the record previews it and Enter opens it.
 */
export function useResultHighlight(
  items: readonly { passId: string }[] | undefined,
  highlightedId: string | undefined,
  send: Dispatch<OperatorEvent>,
): void {
  const highlighted = useRef<string | null>(null);
  highlighted.current = highlightedId ?? highlighted.current;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the results change
  useEffect(() => {
    const list = items ?? [];
    const keep = list.findIndex((row) => row.passId === highlighted.current);
    send({ t: 'highlight', index: list.length ? Math.max(0, keep) : -1 });
  }, [items]);
}
