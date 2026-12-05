import { useCallback, useEffect, useRef, useState } from 'react';
import type { AcceptedPass } from './model.ts';
import type { AcceptedSource } from './source.ts';

export type AcceptedState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; passes: AcceptedPass[] };

/** Loads the passes once, the first time `wanted` is true; `retry` loads again after a failure. */
export function useAcceptedPasses(
  source: AcceptedSource | null,
  wanted: boolean,
): { state: AcceptedState; retry: () => void } {
  const [state, setState] = useState<AcceptedState>({ status: 'idle' });
  const src = useRef(source);
  src.current = source;
  const has = source !== null;
  // 0: not asked yet; each retry asks again.
  const [req, setReq] = useState(0);
  if (wanted && req === 0) setReq(1);
  useEffect(() => {
    if (!has || req === 0 || !src.current) return;
    const ctl = new AbortController();
    let live = true;
    setState({ status: 'loading' });
    src.current.load(ctl.signal).then(
      (passes) => live && setState({ status: 'ready', passes }),
      () => live && setState({ status: 'error' }),
    );
    return () => {
      live = false;
      ctl.abort();
    };
  }, [has, req]);
  const retry = useCallback(() => setReq((n) => n + 1), []);
  return { state, retry };
}
