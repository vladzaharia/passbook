import { useEffect, useRef, useState } from 'react';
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
  const prev = last.current;
  const changed =
    prev !== null &&
    (prev.tone !== next.tone || prev.replay !== next.replay || !!prev.paused !== !!next.paused);
  if (changed && prev) {
    const kind = reduced()
      ? 'cut'
      : !!prev.paused !== !!next.paused
        ? 'calm'
        : transitionKind(prev.tone, next.tone);
    const old = DROP_MS[kind] > 0 ? prev : null;
    setState({ kind, old, under: UNDER.has(kind) });
  }
  last.current = next;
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
