import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LayerContent } from './layer.tsx';
import { DROP_MS, type TransitionKind, transitionKind, UNDER } from './slots.ts';

export interface Handoff {
  kind: TransitionKind;
  /** The layer that is leaving, or null once it is gone. */
  old: LayerContent | null;
  /** Whether the new layer sits under the old one. */
  under: boolean;
}

const reduced = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Keeps the last layer for the length of its exit. A new tone or a new replay starts a hand-off; with
 * reduced motion every change is a cut and nothing is kept.
 */
export function useHandoff(next: LayerContent): Handoff {
  const last = useRef<LayerContent | null>(null);
  const [state, setState] = useState<Handoff>({ kind: 'none', old: null, under: false });
  // Before paint: the new layer is already in the tree, so the old one joins it in the same frame.
  useLayoutEffect(() => {
    const prev = last.current;
    last.current = next;
    if (
      !prev ||
      (prev.tone === next.tone && prev.replay === next.replay && !!prev.paused === !!next.paused)
    )
      return;
    const kind = reduced()
      ? 'cut'
      : !!prev.paused !== !!next.paused
        ? 'calm'
        : transitionKind(prev.tone, next.tone);
    setState({ kind, old: DROP_MS[kind] > 0 ? prev : null, under: UNDER.has(kind) });
  }, [next]);
  const { old } = state;
  useEffect(() => {
    if (!old) return;
    const timer = window.setTimeout(
      () => setState((s) => (s.old === old ? { ...s, old: null } : s)),
      DROP_MS[state.kind],
    );
    return () => window.clearTimeout(timer);
  }, [old, state.kind]);
  return state;
}
