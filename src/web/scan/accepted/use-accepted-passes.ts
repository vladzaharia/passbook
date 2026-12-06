import { useCallback, useEffect, useState } from 'react';
import type { AcceptedPass } from './model.ts';
import type { AcceptedSource } from './source.ts';

export type AcceptedState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; passes: AcceptedPass[] };

/** Loads the passes once, the first time `wanted` is true; `retry` loads again after a failure. A new source reloads them. */
export function useAcceptedPasses(
  source: AcceptedSource | null,
  wanted: boolean,
): { state: AcceptedState; retry: () => void } {
  const [state, setState] = useState<AcceptedState>({ status: 'idle' });
  // 0: not asked yet; each retry asks again.
  const [req, setReq] = useState(0);
  if (wanted && req === 0) setReq(1);
  useEffect(() => {
    if (!source || req === 0) return;
    const ctl = new AbortController();
    let live = true;
    setState({ status: 'loading' });
    source.load(ctl.signal).then(
      (passes) => live && setState({ status: 'ready', passes }),
      () => live && setState({ status: 'error' }),
    );
    return () => {
      live = false;
      ctl.abort();
    };
  }, [source, req]);
  const retry = useCallback(() => setReq((n) => n + 1), []);
  return { state, retry };
}
