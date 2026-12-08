import { useEffect, useRef, useState } from 'react';
import type { ScanApi } from '../../api/scan-api.ts';
import type { ScanOutcome } from '../../machine/types.ts';
import { scanId } from '../../platform/id.ts';

/** Settles a pass for the record: a read that changes nothing until an action is taken. */
export function useResolved(api: ScanApi, passId: string, delayMs: number) {
  const [_attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ outcome: ScanOutcome | null; failed: boolean }>({
    outcome: null,
    failed: false,
  });
  useEffect(() => {
    const ac = new AbortController();
    setState((s) => ({
      outcome: s.outcome?.card?.passId === passId ? s.outcome : null,
      failed: false,
    }));
    const timer = setTimeout(() => {
      api
        .resolve(
          { idempotencyKey: scanId(), input: { passId, method: 'manual' }, clientTs: Date.now() },
          { signal: ac.signal },
        )
        .then(
          (outcome) => !ac.signal.aborted && setState({ outcome, failed: false }),
          () => !ac.signal.aborted && setState({ outcome: null, failed: true }),
        );
    }, delayMs);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [api, passId, delayMs]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/** Tells the one-tap run this pass will never resolve: its read failed, or its record is gone. */
export function useAbandon(
  abandon: ((passId: string) => void) | undefined,
  passId: string,
  failed: boolean,
) {
  const mounted = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per failure
  useEffect(() => {
    if (failed) abandon?.(passId);
  }, [failed]);
  // Strict mode cleans up right after mount: only a record still gone a microtask later is closed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per record
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) abandon?.(passId);
      });
    };
  }, []);
}
