import { useEffect, useState } from 'react';
import type { ScanState } from '../../machine/types.ts';
import type { ScanRuntime } from '../../platform/runtime.ts';
import type { Readiness } from './command-field.tsx';
import { focusSearch, isInteractive, zoneOf } from './focus.ts';

/** Losing focus or visibility pauses the loop on its own; it is not a state to show or to resume by hand. */
const selfPause = (s: ScanState) =>
  s.loop.s === 'paused' && (s.loop.reason === 'hidden' || s.loop.reason === 'idle');

/**
 * The operator's readiness line, and the loop's own pause made invisible: it resumes when the window
 * is back, and a click on the console puts the cursor back in the field.
 */
export function useWedgeReadiness(
  state: ScanState,
  runtime: ScanRuntime,
  items: readonly { method?: string | null }[] = [],
) {
  // A reader is shown only once one has read: with none, the console has the Search card alone.
  const [reader, setReader] = useState(false);
  const seen = items.some((i) => i.method === 'wedge');
  useEffect(() => {
    if (seen) setReader(true);
  }, [seen]);
  const paused = selfPause(state);
  useEffect(() => {
    if (!paused) return;
    const back = () => {
      if (!document.hidden) runtime.resume();
    };
    back();
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [paused, runtime]);
  const readiness: Readiness = !state.online ? 'offline' : state.focused ? 'ready' : 'blurred';
  /** A click on the console that lands on nothing live goes to the field. */
  const refocus = (target: EventTarget | null) => {
    const el = target instanceof Element ? target : null;
    if (!state.focused && !isInteractive(el) && zoneOf(el) !== 'text') focusSearch(false);
  };
  return { readiness, reader, hideCard: paused, refocus };
}
